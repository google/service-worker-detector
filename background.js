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

// Shows the construction worker in the toolbar when a service worker controls
// the page. Browsers reset tab-specific icons and titles on navigation, so
// pages without a service worker get the default icon and title from the
// manifest.
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== "serviceWorkerStatus" || !sender.tab?.id) {
    return;
  }
  const tabId = sender.tab.id;
  chrome.action.setIcon({
    tabId,
    path: {
      16: "assets/icon-worker-16.png",
      32: "assets/icon-worker-32.png",
    },
  });
  chrome.action.setTitle({
    tabId,
    title: `✅👷 Active service worker found at ${message.scriptURL}`,
  });
});
