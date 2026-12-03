import { Excalidraw, hashElementsVersion } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, call, type Exercise, type Session, type Workspace } from "../api/client";
import { useI18n } from "../i18n";
import { boardToText, type BoardElement } from "../lib/boardText";
import type { VoiceEngine } from "../lib/voice";
import { ExerciseBrief } from "./ExerciseBrief";

const SAVE_MS = 2_000;
const SHARE_MS = 20_000;

type Elements = readonly BoardElement[];

/** Whiteboard for system design and infra rounds. Loaded lazily: Excalidraw is large. */
export default function BoardWorkspace({
  session,
  exercise,
  initial,
  engine,
  readOnly,
}: {
  session: Session;
  exercise: Exercise | null;
  initial: Workspace;
  engine: VoiceEngine;
  readOnly: boolean;
}) {
  const { t, locale } = useI18n();
  const [saved, setSaved] = useState<"saved" | "saving" | "error">("saved");
  const [briefOpen, setBriefOpen] = useState(true);
  const latest = useRef<Elements>((initial.board?.elements as Elements) ?? []);
  const lastHash = useRef<number | null>(null);
  const saveTimer = useRef(0);
  const sharedText = useRef("");

  const save = useCallback(async () => {
    saveTimer.current = 0;
    const elements = latest.current.filter((e) => !e.isDeleted);
    setSaved("saving");
    try {
      await call(
        api.PUT("/v1/sessions/{session_id}/workspace", {
          params: { path: { session_id: session.id } },
          body: { client_id: engine.clientId, board: { elements }, board_text: boardToText(elements).slice(0, 20_000) },
        }),
      );
      setSaved("saved");
    } catch {
      setSaved("error");
    }
  }, [session.id, engine.clientId]);

  const share = useCallback(() => {
    const text = boardToText(latest.current);
    if (text === sharedText.current) return;
    if (engine.share("diagram", text)) sharedText.current = text;
  }, [engine]);

  useEffect(() => {
    const id = window.setInterval(share, SHARE_MS);
    return () => window.clearInterval(id);
  }, [share]);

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

  function onChange(elements: Elements) {
    // Excalidraw fires on every pointer move; only real edits change the hash.
    const h = hashElementsVersion(elements as never);
    if (lastHash.current === null) {
      lastHash.current = h;
      return;
    }
    if (h === lastHash.current) return;
    lastHash.current = h;
    latest.current = elements;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void save(), SAVE_MS);
  }

  return (
    <div className="workspace board-ws">
      {exercise && (
        <div className={`board-brief ${briefOpen ? "open" : ""}`}>
          <button className="ghost small" onClick={() => setBriefOpen((o) => !o)}>
            {briefOpen ? t("ws.hideBrief") : t("ws.showBrief")}
          </button>
          {briefOpen && <ExerciseBrief exercise={exercise} />}
        </div>
      )}
      <div className="board-canvas">
        <Excalidraw
          theme="dark"
          langCode={locale === "en" ? "en" : "es-ES"}
          viewModeEnabled={readOnly}
          initialData={{ elements: latest.current as never, appState: { viewBackgroundColor: "#ffffff" }, scrollToContent: true }}
          onChange={(els) => onChange(els as unknown as Elements)}
          UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: true } }}
        />
      </div>
      <div className="board-status">
        <span className="muted small">{readOnly ? t("ws.readOnly") : t(`ws.${saved}`)}</span>
        {!readOnly && (
          <button className="ghost small" onClick={share} title={t("ws.shareHint")}>
            {t("ws.share")}
          </button>
        )}
      </div>
    </div>
  );
}
