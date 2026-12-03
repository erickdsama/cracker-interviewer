import { lazy, Suspense, useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, call, type Exercise, type Me, type Session, type Step, type Workspace } from "../api/client";
import { useI18n } from "../i18n";
import { fmtClock } from "../lib/catalog";
import { useAsync } from "../lib/useAsync";
import { VoiceEngine } from "../lib/voice";

const CLOSED = ["closing", "evaluating", "evaluated", "failed"];
const CodeWorkspace = lazy(() => import("../components/CodeWorkspace"));
const BoardWorkspace = lazy(() => import("../components/BoardWorkspace"));

export default function VoiceSession() {
  const { id } = useParams();
  const data = useAsync(async () => {
    const session = await call(api.GET("/v1/sessions/{session_id}", { params: { path: { session_id: id! } } }));
    const [steps, me] = await Promise.all([
      call(api.GET("/v1/processes/{process_id}/steps", { params: { path: { process_id: session.process_id } } })),
      call(api.GET("/v1/me")),
    ]);
    let exercise: Exercise | null = null;
    let workspace: Workspace | null = null;
    if (session.workspace) {
      const path = { params: { path: { session_id: session.id } } };
      [exercise, workspace] = await Promise.all([
        session.exercise_id ? call(api.GET("/v1/sessions/{session_id}/exercise", path)) : Promise.resolve(null),
        call(api.GET("/v1/sessions/{session_id}/workspace", path)),
      ]);
    }
    return { session, steps, me, exercise, workspace };
  }, [id]);
  const { t } = useI18n();
  if (data.error) return <div className="center-page notice error">{t("common.error")}</div>;
  if (!data.data) return <div className="center-page muted">{t("common.loading")}</div>;
  return <Room key={data.data.session.id} {...data.data} />;
}

function Room({
  session,
  steps,
  me,
  exercise,
  workspace,
}: {
  session: Session;
  steps: Step[];
  me: Me;
  exercise: Exercise | null;
  workspace: Workspace | null;
}) {
  const { t } = useI18n();
  const nav = useNavigate();
  const engine = useMemo(
    () => new VoiceEngine(session, () => nav(`/sessions/${session.id}/evaluation`, { replace: true })),
    [session, nav],
  );
  const st = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const [consented, setConsented] = useState(me.recording_consent_at != null);
  const [askConsent, setAskConsent] = useState(false);
  const [subtitles, setSubtitles] = useState(false);
  const closed = CLOSED.includes(session.status);

  useEffect(() => {
    const onHide = () => engine.pauseOnUnload();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      void engine.pause("user").then(() => engine.dispose());
    };
  }, [engine]);

  async function begin(takeOver = false) {
    if (!consented) {
      setAskConsent(true);
      return;
    }
    await engine.start(takeOver);
  }

  async function acceptConsent() {
    await call(api.PATCH("/v1/me", { body: { recording_consent: true } }));
    setConsented(true);
    setAskConsent(false);
    await engine.start();
  }

  async function jump(step: Step) {
    if (step.id === session.step_id) return;
    await engine.pause("user");
    const s = await call(api.POST("/v1/steps/{step_id}/sessions", { params: { path: { step_id: step.id } } }));
    nav(`/sessions/${s.id}`);
  }

  const orbClass =
    st.phase === "live" ? (st.speaker === "interviewer" ? "interviewer" : st.speaker === "user" ? "user" : "idle") : st.phase === "paused" ? "paused" : "idle";
  const label =
    st.phase === "connecting"
      ? t("voice.connecting")
      : st.phase === "paused"
        ? t("voice.paused")
        : st.phase === "live"
          ? st.speaker === "interviewer"
            ? t("voice.interviewer")
            : st.speaker === "user"
              ? t("voice.listening")
              : t("voice.you")
          : t("voice.ready");
  const stateColor = orbClass === "interviewer" ? "var(--amber)" : orbClass === "user" ? "var(--blue)" : "var(--muted)";

  const hasWorkspace = !!session.workspace && !!workspace;
  const readOnly = closed || st.phase === "finishing" || st.phase === "finished";

  return (
    <div className={`voice ${hasWorkspace ? "with-ws" : ""}`} style={{ "--state-color": stateColor } as CSSProperties}>
      <header className="voice-head">
        <Link to={`/processes/${session.process_id}`} className="muted small">
          ← {t("voice.back")}
        </Link>
        <nav className="rail" aria-label="Rounds">
          {steps
            .filter((s) => s.enabled)
            .map((s) => (
              <a
                key={s.id}
                href="#"
                className={s.id === session.step_id ? "current" : s.last_session_status === "evaluated" ? "done" : ""}
                onClick={(e) => {
                  e.preventDefault();
                  void jump(s);
                }}
              >
                {s.title}
              </a>
            ))}
        </nav>
        <span className="timer">
          {fmtClock(st.remainingMs)} {t("voice.remaining")}
        </span>
      </header>

      {hasWorkspace && (
        <main className="ws-main">
          <Suspense fallback={<div className="center-page muted">{t("common.loading")}</div>}>
            {session.workspace === "editor" && exercise ? (
              <CodeWorkspace session={session} exercise={exercise} initial={workspace!} engine={engine} readOnly={readOnly} />
            ) : session.workspace === "board" ? (
              <BoardWorkspace session={session} exercise={exercise} initial={workspace!} engine={engine} readOnly={readOnly} />
            ) : (
              <div className="center-page muted">{t("ws.noExercise")}</div>
            )}
          </Suspense>
        </main>
      )}

      <section className="voice-center">
        <h2 style={{ margin: 0 }}>{session.step_title}</h2>
        <div className={`orb ${orbClass}`} style={{ "--level": st.level } as CSSProperties} aria-hidden />
        <div className="state-label" aria-live="polite">
          {label}
        </div>
        {subtitles && st.phase === "live" && <p className="subtitle">{st.subtitle}</p>}
        {st.wrapUp && st.phase === "live" && <div className="notice warn">{t("voice.wrapUp")}</div>}
        {st.phase === "paused" && st.pauseReason && st.pauseReason !== "user" && (
          <div className="notice">{t(`voice.paused.${st.pauseReason}`)}</div>
        )}
        {st.provider === "fake" && st.phase === "live" && <p className="muted small">{t("voice.fakeMode")}</p>}
        {closed && <div className="notice">{t("voice.closed")}</div>}
        {st.error && <ErrorNotice code={st.error} onTakeOver={() => void begin(true)} />}
      </section>

      <footer className="voice-foot">
        {closed ? (
          <Link className="btn primary" to={`/sessions/${session.id}/evaluation`}>
            {t("eval.title")}
          </Link>
        ) : (
          <>
            {(st.phase === "idle" || st.phase === "error") && (
              <button className="primary" onClick={() => void begin()}>
                {session.elapsed_ms > 0 ? t("voice.resume") : t("voice.start")}
              </button>
            )}
            {st.phase === "paused" && (
              <button className="primary" onClick={() => void begin()}>
                {t("voice.resume")}
              </button>
            )}
            {st.phase === "live" && <button onClick={() => void engine.pause("user")}>{t("voice.pause")}</button>}
            {(st.phase === "live" || st.phase === "paused") && (
              <button
                onClick={() => {
                  if (confirm(t("voice.finishConfirm"))) void engine.finish();
                }}
              >
                {t("voice.finish")}
              </button>
            )}
            {st.phase === "finishing" && <button disabled>{t("common.loading")}</button>}
            <label className="row small" style={{ flexDirection: "row", gap: 8 }}>
              <span className="switch">
                <input type="checkbox" checked={subtitles} onChange={(e) => setSubtitles(e.target.checked)} />
                <span />
              </span>
              {t("voice.subtitles")}
            </label>
          </>
        )}
      </footer>

      {askConsent && (
        <div className="backdrop" role="dialog" aria-modal>
          <div className="card modal stack">
            <h2>{t("consent.title")}</h2>
            <p className="muted">{t("consent.body")}</p>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button className="ghost" onClick={() => setAskConsent(false)}>
                {t("consent.cancel")}
              </button>
              <button className="primary" onClick={() => void acceptConsent()}>
                {t("consent.accept")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ErrorNotice({ code, onTakeOver }: { code: string; onTakeOver: () => void }) {
  const { t } = useI18n();
  const text: Record<string, string> = {
    mic_denied: t("voice.mic"),
    session_open_elsewhere: t("voice.elsewhere"),
    quota_exhausted: t("voice.quota"),
    connect_failed: t("voice.connectFailed"),
    session_closed: t("voice.closed"),
  };
  return (
    <div className="notice error stack" style={{ alignItems: "center" }}>
      <span>{text[code] ?? t("common.error")}</span>
      {code === "session_open_elsewhere" && <button onClick={onTakeOver}>{t("voice.takeOver")}</button>}
    </div>
  );
}
