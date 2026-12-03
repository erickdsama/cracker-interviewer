import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // The API runs on :8000; same-origin in dev avoids CORS and lets cookies/keepalive work.
    proxy: { "/v1": process.env.API_URL ?? "http://localhost:8000" },
  },
});
