/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { parse } from "./third_party/acorn/acorn.mjs";
import { simple } from "./third_party/acorn-walk/walk.mjs";

/** Events of `ServiceWorkerGlobalScope` and the global scope it inherits. */
export const SERVICE_WORKER_EVENTS = new Set([
  "activate",
  "backgroundfetchabort",
  "backgroundfetchclick",
  "backgroundfetchfail",
  "backgroundfetchsuccess",
  "canmakepayment",
  "contentdelete",
  "cookiechange",
  "error",
  "fetch",
  "install",
  "languagechange",
  "message",
  "messageerror",
  "notificationclick",
  "notificationclose",
  "paymentrequest",
  "periodicsync",
  "push",
  "pushsubscriptionchange",
  "rejectionhandled",
  "sync",
  "unhandledrejection",
]);

const PARSE_OPTIONS = {
  ecmaVersion: "latest",
  allowHashBang: true,
};

/**
 * Parses a script, first as a classic script and then, for code with
 * `import` or `export` declarations, as a module.
 * @param {string} code
 * @returns {{ast: object | null, sourceType: "script" | "module" | null,
 *     error: {message: string, pos: number} | null}}
 */
export const parseScript = (code) => {
  let scriptError;
  for (const sourceType of ["script", "module"]) {
    try {
      return {
        ast: parse(code, { ...PARSE_OPTIONS, sourceType }),
        sourceType,
        error: null,
      };
    } catch (error) {
      scriptError ??= error;
    }
  }
  return {
    ast: null,
    sourceType: null,
    error: { message: scriptError.message, pos: scriptError.pos },
  };
};

/** Whether `node` is `self`, `globalThis`, or `this`. */
const isGlobalObject = (node) =>
  node.type === "ThisExpression" ||
  (node.type === "Identifier" &&
    (node.name === "self" || node.name === "globalThis"));

/** The name of a non-computed or string-literal member property. */
const getPropertyName = (member) => {
  if (!member.computed && member.property.type === "Identifier") {
    return member.property.name;
  }
  if (member.computed && typeof member.property.value === "string") {
    return member.property.value;
  }
  return null;
};

/** The value of a string literal or of a template literal without expressions. */
const getStaticString = (node) => {
  if (node?.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0].value.cooked;
  }
  return null;
};

/**
 * Finds the scripts that a service worker imports: the static arguments of
 * `importScripts()` and the sources of module `import` and `export` statements.
 * @param {object} ast
 * @returns {Array<{specifier: string, start: number, end: number,
 *     kind: "importScripts" | "import"}>} Positions are those of the string
 *     literals.
 */
export const findImports = (ast) => {
  const imports = [];
  const addModuleSource = (node) => {
    if (node.source) {
      imports.push({
        specifier: node.source.value,
        start: node.source.start,
        end: node.source.end,
        kind: "import",
      });
    }
  };
  simple(ast, {
    CallExpression(node) {
      const { callee } = node;
      const isImportScripts =
        (callee.type === "Identifier" && callee.name === "importScripts") ||
        (callee.type === "MemberExpression" &&
          isGlobalObject(callee.object) &&
          getPropertyName(callee) === "importScripts");
      if (!isImportScripts) {
        return;
      }
      for (const argument of node.arguments) {
        const specifier = getStaticString(argument);
        if (specifier !== null) {
          imports.push({
            specifier,
            start: argument.start,
            end: argument.end,
            kind: "importScripts",
          });
        }
      }
    },
    ImportDeclaration: addModuleSource,
    ExportNamedDeclaration: addModuleSource,
    ExportAllDeclaration: addModuleSource,
  });
  return imports.sort((a, b) => a.start - b.start);
};

/**
 * Finds the events that a service worker listens to, through
 * `addEventListener()` calls and `on<event>` handler assignments.
 * `addEventListener()` calls on objects other than the global scope only
 * count for known service worker events.
 * @param {object} ast
 * @returns {Array<{name: string, start: number, end: number}>} Positions are
 *     those of the event name literal or the handler property.
 */
export const findEvents = (ast) => {
  const events = [];
  simple(ast, {
    CallExpression(node) {
      const { callee } = node;
      let onGlobal;
      if (callee.type === "Identifier" && callee.name === "addEventListener") {
        onGlobal = true;
      } else if (
        callee.type === "MemberExpression" &&
        getPropertyName(callee) === "addEventListener"
      ) {
        onGlobal = isGlobalObject(callee.object);
      } else {
        return;
      }
      const [type] = node.arguments;
      const name = getStaticString(type);
      if (name && (onGlobal || SERVICE_WORKER_EVENTS.has(name))) {
        events.push({ name, start: type.start, end: type.end });
      }
    },
    AssignmentExpression(node) {
      const { left } = node;
      if (left.type === "MemberExpression" && isGlobalObject(left.object)) {
        const property = getPropertyName(left);
        if (property?.startsWith("on") && property.length > 2) {
          events.push({
            name: property.slice(2),
            start: left.property.start,
            end: left.property.end,
          });
        }
      } else if (
        left.type === "Identifier" &&
        left.name.startsWith("on") &&
        SERVICE_WORKER_EVENTS.has(left.name.slice(2))
      ) {
        events.push({
          name: left.name.slice(2),
          start: left.start,
          end: left.end,
        });
      }
    },
  });
  return events.sort((a, b) => a.start - b.start);
};

/**
 * Parses a script and finds its imports and events.
 * @param {string} code
 */
export const analyzeScript = (code) => {
  const { ast, sourceType, error } = parseScript(code);
  return {
    sourceType,
    error,
    imports: ast ? findImports(ast) : [],
    events: ast ? findEvents(ast) : [],
  };
};
