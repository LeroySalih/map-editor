import { defineConfig } from 'vitest/config';

// `npm run dev` proxies the map server (python server/run.py, port 5000) so the page and the API share an origin.
export default defineConfig({
  test: { include: ['src/**/*.test.ts'] },   // mcp/ has its own package and tests
  server: { proxy: { '/api': 'http://127.0.0.1:5000', '/health': 'http://127.0.0.1:5000' } },
});
