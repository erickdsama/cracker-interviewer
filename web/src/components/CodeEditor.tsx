import { go } from "@codemirror/lang-go";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { indentWithTab } from "@codemirror/commands";
import { syntaxHighlighting } from "@codemirror/language";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import { useEffect, useRef } from "react";

export type Lang = "python" | "javascript" | "typescript" | "java" | "go";

function langExt(l: Lang) {
  switch (l) {
    case "python":
      return python();
    case "javascript":
      return javascript();
    case "typescript":
      return javascript({ typescript: true });
    case "java":
      return java();
    case "go":
      return go();
  }
}

const theme = EditorView.theme(
  {
    "&": { height: "100%", backgroundColor: "var(--surface)", color: "var(--text)", fontSize: "14px" },
    ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.55" },
    ".cm-gutters": { backgroundColor: "var(--surface)", color: "var(--muted)", border: "none" },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--surface-2) 70%, transparent)" },
    "&.cm-focused .cm-cursor": { borderLeftColor: "var(--amber)" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
      backgroundColor: "color-mix(in srgb, var(--blue) 30%, transparent) !important",
    },
  },
  { dark: true },
);

/** Thin CodeMirror 6 wrapper. The document is uncontrolled: `value` only seeds it and resets on `resetKey`. */
export function CodeEditor({
  value,
  language,
  resetKey,
  onChange,
  readOnly = false,
}: {
  value: string;
  language: Lang;
  resetKey: string;
  onChange: (code: string) => void;
  readOnly?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const langConf = useRef(new Compartment());
  const roConf = useRef(new Compartment());
  const changeRef = useRef(onChange);
  changeRef.current = onChange;

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          keymap.of([indentWithTab]),
          theme,
          syntaxHighlighting(oneDarkHighlightStyle),
          langConf.current.of(langExt(language)),
          roConf.current.of(EditorState.readOnly.of(readOnly)),
          EditorView.updateListener.of((u) => u.docChanged && changeRef.current(u.state.doc.toString())),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // Recreated only when the document is replaced (new session or language reset).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  useEffect(() => {
    view.current?.dispatch({ effects: langConf.current.reconfigure(langExt(language)) });
  }, [language]);
  useEffect(() => {
    view.current?.dispatch({ effects: roConf.current.reconfigure(EditorState.readOnly.of(readOnly)) });
  }, [readOnly]);

  return <div ref={host} className="code-host" />;
}
