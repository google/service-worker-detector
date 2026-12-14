/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// End-to-end tests that load the extension into Chrome and drive the popup
// against a local test site.
//
// By default, Playwright launches Chrome for Testing (`npx playwright-core
// install chromium`, or point `CHROME_PATH` at a binary). To use a running
// Chrome started with `--remote-debugging-port` and
// `--enable-unsafe-extension-debugging` instead, set `CDP_URL`, for example
// `CDP_URL=http://127.0.0.1:9222 npm run test:e2e`.
//
// The tests run a copy of the extension with host permissions for the test
// site, since only a click on the toolbar button grants `activeTab`. They open
// `popup.html` in a tab of a second window, and the copy's popup inspects the
// active tab of the test window, which a `windowId` parameter names:
// `chrome.action.openPopup()` only works in a focused window, and focusing a
// window of a shared browser would pull it in front of the user's work.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { EXTENSION_FILES } from "../scripts/files.js";
import { startSite } from "./site.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const waitFor = async (check, message, timeout = 15_000) => {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    last = await check();
    if (last) {
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${message} (last: ${last})`);
};

let site;
let tempDir;
let browser;
let context;
let cdp;
let extensionId;
let worker;
let windowId;
let harnessWindowId;

const inWorker = (fn, arg) => worker.evaluate(fn, arg);

/** Opens `url` in the test window, waits for it to load, returns the tab ID. */
const openTab = async (url) => {
  const tab = await inWorker(
    ({ url, windowId }) => chrome.tabs.create({ url, windowId }),
    { url, windowId },
  );
  await waitFor(
    () =>
      inWorker(
        async (id) => (await chrome.tabs.get(id)).status === "complete",
        tab.id,
      ),
    `${url} to load`,
  );
  return tab.id;
};

const findPage = (url) =>
  waitFor(() => context.pages().find((page) => page.url() === url), url);

/** Opens a tab and waits until a service worker controls it. */
const openControlledTab = async (url) => {
  const tabId = await openTab(url);
  const page = await findPage(url);
  await page.waitForFunction(
    () => navigator.serviceWorker.controller !== null,
    null,
    {
      timeout: 15_000,
    },
  );
  return { tabId, page };
};

/** Opens the popup for the active tab of the test window. */
const openPopup = async () => {
  const url = `chrome-extension://${extensionId}/popup.html?windowId=${windowId}`;
  await inWorker(({ url, windowId }) => chrome.tabs.create({ url, windowId }), {
    url,
    windowId: harnessWindowId,
  });
  const popup = await findPage(url);
  await popup.waitForSelector(
    "body[data-ready], p.status:not(:first-child), main > p.status",
  );
  await popup.waitForFunction(
    () =>
      document.body.dataset.ready ||
      !document.querySelector("main").textContent.includes("Inspecting"),
  );
  return popup;
};

const texts = (locator) =>
  locator.evaluateAll((elements) =>
    elements.map((element) => element.textContent.trim()),
  );

before(async () => {
  site = await startSite();
  tempDir = await mkdtemp(join(tmpdir(), "swd-e2e-"));
  const extensionDir = join(tempDir, "extension");
  for (const file of EXTENSION_FILES) {
    await cp(join(ROOT, file), join(extensionDir, file), { recursive: true });
  }
  const manifestPath = join(extensionDir, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.host_permissions = ["http://127.0.0.1/*", "http://localhost/*"];
  // Chrome warns about `background.scripts`, which is only there for Firefox.
  delete manifest.background.scripts;
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  const popupPath = join(extensionDir, "popup.js");
  const popup = await readFile(popupPath, "utf8");
  const query = "{ active: true, currentWindow: true }";
  assert.ok(popup.includes(query), "popup.js queries the active tab");
  await writeFile(
    popupPath,
    popup.replace(
      query,
      `(new URLSearchParams(location.search).has("windowId")
        ? { active: true, windowId: Number(new URLSearchParams(location.search).get("windowId")) }
        : ${query})`,
    ),
  );

  if (process.env.CDP_URL) {
    browser = await chromium.connectOverCDP(process.env.CDP_URL);
    context = browser.contexts()[0];
    cdp = await browser.newBrowserCDPSession();
    ({ id: extensionId } = await cdp.send("Extensions.loadUnpacked", {
      path: extensionDir,
    }));
  } else {
    context = await chromium.launchPersistentContext(join(tempDir, "profile"), {
      executablePath: process.env.CHROME_PATH || undefined,
      headless: !process.env.HEADED,
      args: [
        `--disable-extensions-except=${extensionDir}`,
        `--load-extension=${extensionDir}`,
      ],
    });
  }
  worker = await waitFor(
    () =>
      context
        .serviceWorkers()
        .find((sw) =>
          extensionId
            ? sw.url().startsWith(`chrome-extension://${extensionId}/`)
            : sw.url().endsWith("/background.js"),
        ),
    "the extension service worker",
  );
  extensionId ??= new URL(worker.url()).host;
  ({ id: windowId } = await inWorker(() =>
    chrome.windows.create({ focused: false }),
  ));
  ({ id: harnessWindowId } = await inWorker(() =>
    chrome.windows.create({ focused: false }),
  ));
});

after(async () => {
  // Unregister the test site's service workers and caches, so the shared
  // browser keeps nothing from the tests.
  for (const page of context?.pages() ?? []) {
    if (page.url().startsWith(site.origin)) {
      await page
        .evaluate(async () => {
          for (const registration of await navigator.serviceWorker.getRegistrations()) {
            await registration.unregister();
          }
          for (const name of await caches.keys()) {
            await caches.delete(name);
          }
        })
        .catch(() => {});
    }
  }
  for (const id of [windowId, harnessWindowId]) {
    await inWorker((id) => chrome.windows.remove(id), id).catch(() => {});
  }
  if (cdp) {
    await cdp.send("Extensions.uninstall", { id: extensionId }).catch(() => {});
    await browser.close();
  } else {
    await context?.close();
  }
  site?.close();
  await rm(tempDir, { recursive: true, force: true });
});

describe("classic service worker on a page with a strict CSP", () => {
  let popup;

  before(async () => {
    await openControlledTab(`${site.origin}/classic/`);
    popup = await openPopup();
  });

  test("the toolbar title names the service worker", async () => {
    const tabId = await inWorker(
      async (windowId) =>
        (await chrome.tabs.query({ active: true, windowId }))[0].id,
      windowId,
    );
    const title = await waitFor(async () => {
      const title = await inWorker(
        (tabId) => chrome.action.getTitle({ tabId }),
        tabId,
      );
      return title.includes("/classic/sw.js") && title;
    }, "the toolbar title");
    assert.match(
      title,
      /^✅👷 Active service worker found at http:\/\/127\.0\.0\.1:\d+\/classic\/sw\.js$/,
    );
  });

  test("shows the registration", async () => {
    const rows = await popup
      .locator("table.registration tr")
      .evaluateAll((trs) =>
        Object.fromEntries(
          trs.map((tr) => [
            tr.cells[0].textContent.trim(),
            tr.cells[1].textContent.trim(),
          ]),
        ),
      );
    assert.equal(rows.Scope, `${site.origin}/classic/`);
    assert.equal(rows.Script, `${site.origin}/classic/sw.js`);
    assert.equal(rows["Controls this page"], "✅ Yes");
    assert.equal(rows["Active worker"], "✅ Activated");
  });

  test("lists the events of the script and all its imports", async () => {
    const events = await popup
      .locator(".events input")
      .evaluateAll((inputs) => inputs.map((input) => input.value));
    assert.deepEqual(events, [
      "activate",
      "fetch",
      "install",
      "notificationclick",
      "push",
      "sync",
    ]);
  });

  test("loads nested and cross-origin imports", async () => {
    const urls = await texts(popup.locator("details.imported > summary code"));
    assert.deepEqual(urls, [
      `${site.origin}/classic/lib.js`,
      `${site.cdnOrigin}/cdn/cdn-lib.js`,
      `${site.origin}/classic/nested.js`,
    ]);
    assert.equal(await popup.locator("details.imported .error").count(), 0);
  });

  test("formats the code and highlights it with the CSS Custom Highlight API", async () => {
    const code = await popup
      .locator(".script:not(.imported) code")
      .textContent();
    assert.match(code, /^importScripts\(\s*"lib\.js",/);
    assert.match(code, /\n {2}event\.respondWith\(/);
    // No token markup: one text node per code block.
    assert.equal(
      await popup
        .locator("pre.code code")
        .evaluateAll((codes) =>
          codes.every((code) => code.childNodes.length === 1),
        ),
      true,
    );
    const sizes = await popup.evaluate(() =>
      Object.fromEntries(
        [...CSS.highlights].map(([name, highlight]) => [name, highlight.size]),
      ),
    );
    // microlighter files `const` and `function` under `storage`, and control
    // flow under `keyword`.
    for (const name of ["storage", "keyword", "string"]) {
      assert.ok(sizes[name] > 2, `${name} highlights: ${sizes[name]}`);
    }
    // `lib.js`, the CDN script, and `nested.js`.
    assert.equal(sizes["swd-import"], 3);
  });

  test("checking an event highlights it, also in closed imports", async () => {
    const eventRanges = () =>
      popup.evaluate(() =>
        [...CSS.highlights.get("swd-event")].map((range) => range.toString()),
      );
    await popup.locator('.events input[value="fetch"]').check();
    assert.deepEqual(await eventRanges(), ['"fetch"']);
    const nested = popup.locator("details.imported").nth(2);
    assert.equal(await nested.evaluate((details) => details.open), false);
    await popup.locator('.events input[value="notificationclick"]').check();
    assert.deepEqual(await eventRanges(), ['"fetch"', '"notificationclick"']);
    assert.equal(await nested.evaluate((details) => details.open), true);
    await popup.locator('.events input[value="fetch"]').uncheck();
    assert.deepEqual(await eventRanges(), ['"notificationclick"']);
  });

  test("clicking an import specifier opens the imported script", async () => {
    const lib = popup.locator("details.imported").nth(0);
    await lib.evaluate((details) => (details.open = false));
    const point = await popup.evaluate(() => {
      const range = [...CSS.highlights.get("swd-import")].find(
        (range) => range.toString() === '"lib.js"',
      );
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await popup.mouse.click(point.x, point.y);
    await waitFor(
      () => lib.evaluate((details) => details.open),
      "lib.js to open",
    );
  });

  test("shows the manifest without interpreting it as HTML", async () => {
    await popup
      .locator("details.section", { hasText: "Web App Manifest" })
      .evaluate((details) => (details.open = true));
    assert.equal(await popup.locator("#injected").count(), 0);
    const rows = await popup
      .locator("table.manifest tr")
      .evaluateAll((trs) =>
        trs
          .filter((tr) => tr.cells.length === 2)
          .map((tr) => [
            tr.cells[0].textContent.trim(),
            tr.cells[1].textContent.trim(),
          ]),
      );
    const byLabel = Object.fromEntries(rows);
    assert.equal(byLabel.Name, '<img src=x id=injected onerror="alert(1)">');
    assert.equal(byLabel["Start URL"], `${site.origin}/classic/?source=pwa`);
    assert.equal(
      byLabel["Display override"],
      "window-controls-overlay, standalone",
    );
    assert.equal(byLabel["Theme color"], "#336699");
    assert.equal(
      await popup.locator("table.manifest .swatch").count(),
      1,
      "no swatch for an invalid color",
    );
    // Icons sorted by size, with the unknown size first.
    assert.deepEqual(
      rows
        .filter(([label]) => /^(\d+×\d+|\?|any)$/.test(label))
        .map(([label]) => label),
      ["?", "48×48", "512×512"],
    );
    assert.equal(byLabel.Inbox, `${site.origin}/classic/inbox`);
    assert.match(byLabel.share_target, /"action": "\/share"/);
  });

  test("shows the Cache Storage, with a filter", async () => {
    const section = popup.locator("details.section", {
      hasText: "Cache Storage",
    });
    await section.evaluate((details) => (details.open = true));
    assert.match(
      await section.locator("> summary").textContent(),
      /1 cache, 4 entries/,
    );
    assert.match(
      await section.locator("details.cache > summary").textContent(),
      /static-v1.*4 entries/,
    );
    assert.equal(await section.locator("img.preview").count(), 1);
    await section.locator("input.filter").fill("style");
    const visible = await section
      .locator("tbody tr:not([hidden]) td.url")
      .evaluateAll((cells) => cells.map((cell) => cell.textContent));
    assert.deepEqual(visible, [`${site.origin}/classic/style.css`]);
  });

  after(() => popup?.close());
});

describe("module service worker", () => {
  test("finds import statements", async () => {
    await openControlledTab(`${site.origin}/module/`);
    const popup = await openPopup();
    const events = await popup
      .locator(".events input")
      .evaluateAll((inputs) => inputs.map((input) => input.value));
    assert.deepEqual(events, [
      "activate",
      "install",
      "message",
      "periodicsync",
    ]);
    assert.deepEqual(
      await texts(popup.locator("details.imported > summary code")),
      [`${site.origin}/module/precache.js`],
    );
    await popup.close();
  });
});

describe("pages without an active service worker", () => {
  test("says so when no service worker is registered", async () => {
    await openTab(`${site.origin}/none/`);
    const popup = await openPopup();
    assert.match(
      await popup.locator("main").textContent(),
      /No service worker is registered for this page/,
    );
    await popup.close();
  });

  test("offers a reload when the service worker does not control the page yet", async () => {
    const url = `${site.origin}/pending/`;
    await openTab(url);
    const page = await findPage(url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    const popup = await openPopup();
    const controls = popup.locator("table.registration tr", {
      hasText: "Controls this page",
    });
    assert.match(await controls.textContent(), /❌ No, reload the page/);
    assert.equal(await controls.locator("button").textContent(), "Reload");
    await popup.close();
  });

  test("explains when it cannot inspect a page", async () => {
    await openTab("chrome://version/");
    const popup = await openPopup();
    assert.match(
      await popup.locator("main").textContent(),
      /can't inspect this page/,
    );
    await popup.close();
  });
});
