import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // Third-party code in its own long-lived chunks: an app redeploy then
        // only invalidates the small app entry (~7 kB gz) instead of
        // re-downloading React/router/axios (~70 kB gz). Pages are already
        // lazy-loaded in App.jsx; recharts stays in the DenialTrends-only chunk.
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|@remix-run)\//.test(id)) return "vendor-react";
          if (id.includes("node_modules/axios/")) return "vendor-axios";
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
});
