import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, call } from "../api/client";
import { useI18n } from "../i18n";
import { fmtClock } from "../lib/catalog";
import { useAsync } from "../lib/useAsync";

type Point = { t_ms: number; quote: string; note?: string; issue?: string; suggestion?: string };
type Content = {
  summary: string;
  verdict: string;
  dimensions: { key: string; score: number; justification: string }[];
  strengths: Point[];
  improvements: Point[];
  hiring_manager_view: string;
  next_focus: string[];
};
type Delivery = {
  speaking_ms: number;
  wpm: number;
  long_pauses: { start_ms: number; duration_ms: number }[];
  fillers: Record<string, number>;
  filler_total: number;
  filler_per_min: number;
};
type Transcript = { turns: { speaker: string; t_ms: number; text: string }[]; waveform: number[] };

export default function EvaluationPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const nav = useNavigate();
  const session = useAsync(() => call(api.GET("/v1/sessions/{session_id}", { params: { path: { session_id: id! } } })), [id]);
  const ev = useAsync(() => call(api.GET("/v1/sessions/{session_id}/evaluation", { params: { path: { session_id: id! } } })), [id]);

  // Poll while the worker runs.
  useEffect(() => {
    if (ev.data?.status !== "pending") return;
    const timer = window.setInterval(() => void ev.reload(), 3000);
    return () => window.clearInterval(timer);
  }, [ev.data?.status, ev]);

  if (!ev.data || !session.data) return <main className="page muted">{t("common.loading")}</main>;
  const e = ev.data;
  const content = e.content as Content | null;
  const delivery = e.delivery as Delivery | null;
  const transcript = e.transcript as Transcript | null;

  async function retry() {
    await call(api.POST("/v1/sessions/{session_id}/evaluation/retry", { params: { path: { session_id: id! } } }));
    await ev.reload();
  }
  async function again() {
    const s = await call(api.POST("/v1/steps/{step_id}/sessions", { params: { path: { step_id: session.data!.step_id } } }));
    nav(`/sessions/${s.id}`);
  }

  return (
    <main className="page stack" style={{ gap: 20 }}>
      <div className="row between">
        <div>
          <Link to={`/processes/${session.data.process_id}`} className="muted small">
            ← {t("voice.back")}
          </Link>
          <h1 style={{ marginTop: 8 }}>
            {t("eval.title")}: {session.data.step_title}
          </h1>
        </div>
        {e.status !== "pending" && <button onClick={() => void again()}>{t("eval.practiceAgain")}</button>}
      </div>

      {e.status === "pending" && <div className="card muted">{t("eval.pending")}</div>}
      {e.status === "failed" && (
        <div className="notice error row between">
          <span>{t("eval.failed")}</span>
          <button onClick={() => void retry()}>{t("eval.retry")}</button>
        </div>
      )}
      {e.status === "done" && e.insufficient && <div className="notice warn">{t("eval.insufficient")}</div>}

      {content && (
        <section className="card stack">
          <div className="row" style={{ gap: 24, alignItems: "flex-end" }}>
            <div className="metric">
              <span className="muted small">{t("eval.overall")}</span>
              <span className="score">{e.overall_score?.toFixed(1)}</span>
            </div>
            <div className="metric">
              <span className="muted small">{t("eval.verdict")}</span>
              <span className="pill amber">{t(`verdict.${content.verdict}`)}</span>
            </div>
          </div>
          <p>{content.summary}</p>
          <div className="grid2">
            {content.dimensions.map((d) => (
              <div key={d.key} className="stack" style={{ gap: 4 }}>
                <div className="row between small">
                  <span>{t(`dim.${d.key}`)}</span>
                  <b>{d.score}/10</b>
                </div>
                <div className="bar">
                  <i style={{ width: `${d.score * 10}%` }} />
                </div>
                <span className="muted small">{d.justification}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {content && (
        <div className="grid2">
          <PointList title={t("eval.strengths")} points={content.strengths} render={(p) => p.note} />
          <PointList
            title={t("eval.improvements")}
            points={content.improvements}
            render={(p) => (
              <>
                {p.issue} <span className="muted">{p.suggestion}</span>
              </>
            )}
          />
        </div>
      )}

      {content && (
        <section className="card stack">
          <h3>{t("eval.hm")}</h3>
          <p className="muted">{content.hiring_manager_view}</p>
          {content.next_focus.length > 0 && (
            <>
              <h3>{t("eval.next")}</h3>
              <ul style={{ margin: 0 }}>
                {content.next_focus.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {delivery && (
        <section className="card stack">
          <h2>{t("eval.delivery")}</h2>
          <div className="row" style={{ gap: 32 }}>
            <Metric label={t("eval.wpm")} value={Math.round(delivery.wpm)} unit={t("eval.wpmUnit")} />
            <Metric label={t("eval.fillers")} value={delivery.filler_per_min.toFixed(1)} unit={t("eval.fillersUnit")} />
            <Metric label={t("eval.pauses")} value={delivery.long_pauses.length} />
            <Metric label={t("eval.speaking")} value={fmtClock(delivery.speaking_ms)} />
          </div>
          {Object.keys(delivery.fillers).length > 0 && (
            <div className="row small">
              {Object.entries(delivery.fillers)
                .sort((a, b) => b[1] - a[1])
                .map(([w, n]) => (
                  <span key={w} className="pill">
                    “{w}” × {n}
                  </span>
                ))}
            </div>
          )}
          {transcript?.waveform?.length ? <Waveform peaks={transcript.waveform} /> : null}
        </section>
      )}

      {transcript && transcript.turns.length > 0 && (
        <section className="card stack transcript">
          <h2>{t("eval.transcript")}</h2>
          <div>
            {transcript.turns.map((turn, i) => (
              <div key={i} className="turn" id={`t${turn.t_ms}`}>
                <span className="ts">{fmtClock(turn.t_ms)}</span>
                <span>
                  <b className={`who-${turn.speaker}`}>{turn.speaker === "interviewer" ? t("eval.interviewer") : t("eval.you")}: </b>
                  {turn.text}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {e.status === "done" && <Disagree sessionId={id!} />}
    </main>
  );
}

function Metric({ label, value, unit }: { label: string; value: string | number; unit?: string }) {
  return (
    <div className="metric">
      <span className="muted small">{label}</span>
      <b>{value}</b>
      {unit && <span className="muted small">{unit}</span>}
    </div>
  );
}

function PointList({ title, points, render }: { title: string; points: Point[]; render: (p: Point) => React.ReactNode }) {
  return (
    <section className="card stack">
      <h3>{title}</h3>
      {points.map((p, i) => (
        <div key={i} className="stack" style={{ gap: 4 }}>
          <a className="ts" href={`#t${p.t_ms}`}>
            {fmtClock(p.t_ms)}
          </a>
          {p.quote && <span className="quote">“{p.quote}”</span>}
          <span className="small">{render(p)}</span>
        </div>
      ))}
    </section>
  );
}

function Waveform({ peaks }: { peaks: number[] }) {
  // Downsample to ~200 bars.
  const n = 200;
  const step = Math.max(1, Math.ceil(peaks.length / n));
  const bars: number[] = [];
  for (let i = 0; i < peaks.length; i += step) bars.push(Math.max(...peaks.slice(i, i + step)));
  return (
    <div className="wave" aria-hidden>
      {bars.map((b, i) => (
        <i key={i} style={{ height: `${Math.max(2, (b / 255) * 100)}%` }} />
      ))}
    </div>
  );
}

function Disagree({ sessionId }: { sessionId: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  if (sent) return <p className="muted small">{t("eval.disagreeSent")}</p>;
  if (!open)
    return (
      <button className="ghost" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(true)}>
        {t("eval.disagree")}
      </button>
    );
  return (
    <div className="card stack">
      <textarea value={text} placeholder={t("eval.disagreePh")} onChange={(e) => setText(e.target.value)} />
      <div className="row">
        <button
          className="primary"
          disabled={!text.trim()}
          onClick={async () => {
            await call(api.POST("/v1/sessions/{session_id}/evaluation/disagree", { params: { path: { session_id: sessionId } }, body: { comment: text } }));
            setSent(true);
          }}
        >
          {t("common.send")}
        </button>
        <button className="ghost" onClick={() => setOpen(false)}>
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}
