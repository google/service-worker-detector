/**
 * Copyright 2017 Google Inc. All rights reserved.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { highlightAll } from "./third_party/microlighter/index.js";
import { collectPageInfo, fetchScripts } from "./collect.js";
import { h, link } from "./dom.js";
import { renderManifest } from "./manifest-view.js";
import { loadScripts } from "./scripts.js";

const container = document.getElementById("container");

const showStatus = (...children) =>
  container.replaceChildren(h("p", { className: "status" }, ...children));

const codeBlock = (code, language = "javascript") =>
  h(
    "pre",
    { className: "code" },
    h("code", { className: `language-${language}` }, code),
  );

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** Runs a function from `collect.js` in the inspected tab. */
const runInTab = async (tabId, func, args = []) => {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    func,
    args,
  });
  if (injection?.error) {
    throw new Error(injection.error.message ?? String(injection.error));
  }
  return injection?.result;
};

const MIME_ICONS = [
  [/^text\/css$/, "🖌"],
  [/^audio\//, "🔈"],
  [/^video\//, "📹"],
  [/javascript|ecmascript/, "📝"],
  [/^text\/html/, "📄"],
  [/font/, "🔡"],
  [/^application\/manifest\+json/, "📃"],
  [/json/, "🔖"],
  [/^application\/wasm/, "⚙️"],
];

const renderCacheEntryType = ({ mime, url }) => {
  if (mime?.startsWith("image/")) {
    return h(
      "a",
      { href: url, target: "_blank", rel: "noopener", title: mime },
      h("img", { className: "preview", src: url, alt: "", loading: "lazy" }),
    );
  }
  const [, icon] = MIME_ICONS.find(([pattern]) => pattern.test(mime ?? "")) ?? [
    null,
    "❓",
  ];
  return h("span", { title: mime ?? "unknown" }, icon);
};

const renderCaches = (caches) => {
  if (caches.error) {
    return [h("p", { className: "error" }, `⚠️ ${caches.error}`)];
  }
  const filter = h("input", {
    type: "search",
    className: "filter",
    placeholder: "Filter URLs",
    "aria-label": "Filter cached URLs",
  });
  const tables = caches.map((cache, i) => {
    const rows = cache.entries
      .toSorted(
        (a, b) =>
          (a.mime ?? "").localeCompare(b.mime ?? "") ||
          a.url.localeCompare(b.url),
      )
      .map((entry) =>
        h(
          "tr",
          { dataset: { url: entry.url.toLowerCase() } },
          h("td", {}, renderCacheEntryType(entry)),
          h("td", {}, entry.method),
          h("td", { className: "url" }, link(entry.url)),
          h("td", {}, entry.type ?? ""),
          h("td", {}, entry.status ?? ""),
        ),
      );
    return h(
      "details",
      { open: i === 0, className: "cache" },
      h(
        "summary",
        {},
        "Cache “",
        h("code", {}, cache.name),
        `” · ${cache.total} ${cache.total === 1 ? "entry" : "entries"}`,
        cache.total > cache.entries.length
          ? ` (showing ${cache.entries.length})`
          : "",
      ),
      h(
        "div",
        { className: "table-wrapper" },
        h(
          "table",
          {},
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              ["Type", "Method", "URL", "Response", "Status"].map((name) =>
                h("th", {}, name),
              ),
            ),
          ),
          h("tbody", {}, rows),
        ),
      ),
    );
  });
  filter.addEventListener("input", () => {
    const query = filter.value.trim().toLowerCase();
    for (const row of container.querySelectorAll("details.cache tbody tr")) {
      row.hidden = Boolean(query) && !row.dataset.url.includes(query);
    }
  });
  return [filter, ...tables];
};

const renderRegistration = (serviceWorker, tabId) => {
  const workerState = (worker) =>
    worker
      ? `${worker.state === "activated" ? "✅" : "⏳"} ${capitalize(worker.state)}`
      : "—";
  const rows = [
    ["Scope", serviceWorker.scope ? link(serviceWorker.scope) : "—"],
    ["Script", serviceWorker.scriptURL ? link(serviceWorker.scriptURL) : "—"],
    [
      "Controls this page",
      serviceWorker.controller
        ? "✅ Yes"
        : [
            "❌ No, reload the page to let the service worker take control ",
            h(
              "button",
              {
                type: "button",
                onclick: async () => {
                  await chrome.tabs.reload(tabId);
                  window.close();
                },
              },
              "Reload",
            ),
          ],
    ],
    ["Active worker", workerState(serviceWorker.active)],
    ["Waiting worker", workerState(serviceWorker.waiting)],
    ["Installing worker", workerState(serviceWorker.installing)],
    ["Update via cache", serviceWorker.updateViaCache ?? "—"],
    [
      "Navigation preload",
      serviceWorker.navigationPreload
        ? serviceWorker.navigationPreload.enabled
          ? `Enabled (header value “${serviceWorker.navigationPreload.headerValue}”)`
          : "Disabled"
        : "—",
    ],
  ];
  return h(
    "table",
    { className: "registration" },
    h(
      "tbody",
      {},
      rows.map(([label, value]) =>
        h("tr", {}, h("th", { scope: "row" }, label), h("td", {}, value)),
      ),
    ),
  );
};

/**
 * Renders the service worker script and its imports, and wires up the event
 * and import highlights. Returns the elements and a function to call once
 * the code is in the document.
 */
const renderScripts = (scripts) => {
  const blocks = new Map();
  const scriptSections = scripts.map((script) => {
    const block = codeBlock(script.code);
    blocks.set(script.id, block);
    const notes = [
      script.error
        ? h(
            "p",
            { className: "error" },
            `⚠️ Couldn't load this script: ${script.error}`,
          )
        : null,
      script.analysis.error
        ? h(
            "p",
            { className: "warning" },
            `⚠️ Couldn't parse this script, so imports and events may be missing: ${script.analysis.error.message}`,
          )
        : null,
    ];
    if (script.id === 0) {
      return h(
        "div",
        { className: "script", dataset: { scriptId: script.id } },
        notes,
        block,
      );
    }
    return h(
      "details",
      {
        className: "script imported",
        dataset: { scriptId: script.id },
        style: `--depth: ${script.depth}`,
      },
      h(
        "summary",
        {},
        `${"↳ ".repeat(script.depth)}`,
        h("code", {}, script.url),
      ),
      h("p", { className: "script-url" }, link(script.url, "Open the script")),
      notes,
      block,
    );
  });

  const eventNames = [
    ...new Set(
      scripts.flatMap((script) =>
        script.analysis.events.map(({ name }) => name),
      ),
    ),
  ].sort();
  const eventList = h(
    "ul",
    { className: "events" },
    eventNames.length
      ? eventNames.map((name) => {
          const count = scripts.reduce(
            (sum, script) =>
              sum +
              script.analysis.events.filter((event) => event.name === name)
                .length,
            0,
          );
          return h(
            "li",
            {},
            h(
              "label",
              {},
              h("input", { type: "checkbox", value: name }),
              ` ${name}`,
              count > 1 ? h("small", {}, ` ×${count}`) : null,
            ),
          );
        })
      : h("li", {}, "None found"),
  );

  const fontSize = h("input", {
    type: "range",
    min: 50,
    max: 120,
    step: 5,
    value: 75,
    "aria-label": "Code font size",
  });
  fontSize.addEventListener("input", () => {
    container.style.setProperty(
      "--code-font-size",
      `${fontSize.value / 100}rem`,
    );
  });

  const textNode = (scriptId) =>
    blocks.get(scriptId).querySelector("code").firstChild;
  const rangeIn = (scriptId, start, end) => {
    const node = textNode(scriptId);
    if (!node || end > node.length) {
      return null;
    }
    const range = new Range();
    range.setStart(node, start);
    range.setEnd(node, end);
    return range;
  };
  const reveal = (scriptId, range) => {
    for (
      let element = blocks.get(scriptId);
      element;
      element = element.parentElement
    ) {
      if (element instanceof HTMLDetailsElement) {
        element.open = true;
      }
    }
    const rect = range.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > innerHeight) {
      scrollBy({ top: rect.top - innerHeight / 3, behavior: "smooth" });
    }
  };

  /** Call once the code blocks are in the document and highlighted. */
  const activate = () => {
    if (!globalThis.Highlight || !CSS.highlights) {
      return;
    }
    // Underline the imported scripts that were loaded; a click on one
    // jumps to its code.
    const importHighlight = new Highlight();
    for (const script of scripts) {
      for (const entry of script.imports) {
        const range =
          entry.targetId !== null && rangeIn(script.id, entry.start, entry.end);
        if (range) {
          importHighlight.add(range);
        }
      }
    }
    CSS.highlights.set("swd-import", importHighlight);

    const eventHighlight = new Highlight();
    eventHighlight.priority = 1;
    CSS.highlights.set("swd-event", eventHighlight);
    eventList.addEventListener("change", (event) => {
      const checked = new Set(
        [...eventList.querySelectorAll("input:checked")].map(
          (input) => input.value,
        ),
      );
      eventHighlight.clear();
      let first = null;
      for (const script of scripts) {
        for (const { name, start, end } of script.analysis.events) {
          const range = checked.has(name) && rangeIn(script.id, start, end);
          if (range) {
            eventHighlight.add(range);
            if (name === event.target.value && event.target.checked) {
              first ??= { scriptId: script.id, range };
            }
          }
        }
      }
      if (first) {
        reveal(first.scriptId, first.range);
      }
    });
  };

  const codeSection = h("div", { className: "code-section" }, scriptSections);
  codeSection.addEventListener("click", (event) => {
    const code = event.target.closest?.("code");
    const section = code?.closest("[data-script-id]");
    if (!section || getSelection().type === "Range") {
      return;
    }
    const position = document.caretPositionFromPoint?.(
      event.clientX,
      event.clientY,
    );
    const offset =
      position?.offsetNode === code.firstChild ? position.offset : null;
    if (offset === null) {
      return;
    }
    const script = scripts[Number(section.dataset.scriptId)];
    const entry = script.imports.find(
      ({ start, end }) => offset >= start && offset <= end,
    );
    if (entry?.targetId !== null && entry?.targetId !== undefined) {
      const target = blocks.get(entry.targetId);
      target.closest("details").open = true;
      target
        .closest("details")
        .scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  return {
    elements: [
      h("h3", {}, "Events"),
      eventList,
      h(
        "h3",
        { className: "code-heading" },
        "Code ",
        h("small", {}, "(formatted)"),
        h("label", { className: "font-size" }, "🔠 ", fontSize),
      ),
      codeSection,
    ],
    activate,
  };
};

const init = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let info;
  try {
    info = await runInTab(tab.id, collectPageInfo);
  } catch (error) {
    showStatus(
      "🚫 Service Worker Detector can't inspect this page.",
      h("small", {}, error.message),
    );
    return;
  }
  if (!info) {
    showStatus("🚫 Service Worker Detector can't inspect this page.");
    return;
  }

  const sections = [];
  let activateScripts = () => {};
  const serviceWorker = info.serviceWorker;
  const swContent = [];
  if (!info.isSecureContext && !serviceWorker) {
    swContent.push(
      h(
        "p",
        { className: "status" },
        "🔒 Service workers need a secure context: HTTPS, or localhost.",
      ),
    );
  } else if (!serviceWorker) {
    swContent.push(
      h(
        "p",
        { className: "status" },
        "❌👷 No service worker is registered for this page.",
      ),
    );
  } else {
    swContent.push(renderRegistration(serviceWorker, tab.id));
    if (serviceWorker.source !== null) {
      const scripts = await loadScripts(
        serviceWorker.scriptURL,
        serviceWorker.source,
        (urls) => runInTab(tab.id, fetchScripts, [urls]),
      );
      const rendered = renderScripts(scripts);
      swContent.push(...rendered.elements);
      activateScripts = rendered.activate;
    } else if (serviceWorker.sourceError) {
      swContent.push(
        h(
          "p",
          { className: "error" },
          `⚠️ Couldn't load the service worker script: ${serviceWorker.sourceError}`,
        ),
      );
    }
  }
  sections.push(
    h(
      "details",
      { open: true, className: "section" },
      h("summary", {}, "👷 Service Worker"),
      swContent,
    ),
  );

  if (info.manifest) {
    sections.push(
      h(
        "details",
        { className: "section" },
        h("summary", {}, "📃 Web App Manifest"),
        renderManifest(info.manifest, codeBlock),
      ),
    );
  }
  if (info.caches && (info.caches.error || info.caches.length)) {
    const entries = info.caches.error
      ? 0
      : info.caches.reduce((sum, cache) => sum + cache.total, 0);
    sections.push(
      h(
        "details",
        { className: "section" },
        h(
          "summary",
          {},
          "🛢 Cache Storage",
          info.caches.error
            ? ""
            : h(
                "small",
                {},
                ` · ${info.caches.length} ${info.caches.length === 1 ? "cache" : "caches"}, ${entries} entries`,
              ),
        ),
        renderCaches(info.caches),
      ),
    );
  }

  container.replaceChildren(...sections);
  await highlightAll({ root: container, selector: "pre.code > code" });
  activateScripts();
  document.body.dataset.ready = "true";
};

init().catch((error) => {
  console.error(error);
  showStatus("⚠️ Something went wrong.", h("small", {}, error.message));
});
