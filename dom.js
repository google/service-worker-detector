/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Everything the popup shows comes from the inspected page, so it builds the
// DOM with these helpers and never parses page data as HTML.

/**
 * Creates an element. `props` become properties where the element has them
 * (`className`, `htmlFor`, `open`, `href`, …), event listeners for `on*`
 * keys, and attributes otherwise. `null`, `undefined`, and `false` props and
 * children are skipped; strings become text nodes.
 * @param {string} tag
 * @param {object} [props]
 * @param {...(Node | string | number | null | undefined | false | Array)}
 *     children
 * @returns {HTMLElement}
 */
export const h = (tag, props = {}, ...children) => {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) {
      continue;
    }
    if (key.startsWith("on") && typeof value === "function") {
      element.addEventListener(key.slice(2), value);
    } else if (key === "dataset") {
      Object.assign(element.dataset, value);
    } else if (key in element) {
      element[key] = value;
    } else {
      element.setAttribute(key, value === true ? "" : value);
    }
  }
  element.append(
    ...children
      .flat(Infinity)
      .filter(
        (child) => child !== null && child !== undefined && child !== false,
      )
      .map((child) => (child instanceof Node ? child : String(child))),
  );
  return element;
};

/**
 * Resolves `url` and returns it if it uses one of `protocols`.
 * @returns {string | null}
 */
export const safeUrl = (url, base, protocols = ["http:", "https:"]) => {
  if (typeof url !== "string") {
    return null;
  }
  try {
    const resolved = new URL(url, base);
    return protocols.includes(resolved.protocol) ? resolved.href : null;
  } catch {
    return null;
  }
};

/** A link that opens in a new tab, or plain text for non-HTTP URLs. */
export const link = (url, text = url, base = undefined) => {
  const href = safeUrl(url, base);
  return href
    ? h("a", { href, title: href, target: "_blank", rel: "noopener" }, text)
    : h("span", { title: String(url) }, String(text));
};
