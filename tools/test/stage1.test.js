const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadBackend } = require("./helpers/load_backend");

const fixtures = JSON.parse(
  fs.readFileSync(path.join(__dirname, "fixtures", "stage1_fixtures.json"), "utf8")
);

test("1-1 三大法人強化：computeInstitutionalStats_ 手算對照與連買遇 0 中斷", () => {
  const { ctx } = loadBackend();
  const stats = ctx.computeInstitutionalStats_(fixtures.institutional_2330);
  assert.ok(stats);
  assert.equal(stats.latestDate, "2026-11-28");

  // 外資：11/24 (-2000張), 11/25 (0張, 中斷!), 11/26 (+3000張), 11/27 (+5000張), 11/28 (+4000張)
  // 最新日 = +4000 張；5日累計 = -2000 + 0 + 3000 + 5000 + 4000 = +10000 張；連買 = 3 日 (於 11/25 的 0 中斷)
  assert.equal(stats.foreign.latest, 4000);
  assert.equal(stats.foreign.sum5d, 10000);
  assert.equal(stats.foreign.streak, 3);

  // 投信：11/24 (0張), 11/25 (+1000張), 11/26 (+1000張), 11/27 (+2000張), 11/28 (+3000張)
  // 最新日 = +3000 張；5日累計 = +7000 張；連買 = 4 日 (>= 3 日)
  assert.equal(stats.trust.latest, 3000);
  assert.equal(stats.trust.sum5d, 7000);
  assert.equal(stats.trust.streak, 4);

  // 自營商：11/24 (+100張), 11/25 (-300張), 11/26 (-200張), 11/27 (-400張), 11/28 (-500張)
  // 最新日 = -500 張；5日累計 = -1300 張；連賣 = -4 日
  assert.equal(stats.dealer.latest, -500);
  assert.equal(stats.dealer.sum5d, -1300);
  assert.equal(stats.dealer.streak, -4);

  // 標籤：「投信連買 ≥ 3 日」與「土洋同買」
  assert.deepEqual(Array.from(stats.tags), ["投信連買 ≥ 3 日", "土洋同買"]);
  assert.ok(stats.summary.includes("投信連買 ≥ 3 日"));
  assert.ok(stats.summary.includes("土洋同買"));
  assert.ok(stats.value.includes("+6,500 張"));
});

test("1-1 三大法人強化：土洋同賣、資料不足(<5日)、遇 0 中斷與 20 天查詢區間", () => {
  let queriedStart = "";
  let queriedEnd = "";
  const { ctx, getFetchCalls } = loadBackend({
    fetch: (url) => {
      const u = new URL(url);
      queriedStart = u.searchParams.get("start_date");
      queriedEnd = u.searchParams.get("end_date");
      return {
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({
            status: 200,
            data: [
              { date: "2026-11-27", name: "Foreign_Investor", buy: 1000000, sell: 3000000 },
              { date: "2026-11-27", name: "Investment_Trust", buy: 0, sell: 1000000 },
              { date: "2026-11-28", name: "Foreign_Investor", buy: 500000, sell: 2500000 },
              { date: "2026-11-28", name: "Investment_Trust", buy: 200000, sell: 1200000 },
            ],
          }),
      };
    },
  });

  const res = ctx.fetchFinMindInstitutionalItems_([{ code: "2603", name: "長榮" }]);
  assert.equal(getFetchCalls(), 1);
  // 驗證查詢區間為 20 天
  const diffDays = Math.round((new Date(queriedEnd) - new Date(queriedStart)) / 86400000);
  assert.equal(diffDays, 20);
  assert.equal(res.items.length, 1);
  assert.ok(res.items[0].summary.includes("土洋同賣"));
  assert.ok(res.items[0].value.includes("土洋同賣"));
  // S2：2 天資料皆賣超，streak 達視窗上限，應標示「連賣 ≥2 日」而非「連賣 2 日」
  assert.ok(res.items[0].summary.includes("連賣 ≥2 日"));

  // S2：測試連買達視窗上限 (例如 13 個交易日全買超 -> 連買 ≥13 日)
  const allBuyRows = Array.from({ length: 13 }, (_, i) => ({
    date: `2026-11-${String(i + 10).padStart(2, "0")}`,
    name: "Foreign_Investor",
    buy: 2000000,
    sell: 1000000,
  }));
  const cappedStats = ctx.computeInstitutionalStats_(allBuyRows);
  assert.equal(cappedStats.foreign.streak, 13);
  assert.equal(cappedStats.foreign.streakCapped, true);
  assert.equal(cappedStats.foreign.streakText, "連買 ≥13 日");

  // 空陣列邊界
  assert.equal(ctx.computeInstitutionalStats_([]), null);
});

test("1-2 月營收強化：computeRevenueStats_ 手算對照、M1 完整視窗與 M2 40 檔快取容量驗證", () => {
  let queriedRevStart = "";
  const { ctx, propsStore, getFetchCalls } = loadBackend({
    properties: {
      FINMIND_REV_CACHE: '{"legacy":true}',
    },
    fetch: (url) => {
      const u = new URL(url);
      queriedRevStart = u.searchParams.get("start_date");
      if (url.includes("data_id=0050")) {
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ status: 200, data: [] }),
        };
      }
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ status: 200, data: fixtures.revenue_15m }),
      };
    },
  });

  const rev = ctx.computeRevenueStats_(fixtures.revenue_15m);
  assert.ok(rev);
  assert.equal(rev.monthKey, "2026/03");
  assert.equal(rev.revenueYi, 18.0);
  // 2026/03 (18億) vs 2025/03 (12億) => YoY = +50.0%
  assert.ok(Math.abs(rev.yoy - 50.0) < 1e-6);
  // 2026/03 (18億) vs 2026/02 (13.2億) => MoM = +36.3636%
  assert.ok(Math.abs(rev.mom - ((18 / 13.2 - 1) * 100)) < 1e-4);
  // 今年累計 YoY：2026/1~3 (12+13.2+18 = 43.2億) vs 2025/1~3 (10+11+12 = 33億) => +30.909%
  assert.ok(Math.abs(rev.cumYoy - ((43.2 / 33 - 1) * 100)) < 1e-4);
  // 近 12 個月最高為 18 億 => is12mHigh = true
  assert.equal(rev.is12mHigh, true);
  // 2026/01 (+20%), 2026/02 (+20%), 2026/03 (+50%) 連續 3 個月 YoY > 0
  assert.equal(rev.yoyStreak, 3);
  assert.ok(rev.summary.includes("累計年增 +30.9%"));
  assert.ok(rev.summary.includes("近12月新高"));
  assert.ok(rev.summary.includes("連 3 月年增"));

  // M1 重現測試 1：15 個月不完整視窗 (2025 年只有 8~12 月 100，缺 1~7 月；2026 年 1~7 月 50、8~10 月 200)
  // matchedMonths = 3 !== latest.revenue_month (10) => cumYoy 必須為 null，不可用部分月份冒充 +100%
  const partial15m = [];
  for (let m = 8; m <= 12; m++) partial15m.push({ revenue_year: 2025, revenue_month: m, revenue: 100e8 });
  for (let m = 1; m <= 7; m++) partial15m.push({ revenue_year: 2026, revenue_month: m, revenue: 50e8 });
  for (let m = 8; m <= 10; m++) partial15m.push({ revenue_year: 2026, revenue_month: m, revenue: 200e8 });
  const partialRev = ctx.computeRevenueStats_(partial15m);
  assert.equal(partialRev.matchedYtdMonths, 3);
  assert.equal(partialRev.cumYoy, null);
  assert.ok(partialRev.summary.includes("累計年增 -"));

  // M1 重現測試 2：完整視窗 (補齊 2025 年 1~7 月 100；2026 年 1~7 月 50、8~10 月 200)
  // 真實累計年增 = (350 + 600) / 1000 - 1 = 950 / 1000 - 1 = -5.0%
  const fullWindow = [];
  for (let m = 1; m <= 12; m++) fullWindow.push({ revenue_year: 2025, revenue_month: m, revenue: 100e8 });
  for (let m = 1; m <= 7; m++) fullWindow.push({ revenue_year: 2026, revenue_month: m, revenue: 50e8 });
  for (let m = 8; m <= 10; m++) fullWindow.push({ revenue_year: 2026, revenue_month: m, revenue: 200e8 });
  const fullRev = ctx.computeRevenueStats_(fullWindow);
  assert.equal(fullRev.matchedYtdMonths, 10);
  assert.ok(Math.abs(fullRev.cumYoy - -5.0) < 1e-6);
  assert.ok(fullRev.summary.includes("累計年增 -5.0%"));

  // M1 重現測試 3：連續 YoY > 0 月數能超過 3 個月 (例如 2026/05~10 連續 6 個月 YoY > 0)
  const streak6Rows = [];
  for (let m = 1; m <= 12; m++) streak6Rows.push({ revenue_year: 2025, revenue_month: m, revenue: 100e8 });
  for (let m = 1; m <= 4; m++) streak6Rows.push({ revenue_year: 2026, revenue_month: m, revenue: 90e8 });
  for (let m = 5; m <= 10; m++) streak6Rows.push({ revenue_year: 2026, revenue_month: m, revenue: 120e8 });
  const streak6Rev = ctx.computeRevenueStats_(streak6Rows);
  assert.equal(streak6Rev.yoyStreak, 6);
  assert.ok(streak6Rev.summary.includes("連 6 月年增"));

  // 測試查詢起點為 (今年-2)-01-01、舊快取清除與 ETF 負向快取 (每檔獨立 property FM_REV_<code>)
  const r1 = ctx.fetchFinMindRevenueItems_([
    { code: "2330", name: "台積電" },
    { code: "0050", name: "元大台灣50" },
  ]);
  const expectedStartYear = new Date().getFullYear() - 2;
  assert.equal(queriedRevStart, `${expectedStartYear}-01-01`);
  assert.equal(propsStore.FINMIND_REV_CACHE, undefined); // 舊版單一 key 已被清除失效
  assert.equal(r1.items.length, 1);
  assert.equal(getFetchCalls(), 2);
  assert.ok(propsStore.FM_REV_2330);
  assert.ok(propsStore.FM_REV_0050);

  const r2 = ctx.fetchFinMindRevenueItems_([
    { code: "2330", name: "台積電" },
    { code: "0050", name: "元大台灣50" },
  ]);
  assert.equal(r2.items.length, 1);
  assert.equal(getFetchCalls(), 2); // 完全命中快取，外部請求數 0 增加

  // M2：量測 40 檔樣本之 UTF-8 位元組數
  const singleMap40 = {};
  let maxPerStockBytes = 0;
  for (let i = 1; i <= 40; i++) {
    const code = String(2300 + i);
    const entry = {
      fetchedAt: "2026/12/02",
      item: Object.assign({}, r1.items[0], { code, name: `測試股票${i}` }),
    };
    singleMap40[code] = entry;
    const perStockBytes = Buffer.byteLength(JSON.stringify(entry), "utf8");
    if (perStockBytes > maxPerStockBytes) maxPerStockBytes = perStockBytes;
  }
  const combined40Bytes = Buffer.byteLength(JSON.stringify(singleMap40), "utf8");
  // 驗證：若 40 檔塞進單一 property 會高達 ~13.9KB (> 8KB 且超過 PropertiesService 9KB 限制)，
  // 改為每檔獨立 property (FM_REV_<code>) 後，單一 property 僅 ~350 bytes (< 1KB，遠低於 9KB 上限)
  assert.ok(combined40Bytes > 8192, `40 檔合併 JSON 為 ${combined40Bytes} bytes，確實超過 8KB`);
  assert.ok(maxPerStockBytes < 1024, `單檔獨立 property 僅 ${maxPerStockBytes} bytes，遠低於 9KB 上限`);
});

test("1-3 盤中欄位輸出：getMobileWatchlistData 新欄位與 VWAP/外盤比顯示", () => {
  // 構造 list 分頁 (第 1 列標題，第 2 列 2330 報價，K 欄為 col 11)
  const listHeader = new Array(40).fill("");
  const listRow = new Array(40).fill("");
  listRow[10] = "2330"; // K 欄股號 (lData[0])
  listRow[11] = "2330"; // L 欄股號 (lData[1])
  listRow[12] = "台積電"; // M 欄股名
  listRow[18] = 1050; // S 欄現價 (lData[8])
  listRow[19] = 20; // T 欄漲跌 (lData[9])
  listRow[20] = 0.0194; // U 欄漲跌幅 (lData[10])
  listRow[21] = 1035; // V 欄開盤價 (lData[11])
  listRow[22] = 1055; // W 欄最高價 (lData[12])
  listRow[23] = 1030; // X 欄最低價 (lData[13])
  listRow[24] = 1030; // Y 欄昨收價 (lData[14])
  listRow[25] = 1042.5; // Z 欄成交均價 VWAP (lData[15])
  listRow[27] = 35600; // AB 欄總成交量(張) (lData[17])
  listRow[31] = 0.625; // AF 欄外盤比率 (lData[21]，底層小數 62.5%)
  listRow[32] = 1130; // AG 欄漲停價 (lData[22])
  listRow[33] = 927; // AH 欄跌停價 (lData[23])
  listRow[39] = "1035,1040,1050"; // AN 欄走勢 (lData[29])

  const holdingsRows = [
    ["表頭1"],
    ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
    ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
  ];

  const { ctx } = loadBackend({
    sheets: {
      list: [listHeader, listRow],
      持股: holdingsRows,
    },
  });

  const data = ctx.getMobileWatchlistData(true, "holdings", "1");
  assert.equal(data.stocks.length, 1);
  const st = data.stocks[0];
  // 既有欄位不變
  assert.equal(st.code, "2330");
  assert.equal(st.price, "1,050");
  assert.equal(st.pnlRate, "+5.00%");
  // 新增 1-3 盤中欄位
  assert.equal(st.openPrice, 1035);
  assert.equal(st.highPrice, 1055);
  assert.equal(st.lowPrice, 1030);
  assert.equal(st.vwap, 1042.5);
  assert.equal(st.volume, 35600);
  assert.equal(st.outerRatio, "62.5%");
  assert.equal(st.outerRatioNum, 62.5);
  assert.equal(st.vwapRelation, "上");
  assert.equal(st.aboveVwap, true);
});

test("1-4 交易績效檢討：computeTradeStats_ 手算對照、平手不計分母、當沖小計與期間篩選", () => {
  const { ctx } = loadBackend();
  const st = ctx.computeTradeStats_(fixtures.trades_sample);

  // 已平倉共 5 筆 (第 6 筆 2382 未賣出不計入)：
  // 獲利 3 筆 (+20000 [+20%], +10000 [+5%], 當沖 +5000 [+5%]) => 總獲利 = 35000, 平均獲利 = 35000/3 = 11666.67, 平均獲利% = 30%/3 = 10%
  // 虧損 1 筆 (-10000 [-10%]) => 平均虧損 = -10000, 平均虧損% = -10%
  // 平手 1 筆 (0) => 不計入勝率分母！分母 decidedCount = 3 + 1 = 4
  assert.equal(st.count, 5);
  assert.equal(st.winCount, 3);
  assert.equal(st.lossCount, 1);
  assert.equal(st.evenCount, 1);
  assert.equal(st.decidedCount, 4);

  // 勝率 = 3 / 4 = 75%
  assert.equal(st.winRate, 75);
  assert.equal(st.lossRate, 25);

  // 平均獲利 = 35000 / 3, 平均虧損 = -10000
  assert.ok(Math.abs(st.avgWin - 35000 / 3) < 1e-6);
  assert.ok(Math.abs(st.avgWinPct - 10) < 1e-6);
  assert.equal(st.avgLoss, -10000);
  assert.equal(st.avgLossPct, -10);

  // 盈虧比 = (35000 / 3) / 10000 = 1.166667
  assert.ok(Math.abs(st.payoffRatio - 3.5 / 3) < 1e-6);

  // 期望值 = 0.75 * (35000/3) - 0.25 * 10000 = 8750 - 2500 = 6250
  assert.ok(Math.abs(st.expectancy - 6250) < 1e-6);

  // 獲利單平均持有天數 (排除當沖)：(10 + 20) / 2 = 15 日；虧損單平均持有天數 = 30 日
  assert.equal(st.avgWinHoldDays, 15);
  assert.equal(st.avgLossHoldDays, 30);

  // 當沖獨立小計：1 筆, 勝率 100%, 總損益 +5000
  assert.equal(st.dayTrade.count, 1);
  assert.equal(st.dayTrade.winRate, 100);
  assert.equal(st.dayTrade.totalPnl, 5000);

  // 交易成本總額 = 500 + 1000 + 500 + 400 + 300 = 2700；占總獲利 (35000) 比例 = 2700 / 35000 * 100 = 7.714%
  assert.equal(st.tradeCost, 2700);
  assert.ok(Math.abs(st.costToProfitPct - (2700 / 35000) * 100) < 1e-6);

  // 期間篩選測試：只看 2026/11/01 ~ 2026/11/30 (含 2454 虧損、3037 平手、2603 當沖獲利，共 3 筆，1勝1敗1平 => 勝率 50%)
  const nov = ctx.computeTradeStats_(fixtures.trades_sample, {
    startDate: "2026/11/01",
    endDate: "2026/11/30",
  });
  assert.equal(nov.count, 3);
  assert.equal(nov.winCount, 1);
  assert.equal(nov.lossCount, 1);
  assert.equal(nov.evenCount, 1);
  assert.equal(nov.winRate, 50);

  // S1：測試 estimateLotTradeCost_ 波段個股 (0.3% 稅) vs 現股當沖 (0.15% 稅) vs ETF (0.1% 稅)
  const swingLot = { code: "2330", buy: "2026/11/01", sell: "2026/11/05", settleCost: 100142, proceeds: 99558 };
  const dayTradeLot = { code: "2330", buy: "2026/11/05", sell: "2026/11/05", settleCost: 100142, proceeds: 99708 };
  const etfLot = { code: "0050", buy: "2026/11/01", sell: "2026/11/05", settleCost: 100142, proceeds: 99758 };
  const swingCost = ctx.estimateLotTradeCost_(swingLot);
  const dtCost = ctx.estimateLotTradeCost_(dayTradeLot);
  const etfCost = ctx.estimateLotTradeCost_(etfLot);
  // 10萬元交易：買手續費 142 + 賣手續費 142 = 284；波段稅 300 (共 584)、當沖稅 150 (共 434)、ETF 稅 100 (共 384)
  assert.equal(swingCost, 584);
  assert.equal(dtCost, 434);
  assert.equal(etfCost, 384);
});

test("1-5 最大回撤口徑修正：computeMaxDrawdown_ NAV 口徑、回撤持續日數與恢復日數", () => {
  const { ctx } = loadBackend();

  // 案例 A：已恢復
  // mine (%): [0, +25, +50 (peak, NAV=1.5), +35 (NAV=1.35), +20 (trough, NAV=1.2), +35, +50 (recovered, NAV=1.5), +60]
  // 正確 NAV 回撤 = 1.2 / 1.5 - 1 = -20.0% (舊版百分點差會誤算為 20 - 50 = -30.0%)
  // peakIdx = 2, troughIdx = 4 => 回撤持續 2 個交易日
  // recoveryIdx = 6 => 恢復交易日數 = 6 - 4 = 2 個交易日
  const seriesRecovered = [0, 25, 50, 35, 20, 35, 50, 60];
  const ddA = ctx.computeMaxDrawdown_(seriesRecovered);
  assert.ok(Math.abs(ddA.maxDdPct - -20.0) < 1e-6);
  assert.equal(ddA.peakIdx, 2);
  assert.equal(ddA.troughIdx, 4);
  assert.equal(ddA.durationDays, 2);
  assert.equal(ddA.recovered, true);
  assert.equal(ddA.recoveryIdx, 6);
  assert.equal(ddA.recoveryDays, 2);
  assert.ok(ddA.maxDdText.includes("-20.0%"));
  assert.ok(ddA.maxDdText.includes("回撤 2 日"));
  assert.ok(ddA.maxDdText.includes("恢復 2 日"));

  // 案例 B：尚未恢復
  const seriesUnrecovered = [0, 25, 50, 35, 20, 35];
  const ddB = ctx.computeMaxDrawdown_(seriesUnrecovered);
  assert.ok(Math.abs(ddB.maxDdPct - -20.0) < 1e-6);
  assert.equal(ddB.durationDays, 2);
  assert.equal(ddB.recovered, false);
  assert.equal(ddB.recoveryDays, null);
  assert.equal(ddB.recoveryText, "尚未恢復");
  assert.ok(ddB.maxDdText.includes("尚未恢復"));

  // 案例 C：邊界案例 (單調上漲無回撤、點數不足)
  const ddUp = ctx.computeMaxDrawdown_([0, 5, 10, 20]);
  assert.equal(ddUp.maxDdPct, 0);
  assert.equal(ddUp.durationDays, 0);
  const ddShort = ctx.computeMaxDrawdown_([0]);
  assert.equal(ddShort.maxDdPct, 0);
});

test("相容性回歸檢查：parseKline_ 既有收盤價 map 輸出維持不變", () => {
  const { ctx } = loadBackend();
  const mockKlineJson = {
    chart: {
      data: [
        {
          _ItemName: ["日期", "開", "高", "低", "收", "量"],
          DataPrice: [
            [20261127, 1000, 1020, 995, 1010, 25000],
            [20261128, 1015, 1030, 1005, 1025, 30000],
          ],
        },
      ],
    },
  };
  const map = ctx.parseKline_(mockKlineJson);
  assert.deepEqual(Object.assign({}, map), {
    "2026/11/27": 1010,
    "2026/11/28": 1025,
  });
});

test("前端整合測試：realstock.html 內嵌 buildPerfOverlay_、renderTradeReview_ 與持股卡 VWAP/外盤顯示", () => {
  const vm = require("node:vm");
  const html = fs.readFileSync(path.resolve(__dirname, "..", "..", "realstock.html"), "utf8");
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(m, "realstock.html 應包含 <script> 區塊");

  const elements = {};
  const getEl = (id) => {
    if (!elements[id]) {
      elements[id] = {
        id,
        innerHTML: "",
        innerText: "",
        textContent: "",
        value: "",
        style: {},
        className: "",
        clientWidth: 360,
        clientHeight: 240,
        offsetParent: null,
        querySelectorAll: () => [],
        querySelector: () => ({ innerText: "", setAttribute: () => {}, style: {} }),
        getBoundingClientRect: () => ({ top: 0, left: 0, width: 360 }),
        insertAdjacentHTML: () => {},
      };
    }
    return elements[id];
  };

  const domSandbox = {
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
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    localStorage: {
      getItem: () => null,
      setItem: () => {},
    },
    location: {
      hash: "",
      pathname: "/realstock.html",
      search: "",
    },
    history: {
      replaceState: () => {},
    },
    window: {
      innerHeight: 800,
      addEventListener: () => {},
    },
    document: {
      body: { classList: { toggle: () => {} } },
      addEventListener: () => {},
      getElementById: getEl,
      querySelector: () => null,
      querySelectorAll: () => [],
      createDocumentFragment: () => ({ appendChild: () => {} }),
      createElement: () => ({ style: {}, appendChild: () => {} }),
    },
  };
  domSandbox.window.document = domSandbox.document;

  vm.createContext(domSandbox);
  vm.runInContext(m[1], domSandbox, { filename: "realstock.inline.js" });

  // 1-5: 測試前端 buildPerfOverlay_
  const pts = [
    { d: "2026/11/01", mine: 0, vix: 15 },
    { d: "2026/11/02", mine: 50, vix: 16 },
    { d: "2026/11/03", mine: 20, vix: 22 },
    { d: "2026/11/04", mine: 35, vix: 18 },
  ];
  const ov = domSandbox.buildPerfOverlay_(
    pts,
    pts.map((p) => p.mine),
    (i) => i * 50,
    (v) => 100 - v,
    10,
    20,
    200
  );
  assert.ok(ov.maxDdText.includes("-20.0%"));
  assert.ok(ov.maxDdText.includes("回撤 1 日"));
  assert.ok(ov.maxDdText.includes("尚未恢復"));

  // 1-3: 測試前端 renderStocks 顯示 VWAP (上/下) 與 外盤比率
  domSandbox.renderStocks({
    pocket: "1",
    stocks: [
      {
        code: "2330",
        name: "台積電",
        price: "1,050",
        priceNum: 1050,
        rateText: "+1.94%",
        isUp: true,
        isDown: false,
        shares: "1,000",
        cost: "1,000,000",
        costNum: 1000000,
        marketValueNum: 1050000,
        avgPrice: "1000.00",
        pnlFormatted: "+50,000",
        pnlRate: "+5.00%",
        pnlRateNum: 5,
        todayPnlText: "+20,000",
        todayPnlNum: 20000,
        isTodayUp: true,
        isTodayDown: false,
        weightNum: 100,
        weightText: "100.0%",
        vwap: 1042.5,
        vwapRelation: "上",
        outerRatio: "62.5%",
        outerRatioNum: 62.5,
        trend: [1035, 1050],
        refPrice: 1030,
      },
    ],
  });
  const stockHtml = getEl("stock-list").innerHTML;
  assert.ok(stockHtml.includes("VWAP"));
  assert.ok(stockHtml.includes("1042.50(上)"));
  assert.ok(stockHtml.includes("外盤"));
  assert.ok(stockHtml.includes("62.5%"));

  // 1-4: 測試前端 renderTradeReview_ (含 N1 不傳 tradeLots、僅由 tradeLotsByPocket 合併，以及 S1 交易成本估算標示)
  domSandbox.renderTradeReview_(
    {
      pocket: "combined",
      tradeLotsByPocket: {
        1: fixtures.trades_sample.slice(0, 3),
        2: fixtures.trades_sample.slice(3),
      },
    },
    "2026/10/01",
    "2026/11/30"
  );
  const reviewHtml = getEl("perf-trade-review").innerHTML;
  assert.ok(reviewHtml.includes("交易績效檢討"));
  assert.ok(reviewHtml.includes("不含當沖"), "U4：標題應註明不含當沖");
  assert.ok(reviewHtml.includes("4 筆 · 66.7%"), "U4：排除 1 筆當沖後應為 4 筆非當沖（2勝1敗1平，勝率 66.7%）");
  assert.ok(!reviewHtml.includes("當沖（買日=賣日）"), "U4：前端不再顯示當沖小計");
  assert.ok(reviewHtml.includes("交易成本（估算，未計手續費折扣）"));
  assert.ok(reviewHtml.includes("錢袋1"));
  assert.ok(reviewHtml.includes("錢袋2"));
});

