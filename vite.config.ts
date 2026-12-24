import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig(async () => ({
  plugins: [
    react(),
    ...(process.env.EDGE_BUILD ||
    process.env.CLOUDFLARE_PREVIEW_BUILD === "true"
      ? [(await import("@cloudflare/vite-plugin")).cloudflare()]
      : []),
  ],
  build: { chunkSizeWarningLimit: 700 },
}));
