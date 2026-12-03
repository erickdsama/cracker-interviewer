import { useState, type FormEvent } from "react";
import { api, auth, call, ApiError } from "../api/client";
import { useI18n } from "../i18n";

export default function Login() {
  const { t, locale } = useI18n();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = { email, password };
      const out =
        mode === "login"
          ? await call(api.POST("/v1/auth/login", { body }))
          : await call(api.POST("/v1/auth/signup", { body: { ...body, locale } }));
      auth.set(out.access_token);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center-page">
      <form className="card auth stack" onSubmit={submit}>
        <h1>{t("app.name")}</h1>
        <p className="muted">{t("auth.tagline")}</p>
        <label>
          {t("auth.email")}
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          {t("auth.password")}
          <input
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            minLength={8}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <div className="notice error">{error}</div>}
        <button className="primary" disabled={busy}>
          {mode === "login" ? t("auth.login") : t("auth.signup")}
        </button>
        <button type="button" className="ghost small" onClick={() => setMode(mode === "login" ? "signup" : "login")}>
          {mode === "login" ? t("auth.toSignup") : t("auth.toLogin")}
        </button>
      </form>
    </div>
  );
}
