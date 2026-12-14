/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Copies the runtime dependencies from `node_modules/` into `third_party/`,
// where the extension loads them from. Run `npm run copy` after `npm install`
// or after updating a dependency.

import { copyFile, mkdir, rm } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const FILES = {
  acorn: ["dist/acorn.mjs", "LICENSE"],
  "acorn-walk": ["dist/walk.mjs", "LICENSE"],
  prettier: [
    "standalone.mjs",
    "plugins/acorn.mjs",
    "plugins/estree.mjs",
    "LICENSE",
  ],
  microlighter: [
    "dist/index.js",
    "dist/highlight.js",
    "dist/grammar-dependencies.js",
    "dist/grammars/javascript.js",
    "dist/grammars/json.js",
    "dist/themes/github.css",
    "LICENSE",
  ],
};

await rm(new URL("third_party/", root), { recursive: true, force: true });
for (const [name, files] of Object.entries(FILES)) {
  for (const file of files) {
    // Keep the folder structure below `dist/`, since microlighter loads its
    // grammars from `./grammars/`.
    const target = new URL(
      `third_party/${name}/${file.replace(/^dist\//, "")}`,
      root,
    );
    await mkdir(new URL("./", target), { recursive: true });
    await copyFile(new URL(`node_modules/${name}/${file}`, root), target);
  }
}
console.log(`Copied ${Object.keys(FILES).join(", ")} to third_party/.`);
