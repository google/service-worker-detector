/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Packs the extension into `dist/service-worker-detector-<version>.zip` for
// the Chrome Web Store. Run `npm run copy` first (`npm run zip` does).

import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { EXTENSION_FILES } from "./files.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

export const zipExtension = async () => {
  const { version } = JSON.parse(
    await readFile(new URL("manifest.json", `file://${ROOT}`), "utf8"),
  );
  const zipPath = `dist/service-worker-detector-${version}.zip`;
  await mkdir(new URL("dist/", `file://${ROOT}`), { recursive: true });
  await rm(new URL(zipPath, `file://${ROOT}`), { force: true });
  execFileSync(
    "zip",
    ["-r", "-X", "-q", zipPath, ...EXTENSION_FILES, "-x", "*.DS_Store"],
    { cwd: ROOT, stdio: "inherit" },
  );
  return `${ROOT}${zipPath}`;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`Created ${await zipExtension()}.`);
}
