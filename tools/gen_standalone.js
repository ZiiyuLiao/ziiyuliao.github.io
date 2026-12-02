#!/usr/bin/env node
/**
 * 重新產生獨立網頁版 realstock.html
 * 用法：
 *   node tools/gen_standalone.js [StockWatchlist_Full.js] [realstock.html]
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const repoRoot = path.resolve(__dirname, "..");
const srcPath = path.resolve(process.cwd(), process.argv[2] || path.join(repoRoot, "StockWatchlist_Full.js"));
const outPath = path.resolve(process.cwd(), process.argv[3] || path.join(repoRoot, "realstock.html"));

const code = fs.readFileSync(srcPath, "utf8");
const sandbox = {
  console,
  Date,
  Math,
  JSON,
  String,
  Number,
  Boolean,
  Array,
  Object,
  RegExp,
  Error,
  parseInt,
  parseFloat,
  isNaN,
  isFinite,
  encodeURIComponent,
  decodeURIComponent,
  Logger: { log: () => {}, getLog: () => "" },
  Utilities: {
    formatDate: () => "2026/12/02",
    sleep: () => {},
  },
  PropertiesService: {
    getScriptProperties: () => ({
      getProperty: () => "",
      setProperty: () => {},
      deleteProperty: () => {},
    }),
  },
  CacheService: {
    getScriptCache: () => ({
      get: () => null,
      put: () => {},
      remove: () => {},
    }),
  },
  HtmlService: {
    createHtmlOutput: (h) => ({
      getContent: () => h,
      setTitle: function () { return this; },
      addMetaTag: function () { return this; },
      setXFrameOptionsMode: function () { return this; },
    }),
    XFrameOptionsMode: { ALLOWALL: "ALLOWALL" },
  },
  ContentService: {
    createTextOutput: (t) => ({
      setMimeType: function () { return this; },
      getContent: () => t,
    }),
    MimeType: { JSON: "JSON" },
  },
};

vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: path.basename(srcPath) });

const html = sandbox.buildMobileAppHtml(null, true);
if (typeof html !== "string" || !html.includes("<!DOCTYPE html>")) {
  throw new Error("buildMobileAppHtml(null, true) 未回傳有效 HTML");
}

// 驗證內嵌 <script> 無語法錯誤
const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
if (!scriptMatch) {
  throw new Error("產生的 HTML 中找不到 <script> 區塊");
}
new vm.Script(scriptMatch[1], { filename: "realstock.inline.js" });

fs.writeFileSync(outPath, html, "utf8");
console.log(`Generated ${ path.relative(repoRoot, outPath) } (${ Buffer.byteLength(html, "utf8") } bytes), inline JS syntax OK.`);
