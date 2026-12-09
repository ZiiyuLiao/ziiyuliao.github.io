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

test("s19 網頁版本號、觀察清單同步可見化、持股依最近買進日排序完整驗證（涵蓋 1~8 項）", async () => {
  const os = require("os");
  const vm = require("vm");
  const genStandalone = require("../gen_standalone");
  const { createMockSheet } = require("./helpers/load_backend");
  const { ctx, sheetMap } = loadBackend();

  // 1. 版號純函式：雜湊相同不升版；同日升序號；跨日序號回到 1；舊版號格式錯誤時從今天 -1 開始
  {
    const rSame = genStandalone.computeNextAppVersion("2026.12.02-3", "52f9be7bb5dbe120", "52f9be7bb5dbe120", "2026.12.03");
    assert.deepEqual(rSame, { version: "2026.12.02-3", hash: "52f9be7bb5dbe120", changed: false });

    const rSameDayBump = genStandalone.computeNextAppVersion("2026.12.03-1", "aaaa111122223333", "bbbb444455556666", "2026.12.03");
    assert.deepEqual(rSameDayBump, { version: "2026.12.03-2", hash: "bbbb444455556666", changed: true });

    const rNewDayReset = genStandalone.computeNextAppVersion("2026.12.02-5", "aaaa111122223333", "bbbb444455556666", "2026.12.03");
    assert.deepEqual(rNewDayReset, { version: "2026.12.03-1", hash: "bbbb444455556666", changed: true });

    const rBadOldVer = genStandalone.computeNextAppVersion("invalid-version", "aaaa111122223333", "aaaa111122223333", "2026.12.03");
    assert.deepEqual(rBadOldVer, { version: "2026.12.03-1", hash: "aaaa111122223333", changed: true });
  }

  // 2 & 3. gen_standalone.js 與硬連結驗證（使用暫存目錄複本測試，絕不改動 repo 內正式檔案）
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stock-s19-gen-"));
  try {
    const repoSrcPath = path.resolve(__dirname, "../../StockWatchlist_Full.js");
    const tmpSrcPath = path.join(tmpDir, "StockWatchlist_Full.js");
    const tmpClaspDir = path.join(tmpDir, ".clasp");
    fs.mkdirSync(tmpClaspDir, { recursive: true });
    const tmpHardlinkPath = path.join(tmpClaspDir, "程式碼.js");
    const tmpOutHtml1 = path.join(tmpDir, "realstock1.html");
    const tmpOutHtml2 = path.join(tmpDir, "realstock2.html");
    const tmpVersionJson = path.join(tmpDir, "version.json");

    fs.copyFileSync(repoSrcPath, tmpSrcPath);
    // 建立硬連結
    fs.linkSync(tmpSrcPath, tmpHardlinkPath);
    const initialInode = fs.statSync(tmpSrcPath).ino;
    assert.equal(fs.statSync(tmpHardlinkPath).ino, initialInode, "初始硬連結 inode 應相同");

    // 先跑一次確保 tmpSrcPath 處於最新 hash 同步狀態
    const rInit = genStandalone.generateStandalone({
      srcPath: tmpSrcPath,
      outPath: tmpOutHtml1,
      versionJsonPath: tmpVersionJson,
      todayDotDate: "2026.12.03",
    });
    const srcContentAfterInit = fs.readFileSync(tmpSrcPath, "utf8");

    // (2a) 前端沒改時連續執行兩次：輸出逐位元相同、StockWatchlist_Full.js 不被改寫
    const rRun1 = genStandalone.generateStandalone({
      srcPath: tmpSrcPath,
      outPath: tmpOutHtml1,
      versionJsonPath: tmpVersionJson,
      todayDotDate: "2026.12.03",
    });
    const rRun2 = genStandalone.generateStandalone({
      srcPath: tmpSrcPath,
      outPath: tmpOutHtml2,
      versionJsonPath: tmpVersionJson,
      todayDotDate: "2026.12.03",
    });
    assert.equal(rRun1.changed, false, "前端未改動時 changed 應為 false");
    assert.equal(rRun2.changed, false, "前端未改動時第 2 次執行 changed 應為 false");
    assert.equal(
      Buffer.compare(fs.readFileSync(tmpOutHtml1), fs.readFileSync(tmpOutHtml2)),
      0,
      "前端未改動時連續執行兩次產生的 HTML 必須逐位元相同"
    );
    assert.equal(fs.readFileSync(tmpSrcPath, "utf8"), srcContentAfterInit, "前端未改動時不得改寫原始碼檔案");

    // --check 不寫檔（無變更時回報不需要升版）
    const rCheckUnchanged = genStandalone.generateStandalone({
      checkOnly: true,
      srcPath: tmpSrcPath,
      outPath: tmpOutHtml1,
      versionJsonPath: tmpVersionJson,
      todayDotDate: "2026.12.03",
    });
    assert.equal(rCheckUnchanged.changed, false);
    assert.ok(rCheckUnchanged.statusText.includes("不需要"));

    // (2b & 3) 修改暫存複本的前端內容：先測 --check 不寫檔，再正式升版並驗證 version.json 與硬連結 inode 不斷
    const modifiedSrc = srcContentAfterInit.replace(
      "<title>即時持股看盤</title>",
      "<title>即時持股看盤 (測試升版)</title>"
    );
    fs.writeFileSync(tmpSrcPath, modifiedSrc, "utf8");
    const htmlBeforeBump = fs.readFileSync(tmpOutHtml1, "utf8");
    const verJsonBeforeBump = fs.readFileSync(tmpVersionJson, "utf8");

    const rCheckChanged = genStandalone.generateStandalone({
      checkOnly: true,
      srcPath: tmpSrcPath,
      outPath: tmpOutHtml1,
      versionJsonPath: tmpVersionJson,
      todayDotDate: "2026.12.03",
    });
    assert.equal(rCheckChanged.changed, true);
    assert.ok(rCheckChanged.statusText.includes("需要升版"));
    assert.equal(fs.readFileSync(tmpSrcPath, "utf8"), modifiedSrc, "--check 不得改寫 StockWatchlist_Full.js");
    assert.equal(fs.readFileSync(tmpOutHtml1, "utf8"), htmlBeforeBump, "--check 不得改寫 realstock.html");
    assert.equal(fs.readFileSync(tmpVersionJson, "utf8"), verJsonBeforeBump, "--check 不得改寫 version.json");

    // 正式執行升版（s19c：驗證輸出印出備份路徑，且成功後備份檔已刪除）
    const genLogs = [];
    const rBumped = genStandalone.generateStandalone({
      srcPath: tmpSrcPath,
      outPath: tmpOutHtml1,
      versionJsonPath: tmpVersionJson,
      backupDir: tmpDir,
      todayDotDate: "2026.12.03",
      logFn: (msg) => genLogs.push(msg),
    });
    assert.equal(rBumped.changed, true);
    const parsedPrev = genStandalone.parseAppVersion_(rInit.version);
    const expectedNextVer = parsedPrev.datePart === "2026.12.03" ? `2026.12.03-${parsedPrev.seq + 1}` : "2026.12.03-1";
    assert.equal(rBumped.version, expectedNextVer);
    assert.deepEqual(JSON.parse(fs.readFileSync(tmpVersionJson, "utf8")), { version: expectedNextVer });
    assert.ok(rBumped.backupPath && genLogs.some((l) => l.includes(rBumped.backupPath)), "應印出備份路徑");
    assert.ok(!fs.existsSync(rBumped.backupPath), "成功後應刪除備份檔");

    // (3) 驗證硬連結 inode 相同且內容一致
    const statSrcAfter = fs.statSync(tmpSrcPath);
    const statLinkAfter = fs.statSync(tmpHardlinkPath);
    assert.equal(statSrcAfter.ino, initialInode, "原地寫入後 inode 必須保持不變");
    assert.equal(statLinkAfter.ino, initialInode, ".clasp/程式碼.js 硬連結 inode 必須相同");
    assert.equal(
      fs.readFileSync(tmpSrcPath, "utf8"),
      fs.readFileSync(tmpHardlinkPath, "utf8"),
      "兩個硬連結路徑內容必須完全一致"
    );
    assert.ok(fs.readFileSync(tmpHardlinkPath, "utf8").includes(`var APP_VERSION = "${expectedNextVer}";`));

    // (s19c §1.5) 故障注入與寫入順序驗證：
    const baselineSrc = fs.readFileSync(tmpSrcPath, "utf8");
    const baselineHtml = fs.readFileSync(tmpOutHtml1, "utf8");
    const baselineVerJson = fs.readFileSync(tmpVersionJson, "utf8");

    // Case A：內嵌 JS 驗證失敗 -> 三個檔案都不變
    const badInlineJsSrc = baselineSrc.replace(
      "var currentData = ${dataJson};",
      "var currentData = ${dataJson}; var BAD_SYNTAX = ;;; (",
    );
    fs.writeFileSync(tmpSrcPath, badInlineJsSrc, "utf8");
    assert.throws(
      () =>
        genStandalone.generateStandalone({
          srcPath: tmpSrcPath,
          outPath: tmpOutHtml1,
          versionJsonPath: tmpVersionJson,
          backupDir: tmpDir,
          todayDotDate: "2026.12.03",
          logFn: () => {},
        }),
      /SyntaxError/,
      "內嵌 JS 語法錯誤應在寫入任何檔案前拋錯中止"
    );
    assert.equal(fs.readFileSync(tmpSrcPath, "utf8"), badInlineJsSrc, "內嵌 JS 驗證失敗時原始碼檔案不得被改寫");
    assert.equal(fs.readFileSync(tmpOutHtml1, "utf8"), baselineHtml, "內嵌 JS 驗證失敗時 realstock.html 不得被改寫");
    assert.equal(fs.readFileSync(tmpVersionJson, "utf8"), baselineVerJson, "內嵌 JS 驗證失敗時 version.json 不得被改寫");

    // 準備一份合法的前端小改動供後續寫入故障注入測試
    const validChangedSrc = baselineSrc.replace(
      "<title>即時持股看盤 (測試升版)</title>",
      "<title>即時持股看盤 (測試寫入保護)</title>"
    );
    fs.writeFileSync(tmpSrcPath, validChangedSrc, "utf8");

    // Case B：原始碼原地寫入中途拋錯（模擬半寫損毀後拋出 EIO） -> 原始碼內容由備份還原、HTML 與 version.json 不變、提示 git checkout
    let shouldFailFirstSrcWrite = true;
    const writeErrFs = Object.assign({}, fs, {
      writeFileSync: (targetPath, data, enc) => {
        if (path.resolve(String(targetPath)) === path.resolve(tmpSrcPath) && shouldFailFirstSrcWrite) {
          shouldFailFirstSrcWrite = false;
          // 模擬截斷並寫入不完整內容後發生磁碟錯誤
          fs.writeFileSync(targetPath, "// CORRUPTED PARTIAL WRITE", enc);
          const e = new Error("EIO: i/o error writing source");
          e.code = "EIO";
          throw e;
        }
        return fs.writeFileSync(targetPath, data, enc);
      },
    });
    assert.throws(
      () =>
        genStandalone.generateStandalone({
          fsImpl: writeErrFs,
          srcPath: tmpSrcPath,
          outPath: tmpOutHtml1,
          versionJsonPath: tmpVersionJson,
          backupDir: tmpDir,
          todayDotDate: "2026.12.03",
          logFn: () => {},
        }),
      /git checkout -- StockWatchlist_Full\.js/,
      "原始碼寫入失敗應提示可用 git checkout 復原"
    );
    assert.equal(fs.readFileSync(tmpSrcPath, "utf8"), validChangedSrc, "原始碼寫入拋錯時必須由備份還原為寫入前內容");
    assert.equal(fs.statSync(tmpSrcPath).ino, initialInode, "還原後硬連結 inode 仍不變");
    assert.equal(fs.readFileSync(tmpOutHtml1, "utf8"), baselineHtml, "原始碼寫入失敗時 HTML 不變");
    assert.equal(fs.readFileSync(tmpVersionJson, "utf8"), baselineVerJson, "原始碼寫入失敗時 version.json 不變");

    // Case C：原始碼寫入後讀回比對不一致 -> 原始碼內容由備份還原、HTML 與 version.json 不變
    let srcReadCount = 0;
    const readMismatchFs = Object.assign({}, fs, {
      readFileSync: (targetPath, enc) => {
        if (path.resolve(String(targetPath)) === path.resolve(tmpSrcPath)) {
          srcReadCount++;
          // 第 1 次讀取是初始載入，第 2 次是寫入後的讀回驗證
          if (srcReadCount === 2) {
            return "// TAMPERED OR TRUNCATED READBACK";
          }
        }
        return fs.readFileSync(targetPath, enc);
      },
    });
    assert.throws(
      () =>
        genStandalone.generateStandalone({
          fsImpl: readMismatchFs,
          srcPath: tmpSrcPath,
          outPath: tmpOutHtml1,
          versionJsonPath: tmpVersionJson,
          backupDir: tmpDir,
          todayDotDate: "2026.12.03",
          logFn: () => {},
        }),
      /讀回比對不一致/,
      "讀回不一致應拋錯並還原"
    );
    assert.equal(fs.readFileSync(tmpSrcPath, "utf8"), validChangedSrc, "讀回不一致時必須由備份還原原始碼");
    assert.equal(fs.readFileSync(tmpOutHtml1, "utf8"), baselineHtml, "讀回不一致時 HTML 不變");
    assert.equal(fs.readFileSync(tmpVersionJson, "utf8"), baselineVerJson, "讀回不一致時 version.json 不變");

    // Case D：HTML rename 失敗 -> version.json 絕不更新（確保 version.json 宣告的版號不會指向不存在/舊的網頁）
    const htmlRenameFailFs = Object.assign({}, fs, {
      renameSync: (oldP, newP) => {
        if (path.resolve(String(newP)) === path.resolve(tmpOutHtml1)) {
          const e = new Error("EXDEV: simulated rename failure on realstock.html");
          e.code = "EXDEV";
          throw e;
        }
        return fs.renameSync(oldP, newP);
      },
    });
    assert.throws(
      () =>
        genStandalone.generateStandalone({
          fsImpl: htmlRenameFailFs,
          srcPath: tmpSrcPath,
          outPath: tmpOutHtml1,
          versionJsonPath: tmpVersionJson,
          backupDir: tmpDir,
          todayDotDate: "2026.12.03",
          logFn: () => {},
        }),
      /simulated rename failure on realstock\.html/
    );
    assert.equal(fs.readFileSync(tmpOutHtml1, "utf8"), baselineHtml, "HTML rename 失敗時原 HTML 不變");
    assert.equal(
      fs.readFileSync(tmpVersionJson, "utf8"),
      baselineVerJson,
      "HTML rename 失敗時 version.json 絕不可更新"
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4. 新版提示與版號數值比較（2026.12.10-1 > 2026.12.9-3）及 s19c 日曆驗證（2026.02.31 不合法；閏年 2028.02.29 合法）
  {
    assert.equal(ctx.compareAppVersions_("2026.12.10-1", "2026.12.9-3"), 1, "數值比較 12/10 必須大於 12/9");
    assert.equal(ctx.compareAppVersions_("2026.12.03-10", "2026.12.03-2"), 1, "同日序號 10 必須大於 2");
    assert.equal(ctx.compareAppVersions_("2026.12.03-1", "2026.12.03-1"), 0);
    assert.equal(ctx.compareAppVersions_("2026.12.02-9", "2026.12.03-1"), -1);
    assert.equal(ctx.compareAppVersions_("bad", "2026.12.03-1"), null);

    // s19c §2：parseAppVersion_ 日曆驗證
    assert.equal(ctx.parseAppVersion_("2026.02.31-1"), null, "2026.02.31 不存在，必須判定不合法");
    assert.equal(ctx.parseAppVersion_("2026.02.29-1"), null, "2026 非閏年，02.29 必須判定不合法");
    assert.equal(ctx.parseAppVersion_("2026.04.31-1"), null, "4 月無 31 日，必須判定不合法");
    assert.equal(genStandalone.parseAppVersion_("2026.02.31-1"), null, "gen_standalone 端 2026.02.31 亦須判定不合法");
    const leapParsed = ctx.parseAppVersion_("2028.02.29-1");
    assert.ok(leapParsed, "2028 為閏年，2028.02.29-1 必須合法");
    assert.equal(leapParsed.normalized, "2028.02.29-1");
  }

  // 5. 後端 lastBuyDate：多筆未賣取最晚；已賣出的不算；部分賣出；無紀錄給空字串；scope=holdings 與 combined 也有此欄位
  {
    // 測試純函式 computeLastBuyDateByCode_
    const sampleLots = [
      // 2330：兩筆未賣（2026/10/10、2026/12/01）+ 一筆更晚但已賣出（2026/12/02 買、2026/12/03 賣） -> 應取 2026/12/01
      { code: "2330", buy: "2026/10/10", shares: 1000, cost: 1000000, sell: "" },
      { code: "2330", buy: "2026/12/01", shares: 500, cost: 520000, sell: "" },
      { code: "2330", buy: "2026/12/02", shares: 500, cost: 530000, sell: "2026/12/03" },
      // 2317：部分賣出拆列（2026/11/05 買進拆成兩列：一列 2026/11/20 已賣出、一列無賣日仍持有 1000 股） -> 應取 2026/11/05
      { code: "2317", buy: "2026/11/05", shares: 1000, cost: 200000, sell: "2026/11/20" },
      { code: "2317", buy: "2026/11/05", shares: 1000, cost: 200000, sell: "" },
      // 2454：全部已賣出 -> 不在未賣出 map 中（給空字串）
      { code: "2454", buy: "2026/11/18", shares: 1000, cost: 1300000, sell: "2026/11/25" },
    ];
    const lastBuyMap = ctx.computeLastBuyDateByCode_(sampleLots);
    assert.equal(lastBuyMap["2330"], "2026/12/01");
    assert.equal(lastBuyMap["2317"], "2026/11/05");
    assert.equal(lastBuyMap["2454"], undefined);

    // 測試 getMobileWatchlistData（含 scope="holdings" 與 pocket="combined"）
    const makeTradeRow = (code, buy, shares, cost, sell) => [
      code, "股名", buy, shares, 100, 142, 0, cost, "", "", "", sell || "", sell ? cost : "", "", "", "", "", sell ? cost + 1000 : "", sell ? 1000 : "",
    ];
    sheetMap["持股"] = createMockSheet("持股", [
      ["標題"],
      ["股號", "股名", "成本", "庫存", "均價", "市價", "未結損益", "損益率"],
      ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
      ["2317", "鴻海", 400000, 2000, 200, 210, 20000, 0.05],
    ]);
    sheetMap["入出清單"] = createMockSheet("入出清單", [
      ["股號", "股名", "買日", "股數", "買價", "手續費", "", "成本", "", "", "", "賣日", "結算成本", "", "", "", "", "應收付", "損益"],
      makeTradeRow("2330", "2026/10/10", 500, 500000, ""),
      makeTradeRow("2330", "2026/12/01", 500, 500000, ""),
      makeTradeRow("2330", "2026/12/02", 500, 500000, "2026/12/03"),
      makeTradeRow("2317", "2026/11/15", 2000, 400000, "2026/11/25"), // 已全數賣出（無未賣紀錄）
    ]);
    sheetMap["持股2"] = createMockSheet("持股2", [
      ["標題"],
      ["股號", "股名", "成本", "庫存", "均價", "市價", "未結損益", "損益率"],
      ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
    ]);
    sheetMap["入出清單2"] = createMockSheet("入出清單2", [
      ["股號", "股名", "買日", "股數", "買價", "手續費", "", "成本", "", "", "", "賣日", "結算成本", "", "", "", "", "應收付", "損益"],
      makeTradeRow("2330", "2026/11/20", 1000, 1000000, ""),
    ]);

    const fullData1 = ctx.getMobileWatchlistData(true, "", "1");
    const s2330Full = fullData1.stocks.find((s) => s.code === "2330");
    const s2317Full = fullData1.stocks.find((s) => s.code === "2317");
    assert.equal(s2330Full.lastBuyDate, "2026/12/01");
    assert.equal(s2317Full.lastBuyDate, "", "無未賣出買進紀錄時應給空字串");

    const holdingsOnlyData1 = ctx.getMobileWatchlistData(true, "holdings", "1");
    assert.equal(holdingsOnlyData1.scope, "holdings");
    assert.equal(holdingsOnlyData1.stocks.find((s) => s.code === "2330").lastBuyDate, "2026/12/01", "scope=holdings 也必須包含 lastBuyDate");
    assert.equal(holdingsOnlyData1.stocks.find((s) => s.code === "2317").lastBuyDate, "");

    const combinedData = ctx.getMobileWatchlistData(true, "", "combined");
    const combined2330 = combinedData.stocks.filter((s) => s.code === "2330");
    assert.equal(combined2330.length, 2);
    assert.equal(combined2330.find((s) => s.pocket === "1").lastBuyDate, "2026/12/01");
    assert.equal(combined2330.find((s) => s.pocket === "2").lastBuyDate, "2026/11/20");
  }

  // 4b, 6, 7 & 8. 前端 DOM 測試：新版提示、購入日排序与混合排序、觀察清單同步時間與尚未體檢、esc 跳脫
  {
    const html = ctx.buildMobileAppHtml(null, true);
    assert.ok(
      html.includes('title="全部更新：持股、觀察清單、大盤、情報、績效、關鍵價"'),
      "全部更新按鈕 title 必須包含『觀察清單』"
    );
    assert.ok(html.includes('id="app-version-label"'), "標題列應包含版本號標籤");

    const m = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(m);

    const els = {};
    const getEl = (id) => {
      if (!els[id]) {
        els[id] = {
          id,
          innerHTML: "",
          innerText: "",
          textContent: "",
          value: "",
          className: "",
          style: {},
          clientWidth: 360,
          clientHeight: 200,
          offsetParent: null,
          addEventListener: () => {},
          querySelector: () => null,
          querySelectorAll: () => [],
        };
      }
      return els[id];
    };

    let fetchMockHandler = async () => ({ ok: false });
    let fetchCallUrls = [];
    let replacedUrls = [];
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
      Intl,
      URLSearchParams,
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
      fetch: (u, opts) => {
        fetchCallUrls.push({ u, opts });
        return Promise.resolve(fetchMockHandler(u, opts));
      },
      localStorage: {
        getItem: () => null,
        setItem: () => {},
      },
      location: {
        hash: "",
        pathname: "/realstock.html",
        search: "",
        reload: () => {},
        replace: (u) => {
          replacedUrls.push(u);
        },
      },
      history: {
        replaceState: () => {},
      },
      window: {
        innerHeight: 800,
        addEventListener: () => {},
      },
      document: {
        visibilityState: "hidden",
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

    // (4b) 測試新版提示 checkRemoteVersion_
    domSandbox.PAGE_APP_VERSION = "2026.12.09-3";
    domSandbox.IS_GAS = false;

    // 遠端較新（2026.12.10-1 > 2026.12.09-3） -> 顯示提示，且點擊導向 ?v=<normalized>（保留既有參數與 hash、覆寫舊 v）
    fetchMockHandler = async () => ({
      ok: true,
      json: async () => ({ version: "v2026.12.10-1" }),
    });
    domSandbox.checkRemoteVersion_();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getEl("version-update-banner").style.display, "block");
    assert.ok(getEl("version-update-banner").innerHTML.includes("有新版 v2026.12.10-1，請重新整理"));

    // s19b：驗證點擊新版提示時保留既有查詢參數、覆寫 v 為 normalized 版號、並保留 location.hash
    domSandbox.location.pathname = "/realstock.html";
    domSandbox.location.search = "?pocket=2&v=2026.12.01-1&foo=bar";
    domSandbox.location.hash = "#token=my_hash_token";
    replacedUrls = [];
    const didNav = domSandbox.reloadToLatestVersion_();
    assert.equal(didNav, true);
    assert.equal(replacedUrls.length, 1);
    assert.equal(
      replacedUrls[0],
      "/realstock.html?pocket=2&v=2026.12.10-1&foo=bar#token=my_hash_token",
      "s19b：必須保留既有參數、覆寫 v 為 normalized 值、並保留 location.hash"
    );

    // s19b：非法版號不導向
    replacedUrls = [];
    assert.equal(domSandbox.reloadToLatestVersion_("invalid_version"), false, "非法版號應回傳 false 且不導向");
    assert.equal(domSandbox.reloadToLatestVersion_(""), false, "空版號應回傳 false 且不導向");
    assert.equal(replacedUrls.length, 0, "非法版號時絕不可呼叫 location.replace");
    domSandbox.location.search = "";
    domSandbox.location.hash = "";

    // 遠端相同 -> 不顯示
    fetchMockHandler = async () => ({
      ok: true,
      json: async () => ({ version: "2026.12.09-3" }),
    });
    domSandbox.checkRemoteVersion_();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getEl("version-update-banner").style.display, "none");

    // 遠端較舊 -> 不顯示
    fetchMockHandler = async () => ({
      ok: true,
      json: async () => ({ version: "2026.12.08-9" }),
    });
    domSandbox.checkRemoteVersion_();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getEl("version-update-banner").style.display, "none");

    // 遠端格式錯誤 -> 不顯示
    fetchMockHandler = async () => ({
      ok: true,
      json: async () => ({ version: "<script>bad</script>" }),
    });
    domSandbox.checkRemoteVersion_();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getEl("version-update-banner").style.display, "none");

    // 遠端讀取失敗（s19c §2：先成功顯示提示，下一次讀取失敗（.catch 或 r.ok === false）-> 提示消失並清空）
    fetchMockHandler = async () => ({
      ok: true,
      json: async () => ({ version: "2026.12.10-1" }),
    });
    domSandbox.checkRemoteVersion_();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getEl("version-update-banner").style.display, "block", "先確認新版提示已顯示");

    fetchMockHandler = async () => {
      throw new Error("network error");
    };
    domSandbox.checkRemoteVersion_();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getEl("version-update-banner").style.display, "none", "讀取失敗 (.catch) 時必須隱藏先前已顯示的橫幅");
    assert.equal(getEl("version-update-banner").innerHTML, "", "讀取失敗 (.catch) 時必須清空橫幅內容");
    assert.equal(domSandbox.latestRemoteVersion_, "", "讀取失敗時必須清空 latestRemoteVersion_");

    // 再次成功顯示提示，接著測試 r.ok === false (HTTP 500) -> 提示消失並清空
    fetchMockHandler = async () => ({
      ok: true,
      json: async () => ({ version: "2026.12.10-1" }),
    });
    domSandbox.checkRemoteVersion_();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getEl("version-update-banner").style.display, "block");

    fetchMockHandler = async () => ({ ok: false, status: 500 });
    domSandbox.checkRemoteVersion_();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getEl("version-update-banner").style.display, "none", "r.ok 為 false 時必須隱藏橫幅");
    assert.equal(getEl("version-update-banner").innerHTML, "", "r.ok 為 false 時必須清空橫幅內容");

    // IS_GAS = true -> 不檢查（不發送 fetch）
    fetchCallUrls = [];
    domSandbox.IS_GAS = true;
    domSandbox.checkRemoteVersion_();
    assert.equal(fetchCallUrls.length, 0, "IS_GAS 為 true 時不得檢查 version.json");
    domSandbox.IS_GAS = false;

    // (6) 購入日排序：降冪、升冪、空日期永遠在最後、合計混合排序取較晚日期、同年/跨年顯示
    const sortOpts = Array.from(domSandbox.SORT_OPTIONS);
    assert.deepEqual(
      { key: sortOpts[sortOpts.length - 1].key, label: sortOpts[sortOpts.length - 1].label },
      { key: "buyDate", label: "購入日" }
    );

    const testCombinedStocks = [
      // 2330 在錢袋1 (2026/11/05) 與錢袋2 (2026/12/01) -> 合併後應取較晚的 2026/12/01
      {
        code: "2330",
        name: "台積電",
        pocket: "1",
        pocketLabel: "錢袋1",
        sharesNum: 1000,
        costNum: 1000000,
        marketValueNum: 1050000,
        lastBuyDate: "2026/11/05",
      },
      {
        code: "2330",
        name: "台積電",
        pocket: "2",
        pocketLabel: "錢袋2",
        sharesNum: 500,
        costNum: 500000,
        marketValueNum: 525000,
        lastBuyDate: "2026/12/01",
      },
      // 2454 跨年買進 (2025/11/20)
      {
        code: "2454",
        name: "聯發科",
        pocket: "1",
        pocketLabel: "錢袋1",
        sharesNum: 1000,
        costNum: 1200000,
        marketValueNum: 1300000,
        lastBuyDate: "2025/11/20",
      },
      // 2317 空日期 ("") -> 無論升降冪永遠排最後
      {
        code: "2317",
        name: "鴻海 <script>alert(1)</script>",
        pocket: "1",
        pocketLabel: "錢袋1",
        sharesNum: 2000,
        costNum: 400000,
        marketValueNum: 420000,
        lastBuyDate: "",
      },
    ];

    const merged = Array.from(domSandbox.mergeStocksByCode_(testCombinedStocks));
    const m2330 = merged.find((s) => s.code === "2330");
    assert.equal(m2330.lastBuyDate, "2026/12/01", "合計混合排序合併時應取兩個錢袋中較晚的 lastBuyDate");

    domSandbox.currentData = {
      today: "2026/12/03",
      pocket: "combined",
      stocks: testCombinedStocks,
    };
    domSandbox.groupMode = "mixed";

    // 點選「購入日」排序（預設降冪：2330 (2026/12/01) -> 2454 (2025/11/20) -> 2317 (空日期最後)）
    domSandbox.setSort("buyDate");
    assert.equal(domSandbox.sortKey, "buyDate");
    assert.equal(domSandbox.sortDesc, true);
    const htmlDesc = getEl("stock-list").innerHTML;
    const idx2330Desc = htmlDesc.indexOf("2330");
    const idx2454Desc = htmlDesc.indexOf("2454");
    const idx2317Desc = htmlDesc.indexOf("2317");
    assert.ok(idx2330Desc < idx2454Desc && idx2454Desc < idx2317Desc, "降冪時應為 2330 -> 2454 -> 2317(空日期最後)");
    assert.ok(htmlDesc.includes("最近買進 12/01"), "同年買進應顯示『最近買進 12/01』");
    assert.ok(htmlDesc.includes("最近買進 2025/11/20"), "跨年買進應顯示『最近買進 2025/11/20』");
    assert.ok(!htmlDesc.includes("<script>alert(1)</script>"), "持股名稱必須經 esc 跳脫");

    // 再點一次「購入日」切換升冪：2454 (2025/11/20) -> 2330 (2026/12/01) -> 2317 (空日期永遠在最後)
    domSandbox.setSort("buyDate");
    assert.equal(domSandbox.sortDesc, false);
    const htmlAsc = getEl("stock-list").innerHTML;
    const idx2454Asc = htmlAsc.indexOf("2454");
    const idx2330Asc = htmlAsc.indexOf("2330");
    const idx2317Asc = htmlAsc.indexOf("2317");
    assert.ok(idx2454Asc < idx2330Asc && idx2330Asc < idx2317Asc, "升冪時應為 2454 -> 2330 -> 2317(空日期永遠在最後)");

    // (7 & 8) 觀察清單：標頭顯示清單同步時間、無體檢資料顯示「尚未體檢（15 點後更新）」、所有字串經 esc 處理
    domSandbox.renderWatchlist({
      updateTime: "08:52",
      watchlist: [
        { code: "3017", name: "奇鋐 <img src=x onerror=alert(1)>", entryPrice: 600, addedDate: "2026/12/01" },
        { code: "3231", name: "緯創", entryPrice: 110, addedDate: "2026/12/02" },
      ],
      diagnosis: {
        updatedAt: "2026/12/02 15:12",
        watchlist: {
          "3231": {
            code: "3231",
            close: 115,
            chgPct: "+1.77%",
            standStatus: "立2(試單)",
            breakStatus: "無",
          },
        },
      },
    });
    const watchHeadHtml = getEl("watch-head").innerHTML;
    const watchListHtml = getEl("watch-list").innerHTML;
    assert.ok(
      watchHeadHtml.includes("清單同步 08:52｜體檢更新 2026/12/02 15:12"),
      `觀察清單標頭應顯示同步時間與體檢更新時間 (實際: ${watchHeadHtml})`
    );
    assert.ok(
      watchListHtml.includes("尚未體檢（15 點後更新）"),
      "無體檢資料的觀察股 (3017) 價格欄應顯示『尚未體檢（15 點後更新）』"
    );
    assert.ok(!watchListHtml.includes("14:45 後更新"), "不得再含有舊文字『14:45 後更新』");
    const realstockHtml = fs.readFileSync(path.resolve(__dirname, "../../realstock.html"), "utf8");
    const versionJsonObj = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../version.json"), "utf8"));
    assert.ok(!realstockHtml.includes("14:45 後更新"), "realstock.html 不得再含『14:45 後更新』");
    assert.ok(realstockHtml.includes("尚未體檢（15 點後更新）"), "realstock.html 應含『尚未體檢（15 點後更新）』");
    assert.equal(versionJsonObj.version, ctx.APP_VERSION, "version.json 版號應與 APP_VERSION 一致");
    assert.ok(realstockHtml.includes("v" + ctx.APP_VERSION), "realstock.html 應含最新自動升版版號");
    assert.ok(watchListHtml.includes("收盤 115 (+1.77%)"), "有體檢資料的觀察股 (3231) 應正常顯示收盤價");
    assert.ok(!watchListHtml.includes("<img src=x"), "觀察股文字必須經 esc 跳脫");
  }
});


