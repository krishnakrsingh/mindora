import { defineConfig } from 'tsup';

// Server bundle: a single self-contained ESM file per entry with every npm
// dependency inlined, so the packaged desktop app (Tauri sidecar) runs with
// the bundled Node runtime alone — no node_modules and no user-installed Node
// required. `npm start` uses the same output. Node builtins (including
// node:sqlite, imported dynamically in server/db.ts) stay external
// automatically on the node platform.
export default defineConfig({
  entry: ['server/index.ts', 'server/mcp-server.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'es2022',
  outDir: 'dist-server',
  splitting: false,
  sourcemap: true,
  clean: true,
  noExternal: [/.*/],
  // Bundled CJS dependencies (express/body-parser/debug…) call require() at
  // runtime; provide a real one in the ESM output.
  banner: {
    js: "import { createRequire as __mindoraCreateRequire } from 'node:module';\nconst require = __mindoraCreateRequire(import.meta.url);",
  },
});
