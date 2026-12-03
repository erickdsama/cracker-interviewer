import createClient, { type Middleware } from "openapi-fetch";
import type { components, paths } from "./schema";

export type Schemas = components["schemas"];
export type Process = Schemas["ProcessOut"];
export type Step = Schemas["StepOut"];
export type Session = Schemas["SessionOut"];
export type StartOut = Schemas["StartOut"];
export type Evaluation = Schemas["EvaluationOut"];
export type Me = Schemas["UserOut"];
export type Minutes = Schemas["MinutesOut"];
export type Exercise = Schemas["ExerciseOut"];
export type Workspace = Schemas["WorkspaceOut"];
export type RunResult = Schemas["RunOut"];

const TOKEN_KEY = "cracker.token";

export const auth = {
  get token(): string | null {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set(token: string | null) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* private mode: session-only login */
    }
    listeners.forEach((l) => l());
  },
};
const listeners = new Set<() => void>();
export const onAuthChange = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** API error body: {detail: {code, message, ...}} */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const authMiddleware: Middleware = {
  onRequest({ request }) {
    const t = auth.token;
    if (t) request.headers.set("Authorization", `Bearer ${t}`);
    return request;
  },
  onResponse({ response }) {
    if (response.status === 401) auth.set(null);
    return response;
  },
};

export const api = createClient<paths>({ baseUrl: "" });
api.use(authMiddleware);

/** Unwraps an openapi-fetch result or throws ApiError. */
export async function call<T>(p: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  const { data, error, response } = await p;
  if (error !== undefined || !response.ok) {
    const detail = (error as { detail?: unknown } | undefined)?.detail;
    if (detail && typeof detail === "object" && !Array.isArray(detail) && "code" in detail) {
      const { code, message, ...extra } = detail as { code: string; message: string };
      throw new ApiError(response.status, code, message, extra);
    }
    throw new ApiError(response.status, "http_" + response.status, response.statusText || "Request failed");
  }
  return data as T;
}

/** Raw request for endpoints openapi-fetch doesn't model well (binary body, keepalive). */
export function rawFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const t = auth.token;
  if (t) headers.set("Authorization", `Bearer ${t}`);
  return fetch(path, { ...init, headers });
}
