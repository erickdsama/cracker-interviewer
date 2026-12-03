import { useEffect, useSyncExternalStore } from "react";
import { Link, Navigate, Outlet, Route, Routes, useNavigate } from "react-router-dom";
import { api, auth, call, onAuthChange } from "./api/client";
import { useI18n, type Locale } from "./i18n";
import { useAsync } from "./lib/useAsync";
import Login from "./pages/Login";
import Processes from "./pages/Processes";
import ProcessPage from "./pages/ProcessPage";
import VoiceSession from "./pages/VoiceSession";
import EvaluationPage from "./pages/EvaluationPage";

function useToken() {
  return useSyncExternalStore(onAuthChange, () => auth.token);
}

function Shell() {
  const { t, locale, setLocale } = useI18n();
  const nav = useNavigate();
  const minutes = useAsync(() => call(api.GET("/v1/me/minutes")), []);
  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="brand">
          {t("app.name")}
        </Link>
        <Link to="/" className="muted small">
          {t("nav.processes")}
        </Link>
        <span className="spacer" />
        {minutes.data && <span className="pill">{t("nav.minutes", { n: minutes.data.available })}</span>}
        <div className="seg" role="group" aria-label="Idioma / Language">
          {(["es", "en"] as Locale[]).map((l) => (
            <button key={l} className={locale === l ? "on" : ""} onClick={() => setLocale(l)}>
              {l.toUpperCase()}
            </button>
          ))}
        </div>
        <button
          className="ghost"
          onClick={() => {
            auth.set(null);
            nav("/login");
          }}
        >
          {t("nav.logout")}
        </button>
      </header>
      <Outlet />
    </div>
  );
}

function RequireAuth() {
  const token = useToken();
  return token ? <Outlet /> : <Navigate to="/login" replace />;
}

export default function App() {
  const token = useToken();
  const { t } = useI18n();
  useEffect(() => {
    document.title = t("app.name");
  }, [t]);
  return (
    <Routes>
      <Route path="/login" element={token ? <Navigate to="/" replace /> : <Login />} />
      <Route element={<RequireAuth />}>
        {/* The voice room is full screen, without the top bar. */}
        <Route path="/sessions/:id" element={<VoiceSession />} />
        <Route element={<Shell />}>
          <Route path="/" element={<Processes />} />
          <Route path="/processes/new" element={<ProcessPage />} />
          <Route path="/processes/:id" element={<ProcessPage />} />
          <Route path="/sessions/:id/evaluation" element={<EvaluationPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
