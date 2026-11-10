import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  server: { host: '127.0.0.1', port: 4321 },
  // Reached remotely only through `tailscale serve` (https://<machine>.<tailnet>.ts.net).
  // Trusting that host keeps Astro's form origin check working behind the proxy.
  security: { allowedDomains: [{ hostname: '**.ts.net', protocol: 'https' }] },
  vite: {
    plugins: [tailwindcss()],
    // Koji's own files change under the app while it runs; don't reload the dev server for them.
    server: { watch: { ignored: ['**/state/**', '**/logs/**', '**/archive/**'] } },
  },
});
