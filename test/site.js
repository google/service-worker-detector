/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// A local test site with service workers for the end-to-end tests. It runs on
// two ports, so that the second one can act as a cross-origin CDN.

import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const LOGO = readFileSync(
  new URL("../assets/icon-worker-128.png", import.meta.url),
);

const page = (
  scope,
  { manifest = true, register = true, type = "classic" } = {},
) => `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="script-src 'self'">
${manifest ? `<link rel="manifest" href="/${scope}/app.webmanifest">` : ""}
<title>${scope}</title>
${register ? `<script src="/${scope}/register.js?type=${type}"></script>` : ""}
<p>Test page</p>`;

const routes = (cdn) => ({
  "/classic/": ["text/html", page("classic")],
  "/classic/register.js": [
    "text/javascript",
    "navigator.serviceWorker.register('/classic/sw.js');",
  ],
  "/classic/sw.js": [
    "text/javascript",
    `importScripts('lib.js', '${cdn}/cdn/cdn-lib.js');
const VERSION = 'v1';
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(\`static-\${VERSION}\`).then((cache) => cache.addAll(['/classic/', '/classic/style.css', '/classic/logo.png', '/classic/app.js'])));
  self.skipWaiting();
});
self.addEventListener('activate', (event) => event.waitUntil(clients.claim()));
self.addEventListener('fetch', (event) => {
  event.respondWith(caches.match(event.request).then((response) => response ?? fetch(event.request)));
});
class Router { #routes = new Map(); static { this.ready = true; } }
const scope = self.registration?.scope ?? '';`,
  ],
  "/classic/lib.js": [
    "text/javascript",
    "importScripts('nested.js');self.onpush=(event)=>{event.waitUntil(Promise.resolve())};",
  ],
  "/classic/nested.js": [
    "text/javascript",
    "self.addEventListener('notificationclick',()=>{});",
  ],
  "/classic/style.css": ["text/css", "body { color: red; }"],
  "/classic/app.js": ["text/javascript", "console.log('app');"],
  "/classic/logo.png": ["image/png", LOGO],
  "/classic/app.webmanifest": [
    "application/manifest+json",
    JSON.stringify({
      name: '<img src=x id=injected onerror="alert(1)">',
      short_name: "SWD Test",
      start_url: "./?source=pwa",
      display: "standalone",
      display_override: ["window-controls-overlay", "standalone"],
      theme_color: "#336699",
      background_color: "not a color",
      icons: [
        { src: "logo.png", sizes: "512x512", type: "image/png" },
        { src: "logo.png", sizes: "48x48", purpose: "maskable" },
        { src: "logo.png" },
      ],
      shortcuts: [{ name: "Inbox", url: "/classic/inbox" }],
      share_target: { action: "/share", params: { title: "title" } },
    }),
  ],
  "/module/": [
    "text/html",
    page("module", { manifest: false, type: "module" }),
  ],
  "/module/register.js": [
    "text/javascript",
    "navigator.serviceWorker.register('/module/sw.js', { type: 'module' });",
  ],
  "/module/sw.js": [
    "text/javascript",
    "import { precache } from './precache.js';\nself.addEventListener('install', (event) => { event.waitUntil(precache()); self.skipWaiting(); });\nself.addEventListener('activate', (event) => event.waitUntil(clients.claim()));\nself.addEventListener('message', () => {});",
  ],
  "/module/precache.js": [
    "text/javascript",
    "export const precache = async () => {};\nself.addEventListener('periodicsync', () => {});",
  ],
  "/none/": ["text/html", page("none", { manifest: false, register: false })],
  "/pending/": ["text/html", page("pending", { manifest: false })],
  // No `clients.claim()`, so the service worker only controls the next load.
  "/pending/register.js": [
    "text/javascript",
    "navigator.serviceWorker.register('/pending/sw.js');",
  ],
  "/pending/sw.js": [
    "text/javascript",
    "self.addEventListener('fetch', () => {});",
  ],
  "/cdn/cdn-lib.js": [
    "text/javascript",
    "self.addEventListener('sync', () => {});",
  ],
});

const listen = (handler) =>
  new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

/** Starts the site and the CDN, and returns their origins and a `close()`. */
export const startSite = async () => {
  let table;
  const handler = (request, response) => {
    const route = table[new URL(request.url, "http://x").pathname];
    if (!route) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, {
      "content-type": route[0],
      "access-control-allow-origin": "*",
      "cache-control": "no-store",
    });
    response.end(route[1]);
  };
  const site = await listen(handler);
  const cdn = await listen(handler);
  // `localhost` and `127.0.0.1` are different origins.
  const cdnOrigin = `http://localhost:${cdn.address().port}`;
  table = routes(cdnOrigin);
  return {
    origin: `http://127.0.0.1:${site.address().port}`,
    cdnOrigin,
    close: () => {
      site.close();
      cdn.close();
    },
  };
};
