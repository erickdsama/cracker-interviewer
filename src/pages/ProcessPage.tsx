import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ApiError, api, call, rawFetch, type Process, type Step } from "../api/client";
import { useI18n } from "../i18n";
import { DURATIONS, LEVELS, PRESETS, STEP_TYPES, type StepType } from "../lib/catalog";
import { useAsync } from "../lib/useAsync";

type Form = { name: string; company: string; role: string; level: string; language: "es" | "en"; jd_text: string };

const empty: Form = { name: "", company: "", role: "", level: "mid", language: "es", jd_text: "" };

function toForm(p: Process): Form {
  return {
    name: p.name,
    company: p.company ?? "",
    role: p.role ?? "",
    level: p.level,
    language: p.language === "en" ? "en" : "es",
    jd_text: p.jd_text ?? "",
  };
}

export default function ProcessPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const nav = useNavigate();
  const isNew = !id;
  const proc = useAsync(
    () => (id ? call(api.GET("/v1/processes/{process_id}", { params: { path: { process_id: id } } })) : Promise.resolve(null)),
    [id],
  );
  const [form, setForm] = useState<Form>(empty);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (proc.data) setForm(toForm(proc.data));
  }, [proc.data]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setSaved(false);
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const body = {
      name: form.name || null,
      company: form.company || null,
      role: form.role || null,
      level: form.level as (typeof LEVELS)[number],
      language: form.language,
      jd_text: form.jd_text || null,
    };
    try {
      if (isNew) {
        const p = await call(api.POST("/v1/processes", { body }));
        nav(`/processes/${p.id}`, { replace: true });
      } else {
        proc.setData(await call(api.PATCH("/v1/processes/{process_id}", { params: { path: { process_id: id! } }, body })));
        setSaved(true);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    }
  }

  async function remove() {
    if (!id || !confirm(t("process.deleteConfirm"))) return;
    await call(api.DELETE("/v1/processes/{process_id}", { params: { path: { process_id: id } } }));
    nav("/");
  }

  return (
    <main className="page stack" style={{ gap: 24 }}>
      <h1>{isNew ? t("process.newTitle") : proc.data?.name}</h1>
      <form className="card stack" onSubmit={save}>
        <div className="grid2">
          <label>
            {t("process.name")}
            <input value={form.name} placeholder={t("process.namePh")} onChange={(e) => set("name", e.target.value)} />
          </label>
          <label>
            {t("process.role")}
            <input value={form.role} onChange={(e) => set("role", e.target.value)} />
          </label>
          <label>
            {t("process.company")}
            <input value={form.company} onChange={(e) => set("company", e.target.value)} />
          </label>
          <div className="grid2">
            <label>
              {t("process.level")}
              <select value={form.level} onChange={(e) => set("level", e.target.value)}>
                {LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {t(`level.${l}`)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("process.language")}
              <select value={form.language} onChange={(e) => set("language", e.target.value as "es" | "en")}>
                <option value="es">{t("lang.es")}</option>
                <option value="en">{t("lang.en")}</option>
              </select>
            </label>
          </div>
        </div>
        <label>
          {t("process.jd")}
          <textarea value={form.jd_text} placeholder={t("process.jdPh")} onChange={(e) => set("jd_text", e.target.value)} />
        </label>
        {proc.data?.limited_context && <div className="notice warn">{t("process.limited")}</div>}
        {error && <div className="notice error">{error}</div>}
        <div className="row">
          <button className="primary">{isNew ? t("process.create") : t("process.save")}</button>
          {saved && <span className="pill green">{t("process.saved")}</span>}
          <span style={{ flex: 1 }} />
          {!isNew && (
            <button type="button" className="ghost danger" onClick={remove}>
              {t("process.delete")}
            </button>
          )}
        </div>
      </form>
      {proc.data && <CvCard processId={proc.data.id} />}
      {proc.data && <Plan process={proc.data} onActivated={() => void proc.reload()} />}
    </main>
  );
}

function CvCard({ processId }: { processId: string }) {
  const { t } = useI18n();
  const cvs = useAsync(() => call(api.GET("/v1/processes/{process_id}/cv", { params: { path: { process_id: processId } } })), [processId]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = cvs.data?.find((c) => c.is_active);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    const fd = new FormData();
    fd.append("file", file);
    const r = await rawFetch(`/v1/processes/${processId}/cv`, { method: "POST", body: fd });
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      setError(body?.detail?.message ?? t("common.error"));
    }
    await cvs.reload();
    setBusy(false);
  }

  return (
    <section className="card stack">
      <h2>{t("process.cv")}</h2>
      {active && (
        <div className="row">
          <span className="pill blue">{active.filename}</span>
          <span className="muted small">{t("process.cvChars", { n: active.chars })}</span>
        </div>
      )}
      {active?.scanned && <div className="notice warn">{t("process.cvScanned")}</div>}
      {error && <div className="notice error">{error}</div>}
      <label className="btn" style={{ alignSelf: "flex-start", flexDirection: "row" }}>
        {busy ? t("common.loading") : active ? t("process.cvReplace") : t("process.cvUpload")}
        <input
          type="file"
          accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
          hidden
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.target.value = "";
          }}
        />
      </label>
    </section>
  );
}

function Plan({ process, onActivated }: { process: Process; onActivated: () => void }) {
  const { t } = useI18n();
  const nav = useNavigate();
  const steps = useAsync(
    () => call(api.GET("/v1/processes/{process_id}/steps", { params: { path: { process_id: process.id } } })),
    [process.id],
  );
  const [adding, setAdding] = useState<StepType>("behavioral");
  const list = steps.data ?? [];

  async function preset(p: (typeof PRESETS)[number]) {
    steps.setData(
      await call(api.POST("/v1/processes/{process_id}/steps/preset", { params: { path: { process_id: process.id } }, body: { preset: p } })),
    );
  }
  async function patch(s: Step, body: { enabled?: boolean; duration_min?: 5 | 15 | 30 }) {
    const out = await call(api.PATCH("/v1/steps/{step_id}", { params: { path: { step_id: s.id } }, body }));
    steps.setData(list.map((x) => (x.id === s.id ? out : x)));
  }
  async function move(i: number, d: -1 | 1) {
    const next = [...list];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    steps.setData(next);
    await call(
      api.PUT("/v1/processes/{process_id}/steps/order", {
        params: { path: { process_id: process.id } },
        body: { step_ids: next.map((s) => s.id) },
      }),
    );
  }
  async function remove(s: Step) {
    await call(api.DELETE("/v1/steps/{step_id}", { params: { path: { step_id: s.id } } }));
    await steps.reload();
  }
  async function add() {
    await call(api.POST("/v1/processes/{process_id}/steps", { params: { path: { process_id: process.id } }, body: { type: adding, duration_min: 15 } }));
    await steps.reload();
  }
  async function practise(s: Step) {
    if (process.status === "draft") {
      await call(api.PATCH("/v1/processes/{process_id}", { params: { path: { process_id: process.id } }, body: { status: "active" } }));
      onActivated();
    }
    const session = await call(api.POST("/v1/steps/{step_id}/sessions", { params: { path: { step_id: s.id } } }));
    nav(`/sessions/${session.id}`);
  }

  return (
    <section className="card stack">
      <div className="row between">
        <h2 style={{ margin: 0 }}>{t("plan.title")}</h2>
        <div className="row small">
          <span className="muted">{t("plan.presets")}:</span>
          {PRESETS.map((p) => (
            <button key={p} className="ghost" onClick={() => void preset(p)}>
              {t(`plan.preset.${p}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="list">
        {list.map((s, i) => {
          const finished = s.last_session_status === "evaluated";
          const unfinished = s.last_session_status && ["ready", "connecting", "live", "paused"].includes(s.last_session_status);
          return (
            <div key={s.id} className={`card tight step ${s.enabled ? "" : "off"}`}>
              <label className="switch" title={s.enabled ? "On" : "Off"}>
                <input type="checkbox" checked={s.enabled} onChange={(e) => void patch(s, { enabled: e.target.checked })} />
                <span />
              </label>
              <div className="stack" style={{ gap: 4 }}>
                <div className="row" style={{ gap: 8 }}>
                  <span className="title">{s.title}</span>
                  {s.last_score != null && <span className="pill green">{s.last_score.toFixed(1)}</span>}
                </div>
                {!s.spoken_only && <span className="muted small">{t("plan.needsEditor")}</span>}
              </div>
              <div className="actions">
                <div className="seg">
                  {DURATIONS.map((d) => (
                    <button key={d} className={s.duration_min === d ? "on" : ""} onClick={() => void patch(s, { duration_min: d })}>
                      {t("plan.min", { n: d })}
                    </button>
                  ))}
                </div>
                <button className="icon ghost" aria-label={t("plan.up")} disabled={i === 0} onClick={() => void move(i, -1)}>
                  ↑
                </button>
                <button className="icon ghost" aria-label={t("plan.down")} disabled={i === list.length - 1} onClick={() => void move(i, 1)}>
                  ↓
                </button>
                <button className="icon ghost" aria-label={t("plan.remove")} onClick={() => void remove(s)}>
                  ✕
                </button>
                {finished && s.last_session_id && (
                  <button onClick={() => nav(`/sessions/${s.last_session_id}/evaluation`)}>{t("plan.result")}</button>
                )}
                <button className="primary" disabled={!s.enabled} onClick={() => void practise(s)}>
                  {unfinished ? t("plan.continue") : t("plan.practice")}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="row">
        <select value={adding} onChange={(e) => setAdding(e.target.value as StepType)} style={{ width: "auto" }}>
          {STEP_TYPES.map((s) => (
            <option key={s} value={s}>
              {t(`step.${s}`)}
            </option>
          ))}
        </select>
        <button onClick={() => void add()}>{t("plan.add")}</button>
      </div>
    </section>
  );
}
