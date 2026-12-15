import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
  plugins: [svelte()],
  server: {
    proxy: {
      // während der Entwicklung: API an den Server weiterleiten
      "/api": "http://localhost:8080",
      "/picon": "http://localhost:8080",
    },
  },
});