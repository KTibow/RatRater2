import tailwindcss from "@tailwindcss/vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss(), sveltekit()],
  // The decompilers load their .wasm relative to themselves
  optimizeDeps: { exclude: ["@run-slicer/vf", "@run-slicer/cfr", "@run-slicer/procyon"] },
  worker: { format: "es" },
});
