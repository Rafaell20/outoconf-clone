import path from 'node:path';
import {fileURLToPath} from 'node:url';

export default {
  poweredByHeader: false,
  devIndicators: false,
  experimental: {workerThreads: true, webpackBuildWorker: false, cpus: 2},
  outputFileTracingRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  async headers() {
    return [{source: '/:path*', headers: [
      {key: 'X-Content-Type-Options', value: 'nosniff'},
      {key: 'Referrer-Policy', value: 'no-referrer'},
      {key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'"},
    ]}];
  }
};
