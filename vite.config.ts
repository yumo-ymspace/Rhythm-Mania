/*
 * Rhythm Mania - High Performance Rhythm Game Platform
 * Copyright (C) 2026-2027 Yumo (yumo-ymspace). All rights reserved.
 *
 * This source code is licensed under the PolyForm Perimeter License 1.0.1.
 * You may modify and use this file for non-competing purposes, provided 
 * that open and explicit attribution is maintained.
 *
 * For the full license terms, see the LICENSE file in the root directory
 * from: https://github.com/yumo-ymspace/Rhythm-Mania
 */

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {defineConfig} from 'vite';

// Single source of truth for the app version: metadata.json `version`.
const metadata = JSON.parse(readFileSync(new URL('./metadata.json', import.meta.url), 'utf8')) as { version?: unknown };
const appVersion = typeof metadata.version === 'string' ? metadata.version : '';
export default defineConfig(() => {
  let outDir = 'dist';
  return {
    plugins: [react(), tailwindcss(), {
      name: 'app-version',
      configResolved(config) {
        outDir = config.build.outDir;
      },
      // index.html carries %APP_VERSION% placeholders (title + meta tag).
      transformIndexHtml(html) {
        return html.replaceAll('%APP_VERSION%', appVersion);
      },
      // public/ files are served verbatim in dev, so fill the manifest there.
      configureServer(server) {
        server.middlewares.use('/manifest.webmanifest', (_req, res) => {
          const manifest = readFileSync(new URL('./public/manifest.webmanifest', import.meta.url), 'utf8')
            .replaceAll('%APP_VERSION%', appVersion);
          res.setHeader('Content-Type', 'application/manifest+json');
          res.end(manifest);
        });
      },
      // Same fill for the copied manifest in the production output.
      closeBundle() {
        const manifestPath = path.resolve(outDir, 'manifest.webmanifest');
        if (!existsSync(manifestPath)) return;
        const manifest = readFileSync(manifestPath, 'utf8').replaceAll('%APP_VERSION%', appVersion);
        writeFileSync(manifestPath, manifest);
      },
    }, {
      name: 'offline-build-assets',
      apply: 'build',
      generateBundle(_options, bundle) {
        const assets = Object.keys(bundle).filter(name => /\.(js|css)$/.test(name)).sort();
        const revision = createHash('sha256').update(assets.join('\n')).digest('hex').slice(0, 12);
        const worker = readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8')
          .replace('// BUILD_ASSETS', assets.map(name => `${JSON.stringify(`/${name}`)},`).join('\n  '))
          .replace('rhythm-mania-cache-v3', `rhythm-mania-cache-v3-${revision}`);
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: worker });
      },
    }],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      watch: {
        // Argon comparison stills are docs-only; watching them EBUSY-crashes Vite on Windows.
        ignored: ['**/visual-refs/**', '**/docs/audit/**'],
      },
    },
  };
});
