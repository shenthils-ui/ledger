import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'node:fs';
import path from 'node:path';

// Base path handling for GitHub Pages: the deploy workflow sets VITE_BASE to
// "/<repo-name>/" and everything (assets, manifest start_url/scope, router
// basename, share_target action) follows it. Defaults to "/" for the server
// build and local dev.
export default defineConfig(({ mode }) => {
  const standalone = mode === 'standalone';
  let base = process.env.VITE_BASE || '/';
  if (!base.startsWith('/')) base = '/' + base;
  if (!base.endsWith('/')) base += '/';
  const outDir = standalone ? 'dist-standalone' : 'dist';

  return {
    base,
    // statically defined so the dead branch in src/api.js is tree-shaken:
    // no sql.js/wasm in the server build, no fetch path in the standalone one
    define: { 'import.meta.env.VITE_STANDALONE': JSON.stringify(standalone) },
    plugins: [
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        manifest: {
          name: 'Ledger',
          short_name: 'Ledger',
          description: 'Local-first family budgeting. Your data never leaves your device.',
          start_url: base,
          scope: base,
          display: 'standalone',
          background_color: '#f8fafc',
          theme_color: '#166534',
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
          share_target: {
            action: base + 'share',
            method: 'GET',
            params: { text: 'text' },
          },
        },
        workbox: {
          // precache everything needed for offline, including the sql.js wasm
          globPatterns: ['**/*.{js,css,html,ico,png,svg,wasm,woff2}'],
          maximumFileSizeToCacheInBytes: 16 * 1024 * 1024,
          navigateFallback: base + 'index.html',
          navigateFallbackDenylist: [/\/api\//],
        },
      }),
      spaFallback404(outDir),
    ],
    build: { outDir, target: 'es2020' },
  };
});

// GitHub Pages serves 404.html for unknown paths: a copy of index.html makes
// deep links work on a first visit, before any service worker exists.
function spaFallback404(outDir) {
  return {
    name: 'ledger-spa-404-fallback',
    apply: 'build',
    closeBundle() {
      const idx = path.resolve(outDir, 'index.html');
      if (fs.existsSync(idx)) fs.copyFileSync(idx, path.resolve(outDir, '404.html'));
    },
  };
}
