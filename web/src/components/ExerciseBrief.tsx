import { Fragment } from "react";
import type { Exercise } from "../api/client";
import { useI18n } from "../i18n";

/** Renders `inline code` in exercise text; everything else is plain text. */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`)/g).map((part, i) =>
        part.startsWith("`") && part.endsWith("`") ? <code key={i}>{part.slice(1, -1)}</code> : <Fragment key={i}>{part}</Fragment>,
      )}
    </>
  );
}

export function ExerciseBrief({ exercise }: { exercise: Exercise }) {
  const { t } = useI18n();
  return (
    <section className="brief">
      <div className="row" style={{ gap: 8 }}>
        <span className={`pill diff-${exercise.difficulty}`}>{t(`ws.diff.${exercise.difficulty}`)}</span>
        {exercise.topics.slice(0, 3).map((tp) => (
          <span key={tp} className="pill">
            {tp}
          </span>
        ))}
      </div>
      <h3>{exercise.title}</h3>
      <p className="statement">
        <RichText text={exercise.statement} />
      </p>
      {exercise.examples.length > 0 && (
        <div className="stack" style={{ gap: 8 }}>
          {exercise.examples.slice(0, 3).map((ex, i) => (
            <div key={i} className="example mono small">
              <div>
                <span className="muted">{t("ws.input")}</span> {ex.args.map((a) => JSON.stringify(a)).join(", ")}
              </div>
              <div>
                <span className="muted">{t("ws.output")}</span> {JSON.stringify(ex.expected)}
              </div>
            </div>
          ))}
          {exercise.hidden_tests > 0 && <span className="muted small">{t("ws.hiddenCount", { n: exercise.hidden_tests })}</span>}
        </div>
      )}
    </section>
  );
}
