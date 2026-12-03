import { ApiError, api, call, rawFetch, type Session, type StartOut } from "../api/client";
import { ChunkRecorder } from "./recorder";

export type Phase = "idle" | "connecting" | "live" | "paused" | "finishing" | "finished" | "error";
export type Speaker = "none" | "interviewer" | "user";
export type PauseReason = "user" | "network" | "silence" | "audio_lost" | "device" | "hidden";

export interface VoiceState {
  phase: Phase;
  speaker: Speaker;
  /** 0..1 loudness of whoever is speaking, for the orb. */
  level: number;
  remainingMs: number;
  wrapUp: boolean;
  pauseReason: string | null;
  error: string | null; // ApiError code or a local code (mic_denied, connect_failed)
  subtitle: string;
  provider: string | null;
}

type EventType =
  | "interviewer_turn"
  | "candidate_speech_started"
  | "candidate_speech_stopped"
  | "device_changed"
  | "reconnecting"
  | "reconnected"
  | "time_warning"
  | "time_over"
  | "provider_error";

interface Provider {
  connect(): Promise<void>;
  wrapUp(): void;
  /** Silent context for the interviewer (code, test results, diagram). */
  notify(text: string): void;
  close(): void;
  /** Loudness of the interviewer's audio, 0..1. */
  outputLevel(): number;
}

const HEARTBEAT_MS = 15_000;
const SILENCE_PAUSE_MS = 120_000;
const SPEECH_RMS = 0.02;

function clientId(): string {
  // One id per tab: a second tab is "another client" and must take over explicitly.
  let id = sessionStorage.getItem("cracker.client");
  if (!id) {
    id = "web-" + crypto.randomUUID();
    sessionStorage.setItem("cracker.client", id);
  }
  return id;
}

/**
 * Runs one spoken interview round in the browser: microphone, provider connection (OpenAI
 * Realtime over WebRTC, or the browser's own voice in development), recording and upload,
 * heartbeats, time limits and pauses. The API owns the session state; this mirrors it.
 */
export class VoiceEngine {
  private state: VoiceState;
  private listeners = new Set<() => void>();
  private stream: MediaStream | null = null;
  private provider: Provider | null = null;
  private recorder: ChunkRecorder | null = null;
  private audioCtx: AudioContext | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private timers: number[] = [];
  private raf = 0;
  private connectedAt = 0;
  private segmentStartMs = 0;
  private remainingAtConnect = 0;
  private lastActivity = 0;
  private userSpeaking = false;
  private interviewerSpeaking = false;
  private pendingEvents: { type: EventType; t_ms: number; payload: Record<string, unknown> }[] = [];
  readonly clientId = clientId();

  constructor(
    private session: Session,
    private onFinished: () => void,
  ) {
    this.state = {
      phase: "idle",
      speaker: "none",
      level: 0,
      remainingMs: session.remaining_ms,
      wrapUp: false,
      pauseReason: session.status === "paused" ? session.pause_reason ?? null : null,
      error: null,
      subtitle: "",
      provider: session.provider ?? null,
    };
    if (session.status === "paused") this.state.phase = "paused";
  }

  // --- store for React (useSyncExternalStore) ---
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getSnapshot = () => this.state;
  private set(patch: Partial<VoiceState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** Active interview time now, on the same clock as the server (ms). */
  private nowMs(): number {
    return this.connectedAt ? this.segmentStartMs + (performance.now() - this.connectedAt) : this.segmentStartMs;
  }

  event(type: EventType, payload: Record<string, unknown> = {}) {
    this.pendingEvents.push({ type, t_ms: Math.round(this.nowMs()), payload });
  }

  private async flushEvents(keepalive = false) {
    if (!this.pendingEvents.length) return;
    const events = this.pendingEvents.splice(0);
    try {
      await rawFetch(`/v1/sessions/${this.session.id}/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: this.clientId, events }),
        keepalive,
      });
    } catch {
      this.pendingEvents.unshift(...events); // retry on next flush
    }
  }

  // --- lifecycle ---
  async start(takeOver = false) {
    this.set({ phase: "connecting", error: null, pauseReason: null });
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      this.set({ phase: "error", error: "mic_denied" });
      return;
    }
    let out: StartOut;
    try {
      out = await call(
        api.POST("/v1/sessions/{session_id}/start", {
          params: { path: { session_id: this.session.id } },
          body: { client_id: this.clientId, take_over: takeOver },
        }),
      );
    } catch (e) {
      this.releaseMic();
      this.set({ phase: "error", error: e instanceof ApiError ? e.code : "network" });
      return;
    }
    this.session = out.session;
    this.segmentStartMs = out.session.elapsed_ms;
    this.remainingAtConnect = out.session.remaining_ms;
    this.set({ provider: out.credential.provider, remainingMs: out.session.remaining_ms });

    this.audioCtx = new AudioContext();
    const src = this.audioCtx.createMediaStreamSource(this.stream);
    this.micAnalyser = this.audioCtx.createAnalyser();
    this.micAnalyser.fftSize = 1024;
    src.connect(this.micAnalyser);

    this.provider =
      out.credential.provider === "openai"
        ? new OpenAIRealtime(this, out, this.stream, this.audioCtx)
        : new BrowserScript(this, out, this.session.language);
    try {
      await this.provider.connect();
    } catch {
      this.provider.close();
      this.provider = null;
      this.releaseMic();
      await rawFetch(`/v1/sessions/${this.session.id}/connect-failed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: this.clientId }),
      }).catch(() => undefined);
      this.set({ phase: "error", error: "connect_failed" });
      return;
    }
    await call(
      api.POST("/v1/sessions/{session_id}/connected", {
        params: { path: { session_id: this.session.id } },
        body: { client_id: this.clientId },
      }),
    );
    this.connectedAt = performance.now();
    this.lastActivity = performance.now();
    this.recorder = new ChunkRecorder(this.session.id, out.segment, this.segmentStartMs);
    this.recorder.start(this.stream);
    this.watchDevices();
    this.timers.push(window.setInterval(() => this.heartbeat(), HEARTBEAT_MS));
    this.timers.push(window.setInterval(() => this.flushEvents(), 3_000));
    this.timers.push(window.setInterval(() => this.tick(), 500));
    this.loop();
    this.set({ phase: "live" });
  }

  private watchDevices() {
    const track = this.stream?.getAudioTracks()[0];
    if (track) track.onended = () => void this.pause("device");
    navigator.mediaDevices.ondevicechange = () => this.event("device_changed");
  }

  private loop = () => {
    const buf = new Float32Array(this.micAnalyser?.fftSize ?? 1024);
    const step = () => {
      let mic = 0;
      if (this.micAnalyser) {
        this.micAnalyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        mic = Math.sqrt(sum / buf.length);
      }
      const speakingNow = mic > SPEECH_RMS && !this.interviewerSpeaking;
      if (speakingNow) this.lastActivity = performance.now();
      if (speakingNow !== this.userSpeaking) this.setUserSpeaking(speakingNow);
      const out = this.provider?.outputLevel() ?? 0;
      const level = this.interviewerSpeaking ? Math.min(1, out * 4) : Math.min(1, mic * 8);
      const speaker: Speaker = this.interviewerSpeaking ? "interviewer" : this.userSpeaking ? "user" : "none";
      if (Math.abs(level - this.state.level) > 0.03 || speaker !== this.state.speaker) this.set({ level, speaker });
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  };

  private userSpeakTimer = 0;
  private setUserSpeaking(on: boolean) {
    // Hysteresis: "stopped" only after 700 ms below the threshold.
    if (on) {
      window.clearTimeout(this.userSpeakTimer);
      this.userSpeakTimer = 0;
      if (!this.userSpeaking) {
        this.userSpeaking = true;
        this.event("candidate_speech_started");
      }
    } else if (!this.userSpeakTimer) {
      this.userSpeakTimer = window.setTimeout(() => {
        this.userSpeakTimer = 0;
        this.userSpeaking = false;
        this.event("candidate_speech_stopped");
      }, 700);
    }
  }

  /** Called by providers. */
  setInterviewerSpeaking(on: boolean) {
    this.interviewerSpeaking = on;
    if (on) this.lastActivity = performance.now();
  }
  interviewerSaid(text: string) {
    this.event("interviewer_turn", { text });
    this.set({ subtitle: text });
  }
  userSpeakingNow() {
    return this.userSpeaking;
  }

  /** Shares what the candidate is building, tagged [code], [tests] or [diagram]. Only while live. */
  share(tag: "code" | "tests" | "diagram", text: string): boolean {
    if (this.state.phase !== "live" || !this.provider) return false;
    this.provider.notify(`[${tag}]\n${text}`);
    return true;
  }

  private tick() {
    if (this.state.phase !== "live") return;
    const remaining = Math.max(0, this.remainingAtConnect - (performance.now() - this.connectedAt));
    this.set({ remainingMs: remaining });
    if (performance.now() - this.lastActivity > SILENCE_PAUSE_MS) void this.pause("silence");
  }

  private async heartbeat() {
    try {
      const hb = await call(
        api.POST("/v1/sessions/{session_id}/heartbeat", {
          params: { path: { session_id: this.session.id } },
          body: { client_id: this.clientId },
        }),
      );
      this.remainingAtConnect = hb.remaining_ms + (performance.now() - this.connectedAt);
      if (hb.should_wrap_up && !this.state.wrapUp) {
        this.set({ wrapUp: true });
        this.event("time_warning");
        this.provider?.wrapUp();
      }
      if (hb.should_finish) {
        this.event("time_over");
        await this.finish();
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // Another tab took over, or the session closed: stop here without touching the server.
        await this.teardown();
        this.set({ phase: "error", error: e.code });
      }
    }
  }

  private releaseMic() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  private async teardown() {
    this.timers.forEach((t) => window.clearInterval(t));
    this.timers = [];
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.userSpeakTimer);
    navigator.mediaDevices.ondevicechange = null;
    this.provider?.close();
    this.provider = null;
    this.interviewerSpeaking = false;
    this.userSpeaking = false;
    await this.recorder?.stop();
    this.recorder = null;
    this.releaseMic();
    await this.audioCtx?.close().catch(() => undefined);
    this.audioCtx = null;
    this.micAnalyser = null;
    this.connectedAt = 0;
  }

  async pause(reason: PauseReason = "user") {
    if (this.state.phase !== "live" && this.state.phase !== "connecting") return;
    this.segmentStartMs = this.nowMs();
    await this.teardown();
    await this.flushEvents();
    try {
      const s = await call(
        api.POST("/v1/sessions/{session_id}/pause", {
          params: { path: { session_id: this.session.id } },
          body: { client_id: this.clientId, reason },
        }),
      );
      this.set({ phase: "paused", pauseReason: reason, speaker: "none", level: 0, remainingMs: s.remaining_ms });
    } catch {
      this.set({ phase: "paused", pauseReason: reason, speaker: "none", level: 0 });
    }
  }

  /** Tab closing: best effort, the server sweeper pauses it anyway after 60 s. */
  pauseOnUnload() {
    if (this.state.phase !== "live") return;
    void this.flushEvents(true);
    void rawFetch(`/v1/sessions/${this.session.id}/pause`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: this.clientId, reason: "hidden" }),
      keepalive: true,
    });
  }

  async finish() {
    if (this.state.phase === "finishing" || this.state.phase === "finished") return;
    this.set({ phase: "finishing" });
    await this.teardown(); // waits for the last audio chunk
    await this.flushEvents();
    try {
      await call(
        api.POST("/v1/sessions/{session_id}/finish", {
          params: { path: { session_id: this.session.id } },
          body: { client_id: this.clientId },
        }),
      );
      this.set({ phase: "finished" });
      this.onFinished();
    } catch (e) {
      this.set({ phase: "error", error: e instanceof ApiError ? e.code : "network" });
    }
  }

  async dispose() {
    await this.teardown();
  }
}

/** OpenAI Realtime over WebRTC with the ephemeral token minted by our API. */
class OpenAIRealtime implements Provider {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private outAnalyser: AnalyserNode | null = null;
  private buf = new Float32Array(512);

  constructor(
    private engine: VoiceEngine,
    private out: StartOut,
    private mic: MediaStream,
    private ctx: AudioContext,
  ) {}

  async connect() {
    const pc = new RTCPeerConnection();
    this.pc = pc;
    this.audioEl = new Audio();
    this.audioEl.autoplay = true;
    pc.ontrack = (e) => {
      const remote = e.streams[0];
      this.audioEl!.srcObject = remote;
      const src = this.ctx.createMediaStreamSource(remote);
      this.outAnalyser = this.ctx.createAnalyser();
      this.outAnalyser.fftSize = 512;
      src.connect(this.outAnalyser);
    };
    pc.addTrack(this.mic.getAudioTracks()[0], this.mic);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
        this.engine.event("provider_error", { state: pc.connectionState });
        void this.engine.pause("network");
      }
    };
    const dc = pc.createDataChannel("oai-events");
    this.dc = dc;
    const opened = new Promise<void>((resolve, reject) => {
      dc.onopen = () => resolve();
      setTimeout(() => reject(new Error("data channel timeout")), 15_000);
    });
    dc.onmessage = (m) => this.onEvent(JSON.parse(m.data));

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const r = await fetch(this.out.credential.connect_url, {
      method: "POST",
      body: offer.sdp,
      headers: { Authorization: `Bearer ${this.out.credential.token}`, "Content-Type": "application/sdp" },
    });
    if (!r.ok) throw new Error(`realtime ${r.status}`);
    await pc.setRemoteDescription({ type: "answer", sdp: await r.text() });
    await opened;
    // The interviewer opens (or, on resume, picks up where it left off: the prompt has the history).
    this.send({ type: "response.create" });
  }

  private send(ev: unknown) {
    if (this.dc?.readyState === "open") this.dc.send(JSON.stringify(ev));
  }

  private onEvent(ev: { type: string; transcript?: string; error?: { message?: string } }) {
    switch (ev.type) {
      case "output_audio_buffer.started":
        this.engine.setInterviewerSpeaking(true);
        break;
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        this.engine.setInterviewerSpeaking(false);
        break;
      case "response.output_audio_transcript.done":
        if (ev.transcript) this.engine.interviewerSaid(ev.transcript);
        break;
      case "error":
        this.engine.event("provider_error", { message: ev.error?.message ?? "" });
        break;
    }
  }

  wrapUp() {
    this.send({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "system",
        content: [
          {
            type: "input_text",
            text: "About 2 minutes remain. Let the candidate finish, then ask at most one short closing question and close the interview politely.",
          },
        ],
      },
    });
  }

  notify(text: string) {
    // A system item with no response.create: the interviewer reads it and stays quiet until the candidate speaks.
    this.send({
      type: "conversation.item.create",
      item: { type: "message", role: "system", content: [{ type: "input_text", text }] },
    });
  }

  outputLevel() {
    if (!this.outAnalyser) return 0;
    this.outAnalyser.getFloatTimeDomainData(this.buf);
    let sum = 0;
    for (const v of this.buf) sum += v * v;
    return Math.sqrt(sum / this.buf.length);
  }

  close() {
    this.dc?.close();
    this.pc?.getSenders().forEach((s) => s.track && this.pc?.removeTrack(s));
    this.pc?.close();
    if (this.audioEl) this.audioEl.srcObject = null;
    this.pc = null;
    this.dc = null;
  }
}

/**
 * Development provider: reads the API's scripted questions with the browser's speech synthesis,
 * waits for the candidate to answer (speech, then 1.5 s of silence), and moves on.
 */
class BrowserScript implements Provider {
  private closed = false;
  private speaking = false;
  private wrap = false;

  constructor(
    private engine: VoiceEngine,
    private out: StartOut,
    private language: string,
  ) {}

  async connect() {
    if (!("speechSynthesis" in window)) throw new Error("no speech synthesis");
    void this.run();
  }

  private say(text: string): Promise<void> {
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = this.language === "en" ? "en-US" : "es-MX";
      u.rate = 1.02;
      u.onstart = () => {
        this.speaking = true;
        this.engine.setInterviewerSpeaking(true);
      };
      const done = () => {
        this.speaking = false;
        this.engine.setInterviewerSpeaking(false);
        resolve();
      };
      u.onend = done;
      u.onerror = done;
      // Some browsers never fire onend (no voices installed): don't hang the interview.
      setTimeout(() => this.speaking && done(), 2_000 + text.split(/\s+/).length * 450);
      this.engine.interviewerSaid(text);
      speechSynthesis.speak(u);
    });
  }

  private async waitForAnswer() {
    const started = performance.now();
    let heard = false;
    let silentSince = performance.now();
    while (!this.closed) {
      await new Promise((r) => setTimeout(r, 200));
      if (this.engine.userSpeakingNow()) {
        heard = true;
        silentSince = performance.now();
      } else if (heard && performance.now() - silentSince > 1_500) return;
      if (performance.now() - started > 90_000) return;
    }
  }

  private async run() {
    const lines = this.out.credential.script ?? [];
    for (let i = 0; i < lines.length && !this.closed; i++) {
      await this.say(lines[i]);
      await this.waitForAnswer();
      if (this.wrap && i < lines.length - 2) i = lines.length - 2; // jump to the closing line
    }
  }

  wrapUp() {
    this.wrap = true;
  }

  notify() {
    /* the scripted dev interviewer doesn't read the workspace */
  }

  outputLevel() {
    return this.speaking ? 0.08 + Math.random() * 0.08 : 0;
  }

  close() {
    this.closed = true;
    speechSynthesis.cancel();
  }
}
