import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  optimizeDeps: { exclude: ["@ffmpeg/ffmpeg", "@ffmpeg/util"] },
  server: {
    // Khi chạy `npm run dev`, các lệnh /api được chuyển sang `wrangler dev` (cổng 8787)
    proxy: { "/api": "http://localhost:8787" },
  },
});
