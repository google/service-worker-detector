/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Uploads and publishes the extension with the Chrome Web Store API (v2).
//
//   npm run publish-store -- status    Shows the item's current status.
//   npm run publish-store -- upload    Uploads a new package as a draft.
//   npm run publish-store              Uploads and submits it for review.
//   npm run publish-store -- submit    Submits the uploaded draft for review.
//   npm run publish-store -- cancel    Cancels the submission pending review.
//
// Authenticates as a service account that is linked to the publisher in the
// Developer Dashboard (Account > Service accounts). Reads the settings from
// `.env`, see `.env.example`. Run `npm run copy` first (`npm run
// publish-store` does).

import { execFileSync } from "node:child_process";
import { createSign } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { zipExtension } from "./zip.js";

const API = "https://chromewebstore.googleapis.com";
const SCOPE = "https://www.googleapis.com/auth/chromewebstore";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}
const {
  CWS_PUBLISHER_ID,
  CWS_ITEM_ID = "ofdigdofloanabjcaijfidkogmejlmjc",
  CWS_SERVICE_ACCOUNT,
  CWS_SERVICE_ACCOUNT_KEY_PATH,
  CWS_SERVICE_ACCOUNT_KEY,
} = process.env;

if (!CWS_PUBLISHER_ID) {
  throw new Error(
    "Set CWS_PUBLISHER_ID in .env to the publisher ID from the Developer " +
      "Dashboard URL.",
  );
}

const base64url = (value) => Buffer.from(value).toString("base64url");

/**
 * Gets an access token for the service account: through gcloud
 * impersonation with `CWS_SERVICE_ACCOUNT`, or by signing a JWT with the JSON
 * key from `CWS_SERVICE_ACCOUNT_KEY_PATH` or `CWS_SERVICE_ACCOUNT_KEY`.
 */
const getAccessToken = async () => {
  if (CWS_SERVICE_ACCOUNT) {
    return execFileSync(
      "gcloud",
      [
        "auth",
        "print-access-token",
        `--impersonate-service-account=${CWS_SERVICE_ACCOUNT}`,
        `--scopes=${SCOPE}`,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
    ).trim();
  }
  const keyJson = CWS_SERVICE_ACCOUNT_KEY_PATH
    ? await readFile(CWS_SERVICE_ACCOUNT_KEY_PATH, "utf8")
    : CWS_SERVICE_ACCOUNT_KEY;
  if (!keyJson) {
    throw new Error(
      "No credentials. Set CWS_SERVICE_ACCOUNT, CWS_SERVICE_ACCOUNT_KEY_PATH, " +
        "or CWS_SERVICE_ACCOUNT_KEY in .env.",
    );
  }
  const key = JSON.parse(keyJson);
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(
    JSON.stringify({ alg: "RS256", typ: "JWT", kid: key.private_key_id }),
  );
  const claims = base64url(
    JSON.stringify({
      iss: key.client_email,
      scope: SCOPE,
      aud: key.token_uri ?? "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  const signature = createSign("RSA-SHA256")
    .update(`${header}.${claims}`)
    .sign(key.private_key, "base64url");
  const response = await fetch(
    key.token_uri ?? "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${header}.${claims}.${signature}`,
      }),
    },
  );
  const json = await response.json();
  if (!response.ok) {
    throw new Error(`Token request failed: ${JSON.stringify(json)}`);
  }
  return json.access_token;
};

const item = `publishers/${CWS_PUBLISHER_ID}/items/${CWS_ITEM_ID}`;

const call = async (token, method, url, body, contentType) => {
  const response = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(contentType ? { "content-type": contentType } : {}),
    },
    body,
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  if (!response.ok) {
    throw new Error(
      `${method} ${url} failed with ${response.status}: ${JSON.stringify(json, null, 2)}`,
    );
  }
  return json;
};

const fetchStatus = (token) =>
  call(token, "GET", `${API}/v2/${item}:fetchStatus`);

const upload = async (token) => {
  const zipPath = await zipExtension();
  console.log(`Uploading ${zipPath}…`);
  let result = await call(
    token,
    "POST",
    `${API}/upload/v2/${item}:upload`,
    await readFile(zipPath),
    "application/zip",
  );
  // Large packages are processed asynchronously.
  while (result.uploadState === "IN_PROGRESS") {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const status = await fetchStatus(token);
    result = status.lastAsyncUploadState
      ? { ...result, uploadState: status.lastAsyncUploadState }
      : status;
  }
  if (result.uploadState && result.uploadState !== "SUCCEEDED") {
    throw new Error(`Upload failed: ${JSON.stringify(result, null, 2)}`);
  }
  return result;
};

const publish = (token) =>
  call(
    token,
    "POST",
    `${API}/v2/${item}:publish`,
    JSON.stringify({ publishType: "DEFAULT_PUBLISH" }),
    "application/json",
  );

const command = process.argv[2] ?? "publish";
const token = await getAccessToken();
if (command === "status") {
  console.log(JSON.stringify(await fetchStatus(token), null, 2));
} else if (command === "upload") {
  console.log(JSON.stringify(await upload(token), null, 2));
} else if (command === "cancel") {
  console.log(
    JSON.stringify(
      await call(
        token,
        "POST",
        `${API}/v2/${item}:cancelSubmission`,
        "{}",
        "application/json",
      ),
      null,
      2,
    ),
  );
} else if (command === "submit") {
  console.log(JSON.stringify(await publish(token), null, 2));
} else if (command === "publish") {
  console.log(JSON.stringify(await upload(token), null, 2));
  console.log(JSON.stringify(await publish(token), null, 2));
} else {
  console.error(
    `Unknown command "${command}". Use status, upload, submit, cancel, or publish.`,
  );
  process.exit(1);
}
