import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const port = Number(process.env.AGENT_TRACE_WEB_PORT ?? 5173);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("AGENT_TRACE_WEB_PORT must be an integer from 1 through 65535.");
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.AGENT_TRACE_PORT ?? 4310}`,
        changeOrigin: true,
        ws: true,
      },
    },
  },
});
