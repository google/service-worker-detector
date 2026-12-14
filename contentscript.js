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

// Tells the background script when a service worker controls the page, so it
// can update the toolbar icon. The popup collects everything else on demand.
(() => {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  const report = () => {
    const controller = navigator.serviceWorker.controller;
    if (!controller) {
      return;
    }
    chrome.runtime
      .sendMessage({
        type: "serviceWorkerStatus",
        scriptURL: controller.scriptURL,
      })
      .catch(() => {
        // The extension was reloaded or updated.
      });
  };
  report();
  // A service worker can take control after the page loaded, for example
  // when it calls `clients.claim()` on its first installation.
  navigator.serviceWorker.addEventListener("controllerchange", report);
  // Pages restored from the back/forward cache get their toolbar icon reset.
  addEventListener("pageshow", (event) => {
    if (event.persisted) {
      report();
    }
  });
})();
