const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadBackend } = require("./helpers/load_backend");
const genStandalone = require("../gen_standalone");

function createFrontendSandbox(ctx, opts = {}) {
  const standalone = opts.standalone !== undefined ? opts.standalone : true;
  const initialData = opts.initialData !== undefined ? opts.initialData : null;
  const html = ctx.buildMobileAppHtml(initialData, standalone);
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "buildMobileAppHtml 應含內嵌 <script>");

  const elements = {};
  const docListeners = {};
  const winListeners = {};
  const lsStore = Object.assign({}, opts.lsInit || {});
  const scrollCalls = [];

  const getEl = (id) => {
    if (!elements[id]) {
      const attrs = {};
      const classes = new Set();
      elements[id] = {
        id,
        innerHTML: "",
        innerText: "",
        textContent: "",
        value: "",
        style: {},
        dataset: {},
        ariaExpanded: "false",
        ariaSelected: "false",
        offsetParent: null,
        clientWidth: 360,
        clientHeight: 220,
        scrollTop: 0,
        get className() {
          return Array.from(classes).join(" ");
        },
        set className(v) {
          classes.clear();
          String(v || "")
            .split(/\s+/)
            .filter(Boolean)
            .forEach((c) => classes.add(c));
        },
        classList: {
          add: (c) => classes.add(c),
          remove: (c) => classes.delete(c),
          contains: (c) => classes.has(c),
          toggle: (c, force) => {
            const next = force !== undefined ? Boolean(force) : !classes.has(c);
            if (next) classes.add(c);
            else classes.delete(c);
            return next;
          },
        },
        setAttribute: (k, v) => {
          attrs[k] = String(v);
          if (k === "aria-expanded") elements[id].ariaExpanded = String(v);
          if (k === "aria-selected") elements[id].ariaSelected = String(v);
          if (k === "content") elements[id].content = String(v);
        },
        getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
        contains: (target) => target === elements[id],
        getBoundingClientRect: () => ({ top: 120, left: 0, width: 360, height: 220 }),
        scrollIntoView: (arg) => {
          elements[id]._scrolledIntoView = arg || true;
        },
        querySelector: () => ({
          innerText: "",
          textContent: "",
          style: {},
          setAttribute: () => {},
          querySelectorAll: () => [],
        }),
        querySelectorAll: () => [],
        insertAdjacentHTML: () => {},
        appendChild: () => {},
        addEventListener: () => {},
      };
    }
    return elements[id];
  };

  if (standalone) {
    const metaEl = getEl("meta-theme-color");
    metaEl.content = "#0b0e14";
  }

  let bodyThemePaper = false;
  const documentMock = {
    visibilityState: "visible",
    documentElement: { scrollTop: 100 },
    body: {
      scrollTop: 100,
      classList: {
        toggle: (cls, force) => {
          if (cls === "theme-paper") bodyThemePaper = Boolean(force);
        },
        contains: (cls) => (cls === "theme-paper" ? bodyThemePaper : false),
      },
    },
    addEventListener: (ev, fn) => {
      if (!docListeners[ev]) docListeners[ev] = [];
      docListeners[ev].push(fn);
    },
    getElementById: getEl,
    querySelector: (sel) => {
      if (sel === "#alert-card .today-chart-label span") {
        return getEl("__alert_title_span__");
      }
      if (sel === 'meta[name="theme-color"]') {
        return standalone ? getEl("meta-theme-color") : null;
      }
      return { innerText: "", textContent: "", style: {}, querySelectorAll: () => [] };
    },
    querySelectorAll: (sel) => {
      if (sel === ".holding-card-flash") {
        return Object.values(elements).filter((el) => el.classList && el.classList.contains("holding-card-flash"));
      }
      return [];
    },
    createDocumentFragment: () => ({ appendChild: () => {} }),
    createElement: () => ({ style: {}, appendChild: () => {} }),
  };

  const timers = [];
  const sb = {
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
    Promise,
    URLSearchParams,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      timers.push(t);
      return t;
    },
    clearTimeout: (t) => {
      if (t) t.cleared = true;
    },
    setInterval: () => 1,
    clearInterval: () => {},
    fetch: () => new Promise(() => {}),
    location: { hash: "", pathname: "/realstock.html", search: "", replace: () => {} },
    history: { replaceState: () => {} },
    localStorage: {
      getItem: (k) => {
        if (opts.throwOnGet) throw new Error("Simulated getItem error");
        return Object.prototype.hasOwnProperty.call(lsStore, k) ? lsStore[k] : null;
      },
      setItem: (k, v) => {
        if (opts.throwOnSet) throw new Error("Simulated setItem error");
        lsStore[k] = String(v);
      },
      removeItem: (k) => {
        if (opts.throwOnSet) throw new Error("Simulated removeItem error");
        delete lsStore[k];
      },
    },
    window: {
      innerHeight: 800,
      scrollTo: (x, y) => scrollCalls.push([x, y]),
      matchMedia: (q) => ({ matches: Boolean(opts.prefersReducedMotion && q.includes("prefers-reduced-motion")) }),
      addEventListener: (ev, fn) => {
        if (!winListeners[ev]) winListeners[ev] = [];
        winListeners[ev].push(fn);
      },
    },
    document: documentMock,
  };
  sb.window.document = documentMock;

  vm.createContext(sb);
  vm.runInContext(scriptMatch[1], sb, { filename: "realstock.s34.inline.js" });

  return { html, sb, elements, getEl, lsStore, docListeners, winListeners, scrollCalls, timers };
}

test("s34 §3 & §7.1：buildAttentionItems_ 五種來源優先序、同檔去重、最多 5 則截斷、體檢逾 4 天過濾、缺漏容錯與點擊捲動閃爍", () => {
  const { ctx } = loadBackend();
  const fn = ctx.buildAttentionItems_;
  assert.equal(typeof fn, "function", "應定義純函式 buildAttentionItems_");

  // 1. 同一檔同時符合全部 5 種來源時，只取最高優先序（第 1 項：已達出場價），不重複出現
  {
    const dataSameStock = {
      today: "2026/12/09",
      pocket: "combined",
      stocks: [
        // 兩個錢袋都有 2330 -> 應合併為同一檔
        { code: "2330", name: "台積電", pocket: "1", sharesNum: 1000, price: "1,000", priceNum: 1000, marketValueNum: 1000000 },
        { code: "2330", name: "台積電", pocket: "2", sharesNum: 500, price: "1,000", priceNum: 1000, marketValueNum: 500000 },
      ],
      diagnosis: {
        dataDate: "2026/12/09",
        holdings: {
          "2330": {
            code: "2330",
            name: "台積電",
            date: "2026/12/09",
            atr14: 20,
            defensePriceText: "1015.00 (MA20)",
            nextDay: {
              nearestExit: { available: true, price: 1005, reason: "破線，破 1 → 破 2" },
            },
          },
        },
      },
      alerts: {
        items: {
          "2330": { code: "2330", name: "台積電", level: "disposed", label: "處置中", end: "2026/12/20" },
        },
      },
      intel: {
        items: [
          { code: "2330", name: "台積電", cat: "個股", date: "2026/12/09", level: "官方", title: "11月營收創歷史新高" },
        ],
      },
    };
    const items = fn(dataSameStock, "2026-12-09T10:00:00+08:00");
    assert.equal(items.length, 1, "同一檔同時符合多項且跨兩錢袋時只應出現 1 次");
    assert.equal(items[0].code, "2330");
    assert.equal(items[0].priority, 1);
    assert.equal(items[0].type, "exit_reached");
    assert.equal(items[0].badge, "已達出場");
    assert.ok(items[0].reason.includes("現價 1,000 ≤ 出場 1,005（破線，破 1 → 破 2）"));
  }

  // 2. 五種來源各自獨立觸發 + 超過 5 檔時截斷為前 5 則（依優先序 1 → 2 → 3 → 4 → 5）
  {
    const dataSixStocks = {
      today: "2026/12/09",
      pocket: "1",
      stocks: [
        { code: "1005", name: "五號重訊股", sharesNum: 1000, price: "100", priceNum: 100, weightNum: 10 },
        { code: "1004", name: "四號接近出場股", sharesNum: 1000, price: "104", priceNum: 104, weightNum: 15 },
        { code: "1003", name: "三號處置高風險股", sharesNum: 1000, price: "200", priceNum: 200, weightNum: 20 },
        { code: "1002", name: "二號跌破防守股", sharesNum: 1000, price: "94", priceNum: 94, weightNum: 25 },
        { code: "1001", name: "一號已達出場股", sharesNum: 1000, price: "89", priceNum: 89, weightNum: 30 },
        { code: "1006", name: "六號低權重重訊股", sharesNum: 1000, price: "50", priceNum: 50, weightNum: 5 },
        { code: "1007", name: "七號一般注意股", sharesNum: 1000, price: "60", priceNum: 60, weightNum: 50 },
      ],
      diagnosis: {
        dataDate: "2026/12/09",
        holdings: {
          "1001": {
            code: "1001",
            date: "2026/12/09",
            atr14: 10,
            defensePriceText: "85 (前低)",
            nextDay: { nearestExit: { available: true, price: 90, reason: "破量低" } },
          },
          "1002": {
            code: "1002",
            date: "2026/12/09",
            atr14: 10,
            defensePriceText: "95.00 (MA20)",
            nextDay: { nearestExit: { available: true, price: 88, reason: "破前低" } },
          },
          "1004": {
            code: "1004",
            date: "2026/12/09",
            atr14: 10, // 0.5 * ATR = 5; 現價 104 - 出場 100 = 4 <= 5 -> 接近出場
            defensePriceText: "95.00 (MA20)",
            nextDay: { nearestExit: { available: true, price: 100, reason: "破線" } },
          },
        },
      },
      alerts: {
        items: {
          "1003": {
            code: "1003",
            name: "三號處置股",
            level: "disposed",
            label: "處置中",
            end: "2026/12/20",
          },
          // B2：level === "high" 與 "watch" 皆不屬於「處置中或即將處置」，不應列入第 3 項
          "1007": {
            code: "1007",
            name: "七號一般注意股",
            level: "watch",
            label: "近期被注意",
          },
        },
      },
      intel: {
        items: [
          // 1005 今日官方重訊
          { code: "1005", cat: "個股", date: "2026/12/09", level: "官方", title: "董事會決議買回庫藏股", value: "5,000張" },
          // 1006 也是今日官方重訊，但因總數超過 5 則且權重較低被截斷
          { code: "1006", cat: "個股", date: "2026/12/09", level: "官方", title: "公告法說會日期" },
          // 1007 昨日官方重訊與今日三大法人 -> 皆不屬於「今天的官方個股重訊」
          { code: "1007", cat: "個股", date: "2026/12/08", level: "官方", title: "昨日重訊" },
          { code: "1007", cat: "三大法人", date: "2026/12/09", level: "官方", title: "2026/12/09 三大法人買賣超" },
        ],
      },
    };
    const list = fn(dataSixStocks, "2026-12-09T14:00:00+08:00");
    assert.equal(list.length, 5, "超過 5 檔時應截斷為 5 則");
    assert.deepEqual(
      Array.from(list, (x) => [x.code, x.priority, x.type]),
      [
        ["1001", 1, "exit_reached"],
        ["1002", 2, "defense_broken"],
        ["1003", 3, "disposal_risk"],
        ["1004", 4, "exit_near"],
        ["1005", 5, "official_news"],
      ]
    );
    assert.ok(list[2].reason.includes("處置中 至12/20"));
    assert.ok(list[3].reason.includes("距出場 100 僅 3.8%（0.40 ATR・破線）"));
    assert.ok(list[4].reason.includes("董事會決議買回庫藏股（5,000張）"));
  }

  // 3. 體檢資料日超過 4 天時，不產生第 1、2、4 項，但第 3、5 項照常產生
  {
    const staleData = {
      today: "2026/12/09",
      stocks: [
        { code: "2330", name: "台積電", sharesNum: 1000, price: "900", priceNum: 900 },
        { code: "2317", name: "鴻海", sharesNum: 1000, price: "198", priceNum: 198 },
      ],
      diagnosis: {
        dataDate: "2026/12/04", // 距 12/09 為 5 天 (> 4 天)
        holdings: {
          "2330": {
            code: "2330",
            date: "2026/12/04",
            atr14: 20,
            defensePriceText: "950 (MA20)",
            nextDay: { nearestExit: { available: true, price: 920, reason: "破線" } },
          },
          "2317": {
            code: "2317",
            date: "2026/12/04",
            atr14: 10,
            nextDay: { nearestExit: { available: true, price: 195, reason: "破線" } },
          },
        },
      },
      alerts: {
        items: {
          "2330": { code: "2330", level: "disposed", label: "即將處置", start: "2026/12/10" },
        },
      },
      intel: {
        items: [
          { code: "2317", cat: "個股", date: "2026/12/09", level: "官方", title: "海外子公司增資公告" },
        ],
      },
    };
    const items = fn(staleData, "2026-12-09T14:00:00+08:00");
    assert.equal(items.length, 2);
    assert.equal(items[0].priority, 3, "體檢過期時 2330 跳過第 1、2 項，改命中第 3 項處置風險");
    assert.ok(items[0].reason.includes("即將處置 12/10起"));
    assert.equal(items[1].priority, 5, "體檢過期時 2317 跳過第 4 項，改命中第 5 項今日重訊");
  }

  // 4. data.intel 或 data.alerts 缺漏時不拋錯，以及空狀態與點擊捲動閃爍
  {
    const partialData = {
      today: "2026/12/09",
      stocks: [{ code: "2330", name: "台積電", sharesNum: 1000, price: "1,100", priceNum: 1100 }],
      diagnosis: null,
      alerts: null,
      intel: null,
    };
    const emptyItems = fn(partialData, "2026-12-09T10:00:00+08:00");
    assert.equal(emptyItems.length, 0);

    const { sb, getEl, timers } = createFrontendSandbox(ctx, { prefersReducedMotion: true });
    sb.renderStocks(partialData);
    assert.ok(
      getEl("attention-card").innerHTML.includes("今天沒有需要注意的事項"),
      "空狀態應顯示「今天沒有需要注意的事項」"
    );

    const card2330 = getEl("stock-card-2330");
    sb.jumpToHoldingCard("2330");
    assert.deepEqual({ ...card2330._scrolledIntoView }, { behavior: "auto", block: "center" }, "prefers-reduced-motion 時應使用 auto 捲動");
    assert.equal(card2330.classList.contains("holding-card-flash"), true, "點擊後目標持股卡應加上 holding-card-flash");
    const flashTimer = [...timers].reverse().find((t) => t.ms === 1500 && !t.cleared);
    assert.ok(flashTimer, "應設定 1500ms 閃爍清除計時器");
    flashTimer.fn();
    assert.equal(card2330.classList.contains("holding-card-flash"), false, "1500ms 後應移除閃爍 class");
  }
});

test("s34 §4 & §7.2：buildKeyPriceRows_ 距離排序、≤1 ATR 上段分組、無觸發價排最後、全部/持股/觀察篩選、即時價 vs 收盤價標示、逾 4 天過期狀態與點擊開細項", () => {
  const { ctx } = loadBackend();
  const fn = ctx.buildKeyPriceRows_;
  assert.equal(typeof fn, "function", "應定義純函式 buildKeyPriceRows_");

  const mockData = {
    today: "2026/12/09",
    pocket: "1",
    stocks: [
      { code: "2330", name: "台積電", sharesNum: 1000, price: "1,000", priceNum: 1000 },
      { code: "2317", name: "鴻海", sharesNum: 1000, price: "210", priceNum: 210 },
      { code: "2454", name: "聯發科", sharesNum: 1000, price: "1,300", priceNum: 1300 },
      { code: "3017", name: "奇鋐", sharesNum: 1000, price: "650", priceNum: 650 },
    ],
    watchlist: [
      // 3017 同時在持股與觀察清單 -> 觀察列應取持股即時價 650 並標示「現價」
      { code: "3017", name: "奇鋐", entryPrice: 600, enabled: "Y" },
      // 2382 純觀察股 -> 取收盤價 300 並標示「收盤」
      { code: "2382", name: "廣達", entryPrice: 290, enabled: "Y" },
      // 3231 純觀察股（超出漲跌停無觸發價）
      { code: "3231", name: "緯創", entryPrice: 100, enabled: "Y" },
    ],
    diagnosis: {
      dataDate: "2026/12/09",
      holdings: {
        // 2330：現價 1000 <= 出場 1005 -> 已達 (-0.25 ATR)
        "2330": {
          code: "2330",
          name: "台積電",
          date: "2026/12/09",
          atr14: 20,
          defensePriceText: "995 (MA20)",
          nextDay: {
            nearestExit: { available: true, price: 1005, reason: "破線，破 1 → 破 2" },
          },
        },
        // 2317：現價 210，出場 202，ATR 10 -> 差距 8 = 0.80 ATR (<= 1 ATR，歸入接近或已觸發)
        "2317": {
          code: "2317",
          name: "鴻海",
          date: "2026/12/09",
          atr14: 10,
          nextDay: {
            nearestExit: { available: true, price: 202, reason: "破量低" },
          },
        },
        // 2454：現價 1300，出場 1200，ATR 30 -> 差距 100 = 3.33 ATR (> 1 ATR，不進上段)
        "2454": {
          code: "2454",
          name: "聯發科",
          date: "2026/12/09",
          atr14: 30,
          nextDay: {
            nearestExit: { available: true, price: 1200, reason: "破前低" },
          },
        },
        // 3017（持股）：無出場觸發價（超出漲跌停）
        "3017": {
          code: "3017",
          name: "奇鋐",
          date: "2026/12/09",
          atr14: 25,
          nextDay: {
            nearestExit: { available: false, allOutOfLimit: true, text: "超出漲跌停，明日不會觸發" },
          },
        },
      },
      watchlist: {
        // 3017（觀察，同時為持股）：現價 650，入場 660，ATR 25 -> 差距 10 = 0.40 ATR (<= 1 ATR)
        "3017": {
          code: "3017",
          name: "奇鋐",
          date: "2026/12/09",
          close: 640,
          atr14: 25,
          nextDay: {
            nearestEntry: { available: true, price: 660, reason: "立勢", volRequired: 12000 },
          },
        },
        // 2382（純觀察股）：收盤 300，入場 300 -> 已達 (0 ATR)
        "2382": {
          code: "2382",
          name: "廣達",
          date: "2026/12/09",
          close: 300,
          atr14: 10,
          nextDay: {
            nearestEntry: { available: true, price: 300, reason: "立線" },
          },
        },
        // 3231（純觀察股）：超出漲跌停
        "3231": {
          code: "3231",
          name: "緯創",
          date: "2026/12/09",
          close: 110,
          atr14: 5,
          nextDay: {
            nearestEntry: { available: false, allOutOfLimit: true, text: "超出漲跌停，明日不會觸發" },
          },
        },
      },
    },
  };

  // 1. ALL 篩選：驗證 triggeredRows (<= 0 或 <= 1 ATR) 排序與 allRows 尾端無觸發價
  const resAll = fn(mockData, "ALL", "2026-12-09T14:00:00+08:00");
  assert.equal(resAll.stale, false);
  assert.equal(resAll.dataDateMd, "12/09");
  assert.deepEqual(
    Array.from(resAll.triggeredRows, (r) => `${r.role}:${r.code}`),
    ["HOLD:2330", "WATCH:2382", "WATCH:3017", "HOLD:2317"],
    "接近或已觸發應含已達 (2330, 2382) 與 <=1 ATR (3017 0.4ATR, 2317 0.8ATR) 並依距離由近到遠排序"
  );
  assert.deepEqual(
    Array.from(resAll.allRows, (r) => `${r.role}:${r.code}`),
    ["HOLD:2330", "WATCH:2382", "WATCH:3017", "HOLD:2317", "HOLD:2454", "HOLD:3017", "WATCH:3231"],
    "allRows 應將無觸發價/超出漲跌停項目排在最後"
  );

  // 驗證觀察股同時為持股時取即時價並標「現價」，純觀察股取收盤價並標「收盤」
  const w3017 = resAll.allRows.find((r) => r.role === "WATCH" && r.code === "3017");
  const w2382 = resAll.allRows.find((r) => r.role === "WATCH" && r.code === "2382");
  const w3231 = resAll.allRows.find((r) => r.role === "WATCH" && r.code === "3231");
  assert.equal(w3017.price, 650, "同時為持股的觀察股 3017 應採用即時價 650 而非昨日收盤 640");
  assert.equal(w3017.priceSource, "現價");
  assert.ok(w3017.statusBadge.includes("（現價）"));
  assert.ok(w3017.volNote.includes("12,000"));
  assert.ok(w3017.plannedEntryDiffText.includes("預計進場價 600（+8.3%）"));

  assert.equal(w2382.price, 300);
  assert.equal(w2382.priceSource, "收盤");
  assert.ok(w2382.statusBadge.includes("（收盤）"));

  assert.equal(w3231.available, false);
  assert.equal(w3231.text, "超出漲跌停，明日不會觸發");

  // 2. HOLD / WATCH 篩選
  const resHold = fn(mockData, "HOLD", "2026-12-09T14:00:00+08:00");
  assert.ok(resHold.allRows.every((r) => r.role === "HOLD"));
  const resWatch = fn(mockData, "WATCH", "2026-12-09T14:00:00+08:00");
  assert.ok(resWatch.allRows.every((r) => r.role === "WATCH"));

  // 3. 體檢資料日超過 4 天時回傳過期狀態
  const staleRes = fn(
    {
      ...mockData,
      diagnosis: { ...mockData.diagnosis, dataDate: "2026/12/01" },
    },
    "ALL",
    "2026-12-09T14:00:00+08:00"
  );
  assert.equal(staleRes.stale, true);
  assert.equal(staleRes.dataDateMd, "12/01");
  assert.equal(staleRes.message, "技術體檢資料未更新（資料日 12/01）");
  assert.equal(staleRes.triggeredRows.length, 0);
  assert.equal(staleRes.allRows.length, 0);

  // 4. 前端渲染與點擊關鍵價列開啟 showDiagDetail
  const { sb, getEl, lsStore } = createFrontendSandbox(ctx);
  sb.currentData = mockData;
  sb.renderKeyPrices(mockData);
  assert.ok(getEl("key-head").innerHTML.includes("依 12/09 收盤計算・條件價格，不是預測"));
  assert.ok(getEl("key-list").innerHTML.includes("超出漲跌停，明日不會觸發"));
  sb.setKeyFilter("WATCH");
  assert.equal(lsStore.APP_KEY_FILTER, "WATCH");
  sb.showDiagDetail("watch_3017");
  assert.equal(getEl("diag-detail-box").style.display, "block");
  assert.ok(getEl("dd-title").textContent.includes("奇鋐（3017）"));
});

test("s34 §1, §2, §3 & §7.3–7.4：底部 5 頁籤與舊名映射、錢袋列與大盤三卡依頁籤顯示、⋯ 選單開關與無障礙、配置圖預設收合與 localStorage 容錯", () => {
  const { ctx } = loadBackend();
  const { sb, getEl, lsStore, docListeners, scrollCalls } = createFrontendSandbox(ctx, {
    lsInit: { APP_ACTIVE_TAB: "news" },
  });

  // 1. 頁籤常數與舊名稱 "news" / "2" 映射為 "key"
  assert.deepEqual(Array.from(sb.VALID_TABS), ["holdings", "watch", "intel", "perf", "key"]);
  assert.equal(sb.currentTab, "key", 'localStorage 舊值 "news" 應自動映射為 "key"');
  assert.equal(sb.normalizeTabName_("news"), "key");
  assert.equal(sb.normalizeTabName_("2"), "key");
  assert.equal(sb.normalizeTabName_("0"), "holdings");
  assert.equal(sb.normalizeTabName_("unknown"), "holdings");

  // 2. 切換各頁籤時 aria-selected、錢袋切換列（僅 holdings/perf）、大盤三卡（僅 holdings/watch）與捲回頂部
  const tabExpectations = {
    holdings: { pocketVisible: true, marketVisible: true },
    watch:    { pocketVisible: false, marketVisible: true },
    intel:    { pocketVisible: false, marketVisible: false },
    perf:     { pocketVisible: true, marketVisible: false },
    key:      { pocketVisible: false, marketVisible: false },
  };
  for (const [tab, exp] of Object.entries(tabExpectations)) {
    scrollCalls.length = 0;
    sb.switchTab(tab);
    assert.equal(sb.currentTab, tab);
    assert.equal(getEl(`btn-tab-${tab}`).ariaSelected, "true");
    for (const other of sb.VALID_TABS) {
      if (other !== tab) {
        assert.equal(getEl(`btn-tab-${other}`).ariaSelected, "false");
      }
    }
    assert.equal(
      getEl("pocket-switch").style.display !== "none",
      exp.pocketVisible,
      `頁籤 ${tab} 的 #pocket-switch 顯示狀態應為 ${exp.pocketVisible}`
    );
    assert.equal(
      getEl("market-banner").style.display !== "none",
      exp.marketVisible,
      `頁籤 ${tab} 的 #market-banner 顯示狀態應為 ${exp.marketVisible}`
    );
    assert.deepEqual(scrollCalls[0], [0, 0], `切換至 ${tab} 應捲回頂部`);
  }

  // 3. 頂部 ⋯ 選單開關、點擊項目關閉、點外部關閉、按 Escape 關閉與 aria-expanded
  assert.equal(getEl("btn-more").ariaExpanded, "false");
  sb.toggleMoreMenu({ stopPropagation: () => {} });
  assert.equal(getEl("btn-more").ariaExpanded, "true");
  assert.equal(getEl("more-menu").style.display, "block");

  // 點外部關閉
  (docListeners.click || []).forEach((fn) => fn({ target: { id: "outside" } }));
  assert.equal(getEl("btn-more").ariaExpanded, "false");
  assert.equal(getEl("more-menu").style.display, "none");

  // 再次打開後按 Escape 關閉
  sb.toggleMoreMenu({ stopPropagation: () => {} });
  assert.equal(getEl("btn-more").ariaExpanded, "true");
  (docListeners.keydown || []).forEach((fn) => fn({ key: "Escape", keyCode: 27 }));
  assert.equal(getEl("btn-more").ariaExpanded, "false");

  // 再次打開後點選單內「切換風格」關閉選單並切換主題
  sb.toggleMoreMenu({ stopPropagation: () => {} });
  sb.onMoreToggleTheme();
  assert.equal(getEl("btn-more").ariaExpanded, "false");
  assert.equal(sb.themeMode, "paper");

  // 4. 配置圖預設收合、展開收合寫回 APP_TREEMAP_OPEN，以及 localStorage 拋錯時不崩潰
  sb.switchTab("holdings");
  sb.renderStocks({
    today: "2026/12/09",
    pocket: "1",
    stocks: [{ code: "2330", name: "台積電", sharesNum: 1000, costNum: 1000000, price: "1,000", priceNum: 1000, pnlRate: "+5%", pnlRateNum: 5 }],
  });
  assert.equal(sb.treemapOpen_, false, "資產配置圖預設應收合");
  assert.equal(getEl("alloc-treemap").style.display, "none");
  assert.equal(getEl("treemap-toggle-btn").ariaExpanded, "false");

  sb.toggleTreemap();
  assert.equal(sb.treemapOpen_, true);
  assert.equal(lsStore.APP_TREEMAP_OPEN, "1");
  assert.equal(getEl("alloc-treemap").style.display, "block");
  assert.equal(getEl("treemap-toggle-btn").ariaExpanded, "true");

  sb.toggleTreemap();
  assert.equal(sb.treemapOpen_, false);
  assert.equal(lsStore.APP_TREEMAP_OPEN, "0");
  assert.equal(getEl("alloc-treemap").style.display, "none");

  // localStorage 拋錯時不崩潰且預設收合
  const { sb: sbThrow, getEl: getElThrow } = createFrontendSandbox(ctx, { throwOnGet: true, throwOnSet: true });
  assert.equal(sbThrow.treemapOpen_, false);
  assert.doesNotThrow(() => sbThrow.toggleTreemap());
  assert.equal(getElThrow("alloc-treemap").style.display, "block");
});

test("s34 §5, §6 & §7.5–7.7：最小字級 >= 12px（僅 .tab-badge 11px 例外）、viewport 允許縮放、PWA manifest 與圖示尺寸驗證", () => {
  const { ctx } = loadBackend();
  const repoRoot = path.resolve(__dirname, "..", "..");
  const standaloneHtml = ctx.buildMobileAppHtml(null, true);
  const gasHtml = ctx.buildMobileAppHtml({ pocket: "1" }, false);
  const srcCode = fs.readFileSync(path.join(repoRoot, "StockWatchlist_Full.js"), "utf8");

  // 1. 檢查所有 CSS / inline font-size: <N>px 與 SVG font-size="<N>" 皆 >= 12（唯 .tab-badge 允許 11px）
  const styleBlockMatch = standaloneHtml.match(/<style>([\s\S]*?)<\/style>/);
  assert.ok(styleBlockMatch);
  const cssWithoutTabBadge = styleBlockMatch[1].replace(/\.tab-badge\s*\{[^}]*\}/g, "");
  const cssFontSizes = [...cssWithoutTabBadge.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => parseFloat(m[1]));
  assert.ok(cssFontSizes.length > 20);
  for (const sz of cssFontSizes) {
    assert.ok(sz >= 12, `CSS 除 .tab-badge 外不得有 < 12px 的字級，發現 ${sz}px`);
  }

  const htmlWithoutStyle = standaloneHtml.replace(/<style>[\s\S]*?<\/style>/, "");
  const inlineFontSizes = [...htmlWithoutStyle.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => parseFloat(m[1]));
  for (const sz of inlineFontSizes) {
    assert.ok(sz >= 12, `HTML/JS 行內樣式不得有 < 12px 的字級，發現 ${sz}px`);
  }
  const svgFontSizes = [...htmlWithoutStyle.matchAll(/font-size="(\d+(?:\.\d+)?)"/g)].map((m) => parseFloat(m[1]));
  for (const sz of svgFontSizes) {
    assert.ok(sz >= 12, `SVG 文字不得有 < 12 的字級，發現 ${sz}`);
  }

  // 2. Viewport meta tag：buildMobileAppHtml 與 doGet 皆不含 user-scalable=no 或 maximum-scale
  const vpMatch = standaloneHtml.match(/<meta name="viewport" content="([^"]+)">/);
  assert.ok(vpMatch);
  assert.ok(!vpMatch[1].includes("user-scalable=no"), "buildMobileAppHtml viewport 不得含 user-scalable=no");
  assert.ok(!vpMatch[1].includes("maximum-scale"), "buildMobileAppHtml viewport 不得含 maximum-scale");
  const doGetSection = srcCode.slice(srcCode.indexOf("function doGet("), srcCode.indexOf("function recordDailySnapshot("));
  assert.ok(!doGetSection.includes("user-scalable=no"), "doGet addMetaTag 不得含 user-scalable=no");
  assert.ok(!doGetSection.includes("maximum-scale"), "doGet addMetaTag 不得含 maximum-scale");

  // 3. 加入主畫面與 Manifest：standalone === true 輸出、standalone === false 不輸出、toggleTheme 同步更新 theme-color
  assert.ok(standaloneHtml.includes('<link rel="manifest" href="realstock.webmanifest">'));
  assert.ok(standaloneHtml.includes('<link rel="apple-touch-icon" sizes="180x180" href="images/app-icon-180.png">'));
  assert.ok(standaloneHtml.includes('<meta name="apple-mobile-web-app-capable" content="yes">'));
  assert.ok(standaloneHtml.includes('<meta name="mobile-web-app-capable" content="yes">'));
  assert.ok(standaloneHtml.includes('<meta name="apple-mobile-web-app-title" content="持股看盤">'));
  assert.ok(standaloneHtml.includes('<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">'));
  assert.ok(standaloneHtml.includes('<meta name="theme-color" id="meta-theme-color" content="#0b0e14">'));

  const gasHead = gasHtml.slice(0, gasHtml.indexOf("</head>"));
  assert.ok(!gasHead.includes('rel="manifest"'), "GAS 模式不輸出 manifest");
  assert.ok(!gasHead.includes('rel="apple-touch-icon"'), "GAS 模式不輸出 apple-touch-icon");
  assert.ok(!gasHead.includes('name="apple-mobile-web-app-capable"'), "GAS 模式不輸出 apple-mobile-web-app-capable");
  assert.ok(!gasHead.includes('name="theme-color"'), "GAS 模式不輸出 theme-color");

  const { sb, getEl } = createFrontendSandbox(ctx, { standalone: true });
  assert.equal(getEl("meta-theme-color").content, "#0b0e14");
  sb.toggleTheme();
  assert.equal(getEl("meta-theme-color").content, "#f7f1e3", "切換為暖調紙感時 theme-color 應更新為 #f7f1e3");
  sb.toggleTheme();
  assert.equal(getEl("meta-theme-color").content, "#0b0e14", "切回深色時 theme-color 應更新為 #0b0e14");

  // 4. 驗證 realstock.webmanifest 與圖示檔案
  const manifestPath = path.join(repoRoot, "realstock.webmanifest");
  assert.ok(fs.existsSync(manifestPath), "realstock.webmanifest 應存在");
  const manifestRaw = fs.readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.name, "持股看盤");
  assert.equal(manifest.short_name, "持股看盤");
  assert.equal(manifest.start_url, "realstock.html");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.background_color, "#0b0e14");
  assert.equal(manifest.theme_color, "#0b0e14");
  assert.ok(!/script\.google\.com|token/i.test(manifestRaw), "manifest 不得含網址或權杖");

  assert.ok(fs.existsSync(path.join(repoRoot, "images", "app-icon.svg")));
  for (const sz of [180, 192, 512]) {
    const p = path.join(repoRoot, "images", `app-icon-${sz}.png`);
    assert.ok(fs.existsSync(p), `images/app-icon-${sz}.png 應存在`);
    const buf = fs.readFileSync(p);
    assert.equal(buf.readUInt32BE(16), sz, `app-icon-${sz}.png 寬度應為 ${sz}`);
    assert.equal(buf.readUInt32BE(20), sz, `app-icon-${sz}.png 高度應為 ${sz}`);
  }

  // gen_standalone --check 驗證 manifest
  const checkRes = genStandalone.generateStandalone({ checkOnly: true });
  assert.equal(checkRes.changed, false);
});

test("s34b §1 (B1–B4, B8)：關鍵價只看目前 stocks、今天要注意只收處置中與即將處置、出場列顯示分級變化、官方重訊沿用情報頁判斷、0.4/0.5/0.6/1.0/1.1 ATR 分組與顏色", () => {
  const { ctx } = loadBackend();
  const buildKey = ctx.buildKeyPriceRows_;
  const buildAtt = ctx.buildAttentionItems_;
  const riskStateOf = ctx.riskStateOf_;
  assert.equal(typeof riskStateOf, "function", "應定義共用純函式 riskStateOf_");

  // B1：完整資料後 holdings 更新刪掉一檔（2317 已出清不在 stocks，但舊 diagnosis.holdings 仍有 2317）-> 不再出現在關鍵價與今天要注意；空持股；合計模式
  {
    const fullData = {
      today: "2026/12/09",
      pocket: "1",
      stocks: [
        { code: "2330", name: "台積電", sharesNum: 1000, price: "1,000", priceNum: 1000 },
        { code: "2317", name: "鴻海", sharesNum: 1000, price: "190", priceNum: 190 },
      ],
      watchlist: [{ code: "2382", name: "廣達", entryPrice: 280, enabled: "Y" }],
      diagnosis: {
        dataDate: "2026/12/09",
        holdings: {
          "2330": {
            code: "2330",
            name: "台積電",
            date: "2026/12/09",
            atr14: 20,
            nextDay: { nearestExit: { available: true, price: 1005, reason: "破線", levelTransition: "破 1 → 破 2" } },
          },
          "2317": {
            code: "2317",
            name: "鴻海",
            date: "2026/12/09",
            atr14: 10,
            nextDay: { nearestExit: { available: true, price: 195, reason: "破量低", levelTransition: "破 0 → 破 1" } },
          },
        },
        watchlist: {
          "2382": {
            code: "2382",
            name: "廣達",
            date: "2026/12/09",
            close: 300,
            atr14: 10,
            nextDay: { nearestEntry: { available: true, price: 300, reason: "立線" } },
          },
          // 不在目前啟用 watchlist 的殘留觀察股體檢資料 -> 亦不可補列
          "6669": {
            code: "6669",
            name: "緯穎",
            date: "2026/12/09",
            close: 2000,
            atr14: 50,
            nextDay: { nearestEntry: { available: true, price: 2000, reason: "立勢" } },
          },
        },
      },
    };
    const beforeKey = buildKey(fullData, "ALL", "2026-12-09T11:00:00+08:00");
    assert.deepEqual(
      Array.from(beforeKey.allRows, (r) => `${r.role}:${r.code}`),
      ["HOLD:2317", "HOLD:2330", "WATCH:2382"],
      "出清前應含 2330、2317 與觀察股 2382，且不含不在 watchlist 的 6669"
    );

    // 盤中 holdings 範圍更新後，2317 出清不在 stocks，但 diagnosis 沿用上次完整回應
    const afterPartialHoldings = {
      ...fullData,
      stocks: [{ code: "2330", name: "台積電", sharesNum: 1000, price: "1,000", priceNum: 1000 }],
    };
    const afterKey = buildKey(afterPartialHoldings, "ALL", "2026-12-09T11:01:00+08:00");
    assert.deepEqual(
      Array.from(afterKey.allRows, (r) => `${r.role}:${r.code}`),
      ["HOLD:2330", "WATCH:2382"],
      "B1：2317 出清後不可再從 diagnosis.holdings 補進關鍵價頁"
    );
    const afterAtt = buildAtt(afterPartialHoldings, "2026-12-09T11:01:00+08:00");
    assert.deepEqual(
      Array.from(afterAtt, (x) => x.code),
      ["2330"],
      "B1：2317 出清後不可再出現在今天要注意"
    );

    // 空持股 + 舊 diagnosis.holdings -> 應回傳 0 筆 HOLD 列
    const emptyHoldData = {
      ...fullData,
      stocks: [],
      watchlist: [],
    };
    const emptyKey = buildKey(emptyHoldData, "ALL", "2026-12-09T11:02:00+08:00");
    assert.equal(emptyKey.allRows.length, 0, "B1：空持股加舊 diagnosis 應回傳 0 列");
    assert.equal(emptyKey.triggeredRows.length, 0);
    assert.equal(buildAtt(emptyHoldData, "2026-12-09T11:02:00+08:00").length, 0);

    // 合計模式：同代號跨錢袋只產生一筆 HOLD 列，已出清代號不出現
    const combinedData = {
      ...fullData,
      pocket: "combined",
      stocks: [
        { code: "2330", name: "台積電", pocket: "1", sharesNum: 1000, price: "1,000", priceNum: 1000 },
        { code: "2330", name: "台積電", pocket: "2", sharesNum: 500, price: "1,000", priceNum: 1000 },
      ],
    };
    const combinedKey = buildKey(combinedData, "HOLD", "2026-12-09T11:03:00+08:00");
    assert.deepEqual(
      Array.from(combinedKey.allRows, (r) => r.code),
      ["2330"],
      "B1：合計模式同代號跨錢袋應去重為 1 列且不含已出清的 2317"
    );
  }

  // B2：riskStateOf_ 共用純函式與「今天要注意」第 3 項只收處置中與即將處置（不收高風險），且 riskChip_ 回歸輸出不變
  {
    const stDisposed = riskStateOf({ level: "disposed", label: "處置中", end: "2026/12/20" });
    assert.deepEqual({ ...stDisposed }, { kind: "disposed", minNeed: null, text: "處置中 至12/20" });

    const stUpcoming = riskStateOf({ level: "disposed", label: "即將處置", start: "2026/12/12" });
    assert.deepEqual({ ...stUpcoming }, { kind: "upcoming", minNeed: null, text: "即將處置 12/12起" });

    const stHighNeed1 = riskStateOf({ level: "high", label: "高風險", tl: { p: { c1: [2, 3], w10: [4, 6] } } });
    assert.deepEqual({ ...stHighNeed1 }, { kind: "high", minNeed: 1, text: "高風險・再1天" });

    const stHighZero = riskStateOf({ level: "high", label: "高風險", tl: { p: { c1: [3, 3] } } });
    assert.deepEqual({ ...stHighZero }, { kind: "high", minNeed: 0, text: "已達處置門檻" });

    const stWatch = riskStateOf({ level: "watch", label: "近期被注意" });
    assert.deepEqual({ ...stWatch }, { kind: "none", minNeed: null, text: "近期被注意" });

    // 高風險反例：只有 level: "high"（再 1 天 / 已達門檻）時，今天要注意不應產生項目
    const highOnlyData = {
      today: "2026/12/09",
      stocks: [
        { code: "3017", name: "奇鋐", sharesNum: 1000, price: "650", priceNum: 650 },
        { code: "3324", name: "雙鴻", sharesNum: 1000, price: "700", priceNum: 700 },
      ],
      alerts: {
        items: {
          "3017": { code: "3017", level: "high", label: "高風險", tl: { p: { c1: [2, 3] } } },
          "3324": { code: "3324", level: "high", label: "高風險", tl: { p: { c1: [3, 3] } } },
        },
      },
    };
    assert.equal(
      buildAtt(highOnlyData, "2026-12-09T12:00:00+08:00").length,
      0,
      "B2：只有 level === 'high'（再 N 天或已達處置門檻）不應進入今天要注意"
    );

    // 處置中、即將處置各一個正例
    const dispData = {
      today: "2026/12/09",
      stocks: [
        { code: "3017", name: "奇鋐", sharesNum: 1000, price: "650", priceNum: 650, weightNum: 20 },
        { code: "3324", name: "雙鴻", sharesNum: 1000, price: "700", priceNum: 700, weightNum: 30 },
      ],
      alerts: {
        items: {
          "3017": { code: "3017", level: "disposed", label: "即將處置", start: "2026/12/12" },
          "3324": { code: "3324", level: "disposed", label: "處置中", end: "2026/12/20" },
        },
      },
    };
    const dispItems = buildAtt(dispData, "2026-12-09T12:00:00+08:00");
    assert.equal(dispItems.length, 2);
    assert.equal(dispItems[0].code, "3324");
    assert.equal(dispItems[0].reason, "處置中 至12/20");
    assert.equal(dispItems[1].code, "3017");
    assert.equal(dispItems[1].reason, "即將處置 12/12起");

    // riskChip_ 回歸檢查：既有輸出完全不變
    const { sb } = createFrontendSandbox(ctx);
    const chipTestData = {
      alerts: {
        items: {
          "1001": { level: "disposed", label: "處置中", end: "2026/12/20" },
          "1002": { level: "disposed", label: "即將處置", start: "2026/12/12" },
          "1003": { level: "high", label: "高風險", tl: { p: { c1: [2, 3] } } },
          "1004": { level: "high", label: "高風險", tl: { p: { c1: [3, 3] } } },
          "1005": { level: "watch", label: "近期被注意" },
        },
      },
    };
    assert.equal(sb.riskChip_(chipTestData, "1001"), '<span class="rk-chip rk-c-disposed">⛔ 處置中 至12/20</span>');
    assert.equal(sb.riskChip_(chipTestData, "1002"), '<span class="rk-chip rk-c-disposed">⛔ 即將處置 12/12起</span>');
    assert.equal(sb.riskChip_(chipTestData, "1003"), '<span class="rk-chip rk-c-high">⚠️ 高風險・再1天</span>');
    assert.equal(sb.riskChip_(chipTestData, "1004"), '<span class="rk-chip rk-c-high">⚠️ 已達處置門檻</span>');
    assert.equal(sb.riskChip_(chipTestData, "1005"), '<span class="rk-chip rk-c-watch">近期被注意</span>');
  }

  // B3：後端實際欄位形狀（reason 與 levelTransition 分開填）-> 關鍵價顯示兩者、今天要注意第 1/4 項優先放 levelTransition 且絕無雙層括號
  {
    const b3Data = {
      today: "2026/12/09",
      pocket: "1",
      stocks: [
        { code: "2330", name: "台積電", sharesNum: 1000, price: "108", priceNum: 108 },
        { code: "2317", name: "鴻海", sharesNum: 1000, price: "101", priceNum: 101 },
        { code: "2454", name: "聯發科", sharesNum: 1000, price: "98", priceNum: 98 },
      ],
      diagnosis: {
        dataDate: "2026/12/09",
        holdings: {
          // 已達出場：有 reason 與 levelTransition
          "2330": {
            code: "2330",
            name: "台積電",
            date: "2026/12/09",
            atr14: 3,
            nextDay: {
              nearestExit: {
                available: true,
                price: 109,
                reason: "破線",
                levelTransition: "破 1 → 破 2",
              },
            },
          },
          // 接近出場：有帶括號的 reason 與帶括號的 levelTransition（模擬 computeNextDayLevels_ 原生輸出）
          "2317": {
            code: "2317",
            name: "鴻海",
            date: "2026/12/09",
            atr14: 4, // 0.25 ATR
            nextDay: {
              nearestExit: {
                available: true,
                price: 100,
                reason: "破線（第3日成立）",
                levelTransition: "破 1 → 破 2（減碼）",
              },
            },
          },
          // 已達出場：無 levelTransition，退回 reason（帶內層括號）
          "2454": {
            code: "2454",
            name: "聯發科",
            date: "2026/12/09",
            atr14: 5,
            nextDay: {
              nearestExit: {
                available: true,
                price: 100,
                reason: "破線（MA20 100.10）",
                levelTransition: "",
              },
            },
          },
        },
      },
    };
    const keyRes = buildKey(b3Data, "HOLD", "2026-12-09T14:00:00+08:00");
    const r2330 = keyRes.allRows.find((r) => r.code === "2330");
    const r2317 = keyRes.allRows.find((r) => r.code === "2317");
    assert.equal(r2330.reason, "破線・破 1 → 破 2", "B3：關鍵價持股列應同時顯示 reason 與 levelTransition");
    assert.equal(r2317.reason, "破線 第3日成立・破 1 → 破 2 減碼", "B3：關鍵價持股列應清理內層括號避免雙層括號");

    const { sb } = createFrontendSandbox(ctx);
    const rowHtml2330 = sb.renderKeyPriceRowHtml_(r2330);
    assert.ok(rowHtml2330.includes("（破線・破 1 → 破 2）"), "B3：渲染後應顯示「出場 ≤ 109（破線・破 1 → 破 2）」");

    const attItems = buildAtt(b3Data, "2026-12-09T14:00:00+08:00");
    const a2330 = attItems.find((x) => x.code === "2330");
    const a2454 = attItems.find((x) => x.code === "2454");
    const a2317 = attItems.find((x) => x.code === "2317");
    assert.equal(a2330.reason, "現價 108 ≤ 出場 109（破 1 → 破 2）", "B3：第 1 項括號內應放 levelTransition");
    assert.equal(a2454.reason, "現價 98 ≤ 出場 100（破線 MA20 100.10）", "B3：無 levelTransition 時退回 reason 且去掉內層括號");
    assert.equal(a2317.reason, "距出場 100 僅 1.0%（0.25 ATR・破 1 → 破 2 減碼）", "B3：第 4 項括號內應放 ATR 與 levelTransition");
    for (const it of attItems) {
      assert.ok(!/[（(][^）)]*[（(]/.test(it.reason), `B3：不可出現雙層括號: ${it.reason}`);
    }
  }

  // B4：今日官方重訊沿用 buildIntelStockCards_ 判斷（FinMind 三大法人、月營收 level 為官方也不會被當成重訊）
  {
    const b4Data = {
      today: "2026/12/09",
      stocks: [
        { code: "2330", name: "台積電", sharesNum: 1000, price: "1,000", priceNum: 1000 },
        { code: "2317", name: "鴻海", sharesNum: 1000, price: "200", priceNum: 200 },
      ],
      intel: {
        items: [
          { code: "2330", name: "台積電", cat: "三大法人", part: "籌碼財報", date: "2026/12/09", level: "官方", title: "2026/12/09 三大法人買賣超" },
          { code: "2330", name: "台積電", cat: "月營收", part: "籌碼財報", date: "2026/12/09", level: "官方", title: "2026/11 月營收" },
          { code: "2330", name: "台積電", cat: "股癌", part: "podcast", date: "2026/12/09", level: "官方", title: "EP500 提及" },
          { code: "2317", name: "鴻海", cat: "個股", part: "消息摘要", date: "2026/12/09", level: "官方", title: "代子公司公告取得機器設備" },
        ],
      },
    };
    const b4Items = buildAtt(b4Data, "2026-12-09T14:00:00+08:00");
    assert.equal(b4Items.length, 1, "B4：2330 的三大法人與月營收不得被當成重訊，僅 2317 命中");
    assert.equal(b4Items[0].code, "2317");
    assert.equal(b4Items[0].type, "official_news");
    assert.ok(b4Items[0].reason.includes("代子公司公告取得機器設備"));
  }

  // B8：0.4、0.5、0.6、1.0、1.1 ATR 的分組與顏色（0.5~1 ATR 用「遠」的顏色 pl-far，但仍列在 triggeredRows）
  {
    const b8Data = {
      today: "2026/12/09",
      pocket: "1",
      stocks: [
        { code: "1004", name: "零點四", sharesNum: 1000, price: "104", priceNum: 104 },
        { code: "1005", name: "零點五", sharesNum: 1000, price: "105", priceNum: 105 },
        { code: "1006", name: "零點六", sharesNum: 1000, price: "106", priceNum: 106 },
        { code: "1010", name: "一點零", sharesNum: 1000, price: "110", priceNum: 110 },
        { code: "1011", name: "一點一", sharesNum: 1000, price: "111", priceNum: 111 },
      ],
      diagnosis: {
        dataDate: "2026/12/09",
        holdings: {
          "1004": { code: "1004", date: "2026/12/09", atr14: 10, nextDay: { nearestExit: { available: true, price: 100, reason: "破線" } } },
          "1005": { code: "1005", date: "2026/12/09", atr14: 10, nextDay: { nearestExit: { available: true, price: 100, reason: "破線" } } },
          "1006": { code: "1006", date: "2026/12/09", atr14: 10, nextDay: { nearestExit: { available: true, price: 100, reason: "破線" } } },
          "1010": { code: "1010", date: "2026/12/09", atr14: 10, nextDay: { nearestExit: { available: true, price: 100, reason: "破線" } } },
          "1011": { code: "1011", date: "2026/12/09", atr14: 10, nextDay: { nearestExit: { available: true, price: 100, reason: "破線" } } },
        },
      },
    };
    const b8Res = buildKey(b8Data, "HOLD", "2026-12-09T14:00:00+08:00");
    assert.deepEqual(
      Array.from(b8Res.triggeredRows, (r) => r.code),
      ["1004", "1005", "1006", "1010"],
      "B8：0.4、0.5、0.6、1.0 ATR 皆應列在 triggeredRows，1.1 ATR 不列入"
    );
    const byC = Object.fromEntries(Array.from(b8Res.allRows, (r) => [r.code, r]));
    assert.equal(byC["1004"].status, "near");
    assert.equal(byC["1004"].chipClass, "pl-near");
    assert.equal(byC["1005"].status, "near");
    assert.equal(byC["1005"].chipClass, "pl-near");
    assert.equal(byC["1006"].status, "far", "B8：0.6 ATR 狀態應為 far");
    assert.equal(byC["1006"].chipClass, "pl-far", "B8：0.6 ATR 顏色應為 pl-far");
    assert.equal(byC["1010"].status, "far", "B8：1.0 ATR 狀態應為 far");
    assert.equal(byC["1010"].chipClass, "pl-far", "B8：1.0 ATR 顏色應為 pl-far");
    assert.equal(byC["1011"].status, "far", "B8：1.1 ATR 狀態應為 far");
    assert.equal(byC["1011"].chipClass, "pl-far", "B8：1.1 ATR 顏色應為 pl-far");

    const { sb } = createFrontendSandbox(ctx);
    assert.ok(sb.renderKeyPriceRowHtml_(byC["1005"]).includes("pl-chip pl-near"));
    assert.ok(sb.renderKeyPriceRowHtml_(byC["1006"]).includes("pl-chip pl-far"));
    assert.ok(sb.renderKeyPriceRowHtml_(byC["1010"]).includes("pl-chip pl-far"));
  }
});

test("s34b §2 & §3 (B5–B7, B9, N1)：大盤卡結構、橫向安全區域、關鍵價兩行標題、三種錢袋模式點擊開細項與最新資料覆寫、同代號不重複 id", () => {
  const { ctx } = loadBackend();
  const { html, sb, getEl } = createFrontendSandbox(ctx);

  // B5 & B6：檢查 CSS 橫向安全區域與大盤卡防截斷樣式
  const styleBlock = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.ok(styleBlock.includes("env(safe-area-inset-left)") && styleBlock.includes("env(safe-area-inset-right)"), "B6：應包含左右 safe-area-inset");
  assert.ok(styleBlock.includes(".market-info { flex: 1 1 0%; min-width: 0; }"), "B5：大盤卡左側文字區應設 min-width: 0 與 flex: 1");

  // B7：關鍵價頁標題「明日關鍵價」與副標「依 MM/DD 收盤計算・條件價格，不是預測」各自一行
  const samplePocket1 = {
    today: "2026/12/09",
    pocket: "1",
    portfolio: {},
    market: {
      twse: { price: "23,150.00", highLow: "+145.20", rate: "+0.63%", isUp: true, isDown: false, trend: [23000, 23150], refPrice: 23000 },
    },
    stocks: [
      { code: "2330", name: "台積電", pocket: "1", shares: "1,000", sharesNum: 1000, cost: "—", costNum: 100, price: "1,000", priceNum: 1000, rateText: "+1.0%", pnlFormatted: "+—", pnlRate: "+5.0%" },
    ],
    watchlist: [{ code: "2382", name: "廣達", entryPrice: 280, enabled: "Y" }],
    diagnosis: {
      dataDate: "2026/12/09",
      holdings: {
        "2330": {
          code: "2330",
          name: "台積電",
          date: "2026/12/09",
          close: 1000,
          atr14: 20,
          defensePriceText: "980 (MA20)",
          nextDay: {
            nearestExit: { available: true, price: 990, text: "≤ 990（破線，破 0 → 破 1）", reason: "破線", levelTransition: "破 0 → 破 1" },
          },
        },
      },
      watchlist: {
        "2382": {
          code: "2382",
          name: "廣達",
          date: "2026/12/09",
          close: 295,
          atr14: 10,
          nextDay: {
            nearestEntry: { available: true, price: 300, text: "≥ 300（立線）", reason: "立線" },
          },
        },
      },
    },
  };

  sb.renderUI(samplePocket1, false);
  const keyHeadHtml = getEl("key-head").innerHTML;
  assert.ok(keyHeadHtml.includes('<div class="key-page-title">明日關鍵價</div>'), "B7：應有獨立一行的標題「明日關鍵價」");
  assert.ok(keyHeadHtml.includes('<div class="key-page-sub">依 12/09 收盤計算・條件價格，不是預測</div>'), "B7：應有獨立一行的副標");
  assert.ok(!keyHeadHtml.includes("點選任一列查看細項"), "B7：移除擠在同一行的提示文字");

  // B9 情境 1：單一錢袋點擊關鍵價列開啟細項，且資料更新後覆寫舊細項
  const rowsP1 = ctx.buildKeyPriceRows_(samplePocket1, "ALL", "2026-12-09T14:00:00+08:00").allRows;
  const holdRowP1 = rowsP1.find((r) => r.role === "HOLD" && r.code === "2330");
  sb.closeDiagDetail();
  sb.showDiagDetail(holdRowP1.diagKey);
  assert.equal(getEl("diag-detail-box").style.display, "block", "B9：單一錢袋點擊關鍵價列應開啟細項");
  assert.ok(getEl("dd-body").innerHTML.includes("980 (MA20)"), "B9：細項應顯示目前防守價 980");

  // 更新 2330 的體檢防守價為 985，重新 renderKeyPrices 後應覆寫為新內容（不沿用舊快取）
  const updatedPocket1 = JSON.parse(JSON.stringify(samplePocket1));
  updatedPocket1.diagnosis.holdings["2330"].defensePriceText = "985 (最新MA20)";
  sb.renderKeyPrices(updatedPocket1);
  sb.showDiagDetail(holdRowP1.diagKey);
  assert.ok(getEl("dd-body").innerHTML.includes("985 (最新MA20)"), "B9：重新渲染後點擊關鍵價列應顯示更新後的細項內容");

  // B9 情境 2 & 3 + N1：合計＋混合排序（mixed）與合計＋分組（grouped）下，關鍵價列的 r.diagKey（如 hold_1_2330）皆可開啟細項，且分組時不產生重複 id
  const combinedSample = {
    ...samplePocket1,
    pocket: "combined",
    stocks: [
      { code: "2330", name: "台積電", pocket: "1", pocketLabel: "錢袋1", shares: "1,000", sharesNum: 1000, cost: "—", costNum: 100, price: "1,000", priceNum: 1000, rateText: "+1.0%", pnlFormatted: "+—", pnlRate: "+5.0%" },
      { code: "2330", name: "台積電", pocket: "2", pocketLabel: "錢袋2", shares: "500", sharesNum: 500, cost: "—", costNum: 50, price: "1,000", priceNum: 1000, rateText: "+1.0%", pnlFormatted: "+—", pnlRate: "+5.0%" },
    ],
  };

  // 情境 2：合計＋混合排序（此時持股卡註冊的是 hold_combined_2330，但關鍵價列的 diagKey 是 hold_1_2330）
  sb.setGroupMode("mixed");
  sb.currentData = combinedSample;
  sb.renderUI(combinedSample, false);
  const rowsComb = ctx.buildKeyPriceRows_(combinedSample, "ALL", "2026-12-09T14:00:00+08:00").allRows;
  const holdRowComb = rowsComb.find((r) => r.role === "HOLD" && r.code === "2330");
  assert.equal(holdRowComb.diagKey, "hold_1_2330");
  sb.closeDiagDetail();
  sb.showDiagDetail(holdRowComb.diagKey);
  assert.equal(getEl("diag-detail-box").style.display, "block", "B9（Head H2 重現修正）：合計＋混合排序下點擊 hold_1_2330 必須能開啟細項");
  assert.ok(getEl("dd-title").textContent.includes("台積電（2330）"));

  // 情境 3：合計＋分組顯示
  sb.setGroupMode("grouped");
  sb.renderUI(combinedSample, false);
  const stockListHtml = getEl("stock-list").innerHTML;
  const idMatches = stockListHtml.match(/id="stock-card-2330"/g) || [];
  assert.ok(idMatches.length <= 1, "N1：合計分組顯示時同一代號的 id 不可重複");
  sb.closeDiagDetail();
  sb.showDiagDetail(holdRowComb.diagKey);
  assert.equal(getEl("diag-detail-box").style.display, "block", "B9：合計＋分組顯示下點擊關鍵價列亦能開啟細項");
});
