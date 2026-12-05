import { existsSync, readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In dev, Vite serves the app and forwards API and tile requests to the local server. webgis.config.json is this
// computer's own (not in git); without it the example's host and port are used.
const real = new URL('../../webgis.config.json', import.meta.url);
const configUrl = existsSync(real) ? real : new URL('../../webgis.config.example.json', import.meta.url);
const { host, port } = JSON.parse(readFileSync(configUrl, 'utf8')) as {
  host: string;
  port: number;
};
const server = `http://${host}:${port}`;

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': server, '/tiles': server, '/private-tiles': server },
  },
});
