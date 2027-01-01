import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built app works when served from a project-page
  // sub-path like https://caverock.github.io/table-cars/.
  base: './',
  server: { port: 5180 },
  preview: { port: 5180 },
  build: { target: 'es2022' },
});
