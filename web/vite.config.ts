import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { resolve } from "node:path";

// root is web/; the build lands in dist/web, which is the only directory vite empties.
export default defineConfig({
  root: "web",
  base: "/",
  plugins: [preact()],
  build: {
    outDir: "../dist/web", emptyOutDir: true, assetsDir: "assets", target: "es2022",
    rollupOptions: { input: { bridge: resolve(import.meta.dirname, "index.html"), home: resolve(import.meta.dirname, "home.html") } },
  },
});
