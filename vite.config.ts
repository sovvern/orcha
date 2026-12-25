import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // Only this computer can open Orcha.
  server: { host: "127.0.0.1", port: 4317, strictPort: true },
});
