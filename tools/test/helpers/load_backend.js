/**
 * 測試輔助模組：以 Node.js vm 載入 StockWatchlist_Full.js 並提供可自訂的 Apps Script 全域 mock（完全不連網）
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const BACKEND_PATH = path.resolve(__dirname, "..", "..", "..", "StockWatchlist_Full.js");
const BACKEND_CODE = fs.readFileSync(BACKEND_PATH, "utf8");

function createMockSheet(name, rows = [], formulas = null) {
  const data = rows.map((r) => r.slice());
  return {
    _name: name,
    _data: data,
    getName() {
      return name;
    },
    getLastRow() {
      return data.length;
    },
    getLastColumn() {
      return data.reduce((m, r) => Math.max(m, r.length), 0);
    },
    getDataRange() {
      return this.getRange(1, 1, Math.max(1, data.length), Math.max(1, this.getLastColumn()));
    },
    getRange(row, col, numRows = 1, numCols = 1) {
      if (typeof row === "string") {
        const a1Match = row.trim().match(/^([A-Z])(\d+)$/i);
        if (a1Match) {
          const parsedCol = a1Match[1].toUpperCase().charCodeAt(0) - 64;
          const parsedRow = parseInt(a1Match[2], 10);
          return this.getRange(parsedRow, parsedCol, 1, 1);
        }
        // 簡易支援其他範圍字串 (例如 "記錄!I1" 或 "A:A")
        return {
          getValue: () => "",
          setValue: () => this,
          setNumberFormat: () => this,
          clearContent: () => this,
          getSheet: () => this,
        };
      }
      const r0 = row - 1;
      const c0 = col - 1;
      const sliceValues = () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const srcRow = data[r0 + r] || [];
          const rowArr = [];
          for (let c = 0; c < numCols; c++) {
            rowArr.push(srcRow[c0 + c] !== undefined ? srcRow[c0 + c] : "");
          }
          out.push(rowArr);
        }
        return out;
      };
      const rangeObj = {
        getValues: sliceValues,
        getDisplayValues: () =>
          sliceValues().map((r) => r.map((cell) => (cell === null || cell === undefined ? "" : String(cell)))),
        getFormulas: () => {
          if (formulas) return formulas;
          return sliceValues().map((r) => r.map(() => ""));
        },
        getValue: () => {
          const v = sliceValues();
          return v[0] ? v[0][0] : "";
        },
        setValue: (val) => {
          while (data.length <= r0) data.push([]);
          data[r0][c0] = val;
          return rangeObj;
        },
        setValues: (vals) => {
          for (let r = 0; r < vals.length; r++) {
            while (data.length <= r0 + r) data.push([]);
            for (let c = 0; c < vals[r].length; c++) {
              data[r0 + r][c0 + c] = vals[r][c];
            }
          }
          return rangeObj;
        },
        setNumberFormat: () => rangeObj,
        setFontWeight: () => rangeObj,
        clearContent: () => {
          for (let r = 0; r < numRows; r++) {
            if (data[r0 + r]) {
              for (let c = 0; c < numCols; c++) {
                data[r0 + r][c0 + c] = "";
              }
            }
          }
          return rangeObj;
        },
      };
      return rangeObj;
    },
    setFrozenRows() {},
    clearContents() {
      data.length = 0;
    },
  };
}

function loadBackend(overrides = {}) {
  const logs = [];
  const propsStore = Object.assign({}, overrides.properties || {});
  const cacheStore = Object.assign({}, overrides.cache || {});
  const sheetMap = {};

  if (overrides.sheets) {
    for (const [name, rows] of Object.entries(overrides.sheets)) {
      sheetMap[name] = Array.isArray(rows) ? createMockSheet(name, rows) : rows;
    }
  }

  let fetchCalls = 0;
  const mockFetch = overrides.fetch || (() => {
    throw new Error("單元測試禁止實際連網 (UrlFetchApp.fetch 未提供 mock)");
  });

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
    setTimeout,
    clearTimeout,
    Logger: {
      log: (msg) => logs.push(String(msg)),
      getLog: () => logs.join("\n"),
    },
    Utilities: {
      formatDate: (date, _tz, fmt) => {
        const d = date instanceof Date ? date : new Date(date);
        const y = d.getFullYear();
        const m = d.getMonth() + 1;
        const day = d.getDate();
        const pad = (n) => String(n).padStart(2, "0");
        if (fmt === "yyyy-MM-dd") return `${y}-${pad(m)}-${pad(day)}`;
        if (fmt === "yyyy/MM/dd") return `${y}/${pad(m)}/${pad(day)}`;
        if (fmt === "yyyy/M/d") return `${y}/${m}/${day}`;
        if (fmt === "yyyyMMdd") return `${y}${pad(m)}${pad(day)}`;
        if (fmt === "HH:mm:ss") return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
        if (fmt === "HHmm") return `${pad(d.getHours())}${pad(d.getMinutes())}`;
        if (fmt === "u") {
          const dow = d.getDay();
          return String(dow === 0 ? 7 : dow);
        }
        return `${y}/${pad(m)}/${pad(day)}`;
      },
      sleep: () => {},
      newBlob: (str) => ({
        getBytes: () => Array.from(Buffer.from(String(str === undefined || str === null ? "" : str), "utf8")),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propsStore[k] !== undefined ? propsStore[k] : null),
        setProperty: (k, v) => {
          propsStore[k] = String(v);
        },
        deleteProperty: (k) => {
          delete propsStore[k];
        },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore[k] !== undefined ? cacheStore[k] : null),
        put: (k, v) => {
          cacheStore[k] = String(v);
        },
        remove: (k) => {
          delete cacheStore[k];
        },
        removeAll: (keys) => {
          (Array.isArray(keys) ? keys : []).forEach((k) => {
            delete cacheStore[k];
          });
        },
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getName: () => "MockSpreadsheet",
        getUrl: () => "https://example.invalid/spreadsheet",
        getSheetByName: (n) => sheetMap[n] || null,
        getSheets: () => Object.values(sheetMap),
        insertSheet: (n) => {
          sheetMap[n] = createMockSheet(n, []);
          return sheetMap[n];
        },
        getRange: () => ({
          getValue: () => "",
        }),
        toast: () => {},
      }),
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchCalls++;
        return mockFetch(url, opts);
      },
      fetchAll: (reqs) => {
        fetchCalls += reqs.length;
        return reqs.map((r) => mockFetch(typeof r === "string" ? r : r.url, r));
      },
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
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(BACKEND_CODE, sandbox, { filename: "StockWatchlist_Full.js" });

  return {
    ctx: sandbox,
    logs,
    propsStore,
    cacheStore,
    sheetMap,
    getFetchCalls: () => fetchCalls,
  };
}

module.exports = {
  loadBackend,
  createMockSheet,
};
