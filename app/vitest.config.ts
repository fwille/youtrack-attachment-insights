import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const currentDir = dirname(fileURLToPath(import.meta.url));

// Deliberately standalone rather than merged with vite.config.ts or
// vite.config.backend.ts: those carry YouTrack-specific plugins
// (widget-entry discovery, backend router bundling, auto-upload) that
// have no business running during a plain unit-test pass, and at least
// one of them (the backend router bundler) has documented surprising
// behavior around what it does and doesn't preserve — not something to
// risk pulling into the test config by accident.
export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(currentDir, 'src'),
      // These packages only exist inside YouTrack's own script runtime —
      // see test/stubs/ for why plain imports of them need a stand-in.
      '@jetbrains/youtrack-scripting-api/entities': resolve(currentDir, 'test/stubs/scripting-api-entities.ts'),
      '@jetbrains/youtrack-scripting-api/search': resolve(currentDir, 'test/stubs/scripting-api-search.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
