/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { h, link, safeUrl } from "./dom.js";

/** The manifest members with dedicated rendering, grouped. */
const GROUPS = [
  {
    name: "Identity",
    members: {
      id: "ID",
      name: "Name",
      short_name: "Short name",
      description: "Description",
      categories: "Categories",
      lang: "Language",
      dir: "Direction",
      iarc_rating_id: "IARC rating ID",
    },
  },
  {
    name: "Presentation",
    members: {
      start_url: "Start URL",
      scope: "Scope",
      display: "Display",
      display_override: "Display override",
      orientation: "Orientation",
      theme_color: "Theme color",
      background_color: "Background color",
    },
  },
  {
    name: "Related applications",
    members: {
      prefer_related_applications: "Prefer related applications",
      related_applications: "Related applications",
    },
  },
];
const IMAGE_LISTS = { icons: "Icons", screenshots: "Screenshots" };
const URL_MEMBERS = new Set(["start_url", "scope", "id"]);
const KNOWN_MEMBERS = new Set([
  ...GROUPS.flatMap((group) => Object.keys(group.members)),
  ...Object.keys(IMAGE_LISTS),
  "shortcuts",
]);

const isColor = (value) =>
  typeof value === "string" && globalThis.CSS?.supports?.("color", value);

/** Parses the first `sizes` entry, like `192x192`, or `any`. */
const parseSize = (sizes) => {
  const first = typeof sizes === "string" ? sizes.trim().split(/\s+/)[0] : "";
  if (first.toLowerCase() === "any") {
    return { label: "any", width: Infinity };
  }
  const match = /^(\d+)x(\d+)$/i.exec(first);
  return match
    ? { label: `${match[1]}×${match[2]}`, width: Number(match[1]) }
    : { label: "?", width: 0 };
};

const row = (label, ...value) =>
  h("tr", {}, h("td", {}, label), h("td", {}, ...value));

const renderValue = (key, value, baseUrl, codeBlock) => {
  if (URL_MEMBERS.has(key) && typeof value === "string") {
    return link(value, safeUrl(value, baseUrl) ?? value, baseUrl);
  }
  if (key.endsWith("_color") && isColor(value)) {
    return [
      h("span", { className: "swatch", style: `background: ${value}` }),
      value,
    ];
  }
  if (key === "related_applications" && Array.isArray(value)) {
    return value.map((app) =>
      h(
        "div",
        { className: "related-app" },
        h("strong", {}, String(app?.platform ?? "?")),
        " ",
        app?.url ? link(app.url, app.url, baseUrl) : String(app?.id ?? ""),
        app?.min_version
          ? h("small", {}, ` (min. version ${app.min_version})`)
          : null,
      ),
    );
  }
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
    return value.join(", ");
  }
  if (value !== null && typeof value === "object") {
    return codeBlock(JSON.stringify(value, null, 2), "json");
  }
  return String(value);
};

const renderImages = (images, baseUrl) =>
  images
    .filter((image) => image && typeof image === "object")
    .map((image) => ({ ...image, size: parseSize(image.sizes) }))
    .sort((a, b) => a.size.width - b.size.width)
    .map((image) => {
      const src = safeUrl(image.src, baseUrl, ["http:", "https:", "data:"]);
      const details = [
        image.type,
        image.purpose,
        image.form_factor,
        image.label,
      ]
        .filter((detail) => typeof detail === "string")
        .join(" · ");
      return row(
        image.size.label,
        src
          ? h("img", {
              className: "manifest-image",
              // The declared size, within limits that keep tiny and huge
              // images readable.
              style: `width: ${Math.min(Math.max(Number.isFinite(image.size.width) && image.size.width > 0 ? image.size.width : 48, 16), 96)}px`,
              src,
              alt: image.label ?? "",
              title: src,
              loading: "lazy",
            })
          : String(image.src ?? ""),
        details ? h("small", { className: "image-details" }, details) : null,
      );
    });

/**
 * Renders the web app manifest as tables, with unknown members as JSON.
 * @param {{url: string, json: object | null, error: string | null}} manifest
 * @param {(code: string, language: string) => HTMLElement} codeBlock Creates
 *     a code block for syntax highlighting.
 * @returns {HTMLElement[]}
 */
export const renderManifest = (manifest, codeBlock) => {
  const header = h(
    "p",
    { className: "manifest-url" },
    "Manifest URL: ",
    link(manifest.url),
  );
  if (manifest.error || !manifest.json || typeof manifest.json !== "object") {
    return [
      header,
      h(
        "p",
        { className: "error" },
        `⚠️ Couldn't load the manifest: ${manifest.error ?? "not a JSON object"}`,
      ),
    ];
  }
  const json = manifest.json;
  const baseUrl = manifest.url;
  const rows = [];
  const groupHeader = (name) => h("tr", {}, h("th", { colSpan: 2 }, name));

  for (const group of GROUPS) {
    const groupRows = Object.entries(group.members)
      .filter(([key]) => json[key] !== undefined)
      .map(([key, label]) =>
        row(label, renderValue(key, json[key], baseUrl, codeBlock)),
      );
    if (groupRows.length) {
      rows.push(groupHeader(group.name), ...groupRows);
    }
  }
  for (const [key, label] of Object.entries(IMAGE_LISTS)) {
    if (Array.isArray(json[key]) && json[key].length) {
      rows.push(groupHeader(label), ...renderImages(json[key], baseUrl));
    }
  }
  if (Array.isArray(json.shortcuts) && json.shortcuts.length) {
    rows.push(
      groupHeader("Shortcuts"),
      ...json.shortcuts.map((shortcut) =>
        row(
          String(shortcut?.name ?? "?"),
          link(
            shortcut?.url,
            safeUrl(shortcut?.url, baseUrl) ?? shortcut?.url,
            baseUrl,
          ),
        ),
      ),
    );
  }
  const others = Object.keys(json).filter((key) => !KNOWN_MEMBERS.has(key));
  if (others.length) {
    rows.push(
      groupHeader("Other members"),
      ...others.map((key) =>
        row(key, renderValue(key, json[key], baseUrl, codeBlock)),
      ),
    );
  }

  return [
    header,
    h(
      "table",
      { className: "manifest" },
      h("colgroup", {}, h("col", { className: "label" }), h("col")),
      h("tbody", {}, rows),
    ),
    h(
      "details",
      { className: "raw-manifest" },
      h("summary", {}, "Raw manifest"),
      codeBlock(JSON.stringify(json, null, 2), "json"),
    ),
  ];
};
