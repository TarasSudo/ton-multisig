import {defineConfig} from 'vite';

// Scripts only from the site itself. HTTPS connections stay open because every wallet has its own bridge.
const policy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: https:",
  "font-src 'self' data: https:", "connect-src 'self' https:", "base-uri 'none'", "form-action 'none'",
].join('; ');

export default defineConfig({
  base: './',
  oxc: {jsx: {runtime: 'automatic', importSource: 'preact'}},
  build: {target: 'es2022', chunkSizeWarningLimit: 2000},
  plugins: [{
    name: 'policy', apply: 'build',
    transformIndexHtml: () => [{tag: 'meta', attrs: {'http-equiv': 'Content-Security-Policy', content: policy}, injectTo: 'head-prepend'}],
  }],
});
