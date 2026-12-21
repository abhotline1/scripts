// ==UserScript==
// @name         Setup check (My Scripts)
// @description  Only runs on the My Scripts install page, to show that Tampermonkey is installed and working. Does nothing anywhere else.
// @version      1.0
// @match        https://abhotline1.github.io/scripts/*
// @run-at       document-start
// @grant        none
// @updateURL    https://abhotline1.github.io/scripts/scripts/setup-check.user.js
// @downloadURL  https://abhotline1.github.io/scripts/scripts/setup-check.user.js
// ==/UserScript==

(function () {
  'use strict';
  // Leave a mark on the install page; the page looks for it
  document.documentElement.setAttribute('data-userscripts-ok', '1');
  document.dispatchEvent(new CustomEvent('userscripts-ok'));
})();
