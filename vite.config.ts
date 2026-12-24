import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Builds the in-chat view into one file, dist/view.html, which the Worker imports as text.
export default defineConfig({
  root: "view",
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: "../dist",
    // "npm run dev" watches the file, so it is replaced and never missing.
    emptyOutDir: false,
    rolldownOptions: { input: "view/view.html" },
    // Older targets rewrite light-dark() to follow the system. The view has to follow the host instead.
    cssTarget: ["chrome123", "firefox120", "safari17.5"],
  },
});
