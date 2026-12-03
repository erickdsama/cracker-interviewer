import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, call, type Exercise, type RunResult, type Session, type Workspace } from "../api/client";
import { useI18n } from "../i18n";
import type { VoiceEngine } from "../lib/voice";
import { CodeEditor, type Lang } from "./CodeEditor";
import { ExerciseBrief } from "./ExerciseBrief";

const LANGS: Lang[] = ["python", "javascript", "typescript", "java", "go"];
const LANG_LABEL: Record<Lang, string> = { python: "Python", javascript: "JavaScript", typescript: "TypeScript", java: "Java", go: "Go" };
const SAVE_MS = 1_500;
const SHARE_MS = 20_000;

export default function CodeWorkspace({
  session,
  exercise,
  initial,
  engine,
  readOnly,
}: {
  session: Session;
  exercise: Exercise;
  initial: Workspace;
  engine: VoiceEngine;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const [lang, setLang] = useState<Lang>((initial.language as Lang) ?? "python");
  // One buffer per language, so trying another language doesn't lose work.
  const buffers = useRef<Record<string, string>>({ ...exercise.starter, ...(initial.code && initial.language ? { [initial.language]: initial.code } : {}) });
  const [resetKey, setResetKey] = useState(`${session.id}:${lang}`);
  const [run, setRun] = useState<RunResult | null>(initial.last_run ?? null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [saved, setSaved] = useState<"saved" | "saving" | "error">("saved");
  const saveTimer = useRef(0);
  const dirtyForInterviewer = useRef(true);
  const clientId = engine.clientId;

  const save = useCallback(async () => {
    setSaved("saving");
    try {
      await call(
        api.PUT("/v1/sessions/{session_id}/workspace", {
          params: { path: { session_id: session.id } },
          body: { client_id: clientId, language: lang, code: buffers.current[lang] ?? "" },
        }),
      );
      setSaved("saved");
    } catch {
      setSaved("error");
    }
  }, [session.id, clientId, lang]);

  function onChange(code: string) {
    buffers.current[lang] = code;
    dirtyForInterviewer.current = true;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = 0;
      void save();
    }, SAVE_MS);
  }

  const shareCode = useCallback(() => {
    if (!dirtyForInterviewer.current) return;
    const ok = engine.share("code", `Language: ${LANG_LABEL[lang]}\n${buffers.current[lang] ?? ""}`);
    if (ok) dirtyForInterviewer.current = false;
  }, [engine, lang]);

  useEffect(() => {
    const id = window.setInterval(shareCode, SHARE_MS);
    return () => window.clearInterval(id);
  }, [shareCode]);
  // Flush a pending save when leaving the room (jumping to another round, back to the plan).
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(
    () => () => {
      if (saveTimer.current) {
        window.clearTimeout(saveTimer.current);
        void saveRef.current();
      }
    },
    [],
  );

  function switchLang(next: Lang) {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = 0;
    void save();
    setLang(next);
    setResetKey(`${session.id}:${next}:${Date.now()}`);
    dirtyForInterviewer.current = true;
  }

  async function runTests() {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = 0;
    setRunning(true);
    setRunError(null);
    const code = buffers.current[lang] ?? "";
    try {
      const r = await call(
        api.POST("/v1/sessions/{session_id}/run", {
          params: { path: { session_id: session.id } },
          body: { client_id: clientId, language: lang, code },
        }),
      );
      setRun(r);
      setSaved("saved");
      dirtyForInterviewer.current = true;
      shareCode();
      engine.share("tests", testsSummary(r));
    } catch (e) {
      setRunError(e instanceof ApiError ? e.code : "network");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="workspace code-ws">
      <ExerciseBrief exercise={exercise} />
      <section className="editor-pane">
        <div className="editor-bar">
          <select value={lang} onChange={(e) => switchLang(e.target.value as Lang)} disabled={readOnly} aria-label={t("ws.language")}>
            {LANGS.map((l) => (
              <option key={l} value={l}>
                {LANG_LABEL[l]}
              </option>
            ))}
          </select>
          <span className="muted small">{readOnly ? t("ws.readOnly") : t(`ws.${saved}`)}</span>
          <span style={{ flex: 1 }} />
          <button className="primary" onClick={() => void runTests()} disabled={running || readOnly}>
            {running ? t("ws.running") : t("ws.run")}
          </button>
        </div>
        <CodeEditor value={buffers.current[lang] ?? ""} language={lang} resetKey={resetKey} onChange={onChange} readOnly={readOnly} />
        <RunPanel run={run} error={runError} />
      </section>
    </div>
  );
}

function testsSummary(r: RunResult): string {
  const lines = [`Status: ${r.status}. Passed ${r.passed} of ${r.total}.`];
  for (const tr of r.tests) {
    if (tr.passed) continue;
    if (tr.hidden) lines.push(`Hidden test ${tr.index + 1} failed.`);
    else lines.push(`Test ${tr.index + 1} failed: input ${JSON.stringify(tr.args)}, expected ${JSON.stringify(tr.expected)}, got ${tr.error ? "error " + tr.error.slice(0, 200) : JSON.stringify(tr.got)}.`);
  }
  if (r.stderr) lines.push(`Errors: ${r.stderr.slice(0, 600)}`);
  return lines.join("\n");
}

function RunPanel({ run, error }: { run: RunResult | null; error: string | null }) {
  const { t } = useI18n();
  if (error) {
    const msg: Record<string, string> = {
      too_many_runs: t("ws.tooManyRuns"),
      sandbox_busy: t("ws.sandboxBusy"),
      sandbox_unavailable: t("ws.sandboxDown"),
      session_closed: t("voice.closed"),
    };
    return <div className="run-panel notice error">{msg[error] ?? t("common.error")}</div>;
  }
  if (!run) return <div className="run-panel muted small">{t("ws.noRuns")}</div>;
  const ok = run.status === "passed";
  return (
    <div className="run-panel stack">
      <div className="row between">
        <b className={ok ? "ok" : "bad"}>{t(`ws.status.${run.status}`)}</b>
        <span className="muted small mono">
          {run.passed}/{run.total} · {run.duration_ms} ms
        </span>
      </div>
      {(run.status === "compile_error" || run.status === "runtime_error" || run.status === "timeout") && run.stderr && (
        <pre className="out bad">{run.stderr}</pre>
      )}
      <ul className="tests">
        {run.tests.map((tr) => (
          <li key={tr.index} className={tr.passed ? "ok" : "bad"}>
            <span className="mono">{tr.passed ? "✓" : "✗"}</span>{" "}
            {tr.hidden ? (
              <span className="muted">{t("ws.hiddenTest", { n: tr.index + 1 })}</span>
            ) : (
              <span className="mono small">
                {JSON.stringify(tr.args)} → {tr.error ? tr.error : JSON.stringify(tr.got)}
                {!tr.passed && !tr.error && <span className="muted"> ({t("ws.expected")} {JSON.stringify(tr.expected)})</span>}
              </span>
            )}
          </li>
        ))}
      </ul>
      {run.stdout && (
        <details>
          <summary className="muted small">{t("ws.stdout")}</summary>
          <pre className="out">{run.stdout}</pre>
        </details>
      )}
    </div>
  );
}
