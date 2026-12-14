/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Functions that the popup runs in the inspected page with
// `chrome.scripting.executeScript()`, in the extension's isolated world. They
// are serialized, so they must not reference anything outside their bodies.

/**
 * Collects the page's service worker registration, the service worker
 * script, the web app manifest, and the Cache Storage contents.
 */
export async function collectPageInfo() {
  const MAX_CACHE_ENTRIES = 2000;
  const describeWorker = (worker) =>
    worker ? { scriptURL: worker.scriptURL, state: worker.state } : null;
  const errorMessage = (error) => String(error?.message ?? error);

  const info = {
    url: location.href,
    isSecureContext,
    serviceWorker: null,
    manifest: null,
    caches: null,
  };

  if ("serviceWorker" in navigator) {
    const registration = await navigator.serviceWorker
      .getRegistration(location.href)
      .catch(() => undefined);
    const controller = navigator.serviceWorker.controller;
    if (registration || controller) {
      let navigationPreload = null;
      try {
        navigationPreload = await registration?.navigationPreload?.getState();
      } catch {
        // Not supported.
      }
      const worker =
        controller ??
        registration?.active ??
        registration?.waiting ??
        registration?.installing;
      info.serviceWorker = {
        scope: registration?.scope ?? null,
        updateViaCache: registration?.updateViaCache ?? null,
        controller: describeWorker(controller),
        active: describeWorker(registration?.active),
        waiting: describeWorker(registration?.waiting),
        installing: describeWorker(registration?.installing),
        navigationPreload: navigationPreload ?? null,
        scriptURL: worker?.scriptURL ?? null,
        source: null,
        sourceError: null,
      };
      if (worker) {
        try {
          const response = await fetch(worker.scriptURL, {
            credentials: "include",
            cache: "no-store",
            // Required according to the spec:
            // https://w3c.github.io/ServiceWorker/#service-worker-script-request
            headers: { "Service-Worker": "script" },
          });
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          info.serviceWorker.source = await response.text();
        } catch (error) {
          info.serviceWorker.sourceError = errorMessage(error);
        }
      }
    }
  }

  const link = document.querySelector('link[rel~="manifest" i][href]');
  if (link) {
    info.manifest = { url: link.href, json: null, error: null };
    try {
      // Browsers fetch manifests in CORS mode, with credentials only for
      // `crossorigin="use-credentials"`.
      const response = await fetch(link.href, {
        mode: "cors",
        credentials:
          link.crossOrigin === "use-credentials" ? "include" : "omit",
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      info.manifest.url = response.url;
      info.manifest.json = JSON.parse(await response.text());
    } catch (error) {
      info.manifest.error = errorMessage(error);
    }
  }

  if ("caches" in self) {
    try {
      info.caches = await Promise.all(
        (await caches.keys()).map(async (name) => {
          const cache = await caches.open(name);
          const requests = await cache.keys();
          const entries = await Promise.all(
            requests.slice(0, MAX_CACHE_ENTRIES).map(async (request) => {
              // Match in this cache: `caches.match()` would return the
              // response from the first cache that has the request.
              const response = await cache.match(request);
              const contentType = response?.headers.get("content-type");
              return {
                method: request.method,
                url: request.url,
                type: response?.type ?? null,
                status: response?.status ?? null,
                mime: contentType ? contentType.split(";")[0].trim() : null,
              };
            }),
          );
          return { name, entries, total: requests.length };
        }),
      );
    } catch (error) {
      info.caches = { error: errorMessage(error) };
    }
  }

  return info;
}

/**
 * Fetches the texts of scripts, for example those that a service worker
 * imports. Cross-origin scripts are fetched without credentials, so that
 * CORS responses with `Access-Control-Allow-Origin: *` work.
 * @param {string[]} urls
 */
export async function fetchScripts(urls) {
  return Promise.all(
    urls.map(async (url) => {
      try {
        const response = await fetch(url, {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        return { url, text: await response.text(), error: null };
      } catch (error) {
        return { url, text: null, error: String(error?.message ?? error) };
      }
    }),
  );
}
