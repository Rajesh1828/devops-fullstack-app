import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // In local dev, forward /api to the backend (same path nginx/ingress use in prod)
    proxy: { "/api": "http://localhost:4000" },
  },
});
