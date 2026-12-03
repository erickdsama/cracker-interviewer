export const STEP_TYPES = [
  "screening",
  "behavioral",
  "technical_discussion",
  "coding",
  "system_design",
  "infra",
  "negotiation",
  "custom",
] as const;
export type StepType = (typeof STEP_TYPES)[number];
export const DURATIONS = [5, 15, 30] as const;
export const LEVELS = ["junior", "mid", "senior", "staff", "principal", "manager"] as const;
export const PRESETS = ["full", "technical_only", "spoken_only"] as const;

export function fmtClock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
