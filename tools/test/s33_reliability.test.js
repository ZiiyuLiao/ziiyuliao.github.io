const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { loadBackend } = require("./helpers/load_backend");

function flushMicrotasks() {
  return new Promise((resolve) => setImmediate(resolve));
}

function extractInlineScript(html) {
  const m = String(html || "").match(/<script>([\s\S]*?)<\/script>/i);
  if (!m) throw new Error("Inline <script> not found in HTML");
  return m[1];
}

function createFrontendEnv({
  standalone,
  initialData = null,
  isGas = false,
  nowMs = Date.parse("2026-12-09T10:00:00+08:00"),
  localStorageInit = {},
  fetchImpl = null,
  gasRunImpl = null,
  abortControllerEnabled = true,
} = {}) {
  const { ctx } = loadBackend();
  const useStandalone = standalone !== undefined ? standalone : !isGas && !initialData;
  const html = ctx.buildMobileAppHtml(initialData, useStandalone);
  const scriptCode = extractInlineScript(html);

  let currentNowMs = nowMs;
  const timers = new Map();
  const intervals = new Map();
  let nextTimerId = 1;

  const elements = new Map();
  function makeEl(id) {
    return {
      id,
      innerText: "",
      textContent: "",
      innerHTML: "",
      value: "",
      className: "",
      title: "",
      scrollTop: 0,
      clientWidth: 375,
      clientHeight: 667,
      offsetParent: null,
      style: { display: id === "settings-box" || id === "version-update-banner" ? "none" : "", opacity: "1" },
      classList: {
        _set: new Set(),
        toggle(cls, force) {
          if (force === undefined) {
            if (this._set.has(cls)) this._set.delete(cls);
            else this._set.add(cls);
          } else if (force) {
            this._set.add(cls);
          } else {
            this._set.delete(cls);
          }
        },
        contains(cls) {
          return this._set.has(cls);
        },
      },
      getBoundingClientRect() {
        return { top: 0, left: 0, right: 355, bottom: 100, width: 355, height: 100 };
      },
      querySelectorAll() {
        return [];
      },
      querySelector() {
        return {
          style: {},
          innerText: "",
          innerHTML: "",
          setAttribute() {},
          addEventListener() {},
          getBoundingClientRect() {
            return { top: 0, left: 0, right: 340, bottom: 150, width: 340, height: 150 };
          },
        };
      },
    };
  }
  function getEl(id) {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  }

  const storageMap = new Map(Object.entries(localStorageInit));
  const storageStats = {
    getCalls: [],
    setCalls: [],
    removeCalls: [],
    throwOnSetKey: null,
  };
  const localStorageMock = {
    getItem(k) {
      storageStats.getCalls.push(String(k));
      return storageMap.has(String(k)) ? storageMap.get(String(k)) : null;
    },
    setItem(k, v) {
      const key = String(k);
      storageStats.setCalls.push({ key, value: String(v), atMs: currentNowMs });
      if (storageStats.throwOnSetKey === key) {
        const err = new Error("QuotaExceededError");
        err.name = "QuotaExceededError";
        throw err;
      }
      storageMap.set(key, String(v));
    },
    removeItem(k) {
      const key = String(k);
      storageStats.removeCalls.push(key);
      storageMap.delete(key);
    },
  };

  const docListeners = {};
  const winListeners = {};
  const documentMock = {
    visibilityState: "visible",
    body: makeEl("body"),
    documentElement: { clientWidth: 375, clientHeight: 667 },
    getElementById(id) {
      return getEl(id);
    },
    querySelectorAll() {
      return [];
    },
    querySelector() {
      return null;
    },
    addEventListener(type, fn) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
  };

  const abortSignals = [];
  class MockAbortController {
    constructor() {
      this.signal = {
        aborted: false,
        _listeners: [],
        addEventListener(type, fn) {
          if (type === "abort") this._listeners.push(fn);
        },
      };
      abortSignals.push(this.signal);
    }
    abort() {
      if (this.signal.aborted) return;
      this.signal.aborted = true;
      for (const fn of this.signal._listeners) {
        try {
          fn();
        } catch (_) {}
      }
    }
  }

  const CustomDate = class extends Date {
    constructor(...args) {
      if (args.length === 0) super(currentNowMs);
      else super(...args);
    }
    static now() {
      return currentNowMs;
    }
  };

  let activeFetchImpl =
    fetchImpl ||
    function () {
      return new Promise(() => {});
    };

  const windowObj = {
    Date: CustomDate,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    JSON,
    Error,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    URLSearchParams,
    localStorage: localStorageMock,
    document: documentMock,
    location: { pathname: "/realstock.html", search: "", hash: "", replace() {} },
    history: { replaceState() {} },
    innerHeight: 667,
    pageYOffset: 0,
    addEventListener(type, fn) {
      if (!winListeners[type]) winListeners[type] = [];
      winListeners[type].push(fn);
    },
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.set(id, { id, fn, dueMs: currentNowMs + Number(ms || 0), delayMs: Number(ms || 0) });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    setInterval(fn, ms) {
      const id = nextTimerId++;
      intervals.set(id, { id, fn, intervalMs: Number(ms || 0) });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    fetch(url, opts) {
      return activeFetchImpl(url, opts);
    },
  };
  if (abortControllerEnabled) {
    windowObj.AbortController = MockAbortController;
  }
  if (isGas) {
    windowObj.google = {
      script: {
        run:
          gasRunImpl ||
          {
            withSuccessHandler(okFn) {
              this._ok = okFn;
              return this;
            },
            withFailureHandler(failFn) {
              this._fail = failFn;
              return this;
            },
            getMobileWatchlistData() {},
          },
      },
    };
  }
  windowObj.window = windowObj;

  const sandbox = vm.createContext(windowObj);
  vm.runInContext(scriptCode, sandbox);

  function advanceTime(deltaMs) {
    currentNowMs += deltaMs;
    const due = Array.from(timers.values())
      .filter((t) => t.dueMs <= currentNowMs)
      .sort((a, b) => a.dueMs - b.dueMs || a.id - b.id);
    for (const t of due) {
      if (timers.has(t.id)) {
        timers.delete(t.id);
        t.fn();
      }
    }
  }

  function setNowMs(ms) {
    currentNowMs = ms;
  }

  function triggerDocEvent(type, ev = {}) {
    (docListeners[type] || []).forEach((fn) => fn(ev));
  }

  function triggerWinEvent(type, ev = {}) {
    (winListeners[type] || []).forEach((fn) => fn(ev));
  }

  return {
    sandbox,
    elements,
    getEl,
    storageMap,
    storageStats,
    timers,
    intervals,
    abortSignals,
    advanceTime,
    setNowMs,
    getNowMs: () => currentNowMs,
    setFetchImpl(fn) {
      activeFetchImpl = fn;
    },
    triggerDocEvent,
    triggerWinEvent,
  };
}

test("s33 §1：requestData 逾時與單次結算（一般 25s、強制刷新 45s、AbortController 中止、晚到回應忽略、GAS 計時器逾時、refreshHoldings 60s 保底重置、pageshow bfcache 補刷、version.json 15s 逾時）", async () => {
  // 1. 一般請求（force !== true）卡住 25 秒觸發 onFail('timeout')，AbortController.abort() 被呼叫，晚到的成功回應被忽略（單次結算）
  {
    let lateResolve = null;
    const env = createFrontendEnv({
      localStorageInit: { APP_API_URL: "https://example.test/exec", APP_API_TOKEN: "tok123" },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) {
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ version: "2026.12.01-1" }) });
        }
        return new Promise((resolve) => {
          lateResolve = resolve;
        });
      },
    });
    env.timers.clear();
    env.abortSignals.length = 0;

    const outcomes = [];
    env.sandbox.requestData(
      false,
      "holdings",
      "1",
      (d) => outcomes.push({ type: "ok", d }),
      (reason) => outcomes.push({ type: "fail", reason })
    );

    assert.equal(env.abortSignals.length, 1);
    assert.equal(env.abortSignals[0].aborted, false);

    // 24.9 秒尚未逾時
    env.advanceTime(24999);
    assert.equal(outcomes.length, 0);
    assert.equal(env.abortSignals[0].aborted, false);

    // 滿 25 秒觸發 timeout 與 abort
    env.advanceTime(1);
    assert.deepEqual(outcomes, [{ type: "fail", reason: "timeout" }]);
    assert.equal(env.abortSignals[0].aborted, true);

    // 晚到的成功回應到達後必須被忽略（onOk 不再被呼叫）
    lateResolve({ json: () => Promise.resolve({ pocket: "1", updateTime: "10:01:00" }) });
    await flushMicrotasks();
    assert.equal(outcomes.length, 1, "單次結算：逾時後晚到的 onOk 必須忽略");
  }

  // 2. 強制刷新（force === true）25 秒尚不逾時、滿 45 秒觸發 onFail('timeout')；fetchLatestData 顯示「連線逾時」且按鈕恢復
  {
    const env = createFrontendEnv({
      localStorageInit: { APP_API_URL: "https://example.test/exec", APP_API_TOKEN: "tok123", APP_POCKET: "1" },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) {
          return new Promise(() => {}); // 同時測 version.json 卡住
        }
        return new Promise(() => {});
      },
    });
    env.timers.clear();

    env.sandbox.fetchLatestData(true);
    assert.equal(env.getEl("time-label").innerText, "更新中...");
    assert.equal(env.getEl("btn-refresh").style.opacity, "0.7");

    // 15 秒時 version.json 逾時靜默清理，不影響 fetchLatestData
    env.advanceTime(15000);
    assert.equal(env.getEl("version-update-banner").style.display, "none");
    assert.equal(env.getEl("time-label").innerText, "更新中...");

    // 25 秒時 force=true 請求尚未逾時
    env.advanceTime(10000);
    assert.equal(env.getEl("time-label").innerText, "更新中...");

    // 滿 45 秒時兩個錢袋的 force=true 請求皆逾時，畫面顯示「連線逾時」且按鈕恢復
    env.advanceTime(20000);
    assert.equal(env.getEl("time-label").innerText, "連線逾時");
    assert.equal(env.getEl("time-label").className, "time-label warn");
    assert.equal(env.getEl("btn-icon").innerText, "❌");
    assert.equal(env.getEl("btn-refresh").style.opacity, "1");
  }

  // 3. GAS 模式（google.script.run）計時器逾時與單次結算
  {
    let gasCallbacks = null;
    const env = createFrontendEnv({
      isGas: true,
      initialData: { pocket: "combined", updateTime: "09:30:00" },
      gasRunImpl: {
        withSuccessHandler(okFn) {
          this._ok = okFn;
          return this;
        },
        withFailureHandler(failFn) {
          this._fail = failFn;
          return this;
        },
        getMobileWatchlistData() {
          gasCallbacks = { ok: this._ok, fail: this._fail };
        },
      },
    });
    env.timers.clear();

    const outcomes = [];
    env.sandbox.requestData(
      false,
      "holdings",
      "combined",
      (d) => outcomes.push({ type: "ok", d }),
      (r) => outcomes.push({ type: "fail", r })
    );

    env.advanceTime(25000);
    assert.deepEqual(outcomes, [{ type: "fail", r: "timeout" }]);

    // 晚到的 GAS 成功或失敗回呼都被忽略
    gasCallbacks.ok({ pocket: "combined" });
    gasCallbacks.fail(new Error("late fail"));
    assert.equal(outcomes.length, 1);
  }

  // 4. refreshHoldings 逾時後 autoBusy 重置為 false，下一輪可正常發起；且若異常卡住超過 60 秒強制重置
  {
    let fetchCalls = 0;
    let shouldHang = true;
    const env = createFrontendEnv({
      localStorageInit: { APP_API_URL: "https://example.test/exec", APP_API_TOKEN: "tok123" },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        fetchCalls++;
        if (shouldHang) return new Promise(() => {});
        return Promise.resolve({
          json: () =>
            Promise.resolve({
              pocket: "combined",
              updateTime: "10:01:00",
              quoteAsOf: { latestKey: "2026/12/09 10:01", latest: "12/09 10:01", todayCount: 5, total: 5 },
              portfolio: {},
              market: {},
              stocks: [],
              marketClosedToday: false,
              intraday: [],
            }),
        });
      },
    });
    // 清掉啟動時的呼叫
    env.timers.clear();
    fetchCalls = 0;

    env.sandbox.refreshHoldings();
    assert.equal(env.sandbox.autoBusy, true);
    assert.equal(fetchCalls, 1);

    // 25 秒後逾時，autoBusy 自動重置為 false，並記錄失敗原因 'timeout'
    env.advanceTime(25000);
    assert.equal(env.sandbox.autoBusy, false);
    assert.equal(env.sandbox.lastFailReason_, "timeout");

    // 下一輪可正常發起並成功收尾
    shouldHang = false;
    env.sandbox.refreshHoldings();
    await flushMicrotasks();
    assert.equal(fetchCalls, 2);
    assert.equal(env.sandbox.autoBusy, false);
    assert.equal(env.getEl("time-label").innerText, "報價 10:01");

    // 模擬異常導致 autoBusy 殘留為 true：30 秒內不重發，超過 60 秒強制重置並允許重發
    env.sandbox.autoBusy = true;
    env.sandbox.autoBusySinceMs = env.getNowMs();
    env.advanceTime(30000);
    env.sandbox.refreshHoldings();
    assert.equal(fetchCalls, 2, "未滿 60 秒時維持節流不重發");

    env.advanceTime(30001); // 合計 60001 ms > 60000 ms
    env.sandbox.refreshHoldings();
    await flushMicrotasks();
    assert.equal(fetchCalls, 3, "超過 60 秒強制重置 autoBusy 並發起新請求");
  }

  // 5. pageshow (event.persisted === true) 在盤中可自動更新時立即觸發 refreshHoldings()
  {
    let holdingsCalls = 0;
    const env = createFrontendEnv({
      nowMs: Date.parse("2026-12-09T10:15:00+08:00"), // 週三盤中
      localStorageInit: { APP_API_URL: "https://example.test/exec", APP_API_TOKEN: "tok123" },
      fetchImpl(url) {
        if (String(url).includes("scope=holdings")) holdingsCalls++;
        return Promise.resolve({
          json: () => Promise.resolve({ pocket: "combined", updateTime: "10:15:00" }),
        });
      },
    });
    await flushMicrotasks();
    holdingsCalls = 0;

    env.triggerWinEvent("pageshow", { persisted: false });
    assert.equal(holdingsCalls, 0, "persisted=false 不觸發額外補刷");

    env.triggerWinEvent("pageshow", { persisted: true });
    assert.equal(holdingsCalls, 1, "persisted=true 立即觸發 refreshHoldings()");
  }
});

test("s33 §2a：後端 quoteAsOf 與時間解析（當日與停牌混合、跨年無年份字串、全無有效時間、Date 與字串混合、零新增工作表讀取）", () => {
  const { ctx } = loadBackend();

  // 1. 多檔時間不同（含當日 13:30 與停牌舊日期 12/08 13:30）-> latestKey 取最新、todayCount 只算今日、total 算全部有代號列
  {
    const rows = [
      ["2330", "12/09 13:25"],
      ["2317", "12/09 13:30"],
      ["2454", "12/08 13:30"], // 停牌舊日期
      ["", "12/09 13:30"], // 無代號列不計入
    ];
    const qa = JSON.parse(JSON.stringify(ctx.computeQuoteAsOf_(rows, "2026/12/09")));
    assert.deepEqual(qa, {
      latestKey: "2026/12/09 13:30",
      latest: "12/09 13:30",
      todayCount: 2,
      total: 3,
    });
  }

  // 2. 跨年無年份字串（今日 2026/01/02，某列為 "12/31 13:30"）-> 推算為 2025/12/31 13:30，不會被當成比 2026/01/02 09:05 更新
  {
    const rows = [
      ["2330", "12/31 13:30"],
      ["2317", "1/2 09:05"],
    ];
    const qa = JSON.parse(JSON.stringify(ctx.computeQuoteAsOf_(rows, "2026/01/02")));
    assert.deepEqual(qa, {
      latestKey: "2026/01/02 09:05",
      latest: "01/02 09:05",
      todayCount: 1,
      total: 2,
    });
  }

  // 3. 全部為 "-"、空白或非法月日（如 02/30）-> latestKey: ""、latest: ""、todayCount: 0、total: N
  {
    const rows = [
      ["2330", "-"],
      ["2317", ""],
      ["2454", "02/30 10:00"],
      ["2881", "04/31 13:30"],
    ];
    const qa = JSON.parse(JSON.stringify(ctx.computeQuoteAsOf_(rows, "2026/12/09")));
    assert.deepEqual(qa, {
      latestKey: "",
      latest: "",
      todayCount: 0,
      total: 4,
    });
  }

  // 4. Date 物件與字串混合，並檢查 getMobileWatchlistData 與 getMobileWatchlistDataCombined_ 回傳 quoteAsOf 且不新增 list getRange 呼叫
  {
    const listHeader = new Array(40).fill("");
    const row1 = new Array(40).fill("");
    row1[10] = "2330";
    row1[11] = "2330";
    row1[12] = "台積電";
    row1[16] = new Date("2026-12-09T13:30:00+08:00"); // Q 欄 Date 物件
    row1[18] = 1050;

    const row2 = new Array(40).fill("");
    row2[10] = "2317";
    row2[11] = "2317";
    row2[12] = "鴻海";
    row2[16] = "'12/08 13:30"; // Q 欄字串（昨日停牌）
    row2[18] = 200;

    const listGetRangeCalls = [];
    const { ctx: ctx2 } = loadBackend({
      now: new Date("2026-12-09T13:35:00+08:00"),
      sheets: {
        list: [listHeader, row1, row2],
        持股: [
          ["表頭1"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
        ],
        持股2: [
          ["表頭1"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["2317", "鴻海", 200000, 1000, 200, 200, 0, 0],
        ],
      },
    });
    const listSheetObj = ctx2.SpreadsheetApp.getActiveSpreadsheet().getSheetByName("list");
    const origGetRange = listSheetObj.getRange.bind(listSheetObj);
    listSheetObj.getRange = function (...args) {
      listGetRangeCalls.push(args);
      return origGetRange(...args);
    };

    const resHoldings = JSON.parse(JSON.stringify(ctx2.getMobileWatchlistData(true, "holdings", "1", [])));
    assert.deepEqual(
      listGetRangeCalls,
      [[2, 11, 2, 30]],
      "getMobileWatchlistData 對 list 工作表僅有原本的 getRange(2, 11, lRows, 30) 1 次讀取，零新增工作表讀取"
    );
    assert.deepEqual(resHoldings.quoteAsOf, {
      latestKey: "2026/12/09 13:30",
      latest: "12/09 13:30",
      todayCount: 1,
      total: 2,
    });

    const resCombined = JSON.parse(JSON.stringify(ctx2.getMobileWatchlistData(false, "holdings", "combined")));
    assert.deepEqual(resCombined.quoteAsOf, {
      latestKey: "2026/12/09 13:30",
      latest: "12/09 13:30",
      todayCount: 1,
      total: 2,
    });
  }
});

test("s33 §2b：computeFreshnessState_ 全部 7 條規則與邊界值", () => {
  const { ctx } = loadBackend();
  const compute = (nowMs, st) => JSON.parse(JSON.stringify(ctx.computeFreshnessState_(nowMs, st)));

  const t1000 = Date.parse("2026-12-09T10:00:00+08:00");
  const t0902 = Date.parse("2026-12-09T09:02:00+08:00");
  const t1340 = Date.parse("2026-12-09T13:40:00+08:00");
  const t2000 = Date.parse("2026-12-09T20:00:00+08:00");
  const tNextDay = Date.parse("2026-12-10T20:00:00+08:00");

  // 1. fromCache === true -> level: 'warn'，'上次資料 MM/dd HH:mm'
  assert.deepEqual(
    compute(t1000, {
      fromCache: true,
      cacheSavedMs: Date.parse("2026-12-09T08:45:00+08:00"),
      lastOkMs: 0,
    }),
    { level: "warn", text: "上次資料 12/09 08:45" }
  );

  // 2. lastOkMs === 0（且非 fromCache）-> level: 'loading'，'讀取中'
  assert.deepEqual(compute(t1000, { fromCache: false, lastOkMs: 0 }), {
    level: "loading",
    text: "讀取中",
  });

  // 3. 盤中且 nowMs - lastOkMs === 180000（剛好 3 分鐘）-> level: 'ok'；180001（超過 3 分鐘）-> level: 'warn'，'3 分鐘未更新'；帶 lastFailReason: 'timeout' -> '3 分鐘未更新・連線逾時'
  const baseQa1000 = { latestKey: "2026/12/09 10:00", latest: "12/09 10:00", todayCount: 5, total: 5 };
  assert.deepEqual(
    compute(t1000, {
      lastOkMs: t1000 - 180000,
      marketHours: true,
      marketClosedToday: false,
      quoteAsOf: baseQa1000,
    }),
    { level: "ok", text: "報價 10:00" }
  );
  assert.deepEqual(
    compute(t1000, {
      lastOkMs: t1000 - 180001,
      marketHours: true,
      marketClosedToday: false,
      quoteAsOf: baseQa1000,
    }),
    { level: "warn", text: "3 分鐘未更新" }
  );
  assert.deepEqual(
    compute(t1000, {
      lastOkMs: t1000 - 180001,
      lastFailMs: t1000 - 5000,
      lastFailReason: "timeout",
      marketHours: true,
      marketClosedToday: false,
      quoteAsOf: baseQa1000,
    }),
    { level: "warn", text: "3 分鐘未更新・連線逾時" }
  );

  // 4. 盤中 10:00、lastOkMs 剛更新、但 quoteAsOf.latestKey 為昨日 -> level: 'warn'，'報價非今日'；09:02 同一情況（開盤前幾分鐘）不誤判
  const qaYesterday = { latestKey: "2026/12/08 13:30", latest: "12/08 13:30", todayCount: 0, total: 5 };
  assert.deepEqual(
    compute(t1000, {
      lastOkMs: t1000 - 5000,
      marketHours: true,
      marketClosedToday: false,
      quoteAsOf: qaYesterday,
    }),
    { level: "warn", text: "報價非今日" }
  );
  assert.deepEqual(
    compute(t0902, {
      lastOkMs: t0902 - 2000,
      marketHours: true,
      marketClosedToday: false,
      quoteAsOf: qaYesterday,
    }),
    { level: "ok", text: "報價 12/08 13:30" }
  );

  // 5. 盤中 10:00、lastOkMs 剛更新、quoteAsOf.latestKey 為今日 09:52（差 8 分鐘）-> level: 'ok'；09:51（差 9 分鐘）-> level: 'warn'，'報價停在 09:51'
  assert.deepEqual(
    compute(t1000, {
      lastOkMs: t1000 - 2000,
      marketHours: true,
      marketClosedToday: false,
      quoteAsOf: { latestKey: "2026/12/09 09:52", latest: "12/09 09:52", todayCount: 5, total: 5 },
    }),
    { level: "ok", text: "報價 09:52" }
  );
  assert.deepEqual(
    compute(t1000, {
      lastOkMs: t1000 - 2000,
      marketHours: true,
      marketClosedToday: false,
      quoteAsOf: { latestKey: "2026/12/09 09:51", latest: "12/09 09:51", todayCount: 5, total: 5 },
    }),
    { level: "warn", text: "報價停在 09:51" }
  );

  // 6. 盤中 13:40、quoteAsOf.latestKey 為今日 13:25 -> level: 'warn'，'收盤資料未到'；13:30 -> level: 'ok'
  assert.deepEqual(
    compute(t1340, {
      lastOkMs: t1340 - 2000,
      marketHours: true,
      marketClosedToday: false,
      quoteAsOf: { latestKey: "2026/12/09 13:25", latest: "12/09 13:25", todayCount: 5, total: 5 },
    }),
    { level: "warn", text: "收盤資料未到" }
  );
  assert.deepEqual(
    compute(t1340, {
      lastOkMs: t1340 - 2000,
      marketHours: true,
      marketClosedToday: false,
      quoteAsOf: { latestKey: "2026/12/09 13:30", latest: "12/09 13:30", todayCount: 5, total: 5 },
    }),
    { level: "ok", text: "報價 13:30" }
  );

  // 7. 非盤中（20:00 或跨日）且 quoteAsOf.latest 為 '12/09 13:30'：同日顯示 '報價 13:30'、跨日顯示 '報價 12/09 13:30'，level: 'ok'
  const qaClose = { latestKey: "2026/12/09 13:30", latest: "12/09 13:30", todayCount: 5, total: 5 };
  assert.deepEqual(
    compute(t2000, {
      lastOkMs: t2000 - 1000,
      marketHours: false,
      marketClosedToday: false,
      quoteAsOf: qaClose,
    }),
    { level: "ok", text: "報價 13:30" }
  );
  assert.deepEqual(
    compute(tNextDay, {
      lastOkMs: tNextDay - 1000,
      marketHours: false,
      marketClosedToday: false,
      quoteAsOf: qaClose,
    }),
    { level: "ok", text: "報價 12/09 13:30" }
  );

  // 8. quoteAsOf 缺欄（舊版後端回應）時不拋錯，退回顯示 updateTime
  assert.deepEqual(
    compute(t2000, {
      lastOkMs: t2000 - 1000,
      marketHours: false,
      marketClosedToday: false,
      quoteAsOf: null,
      updateTime: "13:30:05",
    }),
    { level: "ok", text: "13:30:05" }
  );
});

test("s33 §3：本機快取 APP_LAST_DATA_V1 讀寫、過期/損毀清除、saveSettings/auth 清除、配額錯誤防護、120s 節流與 pagehide 補寫", async () => {
  const baseNow = Date.parse("2026-12-09T10:00:00+08:00");
  const sampleData = {
    pocket: "combined",
    updateTime: "09:50:00",
    quoteAsOf: { latestKey: "2026/12/09 09:50", latest: "12/09 09:50", todayCount: 3, total: 3 },
    portfolio: { unrealizedPnl: "+10", unrealizedRate: "+1.00%" },
    market: {},
    stocks: [],
    companies: [],
  };

  // 1. 啟動讀回：pocket === currentPocket 且未過期 -> 先以 fromCache: true 呼叫 renderUI（顯示「上次資料 MM/dd HH:mm」），隨即仍呼叫 fetchLatestData(false)
  {
    const savedMs = Date.parse("2026-12-09T09:50:00+08:00");
    let fetchCalls = 0;
    let resolveFetch = null;
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "combined",
        APP_LAST_DATA_V1: JSON.stringify({
          v: 1,
          pocket: "combined",
          savedMs,
          data: sampleData,
        }),
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        fetchCalls++;
        return new Promise((resolve) => {
          resolveFetch = resolve;
        });
      },
    });

    // 請求尚未回來前，畫面已經渲染快取資料，且頂部顯示琥珀色「上次資料 12/09 09:50」
    assert.equal(env.sandbox.showingCachedData_, true);
    assert.equal(env.getEl("time-label").innerText, "上次資料 12/09 09:50");
    assert.equal(env.getEl("time-label").className, "time-label warn");
    assert.equal(fetchCalls, 1, "顯示快取後隨即在背景呼叫 fetchLatestData(false)");

    // 背景最新資料回來後，清除 fromCache 並更新為最新時間與快取
    const freshData = Object.assign({}, sampleData, {
      updateTime: "10:00:00",
      quoteAsOf: { latestKey: "2026/12/09 10:00", latest: "12/09 10:00", todayCount: 3, total: 3 },
    });
    resolveFetch({ json: () => Promise.resolve(freshData) });
    await flushMicrotasks();

    assert.equal(env.sandbox.showingCachedData_, false);
    assert.equal(env.getEl("time-label").innerText, "報價 10:00");
    assert.equal(env.getEl("time-label").className, "time-label");
    const updatedCache = JSON.parse(env.storageMap.get("APP_LAST_DATA_V1"));
    assert.equal(updatedCache.data.updateTime, "10:00:00");
  }

  // 2. pocket 不符、savedMs 超過 7 天、JSON 損毀 -> 清除 APP_LAST_DATA_V1，不渲染舊資料
  for (const badRaw of [
    JSON.stringify({ v: 1, pocket: "1", savedMs: baseNow - 1000, data: Object.assign({}, sampleData, { pocket: "1" }) }),
    JSON.stringify({ v: 1, pocket: "combined", savedMs: baseNow - 7 * 86400000 - 1, data: sampleData }),
    "{corrupted json",
  ]) {
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "combined",
        APP_LAST_DATA_V1: badRaw,
      },
      fetchImpl() {
        return new Promise(() => {});
      },
    });
    assert.equal(env.sandbox.showingCachedData_, false);
    assert.equal(env.storageMap.has("APP_LAST_DATA_V1"), false, "不合法或過期快取必須被移除");
    assert.equal(env.getEl("time-label").innerText, "更新中...");
  }

  // 3. saveSettings 與 'auth' 失敗 -> 清除 APP_LAST_DATA_V1
  {
    let returnAuthError = false;
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "combined",
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        if (returnAuthError) {
          return Promise.resolve({ json: () => Promise.resolve({ error: "unauthorized" }) });
        }
        return Promise.resolve({ json: () => Promise.resolve(sampleData) });
      },
    });
    await flushMicrotasks();
    assert.equal(env.storageMap.has("APP_LAST_DATA_V1"), true);

    // saveSettings 清除快取
    env.getEl("cfg-url").value = "https://example.test/exec";
    env.getEl("cfg-token").value = "tok456";
    returnAuthError = true; // 順便讓接下來的請求回傳 auth 失敗
    env.sandbox.saveSettings();
    assert.equal(env.storageMap.has("APP_LAST_DATA_V1"), false, "saveSettings 立即清除 APP_LAST_DATA_V1");

    // 再度手動塞入快取，驗證任何 requestData 回傳 auth 時也會清除
    env.storageMap.set("APP_LAST_DATA_V1", JSON.stringify({ v: 1, pocket: "combined", savedMs: baseNow, data: sampleData }));
    env.sandbox.requestData(
      false,
      "holdings",
      "combined",
      () => {},
      () => {}
    );
    await flushMicrotasks();
    assert.equal(env.storageMap.has("APP_LAST_DATA_V1"), false, "auth 失敗時清除 APP_LAST_DATA_V1");
  }

  // 4. localStorage.setItem 拋出配額錯誤 -> 不拋出未捕獲例外，畫面正常渲染，舊快取被清掉
  {
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "combined",
        APP_LAST_DATA_V1: "old-value",
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        return Promise.resolve({ json: () => Promise.resolve(sampleData) });
      },
    });
    await flushMicrotasks();
    env.storageMap.set("APP_LAST_DATA_V1", "old-value");
    env.storageStats.throwOnSetKey = "APP_LAST_DATA_V1";
    assert.doesNotThrow(() => {
      env.sandbox.saveLastDataCache_(sampleData, true);
    });
    assert.equal(env.storageMap.has("APP_LAST_DATA_V1"), false);
  }

  // 5. refreshHoldings 連續多次成功 -> 120 秒內只寫入 localStorage 一次；觸發 pagehide 時立即補寫
  {
    let step = 0;
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "combined",
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        step++;
        return Promise.resolve({
          json: () =>
            Promise.resolve(
              Object.assign({}, sampleData, {
                updateTime: "10:0" + step + ":00",
                quoteAsOf: { latestKey: "2026/12/09 10:0" + step, latest: "12/09 10:0" + step, todayCount: 3, total: 3 },
              })
            ),
        });
      },
    });
    await flushMicrotasks();

    // 重置節流計時器與寫入統計，專注測試 refreshHoldings 連續多次成功之節流與 pagehide 補寫
    env.timers.clear();
    env.sandbox.lastCacheWriteMs_ = 0;
    env.sandbox.pendingCacheData_ = null;
    const countCacheWrites = () => env.storageStats.setCalls.filter((c) => c.key === "APP_LAST_DATA_V1").length;
    env.storageStats.setCalls.length = 0;

    // 第 1 次 refreshHoldings (t = +10s) -> 立即寫入 1 次
    env.advanceTime(10000);
    env.sandbox.refreshHoldings();
    await flushMicrotasks();
    assert.equal(countCacheWrites(), 1);

    // 第 2 次 refreshHoldings (t = +40s，距上次寫入 30s < 120s) -> 節流不寫入
    env.advanceTime(30000);
    env.sandbox.refreshHoldings();
    await flushMicrotasks();
    assert.equal(countCacheWrites(), 1);

    // 第 3 次 refreshHoldings (t = +70s，距上次寫入 60s < 120s) -> 節流不寫入
    env.advanceTime(30000);
    env.sandbox.refreshHoldings();
    await flushMicrotasks();
    assert.equal(countCacheWrites(), 1, "120 秒內連續多次 refreshHoldings 只寫入 localStorage 一次");

    // 觸發 pagehide -> 立即補寫最新一筆 pendingCacheData_
    env.triggerWinEvent("pagehide");
    assert.equal(countCacheWrites(), 2, "觸發 pagehide 時立即補寫尚未落盤的最新資料");
    const finalSaved = JSON.parse(env.storageMap.get("APP_LAST_DATA_V1"));
    assert.equal(finalSaved.data.updateTime, "10:04:00");
  }
});

test("s33b §1：只有權杖錯誤才算 auth（fetch 與 GAS 兩條路徑：unauthorized -> auth 清快取開設定；no_pockets -> server 保留畫面與快取不開設定；refreshHoldings server 錯誤解除 autoBusy 保留快取）", async () => {
  const baseNow = Date.parse("2026-12-09T10:00:00+08:00");
  const validData = {
    pocket: "combined",
    updateTime: "09:55:00",
    quoteAsOf: { latestKey: "2026/12/09 09:55", latest: "12/09 09:55", todayCount: 2, total: 2 },
    portfolio: { unrealizedPnl: "+100", unrealizedRate: "+2.00%" },
    market: {},
    stocks: [{ code: "2330", name: "台積電" }],
    companies: [],
  };

  // 1. 獨立網頁版 fetch：no_pockets -> server（保留目前畫面與本機快取、不開設定、顯示伺服器錯誤）；unauthorized -> auth（清除快取、開設定、顯示權杖錯誤）
  {
    let nextPayload = validData;
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "combined",
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        return Promise.resolve({ json: () => Promise.resolve(nextPayload) });
      },
    });
    await flushMicrotasks();
    env.timers.clear();

    assert.equal(env.storageMap.has("APP_LAST_DATA_V1"), true);
    assert.equal(env.getEl("settings-box").style.display, "none");
    assert.equal(env.sandbox.currentData.stocks.length, 1);

    // (a) 回傳 { error: "no_pockets" } -> 歸類為 "server"
    const reasons = [];
    nextPayload = { error: "no_pockets" };
    env.sandbox.requestData(
      false,
      "",
      "combined",
      () => reasons.push("ok"),
      (r) => reasons.push(r)
    );
    await flushMicrotasks();
    assert.deepEqual(reasons, ["server"]);
    assert.equal(env.storageMap.has("APP_LAST_DATA_V1"), true, "no_pockets 不清除本機快取");

    // fetchLatestData 遇到 no_pockets：顯示「伺服器錯誤」、不開設定、保留目前畫面與快取
    env.sandbox.fetchLatestData(false);
    await flushMicrotasks();
    assert.equal(env.getEl("time-label").innerText, "伺服器錯誤");
    assert.equal(env.getEl("time-label").className, "time-label warn");
    assert.equal(env.getEl("settings-box").style.display, "none", "server 錯誤不開啟設定視窗");
    assert.equal(env.storageMap.has("APP_LAST_DATA_V1"), true, "server 錯誤保留本機快取");
    assert.equal(env.sandbox.currentData.stocks.length, 1, "server 錯誤保留目前畫面資料");
    assert.equal(env.sandbox.lastFailReason_, "server");

    // (b) refreshHoldings 收到 server 錯誤：autoBusy 解除、快取保留、盘中逾 3 分鐘顯示「・伺服器錯誤」
    env.advanceTime(185000);
    env.sandbox.refreshHoldings();
    await flushMicrotasks();
    assert.equal(env.sandbox.autoBusy, false, "refreshHoldings 收到 server 錯誤解除 autoBusy");
    assert.equal(env.storageMap.has("APP_LAST_DATA_V1"), true, "refreshHoldings server 錯誤保留本機快取");
    assert.equal(env.getEl("time-label").innerText, "3 分鐘未更新・伺服器錯誤");

    // (c) 回傳 { error: "unauthorized" } -> 歸類為 "auth"，清除快取並開啟設定
    nextPayload = { error: "unauthorized" };
    env.sandbox.fetchLatestData(false);
    await flushMicrotasks();
    assert.equal(env.getEl("time-label").innerText, "權杖錯誤");
    assert.equal(env.getEl("settings-box").style.display, "block");
    assert.equal(env.storageMap.has("APP_LAST_DATA_V1"), false, "unauthorized 清除本機快取");
  }

  // 2. Apps Script 版 google.script.run：成功回呼收到 { error: "no_pockets" } 走 server 失敗（不可當成功渲染）；收到 { error: "unauthorized" } 走 auth 失敗
  {
    let gasPayload = { error: "no_pockets" };
    const env = createFrontendEnv({
      isGas: true,
      initialData: validData,
      nowMs: baseNow,
      gasRunImpl: {
        withSuccessHandler(okFn) {
          this._ok = okFn;
          return this;
        },
        withFailureHandler(failFn) {
          this._fail = failFn;
          return this;
        },
        getMobileWatchlistData() {
          const ok = this._ok;
          Promise.resolve().then(() => ok(gasPayload));
        },
      },
    });
    env.timers.clear();

    const gasOutcomes = [];
    env.sandbox.requestData(
      false,
      "",
      "combined",
      () => gasOutcomes.push("ok"),
      (r) => gasOutcomes.push(r)
    );
    await flushMicrotasks();
    assert.deepEqual(gasOutcomes, ["server"], "GAS 成功回呼收到 no_pockets 必須走 server 失敗");

    env.sandbox.fetchLatestData(false);
    await flushMicrotasks();
    assert.equal(env.getEl("time-label").innerText, "伺服器錯誤");
    assert.equal(env.sandbox.currentData.stocks.length, 1, "GAS 收到 no_pockets 不覆寫目前畫面資料");

    gasPayload = { error: "unauthorized" };
    const gasAuthOutcomes = [];
    env.sandbox.requestData(
      false,
      "",
      "combined",
      () => gasAuthOutcomes.push("ok"),
      (r) => gasAuthOutcomes.push(r)
    );
    await flushMicrotasks();
    assert.deepEqual(gasAuthOutcomes, ["auth"], "GAS 成功回呼收到 unauthorized 必須走 auth 失敗");
  }
});

test("s33b §2：請求世代與錢袋綁定（跨錢袋 holdings 丟棄、holdings 與 full 逆序合併/丟棄、60s 重置後舊回呼不解除新 autoBusy、強制刷新中切錢袋、快取絕不跨錢袋污染）", async () => {
  const baseNow = Date.parse("2026-12-09T10:00:00+08:00");

  // 1. 錢袋 1 的 holdings 請求未回來前切到錢袋 2，錢袋 1 的回應不渲染、不寫快取；快取永遠不存與 currentPocket 不同的錢袋
  {
    const pendingResolvers = [];
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "1",
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        return new Promise((resolve) => {
          pendingResolvers.push({ url: String(url), resolve });
        });
      },
    });
    env.timers.clear();

    // 先完成首次載入（錢袋 1）
    assert.equal(pendingResolvers.length, 1);
    pendingResolvers.shift().resolve({
      json: () =>
        Promise.resolve({
          pocket: "1",
          updateTime: "10:00:00",
          quoteAsOf: { latestKey: "2026/12/09 10:00", latest: "12/09 10:00", todayCount: 1, total: 1 },
          portfolio: { unrealizedPnl: "+111" },
          market: {},
          stocks: [{ code: "2330", name: "台積電" }],
          companies: [],
        }),
    });
    await flushMicrotasks();

    // 發起錢袋 1 的 refreshHoldings（尚未回來）
    env.sandbox.refreshHoldings();
    assert.equal(pendingResolvers.length, 1);
    const holdReqPocket1 = pendingResolvers.shift();
    assert.ok(holdReqPocket1.url.includes("pocket=1") && holdReqPocket1.url.includes("scope=holdings"));

    // 切換到錢袋 2，並讓錢袋 2 的請求先回來並寫入錢袋 2 快取
    env.sandbox.switchPocket("2");
    assert.equal(env.sandbox.currentPocket, "2");
    const switchReqPocket2 = pendingResolvers.shift();
    switchReqPocket2.resolve({
      json: () =>
        Promise.resolve({
          pocket: "2",
          updateTime: "10:01:00",
          quoteAsOf: { latestKey: "2026/12/09 10:01", latest: "12/09 10:01", todayCount: 1, total: 1 },
          portfolio: { unrealizedPnl: "+222" },
          market: {},
          stocks: [{ code: "2317", name: "鴻海" }],
          companies: [],
        }),
    });
    await flushMicrotasks();
    assert.equal(env.sandbox.currentData.pocket, "2");
    assert.equal(env.sandbox.currentData.stocks[0].code, "2317");

    // 讓錢袋 2 先存進 APP_LAST_DATA_V1
    env.sandbox.saveLastDataCache_(env.sandbox.currentData, true);
    assert.equal(JSON.parse(env.storageMap.get("APP_LAST_DATA_V1")).pocket, "2");
    const writesBeforeLatePocket1 = env.storageStats.setCalls.filter((c) => c.key === "APP_LAST_DATA_V1").length;

    // 此時錢袋 1 的 holdings 晚到回來 -> 必須直接丟棄，不渲染、不污染 currentData、不寫 APP_LAST_DATA_V1
    holdReqPocket1.resolve({
      json: () =>
        Promise.resolve({
          pocket: "1",
          updateTime: "10:02:00",
          quoteAsOf: { latestKey: "2026/12/09 10:02", latest: "12/09 10:02", todayCount: 1, total: 1 },
          portfolio: { unrealizedPnl: "+999" },
          market: {},
          stocks: [{ code: "2454", name: "聯發科" }],
        }),
    });
    await flushMicrotasks();

    assert.equal(env.sandbox.currentData.pocket, "2", "畫面維持錢袋 2");
    assert.equal(env.sandbox.currentData.stocks[0].code, "2317", "不被錢袋 1 的 holdings 覆寫");
    assert.equal(
      env.storageStats.setCalls.filter((c) => c.key === "APP_LAST_DATA_V1").length,
      writesBeforeLatePocket1,
      "錢袋 1 的回應不寫入本機快取"
    );
    const savedAfter = JSON.parse(env.storageMap.get("APP_LAST_DATA_V1"));
    assert.equal(savedAfter.pocket, "2");
    assert.equal(savedAfter.data.pocket, "2");
  }

  // 2. 同錢袋交錯（a）holdings（新）先回、full（舊）後回：持股欄位保留新的，情報等其他欄位採用 full
  {
    const pendingResolvers = [];
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "1",
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        return new Promise((resolve) => {
          pendingResolvers.push({ url: String(url), resolve });
        });
      },
    });
    env.timers.clear();

    // 啟動時的 full 請求（舊，seq 較小）
    const oldFullReq = pendingResolvers.shift();
    // 接著發出 refreshHoldings（新，seq 較大）
    env.sandbox.refreshHoldings();
    const newHoldingsReq = pendingResolvers.shift();

    // (1) 新的 holdings 先回來
    newHoldingsReq.resolve({
      json: () =>
        Promise.resolve({
          pocket: "1",
          updateTime: "10:05:00",
          quoteAsOf: { latestKey: "2026/12/09 10:05", latest: "12/09 10:05", todayCount: 1, total: 1 },
          portfolio: { unrealizedPnl: "+500" },
          market: { twse: { name: "加權指數", price: "23,500.00", highLow: "+100.00", rate: "+0.43%", trend: [] } },
          stocks: [{ code: "2330", name: "台積電", price: "1,080" }],
          marketClosedToday: false,
          intraday: [{ t: "10:05", pnl: 500, rate: 0.5 }],
        }),
    });
    await flushMicrotasks();
    assert.equal(env.sandbox.currentData.updateTime, "10:05:00");
    assert.equal(env.sandbox.currentData.stocks[0].price, "1,080");

    // (2) 舊的 full 後回來（含 companies / watchlist / intel 等非持股欄位，但持股欄位較舊）
    oldFullReq.resolve({
      json: () =>
        Promise.resolve({
          pocket: "1",
          updateTime: "10:00:00",
          quoteAsOf: { latestKey: "2026/12/09 10:00", latest: "12/09 10:00", todayCount: 1, total: 1 },
          portfolio: { unrealizedPnl: "+100" },
          market: { twse: { name: "加權指數", price: "23,400.00", highLow: "+0.00", rate: "0.00%", trend: [] } },
          stocks: [{ code: "2330", name: "台積電", price: "1,040" }],
          marketClosedToday: false,
          intraday: [{ t: "10:00", pnl: 100, rate: 0.1 }],
          companies: [{ code: "2330", name: "台積電", count: 2, latestAction: "買進", reports: [] }],
          watchlist: [{ code: "2454", name: "聯發科" }],
          intel: { date: "2026/12/09", items: [{ cat: "摘要", title: "早盤重點" }] },
        }),
    });
    await flushMicrotasks();

    // 驗證：持股相關欄位保留新的（10:05:00、1,080），情報/財訊/觀察清單採用 full
    assert.equal(env.sandbox.currentData.updateTime, "10:05:00");
    assert.equal(env.sandbox.currentData.quoteAsOf.latestKey, "2026/12/09 10:05");
    assert.equal(env.sandbox.currentData.portfolio.unrealizedPnl, "+500");
    assert.equal(env.sandbox.currentData.stocks[0].price, "1,080");
    assert.equal(env.sandbox.currentData.intraday[0].t, "10:05");
    assert.equal(env.sandbox.currentData.companies.length, 1, "非持股欄位 companies 採用 full");
    assert.equal(env.sandbox.currentData.watchlist.length, 1, "非持股欄位 watchlist 採用 full");
    assert.equal(env.sandbox.currentData.intel.date, "2026/12/09", "非持股欄位 intel 採用 full");
  }

  // 3. 同錢袋交錯（b）full（新）先回、holdings（舊）後回：holdings 被丟棄
  {
    const pendingResolvers = [];
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "1",
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        return new Promise((resolve) => {
          pendingResolvers.push({ url: String(url), resolve });
        });
      },
    });
    env.timers.clear();

    // 先清掉啟動時的請求
    pendingResolvers.shift().resolve({
      json: () => Promise.resolve({ pocket: "1", updateTime: "09:50:00", stocks: [] }),
    });
    await flushMicrotasks();

    // 先發起 refreshHoldings（舊），再發起 fetchLatestData(false)（新）
    env.sandbox.refreshHoldings();
    const oldHoldReq = pendingResolvers.shift();
    env.sandbox.fetchLatestData(false);
    const newFullReq = pendingResolvers.shift();

    // 新的 full 先回
    newFullReq.resolve({
      json: () =>
        Promise.resolve({
          pocket: "1",
          updateTime: "10:08:00",
          quoteAsOf: { latestKey: "2026/12/09 10:08", latest: "12/09 10:08", todayCount: 1, total: 1 },
          portfolio: { unrealizedPnl: "+800" },
          stocks: [{ code: "2330", name: "台積電", price: "1,090" }],
        }),
    });
    await flushMicrotasks();
    assert.equal(env.sandbox.currentData.updateTime, "10:08:00");

    // 舊的 holdings 後回 -> 整個丟棄
    oldHoldReq.resolve({
      json: () =>
        Promise.resolve({
          pocket: "1",
          updateTime: "10:03:00",
          quoteAsOf: { latestKey: "2026/12/09 10:03", latest: "12/09 10:03", todayCount: 1, total: 1 },
          portfolio: { unrealizedPnl: "+300" },
          stocks: [{ code: "2330", name: "台積電", price: "1,050" }],
        }),
    });
    await flushMicrotasks();
    assert.equal(env.sandbox.currentData.updateTime, "10:08:00", "舊 holdings 被丟棄，不覆寫新 full");
    assert.equal(env.sandbox.currentData.stocks[0].price, "1,090");
  }

  // 4. 60 秒防呆重置後，舊請求的成功與失敗回呼都不解除新請求的 autoBusy，也不套用舊資料
  {
    const gasHandlers = [];
    const env = createFrontendEnv({
      isGas: true,
      initialData: { pocket: "combined", updateTime: "10:00:00", stocks: [{ code: "2330", price: "1,050" }] },
      nowMs: baseNow,
      gasRunImpl: {
        withSuccessHandler(okFn) {
          this._ok = okFn;
          return this;
        },
        withFailureHandler(failFn) {
          this._fail = failFn;
          return this;
        },
        getMobileWatchlistData() {
          gasHandlers.push({ ok: this._ok, fail: this._fail });
        },
      },
    });
    env.timers.clear();

    // 發起第 1 個 refreshHoldings，並清除其 25s timer 模擬底層異常卡住超過 60 秒
    env.sandbox.refreshHoldings();
    env.timers.clear();
    assert.equal(env.sandbox.autoBusy, true);
    const seq1 = env.sandbox.autoBusySeq_;

    // 超過 60 秒後發起第 2 個 refreshHoldings
    env.setNowMs(baseNow + 60001);
    env.sandbox.refreshHoldings();
    env.timers.clear();
    const seq2 = env.sandbox.autoBusySeq_;
    assert.ok(seq2 > seq1);
    assert.equal(env.sandbox.autoBusy, true);

    // 舊請求 1 的成功回呼晚到 -> 不得解除 seq2 的 autoBusy，也不得套用舊資料
    gasHandlers[0].ok({
      pocket: "combined",
      updateTime: "10:00:30",
      stocks: [{ code: "2330", price: "999" }],
    });
    assert.equal(env.sandbox.autoBusy, true, "舊請求成功回呼不得解除新請求的 autoBusy");
    assert.equal(env.sandbox.autoBusySeq_, seq2);
    assert.equal(env.sandbox.currentData.stocks[0].price, "1,050", "舊請求不得套用資料");

    // 舊請求 1 的失敗回呼晚到 -> 同樣不得解除 seq2 的 autoBusy
    gasHandlers[0].fail(new Error("late failure"));
    assert.equal(env.sandbox.autoBusy, true, "舊請求失敗回呼不得解除新請求的 autoBusy");

    // 新請求 2 的成功回呼到達 -> 正常解除 autoBusy 並套用新資料
    gasHandlers[1].ok({
      pocket: "combined",
      updateTime: "10:01:30",
      stocks: [{ code: "2330", price: "1,085" }],
    });
    assert.equal(env.sandbox.autoBusy, false, "新請求回呼正常解除 autoBusy");
    assert.equal(env.sandbox.currentData.stocks[0].price, "1,085");
  }

  // 5. 強制刷新進行中切換錢袋：完成時只渲染目前錢袋的結果，且本機快取只存目前錢袋
  {
    const pendingResolvers = [];
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "1",
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        return new Promise((resolve) => {
          pendingResolvers.push({ url: String(url), resolve });
        });
      },
    });
    env.timers.clear();

    // 先完成啟動載入
    pendingResolvers.shift().resolve({
      json: () => Promise.resolve({ pocket: "1", updateTime: "09:50:00", stocks: [{ code: "2330" }] }),
    });
    await flushMicrotasks();

    // 在錢袋 1 按下強制刷新（同時發起 pocket=1 與 pocket=2）
    env.sandbox.fetchLatestData(true);
    assert.equal(pendingResolvers.length, 2);
    const forceReq1 = pendingResolvers.shift();
    const forceReq2 = pendingResolvers.shift();

    // 強制刷新進行中，使用者切換到錢袋 2
    env.sandbox.switchPocket("2");
    assert.equal(env.sandbox.currentPocket, "2");

    // 兩個強制刷新請求完成
    forceReq1.resolve({
      json: () => Promise.resolve({ pocket: "1", updateTime: "10:10:00", stocks: [{ code: "2330" }] }),
    });
    forceReq2.resolve({
      json: () => Promise.resolve({ pocket: "2", updateTime: "10:10:00", stocks: [{ code: "2317" }] }),
    });
    await flushMicrotasks();

    // 畫面與本機快取必須是錢袋 2，而錢袋 1 僅存在記憶體 dataByPocket['1']
    assert.equal(env.sandbox.currentData.pocket, "2");
    assert.equal(env.sandbox.currentData.stocks[0].code, "2317");
    assert.equal(env.sandbox.dataByPocket["1"].stocks[0].code, "2330");
    const cached = JSON.parse(env.storageMap.get("APP_LAST_DATA_V1"));
    assert.equal(cached.pocket, "2");
    assert.equal(cached.data.pocket, "2");
  }
});

test("s33b §3 & §4：帶年份日期實際日曆驗證（2025/02/29 無效、2028/02/29 有效、2026/04/31 無效、無年份 02/29 保留）與 H2 本機快取附加失敗原因", async () => {
  const { ctx } = loadBackend();

  // 1. parseListDataTimeCell_ / isListCloseDataComplete_ / computeQuoteAsOf_
  assert.equal(ctx.parseListDataTimeCell_("2025/02/29 13:30", "2026/12/09"), null, "平年 2025/02/29 必須為 null");
  assert.equal(ctx.parseListDataTimeCell_("2026/04/31 13:30", "2026/12/09"), null, "4 月 31 日必須為 null");

  const leapParsed = JSON.parse(JSON.stringify(ctx.parseListDataTimeCell_("2028/02/29 13:30", "2028/03/01")));
  assert.equal(leapParsed.fullKey, "2028/02/29 13:30");
  assert.equal(leapParsed.isBeforeToday, true);

  // isListCloseDataComplete_：2025/02/29 判為 pending；帶年份今天 13:30 收盤判為 done；無年份 02/29 照舊通過
  const closeRes = JSON.parse(
    JSON.stringify(
      ctx.isListCloseDataComplete_(
        [
          ["2330", "2025/02/29 13:30", "收盤"], // 無效日期 -> pending
          ["2317", "2026/12/09 13:30", "收盤"], // 帶年份、今天、13:30、收盤 -> done
          ["2454", "02/29 13:30", "收盤"], // 無年份 02/29 -> 維持 s32b 視為完成
        ],
        "2026/12/09"
      )
    )
  );
  assert.deepEqual(closeRes, { complete: false, total: 3, done: 2, pending: 1 });

  // quoteAsOf 不採用 2025/02/29
  const qa = JSON.parse(
    JSON.stringify(
      ctx.computeQuoteAsOf_(
        [
          ["2330", "2025/02/29 13:30"],
          ["2317", "2026/12/08 13:30"],
        ],
        "2026/12/09"
      )
    )
  );
  assert.deepEqual(qa, {
    latestKey: "2026/12/08 13:30",
    latest: "12/08 13:30",
    todayCount: 0,
    total: 2,
  });

  // 2. H2：顯示本機快取時附上失敗原因（timeout / network / server），且 30 秒計時器重算後仍保留原因
  const tNow = Date.parse("2026-12-09T10:00:00+08:00");
  const savedMs = Date.parse("2026-12-08T13:30:00+08:00");

  assert.deepEqual(
    JSON.parse(JSON.stringify(ctx.computeFreshnessState_(tNow, { fromCache: true, cacheSavedMs: savedMs, lastFailMs: 0 }))),
    { level: "warn", text: "上次資料 12/08 13:30" }
  );
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        ctx.computeFreshnessState_(tNow, {
          fromCache: true,
          cacheSavedMs: savedMs,
          lastFailMs: tNow - 1000,
          lastFailReason: "timeout",
        })
      )
    ),
    { level: "warn", text: "上次資料 12/08 13:30・連線逾時" }
  );
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        ctx.computeFreshnessState_(tNow, {
          fromCache: true,
          cacheSavedMs: savedMs,
          lastFailMs: tNow - 1000,
          lastFailReason: "network",
        })
      )
    ),
    { level: "warn", text: "上次資料 12/08 13:30・連線失敗" }
  );
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        ctx.computeFreshnessState_(tNow, {
          fromCache: true,
          cacheSavedMs: savedMs,
          lastFailMs: tNow - 1000,
          lastFailReason: "server",
        })
      )
    ),
    { level: "warn", text: "上次資料 12/08 13:30・伺服器錯誤" }
  );

  // 首次載入顯示快取、背景請求逾時失敗後，30 秒計時器觸發重算仍附原因
  {
    const env = createFrontendEnv({
      nowMs: tNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "combined",
        APP_LAST_DATA_V1: JSON.stringify({
          v: 1,
          pocket: "combined",
          savedMs,
          data: { pocket: "combined", updateTime: "13:30:00", stocks: [] },
        }),
      },
      fetchImpl() {
        return new Promise(() => {});
      },
    });
    // 初始尚未失敗：只顯示「上次資料 12/08 13:30」
    assert.equal(env.getEl("time-label").innerText, "上次資料 12/08 13:30");

    // 推進 25 秒讓首次背景請求逾時
    env.advanceTime(25000);
    assert.equal(env.getEl("time-label").innerText, "上次資料 12/08 13:30・連線逾時");

    // 模擬 30 秒計時器重算 updateFreshnessLabel_()：仍維持「上次資料 12/08 13:30・連線逾時」
    env.advanceTime(30000);
    for (const iv of env.intervals.values()) {
      iv.fn();
    }
    assert.equal(env.getEl("time-label").innerText, "上次資料 12/08 13:30・連線逾時");
    assert.equal(env.getEl("time-label").className, "time-label warn");
  }
});

test("s33c §1 & s33d：單一 screenDataPocket_ 判斷（Codex 情境 1 預先抓取+切換皆失敗不卡讀取中、Codex 情境 2 部分 holdings 切走切回後 full 失敗、失敗後成功取代錯誤、成功後失敗保留資料、強制刷新中切到無快取錢袋或合計、絕不混入其他錢袋資料）", async () => {
  const baseNow = Date.parse("2026-12-09T10:00:00+08:00");

  // 1. Codex 情境 1：先對錢袋 2 預先抓取（prefetchOtherPockets），再切到沒有快取的錢袋 2
  //    - 切換請求先失敗 -> 立刻顯示錯誤
  //    - 預先抓取也失敗 -> 維持錯誤，不會停在讀取中
  {
    const pendingResolvers = [];
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "1",
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        return new Promise((resolve) => {
          pendingResolvers.push({ url: String(url), resolve });
        });
      },
    });
    env.timers.clear();

    // 完成錢袋 1 初次載入
    pendingResolvers.shift().resolve({
      json: () =>
        Promise.resolve({
          pocket: "1",
          updateTime: "09:50:00",
          portfolio: { unrealizedPnl: "+12,345" },
          stocks: [{ code: "2330", name: "台積電", price: "1,050" }],
        }),
    });
    await flushMicrotasks();
    assert.equal(env.sandbox.screenDataPocket_, "1");

    // 觸發 prefetchOtherPockets()：對 pocket=2 與 pocket=combined 發出預取請求
    env.sandbox.prefetchOtherPockets();
    assert.equal(pendingResolvers.length, 2);
    const prefetchReq2 = pendingResolvers.shift();
    const prefetchReqCombined = pendingResolvers.shift();
    assert.ok(prefetchReq2.url.includes("pocket=2"));
    assert.ok(prefetchReqCombined.url.includes("pocket=combined"));

    // 預取尚未回來前，切換到沒有快取的錢袋 2
    env.sandbox.switchPocket("2");
    assert.equal(env.sandbox.currentPocket, "2");
    assert.equal(env.sandbox.screenDataPocket_, null, "切到無快取錢袋時 screenDataPocket_ 設為 null");
    assert.ok(env.getEl("stock-list").innerHTML.includes("讀取中"));
    assert.ok(!env.getEl("stock-list").innerHTML.includes("台積電"));
    const switchReq2 = pendingResolvers.shift();
    assert.ok(switchReq2.url.includes("pocket=2"));

    // (a) 切換請求先失敗 -> 立刻顯示錯誤（不論預取仍在途）
    switchReq2.resolve({ json: () => Promise.resolve(null) });
    await flushMicrotasks();
    assert.equal(env.sandbox.screenDataPocket_, null);
    assert.ok(env.getEl("stock-list").innerHTML.includes("無法載入（連線失敗），請按更新重試"), "切換請求失敗時立刻顯示錯誤");
    assert.ok(env.getEl("port-summary").innerHTML.includes("無法載入（連線失敗），請按更新重試"));
    assert.ok(!env.getEl("stock-list").innerHTML.includes("讀取中"));

    // (b) 預先抓取也失敗 -> 維持錯誤，不會停在讀取中
    prefetchReq2.resolve({ json: () => Promise.resolve({ error: "no_pockets" }) });
    await flushMicrotasks();
    assert.equal(env.sandbox.screenDataPocket_, null);
    assert.ok(env.getEl("stock-list").innerHTML.includes("無法載入（伺服器錯誤），請按更新重試"), "預取失敗亦走同一規則，維持錯誤畫面");
    assert.ok(!env.getEl("stock-list").innerHTML.includes("讀取中"));
  }

  // 2. Codex 情境 2：沒有完整基底時 holdings 成功，切走再切回，之後 full 失敗 -> 顯示錯誤
  {
    const pendingResolvers = [];
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "1",
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        return new Promise((resolve) => {
          pendingResolvers.push({ url: String(url), resolve });
        });
      },
    });
    env.timers.clear();

    // 完成錢袋 1 完整載入
    pendingResolvers.shift().resolve({
      json: () =>
        Promise.resolve({
          pocket: "1",
          updateTime: "09:50:00",
          stocks: [{ code: "2330", name: "台積電", price: "1,050" }],
        }),
    });
    await flushMicrotasks();

    // 切到無快取的錢袋 2，並觸發 refreshHoldings
    env.sandbox.switchPocket("2");
    const firstFullReq2 = pendingResolvers.shift();
    env.sandbox.refreshHoldings();
    const holdReq2 = pendingResolvers.shift();

    // 錢袋 2 的 holdings 先成功（無完整基底，因此不進 dataByPocket['2']，但當下畫面有錢袋 2 持股）
    holdReq2.resolve({
      json: () =>
        Promise.resolve({
          pocket: "2",
          updateTime: "10:01:00",
          stocks: [{ code: "2317", name: "鴻海", price: "210" }],
        }),
    });
    await flushMicrotasks();
    assert.equal(env.sandbox.screenDataPocket_, "2");
    assert.equal(env.sandbox.dataByPocket["2"], undefined);

    // 切走回錢袋 1（錢袋 1 有記憶體快取）
    env.sandbox.switchPocket("1");
    assert.equal(env.sandbox.screenDataPocket_, "1");
    pendingResolvers.shift(); // 錢袋 1 的背景更新

    // 再切回錢袋 2（錢袋 2 仍無 dataByPocket 快取 -> 進入讀取中，screenDataPocket_ 設為 null）
    env.sandbox.switchPocket("2");
    assert.equal(env.sandbox.screenDataPocket_, null);
    assert.ok(env.getEl("stock-list").innerHTML.includes("讀取中"));
    const secondFullReq2 = pendingResolvers.shift();

    // 之後 full 失敗 -> 必須立刻顯示錯誤，不可卡在讀取中
    firstFullReq2.resolve({ json: () => Promise.resolve(null) });
    secondFullReq2.resolve({ json: () => Promise.resolve(null) });
    await flushMicrotasks();
    assert.equal(env.sandbox.screenDataPocket_, null);
    assert.ok(env.getEl("stock-list").innerHTML.includes("無法載入（連線失敗），請按更新重試"));
    assert.ok(!env.getEl("stock-list").innerHTML.includes("讀取中"));
  }

  // 3. 失敗後成功 & 成功後失敗：
  //    - 先錯誤，晚到的成功回應渲染資料（取代錯誤畫面）
  //    - 畫面已有該錢袋資料時失敗 -> 保留資料，新鮮度文字附原因
  {
    const pendingResolvers = [];
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "2",
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        return new Promise((resolve) => {
          pendingResolvers.push({ url: String(url), resolve });
        });
      },
    });
    env.timers.clear();

    // 啟動請求（req1）與手動更新請求（req2）並存
    const req1 = pendingResolvers.shift();
    env.sandbox.fetchLatestData(false);
    const req2 = pendingResolvers.shift();

    // (a) req1 先失敗 -> 畫面無資料，立刻顯示錯誤
    req1.resolve({ json: () => Promise.resolve({ error: "no_pockets" }) });
    await flushMicrotasks();
    assert.equal(env.sandbox.screenDataPocket_, null);
    assert.ok(env.getEl("stock-list").innerHTML.includes("無法載入（伺服器錯誤），請按更新重試"));

    // (b) 晚到的 req2 成功 -> 自然取代錯誤畫面，渲染錢袋 2 資料
    req2.resolve({
      json: () =>
        Promise.resolve({
          pocket: "2",
          updateTime: "10:02:00",
          quoteAsOf: { latestKey: "2026/12/09 10:02", latest: "12/09 10:02", todayCount: 1, total: 1 },
          portfolio: { unrealizedPnl: "+8,888" },
          stocks: [{ code: "2317", name: "鴻海", price: "212" }],
        }),
    });
    await flushMicrotasks();
    assert.equal(env.sandbox.screenDataPocket_, "2");
    assert.ok(env.getEl("stock-list").innerHTML.includes("鴻海"));
    assert.ok(!env.getEl("stock-list").innerHTML.includes("無法載入"));
    assert.equal(env.getEl("time-label").innerText, "報價 10:02");

    // (c) 成功後失敗（畫面已有錢袋 2 資料時，後續 refreshHoldings 逾時/失敗）-> 保留資料，新鮮度文字附原因
    env.advanceTime(185000); // 推進超過 3 分鐘
    env.sandbox.refreshHoldings();
    const holdFailReq = pendingResolvers.shift();
    holdFailReq.resolve({ json: () => Promise.resolve({ error: "no_pockets" }) });
    await flushMicrotasks();
    assert.equal(env.sandbox.screenDataPocket_, "2", "成功後失敗保留畫面資料");
    assert.ok(env.getEl("stock-list").innerHTML.includes("鴻海"), "持股清單保留鴻海");
    assert.ok(!env.getEl("stock-list").innerHTML.includes("無法載入"));
    assert.equal(env.getEl("time-label").innerText, "3 分鐘未更新・伺服器錯誤");
  }

  // 4. 強制刷新中切到沒有快取的錢袋 2 或合計：
  //    - 立刻發出目標錢袋請求、畫面不含錢袋 1 持股
  //    - 其中一個成功 -> 顯示資料；兩個都失敗 -> 顯示錯誤
  {
    const pendingResolvers = [];
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "1",
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        return new Promise((resolve) => {
          pendingResolvers.push({ url: String(url), resolve });
        });
      },
    });
    env.timers.clear();

    // 完成錢袋 1 初次載入
    pendingResolvers.shift().resolve({
      json: () =>
        Promise.resolve({
          pocket: "1",
          updateTime: "09:50:00",
          portfolio: { unrealizedPnl: "+12,345" },
          stocks: [{ code: "2330", name: "台積電", price: "1,050" }],
        }),
    });
    await flushMicrotasks();

    // 在錢袋 1 發起強制刷新，並切到無快取的錢袋 2
    env.sandbox.fetchLatestData(true);
    assert.equal(pendingResolvers.length, 2);
    pendingResolvers.shift(); // force pocket=1
    pendingResolvers.shift(); // force pocket=2
    env.sandbox.switchPocket("2");
    assert.equal(pendingResolvers.length, 1, "立刻發出錢袋 2 一般請求");
    const normalReq2 = pendingResolvers.shift();
    assert.ok(!env.getEl("stock-list").innerHTML.includes("台積電"), "畫面不含錢袋 1 持股");
    assert.ok(env.getEl("stock-list").innerHTML.includes("讀取中"));

    // 推進 25 秒：一般請求先逾時失敗 -> 立刻顯示錯誤（不顯示錢袋 1）
    env.advanceTime(25000);
    assert.ok(env.getEl("stock-list").innerHTML.includes("無法載入（連線逾時），請按更新重試"));
    assert.ok(!env.getEl("stock-list").innerHTML.includes("台積電"));

    // 再推進 20 秒（共 45 秒）：強制請求也逾時失敗 -> 維持錯誤狀態
    env.advanceTime(20000);
    assert.ok(env.getEl("stock-list").innerHTML.includes("無法載入（連線逾時），請按更新重試"));
    assert.ok(!env.getEl("stock-list").innerHTML.includes("台積電"));
    void normalReq2;

    // 切到無快取的合計（combined）且失敗 -> 同樣顯示錯誤、不顯示錢袋 1
    env.sandbox.switchPocket("combined");
    assert.equal(env.sandbox.currentPocket, "combined");
    assert.equal(env.sandbox.screenDataPocket_, null);
    assert.ok(env.getEl("stock-list").innerHTML.includes("讀取中"));
    const combinedReq = pendingResolvers.shift();
    combinedReq.resolve({ json: () => Promise.resolve({ error: "no_pockets" }) });
    await flushMicrotasks();
    assert.ok(env.getEl("stock-list").innerHTML.includes("無法載入（伺服器錯誤），請按更新重試"));
    assert.ok(!env.getEl("stock-list").innerHTML.includes("台積電"));
  }
});

test("s33c §2：只有完整基底才寫入本機快取（無快取錢袋 holdings 先成功但 full 失敗不寫入快取、full 成功後 holdings 合併寫入且欄位完整、啟動讀回本機快取後 holdings 成功可寫入）", async () => {
  const baseNow = Date.parse("2026-12-09T10:00:00+08:00");

  // 1 & 2. 切到沒有快取的錢袋 2 後，holdings 先成功、full 失敗 -> 本機快取不被寫入部分資料（維持先前的錢袋 1 完整資料）；隨後 full 成功且 holdings 合併後才寫入完整錢袋 2 快取
  {
    const pendingResolvers = [];
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "1",
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        return new Promise((resolve) => {
          pendingResolvers.push({ url: String(url), resolve });
        });
      },
    });
    env.timers.clear();

    // 錢袋 1 完整載入成功 -> 寫入 APP_LAST_DATA_V1 (pocket="1")
    pendingResolvers.shift().resolve({
      json: () =>
        Promise.resolve({
          pocket: "1",
          updateTime: "09:50:00",
          stocks: [{ code: "2330", name: "台積電" }],
          companies: [{ code: "2330", name: "台積電", count: 1, reports: [] }],
          intel: { date: "2026/12/09", items: [] },
        }),
    });
    await flushMicrotasks();
    assert.equal(JSON.parse(env.storageMap.get("APP_LAST_DATA_V1")).pocket, "1");
    const writeCountAfterPocket1 = env.storageStats.setCalls.filter((c) => c.key === "APP_LAST_DATA_V1").length;

    // 切到無快取的錢袋 2（發出 full 請求）
    env.sandbox.switchPocket("2");
    const fullReq2 = pendingResolvers.shift();
    // 同時觸發 refreshHoldings（發出 holdings 請求）
    env.sandbox.refreshHoldings();
    const holdReq2 = pendingResolvers.shift();

    // (a) holdings 先成功：畫面正常更新顯示錢袋 2 的持股，但因為尚無完整基底，不寫入 APP_LAST_DATA_V1
    env.sandbox.lastCacheWriteMs_ = 0; // 確保非因 120s 節流而略過
    holdReq2.resolve({
      json: () =>
        Promise.resolve({
          pocket: "2",
          updateTime: "10:02:00",
          quoteAsOf: { latestKey: "2026/12/09 10:02", latest: "12/09 10:02", todayCount: 1, total: 1 },
          portfolio: { unrealizedPnl: "+3,000" },
          stocks: [{ code: "2317", name: "鴻海", price: "215" }],
        }),
    });
    await flushMicrotasks();
    assert.ok(env.getEl("stock-list").innerHTML.includes("鴻海"), "holdings 成功後畫面可正常更新");
    assert.equal(env.sandbox.fullBaseByPocket_["2"], undefined, "尚未收到 full 回應前無完整基底");

    // 即使觸發 pagehide / writeLastDataCacheNow_，也不得把部分資料寫入本機快取
    env.triggerWinEvent("pagehide");
    assert.equal(
      env.storageStats.setCalls.filter((c) => c.key === "APP_LAST_DATA_V1").length,
      writeCountAfterPocket1,
      "尚無完整基底時，holdings 與 pagehide 皆不得寫入 APP_LAST_DATA_V1"
    );
    assert.equal(JSON.parse(env.storageMap.get("APP_LAST_DATA_V1")).pocket, "1", "本機快取仍維持先前完整的錢袋 1");

    // (b) full 請求失敗：本機快取仍不被寫入部分資料；若此時以錢袋 2 重新開啟頁面，不會讀到部分資料
    fullReq2.resolve({
      json: () => Promise.resolve(null), // empty fail
    });
    await flushMicrotasks();
    assert.equal(
      env.storageStats.setCalls.filter((c) => c.key === "APP_LAST_DATA_V1").length,
      writeCountAfterPocket1,
      "full 失敗後本機快取仍未被寫入部分資料"
    );

    // 驗證重新開啟（currentPocket="2"）時，不會載入部分資料
    const reloadEnv = createFrontendEnv({
      nowMs: baseNow + 5000,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "2",
        APP_LAST_DATA_V1: env.storageMap.get("APP_LAST_DATA_V1"),
      },
      fetchImpl() {
        return new Promise(() => {});
      },
    });
    assert.equal(reloadEnv.sandbox.showingCachedData_, false, "重開時不會把其他錢袋或部分資料當成錢袋 2 快取渲染");

    // (c) 接著錢袋 2 的 full 成功，之後 holdings 再更新並寫入快取 -> 讀回時欄位完整
    env.sandbox.fetchLatestData(false);
    const retryFullReq2 = pendingResolvers.shift();
    retryFullReq2.resolve({
      json: () =>
        Promise.resolve({
          pocket: "2",
          updateTime: "10:03:00",
          quoteAsOf: { latestKey: "2026/12/09 10:03", latest: "12/09 10:03", todayCount: 1, total: 1 },
          portfolio: { unrealizedPnl: "+3,200" },
          stocks: [{ code: "2317", name: "鴻海", price: "216" }],
          companies: [{ code: "2317", name: "鴻海", count: 3, latestAction: "續抱", reports: [] }],
          watchlist: [{ code: "3017", name: "奇鋐" }],
          intel: { date: "2026/12/09", items: [{ cat: "摘要", title: "盤中重點" }] },
        }),
    });
    await flushMicrotasks();
    assert.equal(env.sandbox.fullBaseByPocket_["2"], true);

    // 再跑一次 refreshHoldings 並立即寫入快取
    env.sandbox.lastCacheWriteMs_ = 0;
    env.sandbox.refreshHoldings();
    const holdReq2AfterFull = pendingResolvers.shift();
    holdReq2AfterFull.resolve({
      json: () =>
        Promise.resolve({
          pocket: "2",
          updateTime: "10:04:00",
          quoteAsOf: { latestKey: "2026/12/09 10:04", latest: "12/09 10:04", todayCount: 1, total: 1 },
          portfolio: { unrealizedPnl: "+3,500" },
          stocks: [{ code: "2317", name: "鴻海", price: "218" }],
        }),
    });
    await flushMicrotasks();

    const savedPocket2 = JSON.parse(env.storageMap.get("APP_LAST_DATA_V1"));
    assert.equal(savedPocket2.pocket, "2");
    assert.equal(savedPocket2.data.updateTime, "10:04:00", "holdings 欄位已更新");
    assert.equal(savedPocket2.data.stocks[0].price, "218");
    assert.equal(savedPocket2.data.companies.length, 1, "完整基底的 companies 欄位完整保留");
    assert.equal(savedPocket2.data.watchlist.length, 1, "完整基底的 watchlist 欄位完整保留");
    assert.equal(savedPocket2.data.intel.date, "2026/12/09", "完整基底的 intel 欄位完整保留");
  }

  // 3. 啟動時讀回本機快取（已設為完整基底），接著 holdings 成功：可以寫入本機快取
  {
    const pendingResolvers = [];
    const initialFullCached = {
      pocket: "combined",
      updateTime: "09:40:00",
      quoteAsOf: { latestKey: "2026/12/09 09:40", latest: "12/09 09:40", todayCount: 2, total: 2 },
      portfolio: { unrealizedPnl: "+1,000" },
      stocks: [{ code: "2330", name: "台積電", price: "1,040" }],
      companies: [{ code: "2330", name: "台積電", count: 2, reports: [] }],
      intel: { date: "2026/12/09", items: [] },
    };
    const env = createFrontendEnv({
      nowMs: baseNow,
      localStorageInit: {
        APP_API_URL: "https://example.test/exec",
        APP_API_TOKEN: "tok123",
        APP_POCKET: "combined",
        APP_LAST_DATA_V1: JSON.stringify({
          v: 1,
          pocket: "combined",
          savedMs: baseNow - 600000,
          data: initialFullCached,
        }),
      },
      fetchImpl(url) {
        if (String(url).startsWith("version.json")) return Promise.resolve({ ok: false });
        return new Promise((resolve) => {
          pendingResolvers.push({ url: String(url), resolve });
        });
      },
    });
    env.timers.clear();

    // 啟動讀回本機快取時，fullBaseByPocket_['combined'] 已被標為 true
    assert.equal(env.sandbox.showingCachedData_, true);
    assert.equal(env.sandbox.fullBaseByPocket_["combined"], true);
    pendingResolvers.shift(); // 啟動時的背景 full 請求（讓它先掛著）

    // 接著 refreshHoldings 成功 -> 因為讀回的快取已是完整基底，holdings 可寫入 APP_LAST_DATA_V1
    env.sandbox.lastCacheWriteMs_ = 0;
    env.sandbox.refreshHoldings();
    const holdReq = pendingResolvers.shift();
    holdReq.resolve({
      json: () =>
        Promise.resolve({
          pocket: "combined",
          updateTime: "10:00:30",
          quoteAsOf: { latestKey: "2026/12/09 10:00", latest: "12/09 10:00", todayCount: 2, total: 2 },
          portfolio: { unrealizedPnl: "+2,500" },
          stocks: [{ code: "2330", name: "台積電", price: "1,065" }],
        }),
    });
    await flushMicrotasks();

    const updated = JSON.parse(env.storageMap.get("APP_LAST_DATA_V1"));
    assert.equal(updated.pocket, "combined");
    assert.equal(updated.data.updateTime, "10:00:30", "啟動快取為完整基底，holdings 成功後可寫入");
    assert.equal(updated.data.stocks[0].price, "1,065");
    assert.equal(updated.data.companies.length, 1, "保留原快取中的完整非持股欄位");
  }
});

