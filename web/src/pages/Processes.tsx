import { Link } from "react-router-dom";
import { api, call } from "../api/client";
import { useI18n } from "../i18n";
import { useAsync } from "../lib/useAsync";

export default function Processes() {
  const { t } = useI18n();
  const { data, loading, error } = useAsync(() => call(api.GET("/v1/processes")), []);
  return (
    <main className="page stack">
      <div className="row between">
        <h1>{t("processes.title")}</h1>
        <Link to="/processes/new" className="btn primary">
          {t("processes.new")}
        </Link>
      </div>
      {loading && <p className="muted">{t("common.loading")}</p>}
      {error != null && <div className="notice error">{t("common.error")}</div>}
      {data && data.length === 0 && <div className="card muted">{t("processes.empty")}</div>}
      <div className="list">
        {data?.map((p) => (
          <Link key={p.id} to={`/processes/${p.id}`} className="card tight row between" style={{ color: "inherit" }}>
            <div className="stack" style={{ gap: 2 }}>
              <strong>{p.name}</strong>
              <span className="muted small">
                {[p.role, p.company, t(`level.${p.level}`), t(`lang.${p.language}`)].filter(Boolean).join(" · ")}
              </span>
            </div>
            <span className={`pill ${p.status === "active" ? "green" : ""}`}>
              {p.status === "active" ? t("processes.active") : t("processes.draft")}
            </span>
          </Link>
        ))}
      </div>
    </main>
  );
}
