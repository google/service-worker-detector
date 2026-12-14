/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeScript } from "../analyze.js";
import { formatCode } from "../format.js";
import { loadScripts, resolveSpecifier } from "../scripts.js";

const names = (events) => events.map(({ name }) => name);
const at = (code, { start, end }) => code.slice(start, end);

test("finds addEventListener() calls and on<event> handlers", () => {
  const code = `
    self.addEventListener('install', (e) => self.skipWaiting());
    addEventListener("activate", () => {});
    globalThis.addEventListener(\`fetch\`, () => {});
    this.addEventListener('message', () => {});
    self.onpush = (e) => {};
    onsync = () => {};
    self.onnotificationclick = self.onnotificationclose = () => {};
  `;
  const { events, error } = analyzeScript(code);
  assert.equal(error, null);
  assert.deepEqual(names(events), [
    "install",
    "activate",
    "fetch",
    "message",
    "push",
    "sync",
    "notificationclick",
    "notificationclose",
  ]);
  assert.equal(at(code, events[0]), "'install'");
  assert.equal(at(code, events[4]), "onpush");
  assert.equal(at(code, events[5]), "onsync");
});

test("ignores listeners on other objects unless they are service worker events", () => {
  const { events } = analyzeScript(`
    port.addEventListener('message', () => {});
    button.addEventListener('click', () => {});
    const handler = { onfetch: 1 };
    window.onload = () => {};
    onclick = () => {};
    self.addEventListener(type, () => {});
  `);
  assert.deepEqual(names(events), ["message"]);
});

test("parses modern syntax that Esprima could not", () => {
  const { events, error, sourceType } = analyzeScript(`
    class Router { #routes = new Map(); static { this.x = 1; } }
    const url = event?.request?.url ?? '';
    const big = 1_000n;
    self.addEventListener('fetch', async (event) => {
      for await (const chunk of stream) {}
      const { default: x } = await import('./lazy.js');
    });
  `);
  assert.equal(error, null);
  assert.equal(sourceType, "script");
  assert.deepEqual(names(events), ["fetch"]);
});

test("finds importScripts() arguments with their positions", () => {
  const code = `importScripts('a.js', "https://cdn.example/b.js", \`c.js\`, dynamicUrl);
self.importScripts('d.js');`;
  const { imports } = analyzeScript(code);
  assert.deepEqual(
    imports.map(({ specifier, kind }) => [specifier, kind]),
    [
      ["a.js", "importScripts"],
      ["https://cdn.example/b.js", "importScripts"],
      ["c.js", "importScripts"],
      ["d.js", "importScripts"],
    ],
  );
  assert.equal(at(code, imports[1]), '"https://cdn.example/b.js"');
});

test("parses module service workers and finds their imports", () => {
  const code = `import { precache } from './precache.js';
import './side-effect.js';
export * from '../shared.js';
export { x } from 'https://cdn.example/x.js';
self.addEventListener('install', () => precache());`;
  const { imports, events, sourceType } = analyzeScript(code);
  assert.equal(sourceType, "module");
  assert.deepEqual(
    imports.map(({ specifier }) => specifier),
    [
      "./precache.js",
      "./side-effect.js",
      "../shared.js",
      "https://cdn.example/x.js",
    ],
  );
  assert.deepEqual(names(events), ["install"]);
});

test("reports parse errors without throwing", () => {
  const { error, imports, events } = analyzeScript(
    "self.addEventListener('fetch', (",
  );
  assert.match(error.message, /Unexpected token/);
  assert.equal(typeof error.pos, "number");
  assert.deepEqual(imports, []);
  assert.deepEqual(events, []);
});

test("resolveSpecifier() rejects bare module specifiers", () => {
  const base = "https://example.com/sw/sw.js";
  assert.equal(
    resolveSpecifier("a.js", base, "importScripts"),
    "https://example.com/sw/a.js",
  );
  assert.equal(
    resolveSpecifier("./a.js", base, "import"),
    "https://example.com/sw/a.js",
  );
  assert.equal(
    resolveSpecifier("/a.js", base, "import"),
    "https://example.com/a.js",
  );
  assert.equal(
    resolveSpecifier("https://cdn.example/a.js", base, "import"),
    "https://cdn.example/a.js",
  );
  assert.equal(resolveSpecifier("lodash", base, "import"), null);
  assert.equal(resolveSpecifier("http://[bad", base, "importScripts"), null);
});

test("formatCode() formats with Prettier and keeps code that does not parse", async () => {
  const { code, error } = await formatCode(
    "self.addEventListener('fetch',e=>{e.respondWith(fetch(e.request))})",
  );
  assert.equal(error, null);
  assert.equal(
    code,
    'self.addEventListener("fetch", (e) => {\n  e.respondWith(fetch(e.request));\n});\n',
  );
  const broken = await formatCode("self.addEventListener('fetch', (");
  assert.equal(broken.code, "self.addEventListener('fetch', (");
  assert.match(broken.error.message, /Unexpected token/);
});

test("loadScripts() formats, follows imports, and dedupes them", async () => {
  const sources = {
    "https://example.com/a.js":
      "importScripts('b.js');self.addEventListener('push',()=>{})",
    "https://example.com/b.js":
      "importScripts('a.js','sw.js');self.onsync=()=>{}",
  };
  const fetched = [];
  const scripts = await loadScripts(
    "https://example.com/sw.js",
    "importScripts('a.js','missing.js');self.addEventListener('fetch',e=>{e.respondWith(fetch(e.request))})",
    async (urls) => {
      fetched.push(urls);
      return urls.map((url) =>
        url in sources
          ? { url, text: sources[url], error: null }
          : { url, text: null, error: "HTTP 404" },
      );
    },
  );
  assert.deepEqual(fetched, [
    ["https://example.com/a.js", "https://example.com/missing.js"],
    ["https://example.com/b.js"],
  ]);
  assert.deepEqual(
    scripts.map(({ url, depth, parentId, error }) => [
      url,
      depth,
      parentId,
      error,
    ]),
    [
      ["https://example.com/sw.js", 0, null, null],
      ["https://example.com/a.js", 1, 0, null],
      ["https://example.com/missing.js", 1, 0, "HTTP 404"],
      ["https://example.com/b.js", 2, 1, null],
    ],
  );
  const [sw, a, , b] = scripts;
  // Formatted, and positions refer to the formatted code.
  assert.match(sw.code, /\n {2}e\.respondWith/);
  assert.equal(at(sw.code, sw.analysis.events[0]), '"fetch"');
  assert.deepEqual(
    sw.imports.map(({ targetId }) => targetId),
    [1, 2],
  );
  assert.equal(at(sw.code, sw.imports[0]), '"a.js"');
  // b.js imports a.js and sw.js, which are already loaded.
  assert.deepEqual(
    b.imports.map(({ targetId }) => targetId),
    [1, 0],
  );
  assert.deepEqual(names(a.analysis.events), ["push"]);
  assert.deepEqual(names(b.analysis.events), ["sync"]);
});
