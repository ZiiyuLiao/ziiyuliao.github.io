const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadBackend } = require("./helpers/load_backend");

const FAKE_BOT_TOKEN = "123456:FAKE_TEST_BOT_TOKEN";
const FAKE_CHAT_ID = "-1009876543210";

function createFrontendSandbox(ctx, opts = {}) {
  const htmlPath = path.resolve(__dirname, "..", "..", "realstock.html");
  const html = fs.readFileSync(htmlPath, "utf8");
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "realstock.html 應包含內嵌 <script>");

  const els = {};
  const lsStore = Object.assign({}, opts.lsInit || {});
  const makeClassList = (owner) => ({
    toggle: (cls, force) => {
      const cur = new Set(String(owner.className || "").split(/\s+/).filter(Boolean));
      const add = force !== undefined ? Boolean(force) : !cur.has(cls);
      if (add) cur.add(cls);
      else cur.delete(cls);
      owner.className = Array.from(cur).join(" ");
    },
    add: (cls) => {
      const cur = new Set(String(owner.className || "").split(/\s+/).filter(Boolean));
      cur.add(cls);
      owner.className = Array.from(cur).join(" ");
    },
    remove: (cls) => {
      const cur = new Set(String(owner.className || "").split(/\s+/).filter(Boolean));
      cur.delete(cls);
      owner.className = Array.from(cur).join(" ");
    },
    contains: (cls) => new Set(String(owner.className || "").split(/\s+/).filter(Boolean)).has(cls),
  });

  const getEl = (id) => {
    if (!els[id]) {
      const el = {
        id,
        innerHTML: "",
        textContent: "",
        innerText: "",
        value: "",
        style: {},
        className: "",
        dataset: {},
        attributes: {},
        offsetParent: {},
        clientWidth: 360,
        clientHeight: 240,
        offsetWidth: 120,
        scrollTop: 0,
        setAttribute: function (k, v) {
          this.attributes[k] = String(v);
        },
        getAttribute: function (k) {
          return this.attributes[k] !== undefined ? this.attributes[k] : null;
        },
        addEventListener: () => {},
        querySelector: () => ({ innerText: "", textContent: "", style: {}, setAttribute: () => {}, getBoundingClientRect: () => ({ left: 0, width: 320 }) }),
        querySelectorAll: () => [],
        insertAdjacentHTML: () => {},
        scrollIntoView: () => {},
      };
      el.classList = makeClassList(el);
      els[id] = el;
    }
    return els[id];
  };

  const docObj = {
    visibilityState: "visible",
    documentElement: { scrollTop: 0 },
    body: { className: "", scrollTop: 0 },
    addEventListener: () => {},
    getElementById: getEl,
    querySelector: () => ({ innerText: "", textContent: "", style: {}, querySelectorAll: () => [] }),
    querySelectorAll: () => [],
    createDocumentFragment: () => ({ appendChild: () => {} }),
    createElement: () => ({ style: {}, appendChild: () => {}, setAttribute: () => {} }),
  };
  docObj.body.classList = makeClassList(docObj.body);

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
    Set,
    Map,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    location: { hash: "", pathname: "/realstock.html", search: "" },
    history: { replaceState: () => {} },
    navigator: { userAgent: opts.userAgent || "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)" },
    matchMedia: () => ({ matches: false }),
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(lsStore, k) ? lsStore[k] : null),
      setItem: (k, v) => {
        lsStore[k] = String(v);
      },
      removeItem: (k) => {
        delete lsStore[k];
      },
    },
    window: {
      innerHeight: 800,
      innerWidth: 375,
      addEventListener: () => {},
      scrollTo: () => {},
      matchMedia: () => ({ matches: false }),
    },
    document: docObj,
  };
  sb.window.document = sb.document;
  sb.window.navigator = sb.navigator;
  vm.createContext(sb);
  vm.runInContext(scriptMatch[1], sb, { filename: "realstock.inline.js" });

  return { sb, getEl, lsStore, html };
}

test("s35 §1 & s35b C1/C3/H2：指數與個股共用函式手算對照、0.01 格點嚴格小於/大於與分級一致、實測指數量單位（百萬元→億元）與個股回歸完全相同", () => {
  const { ctx } = loadBackend({ now: new Date("2026-12-09T15:05:00+08:00") });

  // 1. 建構 25 根指數 K 線進行手算對照
  const tdays25 = ctx.alertTradingDays_("2026/12/09", 25).slice().reverse();
  const indexBars = tdays25.map((d, i) => {
    if (i === 10) return [d, 21950, 22250, 21800, 22000, 500000];
    if (i === 14) return [d, 22050, 22300, 21950, 22200, 320000];
    if (i === 20) return [d, 22020, 22120, 21980, 22050, 300000];
    if (i === 21) return [d, 22060, 22160, 22010, 22100, 300000];
    if (i === 22) return [d, 22110, 22200, 22050, 22150, 300000];
    if (i === 23) return [d, 22160, 22240, 22100, 22200, 300000];
    if (i === 24) return [d, 22250, 22550, 22200, 22500.23, 450000];
    return [d, 22000, 22100, 21900, 22000, 300000];
  });

  const handMa5 = 111000.23 / 5;
  const handMa10 = 221000.23 / 10;
  const handMa20 = 441200.23 / 20;

  let kPrev = 50, dPrev = 50;
  for (let i = 0; i < indexBars.length; i++) {
    const slice9 = indexBars.slice(Math.max(0, i - 8), i + 1);
    const h9 = Math.max(...slice9.map((b) => b[2]));
    const l9 = Math.min(...slice9.map((b) => b[3]));
    const rsv = h9 === l9 ? 50 : ((indexBars[i][4] - l9) / (h9 - l9)) * 100;
    kPrev = (2 * kPrev + rsv) / 3;
    dPrev = (2 * dPrev + kPrev) / 3;
  }
  let ema12 = indexBars[0][4], ema26 = indexBars[0][4], macdVal = 0, difVal = 0, oscVal = 0;
  for (let i = 1; i < indexBars.length; i++) {
    const c = indexBars[i][4];
    ema12 = ema12 * (11 / 13) + c * (2 / 13);
    ema26 = ema26 * (25 / 27) + c * (2 / 27);
    difVal = ema12 - ema26;
    macdVal = macdVal * (8 / 10) + difVal * (2 / 10);
    oscVal = difVal - macdVal;
  }

  const diagTse = ctx.computeStockDiagnosis_(
    "TSE000",
    { name: "加權指數", scopeType: "大盤", market: "上市", isIndex: true, volUnit: "億元" },
    indexBars,
    [],
    ctx.CONFIG.SIGNAL
  );

  assert.ok(Math.abs(diagTse.ma.ma5 - handMa5) < 1e-6, `MA5 手算對照：${diagTse.ma.ma5} vs ${handMa5}`);
  assert.ok(Math.abs(diagTse.ma.ma10 - handMa10) < 1e-6, `MA10 手算對照：${diagTse.ma.ma10} vs ${handMa10}`);
  assert.ok(Math.abs(diagTse.ma.ma20 - handMa20) < 1e-6, `MA20 手算對照：${diagTse.ma.ma20} vs ${handMa20}`);
  assert.equal(diagTse.maAlignment, "多頭");
  assert.ok(Math.abs(diagTse.kd.k - kPrev) < 1e-6);
  assert.ok(Math.abs(diagTse.kd.d - dPrev) < 1e-6);
  assert.ok(Math.abs(diagTse.macd.dif - difVal) < 1e-6);
  assert.ok(Math.abs(diagTse.macd.macd - macdVal) < 1e-6);
  assert.ok(Math.abs(diagTse.macd.osc - oscVal) < 1e-6);

  assert.equal(diagTse.signal.standCount, 3);
  assert.equal(diagTse.standStatus, "立 3（確認）");
  assert.equal(diagTse.signal.breakCount, 0);
  assert.equal(diagTse.breakStatus, "無");
  assert.equal(diagTse.rsText, "—", "指數 RS 欄位應顯示『—』");

  // 2. s35b C1：驗證 roundToIndexGrid_ 在 0.01 格點上取嚴格小於 / 嚴格大於，且不做 ±10% 漲跌停判斷
  // (a) 剛好落在 0.01 格點上：419200.23 / 19 = 22063.17（精確整分）
  //     出場應取嚴格小於 22063.17 的 22063.16；入場應取嚴格大於 22063.17 的 22063.18
  const handS19Avg = 419200.23 / 19;
  assert.equal(handS19Avg, 22063.17);
  assert.equal(
    diagTse.nextDay.breakMa.triggerPrice,
    22063.16,
    "C1：門檻剛好為 22063.17 時，指數出場觸發價應取 0.01 格點上嚴格小於 X 的 22063.16"
  );
  assert.equal(
    diagTse.nextDay.standMa.triggerPrice,
    22063.18,
    "C1：門檻剛好為 22063.17 時，指數入場觸發價應取 0.01 格點上嚴格大於 X 的 22063.18"
  );
  assert.ok(diagTse.nextDay.breakMa.text.startsWith("≤ 22063.16"), `C1：指數出場文字應統一為 ≤：${diagTse.nextDay.breakMa.text}`);
  assert.ok(diagTse.nextDay.standMa.text.startsWith("≥ 22063.18"), `C1：指數入場文字應統一為 ≥：${diagTse.nextDay.standMa.text}`);
  assert.equal(diagTse.nextDay.limitUpPrice, null);
  assert.equal(diagTse.nextDay.limitDownPrice, null);

  // (b) 非格點門檻且 toFixed(2) 會進位的情境：例如 rawThreshold = 100.54789
  //     舊版 toFixed(2) 會變成 100.55 (> 100.54789，不滿足 < X)；新版 roundToIndexGrid_ 必須取 100.54 (< 100.54789)
  const rExitNonGrid = ctx.roundToIndexGrid_(100.54789, "exit");
  assert.equal(rExitNonGrid, 100.54, "C1：100.54789 出場觸發價必須為 100.54 (< 100.54789)，不得因四捨五入變成 100.55");
  assert.ok(rExitNonGrid < 100.54789);
  const rEntryNonGrid = ctx.roundToIndexGrid_(100.54123, "entry");
  assert.equal(rEntryNonGrid, 100.55, "C1：100.54123 入場觸發價必須為 100.55 (> 100.54123)，不得因四捨五入變成 100.54");
  assert.ok(rEntryNonGrid > 100.54123);

  // (c) 驗證 nearestExit.levelTransition / toBreakCount 與「明日收盤等於 nearestExit.price 時的實際破數」完全一致
  //     建構一組已連 2 日收在 MA20 之下（明日再破即第 3 日成立破線），且 breakMa 門檻在 22000.1289 (非格點) 的指數 K 線
  const barsBreakEdge = indexBars.map((b, i) => {
    if (i === 23) return [b[0], 21950, 22000, 21900, 21950, 300000];
    if (i === 24) return [b[0], 21950, 22000, 21900, 21960.37, 300000];
    return b;
  });
  const diagEdge = ctx.computeStockDiagnosis_(
    "TSE000",
    { name: "加權指數", scopeType: "大盤", market: "上市", isIndex: true, volUnit: "億元" },
    barsBreakEdge,
    [],
    ctx.CONFIG.SIGNAL
  );
  assert.ok(diagEdge.nextDay.nearestExit.available);
  const exitTestPrice = diagEdge.nextDay.nearestExit.price;
  // 模擬明日收盤剛好等於 nearestExit.price，驗證實際 computeStockDiagnosis_ 的 breakCount 與 nearestExit.toBreakCount 完全一致
  const tomorrowSimBars = barsBreakEdge.concat([["2026/12/10", exitTestPrice, exitTestPrice, exitTestPrice, exitTestPrice, 300000]]);
  const simDiag = ctx.computeStockDiagnosis_(
    "TSE000",
    { name: "加權指數", scopeType: "大盤", market: "上市", isIndex: true, volUnit: "億元" },
    tomorrowSimBars,
    [],
    ctx.CONFIG.SIGNAL
  );
  assert.equal(
    diagEdge.nextDay.nearestExit.toBreakCount,
    simDiag.signal.breakCount,
    `C1：明日收盤等於 nearestExit.price (${exitTestPrice}) 時，預測破數 (${diagEdge.nextDay.nearestExit.toBreakCount}) 必須與實際破數 (${simDiag.signal.breakCount}) 完全一致`
  );

  // (d) 驗證超過 ±10% 時指數仍 outOfLimit: false，而個股 outOfLimit: true
  const barsWithDeepLow = indexBars.map((b, i) => (i === 10 ? [b[0], b[1], b[2], 18000.13, b[4], 600000] : b));
  const diagDeepIndex = ctx.computeStockDiagnosis_(
    "TSE000",
    { name: "加權指數", scopeType: "大盤", market: "上市", isIndex: true, volUnit: "億元" },
    barsWithDeepLow,
    [],
    ctx.CONFIG.SIGNAL
  );
  assert.equal(diagDeepIndex.nextDay.breakVolLow.triggerPrice, 18000.12, "C1：指數破量低門檻 18000.13 應取嚴格小於的 18000.12");
  assert.equal(diagDeepIndex.nextDay.breakVolLow.outOfLimit, false, "指數不做 ±10% 漲跌停判斷");

  const diagAsStock = ctx.computeStockDiagnosis_(
    "2330",
    { name: "台積電", scopeType: "持股", market: "上市" },
    barsWithDeepLow,
    indexBars,
    ctx.CONFIG.SIGNAL
  );
  assert.equal(diagAsStock.nextDay.breakMa.triggerPrice, 22060, "個股 >=1000 應按 5 元升降單位取嚴格小於 22063.17 之 22060");
  assert.equal(diagAsStock.nextDay.breakVolLow.outOfLimit, true, "個股低於收盤 10% 以上應標記 outOfLimit: true");
  assert.equal(diagAsStock.nextDay.volValueUnit, undefined, "s35c R2：個股不加 volValueUnit，既有輸出不變");

  // 3. s35c R1/R2 & s35b C3/H2：實測 fixture 對照（wantrich K 線量欄位 = 百萬元）、volValueUnit: "百萬元" 與「億元」顯示格式驗證
  assert.equal(diagTse.nextDay.volUnit, "億元", "s35c R2：指數 nextDay.volUnit 顯示單位應為 億元");
  assert.equal(diagTse.nextDay.volValueUnit, "百萬元", "s35c R2：指數 nextDay.volValueUnit 數值單位應為 百萬元");
  const marketFixturePath = path.resolve(__dirname, "fixtures", "s35b_market_kline.json");
  const marketFixture = JSON.parse(fs.readFileSync(marketFixturePath, "utf8"));
  assert.ok(marketFixture.wantrich && marketFixture.wantrich.TSE000 && marketFixture.wantrich.OTC000, "s35c R1：fixture 來源鍵應為 wantrich");
  const parsedTse = ctx.parseKlineOhlcv_(marketFixture.wantrich.TSE000);
  const parsedOtc = ctx.parseKlineOhlcv_(marketFixture.wantrich.OTC000);
  assert.equal(parsedTse.length, 25);
  assert.equal(parsedOtc.length, 25);
  // 對照 2026/12/08 官方成交金額：
  // TSE000 旺得富量 = 629935 (百萬元)，證交所官方 TradeValue = 629,935,291,773 元 (比值 1,000,000 = 百萬元)
  // OTC000 旺得富量 = 153105 (百萬元)，櫃買官方金額 = 152,983,774 仟元 ≈ 152,984 百萬元
  const barTse1208 = parsedTse.find((b) => b[0] === "2026/12/08");
  const barOtc1208 = parsedOtc.find((b) => b[0] === "2026/12/08");
  assert.equal(barTse1208[5], 629935);
  assert.equal(barOtc1208[5], 153105);

  // H2 億元換算與無條件進位到 0.1 億驗證：
  // 384,256 百萬元 -> 3,842.6 億元（一般四捨五入到小數 1 位）
  // 384,211 百萬元 -> 立勢需量無條件進位到 0.1 億 = 3,842.2 億元
  assert.equal(ctx.formatIndexVolYi_(384256, false), "3,842.6");
  assert.equal(ctx.formatIndexVolYi_(384211, true), "3,842.2", "H2：立勢需要的量應無條件進位到 0.1 億");
  assert.ok(diagTse.nextStandVolText.includes("億元"), `H2：指數立勢量文字應使用億元：${diagTse.nextStandVolText}`);
  assert.ok(diagTse.nextBreakVolLowText.includes("億元"), `H2：指數破量低文字應使用億元：${diagTse.nextBreakVolLowText}`);
  assert.ok(!diagTse.nextStandVolText.includes("張") && !diagTse.nextStandVolText.includes("百萬元"));
});

test("s35 §1/§2 & s35b C2/H1：13:30 前與休市日不誤標大盤未更新、13:30 後缺今日 K 棒納入重跑、個股全失敗仍原地更新大盤列", () => {
  const { ctx: ctxPure } = loadBackend({ now: new Date("2026-12-02T15:05:00+08:00") });
  const prev130 = ctxPure.alertTradingDays_("2026/12/01", 130).slice().reverse();
  const barsToYesterday = prev130.map((d, i) => [d, 500 + i, 505 + i, 495 + i, 502 + i, 200000]);
  const barsToToday = barsToYesterday.concat([["2026/12/02", 632, 640, 630, 638, 300000]]);

  let tseHasToday = true;
  let otcHasToday = false;
  let stocksShouldFail = false;

  const {
    ctx,
    sheetMap,
    triggers,
    logs,
  } = loadBackend({
    now: new Date("2026-12-02T15:05:00+08:00"),
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 500000, 1000, 500, 638, 138000, 0.276],
      ],
      持股2: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2317", "鴻海", 200000, 1000, 200, 210, 10000, 0.05],
      ],
      觀察清單: [
        ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
        ["2382", "廣達", "2026/11/10", "AI", "AI", 300, "", "Y"],
      ],
      入出清單: [
        ["股號", "股名", "買日", "持股數", "E", "F", "G", "成本", "I", "J", "K", "賣日", "結算成本", "N", "O", "P", "Q", "應收付", "損益"],
        ["TSE000", "加權指數", prev130[70], 1000, "", "", "", 100000, "", "", "", prev130[80], 100000, "", "", "", "", 110000, 10000],
        ["2330", "台積電", prev130[70], 1000, "", "", "", 100000, "", "", "", prev130[80], 100000, "", "", "", "", 110000, 10000],
      ],
    },
    fetch: (url) => {
      const isMarketUrl = url.includes("TSE000") || url.includes("OTC000");
      if (!isMarketUrl && stocksShouldFail) {
        return { getResponseCode: () => 500, getContentText: () => "" };
      }
      let src = barsToToday;
      if (url.includes("TSE000") && !tseHasToday) src = barsToYesterday;
      if (url.includes("OTC000") && !otcHasToday) src = barsToYesterday;
      return {
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({
            chart: {
              data: [
                {
                  _ItemName: ["日期", "開", "高", "低", "收", "量"],
                  DataPrice: src.map((b) => [b[0].replace(/\//g, ""), b[1], b[2], b[3], b[4], b[5]]),
                },
              ],
            },
          }),
      };
    },
  });

  // 1. s35b H1：在休市日（2026/12/05 週六 10:00）與交易日 13:30 前（2026/12/02 10:00）手動執行，
  //    此時 TSE000 與 OTC000 都只有昨日 (2026/12/01) K 棒，但 !isAfterClose，必須正常計算體檢且不標「資料未更新」
  tseHasToday = false;
  otcHasToday = false;
  const runWeekend = ctx.runDailyTechnicalDiagnosis(true, new Date("2026-12-05T10:00:00+08:00"));
  assert.deepEqual(Array.from(runWeekend.unupdatedMarketCodes), [], "H1：休市日手動執行不得將大盤計入 unupdatedMarketCodes");
  let diagRowsH1 = sheetMap["技術體檢"]._data.slice(1);
  let tseRowH1 = diagRowsH1.find((r) => String(r[0]).replace(/^'/, "") === "TSE000");
  let otcRowH1 = diagRowsH1.find((r) => String(r[0]).replace(/^'/, "") === "OTC000");
  assert.equal(String(tseRowH1[4]).replace(/^'/, ""), "2026/12/01", "H1：休市日資料日應為最後一根 K 棒日期 2026/12/01");
  assert.equal(tseRowH1[35], "旺得富日K", "H1：休市日 K棒來源應為旺得富日K，不得標示資料未更新");
  assert.equal(otcRowH1[35], "旺得富日K");
  assert.ok(String(tseRowH1[44]).includes('"volUnit":"億元"'), "H2：技術體檢 JSON 應記錄 volUnit: 億元");
  assert.ok(String(tseRowH1[44]).includes('"volValueUnit":"百萬元"'), "s35c R2：技術體檢 JSON 應記錄 volValueUnit: 百萬元");

  const runBeforeClose = ctx.runDailyTechnicalDiagnosis(true, new Date("2026-12-02T10:00:00+08:00"));
  assert.equal(runBeforeClose.ok, true);
  assert.deepEqual(Array.from(runBeforeClose.unupdatedMarketCodes), [], "H1：交易日 13:30 前手動執行不得將大盤計入 unupdatedMarketCodes");
  diagRowsH1 = sheetMap["技術體檢"]._data.slice(1);
  tseRowH1 = diagRowsH1.find((r) => String(r[0]).replace(/^'/, "") === "TSE000");
  assert.equal(String(tseRowH1[4]).replace(/^'/, ""), "2026/12/01");
  assert.equal(tseRowH1[35], "旺得富日K");

  // 2. 15:05（交易日 13:30 後）排程第 1 次執行：TSE000 有今日 K 棒，但 OTC000 缺今日 K 棒 -> 此時才標「資料未更新」並排重跑
  tseHasToday = true;
  otcHasToday = false;
  const run1 = ctx.runDailyTechnicalDiagnosis(false, new Date("2026-12-02T15:05:00+08:00"));
  assert.equal(run1.ok, true);
  assert.deepEqual(Array.from(run1.unupdatedCodes), []);
  assert.deepEqual(Array.from(run1.unupdatedMarketCodes), ["OTC000"]);
  assert.equal(run1.retryScheduled, true);
  assert.equal(run1.retryCount, 1);
  assert.equal(triggers.length, 1);

  const diagSheetRows = sheetMap["技術體檢"]._data.slice(1);
  const tseRow = diagSheetRows.find((r) => String(r[0]).replace(/^'/, "") === "TSE000");
  const otcRow = diagSheetRows.find((r) => String(r[0]).replace(/^'/, "") === "OTC000");
  assert.equal(tseRow[2], "大盤");
  assert.equal(otcRow[2], "大盤");
  assert.equal(tseRow[28], "—");
  assert.equal(otcRow[35], "資料未更新");
  assert.equal(otcRow[29], "無");
  assert.equal(otcRow[30], "無");
  assert.equal(otcRow[44], "");

  // 3. 驗證 API 在兩種 scope 與三種 pocket 皆回傳 diagnosis.market（volUnit 為「億元」、volValueUnit 為「百萬元」，個股不加 volValueUnit）
  for (const pk of ["1", "2", "combined"]) {
    for (const sc of ["holdings", ""]) {
      const apiRes = ctx.getMobileWatchlistData(false, sc, pk);
      assert.ok(apiRes.diagnosis && apiRes.diagnosis.market);
      assert.equal(apiRes.diagnosis.market.TSE000.barSource, "旺得富日K");
      assert.equal(apiRes.diagnosis.market.TSE000.nextDay.volUnit, "億元");
      assert.equal(apiRes.diagnosis.market.TSE000.nextDay.volValueUnit, "百萬元", "s35c R2：API 往返後指數 nextDay.volValueUnit 應保留為 百萬元");
      assert.ok(String(apiRes.diagnosis.market.TSE000.nextDay.standVolText).includes("億元"), "s35c R2：往返後顯示仍為 億元");
      if (apiRes.diagnosis.holdings["2330"]) {
        assert.equal(apiRes.diagnosis.holdings["2330"].nextDay.volValueUnit, undefined, "s35c R2：個股往返後不加 volValueUnit");
      }
      assert.equal(apiRes.diagnosis.market.OTC000.barSource, "資料未更新");
      assert.equal(apiRes.diagnosis.market.OTC000.nextDay, null);
    }
  }

  // 4. 2 次重跑後 OTC000 仍缺今日 K 棒：停止排程、不寫【通知】
  const retry1 = ctx.runDailyTechnicalDiagnosisRetry(new Date("2026-12-02T15:35:00+08:00"));
  assert.equal(retry1.retryScheduled, true);
  assert.equal(retry1.retryCount, 2);

  const retry2 = ctx.runDailyTechnicalDiagnosisRetry(new Date("2026-12-02T16:05:00+08:00"));
  assert.equal(retry2.retryScheduled, false);
  assert.equal(retry2.marketRetryExhausted, true);
  assert.equal(retry2.retryNotified, false);
  assert.equal(sheetMap["每日情報"], undefined);
  assert.ok(logs.some((l) => l.includes("大盤指數經 2 次重試仍未取得當日 K 棒") && l.includes("OTC000")));

  // 5. s35b C2：當個股 OHLCV 全部失敗（freshCount === 0 && staleComputedCodes.length === 0）時，
  //    保留工作表上原有的個股列不清空，但原地更新（或補在末尾）TSE000 與 OTC000 兩列！
  stocksShouldFail = true;
  otcHasToday = true; // 這次讓 OTC000 也有今日 2026/12/02 K 棒，驗證即使個股全失敗，OTC000 列仍會被原地更新為最新！
  const allStockFailRun = ctx.runDailyTechnicalDiagnosis(true, new Date("2026-12-02T16:15:00+08:00"));
  assert.equal(allStockFailRun.ok, false);
  assert.equal(allStockFailRun.error, "all_targets_failed");
  const rowsAfterStockFail = sheetMap["技術體檢"]._data.slice(1);
  assert.equal(rowsAfterStockFail.length, 5, "C2：原有 3 檔個股列保留 + 2 列大盤原地更新，共 5 列（不重複附加）");
  assert.ok(rowsAfterStockFail.some((r) => String(r[0]).replace(/^'/, "") === "2330" && String(r[4]).replace(/^'/, "") === "2026/12/02"), "C2：原有個股 2330 列完好保留");
  const otcAfterStockFail = rowsAfterStockFail.find((r) => String(r[0]).replace(/^'/, "") === "OTC000");
  assert.equal(String(otcAfterStockFail[4]).replace(/^'/, ""), "2026/12/02", "C2：即使個股全失敗，OTC000 大盤列仍原地更新為今日 2026/12/02");
  assert.equal(otcAfterStockFail[35], "旺得富日K", "C2：OTC000 大盤列狀態已由資料未更新原地更新為旺得富日K");
  stocksShouldFail = false;

  // 6. 回測與每日檢視略過大盤
  const btRes = ctx.runSignalBacktestToSheet();
  assert.equal(btRes.evaluatedTrades, 1);
});

test("s35 §3 & s35b C2/H2/N1：前端大盤卡分級標籤、超過 4 個日曆日標未更新、億元顯示、細項視窗與 N1 無大盤資料時自動隱藏", () => {
  const { ctx } = loadBackend({ now: new Date("2026-12-09T14:00:00+08:00") });
  const { sb, getEl } = createFrontendSandbox(ctx);

  const mockData = {
    pocket: "1",
    today: "2026/12/09",
    now: "2026-12-09T14:00:00+08:00",
    isTradingHours: false,
    updateTime: "12/09 14:00:00",
    portfolio: {
      totalCost: "1,000,000",
      totalValue: "1,150,000",
      unrealizedPnl: "+150,000",
      unrealizedRate: "+15.00%",
      realizedPnl: "20,000",
      totalCombinedPnl: "+170,000",
      todayPnl: "+12,000",
      todayRate: "+1.05%",
      isProfit: true,
      isCombinedProfit: true,
      isTodayProfit: true,
    },
    market: {
      twse: { price: "22,736.93", highLow: "+185.40", rate: "+0.82%", isUp: true, isDown: false, trend: [22600, 22736.93], refPrice: 22551.53 },
      tpex: { price: "257.84", highLow: "-1.12", rate: "-0.43%", isUp: false, isDown: true, trend: [259, 257.84], refPrice: 258.96 },
      vix: { price: "14.25", highLow: "-0.35", rate: "-2.40%", isUp: false, isDown: true, trend: [] },
    },
    stocks: [
      {
        code: "2330",
        name: "台積電",
        shares: "1,000",
        sharesNum: 1000,
        avgPrice: "1000.00",
        cost: "1,000,000",
        costNum: 1000000,
        price: "1,050",
        priceNum: 1050,
        rateText: "+1.94%",
        isUp: true,
        pnlFormatted: "+50,000",
        pnlRate: "+5.00%",
        pnlRateNum: 5,
        isProfit: true,
        todayPnlText: "+10,000",
        todayPnlNum: 10000,
        isTodayUp: true,
        weightNum: 100,
        weightText: "100.0%",
      },
    ],
    watchlist: [],
    diagnosis: {
      updatedAt: "2026/12/09 15:05:00",
      dataDate: "2026/12/09",
      lastRunOk: true,
      holdings: {
        "2330": {
          code: "2330",
          name: "台積電",
          scopeType: "持股",
          date: "2026/12/09",
          close: 1050,
          standStatus: "立 2（試單）",
          breakStatus: "無",
          signalReasons: "立線；立底",
          defensePriceText: "1015.00 (MA20)",
          defenseDistText: "3.3% (1.5x ATR)",
          rsText: "5日 +1.5 / 20日 +3.2 ★ 強於大盤",
          barSource: "旺得富日K",
          nextDay: {
            isConditional: true,
            nearestExit: { available: true, price: 1010, reason: "破線", levelTransition: "破 0 → 破 1（警戒）", text: "≤ 1010（破線，破 0 → 破 1（警戒））" },
            nearestEntry: { available: true, price: 1065, reason: "立勢", text: "≥ 1065（立勢）" },
            atrRange: { available: true, atr14: 22, low: 1028, high: 1072, text: "1028.00 ～ 1072.00（±ATR 22.00）" },
          },
        },
      },
      watchlist: {},
      market: {
        TSE000: {
          code: "TSE000",
          name: "加權指數",
          scopeType: "大盤",
          market: "上市",
          date: "2026/12/09",
          close: 22736.93,
          chgPct: "+0.82%",
          ma5: 22610.5,
          ma10: 22520.3,
          ma20: 22450.25,
          ma60: 22100.8,
          maAlignment: "多頭",
          kd: "K78.5 / D71.2",
          macd: "125.40 / 98.20 / 27.20",
          atr14: 280.5,
          divergenceActive: [
            { side: "底", reasons: ["KD"], double: false, pivotDate: "2026/12/04", pivotPrice: 22300.5, confirmDate: "2026/12/09", ageDays: 0, atrDist: 1.55 },
          ],
          rsText: "—",
          standStatus: "立 2（試單）",
          breakStatus: "無",
          signalReasons: "立底：收盤 > 最大量K高點；立線：收盤 > MA20 且均線上揚",
          defensePriceText: "22450.25 (MA20)",
          defenseDistText: "1.3% (1.0x ATR)",
          updatedAt: "2026/12/09 15:05:00",
          barSource: "旺得富日K",
          nextDay: {
            isConditional: true,
            isIndex: true,
            volUnit: "億元",
            nearestExit: { available: true, price: 22450.24, reason: "跌破MA20（第1日）", text: "≤ 22450.24（跌破MA20（第1日），破 0 → 無）" },
            nearestEntry: { available: true, price: 22890.13, reason: "立勢", volRequired: 384211, text: "≥ 22890.13（立勢；需量 ≥ 3,842.2 億元）" },
            breakMa: { available: true, rawThreshold: 22450.25, triggerPrice: 22450.24, belowMaDaysToday: 0, text: "≤ 22450.24（門檻 < 22450.25；今日已連 0 日收在 MA20 之下）" },
            standMa: { available: true, rawThreshold: 22450.25, triggerPrice: 22450.26, text: "≥ 22450.26（門檻 > 22450.25）" },
            breakVolLow: { available: true, rawThreshold: 22310.5, triggerPrice: 22310.49, text: "≤ 22310.49（最大量 4,200.0 億元低點）" },
            breakPivotLow: { available: true, rawThreshold: 22300.5, triggerPrice: 22300.49, text: "≤ 22300.49（2026/12/04 波段低點）" },
            standMomentum: { available: true, rawThreshold: 22890.12, triggerPrice: 22890.13, text: "≥ 22890.13（2026/11/28 波段高點，且量 ≥ 3,842.2 億元）" },
            standVolRequired: 384211,
            standVolText: "3,842.2 億元（近 4 日量合計 10,961.5 億元）",
            atrRange: { available: true, atr14: 280.5, low: 22456.43, high: 23017.43, text: "22456.43 ～ 23017.43（±ATR 280.50）" },
            summaryText: "明日 出場 ≤ 22450.24／入場 ≥ 22890.13（量 ≥ 3,842.2 億元）",
          },
        },
        OTC000: {
          code: "OTC000",
          name: "櫃買指數",
          scopeType: "大盤",
          market: "上櫃",
          date: "2026/12/08",
          barSource: "資料未更新",
          updatedAt: "資料過期（原資料日 2026/12/08）",
          standStatus: "無",
          breakStatus: "無",
          signalReasons: "資料未更新",
          defensePriceText: "-",
          defenseDistText: "-",
          rsText: "—",
          nextDay: null,
          divergenceActive: [],
        },
      },
    },
  };

  // 1. 渲染畫面：驗證大盤卡（加權顯示 🔴 立2、櫃買顯示 ⚠️ 未更新、VIX 無分級標籤）
  sb.renderUI(mockData);
  const bannerHtml = getEl("market-banner").innerHTML;
  assert.ok(bannerHtml.includes("🔴 立2"));
  assert.ok(bannerHtml.includes("⚠️ 未更新"));
  assert.ok(bannerHtml.includes('onclick="showDiagDetail(&quot;market_TSE000&quot;)"'));
  assert.ok(bannerHtml.includes('onclick="showDiagDetail(&quot;market_OTC000&quot;)"'));
  assert.ok(!bannerHtml.includes("market_VIX"));

  // 2. 點擊加權卡開啟 U2 細項視窗：驗證億元顯示、≤ / ≥ 符號
  sb.showDiagDetail("market_TSE000");
  const tseModalBody = getEl("dd-body").innerHTML;
  assert.ok(
    tseModalBody.includes("3,842.2 億元") &&
      tseModalBody.includes("≤ 22450.24") &&
      tseModalBody.includes("≥ 22890.13"),
    `H2 & C1：細項應以億元與 ≤ / ≥ 顯示明日關鍵價：${tseModalBody}`
  );

  // 3. 關鍵價頁最上方「📊 大盤」小區塊：驗證 ≤ / ≥ 符號
  const keyRes = ctx.buildKeyPriceRows_(mockData, "ALL", "2026-12-09T14:00:00+08:00");
  assert.equal(keyRes.marketRows.length, 2);
  assert.equal(keyRes.marketRows[0].targetPrefix, "破線 ≤", "C1：關鍵價頁大盤列破線運算子應統一為 ≤");
  assert.equal(keyRes.marketRows[0].targetPrice, 22450.24);
  assert.equal(keyRes.marketRows[1].available, false);
  assert.equal(keyRes.marketRows[1].text, "大盤資料未更新（資料日 12/08）");

  // 4. s35b C2：當大盤列的 date 比今天早超過 4 個日曆日（例如 2026/12/01 vs today 2026/12/09，即使 barSource 仍為 "旺得富日K"），
  //    大盤卡與細項視窗都必須顯示未更新，不顯示舊分級！
  const staleMarketData = JSON.parse(JSON.stringify(mockData));
  staleMarketData.diagnosis.market.TSE000.date = "2026/12/01"; // 距 2026/12/09 達 8 個日曆日 (> 4)
  staleMarketData.diagnosis.market.TSE000.barSource = "旺得富日K";
  sb.renderUI(staleMarketData);
  const staleBannerHtml = getEl("market-banner").innerHTML;
  assert.ok(!staleBannerHtml.includes("🔴 立2"), "C2：資料日比今天早超過 4 個日曆日時，大盤卡不得顯示過期的 🔴 立2");
  assert.equal((staleBannerHtml.match(/⚠️ 未更新/g) || []).length, 2, "C2：過期超過 4 日的加權卡與未更新的櫃買卡皆應顯示 ⚠️ 未更新");
  sb.showDiagDetail("market_TSE000");
  assert.ok(getEl("dd-body").innerHTML.includes("大盤資料未更新"), "C2：過期超過 4 日的大盤細項視窗應顯示大盤資料未更新");

  // 5. s35b N1：當 diagnosis.market 既無 TSE000 也無 OTC000（例如舊版快取 `{}`）時：
  //    - buildKeyPriceRows_ 的 marketRows 回傳 []
  //    - 關鍵價頁不渲染「📊 大盤」區塊
  //    - 大盤卡不加 .market-diag 與 clickable
  const noMarketData = JSON.parse(JSON.stringify(mockData));
  noMarketData.diagnosis.market = {};
  const keyResNoMarket = ctx.buildKeyPriceRows_(noMarketData, "ALL", "2026-12-09T14:00:00+08:00");
  assert.deepEqual(Array.from(keyResNoMarket.marketRows), [], "N1：diagnosis.market 為空物件時 marketRows 應回傳 []");
  sb.renderUI(noMarketData);
  const bannerNoMarket = getEl("market-banner").innerHTML;
  assert.ok(!bannerNoMarket.includes("market-diag"), "N1：無大盤體檢資料時大盤卡不渲染 .market-diag");
  assert.ok(!bannerNoMarket.includes("showDiagDetail"), "N1：無大盤體檢資料時大盤卡不加 onclick");
  const keyListNoMarket = getEl("key-list").innerHTML;
  assert.ok(!keyListNoMarket.includes("📊 大盤"), "N1：marketRows 為空時關鍵價頁不渲染『📊 大盤』區塊");
});

test("s35 §4 & s35b C1/H3：Telegram 總覽大盤段落（≤ / ≥ 符號）、H3 重跑時三種大盤去重情境（已送不重送、未更新補齊才送、分級再變標註與今日稍早相比）", () => {
  const sentMessages = [];
  let msgIdSeq = 500;

  const { ctx, propsStore } = loadBackend({
    now: new Date("2026-12-03T15:05:00+08:00"),
    properties: {
      TELEGRAM_ENABLED: "Y",
      TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      TG_TOPIC_20261203: "888",
    },
    fetch: (url, params) => {
      const payload = params && params.payload ? JSON.parse(params.payload) : {};
      if (String(url).includes("/sendMessage")) {
        sentMessages.push(payload);
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true, result: { message_id: ++msgIdSeq } }),
        };
      }
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true }) };
    },
  });

  ctx.setupTelegramQueueSheet();
  ctx.initDiagSnapshotSheet();

  // 1. 先寫入前一交易日 (2026/12/02) 的體檢快照
  const prevStockItems = [
    {
      code: "2330",
      name: "台積電",
      scopeType: "持股",
      date: "2026/12/02",
      close: 1000,
      standStatus: "立 1（觀察）",
      breakStatus: "無",
      signal: { standCount: 1, breakCount: 0, defensePrice: 980 },
      signalReasons: "立線",
      defensePriceText: "980.00 (MA20)",
    },
  ];
  const prevMarketItems = [
    {
      code: "TSE000",
      name: "加權指數",
      scopeType: "大盤",
      date: "2026/12/02",
      close: 22400,
      standStatus: "立 1（觀察）",
      breakStatus: "無",
      signal: { standCount: 1, breakCount: 0, defensePrice: 22200 },
      signalReasons: "立線",
      defensePriceText: "22200.00 (MA20)",
    },
    {
      code: "OTC000",
      name: "櫃買指數",
      scopeType: "大盤",
      date: "2026/12/02",
      close: 258,
      standStatus: "無",
      breakStatus: "破 1（警戒）",
      signal: { standCount: 0, breakCount: 1, defensePrice: 255 },
      signalReasons: "破線",
      defensePriceText: "255.00 (波段低)",
    },
  ];
  ctx.saveTelegramDiagSnapshotForDay_(
    "2026/12/02",
    prevStockItems,
    ctx.SpreadsheetApp.getActiveSpreadsheet(),
    "2026/12/02 15:05:00",
    null,
    prevMarketItems
  );
  assert.equal(JSON.parse(propsStore.DIAG_SNAPSHOT_LAST).rows, 1);

  // 2. 今日 (2026/12/03) 第 1 次執行 (15:05)：
  // - TSE000 由 立1 升級為 立2
  // - OTC000 尚未更新
  const todayStockItems = [
    {
      code: "2330",
      name: "台積電",
      scopeType: "持股",
      date: "2026/12/03",
      close: 1020,
      standStatus: "立 1（觀察）",
      breakStatus: "無",
      signal: { standCount: 1, breakCount: 0, defensePrice: 990 },
      signalReasons: "立線",
      defensePriceText: "990.00 (MA20)",
      defenseDistText: "2.9%",
      nextDay: { summaryText: "明日 出場 ≤ 990／入場 ≥ 1035" },
    },
  ];
  const marketDiagRun1 = {
    TSE000: {
      code: "TSE000",
      name: "加權<script>",
      scopeType: "大盤",
      date: "2026/12/03",
      close: 22736.93,
      standStatus: "立 2（試單）",
      breakStatus: "無",
      signal: { standCount: 2, breakCount: 0, defensePrice: 22450.25 },
      signalReasons: "立底 & 立線 <tag>",
      defensePriceText: "22450.25 (MA20)",
      defenseDistText: "1.3%",
      barSource: "旺得富日K",
      nextDay: {
        isConditional: true,
        isIndex: true,
        breakMa: { available: true, triggerPrice: 22450.24 },
        standMa: { available: true, triggerPrice: 22510.81 },
      },
    },
    OTC000: {
      code: "OTC000",
      name: "櫃買指數",
      scopeType: "大盤",
      date: "2026/12/02",
      barSource: "資料未更新",
      standStatus: "無",
      breakStatus: "無",
      signalReasons: "資料未更新",
      nextDay: null,
    },
  };

  const r1 = ctx.sendTelegramDiagnosisSummary_(todayStockItems, "2026/12/03", {
    runInfo: { kind: "scheduled", at: "15:05" },
    pocketLines: ["・錢袋 1：今日損益 <b>+$1,000</b>"],
    marketDiag: marketDiagRun1,
    todayMarketItems: [marketDiagRun1.TSE000],
    ss: ctx.SpreadsheetApp.getActiveSpreadsheet(),
    now: new Date("2026-12-03T15:05:00+08:00"),
  });
  assert.equal(r1.ok, true);
  assert.ok(!r1.enqueuedEvents.includes("diag_upgrade"));

  // 驗證 H3：TG_DIAG_SENT_20261203 已記錄 _market: { TSE000: "立2", OTC000: "unupdated" }
  const sentStore1 = JSON.parse(propsStore.TG_DIAG_SENT_20261203);
  assert.deepEqual(sentStore1._market, { TSE000: "立2", OTC000: "unupdated" }, "H3：首次發送總覽後應記錄 _market 狀態");

  ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T15:06:00+08:00").getTime(), maxItems: 10 });
  const overviewMsg = sentMessages.find((m) => m.text.includes("💰 帳戶總覽"));
  assert.ok(overviewMsg);
  assert.ok(
    overviewMsg.text.includes("・<b>加權&lt;script&gt;</b>：<b>立2</b>（升級：立1 → 立2）｜防守 <b>22450.25</b>（距 1.3%）｜明日 破線 ≤ <b>22450.24</b>／立線 ≥ <b>22510.81</b>"),
    `C1 & §4：加權指數行應使用 ≤ / ≥ 並完成 HTML 跳脫：${overviewMsg.text}`
  );
  assert.ok(overviewMsg.text.includes("・<b>櫃買指數</b>：大盤資料未更新"));

  // 3. s35b H3 情境 (a) & (b)：第 1 次重跑 (15:35 retry 1)
  //    - TSE000 首次發送時已是 "立2"，重跑時仍是 "立2" -> 絕不可再次併入 diag_upgrade！
  //    - OTC000 首次發送時為 "unupdated"，重跑時補上今日資料且由前日 破1 降級為 破2 -> 應併入 diag_downgrade！
  sentMessages.length = 0;
  const marketDiagRetry1 = {
    TSE000: marketDiagRun1.TSE000,
    OTC000: {
      code: "OTC000",
      name: "櫃買指數",
      scopeType: "大盤",
      date: "2026/12/03",
      close: 254.2,
      standStatus: "無",
      breakStatus: "破 2（減碼）",
      signal: { standCount: 0, breakCount: 2, defensePrice: 252.5 },
      signalReasons: "破線；破前低",
      defensePriceText: "252.50 (波段低)",
      defenseDistText: "0.7%",
      barSource: "旺得富日K",
      nextDay: {
        isConditional: true,
        isIndex: true,
        breakMa: { available: true, triggerPrice: 256.09 },
        standMa: { available: true, triggerPrice: 257.51 },
      },
    },
  };

  const r2 = ctx.sendTelegramDiagnosisSummary_(todayStockItems, "2026/12/03", {
    runInfo: { kind: "retry", retryNo: 1, at: "15:35", newlyUpdatedStocks: [] },
    pocketLines: ["・錢袋 1：今日損益 <b>+$1,000</b>"],
    marketDiag: marketDiagRetry1,
    todayMarketItems: [marketDiagRetry1.TSE000, marketDiagRetry1.OTC000],
    ss: ctx.SpreadsheetApp.getActiveSpreadsheet(),
    now: new Date("2026-12-03T15:35:00+08:00"),
  });
  assert.equal(r2.ok, true);
  assert.ok(!r2.enqueuedEvents.includes("diag_overview"), "重跑時總覽不重送");
  assert.ok(
    !r2.enqueuedEvents.includes("diag_upgrade"),
    "H3 情境 (a)：首次總覽已顯示『立1 → 立2』的 TSE000，重跑分級仍為 立2 時不得重複併入 diag_upgrade"
  );
  assert.ok(
    r2.enqueuedEvents.includes("diag_downgrade"),
    "H3 情境 (b)：首次總覽為 unupdated 的 OTC000，重跑補上今日資料且為 破2 時應併入 diag_downgrade"
  );

  ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T15:36:00+08:00").getTime(), maxItems: 10 });
  assert.equal(sentMessages.length, 1, "只應送出 1 則 diag_downgrade");
  const dwnMsg = sentMessages[0];
  assert.ok(
    dwnMsg.text.includes("・<b>OTC000 櫃買指數</b>（大盤）<b>破1 → 破2</b>") &&
      !dwnMsg.text.includes("與今日稍早相比"),
    `H3 情境 (b)：首次 unupdated 補齊時應與前一交易日比較：${dwnMsg.text}`
  );

  // 4. s35b H3 情境 (c)：第 2 次重跑 (16:05 retry 2)
  //    - TSE000 由今日稍早的「立2」進一步升級為「立3」 -> 應併入 diag_upgrade，且比較對象為今日稍早的「立2」，標註「（與今日稍早相比）」！
  //    - OTC000 維持「破2」（已在 retry 1 送過） -> 不再重複送出！
  sentMessages.length = 0;
  const marketDiagRetry2 = {
    TSE000: Object.assign({}, marketDiagRun1.TSE000, {
      standStatus: "立 3（確認）",
      signal: { standCount: 3, breakCount: 0, defensePrice: 22450.25 },
      signalReasons: "立底；立線；立勢",
    }),
    OTC000: marketDiagRetry1.OTC000,
  };

  const r3 = ctx.sendTelegramDiagnosisSummary_(todayStockItems, "2026/12/03", {
    runInfo: { kind: "retry", retryNo: 2, at: "16:05", newlyUpdatedStocks: [] },
    pocketLines: ["・錢袋 1：今日損益 <b>+$1,000</b>"],
    marketDiag: marketDiagRetry2,
    todayMarketItems: [marketDiagRetry2.TSE000, marketDiagRetry2.OTC000],
    ss: ctx.SpreadsheetApp.getActiveSpreadsheet(),
    now: new Date("2026-12-03T16:05:00+08:00"),
  });
  assert.equal(r3.ok, true);
  assert.ok(r3.enqueuedEvents.includes("diag_upgrade"), "H3 情境 (c)：TSE000 由 立2 變為 立3 時應併入 diag_upgrade");
  assert.ok(!r3.enqueuedEvents.includes("diag_downgrade"), "OTC000 已在 retry 1 送過 破2，retry 2 不得重複送出");

  ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T16:06:00+08:00").getTime(), maxItems: 10 });
  assert.equal(sentMessages.length, 1);
  const upgMsgRetry2 = sentMessages[0];
  assert.ok(
    upgMsgRetry2.text.includes("・<b>TSE000 加權&lt;script&gt;</b>（大盤）<b>立2 → 立3</b>（與今日稍早相比）"),
    `H3 情境 (c)：比較對象必須是今日稍早的 立2 並標註『（與今日稍早相比）』：${upgMsgRetry2.text}`
  );
});

test("s35d D1/D2/D3：_market 未記錄比照 unupdated 處理（null、空物件、缺單一指數、舊版無 _market、8KB 降級）、非 isAfterClose 大盤不進 todayMarketDiagItems、C1 x.xx5 邊界與 C2 附加/故障注入", () => {
  const { ctx: ctxPure } = loadBackend({ now: new Date("2026-12-03T15:35:00+08:00") });

  // =========================================================================
  // 1. D3 - C1：明確斷言門檻在 x.xx5 附近（100.545、100.54501、100.54499），往上、往下兩個方向的觸發價
  // =========================================================================
  for (const xVal of [100.545, 100.54501, 100.54499]) {
    const downP = ctxPure.roundToIndexGrid_(xVal, "exit");
    const upP = ctxPure.roundToIndexGrid_(xVal, "entry");
    assert.equal(downP, 100.54, `D3/C1：門檻 ${xVal} 往下（出場）觸發價必須為 100.54 (< ${xVal})`);
    assert.equal(upP, 100.55, `D3/C1：門檻 ${xVal} 往上（入場）觸發價必須為 100.55 (> ${xVal})`);
    assert.ok(downP < xVal && upP > xVal);
  }
  // 驗證 computeNextDayLevels_ 當近 19 根收盤平均落在 x.xx5（例如 100.545）時的 breakMa / standMa 觸發價
  // 18 根 100.50 + 1 根 101.355 = 1910.355 -> 1910.355 / 19 = 100.545
  const tdays25 = ctxPure.alertTradingDays_("2026/12/03", 25).slice().reverse();
  const barsAtHalfCent = tdays25.map((d, i) => {
    if (i < 6) return [d, 100.0, 101.0, 99.5, 100.0, 100000];
    if (i === 24) return [d, 101.0, 102.0, 100.5, 101.355, 120000];
    return [d, 100.5, 101.0, 100.0, 100.5, 100000];
  });
  const diagHalfCent = ctxPure.computeStockDiagnosis_(
    "OTC000",
    { name: "櫃買指數", scopeType: "大盤", market: "上櫃", isIndex: true, volUnit: "億元" },
    barsAtHalfCent,
    [],
    ctxPure.CONFIG.SIGNAL
  );
  assert.ok(Math.abs(diagHalfCent.nextDay.breakMa.rawThreshold - 100.545) < 1e-6);
  assert.equal(diagHalfCent.nextDay.breakMa.triggerPrice, 100.54, "D3/C1：門檻 100.545 往下破線價必須為 100.54");
  assert.equal(diagHalfCent.nextDay.standMa.triggerPrice, 100.55, "D3/C1：門檻 100.545 往上立線價必須為 100.55");

  // =========================================================================
  // 2. D1 - H3：沒有 _market 紀錄時（null、空物件、只有另一指數、舊版無 _market、8KB 降級），與 unupdated 同樣處理
  // =========================================================================
  const todayStockItems = [
    {
      code: "2330",
      name: "台積電",
      scopeType: "持股",
      date: "2026/12/03",
      close: 1020,
      standStatus: "立 1（觀察）",
      breakStatus: "無",
      signal: { standCount: 1, breakCount: 0, defensePrice: 990 },
      signalReasons: "立線",
      defensePriceText: "990.00 (MA20)",
      defenseDistText: "2.9%",
      nextDay: { summaryText: "明日 出場 ≤ 990／入場 ≥ 1035" },
    },
  ];
  const prevSnapMap = {
    "2330": { name: "台積電", scopeType: "持股", standCount: 1, standStatus: "立 1（觀察）", breakCount: 0, breakStatus: "無", defensePrice: 980, close: 1000, reasons: "立線" },
    TSE000: { name: "加權指數", scopeType: "大盤", standCount: 1, standStatus: "立 1（觀察）", breakCount: 0, breakStatus: "無", defensePrice: 22200, close: 22400, reasons: "立線" },
    OTC000: { name: "櫃買指數", scopeType: "大盤", standCount: 0, standStatus: "無", breakCount: 1, breakStatus: "破 1（警戒）", defensePrice: 255, close: 258, reasons: "破線" },
  };
  const marketTodayTseUp = {
    TSE000: {
      code: "TSE000",
      name: "加權指數",
      scopeType: "大盤",
      date: "2026/12/03",
      close: 22736.93,
      standStatus: "立 2（試單）",
      breakStatus: "無",
      signal: { standCount: 2, breakCount: 0, defensePrice: 22450.25 },
      signalReasons: "立底；立線",
      defensePriceText: "22450.25 (MA20)",
      defenseDistText: "1.3%",
      barSource: "旺得富日K",
      nextDay: { isConditional: true, isIndex: true, breakMa: { available: true, triggerPrice: 22450.24 }, standMa: { available: true, triggerPrice: 22450.26 } },
    },
    OTC000: {
      code: "OTC000",
      name: "櫃買指數",
      scopeType: "大盤",
      date: "2026/12/03",
      close: 257.8,
      standStatus: "無",
      breakStatus: "破 1（警戒）",
      signal: { standCount: 0, breakCount: 1, defensePrice: 255 },
      signalReasons: "破線",
      defensePriceText: "255.00 (波段低)",
      defenseDistText: "1.1%",
      barSource: "旺得富日K",
      nextDay: { isConditional: true, isIndex: true, breakMa: { available: true, triggerPrice: 258.91 }, standMa: { available: true, triggerPrice: 258.96 } },
    },
  };

  // (a) 直接驗證 buildTelegramDiagnosisMessages_：_market 為 null、空物件 {}、只有另一個指數 { OTC000: "破1" }
  for (const [caseLabel, ovMarket] of [
    ["_market 為 null", null],
    ["_market 為空物件 {}", {}],
    ["_market 只有另一個指數", { OTC000: "破1" }],
  ]) {
    const builtCase = ctxPure.buildTelegramDiagnosisMessages_(
      todayStockItems,
      prevSnapMap,
      ["・錢袋 1"],
      "2026/12/02",
      "2026/12/02",
      {
        todayKey: "2026/12/03",
        isRerun: true,
        overviewAlreadySent: true,
        overviewMarketState: ovMarket,
        marketDiag: marketTodayTseUp,
        todayMarketItems: [marketTodayTseUp.TSE000, marketTodayTseUp.OTC000],
      }
    );
    const upgSpec = builtCase.messages.find((m) => m.eventKey === "diag_upgrade");
    assert.equal(upgSpec.shouldSend, true, `D1 (${caseLabel})：前日立1、重跑立2 時 diag_upgrade.shouldSend 必須為 true`);
    assert.ok(
      upgSpec.stableBlocks.some((b) => b.includes("TSE000 加權指數") && b.includes("立1 → 立2") && !b.includes("與今日稍早相比")),
      `D1 (${caseLabel})：應依前一交易日比較產生『立1 → 立2』升級紀錄`
    );
  }

  // (b) 驗證「已有該代號且分級相同」時仍然不出現
  const builtSame = ctxPure.buildTelegramDiagnosisMessages_(
    todayStockItems,
    prevSnapMap,
    ["・錢袋 1"],
    "2026/12/02",
    "2026/12/02",
    {
      todayKey: "2026/12/03",
      isRerun: true,
      overviewAlreadySent: true,
      overviewMarketState: { TSE000: "立2", OTC000: "破1" },
      marketDiag: marketTodayTseUp,
      todayMarketItems: [marketTodayTseUp.TSE000, marketTodayTseUp.OTC000],
    }
  );
  const upgSpecSame = builtSame.messages.find((m) => m.eventKey === "diag_upgrade");
  assert.equal(upgSpecSame.shouldSend, false, "D1：已有該代號且分級相同（立2）時不得出現於 diag_upgrade");

  // (c) 透過 sendTelegramDiagnosisSummary_ 驗證「舊版 store 沒有 _market」與「8KB 降級後（含精簡保留與讀取降級無 _market）」
  for (const storeScenario of ["legacy_no_market", "degraded_8kb_compact", "degraded_corrupt_or_overflow"]) {
    const sentMsgs = [];
    let seq = 100;
    const { ctx: ctxD1, propsStore: propsD1 } = loadBackend({
      now: new Date("2026-12-03T15:35:00+08:00"),
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
        TG_TOPIC_20261203: "888",
      },
      fetch: (url, params) => {
        const payload = params && params.payload ? JSON.parse(params.payload) : {};
        if (String(url).includes("/sendMessage")) {
          sentMsgs.push(payload);
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true, result: { message_id: ++seq } }) };
        }
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true }) };
      },
    });
    ctxD1.setupTelegramQueueSheet();
    ctxD1.initDiagSnapshotSheet();
    ctxD1.saveTelegramDiagSnapshotForDay_(
      "2026/12/02",
      [
        { code: "2330", name: "台積電", scopeType: "持股", date: "2026/12/02", close: 1000, standStatus: "立 1（觀察）", breakStatus: "無", signal: { standCount: 1, breakCount: 0, defensePrice: 980 }, signalReasons: "立線" },
      ],
      ctxD1.SpreadsheetApp.getActiveSpreadsheet(),
      "2026/12/02 15:05:00",
      null,
      [
        { code: "TSE000", name: "加權指數", scopeType: "大盤", date: "2026/12/02", close: 22400, standStatus: "立 1（觀察）", breakStatus: "無", signal: { standCount: 1, breakCount: 0, defensePrice: 22200 }, signalReasons: "立線" },
        { code: "OTC000", name: "櫃買指數", scopeType: "大盤", date: "2026/12/02", close: 258, standStatus: "無", breakStatus: "破 1（警戒）", signal: { standCount: 0, breakCount: 1, defensePrice: 255 }, signalReasons: "破線" },
      ]
    );

    if (storeScenario === "legacy_no_market") {
      // 舊版 store：有 _overviewSent: true，但沒有 _market 欄位
      propsD1.TG_DIAG_SENT_20261203 = JSON.stringify({
        _overviewSent: true,
        _hashes: { diag_overview: "h_ov" },
      });
    } else if (storeScenario === "degraded_8kb_compact") {
      // 超過 8KB 觸發 saveTelegramDiagSentStore_ 精簡降級（且首次 _market 缺 TSE000）
      const hugeNames = {};
      for (let i = 0; i < 400; i++) hugeNames[`CODE_${i}`] = "超長名稱測試字串_".repeat(5);
      ctxD1.saveTelegramDiagSentStore_("20261203", {
        overviewSent: true,
        sections: { diag_stand2: hugeNames },
        hashes: { diag_overview: "h_ov" },
        names: hugeNames,
        market: { OTC000: "破1" },
      });
    } else {
      // store 損毀或降級後完全無 _market，但由 retry 執行觸發重跑
      propsD1.TG_DIAG_SENT_20261203 = "{corrupted_json";
    }

    const rSend = ctxD1.sendTelegramDiagnosisSummary_(todayStockItems, "2026/12/03", {
      runInfo: { kind: "retry", retryNo: 1, at: "15:35", newlyUpdatedStocks: [] },
      pocketLines: ["・錢袋 1"],
      marketDiag: marketTodayTseUp,
      todayMarketItems: [marketTodayTseUp.TSE000, marketTodayTseUp.OTC000],
      ss: ctxD1.SpreadsheetApp.getActiveSpreadsheet(),
      now: new Date("2026-12-03T15:35:00+08:00"),
    });
    assert.equal(rSend.ok, true);
    assert.ok(
      rSend.enqueuedEvents.includes("diag_upgrade"),
      `D1 (${storeScenario})：前日立1、重跑立2 時必須將 TSE000 併入 diag_upgrade`
    );
    ctxD1.processTelegramQueue_({ nowMs: new Date("2026-12-03T15:36:00+08:00").getTime(), maxItems: 10 });
    const upgMsg = sentMsgs.find((m) => m.text.includes("⬆️ 分級升級"));
    assert.ok(upgMsg && upgMsg.text.includes("TSE000 加權指數") && upgMsg.text.includes("立1 → 立2"), `D1 (${storeScenario})：應送出 TSE000 立1 → 立2`);
  }

  // =========================================================================
  // 3. D2 - H1：非 isAfterClose（如交易日 10:00）即使來源已有今日 K 棒，也不進 todayMarketItems、Telegram 不含大盤；13:30 後有今日 K 棒才進 todayMarketItems
  // =========================================================================
  {
    const prev130 = ctxPure.alertTradingDays_("2026/12/01", 130).slice().reverse();
    // 來源對個股與大盤都回傳含今日 (2026/12/02) 的 K 棒
    const barsWithToday = prev130
      .map((d, i) => [d, 500 + i, 505 + i, 495 + i, 502 + i, 200000])
      .concat([["2026/12/02", 632, 640, 630, 638, 300000]]);

    const tgMessages10am = [];
    let msgSeq10 = 1;
    const { ctx: ctxD2, sheetMap: smD2 } = loadBackend({
      now: new Date("2026-12-02T10:00:00+08:00"),
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
        TG_TOPIC_20261202: "777",
      },
      sheets: {
        持股: [
          ["表頭1"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["2330", "台積電", 500000, 1000, 500, 638, 138000, 0.276],
        ],
      },
      fetch: (url, params) => {
        if (String(url).includes("/sendMessage")) {
          tgMessages10am.push(JSON.parse(params.payload));
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true, result: { message_id: ++msgSeq10 } }) };
        }
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              chart: {
                data: [
                  {
                    _ItemName: ["日期", "開", "高", "低", "收", "量"],
                    DataPrice: barsWithToday.map((b) => [b[0].replace(/\//g, ""), b[1], b[2], b[3], b[4], b[5]]),
                  },
                ],
              },
            }),
        };
      },
    });
    ctxD2.setupTelegramQueueSheet();

    // (a) 交易日 10:00 手動執行（來源已有 2026/12/02 今日 K 棒）：
    const run10am = ctxD2.runDailyTechnicalDiagnosis(true, new Date("2026-12-02T10:00:00+08:00"));
    assert.equal(run10am.ok, true);
    assert.deepEqual(
      Array.from(run10am.todayMarketItems),
      [],
      "D2：交易日 10:00（非 isAfterClose）即使來源有今日 K 棒，也不得進入 todayMarketItems"
    );
    // 工作表與 API 仍照 H1 規則寫入大盤列
    const diagRows10am = smD2["技術體檢"]._data.slice(1);
    assert.ok(diagRows10am.some((r) => String(r[0]).replace(/^'/, "") === "TSE000" && r[35] === "旺得富日K"));
    // 檢查 Telegram 佇列送出的訊息：不含「📊 大盤」也不含 TSE000 / OTC000
    ctxD2.processTelegramQueue_({ nowMs: new Date("2026-12-02T10:01:00+08:00").getTime(), maxItems: 10 });
    const allTgText10am = tgMessages10am.map((m) => m.text).join("\n");
    assert.ok(!allTgText10am.includes("📊 <b>大盤</b>"), "D2：交易日 10:00 的 Telegram 訊息不得包含大盤段落");
    assert.ok(!allTgText10am.includes("TSE000") && !allTgText10am.includes("OTC000"), "D2：交易日 10:00 的 Telegram 訊息不得包含大盤指數");

    // (b) 交易日 15:05（13:30 後）執行：大盤進入 todayMarketItems，且 Telegram 總覽包含大盤
    tgMessages10am.length = 0;
    ctxD2.PropertiesService.getScriptProperties().deleteProperty("TG_DIAG_SENT_20261202");
    smD2["TG佇列"]._data.splice(1);
    const run15pm = ctxD2.runDailyTechnicalDiagnosis(false, new Date("2026-12-02T15:05:00+08:00"));
    assert.equal(run15pm.ok, true);
    assert.equal(run15pm.todayMarketItems.length, 2, "D2：13:30 後有今日 K 棒時，TSE000 與 OTC000 應進入 todayMarketItems");
    ctxD2.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:06:00+08:00").getTime(), maxItems: 10 });
    const allTgText15pm = tgMessages10am.map((m) => m.text).join("\n");
    assert.ok(allTgText15pm.includes("📊 <b>大盤</b>"), "D2：13:30 後的 Telegram 總覽應包含大盤段落");
  }

  // =========================================================================
  // 4. D3 - C2：個股全失敗且原本無大盤列時附加在最後；寫入大盤列時拋錯（故障注入）不破壞個股列、記錄於日誌與狀態、不拋到外層
  // =========================================================================
  {
    const prev130 = ctxPure.alertTradingDays_("2026/12/01", 130).slice().reverse();
    const barsWithToday = prev130
      .map((d, i) => [d, 500 + i, 505 + i, 495 + i, 502 + i, 200000])
      .concat([["2026/12/02", 632, 640, 630, 638, 300000]]);

    const existingStockRow = new Array(ctxPure.DIAGNOSIS_HEADERS.length).fill("-");
    existingStockRow[0] = "'2330";
    existingStockRow[1] = "台積電";
    existingStockRow[2] = "持股";
    existingStockRow[3] = "上市";
    existingStockRow[4] = "'2026/12/01";
    existingStockRow[35] = "旺得富日K";

    const { ctx: ctxC2, sheetMap: smC2, propsStore: propsC2, logs: logsC2 } = loadBackend({
      now: new Date("2026-12-02T15:05:00+08:00"),
      sheets: {
        持股: [
          ["表頭1"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["2330", "台積電", 500000, 1000, 500, 638, 138000, 0.276],
        ],
        技術體檢: [
          ctxPure.DIAGNOSIS_HEADERS.slice(),
          existingStockRow.slice(),
        ],
      },
      fetch: (url) => {
        if (url.includes("TSE000") || url.includes("OTC000")) {
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({
                chart: {
                  data: [
                    {
                      _ItemName: ["日期", "開", "高", "低", "收", "量"],
                      DataPrice: barsWithToday.map((b) => [b[0].replace(/\//g, ""), b[1], b[2], b[3], b[4], b[5]]),
                    },
                  ],
                },
              }),
          };
        }
        return { getResponseCode: () => 500, getContentText: () => "" };
      },
    });

    // (a) 個股全失敗、原本「技術體檢」只有 2330 個股列（沒有大盤列） -> 大盤列附加在最後
    const rAppend = ctxC2.runDailyTechnicalDiagnosis(true, new Date("2026-12-02T15:05:00+08:00"));
    assert.equal(rAppend.ok, false);
    assert.equal(rAppend.error, "all_targets_failed");
    const rowsAfterAppend = smC2["技術體檢"]._data;
    assert.equal(rowsAfterAppend.length, 4, "D3/C2：原本只有表頭+1列個股，應在最後附加 TSE000 與 OTC000 共 4 列");
    assert.equal(rowsAfterAppend[1][0], "'2330", "D3/C2：第 2 列個股 2330 完好保留");
    assert.equal(String(rowsAfterAppend[2][0]).replace(/^'/, ""), "TSE000", "D3/C2：第 3 列附加 TSE000");
    assert.equal(String(rowsAfterAppend[3][0]).replace(/^'/, ""), "OTC000", "D3/C2：第 4 列附加 OTC000");

    // (b) 故障注入（s35e E1/E2）：
    //     1. 第一筆寫入失敗：兩個代號 ["TSE000", "OTC000"] 都進 unupdatedMarketCodes，並排入重跑；錯誤只記固定代碼 market_row_write_error:TSE000,OTC000，不含原始例外字串
    //     2. 第二筆寫入失敗：第一筆 TSE000 已寫入今日新列，只有第二個代號 ["OTC000"] 進入 unupdatedMarketCodes；固定代碼為 market_row_write_error:OTC000
    //     3. 重跑耗盡：大盤未更新重跑滿 2 次後不寫【通知】，只有日誌
    //     4. 非 isAfterClose 時寫入失敗：不排重跑、不進 unupdatedMarketCodes，只記錄固定錯誤碼狀態
    //     5. 個股列不被破壞、鎖已釋放、快取已清除
    const diagSh = smC2["技術體檢"];
    // 先把表內兩列大盤的資料日設為前一日 '2026/12/01，以便驗證第一筆成功寫入與未寫入差異
    diagSh._data[2][4] = "'2026/12/01";
    diagSh._data[3][4] = "'2026/12/01";

    const origGetRange = diagSh.getRange.bind(diagSh);
    let failOnRow = 3; // row 3 = TSE000 (第一筆大盤列), row 4 = OTC000 (第二筆大盤列)
    const RAW_SECRET_ERR = "SECRET_RAW_SHEET_EXCEPTION_999";
    diagSh.getRange = (row, col, numRows, numCols) => {
      const rng = origGetRange(row, col, numRows, numCols);
      if (typeof row === "number" && row === failOnRow && numCols === ctxPure.DIAGNOSIS_HEADERS.length) {
        return Object.assign({}, rng, {
          setValues: () => {
            throw new Error(RAW_SECRET_ERR);
          },
        });
      }
      return rng;
    };

    // --- 測試 1：第一筆 (row 3 = TSE000) 寫入失敗（交易日 15:10 排程執行）---
    logsC2.length = 0;
    const rFaultFirst = ctxC2.runDailyTechnicalDiagnosis(false, new Date("2026-12-02T15:10:00+08:00"));
    assert.equal(rFaultFirst.ok, false, "E1：寫入大盤列拋錯時不得拋出未捕獲例外至外層");
    assert.equal(rFaultFirst.error, "all_targets_failed");
    assert.deepEqual(
      Array.from(rFaultFirst.unupdatedMarketCodes),
      ["TSE000", "OTC000"],
      "E1：第一筆寫入失敗時，TSE000 與 OTC000 兩個代號都算沒寫成功，皆須進入 unupdatedMarketCodes"
    );
    assert.equal(rFaultFirst.retryScheduled, true, "E1：isAfterClose 排程執行時應排入 30 分鐘後重跑");
    assert.equal(rFaultFirst.retryCount, 1);
    assert.equal(rFaultFirst.marketWriteError, "market_row_write_error:TSE000,OTC000", "E2：回傳結果只記固定代碼與代號清單");
    assert.equal(diagSh._data[1][0], "'2330", "E1：個股 2330 列不被破壞");
    assert.equal(diagSh._data[1][4], "'2026/12/01", "E1：個股 2330 原資料日完好無損");
    assert.equal(diagSh._data[2][4], "'2026/12/01", "E1：第一筆失敗時 TSE000 與 OTC000 皆未寫入新列");
    assert.equal(diagSh._data[3][4], "'2026/12/01");
    // 驗證鎖已正常釋放（可再次 tryLock）
    assert.equal(ctxC2.LockService.getScriptLock().tryLock(100), true, "E1：finally 區塊必須正常釋放鎖");
    ctxC2.LockService.getScriptLock().releaseLock();

    // E2：驗證日誌、DIAG_LAST_RUN_STATUS、回傳物件與 API lastRunReason 皆只含固定代碼，絕不含原始例外字串 RAW_SECRET_ERR
    assert.ok(
      logsC2.some((l) => l.includes("market_row_write_error:TSE000,OTC000")),
      "E2：日誌應包含固定代碼 market_row_write_error:TSE000,OTC000"
    );
    assert.ok(
      !logsC2.some((l) => l.includes(RAW_SECRET_ERR)),
      "E2：日誌絕不得包含原始例外訊息"
    );
    const savedRunSt1 = JSON.parse(propsC2.DIAG_LAST_RUN_STATUS);
    assert.equal(savedRunSt1.marketWriteError, "market_row_write_error:TSE000,OTC000");
    assert.ok(savedRunSt1.reason.includes("market_row_write_error:TSE000,OTC000"));
    assert.ok(!JSON.stringify(savedRunSt1).includes(RAW_SECRET_ERR), "E2：狀態屬性絕不得包含原始例外訊息");
    assert.ok(!JSON.stringify(rFaultFirst).includes(RAW_SECRET_ERR), "E2：回傳物件絕不得包含原始例外訊息");
    const apiAfterFault1 = ctxC2.getMobileWatchlistData(false, "", "1");
    assert.ok(String(apiAfterFault1.diagnosis.lastRunReason || "").includes("market_row_write_error:TSE000,OTC000"));
    assert.ok(!String(apiAfterFault1.diagnosis.lastRunReason || "").includes(RAW_SECRET_ERR), "E2：API lastRunReason 絕不得包含原始例外訊息");

    // --- 測試 2：第二筆 (row 4 = OTC000) 寫入失敗（第 1 次重跑 15:40）---
    failOnRow = 4;
    logsC2.length = 0;
    const rFaultSecond = ctxC2.runDailyTechnicalDiagnosisRetry(new Date("2026-12-02T15:40:00+08:00"));
    assert.equal(rFaultSecond.ok, false);
    assert.deepEqual(
      Array.from(rFaultSecond.unupdatedMarketCodes),
      ["OTC000"],
      "E1：第二筆寫入失敗時，只有第二個代號 OTC000 進入 unupdatedMarketCodes"
    );
    assert.equal(diagSh._data[2][4], "'2026/12/02", "E1：第一筆 TSE000 已成功寫入今日 2026/12/02 新列");
    assert.equal(diagSh._data[3][4], "'2026/12/01", "E1：第二筆 OTC000 因拋錯維持舊列");
    assert.equal(rFaultSecond.retryScheduled, true, "E1：第 1 次重跑後排入第 2 次重跑");
    assert.equal(rFaultSecond.retryCount, 2);
    assert.equal(rFaultSecond.marketWriteError, "market_row_write_error:OTC000", "E2：第二筆失敗固定代碼為 market_row_write_error:OTC000");
    assert.ok(!logsC2.some((l) => l.includes(RAW_SECRET_ERR)), "E2：日誌絕不得包含原始例外訊息");

    // --- 測試 3：重跑耗盡（大盤未更新重跑滿 2 次時不寫【通知】，只有日誌）---
    logsC2.length = 0;
    const rExhaustMktOnly = ctxC2.handleDiagnosisRetryAndNotify_(
      [],
      "2026/12/02",
      false,
      true,
      "",
      ["OTC000"]
    );
    assert.equal(rExhaustMktOnly.scheduled, false, "E1：重跑滿 2 次後不再排程");
    assert.equal(rExhaustMktOnly.marketRetryExhausted, true, "E1：標記 marketRetryExhausted: true");
    assert.equal(rExhaustMktOnly.notified, false, "E1：大盤重跑耗盡後不寫【通知】");
    assert.equal(smC2["每日情報"], undefined, "E1：不得建立或寫入每日情報【通知】");
    assert.ok(
      logsC2.some((l) => l.includes("大盤指數經 2 次重試仍未取得當日 K 棒") && l.includes("OTC000")),
      "E1：重跑耗盡後應記錄日誌"
    );

    // --- 測試 4：非 isAfterClose（如交易日 10:00）寫入失敗：不排重跑、不進 unupdatedMarketCodes，只記錄狀態 ---
    failOnRow = 3;
    logsC2.length = 0;
    delete propsC2.DIAG_RETRY_STATE;
    const rFaultMorning = ctxC2.runDailyTechnicalDiagnosis(false, new Date("2026-12-02T10:00:00+08:00"));
    assert.equal(rFaultMorning.ok, false);
    assert.deepEqual(Array.from(rFaultMorning.unupdatedMarketCodes), [], "E1：非 isAfterClose 時寫入失敗不進 unupdatedMarketCodes");
    assert.equal(rFaultMorning.retryScheduled, false, "E1：非 isAfterClose 時不排重跑");
    assert.equal(rFaultMorning.marketWriteError, "market_row_write_error:TSE000,OTC000", "E1/E2：非 isAfterClose 仍記錄固定錯誤碼狀態");
    assert.ok(!logsC2.some((l) => l.includes(RAW_SECRET_ERR)));

    diagSh.getRange = origGetRange;
  }
});
