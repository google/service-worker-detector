# 👷 Service Worker Detector

## 💻 💬 Description

This extension detects if a website registers a
[service worker](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorker)
by reading the `navigator.serviceWorker.controller`
[property](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerContainer/controller).
This read-only property of the `ServiceWorkerContainer` interface only returns a `ServiceWorker`
object if its state is `activated`. It returns `null` if the request is a force refresh
(shift + refresh) or if there is no active worker. The toolbar icon shows a construction
worker when the page is controlled by a service worker.

Clicking the icon opens a popup with these sections:

- **Service worker:** the registration (scope, `updateViaCache`, navigation preload, and
  the active, waiting, and installing workers), the formatted and syntax-highlighted
  source of the service worker script, and the source of every script it pulls in with
  `importScripts()` or module `import` statements, up to three levels deep. Click an
  underlined import to jump to that script. A checklist of the events the worker listens
  for highlights the matching handlers in the code.
- **Web app manifest:** identity, presentation, icons, screenshots, shortcuts, and every
  other member, plus the raw JSON.
- **Cache Storage:** all caches and their entries, with a URL filter.

⚠️ If a service worker is registered but does not control the page yet, the popup offers
a button to reload the page.

The extension only runs code in a page when you click its icon, and it sends no data
anywhere.

This is not an officially supported Google product.

## 🖥 🔫 Screenshots

![Screenshot of the service worker code view](store_assets/screenshot-1-code.png)

![Screenshot of the web app manifest view](store_assets/screenshot-2-manifest.png)

![Screenshot of the Cache Storage view](store_assets/screenshot-3-cache.png)

## 🔧 🛍 Installation

Install the Service Worker Detector extension for your favorite browser:

- [Google Chrome](https://chrome.google.com/webstore/detail/service-worker-detector/ofdigdofloanabjcaijfidkogmejlmjc)
- [Opera](https://addons.opera.com/extensions/details/service-worker-detector/)
- [Mozilla Firefox](https://addons.mozilla.org/firefox/addon/service-worker-detector/)
- [Microsoft Edge (Chromium-based)](https://microsoftedge.microsoft.com/addons/detail/jcdnchdgholdalglebcklkbhlnhnlhon)
- [Apple Safari](https://apps.apple.com/app/service-worker-detector/id1530808337)

## 🛠 🧪 Development

The extension is plain JavaScript with no build step. It relies on these libraries:

- [Acorn](https://github.com/acornjs/acorn) and acorn-walk to find imports and event
  listeners in service worker scripts.
- [Prettier](https://prettier.io/) (standalone, with its Acorn parser plugin) to format
  minified scripts.
- [microlighter](https://github.com/davatron5000/microlighter) for syntax highlighting
  with the [CSS Custom Highlight API](https://developer.mozilla.org/en-US/docs/Web/API/CSS_Custom_Highlight_API).

The libraries are regular npm dependencies. `npm run copy` copies the files the extension
needs from `node_modules` into `third_party/`, which is where `popup.js` imports them from.

```sh
npm install
npm run copy      # copy the libraries into third_party/
npm run lint      # ESLint and Stylelint
npm run fix       # format with Prettier
npm run test:unit # analysis, formatting, and script loading
npm run test:e2e  # end-to-end tests in Chrome, see below
npm run zip       # package dist/service-worker-detector-<version>.zip
```

To load the extension locally, run `npm install && npm run copy`, then load the folder as an
unpacked extension.

The end-to-end tests serve a test site on two local ports and drive the popup in Chrome.
By default, they launch Chrome for Testing (`npx playwright-core install chromium`, or set
`CHROME_PATH` to a Chrome binary). To use a running Chrome started with
`--remote-debugging-port=9222` and `--enable-unsafe-extension-debugging` instead, run
`CDP_URL=http://127.0.0.1:9222 npm run test:e2e`.

### Publishing to the Chrome Web Store

`npm run publish-store -- <command>` talks to the
[Chrome Web Store API](https://developer.chrome.com/docs/webstore/api), where `<command>`
is `status`, `upload`, `submit` (upload and submit for review), `cancel`, or `publish`.
Copy `.env.example` to `.env` and fill in the service account settings described there.

## 📄 💼 License

Copyright 2017 Google Inc. All rights reserved.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

[http://www.apache.org/licenses/LICENSE-2.0](http://www.apache.org/licenses/LICENSE-2.0)

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
