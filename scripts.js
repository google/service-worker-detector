/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { analyzeScript } from "./analyze.js";
import { formatCode } from "./format.js";

/** How deep to follow imports of imports. */
export const MAX_IMPORT_DEPTH = 3;

/**
 * Resolves an import specifier against the importing script's URL. Module
 * specifiers must be URLs or start with `/`, `./`, or `../`; bare specifiers
 * like `lodash` only work with import maps, which service workers lack.
 * @returns {string | null}
 */
export const resolveSpecifier = (specifier, baseUrl, kind) => {
  if (kind === "import" && !/^(\.{0,2}\/|[a-z][a-z\d+.-]*:)/i.test(specifier)) {
    return null;
  }
  try {
    return new URL(specifier, baseUrl).href;
  } catch {
    return null;
  }
};

/**
 * Formats and analyzes a service worker script and, level by level, the
 * scripts it imports.
 * @param {string} url The service worker script URL.
 * @param {string} source The service worker script.
 * @param {(urls: string[]) => Promise<Array<{url: string,
 *     text: string | null, error: string | null}>>} fetchScripts Fetches the
 *     imported scripts.
 * @returns {Promise<Array<{id: number, url: string, parentId: number | null,
 *     depth: number, code: string, error: string | null,
 *     analysis: ReturnType<typeof analyzeScript>,
 *     imports: Array<object>}>>} The scripts in breadth-first order; the
 *     first one is the service worker itself.
 */
export const loadScripts = async (url, source, fetchScripts) => {
  const scripts = [];
  const byUrl = new Map();

  const addScript = async (scriptUrl, text, error, parentId, depth) => {
    const { code } = text === null ? { code: "" } : await formatCode(text);
    const analysis = analyzeScript(code);
    const script = {
      id: scripts.length,
      url: scriptUrl,
      parentId,
      depth,
      code,
      error,
      analysis,
      imports: analysis.imports.map((entry) => ({
        ...entry,
        url: resolveSpecifier(entry.specifier, scriptUrl, entry.kind),
        targetId: null,
      })),
    };
    scripts.push(script);
    byUrl.set(scriptUrl, script);
    return script;
  };

  let level = [await addScript(url, source, null, null, 0)];
  for (let depth = 1; depth <= MAX_IMPORT_DEPTH && level.length; depth++) {
    const pending = new Map();
    for (const script of level) {
      for (const entry of script.imports) {
        if (entry.url && !byUrl.has(entry.url) && !pending.has(entry.url)) {
          pending.set(entry.url, script.id);
        }
      }
    }
    const results = pending.size ? await fetchScripts([...pending.keys()]) : [];
    level = [];
    for (const { url: importUrl, text, error } of results) {
      level.push(
        await addScript(importUrl, text, error, pending.get(importUrl), depth),
      );
    }
    for (const script of scripts) {
      for (const entry of script.imports) {
        entry.targetId ??= byUrl.get(entry.url)?.id ?? null;
      }
    }
  }
  return scripts;
};
