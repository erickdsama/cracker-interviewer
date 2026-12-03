# Cracker: interview practice by voice

Web app (Vite + React + TypeScript, installable PWA) for practising job interviews **by speaking**,
in Spanish or English. See the [repo README](../README.md) to run the whole stack.

## Run locally

```sh
npm install
npm run dev            # http://localhost:5173, proxies /v1 to http://localhost:8000 (start the backend first)
```

## What's here

- **Processes**: name, company, role, level, interview language, job posting, CV upload (PDF/DOCX/TXT).
- **Plan**: rounds you can switch on/off, reorder, set to 5/15/30 min; templates (full, technical only, spoken only).
- **Voice room** (`src/lib/voice.ts`): OpenAI Realtime over WebRTC with a short-lived token from the API, or the
  browser's voice in dev mode. Records the mic in 10 s chunks and uploads each one right away, sends heartbeats
  every 15 s, wraps up at 2 min left, auto-pauses after 2 min of silence or if the mic disappears, resumes as a new
  segment, and lets you jump between rounds. Subtitles are off by default.
- **Evaluation**: score and verdict per rubric dimension, strengths and improvements anchored to timestamps in the
  transcript, hiring manager view, and "how you sounded" (pace, filler words, long pauses, waveform).
- **Editor room** (`src/components/CodeWorkspace.tsx`): CodeMirror with Python, JavaScript, TypeScript, Java and Go,
  starter code from the exercise signature, autosave, and "Run tests" against visible and hidden tests.
- **Whiteboard room** (`src/components/BoardWorkspace.tsx`): Excalidraw, turned into text (`src/lib/boardText.ts`) so
  the interviewer and the evaluator can read the diagram.
- The interviewer silently receives the code, test results and diagram as `[code]`, `[tests]` and `[diagram]` messages.
- ES/EN interface (`src/i18n`).

## API types

`src/api/schema.d.ts` is generated from the API's OpenAPI spec:

```sh
npm run api:types      # API_URL defaults to http://localhost:8000
```
