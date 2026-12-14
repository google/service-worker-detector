/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { format } from "./third_party/prettier/standalone.mjs";
import * as acorn from "./third_party/prettier/plugins/acorn.mjs";
import * as estree from "./third_party/prettier/plugins/estree.mjs";

/**
 * Formats JavaScript with Prettier. Returns the source unchanged, along with
 * the error, when it does not parse.
 * @param {string} source
 * @returns {Promise<{code: string, error: Error | null}>}
 */
export const formatCode = async (source) => {
  try {
    return {
      code: await format(source, { parser: "acorn", plugins: [acorn, estree] }),
      error: null,
    };
  } catch (error) {
    return { code: source, error };
  }
};
