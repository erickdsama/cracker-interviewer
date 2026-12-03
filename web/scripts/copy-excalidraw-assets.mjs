// Serves Excalidraw's fonts from our own origin instead of a public CDN.
import { cpSync, existsSync } from "node:fs";
const src = "node_modules/@excalidraw/excalidraw/dist/prod/fonts";
if (existsSync(src)) cpSync(src, "public/excalidraw-assets/fonts", { recursive: true });
