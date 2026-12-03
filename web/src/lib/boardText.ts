/** Minimal shape of an Excalidraw element: only what we read to describe the diagram. */
export interface BoardElement {
  id: string;
  type: string;
  isDeleted?: boolean;
  text?: string;
  containerId?: string | null;
  frameId?: string | null;
  name?: string | null;
  x: number;
  y: number;
  startBinding?: { elementId: string } | null;
  endBinding?: { elementId: string } | null;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
  groupIds?: readonly string[];
}

const SHAPES = new Set(["rectangle", "ellipse", "diamond", "frame", "image", "embeddable"]);

/**
 * Turns the whiteboard into plain text the interviewer and the evaluator can read:
 * labelled boxes, the connections between them, frames as groups, and free notes.
 */
export function boardToText(all: readonly BoardElement[]): string {
  const els = all.filter((e) => !e.isDeleted);
  const byId = new Map(els.map((e) => [e.id, e]));
  const labelOf = new Map<string, string>();
  for (const e of els) {
    if (e.type === "text" && e.containerId && e.text?.trim()) labelOf.set(e.containerId, clean(e.text));
  }
  const name = (id: string | undefined): string | null => {
    if (!id) return null;
    const e = byId.get(id);
    if (!e) return null;
    return labelOf.get(id) ?? (e.type === "frame" ? e.name ?? null : null) ?? (e.type === "text" ? clean(e.text ?? "") : null) ?? `unlabelled ${e.type}`;
  };

  const shapes = els.filter((e) => SHAPES.has(e.type) && e.type !== "frame").sort((a, b) => a.y - b.y || a.x - b.x);
  const frames = els.filter((e) => e.type === "frame");
  const lines: string[] = [];

  if (shapes.length) {
    lines.push("Components:");
    for (const s of shapes) {
      const frame = s.frameId ? name(s.frameId) : null;
      lines.push(`- ${name(s.id)}${s.type !== "rectangle" ? ` (${s.type})` : ""}${frame ? ` in ${frame}` : ""}`);
    }
  }
  if (frames.length) lines.push("Groups: " + frames.map((f) => name(f.id)).join(", "));

  const links: string[] = [];
  const loose: string[] = [];
  for (const a of els.filter((e) => e.type === "arrow" || e.type === "line")) {
    const from = name(a.startBinding?.elementId);
    const to = name(a.endBinding?.elementId);
    const label = labelOf.get(a.id);
    if (from && to) {
      const both = a.startArrowhead && a.endArrowhead;
      const dir = a.type === "line" || (!a.startArrowhead && !a.endArrowhead) ? "--" : both ? "<->" : a.startArrowhead ? "<-" : "->";
      links.push(`- ${from} ${dir} ${to}${label ? ` : ${label}` : ""}`);
    } else if (from || to || label) {
      loose.push(`- arrow ${from ? `from ${from}` : ""}${to ? ` to ${to}` : ""}${label ? ` labelled "${label}"` : ""} (not connected at both ends)`.replace(/\s+/g, " "));
    }
  }
  if (links.length) lines.push("Connections:", ...links);
  if (loose.length) lines.push(...loose);

  const notes = els.filter((e) => e.type === "text" && !e.containerId && e.text?.trim()).sort((a, b) => a.y - b.y || a.x - b.x);
  if (notes.length) lines.push("Notes:", ...notes.map((n) => `- ${clean(n.text!)}`));

  return lines.join("\n") || "The whiteboard is empty.";
}

function clean(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}
