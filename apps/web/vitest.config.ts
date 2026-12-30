import { defineConfig } from "vitest/config";

// The house's engine and director are plain TypeScript, so no browser is needed.
// `css` is emptied to keep Vite from loading Tailwind's PostCSS setup.
export default defineConfig({ css: { postcss: {} } });
