import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig(async () => ({
  plugins: [
    react(),
    ...(process.env.EDGE_BUILD
      ? [(await import("@cloudflare/vite-plugin")).cloudflare()]
      : []),
  ],
  build: { chunkSizeWarningLimit: 700 },
}));
