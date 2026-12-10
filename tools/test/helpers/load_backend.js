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
  let maxCols = data.reduce((m, r) => Math.max(m, r.length), 0) || 26;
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
    getMaxColumns() {
      return Math.max(maxCols, this.getLastColumn());
    },
    insertColumnsAfter(afterPos, howMany) {
      maxCols = this.getMaxColumns() + (Number(howMany) || 0);
      return this;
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
        setFormulas: (vals) => {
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
        setBackground: () => rangeObj,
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
    setColumnWidth() {
      return this;
    },
    hideSheet() {
      this._hidden = true;
      return this;
    },
    isSheetHidden() {
      return !!this._hidden;
    },
    appendRow(rowArr) {
      data.push(Array.isArray(rowArr) ? rowArr.slice() : []);
      return this;
    },
    deleteRows(rowPosition, howMany) {
      data.splice(rowPosition - 1, howMany || 1);
      return this;
    },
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
  let spreadsheetOpenCalls = 0;
  const mockFetch = overrides.fetch || (() => {
    throw new Error("單元測試禁止實際連網 (UrlFetchApp.fetch 未提供 mock)");
  });
  const triggers = [];
  let triggerSeq = 1;
  let uuidSeq = 1;
  const menus = [];

  const fixedNowMs = overrides.now instanceof Date
    ? overrides.now.getTime()
    : (typeof overrides.now === "number" && isFinite(overrides.now) ? overrides.now : null);
  let SandboxDate = Date;
  if (fixedNowMs !== null) {
    const RealDate = Date;
    function MockDate(...args) {
      if (!(this instanceof MockDate)) {
        return new RealDate(fixedNowMs).toString();
      }
      if (args.length === 0) {
        return new RealDate(fixedNowMs);
      }
      return new RealDate(...args);
    }
    Object.setPrototypeOf(MockDate, RealDate);
    MockDate.prototype = RealDate.prototype;
    MockDate.now = () => fixedNowMs;
    MockDate.parse = RealDate.parse.bind(RealDate);
    MockDate.UTC = RealDate.UTC.bind(RealDate);
    SandboxDate = MockDate;
  }

  const sandbox = {
    console,
    Date: SandboxDate,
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
    URLSearchParams,
    setTimeout,
    clearTimeout,
    Logger: {
      log: (msg) => logs.push(String(msg)),
      getLog: () => logs.join("\n"),
    },
    Utilities: {
      formatDate: (date, _tz, fmt) => {
        const d0 = date instanceof Date ? date : new Date(date);
        const isTaipei = !_tz || String(_tz).includes("Taipei");
        const d = isTaipei ? new Date(d0.getTime() + 8 * 3600000) : d0;
        const y = isTaipei ? d.getUTCFullYear() : d.getFullYear();
        const m = (isTaipei ? d.getUTCMonth() : d.getMonth()) + 1;
        const day = isTaipei ? d.getUTCDate() : d.getDate();
        const hrs = isTaipei ? d.getUTCHours() : d.getHours();
        const mins = isTaipei ? d.getUTCMinutes() : d.getMinutes();
        const secs = isTaipei ? d.getUTCSeconds() : d.getSeconds();
        const dowRaw = isTaipei ? d.getUTCDay() : d.getDay();
        const pad = (n) => String(n).padStart(2, "0");
        if (fmt === "yyyy-MM-dd") return `${y}-${pad(m)}-${pad(day)}`;
        if (fmt === "yyyy/MM/dd") return `${y}/${pad(m)}/${pad(day)}`;
        if (fmt === "yyyy/M/d") return `${y}/${m}/${day}`;
        if (fmt === "yyyyMMdd") return `${y}${pad(m)}${pad(day)}`;
        if (fmt === "MM/dd HH:mm:ss") return `${pad(m)}/${pad(day)} ${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
        if (fmt === "MM/dd HH:mm") return `${pad(m)}/${pad(day)} ${pad(hrs)}:${pad(mins)}`;
        if (fmt === "yyyy/MM/dd HH:mm:ss") return `${y}/${pad(m)}/${pad(day)} ${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
        if (fmt === "HH:mm:ss") return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
        if (fmt === "HHmm") return `${pad(hrs)}${pad(mins)}`;
        if (fmt === "u") {
          return String(dowRaw === 0 ? 7 : dowRaw);
        }
        return `${y}/${pad(m)}/${pad(day)}`;
      },
      sleep: () => {},
      getUuid: () => `uuid_${uuidSeq++}_${Date.now()}`,
      newBlob: (str) => ({
        getBytes: () => Array.from(Buffer.from(String(str === undefined || str === null ? "" : str), "utf8")),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propsStore[k] !== undefined ? propsStore[k] : null),
        getProperties: () => Object.assign({}, propsStore),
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
        getAll: (keys) => {
          const out = {};
          (Array.isArray(keys) ? keys : []).forEach((k) => {
            if (cacheStore[k] !== undefined) out[k] = cacheStore[k];
          });
          return out;
        },
        put: (k, v) => {
          cacheStore[k] = String(v);
        },
        putAll: (valuesObj) => {
          if (valuesObj && typeof valuesObj === "object") {
            for (const [k, v] of Object.entries(valuesObj)) {
              cacheStore[k] = String(v);
            }
          }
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
      flush: () => {},
      getActiveSpreadsheet: () => {
        spreadsheetOpenCalls++;
        return {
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
        };
      },
      getUi: () => {
        const createMenuObj = (title) => {
          const menu = {
            _title: title,
            _items: [],
            _subMenus: [],
            addItem(label, fnName) {
              this._items.push({ label, fnName });
              return this;
            },
            addSeparator() {
              return this;
            },
            addSubMenu(sub) {
              this._subMenus.push(sub);
              return this;
            },
            addToUi() {
              menus.push(this);
              return this;
            },
          };
          return menu;
        };
        return {
          createMenu: createMenuObj,
          alert: () => {},
        };
      },
    },
    ScriptApp: overrides.ScriptApp || {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => {
        const idx = triggers.indexOf(t);
        if (idx !== -1) triggers.splice(idx, 1);
      },
      newTrigger: (handlerName) => {
        const spec = {
          _id: "trig_" + (triggerSeq++),
          _handler: String(handlerName || ""),
          _afterMs: null,
          _atHour: null,
          _nearMinute: null,
          _everyDays: null,
          _everyMinutes: null,
          _tz: null,
          getHandlerFunction: () => String(handlerName || ""),
          getUniqueId: function () { return this._id; },
        };
        const builder = {
          timeBased: () => builder,
          forSpreadsheet: () => builder,
          onEdit: () => builder,
          after: (ms) => { spec._afterMs = ms; return builder; },
          atHour: (h) => { spec._atHour = h; return builder; },
          nearMinute: (m) => { spec._nearMinute = m; return builder; },
          everyDays: (d) => { spec._everyDays = d; return builder; },
          everyMinutes: (m) => { spec._everyMinutes = m; return builder; },
          inTimezone: (tz) => { spec._tz = tz; return builder; },
          create: () => {
            triggers.push(spec);
            return spec;
          },
        };
        return builder;
      },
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
    triggers,
    menus,
    getFetchCalls: () => fetchCalls,
    getSpreadsheetOpenCalls: () => spreadsheetOpenCalls,
    resetSpreadsheetOpenCalls: () => { spreadsheetOpenCalls = 0; },
  };
}

module.exports = {
  loadBackend,
  createMockSheet,
};
