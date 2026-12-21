// ==UserScript==
// @name         Example: Back to top button
// @description  Adds a small "back to top" button to example.com. Replace this file with your own script.
// @version      1.0
// @match        https://example.com/*
// @grant        none
// @updateURL    https://abhotline1.github.io/scripts/scripts/example.user.js
// @downloadURL  https://abhotline1.github.io/scripts/scripts/example.user.js
// ==/UserScript==

(function () {
  'use strict';
  const b = document.createElement('button');
  b.textContent = '↑ Top';
  b.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999;padding:8px 12px;' +
    'border:none;border-radius:8px;background:#2563eb;color:#fff;font:14px system-ui;cursor:pointer';
  b.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  document.body.appendChild(b);
})();
