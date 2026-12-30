/* Helpers shared by the display, quizmaster and audience pages. */
(function () {
  'use strict';

  function money(currency, value) {
    return currency + Number(value || 0).toLocaleString('en-US');
  }

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
    return node;
  }

  function storage(key, value) {
    try {
      if (value === undefined) return window.localStorage.getItem(key);
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    } catch (e) { /* private mode or blocked storage */ }
    return value;
  }

  /** Server sends "milliseconds left"; this turns it into a local countdown immune to clock skew. */
  function Countdown() {
    var deadline = 0;
    var frozen = 0;
    var running = false;
    return {
      set: function (remainingMs, isRunning) {
        frozen = remainingMs;
        running = isRunning;
        deadline = Date.now() + remainingMs;
      },
      ms: function () {
        return running ? Math.max(0, deadline - Date.now()) : frozen;
      },
      seconds: function () {
        return Math.ceil(this.ms() / 1000);
      }
    };
  }

  window.Game = { money: money, $: $, el: el, clear: clear, storage: storage, Countdown: Countdown };
})();
