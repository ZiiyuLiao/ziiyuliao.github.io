const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadBackend } = require("./helpers/load_backend");

// 產生合成日 K 棒輔助函式：[[date, open, high, low, close, volume], ...]
function genBars(count, basePrice = 100, step = 0.5, baseVol = 1000) {
  const bars = [];
  const startMs = Date.UTC(2026, 0, 2);
  let dCount = 0;
  let dayOffset = 0;
  while (dCount < count) {
    const dt = new Date(startMs + dayOffset * 86400000);
    dayOffset++;
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dt.getUTCDate()).padStart(2, "0");
    const c = Number((basePrice + dCount * step).toFixed(2));
    const o = Number((c - 0.5).toFixed(2));
    const h = Number((c + 1.0).toFixed(2));
    const l = Number((c - 1.0).toFixed(2));
    bars.push([`${y}/${m}/${d}`, o, h, l, c, baseVol]);
    dCount++;
  }
  return bars;
}

test("(a) computeInstitutionalStats_：四捨五入為 0 張時顯示「0 張」而非「-0 張」", () => {
  const { ctx } = loadBackend();
  const rows = [
    { date: "2026-11-28", name: "Foreign_Investor", buy: 100000, sell: 0 },
    { date: "2026-11-28", name: "Investment_Trust", buy: 0, sell: 0 },
    // -200 股除以 1000 四捨五入在 JS 為 -0，修正後應為 0 張
    { date: "2026-11-28", name: "Dealer_self", buy: 100, sell: 300 },
  ];
  const st = ctx.computeInstitutionalStats_(rows);
  assert.equal(Object.is(st.dealer.latest, -0), false);
  assert.equal(st.dealer.latest, 0);
  assert.ok(st.summary.includes("自營商 0 張"));
  assert.ok(!st.summary.includes("-0 張"));
});

test("2-1 & 2-2 觀察清單唯讀解析、parseKlineOhlcv_ 120+ 日與 CacheService 分片快取", () => {
  const todayYmd = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Taipei" }).format(new Date()).replace(/-/g, "");
  const rawBars130 = genBars(130, 50, 0.2, 2000).map((b) => [
    b[0].replace(/\//g, ""),
    b[1],
    b[2],
    b[3],
    b[4],
    b[5] * 1000, // 以「股」為單位測試自動轉「張」
  ]);
  rawBars130[rawBars130.length - 1][0] = todayYmd;

  let etfTriedStk = false;
  const { ctx, cacheStore, getFetchCalls } = loadBackend({
    sheets: {
      觀察清單: [
        ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
        ["2330", "台積電", "2026/11/01", "先進封裝滿載", "AI晶片", 1020, "拉回月線看", "Y"],
        ["2454", "聯發科", "2026/11/05", "天璣旗艦", "邊緣AI", 1250, "暫不追", "N"],
      ],
    },
    fetch: (url) => {
      if (url.includes("0050") && url.includes("etf_tw")) {
        // 模擬 ETF 第一種網址失敗，測試自動互換至 stk_tw 重試
        etfTriedStk = true;
        return { getResponseCode: () => 404, getContentText: () => "" };
      }
      return {
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({
            chart: {
              data: [
                {
                  _ItemName: ["日期", "開", "高", "低", "收", "成交量(股)"],
                  DataPrice: rawBars130,
                },
              ],
            },
          }),
      };
    },
  });

  // 2-1：只讀啟用 = Y 的觀察清單
  const wl = ctx.readWatchlist_(null, true);
  assert.equal(wl.length, 1);
  assert.equal(wl[0].code, "2330");
  assert.equal(wl[0].entryPrice, 1020);
  assert.equal(wl[0].theme, "AI晶片");

  // 2-2：fetchOhlcvFor_ 抓取與股轉張、ETF 互換、快取命中
  const res1 = ctx.fetchOhlcvFor_(["2330", "0050"]);
  assert.ok(etfTriedStk, "0050 應觸發互換網址重試");
  assert.equal(res1.failed.length, 0);
  assert.equal(res1.ohlcv["2330"].length, 130);
  assert.equal(res1.ohlcv["2330"][0][5], 2000); // 2,000,000 股已轉為 2,000 張
  const callsAfterFirst = getFetchCalls();

  // 第二次呼叫應完全命中 CacheService，不再發送外部請求
  const res2 = ctx.fetchOhlcvFor_(["2330", "0050"]);
  assert.equal(res2.ohlcv["2330"].length, 130);
  assert.equal(getFetchCalls(), callsAfterFirst);

  // 測試 CacheService 超過 80KB 自動分片與還原
  const mockCache = ctx.CacheService.getScriptCache();
  const hugeStr = JSON.stringify(genBars(2500, 100, 0.1, 12345));
  assert.ok(Buffer.byteLength(hugeStr, "utf8") > 90000);
  const okPut = ctx.cachePutChunked_(mockCache, "TEST_HUGE", hugeStr, 3600, 40000);
  assert.equal(okPut, true);
  assert.ok(cacheStore["TEST_HUGE"].includes('"__chunked":true'));
  const restored = ctx.cacheGetChunked_(mockCache, "TEST_HUGE");
  assert.equal(restored, hugeStr);

  // M2：驗證先以 180 根寫入快取，再以 360 根讀取，必須拿到 360 根（mock 回應提供 360 根）
  const rawBars360 = genBars(360, 50, 0.2, 2000).map((b, idx) => [
    `2024${String(Math.floor(idx / 28) + 1).padStart(2, "0")}${String((idx % 28) + 1).padStart(2, "0")}`,
    b[1],
    b[2],
    b[3],
    b[4],
    b[5],
  ]);
  rawBars360[rawBars360.length - 1][0] = todayYmd;
  const { ctx: ctxM2 } = loadBackend({
    fetch: () => ({
      getResponseCode: () => 200,
      getContentText: () =>
        JSON.stringify({
          chart: {
            data: [
              {
                _ItemName: ["日期", "開", "高", "低", "收", "量"],
                DataPrice: rawBars360,
              },
            ],
          },
        }),
    }),
  });
  const res180 = ctxM2.fetchOhlcvFor_(["2330"], { maxBars: 180 });
  assert.equal(res180.ohlcv["2330"].length, 180);
  const res360 = ctxM2.fetchOhlcvFor_(["2330"], { maxBars: 360 });
  assert.equal(res360.ohlcv["2330"].length, 360);
});

test("2-3 指標手算對照：KD(9,3,3)、MACD(12,26,9)、ATR(14) Wilder 平滑與除權息跳空", () => {
  const { ctx } = loadBackend();

  // 1. KD(9,3,3) 手算對照：
  // 第 1 日：H=110, L=90, C=100 => H9=110, L9=90, RSV = (100-90)/(110-90)*100 = 50 => K=50, D=50
  // 第 2 日：H=110, L=90, C=110 => H9=110, L9=90, RSV = 100 => K = 50*(2/3) + 100*(1/3) = 66.6667, D = 50*(2/3) + 66.6667*(1/3) = 55.5556
  // 接著連續 3 日收在最高 (RSV=100)，K 將超過 80 並觸發「KD 高檔鈍化」(K > 80 連 >= 3 日)
  const kdBars = [
    ["2026/11/02", 95, 110, 90, 100, 1000],
    ["2026/11/03", 100, 110, 90, 110, 1200],
    ["2026/11/04", 108, 110, 90, 110, 1300],
    ["2026/11/05", 109, 110, 90, 110, 1400],
    ["2026/11/06", 109, 110, 90, 110, 1500],
    ["2026/11/09", 109, 110, 90, 110, 1500],
  ];
  const kd = ctx.computeKD_(kdBars, 9);
  assert.equal(kd.rsvSeries[0], 50);
  assert.equal(kd.kSeries[0], 50);
  assert.equal(kd.dSeries[0], 50);
  assert.ok(Math.abs(kd.kSeries[1] - 200 / 3) < 1e-6);
  assert.ok(Math.abs(kd.dSeries[1] - 500 / 9) < 1e-6);
  // K[2] = (2/3)*(66.6667) + 33.3333 = 77.7778; K[3] = 85.185 (>80); K[4] = 90.123 (>80); K[5] = 93.415 (>80) => 連 3 日 K > 80
  assert.equal(kd.highPassivation, true);
  assert.equal(kd.passivationDays, 3);

  // H9 = L9 (一字線無波動) 時 RSV 應取 50
  const flatKd = ctx.computeKD_([["2026/11/02", 100, 100, 100, 100, 0]], 9);
  assert.equal(flatKd.rsv, 50);
  assert.equal(flatKd.k, 50);
  assert.equal(flatKd.d, 50);

  // 2. MACD(12,26,9) 手算對照：
  // Day 0: C = 100 => EMA12 = 100, EMA26 = 100, DIF = 0, MACD = 0, OSC = 0
  // Day 1: C = 113 => EMA12 = 100*(11/13) + 113*(2/13) = 102; EMA26 = 100*(25/27) + 113*(2/27) = 100 + 26/27 = 100.962963
  //        DIF = 102 - 100.962963 = 1.037037; MACD = 0*0.8 + DIF*0.2 = 0.207407; OSC = DIF * 0.8 = 0.829630
  const macdBars = [
    ["2026/11/02", 100, 101, 99, 100, 1000],
    ["2026/11/03", 102, 114, 101, 113, 2000],
  ];
  const macd = ctx.computeMACD_(macdBars, 12, 26, 9);
  const expectedDif1 = 102 - (100 + 26 / 27);
  const expectedMacd1 = expectedDif1 * 0.2;
  const expectedOsc1 = expectedDif1 - expectedMacd1;
  assert.ok(Math.abs(macd.dif - expectedDif1) < 1e-6);
  assert.ok(Math.abs(macd.macd - expectedMacd1) < 1e-6);
  assert.ok(Math.abs(macd.osc - expectedOsc1) < 1e-6);

  // 3. ATR(14) Wilder 平滑手算對照 + 除權息跳空缺口：
  // 前 14 日每根 H-L = 2 (且無跳空) => TR = 2 => Day 13 (第 14 根) ATR14 = 2.0
  // Day 14 (第 15 根)：模擬除權息或跳空，前收 100，今日開 90、高 92、低 86、收 88 => TR = max(6, |92-100|, |86-100|) = 14
  // Wilder ATR = (2.0 * 13 + 14) / 14 = 40 / 14 = 2.857142857
  const atrBars = [];
  for (let i = 0; i < 14; i++) {
    atrBars.push([`2026/10/${String(i + 1).padStart(2, "0")}`, 100, 101, 99, 100, 1000]);
  }
  atrBars.push(["2026/10/20", 90, 92, 86, 88, 3000]);
  const atr = ctx.computeATR_(atrBars, 14);
  assert.ok(Math.abs(atr.atrSeries[13] - 2.0) < 1e-6);
  assert.equal(atr.trSeries[14], 14);
  assert.ok(Math.abs(atr.atr - 40 / 14) < 1e-6);
});

test("2-3 & 2-4 均線扣抵、價量型態、Pivot 背離、三立三破與五大邊界案例", () => {
  const { ctx } = loadBackend();

  // 構造一組 30 日 K 線，測試波段高低點 (左右各 3 根)、頂背離與三立三破
  // 讓 index 5 為第一波段高點 (H=120)、index 10 為第一波段低點 (L=95)、
  // index 15 為第二波段高點 (H=125 > 120，但壓低漲速使 OSC/K 較低形成頂背離)、
  // index 20 為第二波段低點 (L=100 > 95 底底高)
  const bars = genBars(28, 100, 0.2, 1000);
  // 設定兩個波段低點為底底高：idx 8 (L=90), idx 18 (L=96)
  bars[8] = [bars[8][0], 92, 94, 90, 92, 800];
  bars[18] = [bars[18][0], 98, 100, 96, 98, 900];
  // 設定兩個波段高點：idx 13 (H=118), idx 22 (H=122)
  bars[13] = [bars[13][0], 115, 118, 112, 116, 2500]; // 近 20 日內最大量 K 棒 (2500 張，高 118、低 112)
  bars[22] = [bars[22][0], 118, 122, 115, 117, 1100];
  // 最新一日 (idx 27)：帶量突破波段高點 122 與最大量高點 118 (C=125, 量=2000 >= 1.3 * MAV5)
  bars[27] = [bars[27][0], 120, 126, 119, 125, 2000];

  const pivots = ctx.findPivots_(bars, 3, 3);
  assert.ok(pivots.lastLow, "應找到已確認波段低點");
  assert.ok(pivots.lastHigh, "應找到已確認波段高點");
  // 最新 3 根 (idx 25, 26, 27) 內絕不判定為 pivot
  assert.ok(pivots.highs.every((p) => p.idx <= bars.length - 4));
  assert.ok(pivots.lows.every((p) => p.idx <= bars.length - 4));

  // 檢查三立確認 (立底 + 立線 + 立勢 = 立 3 確認)
  const sigStand = ctx.computeThreeBreakStand_(bars, ctx.CONFIG.SIGNAL);
  assert.equal(sigStand.standCount, 3);
  assert.equal(sigStand.standLevel, "立 3（確認）");
  assert.equal(sigStand.breakCount, 0);
  assert.ok(sigStand.defensePrice !== null && sigStand.defensePrice < 125);
  assert.ok(sigStand.defenseDistPct > 0);
  assert.ok(sigStand.defenseAtrMult > 0);

  // 構造「三破」情境：最後 3 日連續收在 MA20 之下，且今日跌破最大量低點 (112) 與波段低點 (96) => 破 3（出場）
  const breakBars = bars.map((b) => b.slice());
  breakBars[25] = [breakBars[25][0], 100, 101, 97, 98, 1200];
  breakBars[26] = [breakBars[26][0], 98, 99, 95, 96, 1300];
  breakBars[27] = [breakBars[27][0], 95, 96, 88, 89, 1800];
  const sigBreak = ctx.computeThreeBreakStand_(breakBars, ctx.CONFIG.SIGNAL);
  assert.equal(sigBreak.breakCount, 3);
  assert.equal(sigBreak.breakLevel, "破 3（出場）");
  assert.ok(sigBreak.reasonText.includes("破線"));
  assert.ok(sigBreak.reasonText.includes("破量低"));
  assert.ok(sigBreak.reasonText.includes("破前低"));

  // 邊界案例：
  // (1) 資料不足 (僅 3 日)：不拋錯，MA20/MA60 為 null
  const shortBars = genBars(3, 50, 1, 500);
  const diagShort = ctx.computeStockDiagnosis_("9999", { name: "新股" }, shortBars, shortBars);
  assert.ok(diagShort);
  assert.equal(diagShort.ma.ma20, null);
  assert.equal(diagShort.ma.ma60, null);

  // (2) 停牌 / 無量 (今日量 = 0)
  const haltedBars = genBars(25, 60, 0.1, 800);
  haltedBars[24][5] = 0;
  const volHalted = ctx.computeVolumeIndicators_(haltedBars);
  assert.ok(volHalted.patterns.includes("停牌/無量"));

  // (3) 新上市不足 60 日 (35 日)：MA20 正常計算、MA60 為 null、MA20 扣抵正常
  const ipoBars = genBars(35, 80, 0.5, 1000);
  const maIpo = ctx.computeMAIndicators_(ipoBars);
  assert.ok(maIpo.ma20 !== null);
  assert.equal(maIpo.ma60, null);
  assert.equal(maIpo.ma20Deduct.slope, "上揚");
  assert.equal(maIpo.ma60Deduct.today, null);

  // (4) 五大價量型態完整驗證：攻擊量、量縮回檔、凹洞量、高檔爆量長黑、量價背離
  // a. 攻擊量：漲 > 1.5% 且量 > 1.3 * MAV5
  const atkBars = genBars(22, 100, 0.2, 1000);
  atkBars[21] = [atkBars[21][0], 104, 108, 103.5, 107.5, 2000]; // 漲 > 3%, 量 2000 > 1.3 * 1200
  assert.ok(ctx.computeVolumeIndicators_(atkBars).patterns.includes("攻擊量"));

  // b. 量縮回檔 + 凹洞量：跌、收 >= MA20、量 < 0.7 * MAV5 且為近 10 日最低量
  const pullBars = genBars(22, 100, 0.5, 1000);
  pullBars[21] = [pullBars[21][0], 110, 110.2, 109.2, 109.5, 400]; // 小跌但收 > MA20(~105), 量 400 為近 10 日最低且 < 0.7*MAV5
  const pullVol = ctx.computeVolumeIndicators_(pullBars);
  assert.ok(pullVol.patterns.includes("量縮回檔"));
  assert.ok(pullVol.patterns.includes("凹洞量"));

  // c. 高檔爆量長黑：距 20 日高點 < 5%、量 > 2 * MAV20、收 < 開
  const climaxBars = genBars(22, 100, 0.5, 1000);
  climaxBars[21] = [climaxBars[21][0], 112, 113, 107, 107.5, 3500];
  assert.ok(ctx.computeVolumeIndicators_(climaxBars).patterns.includes("高檔爆量長黑"));

  // d. 量價背離：收創 20 日新高但量 < MAV5
  const pvDivBars = genBars(22, 100, 0.5, 1000);
  pvDivBars[21] = [pvDivBars[21][0], 110.5, 112, 110, 111.5, 600];
  assert.ok(ctx.computeVolumeIndicators_(pvDivBars).patterns.includes("量價背離"));

  // (5) 頂背離與底背離驗證
  // 頂背離：兩次确认波段高點 p1 (H=120, K=85, OSC=2.5) -> p2 (H=125 創高, 但 K=72 < 85, OSC=1.2 < 2.5)
  const divResTop = ctx.computeDivergence_(
    bars,
    {
      prevHigh: { idx: 10, date: "2026/10/15", high: 120, low: 115, close: 118 },
      lastHigh: { idx: 20, date: "2026/10/29", high: 125, low: 119, close: 123 },
      prevLow: null,
      lastLow: null,
    },
    { kSeries: Array.from({ length: 28 }, (_, i) => (i === 10 ? 85 : i === 20 ? 72 : 50)), highPassivation: false, passivationDays: 0 },
    { oscSeries: Array.from({ length: 28 }, (_, i) => (i === 10 ? 2.5 : i === 20 ? 1.2 : 0)) }
  );
  assert.equal(divResTop.topDivergence, true);
  assert.ok(divResTop.text.includes("頂背離"));

  // 底背離：兩次確認波段低點 l1 (L=95, K=18, OSC=-2.0) -> l2 (L=90 創低, 但 K=28 > 18, OSC=-0.8 > -2.0)
  const divResBot = ctx.computeDivergence_(
    bars,
    {
      prevHigh: null,
      lastHigh: null,
      prevLow: { idx: 8, date: "2026/10/12", high: 98, low: 95, close: 96 },
      lastLow: { idx: 18, date: "2026/10/26", high: 93, low: 90, close: 91 },
    },
    { kSeries: Array.from({ length: 28 }, (_, i) => (i === 8 ? 18 : i === 18 ? 28 : 50)), highPassivation: false, passivationDays: 0 },
    { oscSeries: Array.from({ length: 28 }, (_, i) => (i === 8 ? -2.0 : i === 18 ? -0.8 : 0)) }
  );
  assert.equal(divResBot.bottomDivergence, true);
  assert.ok(divResBot.text.includes("底背離"));

  // (6) 相對強弱 RS 手算對照：個股 5 日 +10%、20 日 +25%；大盤 5 日 +2%、20 日 +5% => RS5 = +8.0, RS20 = +20.0, ★ 強於大盤
  const sBarsRs = genBars(22, 100, 0, 1000);
  const bBarsRs = genBars(22, 20000, 0, 100000);
  sBarsRs[1] = [sBarsRs[1][0], 100, 100, 100, 100, 1000];
  sBarsRs[16] = [sBarsRs[16][0], 113.6, 113.6, 113.6, 113.636364, 1000];
  sBarsRs[20] = [sBarsRs[20][0], 124, 124, 124, 124, 1000];
  sBarsRs[21] = [sBarsRs[21][0], 124, 126, 124, 125, 1000]; // 20日 +25%, 5日 +10%, 當日收紅
  bBarsRs[1] = [bBarsRs[1][0], 20000, 20000, 20000, 20000, 100000];
  bBarsRs[16] = [bBarsRs[16][0], 20588, 20588, 20588, 20588.2353, 100000];
  bBarsRs[20] = [bBarsRs[20][0], 21100, 21100, 21100, 21100, 100000];
  bBarsRs[21] = [bBarsRs[21][0], 21050, 21050, 20950, 21000, 100000]; // 20日 +5%, 5日 +2%, 當日下跌
  const rs = ctx.computeRS_(sBarsRs, bBarsRs);
  assert.ok(Math.abs(rs.rs5d - 8.0) < 1e-2);
  assert.ok(Math.abs(rs.rs20d - 20.0) < 1e-2);
  assert.equal(rs.strongerThanMarket, true);
  assert.ok(rs.label.includes("★ 強於大盤"));

  // (7) 立、破同時部分成立：例如波段底底高且未破低 (立 1 觀察)，但收盤 < 最大量 K 低點 (破 1 警戒)，兩者皆顯示
  const mixedBars = bars.map((b) => b.slice());
  mixedBars[27] = [mixedBars[27][0], 110, 111, 108, 110, 1000]; // 110 > 波段低 96 (底底高成立)，但 110 < 最大量低 112 (破量低成立)
  const sigMixed = ctx.computeThreeBreakStand_(mixedBars, ctx.CONFIG.SIGNAL);
  assert.ok(sigMixed.standCount >= 1);
  assert.ok(sigMixed.breakCount >= 1);
  assert.notEqual(sigMixed.standLevel, "無");
  assert.notEqual(sigMixed.breakLevel, "無");
});

test("2-5 & 2-6 技術體檢表寫入讀取、回測 (MA10 vs MA20、定義 A vs B、排除條件) 與每日檢視通知", () => {
  const { ctx } = loadBackend();

  // 構造 100 日先漲後跌再反彈的 K 線供回測與每日檢視（確保正常交易買日之前 >= 60 根 K 棒）
  const bars = genBars(100, 100, 1.0, 1000);
  // 在第 72~75 日製造一波急跌跌破 MA20 與大量低點 (觸發破 2 / 破 3)，隨後在第 76~95 日強彈收復 (構成破 2 後 10 日內收復)
  bars[65][5] = 5000; // 大量 K 棒
  for (let i = 72; i <= 75; i++) {
    bars[i] = [bars[i][0], 152, 153, 140, 142, 1500];
  }
  for (let i = 76; i < 100; i++) {
    bars[i] = [bars[i][0], 175, 182, 174, 180, 1800];
  }

  // M3：測試 3 種應排除交易 (當沖 / 買日前 < 60 根資料不足 / 持有區間無 K 棒資料) 各 1 筆 + 1 筆正常交易 => evaluated = 1
  const sampleLots = [
    {
      // 1. 當沖 (買日 = 賣日) -> 排除 (dayTrade)
      code: "2330",
      buy: bars[70][0],
      sell: bars[70][0],
      shares: 1000,
      cost: 170000,
      settleCost: 170000,
      proceeds: 171000,
      pnl: 1000,
    },
    {
      // 2. 買日之前少於 60 根 K 棒 (bars[10] 前僅 10 根) -> 排除 (insufficientData)
      code: "2330",
      buy: bars[10][0],
      sell: bars[20][0],
      shares: 1000,
      cost: 110000,
      settleCost: 110000,
      proceeds: 120000,
      pnl: 10000,
    },
    {
      // 3. 買賣日完全早於 K 線資料範圍 (持有區間無任何 K 棒) -> 排除 (noData)
      code: "2330",
      buy: "2024/01/02",
      sell: "2024/01/15",
      shares: 1000,
      cost: 90000,
      settleCost: 90000,
      proceeds: 95000,
      pnl: 5000,
    },
    {
      // 4. 正常交易 (買日 bars[65] 前有 65 根 >= 60 根，持有至 bars[75]) -> 納入評估
      code: "2330",
      buy: bars[65][0],
      sell: bars[75][0],
      shares: 1000,
      cost: 165000,
      settleCost: 165000,
      proceeds: 142000,
      pnl: -23000,
    },
  ];
  const bt = ctx.backtestTradeLots_(sampleLots, { "2330": bars }, ctx.CONFIG.SIGNAL);
  assert.ok(bt.variants.A_MA20);
  assert.ok(bt.variants.A_MA10);
  assert.ok(bt.variants.B_MA20);
  assert.ok(bt.variants.B_MA10);
  assert.equal(bt.totalClosedLots, 4);
  assert.equal(bt.evaluatedTrades, 1);
  assert.equal(bt.variants.A_MA20.evaluatedTrades, 1);
  assert.equal(bt.variants.A_MA20.totalActualPnl, -23000);
  assert.equal(bt.excluded.total, 3);
  assert.equal(bt.excluded.dayTrade, 1);
  assert.equal(bt.excluded.insufficientData, 1);
  assert.equal(bt.excluded.noData, 1);
  assert.equal(bt.dataDateRange.start, bars[0][0]);
  assert.equal(bt.dataDateRange.end, bars[99][0]);

  // R2 (清單 15)：若所有訊號都集中在同一天（僅單一 5 交易日視窗有訊號），不得誤判為連續兩週偏離
  const followSingleDay = ctx.evaluateSignalFollowup_({
    "2330": bars,
    "2317": bars,
    "2454": bars,
    "3037": bars,
  });
  assert.ok(followSingleDay.totalSignals >= 4);
  assert.equal(followSingleDay.persistentBias, false, "集中在同一天的訊號不得誤判為連續兩週偏離");

  // 構造前一週（第 6~10 個已到期交易日視窗，i=66..69 急跌後收復）的 K 棒，使連續兩個 5 交易日視窗皆有 >50% 破 2 後 10 日內收復
  const barsPrevWeek = genBars(100, 100, 1.0, 1000);
  barsPrevWeek[60][5] = 5000;
  for (let i = 66; i <= 69; i++) {
    barsPrevWeek[i] = [barsPrevWeek[i][0], 148, 149, 136, 138, 1500];
  }
  for (let i = 70; i < 100; i++) {
    barsPrevWeek[i] = [barsPrevWeek[i][0], 172, 180, 170, 178, 1800];
  }

  const follow = ctx.evaluateSignalFollowup_({
    "2330": barsPrevWeek,
    "2317": barsPrevWeek,
    "2454": bars,
    "3037": bars,
  });
  assert.ok(follow.totalSignals >= 4);
  assert.equal(follow.persistentBias, true);
  assert.ok(follow.notificationItem);
  assert.equal(follow.notificationItem.cat, "待查證");
  assert.ok(follow.notificationItem.title.startsWith("【通知】"));
  assert.equal(ctx.CONFIG.SIGNAL.KEY_MA, 20); // 確認未自動改動 CONFIG.SIGNAL

  // 驗證 realstock.html 包含觀察清單頁籤與 renderWatchlist
  const html = fs.readFileSync(path.resolve(__dirname, "..", "..", "realstock.html"), "utf8");
  assert.ok(html.includes('id="tab-watch"'));
  assert.ok(html.includes("function renderWatchlist"));

  // 測試 runDailyTechnicalDiagnosis 寫入「技術體檢」工作表、M1 排程事件物件休市日跳過、以及 S1/S2 訊號回測工作表完整輸出
  const klineBars = bars.map((b) => [b[0].replace(/\//g, ""), b[1], b[2], b[3], b[4], b[5]]);
  const { ctx: ctxDiag, sheetMap } = loadBackend({
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
      ],
      入出清單: [
        ["股號", "股名", "買日", "持股數", "E", "F", "G", "成本", "I", "J", "K", "賣日", "結算成本", "N", "O", "P", "Q", "應收付", "損益"],
        ["2330", "台積電", bars[70][0], 1000, "", "", "", 170000, "", "", "", bars[70][0], 170000, "", "", "", "", 171000, 1000],
        ["2330", "台積電", bars[10][0], 1000, "", "", "", 110000, "", "", "", bars[20][0], 110000, "", "", "", "", 120000, 10000],
        ["2330", "台積電", "2024/01/02", 1000, "", "", "", 90000, "", "", "", "2024/01/15", 90000, "", "", "", "", 95000, 5000],
        ["2330", "台積電", bars[65][0], 1000, "", "", "", 165000, "", "", "", bars[75][0], 165000, "", "", "", "", 142000, -23000],
      ],
      觀察清單: [
        ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
        ["2382", "廣達", "2026/11/10", "GB200出貨", "AI伺服器", 300, "守月線", "Y"],
      ],
    },
    fetch: () => ({
      getResponseCode: () => 200,
      getContentText: () =>
        JSON.stringify({
          chart: {
            data: [
              {
                _ItemName: ["日期", "開", "高", "低", "收", "量"],
                DataPrice: klineBars,
              },
            ],
          },
        }),
    }),
  });

  // M1：時間觸發器傳入事件物件 { triggerUid: "x" } 時，在休市日必須回傳 skipped: true
  const todayHolidayKey = ctxDiag.Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/M/d");
  ctxDiag.CONFIG.HOLIDAYS.push(todayHolidayKey);
  const skippedRes = ctxDiag.runDailyTechnicalDiagnosis({ triggerUid: "x" });
  assert.equal(skippedRes.ok, true);
  assert.equal(skippedRes.skipped, true);
  ctxDiag.CONFIG.HOLIDAYS.pop();

  const fixtureNow = new Date(bars[99][0].replace(/\//g, "-") + "T15:00:00+08:00");
  const diagRun = ctxDiag.runDailyTechnicalDiagnosis(true, fixtureNow);
  assert.equal(diagRun.ok, true);
  assert.equal(diagRun.count, 2); // 2330 (持股) + 2382 (觀察)
  const apiData = ctxDiag.getMobileWatchlistData(true, "", "1");
  assert.ok(apiData.diagnosis);
  assert.ok(apiData.diagnosis.holdings["2330"], "holdings diagnosis 應含 2330");
  assert.ok(apiData.diagnosis.watchlist["2382"], "watchlist diagnosis 應含 2382");
  assert.equal(apiData.diagnosis.holdings["2382"], undefined);
  assert.equal(apiData.diagnosis.watchlist["2330"], undefined);

  // S1 & S2：驗證 runSignalBacktestToSheet 寫入「訊號回測」包含四組摘要、實際涵蓋日期區間、排除原因分類、以及定義 A / MA20 逐筆明細
  const btSheetRes = ctxDiag.runSignalBacktestToSheet();
  assert.equal(btSheetRes.evaluatedTrades, 1);
  const btRows = sheetMap["訊號回測"]._data;
  const flatText = JSON.stringify(btRows);
  assert.ok(flatText.includes("資料涵蓋日期區間"));
  assert.ok(flatText.includes(bars[0][0] + " ~ " + bars[99][0]));
  assert.ok(flatText.includes("當沖:1"));
  assert.ok(flatText.includes("資料不足:1"));
  assert.ok(flatText.includes("無資料:1"));
  assert.ok(flatText.includes("破2出場日"));
  assert.ok(flatText.includes(bars[65][0]));

  // R1-7 (s4 #4)：驗證大盤指數缺失時 RS 標記為「不可用」（不以另一市場指數替代）、部分個股失敗保留舊列並標「資料過期」、全失敗回傳 ok:false
  let fail2382 = true;
  let failOtc = true;
  let failAll = false;
  const { ctx: ctxPart, sheetMap: smPart } = loadBackend({
    sheets: {
      list: [
        ["更新時間", "股號", "", "", "", "", "", "", "", "", "股號", "股號", "", "", "", "", "", "市場"],
        ["", "", "", "", "", "", "", "", "", "", "2330", "2330", "", "", "", "", "", "上市"],
        ["", "", "", "", "", "", "", "", "", "", "3167", "3167", "", "", "", "", "", "上櫃"],
      ],
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
        ["3167", "大量", 200000, 1000, 200, 210, 10000, 0.05],
      ],
      觀察清單: [
        ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
        ["2382", "廣達", "2026/11/10", "GB200出貨", "AI伺服器", 300, "守月線", "Y"],
      ],
      技術體檢: [
        ctxDiag.DIAGNOSIS_HEADERS,
        ["'2382", "廣達", "觀察", "上市", "2026/12/01", 310, "+1.00%", 5000, 305, 300, 295, 280, "多頭排列", "-", "-", "1.20%", "+5.08%", 4500, 4000, "1.1x / 1.2x", "-", "-", "K70 / D65", "-", 5.2, "-", "-", "-", "5日 +1.2 / 20日 +3.4", "立2(試單)", "無", "立線", "295.00 (MA20)", "4.8%", "2026/12/01 14:45:00"],
      ],
    },
    fetch: (url) => {
      if (failAll) return { getResponseCode: () => 500, getContentText: () => "" };
      if (url.includes("OTC000") && failOtc) return { getResponseCode: () => 500, getContentText: () => "" };
      if (url.includes("2382") && fail2382) return { getResponseCode: () => 500, getContentText: () => "" };
      return {
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({
            chart: {
              data: [{ _ItemName: ["日期", "開", "高", "低", "收", "量"], DataPrice: klineBars }],
            },
          }),
      };
    },
  });

  const partRun = ctxPart.runDailyTechnicalDiagnosis(true, fixtureNow);
  assert.equal(partRun.ok, true);
  assert.equal(partRun.count, 2); // 2330, 3167 成功
  assert.deepEqual(Array.from(partRun.stalePreservedCodes), ["2382"]);
  const partApi = ctxPart.getMobileWatchlistData(true, "", "1");
  assert.equal(partApi.diagnosis.holdings["3167"].rsText, "不可用", "OTC000 缺失時上櫃股票 RS 必須標記為不可用，不得拿 TSE000 頂替");
  assert.ok(partApi.diagnosis.watchlist["2382"], "抓取失敗之 2382 必須保留舊列");
  assert.ok(partApi.diagnosis.watchlist["2382"].updatedAt.includes("資料過期（原資料日 2026/12/01）"));

  // 全目標失敗時回傳 ok: false 且保留既有工作表資料不清空
  failAll = true;
  ctxPart.CacheService.getScriptCache().removeAll(["OHLCV_2330_" + ctxPart.Utilities.formatDate(fixtureNow, "Asia/Taipei", "yyyyMMdd") + "_pre", "OHLCV_2330_" + ctxPart.Utilities.formatDate(fixtureNow, "Asia/Taipei", "yyyyMMdd") + "_post"]);
  const allFailRes = ctxPart.fetchOhlcvFor_(["2330", "3167", "2382"], { forceRefresh: true, now: fixtureNow });
  assert.equal(allFailRes.failed.length, 3);
  const { ctx: ctxAllFail, sheetMap: smAllFail } = loadBackend({
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
      ],
      技術體檢: smPart["技術體檢"]._data,
    },
    fetch: () => ({ getResponseCode: () => 500, getContentText: () => "" }),
  });
  const totalFailRun = ctxAllFail.runDailyTechnicalDiagnosis(true, fixtureNow);
  assert.equal(totalFailRun.ok, false);
  assert.equal(totalFailRun.error, "all_targets_failed");
  assert.ok(smAllFail["技術體檢"]._data.length >= 2, "全失敗時不得清空原技術體檢工作表");

  // C8：computeStockDiagnosis_ 回傳 null 或拋出例外時，視為該檔失敗：保留舊列並標示「資料過期」，其他股票照常處理，且先準備好全部資料才清除並寫入
  const origCompute = ctxPart.computeStockDiagnosis_;
  let diagFinishedCount = 0;
  let countAtClearTime = -1;
  const origClear = smPart["技術體檢"].clearContent;
  const origGetRange = smPart["技術體檢"].getRange.bind(smPart["技術體檢"]);
  smPart["技術體檢"].getRange = function (...args) {
    const rg = origGetRange(...args);
    if (typeof args[0] === "number" && typeof rg.clearContent === "function") {
      const origRgClear = rg.clearContent.bind(rg);
      rg.clearContent = function () {
        countAtClearTime = diagFinishedCount;
        return origRgClear();
      };
    }
    return rg;
  };
  ctxPart.computeStockDiagnosis_ = function (code, meta, bars, bench, cfg) {
    diagFinishedCount++;
    if (code === "3167") return null; // 模擬回傳 null
    if (code === "2382") throw new Error("模擬單檔指標計算例外"); // 模擬拋出例外
    return origCompute(code, meta, bars, bench, cfg);
  };
  // 讓 2330, 3167, 2382 都能抓到 bars，以測試 computeStockDiagnosis_ 回傳 null 或拋出例外時的保留邏輯
  failAll = false;
  fail2382 = false;
  ctxPart.CacheService.getScriptCache().removeAll([
    "OHLCV_2330_" + ctxPart.Utilities.formatDate(fixtureNow, "Asia/Taipei", "yyyyMMdd") + "_pre",
    "OHLCV_3167_" + ctxPart.Utilities.formatDate(fixtureNow, "Asia/Taipei", "yyyyMMdd") + "_pre",
    "OHLCV_2382_" + ctxPart.Utilities.formatDate(fixtureNow, "Asia/Taipei", "yyyyMMdd") + "_pre",
  ]);
  const c8Run = ctxPart.runDailyTechnicalDiagnosis(true, fixtureNow);
  assert.equal(c8Run.ok, true, "C8：單檔 null 或例外時，其他正常股票應照常完成");
  assert.equal(c8Run.count, 1, "C8：僅 2330 計算成功");
  assert.deepEqual(Array.from(c8Run.stalePreservedCodes).sort(), ["2382", "3167"], "C8：回傳 null 與拋出例外的標的皆應保留舊列");
  assert.equal(countAtClearTime, 4, "C8：必須先把全部 3 檔個股與大盤 TSE000 資料計算準備完成後，才執行 clearContent");
  const c8Api = ctxPart.getMobileWatchlistData(true, "", "1");
  assert.ok(c8Api.diagnosis.holdings["3167"].updatedAt.includes("資料過期"), "C8：回傳 null 的 3167 舊列應標示資料過期");
  assert.ok(c8Api.diagnosis.watchlist["2382"].updatedAt.includes("資料過期"), "C8：拋出例外的 2382 舊列應標示資料過期");
});

test("F-DIAG (1~7)：盤中報價補今日 K 棒、快取防護、手動強制刷新、觀察股重試上限與觸發器自刪、大盤 RS 與階段 T 守門", () => {
  const { ctx: ctxPure, menus } = loadBackend();

  // 1. 驗證選單包含「建立每分鐘報價觸發器」 -> setupMinuteUpdateTrigger
  ctxPure.onOpen();
  const allMenuItems = [];
  menus.forEach((m) => {
    m._items.forEach((it) => allMenuItems.push(it));
    m._subMenus.forEach((sub) => sub._items.forEach((it) => allMenuItems.push(it)));
  });
  assert.ok(
    allMenuItems.some((it) => it.label.includes("建立每分鐘報價觸發器") && it.fnName === "setupMinuteUpdateTrigger"),
    "選單應包含「建立每分鐘報價觸發器」並綁定 setupMinuteUpdateTrigger"
  );

  // 2. 驗證 synthesizeTodayBar_ 每一種邊界條件
  // 2026/12/02 (週三) 為交易日，前一交易日為 2026/12/01 (週二)
  const todayKey = "2026/12/02";
  const prevBars = [
    ["2026/11/30", 98, 101, 97, 100, 1200],
    ["2026/12/01", 100, 103, 99, 102, 1500],
  ];
  const validQuote = {
    updateTime: "2026/12/02 13:35:00",
    dataTime: "12/02 13:35",
    open: 103,
    high: 106,
    low: 102,
    close: 105,
    volume: 2345.6,
  };

  // (a) 正常補值：符合所有條件
  const synOk = ctxPure.synthesizeTodayBar_(prevBars, validQuote, todayKey);
  assert.equal(synOk.synthesized, true);
  assert.equal(synOk.hasTodayBar, true);
  assert.equal(synOk.barSource, "盤中報價補值");
  assert.equal(synOk.bars.length, 3);
  assert.deepEqual(Array.from(synOk.bars[2]), ["2026/12/02", 103, 106, 102, 105, 2346]);

  // (b) 旺得富已更新今日 K 棒：一律以旺得富為準，不覆蓋
  const barsAlreadyToday = prevBars.concat([["2026/12/02", 102.5, 107, 101.5, 106.5, 3000]]);
  const synAlready = ctxPure.synthesizeTodayBar_(barsAlreadyToday, validQuote, todayKey);
  assert.equal(synAlready.synthesized, false);
  assert.equal(synAlready.hasTodayBar, true);
  assert.equal(synAlready.barSource, "旺得富日K");
  assert.equal(synAlready.bars[2][4], 106.5, "應保留旺得富收盤價 106.5");

  // (c) 資料時間是昨天 ("12/01 13:35") 或無日期 ("13:35")：不補
  const synYesterday = ctxPure.synthesizeTodayBar_(prevBars, { ...validQuote, dataTime: "12/01 13:35" }, todayKey);
  assert.equal(synYesterday.synthesized, false);
  assert.equal(synYesterday.hasTodayBar, false);
  assert.equal(synYesterday.reason, "data_time_not_today");

  const synNoDate = ctxPure.synthesizeTodayBar_(prevBars, { ...validQuote, dataTime: "13:35" }, todayKey);
  assert.equal(synNoDate.synthesized, false);
  assert.equal(synNoDate.reason, "data_time_not_today");

  // (d) 資料時間是今天但早於 13:30 ("12/02 13:29")：不補
  const synEarly = ctxPure.synthesizeTodayBar_(prevBars, { ...validQuote, dataTime: "12/02 13:29" }, todayKey);
  assert.equal(synEarly.synthesized, false);
  assert.equal(synEarly.hasTodayBar, false);
  assert.equal(synEarly.reason, "data_time_before_1330");

  // (e) 開高低收 <= 0：不補
  for (const badField of [{ open: 0 }, { high: -1 }, { low: 0 }, { close: 0 }]) {
    const synZero = ctxPure.synthesizeTodayBar_(prevBars, { ...validQuote, ...badField }, todayKey);
    assert.equal(synZero.synthesized, false);
    assert.equal(synZero.reason, "ohlc_non_positive");
  }

  // (f) 開高低收不符合「最低 <= 開、收 <= 最高」：不補
  // low > open
  assert.equal(
    ctxPure.synthesizeTodayBar_(prevBars, { ...validQuote, open: 101, low: 102, high: 106, close: 105 }, todayKey).reason,
    "ohlc_out_of_range"
  );
  // low > close
  assert.equal(
    ctxPure.synthesizeTodayBar_(prevBars, { ...validQuote, open: 103, low: 104, high: 106, close: 103.5 }, todayKey).reason,
    "ohlc_out_of_range"
  );
  // open > high
  assert.equal(
    ctxPure.synthesizeTodayBar_(prevBars, { ...validQuote, open: 107, low: 102, high: 106, close: 105 }, todayKey).reason,
    "ohlc_out_of_range"
  );
  // close > high
  assert.equal(
    ctxPure.synthesizeTodayBar_(prevBars, { ...validQuote, open: 103, low: 102, high: 106, close: 106.5 }, todayKey).reason,
    "ohlc_out_of_range"
  );

  // (g) 跨日缺洞（缺前一交易日 2026/12/01 的 K 棒）：不補
  const gappedBars = [["2026/11/30", 98, 101, 97, 100, 1200]];
  const synGap = ctxPure.synthesizeTodayBar_(gappedBars, validQuote, todayKey);
  assert.equal(synGap.synthesized, false);
  assert.equal(synGap.hasTodayBar, false);
  assert.equal(synGap.reason, "missing_prev_trading_day");

  // 3. 快取規則驗證：交易日 13:50 後缺當天 K 棒時不寫入快取；手動執行一律略過快取
  // 建立到 2026/12/01 為止的 130 根 K 棒
  const buildBarsEndingOn = (endDateStr, count, basePrice = 100) => {
    const tdays = ctxPure.alertTradingDays_(endDateStr, count).slice().reverse();
    return tdays.map((d, i) => {
      const c = Number((basePrice + i * 0.5).toFixed(2));
      return [d, Number((c - 0.5).toFixed(2)), Number((c + 1).toFixed(2)), Number((c - 1).toFixed(2)), c, 1000 + i * 10];
    });
  };
  const barsToYesterday = buildBarsEndingOn("2026/12/01", 130, 500);
  const barsToToday = barsToYesterday.concat([["2026/12/02", 565, 572, 564, 570, 3200]]);

  let wantrichHasTodayFor2330 = false;
  let wantrichHasTodayFor2382 = false;
  let wantrichHasTodayForTse = false;

  const listHeader = new Array(30).fill("");
  listHeader[0] = "K股號";
  listHeader[1] = "L股號";
  listHeader[6] = "資料時間";
  listHeader[7] = "市場";
  listHeader[8] = "現價";
  listHeader[11] = "開盤";
  listHeader[12] = "最高";
  listHeader[13] = "最低";
  listHeader[17] = "總量";

  const listRow2330 = new Array(30).fill("");
  listRow2330[10] = "2330"; // K 欄 (col 11, 0-based 10 in full sheet)
  listRow2330[11] = "2330"; // L 欄
  listRow2330[14] = "2026/12/02 13:35:05"; // O 欄 更新時間 (含完整日期)
  listRow2330[16] = "12/02 13:35"; // Q 欄 資料時間 (MM/dd HH:mm)
  listRow2330[17] = "上市"; // R 欄 市場
  listRow2330[18] = 568;    // S 欄 現價 (close)
  listRow2330[21] = 565;    // V 欄 開盤 (open)
  listRow2330[22] = 570;    // W 欄 最高 (high)
  listRow2330[23] = 564;    // X 欄 最低 (low)
  listRow2330[27] = 2800;   // AB 欄 總量 (volume)

  const {
    ctx: ctxDiagF,
    cacheStore: cacheF,
    propsStore: propsF,
    sheetMap: smF,
    triggers: triggersF,
    getFetchCalls: getCallsF,
  } = loadBackend({
    sheets: {
      list: [new Array(30).fill("表頭"), listRow2330],
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 500000, 1000, 500, 568, 68000, 0.136],
      ],
      觀察清單: [
        ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
        ["2382", "廣達", "2026/11/10", "AI伺服器", "AI", 300, "觀察", "Y"],
      ],
    },
    fetch: (url) => {
      let srcBars = barsToYesterday;
      if (url.includes("2330") && wantrichHasTodayFor2330) srcBars = barsToToday;
      if (url.includes("2382") && wantrichHasTodayFor2382) srcBars = barsToToday;
      if (url.includes("TSE000") && wantrichHasTodayForTse) srcBars = barsToToday;
      return {
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({
            chart: {
              data: [
                {
                  _ItemName: ["日期", "開", "高", "低", "收", "量"],
                  DataPrice: srcBars.map((b) => [b[0].replace(/\//g, ""), b[1], b[2], b[3], b[4], b[5]]),
                },
              ],
            },
          }),
      };
    },
  });

  const postCloseNow = new Date("2026-12-02T14:45:00+08:00");

  // 3a. 交易日 13:50 後抓取只有昨天(2026/12/01)的 K 線：不得寫入 CacheService
  const fetchResStale = ctxDiagF.fetchOhlcvFor_(["2330"], { now: postCloseNow });
  assert.equal(fetchResStale.ohlcv["2330"].length, 130);
  assert.equal(cacheF["OHLCV_2330_20261202_post"], undefined, "缺當天 K 棒時不得寫入 _post 快取");

  // 4 & 5 & 6. 排程第 1 次執行 (14:45)：
  // - 2330 在 list 有 13:35 報價 -> 補出今日 K 棒 (barSource: "盤中報價補值", date: "2026/12/02")，且補值後 K 線不寫入快取
  // - 2382 為觀察股不在 list -> 補不到今日 K 棒 (barSource: "資料未更新", date: "2026/12/01")
  // - TSE000 也缺今日 K 棒 -> 2330 的 RS 必須標示「不可用」（不得拿昨天的大盤算）
  // - 排程自動建立第 1 次 30 分鐘後一次性觸發器 (retryCount = 1)
  const run1 = ctxDiagF.runDailyTechnicalDiagnosis(false, postCloseNow);
  assert.equal(run1.ok, true);
  assert.deepEqual(Array.from(run1.synthesizedCodes), ["2330"]);
  assert.deepEqual(Array.from(run1.unupdatedCodes), ["2382"]);
  assert.equal(run1.retryScheduled, true);
  assert.equal(run1.retryCount, 1);
  assert.equal(run1.retryNotified, false);
  assert.equal(triggersF.length, 1);
  assert.equal(triggersF[0].getHandlerFunction(), "runDailyTechnicalDiagnosisRetry");
  assert.equal(triggersF[0]._afterMs, 30 * 60 * 1000);
  assert.equal(cacheF["OHLCV_2330_20261202_post"], undefined, "補值後的 K 線亦不得寫入快取");

  const apiAfterRun1 = ctxDiagF.getMobileWatchlistData(true, "", "1");
  const d2330 = apiAfterRun1.diagnosis.holdings["2330"];
  const d2382 = apiAfterRun1.diagnosis.watchlist["2382"];
  assert.equal(d2330.date, "2026/12/02", "2330 資料日應為補值後的今天 2026/12/02");
  assert.equal(d2330.close, 568, "2330 收盤應為 list 現價 568");
  assert.equal(d2330.barSource, "盤中報價補值");
  assert.equal(d2330.rsText, "不可用", "大盤 TSE000 無今日資料時，RS 必須標示不可用");
  assert.ok(d2330.ma20 > 0, "補值後應正常計算 MA20 等指標");
  assert.equal(d2382.barSource, "資料未更新", "補不到的觀察股 2382 應標示資料未更新");

  // 4b. 30 分鐘後第 1 次重試 (runDailyTechnicalDiagnosisRetry)：
  // 假設此時 TSE000 已更新今日 K 棒，但 2382 仍未更新 -> 先刪舊觸發器，再建第 2 次重試觸發器 (retryCount = 2)，觸發器不累積 (仍為 1 個)
  wantrichHasTodayForTse = true;
  const retry1Now = new Date("2026-12-02T15:15:00+08:00");
  const runRetry1 = ctxDiagF.runDailyTechnicalDiagnosisRetry(retry1Now);
  assert.equal(runRetry1.ok, true);
  assert.equal(runRetry1.retryScheduled, true);
  assert.equal(runRetry1.retryCount, 2);
  assert.equal(runRetry1.retryNotified, false);
  assert.equal(triggersF.length, 1, "一次性觸發器應先清理再重建，不得累積");

  const apiAfterRetry1 = ctxDiagF.getMobileWatchlistData(true, "", "1");
  assert.notEqual(apiAfterRetry1.diagnosis.holdings["2330"].rsText, "不可用", "TSE000 有今日資料後 RS 應正常計算");

  // 4c. 再過 30 分鐘第 2 次重試 (runDailyTechnicalDiagnosisRetry)：
  // 2382 依然未更新 -> 達重跑上限 2 次，不再建立新觸發器，且觸發器自己刪除 (triggersF.length === 0)，並寫入【通知】至每日情報
  const retry2Now = new Date("2026-12-02T15:45:00+08:00");
  const runRetry2 = ctxDiagF.runDailyTechnicalDiagnosisRetry(retry2Now);
  assert.equal(runRetry2.ok, true);
  assert.equal(runRetry2.retryScheduled, false, "重跑滿 2 次後不得再建立觸發器");
  assert.equal(runRetry2.retryCount, 2);
  assert.equal(runRetry2.retryNotified, true, "重跑 2 次仍未更新應寫入【通知】");
  assert.equal(triggersF.length, 0, "一次性觸發器跑完必須自己刪除，不得殘留");
  assert.ok(smF["每日情報"], "應建立並寫入每日情報工作表");
  const intelRows = smF["每日情報"]._data;
  const intelText = JSON.stringify(intelRows);
  assert.ok(intelText.includes("【通知】") && intelText.includes("2382"), "每日情報應包含 2382 資料未更新之【通知】");

  // 2b & 3b. 旺得富更新今日 K 棒後，手動執行 (runDailyTechnicalDiagnosisManual) 一律 forceRefresh 且以旺得富為準
  wantrichHasTodayFor2330 = true;
  wantrichHasTodayFor2382 = true;
  // 先故意在快取塞入舊資料，測試手動執行會略過快取重新抓取
  cacheF["OHLCV_2330_20261202_post"] = JSON.stringify({ cap: 360, bars: barsToYesterday });
  const callsBeforeManual = getCallsF();
  const manualRun = ctxDiagF.runDailyTechnicalDiagnosisManual(new Date("2026-12-02T16:00:00+08:00"));
  assert.equal(manualRun.ok, true);
  assert.ok(getCallsF() > callsBeforeManual, "手動執行應略過快取重新發送請求 (forceRefresh: true)");
  assert.equal(manualRun.synthesizedCodes.length, 0, "旺得富已有今日 K 棒時不再使用盤中補值");
  assert.equal(manualRun.unupdatedCodes.length, 0);
  const apiAfterManual = ctxDiagF.getMobileWatchlistData(true, "", "1");
  assert.equal(apiAfterManual.diagnosis.holdings["2330"].barSource, "旺得富日K");
  assert.equal(apiAfterManual.diagnosis.holdings["2330"].close, 570, "旺得富更新後一律以旺得富收盤價 570 為準");
  assert.equal(apiAfterManual.diagnosis.watchlist["2382"].barSource, "旺得富日K");

  // 6. 階段 T 體檢通知守門驗證：只在資料日等於今天時才可發送
  assert.equal(ctxPure.shouldSendTelegramDiagnosis_([{ date: "2026/12/01" }], "2026/12/02"), false);
  assert.equal(ctxPure.shouldSendTelegramDiagnosis_([{ date: "2026/12/02" }], "2026/12/02"), true);
});

test("2-7 明日關鍵價：tickSize_ / roundToTick_ 升降單位邊界、六大公式手算對照、漲跌停、最近出場/入場彙總與觀察股價差", () => {
  const { ctx } = loadBackend();

  // 1. tickSize_ 與 roundToTick_ 股票 / ETF 全邊界手算對照
  assert.equal(ctx.tickSize_(9.99, false), 0.01);
  assert.equal(ctx.tickSize_(10, false), 0.05);
  assert.equal(ctx.tickSize_(49.95, false), 0.05);
  assert.equal(ctx.tickSize_(50, false), 0.1);
  assert.equal(ctx.tickSize_(99.9, false), 0.1);
  assert.equal(ctx.tickSize_(100, false), 0.5);
  assert.equal(ctx.tickSize_(499.5, false), 0.5);
  assert.equal(ctx.tickSize_(500, false), 1);
  assert.equal(ctx.tickSize_(999, false), 1);
  assert.equal(ctx.tickSize_(1000, false), 5);
  assert.equal(ctx.tickSize_(10, true), 0.01);
  assert.equal(ctx.tickSize_(49.99, true), 0.01);
  assert.equal(ctx.tickSize_(50, true), 0.05);
  assert.equal(ctx.tickSize_(0, false), null);
  assert.equal(ctx.tickSize_(-10, false), null);

  // 股票跨檔邊界：10, 50, 100, 500, 1000 及相鄰合法價
  const stockTickCases = [
    [10, 9.99, 10.05],
    [9.99, 9.98, 10],
    [50, 49.95, 50.1],
    [49.95, 49.9, 50],
    [100, 99.9, 100.5],
    [99.9, 99.8, 100],
    [500, 499.5, 501],
    [499.5, 499, 500],
    [1000, 999, 1005],
    [999, 998, 1000],
    // 非合法價與極接近邊界
    [10.0001, 10, 10.05],
    [9.9999, 9.99, 10],
    [33.3333, 33.3, 33.35],
  ];
  for (const [x, expDown, expUp] of stockTickCases) {
    assert.equal(ctx.roundToTick_(x, "down", false), expDown, `stock roundToTick_(${x}, down)`);
    assert.equal(ctx.roundToTick_(x, "up", false), expUp, `stock roundToTick_(${x}, up)`);
  }

  // ETF 邊界 (<50 為 0.01, >=50 為 0.05)
  assert.equal(ctx.roundToTick_(50, "down", true), 49.99);
  assert.equal(ctx.roundToTick_(50, "up", true), 50.05);
  assert.equal(ctx.roundToTick_(49.99, "down", true), 49.98);
  assert.equal(ctx.roundToTick_(49.99, "up", true), 50);
  assert.equal(ctx.roundToTick_(10, "down", true), 9.99);
  assert.equal(ctx.roundToTick_(10, "up", true), 10.01);
  assert.equal(ctx.roundToTick_(0.01, "down", false), null);
  assert.equal(ctx.roundToTick_(0, "up", false), null);
  assert.equal(ctx.roundToTick_(-5, "down", false), null);

  // 2. 手算對照：破線價、立線價、破量低價、破前低/立勢價、立勢量、震盪區間
  // 構造 21 根 K 棒 (index 0..20，今天是 index 20)：
  // - 讓最近 19 根 (index 2..20) 收盤加總 S19 = 1900 => S19 / 19 = 100.00
  //   其中今天 (index 20) 收盤 = 100，前 18 根 (index 2..19) 收盤皆為 100
  // - index 1 (即 c[t-19]，今日 MA20 的扣抵價) = 102 => 立線門檻 max(100, 102) = 102 => 嚴格大於之合法價 = 102.5
  // - index 0 (21 根前，明日將移出 20 日最大量視窗) 放巨量 9999 張、低點 80（驗證明日視窗不含 index 0）
  // - 明日視窗 index 1..20 (共 20 根，含今天)：昨日 (index 19) 量 900、高 110 / 低 95；今日 (index 20) 量 1000、高 112 / 低 97
  //   => 明日最大量 K 棒為今日 (1000 張)，低點 97 => 破量低觸發價 = 96.9
  // - 最近 4 日量 (index 17..20) 設為 50, 50, 100, 200 (合計 400 張；但為了同時讓今日為最大量 1000 張，我們在另一組專門驗 400 張 -> 141 張)
  const handBars = [];
  for (let i = 0; i < 21; i++) {
    const dStr = `2026/11/${String(i + 1).padStart(2, "0")}`;
    handBars.push([dStr, 100, 101, 99, 100, 100]);
  }
  handBars[0] = ["2026/11/01", 100, 105, 80, 100, 9999]; // 明日移出 20 根視窗
  handBars[1] = ["2026/11/02", 102, 103, 101, 102, 100]; // c[t-19] = 102
  // 已確認波段低點 index 8 (L=94) 與已確認波段高點 index 13 (H=105)
  handBars[8] = ["2026/11/09", 99, 100, 94, 100, 100];
  handBars[13] = ["2026/11/14", 100, 105, 99, 100, 100];
  // 最新 3 根內 (index 18, 19, 20) 即使有更低/更高也不得被當作已確認波段點
  handBars[19] = ["2026/11/20", 100, 110, 95, 100, 900];
  handBars[20] = ["2026/11/21", 100, 112, 97, 100, 1000]; // 今日收 100

  const nd1 = ctx.computeNextDayLevels_(handBars, null, { code: "2330", entryPrice: 95 });
  assert.ok(nd1);
  // (a) 破線價：S19 = 1900 => S19/19 = 100 => 嚴格小於 100 之股票合法價 = 99.9
  assert.equal(nd1.breakMa.s19Sum, 1900);
  assert.ok(Math.abs(nd1.breakMa.rawThreshold - 100) < 1e-9);
  assert.equal(nd1.breakMa.triggerPrice, 99.9);
  // 驗算：C=99.9 時明日 MA20 = (1900+99.9)/20 = 99.995 > 99.9 (成立)；C=100 時明日 MA20 = 100 (不成立)
  assert.ok(99.9 < (1900 + 99.9) / 20);
  assert.ok(!(100 < (1900 + 100) / 20));

  // (b) 立線價：max(S19/19=100, c[t-19]=102) = 102 => 嚴格大於 102 之股票合法價 = 102.5
  assert.equal(nd1.standMa.deductPrice, 102);
  assert.equal(nd1.standMa.rawThreshold, 102);
  assert.equal(nd1.standMa.triggerPrice, 102.5);

  // 反例：若 c[t-19] = 98 (< 100)，則立線門檻為 max(100, 98) = 100 => 觸發價 100.5
  const handBarsDed98 = handBars.map((b) => b.slice());
  handBarsDed98[1][4] = 98;
  const ndDed98 = ctx.computeNextDayLevels_(handBarsDed98, null, { code: "2330" });
  assert.equal(ndDed98.standMa.rawThreshold, 100);
  assert.equal(ndDed98.standMa.triggerPrice, 100.5);

  // (c) 破量低價：index 0 (9999張, L=80) 已移出明日 20 根視窗，明日最大量為今日 index 20 (1000張, L=97) => 觸發價 96.9
  assert.equal(nd1.breakVolLow.maxVolBar.date, "2026/11/21");
  assert.equal(nd1.breakVolLow.rawThreshold, 97);
  assert.equal(nd1.breakVolLow.triggerPrice, 96.9);

  // (d) 破前低價 (L=94 => 93.9) 與 立勢價 (H=105 => 105.5)，且註明「明天可能會確認新的波段點」
  assert.equal(nd1.breakPivotLow.rawThreshold, 94);
  assert.equal(nd1.breakPivotLow.triggerPrice, 93.9);
  assert.ok(nd1.breakPivotLow.text.includes("明天可能會確認新的波段點"));
  assert.equal(nd1.standMomentum.rawThreshold, 105);
  assert.equal(nd1.standMomentum.triggerPrice, 105.5);
  assert.ok(nd1.standMomentum.text.includes("明天可能會確認新的波段點"));

  // (e) 立勢需要的量：近 4 日量 = 400 張 => V >= 0.26 * 400 / 0.74 = 140.5405... => 無條件進位 141 張
  const volBars = handBars.map((b) => b.slice());
  volBars[17][5] = 100;
  volBars[18][5] = 100;
  volBars[19][5] = 100;
  volBars[20][5] = 100; // 近 4 日量合計 400 張
  const ndVol400 = ctx.computeNextDayLevels_(volBars, null, { code: "2330" });
  assert.equal(ndVol400.sum4Vol, 400);
  assert.equal(ndVol400.standVolRequired, 141);
  // 驗算：V=140 時 1.3*(400+140)/5 = 140.4 > 140 (不成立)；V=141 時 1.3*(400+141)/5 = 140.66 <= 141 (成立)
  assert.ok(140 < 1.3 * (400 + 140) / 5);
  assert.ok(141 >= 1.3 * (400 + 141) / 5);

  // 整除邊界：sum4Vol = 37 => 13 * 37 / 37 = 13 張 (不得因浮點誤差進位成 14)
  volBars[17][5] = 10;
  volBars[18][5] = 10;
  volBars[19][5] = 10;
  volBars[20][5] = 7;
  assert.equal(ctx.computeNextDayLevels_(volBars, null, { code: "2330" }).standVolRequired, 13);

  // (f) 震盪區間：今日收盤 100、ATR(14) = 4 => 96.00 ～ 104.00
  const ndAtr = ctx.computeNextDayLevels_(handBars, { atr: { atr: 4 } }, { code: "2330" });
  assert.equal(ndAtr.atrRange.low, 96);
  assert.equal(ndAtr.atrRange.high, 104);
  assert.ok(ndAtr.atrRange.text.includes("96.00 ～ 104.00"));

  // (g) 連續收在 MA20 之下 2 日：明日觸發即「破線成立（第 3 日）」，且觸發後破級由 破 1 升為 破 3（出場）
  const b2Bars = handBars.map((b) => b.slice());
  b2Bars[0][5] = 100; // 讓今日與明日最大量皆看近期 K 棒
  b2Bars[19] = ["2026/11/20", 100, 110, 97, 98, 900]; // 第 1 日 < MA20 (且為今日回溯視窗最大量，低點 97)
  b2Bars[20] = ["2026/11/21", 100, 112, 95, 96, 800]; // 第 2 日 < MA20，且今日收 96 < 最大量低點 97 (今日已破 1：破量低)
  const ndB2 = ctx.computeNextDayLevels_(b2Bars, null, { code: "2330" });
  assert.equal(ndB2.breakMa.belowMaDaysToday, 2);
  assert.equal(ndB2.breakMa.willConfirmBreak, true);
  assert.ok(ndB2.breakMa.text.includes("破線成立（第 3 日）"));
  // 此時破前低價 (93.9) < 今日收盤 96，觸發時同時滿足破線(第3日) + 破量低 + 破前低
  assert.equal(ndB2.nearestExit.price, 93.9);
  assert.equal(ndB2.nearestExit.fromBreakCount, 1);
  assert.equal(ndB2.nearestExit.toBreakCount, 3);
  assert.ok(ndB2.nearestExit.levelTransition.includes("破 1 → 破 3（出場）"));

  // (h) 漲跌停邊界：觸發價超出今日收盤 ±10% 時標示「超出漲跌停，明日不會觸發」
  const limitBars = handBars.map((b) => b.slice());
  limitBars[8] = ["2026/11/09", 99, 100, 85, 100, 100];   // 波段低點 85 (< 90 跌停價)
  limitBars[13] = ["2026/11/14", 100, 115, 99, 100, 100]; // 波段高點 115 (> 110 漲停價)
  const ndLim = ctx.computeNextDayLevels_(limitBars, null, { code: "2330" });
  assert.equal(ndLim.breakPivotLow.outOfLimit, true);
  assert.ok(ndLim.breakPivotLow.text.includes("超出漲跌停，明日不會觸發"));
  assert.equal(ndLim.standMomentum.outOfLimit, true);
  assert.ok(ndLim.standMomentum.text.includes("超出漲跌停，明日不會觸發"));

  // (i) 觀察股與預計進場價差距：收盤 100、預計進場價 95 => +5.00 (+5.26%)；缺預計進場價時標示不可用
  assert.equal(nd1.entryPriceDiff.available, true);
  assert.equal(nd1.entryPriceDiff.diff, 5);
  assert.ok(nd1.entryPriceDiff.text.includes("+5.00 (+5.26%)"));
  const ndNoEntry = ctx.computeNextDayLevels_(handBars, null, { code: "2330", entryPrice: null });
  assert.equal(ndNoEntry.entryPriceDiff.available, false);
  assert.equal(ndNoEntry.entryPriceDiff.text, "不可用");

  // (j) 資料不足 20 根與波段點不存在：不拋錯，破線/立線/波段點標示不可用
  const short10 = handBars.slice(0, 10).map((b, idx) => [b[0], 100, 100, 100, 100, 100]); // 平盤無波段高低點、僅 10 根
  const ndShort = ctx.computeNextDayLevels_(short10, null, { code: "2330" });
  assert.equal(ndShort.breakMa.available, false);
  assert.ok(ndShort.breakMa.text.includes("不可用"));
  assert.equal(ndShort.standMa.available, false);
  assert.equal(ndShort.breakPivotLow.available, false);
  assert.equal(ndShort.standMomentum.available, false);
});

test("階段 U (U1~U5)：紅立綠破與警示燈號、U2/U3 摺疊細項與 localStorage 容錯、U4 排除當沖與版位、U5 頁籤順序與狀態恢復", () => {
  const html = fs.readFileSync(path.resolve(__dirname, "..", "..", "realstock.html"), "utf8");

  // U5 & s34：檢查 HTML 頁籤按鈕順序為 持股、觀察、情報、績效、關鍵價
  const idxHold = html.indexOf('id="btn-tab-holdings"');
  const idxWatch = html.indexOf('id="btn-tab-watch"');
  const idxIntel = html.indexOf('id="btn-tab-intel"');
  const idxPerf = html.indexOf('id="btn-tab-perf"');
  const idxKey = html.indexOf('id="btn-tab-key"');
  assert.ok(idxHold > 0 && idxHold < idxWatch, "我的持股應在觀察清單之前");
  assert.ok(idxWatch < idxIntel, "觀察清單應在情報之前");
  assert.ok(idxIntel < idxPerf, "情報應在績效之前");
  assert.ok(idxPerf < idxKey, "績效應在關鍵價之前");

  // U4 版位：#perf-trade-review 必須位於 #perf-table 之後
  const posTable = html.indexOf('id="perf-table"');
  const posReview = html.indexOf('id="perf-trade-review"');
  assert.ok(posTable > 0 && posReview > posTable, "#perf-trade-review 應移至 #perf-table 之後");

  // 載入內嵌腳本驗證 U1~U5 互動與 localStorage 異常容錯
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(m, "realstock.html 應包含內嵌 script");

  const makeSandbox = (lsInit = {}, throwOnGet = false, throwOnSet = false) => {
    const els = {};
    const store = Object.assign({}, lsInit);
    const getEl = (id) => {
      if (!els[id]) {
        els[id] = {
          id,
          innerHTML: "",
          textContent: "",
          innerText: "",
          value: "",
          style: {},
          className: "",
          offsetParent: null,
          clientWidth: 360,
          clientHeight: 240,
          querySelector: () => ({ innerText: "", textContent: "" }),
          querySelectorAll: () => [],
          insertAdjacentHTML: () => {},
        };
      }
      return els[id];
    };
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
      parseInt,
      parseFloat,
      isNaN,
      isFinite,
      encodeURIComponent,
      decodeURIComponent,
      setTimeout: () => {},
      clearTimeout: () => {},
      setInterval: () => {},
      clearInterval: () => {},
      location: { hash: "", pathname: "/realstock.html", search: "" },
      history: { replaceState: () => {} },
      localStorage: {
        getItem: (k) => {
          if (throwOnGet) throw new Error("Simulated localStorage getItem error");
          return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null;
        },
        setItem: (k, v) => {
          if (throwOnSet) throw new Error("Simulated localStorage QuotaExceededError");
          store[k] = String(v);
        },
        removeItem: (k) => {
          if (throwOnSet) throw new Error("Simulated localStorage removeItem error");
          delete store[k];
        },
      },
      window: { innerHeight: 800, addEventListener: () => {} },
      document: {
        visibilityState: "hidden",
        body: { classList: { toggle: () => {} } },
        addEventListener: () => {},
        getElementById: getEl,
        querySelector: () => ({ innerText: "", textContent: "", style: {}, querySelectorAll: () => [] }),
        querySelectorAll: () => [],
        createDocumentFragment: () => ({ appendChild: () => {} }),
        createElement: () => ({ style: {}, appendChild: () => {} }),
      },
    };
    sb.window.document = sb.document;
    vm.createContext(sb);
    vm.runInContext(m[1], sb, { filename: "realstock.inline.js" });
    return { sb, els, getEl, store };
  };

  // 1. U1 + U2 + U3 + 2-7：驗證燈號圖示對調（立 🔴、破 🟢）、★ 強於大盤同排、RS 5/20日數字與成立原因預設摺疊、點擊展開與跨區隔離
  const { sb, getEl, store } = makeSandbox({
    APP_ALERT_RULES: JSON.stringify([
      { code: "2330", type: "price_above", value: 1000 },
      { code: "2330", type: "price_below", value: 1100 },
    ]),
  });

  const mockData = {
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
      },
    ],
    watchlist: [
      {
        code: "2330",
        name: "台積電",
        entryPrice: 1000,
        addedDate: "2026/11/01",
        reason: "先進封裝",
        theme: "AI晶片",
        note: "守月線",
        enabled: true,
      },
    ],
    diagnosis: {
      updatedAt: "2026/12/02 14:45:00",
      holdings: {
        2330: {
          code: "2330",
          name: "台積電",
          standStatus: "立 2（試單）",
          breakStatus: "破 1（警戒）",
          signalReasons: "立線：收盤 > MA20；破量低：收盤 < 最大量低",
          defensePriceText: "1010.00 (MA20)",
          defenseDistText: "3.8% (1.5x ATR)",
          rsText: "5日 +4.2 / 20日 +8.5 ★ 強於大盤",
          barSource: "旺得富日K",
          nextDay: {
            conditionNote: "條件價格（假設明日收盤之觸發條件，非預測）",
            summaryText: "明日 出場 ≤ 1005／入場 ≥ 1060（量 ≥ 35000 張）",
            nearestExit: { text: "≤ 1005（破線，破 1 → 破 2（減碼））" },
            nearestEntry: { text: "≥ 1060（立勢；需量 ≥ 35000 張）" },
            breakMa: { text: "≤ 1005（今日已連 2 日收在 MA20 之下，明日觸發即破線成立（第 3 日））" },
            standMa: { text: "≥ 1020" },
            breakVolLow: { text: "≤ 995" },
            breakPivotLow: { text: "≤ 980（明天可能會確認新的波段點）" },
            standMomentum: { text: "≥ 1060（明天可能會確認新的波段點）" },
            standVolText: "35000 張",
            atrRange: { text: "1025.00 ～ 1075.00" },
          },
        },
      },
      watchlist: {
        2330: {
          code: "2330",
          name: "台積電",
          close: 1050,
          chgPct: "+1.94%",
          standStatus: "立 3（確認）",
          breakStatus: "無",
          signalReasons: "立底；立線；立勢",
          defensePriceText: "1010.00 (MA20)",
          defenseDistText: "3.8%",
          rsText: "5日 +4.2 / 20日 +8.5 ★ 強於大盤",
          barSource: "旺得富日K",
          nextDay: {
            summaryText: "明日 出場 ≤ 1005／入場 ≥ 1060（量 ≥ 35000 張）",
          },
        },
      },
    },
  };

  sb.currentData = mockData;
  sb.renderStocks(mockData);
  sb.renderWatchlist(mockData);

  const holdHtml = getEl("stock-list").innerHTML;
  const watchHtml = getEl("watch-list").innerHTML;
  const alertHtml = getEl("alert-list").innerHTML;

  // U1：立用 🔴、破用 🟢；價格警示漲破用 🔴、跌破用 🟢
  assert.ok(holdHtml.includes("🔴 立 2（試單）"), "U1：立訊號應使用 🔴");
  assert.ok(holdHtml.includes("🟢 破 1（警戒）"), "U1：破訊號應使用 🟢");
  assert.ok(watchHtml.includes("🔴 立 3（確認）"), "U1：觀察清單立訊號亦應使用 🔴");
  assert.ok(alertHtml.includes("🔴") && alertHtml.includes("已漲破"), "U1：價格警示漲破應使用 🔴");
  assert.ok(alertHtml.includes("🟢") && alertHtml.includes("已跌破"), "U1：價格警示跌破應使用 🟢");

  // U3 & s28：主要那一行 (d-diag-row) 包含 ★ 強於大盤，不含 5日/20日完整數字，且不再顯示「明日 出場／入場」行 (.d-nextday-main)
  const mainRowMatch = holdHtml.match(/<div class="d-diag-row"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(mainRowMatch, "應有 d-diag-row 主要列");
  assert.ok(mainRowMatch[1].includes("★ 強於大盤"), "U3：主要列應顯示 ★ 強於大盤精簡標籤");
  assert.ok(!mainRowMatch[1].includes("5日 +4.2"), "U3：RS 5日/20日完整數字不得出現在主要列");
  assert.ok(!holdHtml.includes("d-nextday-main") && !mainRowMatch[1].includes("明日 出場"), "s28：卡片燈號列不再顯示明日出場/入場摘要行");
  assert.ok(!watchHtml.includes("d-nextday-main"), "s28：觀察卡燈號列亦不再顯示明日出場/入場摘要行");

  // U2 & s27：卡片內不再輸出 .d-diag-detail，改由「細項」按鈕彈出 #diag-detail-box 視窗
  assert.ok(!holdHtml.includes("d-diag-detail"), "s27：卡片內不再輸出 .d-diag-detail");
  assert.ok(holdHtml.includes('class="diag-detail-btn"') && holdHtml.includes(">細項</button>"), "s27：應顯示「細項」按鈕");
  assert.ok(!holdHtml.includes("5日 +4.2 / 20日 +8.5 ★ 強於大盤"), "U3 & s27：RS 完整數字不直接顯示於卡片列，應在細項彈窗內");

  sb.showDiagDetail("hold_1_2330");
  assert.equal(getEl("diag-detail-box").style.display, "block", "點擊細項後 #diag-detail-box 應顯示為 block");
  assert.equal(getEl("dd-title").textContent, "台積電（2330）", "彈窗標題應顯示 名稱（代號）");
  const ddBodyHtml = getEl("dd-body").innerHTML;
  assert.ok(ddBodyHtml.includes("5日 +4.2 / 20日 +8.5 ★ 強於大盤"), "U3 & s27：RS 完整數字應在細項彈窗內");
  assert.ok(ddBodyHtml.includes("立線：收盤 &gt; MA20") || ddBodyHtml.includes("立線：收盤 > MA20"), "U2 & s27：成立原因應在細項彈窗內");
  assert.ok(ddBodyHtml.includes("・最近出場價：") && ddBodyHtml.includes("・最近入場價："), "2-7 & s27：明日關鍵價細項應在彈窗內");
  sb.closeDiagDetail();
  assert.equal(getEl("diag-detail-box").style.display, "none", "點擊遮罩或關閉按鈕後彈窗應隱藏");

  // 觀察清單預計進場價差距顯示：收盤 1050 vs 預計進場價 1000 => +50.00 (+5.00%)
  assert.ok(watchHtml.includes("距預計進場價") && watchHtml.includes("+50.00 (+5.00%)"));

  // 2. U4：混合當沖 (+900) 與非當沖 (+100 勝、-50 敗、0 平手) 手算對照驗證
  const u4Data = {
    pocket: "combined",
    tradeLotsByPocket: {
      1: [
        // 當沖 (+900，買日=賣日)：必須完全排除，不計入筆數、損益、成本與錢袋比較表
        { code: "2330", buy: "2026/10/05", sell: "2026/10/05", shares: 1000, cost: 100000, settleCost: 100000, proceeds: 100900, pnl: 900 },
        // 非當沖勝 (+100，持有 10 日)
        { code: "2317", buy: "2026/10/01", sell: "2026/10/11", shares: 1000, cost: 10000, settleCost: 10000, proceeds: 10100, pnl: 100 },
        // 非當沖敗 (-50，持有 5 日)
        { code: "2382", buy: "2026/10/02", sell: "2026/10/07", shares: 1000, cost: 10000, settleCost: 10000, proceeds: 9950, pnl: -50 },
      ],
      2: [
        // 非當沖平手 (0，持有 200 日 > 180 日)
        { code: "2454", buy: "2026/03/01", sell: "2026/10/15", shares: 1000, cost: 10000, settleCost: 10000, proceeds: 10000, pnl: 0 },
      ],
    },
  };
  sb.renderTradeReview_(u4Data, "2026/10/01", "2026/10/31");
  const u4Html = getEl("perf-trade-review").innerHTML;
  assert.ok(u4Html.includes("不含當沖"), "U4：標題必須包含「不含當沖」");
  assert.ok(u4Html.includes("3 筆 · 50.0%"), "U4：排除當沖後共 3 筆，勝率分母不含平手為 1/2 = 50.0%");
  assert.ok(u4Html.includes("勝 1 / 敗 1 / 平 1"));
  assert.ok(u4Html.includes("2.00 · +25"), "U4：盈虧比 = 100/50 = 2.00，期望值 = 0.5*100 - 0.5*50 = +25");
  assert.ok(u4Html.includes("+100") && u4Html.includes("-50"), "U4：平均獲利 +100、平均虧損 -50");
  assert.ok(!u4Html.includes("900") && !u4Html.includes("950"), "U4：當沖損益 +900 絕不可混入統計或錢袋比較表");
  assert.ok(!u4Html.includes("當沖（買日=賣日）"), "U4：刪除當沖小計列");

  // 只剩當沖時顯示「所選期間內尚無非當沖已平倉交易紀錄」
  sb.renderTradeReview_(
    {
      pocket: "1",
      tradeLots: [{ code: "2330", buy: "2026/10/05", sell: "2026/10/05", shares: 1000, cost: 100000, settleCost: 100000, proceeds: 100900, pnl: 900 }],
    },
    "2026/10/01",
    "2026/10/31"
  );
  assert.ok(getEl("perf-trade-review").innerHTML.includes("尚無非當沖已平倉交易紀錄"));

  // 3. U5 & s27：測試舊版頁籤索引恢復、損壞值回退、移除舊版 APP_EXPANDED_DIAG 與 localStorage 拋錯時不崩潰
  const { sb: sbLegacy, store: storeLegacy } = makeSandbox({ APP_ACTIVE_TAB: "4", APP_EXPANDED_DIAG: '{"hold_1_2330":true}' });
  assert.equal(sbLegacy.currentTab, "intel", "舊版索引 '4' 應正確對應至 'intel'");
  assert.equal(storeLegacy.APP_EXPANDED_DIAG, undefined, "s27：進入頁面時應自動移除舊版 APP_EXPANDED_DIAG");

  const { sb: sbCorrupt } = makeSandbox({ APP_ACTIVE_TAB: "non_existent_tab" });
  assert.equal(sbCorrupt.currentTab, "holdings", "損壞頁籤值應安全回退至 'holdings'");

  const { sb: sbThrow, getEl: getElThrow } = makeSandbox({}, true, true);
  assert.equal(sbThrow.currentTab, "holdings", "localStorage 拋錯時應安全回退至預設頁籤");
  sbThrow.switchTab("watch");
  assert.equal(sbThrow.currentTab, "watch", "localStorage 寫入拋錯時記憶體切換仍正常運作");
  sbThrow.buildHoldingDiagHtml_({ code: "2330", name: "台積電", standStatus: "立1(觀察)", signalReasons: "測試" }, "hold_1_2330");
  sbThrow.showDiagDetail("hold_1_2330");
  assert.equal(getElThrow("diag-detail-box").style.display, "block");
});

test("s12b F-DIAG 第 2 輪修正 (D-a, D-b, 1~8)：大盤不補值、嚴格時間證明、全失敗重跑與分類、Telegram 逐筆過濾、重試鎖與 ID 精確清理、RS 日期對齊手算、fresh/stale/noData 分計、13:49/13:50 與手算 MA20/KD、summaryText 立勢量門檻", () => {
  const { ctx } = loadBackend();
  const todayKey = "2026/12/02";
  const prevBars = [
    ["2026/11/30", 98, 101, 97, 100, 1200],
    ["2026/12/01", 100, 103, 99, 102, 1500],
  ];
  const baseValidQuote = {
    updateTime: "2026/12/02 13:35:00",
    dataTime: "12/02 13:35",
    open: 103,
    high: 106,
    low: 102,
    close: 105,
    volume: 2000,
  };

  // --- D-a：大盤指數 (TSE000 / OTC000) 絕不做盤中補值 ---
  assert.equal(
    ctx.synthesizeTodayBar_(prevBars, baseValidQuote, todayKey, { code: "TSE000" }).reason,
    "index_no_synthesis",
    "D-a：TSE000 不得進行盤中補值"
  );
  assert.equal(
    ctx.synthesizeTodayBar_(prevBars, baseValidQuote, todayKey, { code: "OTC000" }).reason,
    "index_no_synthesis",
    "D-a：OTC000 不得進行盤中補值"
  );

  // --- D-b & #2：時間解析嚴格化（更新時間 + 資料時間雙重證明、時區換算、去年同日、非法時分、跨年、13:29 vs 13:30、停牌） ---
  // (1) 缺更新時間、或更新時間無年份 ("12/02 13:35")、或更新時間為 13:29:59：不補
  assert.equal(ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, updateTime: "" }, todayKey).reason, "update_time_not_today");
  assert.equal(ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, updateTime: "12/02 13:35" }, todayKey).reason, "update_time_not_today");
  assert.equal(ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, updateTime: "2026/12/02 13:29:59" }, todayKey).reason, "update_time_before_1330");
  assert.equal(ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, updateTime: "2026/12/02 13:30:00" }, todayKey).synthesized, true);

  // (2) Date 物件是去年同一天 (2025/12/02 13:35)：不論放在 updateTime 或 dataTime 都必須拒絕
  const lastYearSameMd = new Date("2025-12-02T13:35:00+08:00");
  assert.equal(
    ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, updateTime: lastYearSameMd }, todayKey).reason,
    "update_time_not_today",
    "D-b #3：updateTime Date 為去年同一月日必須拒絕"
  );
  assert.equal(
    ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, dataTime: lastYearSameMd }, todayKey).reason,
    "data_time_not_today",
    "D-b #3：dataTime Date 為去年同一月日必須拒絕"
  );
  const todayValidDateObj = new Date("2026-12-02T13:30:00+08:00");
  assert.equal(
    ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, updateTime: todayValidDateObj, dataTime: todayValidDateObj }, todayKey).synthesized,
    true,
    "D-b #3：Date 物件為今年今日 13:30 (Asia/Taipei) 應通過"
  );

  // (3) UTC 與其他時區跨日換算為台北時區 (UTC+8)：
  // "2026-12-02T16:30:00Z" 在台北已是 2026/12/03 00:30 (跨日非今天) -> 拒絕
  assert.equal(
    ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, updateTime: "2026-12-02T16:30:00Z" }, todayKey).reason,
    "update_time_not_today"
  );
  // "2026-12-01T23:30:00Z" 在台北是 2026/12/02 07:30 (< 13:30) -> 拒絕
  assert.equal(
    ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, updateTime: "2026-12-01T23:30:00Z" }, todayKey).reason,
    "update_time_before_1330"
  );
  // "2026-12-02T05:30:00Z" 在台北恰好是 2026/12/02 13:30 -> 通過
  assert.equal(
    ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, updateTime: "2026-12-02T05:30:00Z" }, todayKey).synthesized,
    true
  );
  // 其他時區 "-05:00"："2026-12-02T00:35:00-05:00" 在台北是 2026/12/02 13:35 -> 通過
  assert.equal(
    ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, updateTime: "2026-12-02T00:35:00-05:00" }, todayKey).synthesized,
    true
  );

  // (4) 資料時間字串嚴格匹配 `^\d{2}/\d{2} \d{2}:\d{2}$`、非法時分、尾隨字元、13:29 vs 13:30 邊界
  for (const badDt of [
    "12/02 25:99",
    "12/02 24:00",
    "12/02 13:60",
    "13/02 13:35",
    "02/30 13:35",
    "12/02 13:35:00",
    "12/02 13:35 extra",
    "2/2 13:35",
    "2026/12/02 13:35",
  ]) {
    assert.equal(
      ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, dataTime: badDt }, todayKey).synthesized,
      false,
      `非法或格式不符之 dataTime (${badDt}) 應被拒絕`
    );
  }
  assert.equal(
    ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, dataTime: "12/02 13:29" }, todayKey).reason,
    "data_time_before_1330",
    "13:29 邊界應被拒絕"
  );
  assert.equal(
    ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, dataTime: "12/02 13:30" }, todayKey).synthesized,
    true,
    "13:30 邊界應通過"
  );

  // (5) 跨年情境：2027/01/04 (週一，前一交易日為 2026/12/31)，若留存 2026/01/04 的陳舊報價，因 updateTime 年份不符必須拒絕
  const crossYearBars = [["2026/12/31", 100, 102, 99, 101, 1500]];
  assert.equal(
    ctx.synthesizeTodayBar_(
      crossYearBars,
      { ...baseValidQuote, updateTime: "2026/01/04 13:35:00", dataTime: "01/04 13:35" },
      "2027/01/04",
      { prevTradingDay: "2026/12/31" }
    ).reason,
    "update_time_not_today",
    "跨年舊報價 (2026 vs 2027) 必須被 updateTime 擋下"
  );
  assert.equal(
    ctx.synthesizeTodayBar_(
      crossYearBars,
      { ...baseValidQuote, updateTime: "2027/01/04 13:35:00", dataTime: "01/04 13:35" },
      "2027/01/04",
      { prevTradingDay: "2026/12/31" }
    ).synthesized,
    true
  );

  // (6) 停牌 / 0 量 / 缺量 / 帶尾碼非純數字字串：一律不補
  for (const badQuote of [
    { volume: 0 },
    { volume: "-" },
    { volume: "" },
    { volume: null },
    { close: "105abc" },
    { volume: "2000lots" },
  ]) {
    assert.equal(
      ctx.synthesizeTodayBar_(prevBars, { ...baseValidQuote, ...badQuote }, todayKey).synthesized,
      false,
      "停牌無量或帶尾碼字串不得補值"
    );
  }

  // --- #5：RS 依交易日期對齊起點（含停牌缺日手算案例） ---
  // 大盤共 21 個交易日 d[0]..d[20]：
  // d[0] (20日前起點) 大盤=20000、個股=80
  // d[15] (5日前起點) 大盤=20000、個股=100
  // d[18] (3日前) 個股停牌缺這一根 K 棒（因此個股陣列只有 20 根，若用倒數 index 會抓錯日期！）
  // d[19] (1日前) 大盤=20500、個股=108
  // d[20] (今日)   大盤=20400 (5日 +2.0%, 20日 +2.0%)、個股=110 (5日 +10.0%, 20日 +37.5%)
  // 正確按日期對齊：RS5 = +10.0 - (+2.0) = +8.0；RS20 = +37.5 - (+2.0) = +35.5
  const bench21 = [];
  const stockHaltedMid = [];
  for (let i = 0; i < 21; i++) {
    const dKey = `2026/11/${String(i + 1).padStart(2, "0")}`;
    const bClose = i === 0 ? 20000 : i === 15 ? 20000 : i === 19 ? 20500 : i === 20 ? 20400 : 19500;
    bench21.push([dKey, bClose, bClose, bClose, bClose, 100000]);
    if (i === 18) continue; // 個股在 d[18] 停牌缺日
    const sClose = i === 0 ? 80 : i === 15 ? 100 : i === 19 ? 108 : i === 20 ? 110 : 70; // 其他日設 70，若誤用 index 會算出完全不同的值
    stockHaltedMid.push([dKey, sClose, sClose, sClose, sClose, 1000]);
  }
  const rsAligned = ctx.computeRS_(stockHaltedMid, bench21);
  assert.ok(Math.abs(rsAligned.rs5d - 8.0) < 1e-6, `停牌缺日中段仍應對齊 d[15] 算出 RS5=+8.0，實際=${rsAligned.rs5d}`);
  assert.ok(Math.abs(rsAligned.rs20d - 35.5) < 1e-6, `停牌缺日中段仍應對齊 d[0] 算出 RS20=+35.5，實際=${rsAligned.rs20d}`);

  // 若個股剛好在 5 日前起點日 d[15] 停牌缺日：5 日 RS 標示「不可用」，20 日 RS 仍正常為 +35.5
  const stockMissingD5 = stockHaltedMid.filter((b) => b[0] !== "2026/11/16");
  const rsMiss5 = ctx.computeRS_(stockMissingD5, bench21);
  assert.equal(rsMiss5.rs5d, null);
  assert.ok(Math.abs(rsMiss5.rs20d - 35.5) < 1e-6);
  assert.ok(rsMiss5.label.includes("5日 不可用 / 20日 +35.5"));

  // 若 5 日與 20 日起點皆缺日：整體標示「不可用」
  const stockMissingBoth = stockMissingD5.filter((b) => b[0] !== "2026/11/01");
  const rsMissBoth = ctx.computeRS_(stockMissingBoth, bench21);
  assert.equal(rsMissBoth.label, "不可用");

  // --- #1, #3, #4, #6：全失敗仍重跑與通知、錯誤分類、Telegram 逐筆過濾、重試觸發器建立失敗/通知忙碌/ID 精確刪除、成功與過期分開計數 ---
  let mode2330 = "http500";
  let mode2382 = "empty";
  let mode3008 = "throw";
  let trigCreateShouldFail = false;
  let notifyWriteShouldBusy = false;
  let tgReceivedItems = null;

  const listRowValid2330 = new Array(30).fill("");
  listRowValid2330[10] = "2330";
  listRowValid2330[11] = "2330";
  listRowValid2330[14] = "2026/12/02 13:35:00";
  listRowValid2330[16] = "12/02 13:35";
  listRowValid2330[17] = "上市";
  listRowValid2330[18] = 568;
  listRowValid2330[21] = 565;
  listRowValid2330[22] = 570;
  listRowValid2330[23] = 564;
  listRowValid2330[27] = 2800;

  // 即使大盤走勢分頁有今日數據，D-a 規定大盤也不得被補值
  const marketRows = [
    ["", "", "", "", "", "", "", "", "", "", "更新時間：", "12/02 13:35:00"],
    ["現點: 23000", "漲跌: +100", "幅度: +0.4%", "金額: 3500億", "", "現點: 260", "漲跌: +2", "幅度: +0.8%", "金額: 900億", "", "", ""],
    ["昨收: 22900", "開盤: 22950", "最高: 23050", "最低: 22920", "", "昨收: 258", "開盤: 259", "最高: 261", "最低: 258", "", "", ""],
  ];

  const tdays130 = ctx.alertTradingDays_("2026/12/01", 130).slice().reverse();
  const yestBars130 = tdays130.map((d, i) => [d.replace(/\//g, ""), 500 + i * 0.5, 502 + i * 0.5, 498 + i * 0.5, 501 + i * 0.5, 1500]);

  const {
    ctx: ctxS12b,
    sheetMap: smS12b,
    triggers: trigS12b,
    propsStore: propsS12b,
  } = loadBackend({
    sheets: {
      大盤走勢: marketRows,
      list: [new Array(30).fill("表頭"), listRowValid2330],
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 500000, 1000, 500, 568, 68000, 0.136],
      ],
      觀察清單: [
        ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
        ["2382", "廣達", "2026/11/10", "AI", "AI", 300, "", "Y"],
        ["3008", "大立光", "2026/11/15", "光學", "光學", 2500, "", "Y"],
      ],
      技術體檢: [
        ctx.DIAGNOSIS_HEADERS,
        ["'2330", "台積電", "持股", "上市", "2026/12/01", 560, "+1.00%", 2000, 555, 550, 545, 530, "多頭排列", "-", "-", "1.0%", "+2.0%", 2000, 1800, "1.0x", "-", "-", "K60/D55", "-", 5, "-", "-", "-", "不可用", "立1", "無", "立線", "545", "2.6%", "2026/12/01 14:45:00", "旺得富日K"],
      ],
    },
    fetch: (url) => {
      if (url.includes("2330") && mode2330 === "http500") {
        return { getResponseCode: () => 500, getContentText: () => "" };
      }
      if (url.includes("2382") && mode2382 === "empty") {
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ chart: { data: [{ DataPrice: [] }] } }) };
      }
      if (url.includes("3008") && mode3008 === "throw") {
        return { getResponseCode: () => 503, getContentText: () => "" };
      }
      return {
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({
            chart: { data: [{ _ItemName: ["日期", "開", "高", "低", "收", "量"], DataPrice: yestBars130 }] },
          }),
      };
    },
  });

  // 先建立其他排程的觸發器（14:45 主觸發器、每分鐘報價觸發器），以及一個非本輪記錄的觸發器，驗證絕對不會被誤刪
  const mainTrig = ctxS12b.ScriptApp.newTrigger("runDailyTechnicalDiagnosis").timeBased().atHour(14).nearMinute(45).everyDays(1).create();
  const minTrig = ctxS12b.ScriptApp.newTrigger("updateStockWatchlist").timeBased().everyMinutes(1).create();
  const foreignRetryTrig = ctxS12b.ScriptApp.newTrigger("runDailyTechnicalDiagnosisRetry").timeBased().after(999999).create();
  assert.equal(trigS12b.length, 3);

  // 攔截 newTrigger 與 writeIntelPart_ 以測試建立失敗與通知忙碌
  const origNewTrigger = ctxS12b.ScriptApp.newTrigger.bind(ctxS12b.ScriptApp);
  ctxS12b.ScriptApp.newTrigger = (handlerName) => {
    const b = origNewTrigger(handlerName);
    const origCreate = b.create.bind(b);
    b.create = () => {
      if (trigCreateShouldFail) throw new Error("Simulated trigger quota error");
      return origCreate();
    };
    return b;
  };
  const origWriteIntel = ctxS12b.writeIntelPart_;
  ctxS12b.writeIntelPart_ = (part, date, session, items, ep) => {
    if (notifyWriteShouldBusy) return { ok: false, error: "busy" };
    return origWriteIntel(part, date, session, items, ep);
  };
  ctxS12b.sendTelegramDiagnosisSummary_ = (items, tKey) => {
    tgReceivedItems = { items: items.slice(), tKey };
    return { ok: true };
  };

  const t1445 = new Date("2026-12-02T14:45:00+08:00");

  // (a) 測試觸發器建立失敗時：不增加 retryCount (維持 0)，保留原表
  trigCreateShouldFail = true;
  const failTrigRun = ctxS12b.runDailyTechnicalDiagnosis(false, t1445);
  assert.equal(failTrigRun.ok, false);
  assert.equal(failTrigRun.error, "all_targets_failed");
  assert.equal(failTrigRun.retryScheduled, false);
  assert.equal(failTrigRun.retryCount, 0, "觸發器建立失敗時不得增加計數");
  assert.ok(failTrigRun.networkFailed.some((x) => x.startsWith("2330(")), "應分別記錄網路失敗");
  assert.ok(failTrigRun.emptyDataFailed.some((x) => x.startsWith("2382(")), "應分別記錄空資料失敗");
  assert.equal(smS12b["技術體檢"]._data[1][0], "'2330", "全部個股失敗時必須保留原工作表的個股列不清空");
  assert.equal(smS12b["技術體檢"]._data.length, 4, "原表頭 1 列 + 原個股 1 列 + 更新之大盤 2 列 = 4 列");

  // (b) 觸發器建立恢復正常：雖全部目標失敗 (all_targets_failed)，鎖釋放後仍安排第 1 次重跑 (retryCount = 1)
  trigCreateShouldFail = false;
  const allFailRetry1 = ctxS12b.runDailyTechnicalDiagnosis(false, t1445);
  assert.equal(allFailRetry1.ok, false);
  assert.equal(allFailRetry1.error, "all_targets_failed");
  assert.equal(allFailRetry1.retryScheduled, true, "全部目標失敗時仍須安排 30 分鐘後重跑");
  assert.equal(allFailRetry1.retryCount, 1);
  assert.equal(trigS12b.length, 4, "3 個既有觸發器 + 1 個新記錄的 retry 觸發器");
  const recordedState1 = JSON.parse(propsS12b.DIAG_RETRY_STATE);
  assert.equal(recordedState1.triggerIds.length, 1);
  const firstRetryTrigId = recordedState1.triggerIds[0];

  // (c) 第 1 次重跑執行：僅刪除記錄的 firstRetryTrigId，不刪 mainTrig / minTrig / foreignRetryTrig，並安排第 2 次重跑 (retryCount = 2)
  const allFailRetry2 = ctxS12b.runDailyTechnicalDiagnosisRetry(new Date("2026-12-02T15:15:00+08:00"));
  assert.equal(allFailRetry2.ok, false);
  assert.equal(allFailRetry2.retryScheduled, true);
  assert.equal(allFailRetry2.retryCount, 2);
  assert.ok(!trigS12b.some((t) => t.getUniqueId() === firstRetryTrigId), "已記錄之第 1 個 retry 觸發器應被刪除");
  assert.ok(trigS12b.includes(mainTrig) && trigS12b.includes(minTrig) && trigS12b.includes(foreignRetryTrig), "其他觸發器絕不可被誤刪");

  // (d) 第 2 次重跑執行（達上限 2 次），先模擬 writeIntelPart_ 回傳 busy (ok: false) -> retryNotified 必須為 false 且不標記已通知
  notifyWriteShouldBusy = true;
  const allFailAfter2Busy = ctxS12b.runDailyTechnicalDiagnosisRetry(new Date("2026-12-02T15:45:00+08:00"));
  assert.equal(allFailAfter2Busy.retryScheduled, false);
  assert.equal(allFailAfter2Busy.retryCount, 2);
  assert.equal(allFailAfter2Busy.retryNotified, false, "writeIntelPart_ 失敗時不得標記為已通知");
  assert.equal(JSON.parse(propsS12b.DIAG_RETRY_STATE).notified, false);
  assert.equal(trigS12b.length, 3, "第 2 個已記錄的 retry 觸發器已被刪除，僅剩 3 個既有觸發器");

  // 接著通知鎖釋放恢復正常：再次呼叫時補送【通知】成功，notified 變為 true
  notifyWriteShouldBusy = false;
  const allFailAfter2Ok = ctxS12b.runDailyTechnicalDiagnosisRetry(new Date("2026-12-02T15:50:00+08:00"));
  assert.equal(allFailAfter2Ok.retryNotified, true, "writeIntelPart_ 回傳 ok:true 後應標記已通知");
  assert.equal(JSON.parse(propsS12b.DIAG_RETRY_STATE).notified, true);

  // (e) 測試混合今日資料與昨日過期資料時：
  // - 2330 恢復抓到昨日 K 棒並由 list 補出今日 K 棒 (freshCount = 1)
  // - 2382 恢復抓到昨日 K 棒但不在 list 中無法補值 -> 標示過期並計入 staleCount (staleCount = 1)，不得算進 freshCount
  // - 3008 仍抓失敗且無舊列 -> 計入 noDataCount (noDataCount = 1)
  // - D-a：大盤走勢分頁雖有 13:35 資料，TSE000 仍不補值，故 2330 的 RS 仍為「不可用」
  // - #3：Telegram 發送只收到今日的 [2330]，絕不包含過期的 2382
  mode2330 = "ok";
  mode2382 = "ok";
  tgReceivedItems = null;
  const mixedRun = ctxS12b.runDailyTechnicalDiagnosis(true, new Date("2026-12-02T16:00:00+08:00"));
  assert.equal(mixedRun.ok, true);
  assert.equal(mixedRun.freshCount, 1, "僅 2330 為當日成功");
  assert.equal(mixedRun.count, 1, "count 應等於 freshCount，不含舊資料列");
  assert.equal(mixedRun.staleCount, 1, "2382 只有舊 K 棒，應計入 staleCount");
  assert.equal(mixedRun.noDataCount, 1, "3008 無 K 棒且無舊列，應計入 noDataCount");
  assert.equal(mixedRun.telegramEligible, true);
  assert.equal(mixedRun.telegramSentCount, 1);
  assert.ok(tgReceivedItems, "應呼叫 Telegram 發送函式");
  assert.equal(tgReceivedItems.items.length, 1, "Telegram 實際收到的項目只能有今日的 1 檔");
  assert.equal(tgReceivedItems.items[0].code, "2330");
  assert.equal(tgReceivedItems.items[0].date, "2026/12/02");

  const mixedApi = ctxS12b.getMobileWatchlistData(true, "", "1");
  assert.equal(mixedApi.diagnosis.holdings["2330"].rsText, "不可用", "D-a：大盤不做盤中補值，旺得富無今日指數 K 棒時 RS 一律不可用");
  assert.ok(mixedApi.diagnosis.watchlist["2382"].updatedAt.includes("資料過期（原資料日 2026/12/01）"), "#6：舊 K 棒算出的列必須標示資料過期");
  assert.equal(mixedApi.diagnosis.watchlist["2382"].barSource, "資料未更新");

  // 若全部都只有昨日過期資料 (將 2330 的 list 報價改為昨日，使其無法補值)：freshCount=0, staleCount=2, ok=false, Telegram 不發送
  smS12b["list"]._data[1][14] = "2026/12/01 13:35:00";
  tgReceivedItems = null;
  const allStaleRun = ctxS12b.runDailyTechnicalDiagnosis(true, new Date("2026-12-02T16:05:00+08:00"));
  assert.equal(allStaleRun.ok, false, "#6：全部皆為舊資料無當日成功時 ok 應為 false");
  assert.equal(allStaleRun.error, "no_fresh_data");
  assert.equal(allStaleRun.freshCount, 0);
  assert.equal(allStaleRun.staleCount, 2);
  assert.equal(allStaleRun.telegramEligible, false);
  assert.equal(tgReceivedItems, null, "#3：全部過期時不得呼叫 Telegram 發送");

  // --- #7：補強測試：13:49 vs 13:50 快取邊界、有效今日快取時手動仍傳 forceRefresh:true 重抓、補值後 MA20 與 KD 手算對照 ---
  const { ctx: ctxCache, cacheStore: csBound, getFetchCalls: getCallsBound } = loadBackend({
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 500000, 1000, 500, 568, 68000, 0.136],
      ],
    },
    fetch: () => ({
      getResponseCode: () => 200,
      getContentText: () =>
        JSON.stringify({
          chart: { data: [{ _ItemName: ["日期", "開", "高", "低", "收", "量"], DataPrice: yestBars130 }] },
        }),
    }),
  });

  // (1) 13:49 邊界 (_pre)：即使最新 K 棒是昨天 (2026/12/01)，仍寫入 _pre 快取且第 2 次呼叫命中快取
  const t1349 = new Date("2026-12-02T13:49:00+08:00");
  ctxCache.fetchOhlcvFor_(["2330"], { now: t1349 });
  assert.ok(csBound["OHLCV_2330_20261202_pre"], "13:49 屬於 _pre，應寫入 _pre 快取");
  const callsAt1349 = getCallsBound();
  ctxCache.fetchOhlcvFor_(["2330"], { now: t1349 });
  assert.equal(getCallsBound(), callsAt1349, "13:49 第二次呼叫應命中 _pre 快取");

  // (2) 13:50 邊界 (_post)：最新 K 棒是昨天時，不寫入 _post 快取；若 _post 快取內已有舊資料，讀取時亦忽略並重抓
  const t1350 = new Date("2026-12-02T13:50:00+08:00");
  ctxCache.fetchOhlcvFor_(["2330"], { now: t1350 });
  assert.equal(csBound["OHLCV_2330_20261202_post"], undefined, "13:50 起最新棒非今天不得寫入 _post 快取");
  csBound["OHLCV_2330_20261202_post"] = JSON.stringify({ cap: 360, bars: prevBars });
  const callsBeforeStaleRead = getCallsBound();
  ctxCache.fetchOhlcvFor_(["2330"], { now: t1350 });
  assert.ok(getCallsBound() > callsBeforeStaleRead, "13:50 後讀到非今日的舊 _post 快取必須忽略並重抓");

  // (3) 當 _post 快取已有「今天 (2026/12/02) 的有效快取」時：自動路徑命中快取；手動執行仍帶 forceRefresh:true 重新抓
  const validTodayBars130 = yestBars130.map((b) => [
    `${b[0].slice(0, 4)}/${b[0].slice(4, 6)}/${b[0].slice(6, 8)}`,
    b[1],
    b[2],
    b[3],
    b[4],
    b[5],
  ]).concat([["2026/12/02", 565, 570, 564, 568, 2800]]);
  csBound["OHLCV_2330_20261202_post"] = JSON.stringify({ cap: 360, bars: validTodayBars130 });
  csBound["OHLCV_TSE000_20261202_post"] = JSON.stringify({ cap: 360, bars: validTodayBars130 });
  csBound["OHLCV_OTC000_20261202_post"] = JSON.stringify({ cap: 360, bars: validTodayBars130 });

  const callsBeforeAutoHit = getCallsBound();
  ctxCache.fetchOhlcvFor_(["2330"], { now: t1350 });
  assert.equal(getCallsBound(), callsBeforeAutoHit, "自動執行遇到今日有效快取應直接命中");

  let observedForceRefresh = null;
  const origFetchOhlcv = ctxCache.fetchOhlcvFor_;
  ctxCache.fetchOhlcvFor_ = function (codes, opts) {
    observedForceRefresh = opts && opts.forceRefresh;
    return origFetchOhlcv(codes, opts);
  };
  const callsBeforeManualValidCache = getCallsBound();
  ctxCache.runDailyTechnicalDiagnosisManual(t1350);
  assert.equal(observedForceRefresh, true, "runDailyTechnicalDiagnosisManual 呼叫 fetchOhlcvFor_ 必須傳入 forceRefresh: true");
  assert.ok(getCallsBound() > callsBeforeManualValidCache, "即使有今日有效快取，手動執行仍必須重新發送請求抓取");

  // (4) 補值之後的 MA20、KD(9,3,3) 手算對照：
  // 構造前 19 個交易日 (結束於 2026/12/01)：收盤皆為 100，高 110、低 90 => 每日 RSV = (100-90)/(110-90)*100 = 50 => K=50, D=50
  // 今日 (2026/12/02) 由盤中報價補值：開 102、高 120、低 100、收 119、量 2500
  // - 補值後共 20 根：MA20 = (19 * 100 + 119) / 20 = 2019 / 20 = 100.95
  // - 補值後近 9 日最高 H9 = 120、最低 L9 = 90、收 C = 119 => RSV = (119 - 90) / (120 - 90) * 100 = 29 / 30 * 100 = 96.666667
  // - K = 50 * (2/3) + (290/3) * (1/3) = 100/3 + 290/9 = 590 / 9 = 65.555556
  // - D = 50 * (2/3) + (590/9) * (1/3) = 100/3 + 590/27 = 1490 / 27 = 55.185185
  const tdays19 = ctx.alertTradingDays_("2026/12/01", 19).slice().reverse();
  const preSyn19 = tdays19.map((d) => [d, 100, 110, 90, 100, 1000]);
  const synHand = ctx.synthesizeTodayBar_(
    preSyn19,
    {
      updateTime: "2026/12/02 13:35:00",
      dataTime: "12/02 13:35",
      open: 102,
      high: 120,
      low: 100,
      close: 119,
      volume: 2500,
    },
    "2026/12/02"
  );
  assert.equal(synHand.synthesized, true);
  const diagHand = ctx.computeStockDiagnosis_("2330", { name: "台積電", barSource: synHand.barSource }, synHand.bars, []);
  assert.ok(Math.abs(diagHand.ma.ma20 - 100.95) < 1e-6, `補值後 MA20 應為 100.95，實際=${diagHand.ma.ma20}`);
  assert.ok(Math.abs(diagHand.kd.rsv - 290 / 3) < 1e-6);
  assert.ok(Math.abs(diagHand.kd.k - 590 / 9) < 1e-6, `補值後 K 應為 590/9 (65.56)，實際=${diagHand.kd.k}`);
  assert.ok(Math.abs(diagHand.kd.d - 1490 / 27) < 1e-6, `補值後 D 應為 1490/27 (55.19)，實際=${diagHand.kd.d}`);

  // --- #8：summaryText 量的門檻只附在「立勢」入場價後面；無入場價或僅「立線」入場價時不顯示「（量 ≥ N 張）」 ---
  // (1) 無入場價時 (nearestEntry.available === false)：不顯示（量 ≥ N 張）
  const noEntryBars = preSyn19.concat([["2026/12/02", 120, 120, 120, 120, 1000]]); // 今日收 120 已高於立線門檻且無波段高點
  const ndNoEntryPrice = ctx.computeNextDayLevels_(noEntryBars, null, { code: "2330" });
  assert.equal(ndNoEntryPrice.nearestEntry.available, false);
  assert.ok(ndNoEntryPrice.standVolRequired > 0);
  assert.ok(!ndNoEntryPrice.summaryText.includes("量 ≥"), `無入場價時 summaryText 不得顯示量門檻：${ndNoEntryPrice.summaryText}`);

  // (2) 有入場價但為「立線」（requiresMomentumVol === false）：不顯示（量 ≥ N 張）
  const standMaOnlyBars = preSyn19.concat([["2026/12/02", 95, 96, 94, 95, 1000]]); // 今日收 95 < MA20(100)，且無波段高點，最近入場價為立線價 100.5
  const ndStandMaOnly = ctx.computeNextDayLevels_(standMaOnlyBars, null, { code: "2330" });
  assert.equal(ndStandMaOnly.nearestEntry.available, true);
  assert.equal(ndStandMaOnly.nearestEntry.reason, "立線");
  assert.equal(ndStandMaOnly.nearestEntry.requiresMomentumVol, false);
  assert.ok(!ndStandMaOnly.summaryText.includes("量 ≥"), `入場價為立線時 summaryText 不得附量門檻：${ndStandMaOnly.summaryText}`);

  // (3) 入場價為「立勢」（requiresMomentumVol === true）：必須顯示（量 ≥ N 張）
  const standMomBars = preSyn19.map((b) => b.slice());
  standMomBars[10] = [standMomBars[10][0], 100, 115, 90, 100, 1000]; // 已確認波段高點 115 (> 鄰近 110)
  standMomBars.push(["2026/12/02", 110, 113, 108, 112, 1000]); // 今日收 112 > 立線門檻(~100.6)，故唯一高於收盤之入場候選為立勢價 115.5 (在漲停 123 內)
  const ndStandMom = ctx.computeNextDayLevels_(standMomBars, null, { code: "2330" });
  assert.equal(ndStandMom.nearestEntry.available, true);
  assert.equal(ndStandMom.nearestEntry.reason, "立勢");
  assert.equal(ndStandMom.nearestEntry.requiresMomentumVol, true);
  assert.ok(ndStandMom.summaryText.includes("（量 ≥ "), `入場價為立勢時 summaryText 應附量門檻：${ndStandMom.summaryText}`);
});

test("s13b 2-7 修正：既有工作表尾端補欄位標題、JSON 不截斷往返驗證、缺量立勢不可用、漲跌停雙側檢查、同價多條件/回復/無波段點/MA20未滿3日/U5舊索引0~4", () => {
  const { ctx } = loadBackend();
  const fullDiagHeaders = Array.from(ctx.DIAGNOSIS_HEADERS);
  assert.equal(fullDiagHeaders.length, 48);

  // =========================================================================
  // 1. 既有工作表補欄位標題（阻擋）：35 欄、36 欄、45 欄、已升級 48 欄、重複執行、舊欄與舊資料不變
  //    同時檢查 setupRawNewsSheet、setupThemeMappingSheet、setupWatchlistSheet
  // =========================================================================
  const headers35 = fullDiagHeaders.slice(0, 35);
  const headers36 = fullDiagHeaders.slice(0, 36);
  const sampleData35 = headers35.map((_, i) => (i === 0 ? "'2330" : i === 1 ? "台積電" : i === 4 ? "2026/12/01" : `val_${i}`));
  const sampleData36 = sampleData35.concat(["旺得富日K"]);

  const { ctx: ctxUpg35, sheetMap: sheets35 } = loadBackend({
    sheets: {
      技術體檢: [headers35, sampleData35.slice()],
      題材對照: [Array.from(ctx.THEME_HEADERS).slice(0, 5), ["'2330", "台積電", "上市", "半導體業", "AI"]],
      消息原始: [Array.from(ctx.RAW_NEWS_HEADERS).slice(0, 5), ["2026/12/01", "'2330", "", "標題", "https://example.com"]],
      觀察清單: [Array.from(ctx.WATCHLIST_HEADERS).slice(0, 5), ["2330", "台積電", "2026/11/01", "理由", "AI"]],
    },
  });
  const ss35 = ctxUpg35.SpreadsheetApp.getActiveSpreadsheet();

  // (1a) 既有 35 欄技術體檢表升級至 48 欄
  assert.equal(sheets35["技術體檢"].getMaxColumns(), 35);
  ctxUpg35.alertGetSheet_(ss35, "技術體檢", ctxUpg35.DIAGNOSIS_HEADERS);
  assert.equal(sheets35["技術體檢"].getMaxColumns(), 48, "既有 35 欄表應自動擴充欄數至 48 欄");
  assert.deepEqual(sheets35["技術體檢"]._data[0], fullDiagHeaders, "尾端缺少的 K棒來源、9 個明日欄位、有效背離(參考)與 s36 兩欄應完整補齊");
  assert.deepEqual(
    sheets35["技術體檢"]._data[1].slice(0, 35),
    sampleData35,
    "第 2 列舊資料與前 35 欄位置完全不可更動"
  );

  // (1b) 既有 36 欄技術體檢表升級至 48 欄，且重複執行不變
  const { ctx: ctxUpg36, sheetMap: sheets36 } = loadBackend({
    sheets: {
      技術體檢: [headers36, sampleData36.slice()],
    },
  });
  const ss36 = ctxUpg36.SpreadsheetApp.getActiveSpreadsheet();
  assert.equal(sheets36["技術體檢"].getMaxColumns(), 36);
  ctxUpg36.alertGetSheet_(ss36, "技術體檢", ctxUpg36.DIAGNOSIS_HEADERS);
  assert.equal(sheets36["技術體檢"].getMaxColumns(), 48, "既有 36 欄表應自動擴充欄數至 48 欄");
  assert.deepEqual(sheets36["技術體檢"]._data[0], fullDiagHeaders, "尾端欄位標題應完整補齊");
  assert.deepEqual(sheets36["技術體檢"]._data[1].slice(0, 36), sampleData36, "既有 36 欄舊資料保持不變");

  // (1c) 已升級 48 欄的表重複執行為冪等 no-op
  ctxUpg36.alertGetSheet_(ss36, "技術體檢", ctxUpg36.DIAGNOSIS_HEADERS);
  ctxUpg36.alertGetSheet_(ss36, "技術體檢", ctxUpg36.DIAGNOSIS_HEADERS);
  assert.equal(sheets36["技術體檢"].getMaxColumns(), 48);
  assert.deepEqual(sheets36["技術體檢"]._data[0], fullDiagHeaders);
  assert.deepEqual(sheets36["技術體檢"]._data[1].slice(0, 36), sampleData36);

  // (1d) setupThemeMappingSheet、setupRawNewsSheet、setupWatchlistSheet 同樣可重入補齊尾端缺少標題與欄數
  ctxUpg35.setupThemeMappingSheet();
  assert.equal(sheets35["題材對照"].getMaxColumns(), ctx.THEME_HEADERS.length);
  assert.deepEqual(sheets35["題材對照"]._data[0], Array.from(ctx.THEME_HEADERS));
  assert.deepEqual(sheets35["題材對照"]._data[1].slice(0, 5), ["'2330", "台積電", "上市", "半導體業", "AI"]);

  ctxUpg35.setupRawNewsSheet();
  assert.equal(sheets35["消息原始"].getMaxColumns(), ctx.RAW_NEWS_HEADERS.length);
  assert.deepEqual(sheets35["消息原始"]._data[0], Array.from(ctx.RAW_NEWS_HEADERS));
  assert.deepEqual(sheets35["消息原始"]._data[1].slice(0, 5), ["2026/12/01", "'2330", "", "標題", "https://example.com"]);

  ctxUpg35.setupWatchlistSheet();
  assert.equal(sheets35["觀察清單"].getMaxColumns(), ctx.WATCHLIST_HEADERS.length);
  assert.deepEqual(sheets35["觀察清單"]._data[0], Array.from(ctx.WATCHLIST_HEADERS));
  assert.deepEqual(sheets35["觀察清單"]._data[1].slice(0, 5), ["2330", "台積電", "2026/11/01", "理由", "AI"]);

  // =========================================================================
  // 2. 明日關鍵價JSON 不可截斷：最大長度 <= 4000、夾帶外部異常文字時退掉次要欄位而非截斷、往返解析一致
  // =========================================================================
  const baseBars = [];
  for (let i = 0; i < 25; i++) {
    baseBars.push([`2026/11/${String(i + 1).padStart(2, "0")}`, 100, 102, 98, 100, 200]);
  }
  baseBars[8] = ["2026/11/09", 99, 100, 94, 100, 200];  // 波段低點 94
  baseBars[13] = ["2026/11/14", 100, 105, 99, 100, 200]; // 波段高點 105
  baseBars[24] = ["2026/11/25", 100, 103, 97, 100, 500]; // 今日收 100

  const diagNormal = ctx.computeStockDiagnosis_("2330", { name: "台積電", entryPrice: 95 }, baseBars, baseBars);
  const rowNormal = ctx.diagnosisToSheetRow_(diagNormal, "2026/12/02 14:45:00");
  const jsonNormal = rowNormal[44];
  assert.ok(typeof jsonNormal === "string" && jsonNormal.startsWith("{") && jsonNormal.endsWith("}"));
  assert.ok(jsonNormal.length <= 4000, `正常序列化長度應 <= 4000，實際=${jsonNormal.length}`);
  const parsedNormal = JSON.parse(jsonNormal);
  assert.equal(parsedNormal.maxVolBar, undefined, "不應包含肥大的內部暫存欄位");
  assert.equal(parsedNormal.nearestExit.price, diagNormal.nextDay.nearestExit.price);
  assert.equal(parsedNormal.nearestEntry.price, diagNormal.nextDay.nearestEntry.price);
  assert.equal(parsedNormal.standVolRequired, diagNormal.nextDay.standVolRequired);
  assert.equal(parsedNormal.summaryText, diagNormal.nextDay.summaryText);

  // 夾帶外部異常超長文字（例如 1,500 字元異常字串在各細項與 reason 中，總長遠超 4,000）
  const hugeStr = "=HYPERLINK(\"https://evil.example\")" + "異".repeat(1500);
  const mutatedNd = JSON.parse(JSON.stringify(diagNormal.nextDay));
  mutatedNd.breakMa.text = hugeStr;
  mutatedNd.standMa.text = hugeStr;
  mutatedNd.breakVolLow.text = hugeStr;
  mutatedNd.breakPivotLow.text = hugeStr;
  mutatedNd.standMomentum.text = hugeStr;
  mutatedNd.nearestExit.text = hugeStr;
  mutatedNd.nearestEntry.text = hugeStr;
  mutatedNd.nearestExit.reason = hugeStr;
  mutatedNd.nearestEntry.reason = hugeStr;
  mutatedNd.summaryText = hugeStr;

  const diagAbnormal = Object.assign({}, diagNormal, { nextDay: mutatedNd });
  const rowAbnormal = ctx.diagnosisToSheetRow_(diagAbnormal, "2026/12/02 14:45:00");
  const jsonAbnormal = rowAbnormal[44];
  assert.ok(jsonAbnormal.length > 0 && jsonAbnormal.length <= 4000, `異常長文字下 JSON 長度仍須 <= 4000，實際=${jsonAbnormal.length}`);
  assert.ok(jsonAbnormal.startsWith("{") && jsonAbnormal.endsWith("}"), "JSON 絕不可被字串截斷");
  const parsedAbnormal = JSON.parse(jsonAbnormal); // 不可拋出 SyntaxError
  assert.equal(parsedAbnormal.isConditional, true);
  assert.equal(parsedAbnormal.nearestExit.price, diagNormal.nextDay.nearestExit.price);
  assert.equal(parsedAbnormal.nearestEntry.price, diagNormal.nextDay.nearestEntry.price);
  assert.equal(parsedAbnormal.standVolRequired, diagNormal.nextDay.standVolRequired);

  // 往返驗證：寫入技術體檢工作表後由 readDiagnosisForApi_ 讀回，結構與單項文字皆一致可用
  const rowAbnormal2317 = rowAbnormal.slice();
  rowAbnormal2317[0] = "'2317";
  const { ctx: ctxRoundTrip } = loadBackend({
    sheets: {
      技術體檢: [fullDiagHeaders, rowNormal, rowAbnormal2317],
    },
  });
  const apiRes = ctxRoundTrip.readDiagnosisForApi_(
    ctxRoundTrip.SpreadsheetApp.getActiveSpreadsheet(),
    [{ code: "2330" }, { code: "2317" }],
    []
  );
  const rt2330 = apiRes.holdings["2330"].nextDay;
  assert.equal(rt2330.nearestExit.price, diagNormal.nextDay.nearestExit.price);
  assert.equal(rt2330.nearestEntry.price, diagNormal.nextDay.nearestEntry.price);
  assert.equal(rt2330.breakMa.triggerPrice, diagNormal.nextDay.breakMa.triggerPrice);
  assert.equal(rt2330.standVolRequired, diagNormal.nextDay.standVolRequired);
  assert.equal(rt2330.summaryText, diagNormal.nextDay.summaryText);

  const rt2317 = apiRes.holdings["2317"].nextDay;
  assert.equal(rt2317.nearestExit.price, diagNormal.nextDay.nearestExit.price);
  assert.equal(rt2317.nearestEntry.price, diagNormal.nextDay.nearestEntry.price);
  assert.ok(rt2317.breakMa.text && rt2317.breakMa.text.length > 0, "次要文字退掉時應從第 37~43 欄自動補回");

  // =========================================================================
  // 3. 量缺資料時立勢不可用：缺量 (null / 空字串)、0 量、非數字、歷史太短 (< 4 根)
  // =========================================================================
  // 構造只有立勢候選（今日收 104 > 立線門檻 ~100.2，波段高點 105 => 立勢價 105.5）的 K 棒
  const makeMomCandidateBars = () => {
    const b = baseBars.map((r) => r.slice());
    b[24] = ["2026/11/25", 103, 104.5, 102, 104, 200];
    return b;
  };

  // (3a) 缺量：null 與 空字串 ""（絕不可被 Number() 轉成 0）
  for (const missingVal of [null, "", "   ", undefined]) {
    const bMiss = makeMomCandidateBars();
    bMiss[23][5] = missingVal;
    const ndMiss = ctx.computeNextDayLevels_(bMiss, null, { code: "2330" });
    assert.equal(ndMiss.standVolRequired, null, `量=${JSON.stringify(missingVal)} 時 standVolRequired 應為 null`);
    assert.equal(ndMiss.standMomentum.available, false, `量=${JSON.stringify(missingVal)} 時立勢不可用`);
    assert.ok(ndMiss.standMomentum.text.includes("量資料不足"), `細項應標示量資料不足：${ndMiss.standMomentum.text}`);
    assert.ok(ndMiss.standVolText.includes("量資料不足"), `standVolText 應標示量資料不足：${ndMiss.standVolText}`);
    assert.equal(ndMiss.nearestEntry.available, false, "缺量時立勢不可被選為 nearestEntry");
  }

  // (3b) 非數字："abc"、"-"、NaN、boolean
  for (const badVal of ["abc", "-", NaN, true, false]) {
    const bBad = makeMomCandidateBars();
    bBad[24][5] = badVal;
    const ndBad = ctx.computeNextDayLevels_(bBad, null, { code: "2330" });
    assert.equal(ndBad.standVolRequired, null, `量=${String(badVal)} 時 standVolRequired 應為 null`);
    assert.equal(ndBad.standMomentum.available, false);
    assert.ok(ndBad.standMomentum.text.includes("量資料不足"));
    assert.equal(ndBad.nearestEntry.available, false);
  }

  // (3c) 歷史太短 (< 4 根，但透過傳入 pivots 模擬有波段高點)
  const short3Bars = [
    ["2026/11/23", 100, 101, 99, 100, 200],
    ["2026/11/24", 100, 101, 99, 100, 200],
    ["2026/11/25", 100, 101, 99, 100, 200],
  ];
  const ndShort3 = ctx.computeNextDayLevels_(
    short3Bars,
    { pivots: { lastHigh: { date: "2026/11/14", high: 105 }, lastLow: null } },
    { code: "2330" }
  );
  assert.equal(ndShort3.standVolRequired, null);
  assert.equal(ndShort3.standMomentum.available, false);
  assert.ok(ndShort3.standMomentum.text.includes("量資料不足"));
  assert.ok(ndShort3.standVolText.includes("量資料不足"));
  assert.equal(ndShort3.nearestEntry.available, false);

  // (3d) 0 量：單日停牌 0 量 (sum4Vol = 300 > 0) 與 4 日皆 0 量 (sum4Vol = 0)
  const bZeroOne = makeMomCandidateBars();
  bZeroOne[21][5] = 100;
  bZeroOne[22][5] = 0; // 真實數值 0
  bZeroOne[23][5] = 100;
  bZeroOne[24][5] = 200;
  const ndZeroOne = ctx.computeNextDayLevels_(bZeroOne, null, { code: "2330" });
  assert.equal(ndZeroOne.sum4Vol, 400);
  assert.equal(ndZeroOne.standVolRequired, 141);
  assert.equal(ndZeroOne.standMomentum.available, true);
  assert.equal(ndZeroOne.nearestEntry.available, true);
  assert.equal(ndZeroOne.nearestEntry.reason, "立勢");

  const bZeroAll = makeMomCandidateBars();
  bZeroAll[21][5] = 0;
  bZeroAll[22][5] = 0;
  bZeroAll[23][5] = 0;
  bZeroAll[24][5] = 0;
  const ndZeroAll = ctx.computeNextDayLevels_(bZeroAll, null, { code: "2330" });
  assert.equal(ndZeroAll.sum4Vol, 0);
  assert.equal(ndZeroAll.standVolRequired, 0);

  // =========================================================================
  // 4. 漲跌停檢查兩側：反方向的單項案例、恰好落在邊界、換算成合法價位後的邊界
  // =========================================================================
  // (4a) 反方向單項案例：
  // 今日收 100（漲停 110、跌停 90）：
  // - 破線價 / 破量低 / 破前低 若高於 110（例如前幾日都在 130，今日暴跌或減資後收 100，使 S19/19 > 110、波段低 125 > 110、最大量低 120 > 110），單項也必須標示 outOfLimit = true！
  // - 立線價 / 立勢價 若低於 90（例如前幾日都在 70，今日收 100，波段高 80 < 90），單項也必須標示 outOfLimit = true！
  const revOutBars = baseBars.map((r) => [r[0], 130, 135, 125, 130, 200]);
  revOutBars[8] = ["2026/11/09", 126, 128, 120, 126, 200];  // 波段低 120 (> 今日漲停 110)
  revOutBars[13] = ["2026/11/14", 82, 85, 78, 80, 200];     // 波段高 85 (< 今日跌停 90)
  revOutBars[19] = ["2026/11/20", 125, 130, 118, 125, 999]; // 最大量低 118 (> 今日漲停 110)
  revOutBars[24] = ["2026/11/25", 100, 102, 98, 100, 200];  // 今日收 100 (漲停 110, 跌停 90)
  const ndRev = ctx.computeNextDayLevels_(
    revOutBars,
    {
      pivots: {
        lastLow: { date: "2026/11/09", low: 120 },
        lastHigh: { date: "2026/11/14", high: 85 },
      },
    },
    { code: "2330" }
  );
  assert.equal(ndRev.breakMa.outOfLimit, true, "破線價高於漲停上界時也必須標示 outOfLimit=true");
  assert.ok(ndRev.breakMa.text.includes("超出漲跌停，明日不會觸發"));
  assert.equal(ndRev.breakVolLow.outOfLimit, true, "破量低價高於漲停上界時也必須標示 outOfLimit=true");
  assert.ok(ndRev.breakVolLow.text.includes("超出漲跌停，明日不會觸發"));
  assert.equal(ndRev.breakPivotLow.outOfLimit, true, "破前低價高於漲停上界時也必須標示 outOfLimit=true");
  assert.ok(ndRev.breakPivotLow.text.includes("超出漲跌停，明日不會觸發"));
  assert.equal(ndRev.standMomentum.outOfLimit, true, "立勢價低於跌停下界時也必須標示 outOfLimit=true");
  assert.ok(ndRev.standMomentum.text.includes("超出漲跌停，明日不會觸發"));

  // 立線價低於跌停下界（前 19 根皆為 70，今日收 100 => S19/19 = 71.58 < 跌停 90）
  const lowMaBars = baseBars.map((r) => [r[0], 70, 72, 68, 70, 200]);
  lowMaBars[24] = ["2026/11/25", 100, 102, 98, 100, 200];
  const ndLowStandMa = ctx.computeNextDayLevels_(lowMaBars, null, { code: "2330" });
  assert.equal(ndLowStandMa.standMa.outOfLimit, true, "立線價低於跌停下界時也必須標示 outOfLimit=true");
  assert.ok(ndLowStandMa.standMa.text.includes("超出漲跌停，明日不會觸發"));

  // (4b) 恰好落在邊界與換算成合法價位後的邊界：
  // 收 100 => 漲停 110.0、跌停 90.0
  // - 波段高 = 109.5 => 嚴格大於之合法價 = 110.0 (恰好等於漲停價 => outOfLimit = false)
  // - 波段高 = 110.0 => 嚴格大於之合法價 = 110.5 (換算後超出漲停價 110.0 => outOfLimit = true)
  // - 波段低 = 90.1  => 嚴格小於之合法價 = 90.0 (恰好等於跌停價 => outOfLimit = false)
  // - 波段低 = 90.0  => 嚴格小於之合法價 = 89.9 (換算後超出跌停價 90.0 => outOfLimit = true)
  const ndExactIn = ctx.computeNextDayLevels_(
    baseBars,
    {
      pivots: {
        lastHigh: { date: "2026/11/14", high: 109.5 },
        lastLow: { date: "2026/11/09", low: 90.1 },
      },
    },
    { code: "2330" }
  );
  assert.equal(ndExactIn.standMomentum.triggerPrice, 110);
  assert.equal(ndExactIn.standMomentum.outOfLimit, false, "觸發價 110 恰好等於漲停價，不應標示超限");
  assert.equal(ndExactIn.breakPivotLow.triggerPrice, 90);
  assert.equal(ndExactIn.breakPivotLow.outOfLimit, false, "觸發價 90 恰好等於跌停價，不應標示超限");

  const ndTickCrossOut = ctx.computeNextDayLevels_(
    baseBars,
    {
      pivots: {
        lastHigh: { date: "2026/11/14", high: 110.0 },
        lastLow: { date: "2026/11/09", low: 90.0 },
      },
    },
    { code: "2330" }
  );
  assert.equal(ndTickCrossOut.standMomentum.triggerPrice, 110.5);
  assert.equal(ndTickCrossOut.standMomentum.outOfLimit, true, "門檻 110.0 換算嚴格大於合法價為 110.5，應標示超出漲停");
  assert.equal(ndTickCrossOut.breakPivotLow.triggerPrice, 89.9);
  assert.equal(ndTickCrossOut.breakPivotLow.outOfLimit, true, "門檻 90.0 換算嚴格小於合法價為 89.9，應標示超出跌停");

  // 非整數 ±10% 跨檔邊界：收 99 => rawLimitUp = 108.9，但 >=100 升降單位為 0.5，合法漲停價 limitUpPrice = 108.5
  // 若門檻 = 108.5 => 嚴格大於合法價 = 109.0 (> 108.5) => outOfLimit = true；若門檻 = 108.0 => 合法價 = 108.5 => outOfLimit = false
  const barsClose99 = baseBars.map((r) => r.slice());
  barsClose99[24] = ["2026/11/25", 99, 100, 98, 99, 200];
  const nd99In = ctx.computeNextDayLevels_(
    barsClose99,
    { pivots: { lastHigh: { date: "2026/11/14", high: 108.0 }, lastLow: null } },
    { code: "2330" }
  );
  assert.equal(nd99In.limitUpPrice, 108.5);
  assert.equal(nd99In.standMomentum.triggerPrice, 108.5);
  assert.equal(nd99In.standMomentum.outOfLimit, false);

  const nd99Out = ctx.computeNextDayLevels_(
    barsClose99,
    { pivots: { lastHigh: { date: "2026/11/14", high: 108.5 }, lastLow: null } },
    { code: "2330" }
  );
  assert.equal(nd99Out.standMomentum.triggerPrice, 109);
  assert.equal(nd99Out.standMomentum.outOfLimit, true);

  // =========================================================================
  // 5. 補測試：(a) 同價多條件、(b) 今天已破明天回復、(c) 沒有波段點、(d) 第 1/2 日收在 MA20 之下、(e) U5 舊索引 0~4
  // =========================================================================
  // (5a) 同一價位同時有多個條件（出場同價 + 入場同價）
  // 構造：S19/19 = 100（破線價 = 99.9）、明日最大量低點 = 100（破量低價 = 99.9）、波段低點 = 100（破前低價 = 99.9）
  // 且 c[t-19] = 103（立線門檻 max(100, 103) = 103 => 立線價 = 103.5）、波段高點 = 103（立勢價 = 103.5）
  // 今日收 101（介於 99.9 與 103.5 之間）
  const tieBars = [];
  for (let i = 0; i < 21; i++) {
    tieBars.push([`2026/11/${String(i + 1).padStart(2, "0")}`, 100, 102, 100, 100, 200]);
  }
  tieBars[1] = ["2026/11/02", 103, 104, 102, 103, 200];  // c[t-19] = 103
  tieBars[18] = ["2026/11/19", 99, 100, 99, 99, 200];    // 調整使 S19 (index 2..20) 總和 = 1900 => S19/19 = 100
  tieBars[19] = ["2026/11/20", 100, 102, 100, 100, 900]; // 最大量 900 張，低點 = 100
  tieBars[20] = ["2026/11/21", 100, 102, 100, 101, 200]; // 今日收 101，且 S19 = 17*100 + 99 + 101 = 1900
  const ndTie = ctx.computeNextDayLevels_(
    tieBars,
    {
      pivots: {
        lastLow: { date: "2026/11/09", low: 100 },
        lastHigh: { date: "2026/11/14", high: 103 },
      },
      signal: { belowMaDays: 2, breakCount: 0, defensePrice: 100, defenseSource: "MA20" },
    },
    { code: "2330" }
  );
  assert.equal(ndTie.nearestExit.price, 99.9);
  assert.equal(ndTie.nearestExit.reason, "破線（第3日成立） + 破量低 + 破前低", "同價出場應合併所有成立條件原因");
  assert.equal(ndTie.nearestExit.toBreakCount, 3);
  assert.equal(ndTie.nearestEntry.price, 103.5);
  assert.equal(ndTie.nearestEntry.reason, "立線 + 立勢", "同價入場應合併立線與立勢");
  assert.equal(ndTie.nearestEntry.requiresMomentumVol, true);
  assert.equal(ndTie.nearestEntry.onlyMomentumVol, false);
  assert.ok(ndTie.nearestEntry.volNote.includes("立線無量門檻；立勢需量 ≥"), `同價入場細項應同時說明立線無量門檻與立勢量門檻：${ndTie.nearestEntry.volNote}`);
  assert.equal(
    ndTie.summaryText,
    "明日 出場 ≤ 99.9／入場 ≥ 103.5（立線無量門檻；立勢需量 ≥ 528 張）",
    "同價同時是立線與立勢時，主列必須明確標示立線無量門檻與立勢需量"
  );

  // (5b) 今天已破、明天回復：
  // 案例：今日收 96.5，今日視窗最大量在 index 0 (21 根前，低點 97)，故今日已破 1（破量低，todayBreakCount = 1）；
  // 但明日 index 0 移出 20 根視窗，明日新最大量低點變為 90，而明日跌破 MA20 (95.9) 時僅為第 1 日 (< 3 日)，故觸發 95.9 時破數由 破 1 降為 無 (0)！
  const recovBars = [];
  for (let i = 0; i < 21; i++) {
    recovBars.push([`2026/11/${String(i + 1).padStart(2, "0")}`, 96, 98, 95, 96, 200]);
  }
  recovBars[0] = ["2026/11/01", 98, 100, 97, 98, 5000];  // 今日視窗最大量 (低點 97 > 今日收 96.5)，明日移出視窗
  recovBars[19] = ["2026/11/20", 96, 98, 90, 96, 800];   // 明日視窗最大量 (低點 90)
  recovBars[20] = ["2026/11/21", 96, 97, 96, 96.5, 200]; // 今日收 96.5 > 今日 MA20 (~96.12，belowMaDays=0)
  const ndRecov = ctx.computeNextDayLevels_(recovBars, { pivots: { lastLow: null, lastHigh: null } }, { code: "2330" });
  assert.equal(ndRecov.nearestExit.fromBreakCount, 1, "今日因破舊最大量低點而為破 1");
  assert.equal(ndRecov.nearestExit.toBreakCount, 0, "明日舊最大量移出視窗且跌破 MA20 僅第 1 日，破數回復為 0");
  assert.ok(ndRecov.nearestExit.levelTransition.includes("破 1 → 無"), `levelTransition 應顯示回復：${ndRecov.nearestExit.levelTransition}`);

  // (5c) 沒有波段點：lastLow = null, lastHigh = null
  const flatBars = [];
  for (let i = 0; i < 22; i++) {
    flatBars.push([`2026/11/${String(i + 1).padStart(2, "0")}`, 100, 100, 100, 100, 200]);
  }
  const ndNoPivot = ctx.computeNextDayLevels_(flatBars, null, { code: "2330" });
  assert.equal(ndNoPivot.breakPivotLow.available, false);
  assert.equal(ndNoPivot.breakPivotLow.triggerPrice, null);
  assert.ok(ndNoPivot.breakPivotLow.text.includes("尚無已確認波段低點"));
  assert.ok(ndNoPivot.breakPivotLow.text.includes("明天可能會確認新的波段點"));
  assert.equal(ndNoPivot.standMomentum.available, false);
  assert.equal(ndNoPivot.standMomentum.triggerPrice, null);
  assert.ok(ndNoPivot.standMomentum.text.includes("尚無已確認波段高點"));
  assert.ok(ndNoPivot.standMomentum.text.includes("明天可能會確認新的波段點"));

  // (5d) 第 1、2 日收在 MA20 之下（尚未成立破線）的顯示核對：
  // - 今日已連 0 日收在 MA20 之下 => 明日觸發為第 1 日（未滿 3 日），reason 為「跌破MA20（第1日）」，willConfirmBreak = false
  // - 今日已連 1 日收在 MA20 之下 => 明日觸發為第 2 日（未滿 3 日），reason 為「跌破MA20（第2日）」，willConfirmBreak = false，且三立三破顯示早期警示而非破線
  const day1BelowBars = baseBars.map((r) => [r[0], 100, 101, 99, 100, 200]);
  day1BelowBars[5][4] = 110; // c[t-19]=110，使今日 MA20 = 99.98 > 今日收盤 99.6，且明日扣抵 110 後 S19/19 = 99.45 < 99.6
  day1BelowBars[6][4] = 90;
  day1BelowBars[24] = ["2026/11/25", 99.8, 100, 99.5, 99.6, 200]; // 第 1 日收在 MA20 (99.98) 之下，但仍高於明日破線價 (99.4)
  const sigDay1 = ctx.computeThreeBreakStand_(day1BelowBars, ctx.CONFIG.SIGNAL);
  assert.equal(sigDay1.belowMaDays, 1, "今日為第 1 日收在 MA20 之下");
  assert.equal(sigDay1.breakCount, 0, "第 1 日尚未滿 3 日，破數應為 0");
  assert.ok(sigDay1.reasonText.includes("第 1 日，未滿 3 日"), `應顯示第 1 日未滿 3 日警示：${sigDay1.reasonText}`);

  const ndDay1 = ctx.computeNextDayLevels_(day1BelowBars, { signal: sigDay1, pivots: { lastLow: null, lastHigh: null } }, { code: "2330" });
  assert.equal(ndDay1.breakMa.belowMaDaysToday, 1);
  assert.equal(ndDay1.breakMa.nextBelowMaDaysIfTriggered, 2);
  assert.equal(ndDay1.breakMa.willConfirmBreak, false);
  assert.ok(ndDay1.breakMa.text.includes("今日已連 1 日收在 MA20 之下，明日觸發為第 2 日（未滿 3 日）"));
  assert.equal(ndDay1.nearestExit.reason, "跌破MA20（第2日）");
  assert.equal(ndDay1.nearestExit.toBreakCount, 0, "明日僅第 2 日收在 MA20 之下，觸發時破線尚未成立");

  // 對照：今日第 2 日收在 MA20 之下（體檢本身仍未成立破線，明日觸發才是第 3 日成立）
  const day2BelowBars = day1BelowBars.map((r) => r.slice());
  day2BelowBars[23] = ["2026/11/24", 99.5, 99.8, 99.2, 99.4, 200];
  const sigDay2 = ctx.computeThreeBreakStand_(day2BelowBars, ctx.CONFIG.SIGNAL);
  assert.equal(sigDay2.belowMaDays, 2, "今日為第 2 日收在 MA20 之下");
  assert.equal(sigDay2.breakCount, 0, "第 2 日尚未滿 3 日，今日破數仍為 0");
  assert.ok(sigDay2.reasonText.includes("第 2 日，未滿 3 日"), `應顯示第 2 日未滿 3 日警示：${sigDay2.reasonText}`);

  // (5e) U5 & s34 舊索引 0 到 4 全部轉換正確 ("0"->"holdings", "1"->"watch", "2"->"key", "3"->"perf", "4"->"intel")
  const html = fs.readFileSync(path.resolve(__dirname, "..", "..", "realstock.html"), "utf8");
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch);
  const expectedLegacyMap = {
    "0": "holdings",
    "1": "watch",
    "2": "key",
    "3": "perf",
    "4": "intel",
  };
  for (const [legacyIdx, expectedKey] of Object.entries(expectedLegacyMap)) {
    const store = { APP_ACTIVE_TAB: legacyIdx };
    const els = {};
    const getEl = (id) => {
      if (!els[id]) {
        els[id] = {
          id,
          innerHTML: "",
          textContent: "",
          innerText: "",
          value: "",
          style: {},
          className: "",
          offsetParent: null,
          clientWidth: 360,
          clientHeight: 240,
          querySelector: () => ({ innerText: "", textContent: "" }),
          querySelectorAll: () => [],
          insertAdjacentHTML: () => {},
        };
      }
      return els[id];
    };
    const sb = {
      console, Date, Math, JSON, String, Number, Boolean, Array, Object, RegExp, Error,
      parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
      setTimeout: () => {}, clearTimeout: () => {}, setInterval: () => {}, clearInterval: () => {},
      location: { hash: "", pathname: "/realstock.html", search: "" },
      history: { replaceState: () => {} },
      localStorage: {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
      },
      window: { innerHeight: 800, addEventListener: () => {} },
      document: {
        visibilityState: "hidden",
        body: { classList: { toggle: () => {} } },
        addEventListener: () => {},
        getElementById: getEl,
        querySelector: () => ({ innerText: "", textContent: "", style: {}, querySelectorAll: () => [] }),
        querySelectorAll: () => [],
        createDocumentFragment: () => ({ appendChild: () => {} }),
        createElement: () => ({ style: {}, appendChild: () => {} }),
      },
    };
    sb.window.document = sb.document;
    vm.createContext(sb);
    vm.runInContext(scriptMatch[1], sb, { filename: "realstock.inline.js" });
    assert.equal(sb.currentTab, expectedKey, `載入時舊索引 "${legacyIdx}" 應自動轉換為 "${expectedKey}"`);
    assert.equal( getEl(`tab-${expectedKey}`).className, "tab-content active", `載入時 #tab-${expectedKey} DOM 應設為 active`);
    assert.equal(getEl(`btn-tab-${expectedKey}`).className, "tab-btn active", `載入時 #btn-tab-${expectedKey} 按鈕應設為 active`);
    sb.switchTab(legacyIdx);
    assert.equal(sb.currentTab, expectedKey, `switchTab("${legacyIdx}") 應轉換為 "${expectedKey}"`);
    assert.equal(store.APP_ACTIVE_TAB, expectedKey, `localStorage 應回寫轉換後的穩定名稱 "${expectedKey}"`);
  }
});

test("s13d F-DIAG / 2-7 最後修正 (1~5)：計算異常納入重跑、重跑狀態一律持鎖與 finally 自刪觸發器、全天一致當日資料判定、全失敗 API/UI 顯示、同價立線立勢主列文字", () => {
  const { ctx: ctxBase } = loadBackend();
  const tdays130 = ctxBase.alertTradingDays_("2026/12/01", 130).slice().reverse();
  const yestBars = tdays130.map((d, i) => [d.replace(/\//g, ""), 500 + i * 0.5, 502 + i * 0.5, 498 + i * 0.5, 501 + i * 0.5, 1500]);
  const todayBars = yestBars.concat([["20261202", 565, 572, 564, 570, 3200]]);

  // =========================================================================
  // 1. 計算失敗也要重跑：當天 K 棒已經存在，但 computeStockDiagnosis_ 回傳 null 或拋出例外時，
  //    所有股票都計算異常會依序執行兩次重跑，最後寫一則通知（錯誤分類保留為「計算異常」）
  // =========================================================================
  {
    let calcFailMode = "throw"; // "throw" | "null" | "ok"
    const {
      ctx: ctxCompRetry,
      sheetMap: smCompRetry,
      triggers: trigCompRetry,
    } = loadBackend({
      sheets: {
        持股: [
          ["表頭1"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["2330", "台積電", 500000, 1000, 500, 570, 70000, 0.14],
        ],
        觀察清單: [
          ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
          ["2382", "廣達", "2026/11/10", "AI", "AI", 300, "", "Y"],
        ],
        技術體檢: [
          ctxBase.DIAGNOSIS_HEADERS,
          ["'2330", "台積電", "持股", "上市", "2026/12/01", 560, "+1.00%", 2000, 555, 550, 545, 530, "多頭排列", "-", "-", "1.0%", "+2.0%", 2000, 1800, "1.0x", "-", "-", "K60/D55", "-", 5, "-", "-", "-", "不可用", "立1", "無", "立線", "545", "2.6%", "2026/12/01 14:45:00", "旺得富日K"],
        ],
      },
      fetch: () => ({
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({
            chart: { data: [{ _ItemName: ["日期", "開", "高", "低", "收", "量"], DataPrice: todayBars }] },
          }),
      }),
    });

    const origCompute = ctxCompRetry.computeStockDiagnosis_;
    ctxCompRetry.computeStockDiagnosis_ = function (code, meta, bars, bench, cfg) {
      if (calcFailMode === "throw") throw new Error("Simulated indicator NaN explosion");
      if (calcFailMode === "null") return null;
      return origCompute(code, meta, bars, bench, cfg);
    };

    const t1445 = new Date("2026-12-02T14:45:00+08:00");
    // 14:45 初次排程：所有股票都有今日 K 棒，但計算拋出例外 -> 應排定第 1 次重跑
    const run1 = ctxCompRetry.runDailyTechnicalDiagnosis(false, t1445);
    assert.equal(run1.ok, false);
    assert.equal(run1.error, "all_targets_failed");
    assert.ok(run1.computeFailed.every((s) => s.includes("計算異常:")), `錯誤分類應保留為計算異常：${JSON.stringify(run1.computeFailed)}`);
    assert.deepEqual(Array.from(run1.unupdatedCodes), ["2330", "2382"], "計算異常之股票必須納入重跑清單");
    assert.equal(run1.retryScheduled, true, "應排定第 1 次重跑");
    assert.equal(run1.retryCount, 1);
    assert.equal(trigCompRetry.length, 1);
    const trigUid1 = trigCompRetry[0].getUniqueId();

    // 15:15 第 1 次重跑（改為回傳 null）：仍全部計算失敗 -> 自刪第 1 個觸發器並排定第 2 次重跑
    calcFailMode = "null";
    const run2 = ctxCompRetry.runDailyTechnicalDiagnosisRetry(
      { triggerUid: trigUid1 },
      new Date("2026-12-02T15:15:00+08:00")
    );
    assert.equal(run2.ok, false);
    assert.equal(run2.retryScheduled, true, "應排定第 2 次重跑");
    assert.equal(run2.retryCount, 2);
    assert.equal(trigCompRetry.length, 1, "舊觸發器應已自刪，僅剩第 2 次重跑觸發器");
    const trigUid2 = trigCompRetry[0].getUniqueId();
    assert.notEqual(trigUid2, trigUid1);

    // 15:45 第 2 次重跑：仍全部計算失敗 -> 已滿 2 次不再建立觸發器，自刪觸發器並寫入 1 則【通知】
    const run3 = ctxCompRetry.runDailyTechnicalDiagnosisRetry(
      { triggerUid: trigUid2 },
      new Date("2026-12-02T15:45:00+08:00")
    );
    assert.equal(run3.ok, false);
    assert.equal(run3.retryScheduled, false, "滿 2 次後不再排程");
    assert.equal(run3.retryCount, 2);
    assert.equal(run3.retryNotified, true, "滿 2 次後必須寫入【通知】");
    assert.equal(trigCompRetry.length, 0, "第 2 次重跑觸發器執行後必須自我刪除");
    const intelData = JSON.stringify(smCompRetry["每日情報"]._data);
    assert.ok(intelData.includes("【通知】技術體檢部分個股資料未更新（已重試 2 次）"));
  }

  // =========================================================================
  // 2. 重跑狀態一律持鎖：
  //    (a) 拿不到鎖就不寫狀態，回報 lock_busy（包含初進函式與寫完通知後的二次取鎖）
  //    (b) 建立觸發器後若 setProperty 失敗，立即刪除剛建立的觸發器並回報錯誤
  //    (c) retry 入口用事件的 triggerUid 在 finally 精確自刪，包含休市、無目標股、鎖忙碌提早 return 的情況
  //    (d) 並發狀態合併：寫完通知重取鎖後重新讀取最新狀態合併再寫入，並再次讀回確認
  // =========================================================================
  {
    let lockMode = "ok"; // "ok" | "busy_initial" | "busy_post_notify" | "concurrent_bump"
    let propSetShouldFail = false;

    const {
      ctx: ctxLock,
      propsStore: propsLock,
      triggers: trigLock,
    } = loadBackend({
      sheets: {
        持股: [
          ["表頭1"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["2330", "台積電", 500000, 1000, 500, 570, 70000, 0.14],
        ],
      },
      fetch: () => ({ getResponseCode: () => 500, getContentText: () => "" }),
    });

    let lockCallSeq = 0;
    ctxLock.LockService.getScriptLock = () => ({
      tryLock: () => {
        lockCallSeq++;
        if (lockMode === "busy_initial") return false;
        // postLock 在 writeIntelPart_ 之後（第 1 次是 retryLock，第 2 次是 writeIntelPart_ 的 lock，第 3 次是 postLock）
        if (lockMode === "busy_post_notify" && lockCallSeq === 3) return false;
        if (lockMode === "concurrent_bump" && lockCallSeq === 3) {
          // 模擬在寫通知期間另一並發執行更新了 DIAG_RETRY_STATE.triggerIds
          propsLock.DIAG_RETRY_STATE = JSON.stringify({
            date: "2026/12/02",
            count: 2,
            notified: false,
            triggerIds: ["concurrent_kept_id"],
          });
        }
        return true;
      },
      releaseLock: () => {},
    });

    const origGetProps = ctxLock.PropertiesService.getScriptProperties;
    const realProps = origGetProps();
    ctxLock.PropertiesService.getScriptProperties = () => ({
      getProperty: (k) => realProps.getProperty(k),
      getProperties: () => realProps.getProperties(),
      setProperty: (k, v) => {
        if (propSetShouldFail && k === "DIAG_RETRY_STATE") {
          throw new Error("Simulated DIAG_RETRY_STATE setProperty failure");
        }
        realProps.setProperty(k, v);
      },
      deleteProperty: (k) => realProps.deleteProperty(k),
    });

    // (2a-1) 初次取鎖忙碌：不寫狀態、不建觸發器、回報 lock_busy
    lockMode = "busy_initial";
    const rBusy1 = ctxLock.handleDiagnosisRetryAndNotify_(["2330"], "2026/12/02", false, false);
    assert.equal(rBusy1.error, "lock_busy");
    assert.equal(rBusy1.scheduled, false);
    assert.equal(propsLock.DIAG_RETRY_STATE, undefined, "拿不到鎖時絕不可寫入 DIAG_RETRY_STATE");
    assert.equal(trigLock.length, 0);

    // (2b) 建立觸發器後若 setProperty 失敗：必須刪掉剛建立的觸發器並回報 state_persist_failed
    lockMode = "ok";
    propSetShouldFail = true;
    const rPropFail = ctxLock.handleDiagnosisRetryAndNotify_(["2330"], "2026/12/02", false, false);
    assert.equal(rPropFail.scheduled, false);
    assert.ok(String(rPropFail.error).includes("state_persist_failed"), `應回報 state_persist_failed：${rPropFail.error}`);
    assert.equal(trigLock.length, 0, "setProperty 失敗時必須立即刪掉剛建立的觸發器，不可殘留");
    propSetShouldFail = false;

    // (2a-2) 寫完通知後二次取鎖 (postLock) 忙碌：不無鎖寫入 DIAG_RETRY_STATE，回報 lock_busy 且 notified=false
    propsLock.DIAG_RETRY_STATE = JSON.stringify({
      date: "2026/12/02",
      count: 2,
      notified: false,
      triggerIds: [],
    });
    lockMode = "busy_post_notify";
    lockCallSeq = 0;
    const rBusyPost = ctxLock.handleDiagnosisRetryAndNotify_(["2330"], "2026/12/02", false, true);
    assert.equal(rBusyPost.notified, false);
    assert.equal(rBusyPost.error, "lock_busy");
    assert.equal(JSON.parse(propsLock.DIAG_RETRY_STATE).notified, false, "postLock 拿不到時不可無鎖覆寫 notified=true");

    // (2d) 並發狀態合併與讀回確認：拿到 postLock 後重新讀取最新狀態合併寫入，並確認 notified=true
    lockMode = "concurrent_bump";
    lockCallSeq = 0;
    const rMerged = ctxLock.handleDiagnosisRetryAndNotify_(["2330"], "2026/12/02", false, true);
    assert.equal(rMerged.notified, true);
    const savedMerged = JSON.parse(propsLock.DIAG_RETRY_STATE);
    assert.equal(savedMerged.notified, true);
    assert.deepEqual(savedMerged.triggerIds, ["concurrent_kept_id"], "應保留重新讀取到的最新並發狀態並合併寫入");
    lockMode = "ok";

    // (2c) retry 入口在休市、沒有目標股、鎖忙碌提早 return 時，都在 finally 依 triggerUid 精確刪除自己這個觸發器
    const otherPermanentTrig = ctxLock.ScriptApp.newTrigger("runDailyTechnicalDiagnosis").timeBased().everyDays(1).create();
    const retryTrigHoliday = ctxLock.ScriptApp.newTrigger("runDailyTechnicalDiagnosisRetry").timeBased().after(1800000).create();
    const uidHoliday = retryTrigHoliday.getUniqueId();
    // 休市日 (2026/12/05 週六) 提早 return
    const resHoliday = ctxLock.runDailyTechnicalDiagnosisRetry(
      { triggerUid: uidHoliday, now: new Date("2026-12-05T15:15:00+08:00") }
    );
    assert.equal(resHoliday.skipped, true);
    assert.equal(
      trigLock.some((t) => t.getUniqueId() === uidHoliday),
      false,
      "休市提早 return 時，retry 入口 finally 仍必須精確刪除該 triggerUid"
    );
    assert.equal(
      trigLock.some((t) => t.getUniqueId() === otherPermanentTrig.getUniqueId()),
      true,
      "其他常駐觸發器不受影響"
    );

    // 鎖忙碌提早 return
    const retryTrigBusy = ctxLock.ScriptApp.newTrigger("runDailyTechnicalDiagnosisRetry").timeBased().after(1800000).create();
    const uidBusy = retryTrigBusy.getUniqueId();
    lockMode = "busy_initial";
    const resLockBusy = ctxLock.runDailyTechnicalDiagnosisRetry(
      { triggerUid: uidBusy },
      new Date("2026-12-02T15:15:00+08:00")
    );
    assert.equal(resLockBusy.error, "busy");
    assert.equal(
      trigLock.some((t) => t.getUniqueId() === uidBusy),
      false,
      "鎖忙碌提早 return 時，retry 入口 finally 仍必須精確刪除該 triggerUid"
    );
    lockMode = "ok";

    // 無目標股提早 return
    const { ctx: ctxEmptyTargets, triggers: trigEmpty } = loadBackend({ sheets: {} });
    const retryTrigEmpty = ctxEmptyTargets.ScriptApp.newTrigger("runDailyTechnicalDiagnosisRetry").timeBased().after(1800000).create();
    const uidEmpty = retryTrigEmpty.getUniqueId();
    const resEmpty = ctxEmptyTargets.runDailyTechnicalDiagnosisRetry(
      { triggerUid: uidEmpty },
      new Date("2026-12-02T15:15:00+08:00")
    );
    assert.equal(resEmpty.count, 0);
    assert.equal(trigEmpty.length, 0, "無目標股提早 return 時，retry 入口 finally 仍必須精確刪除該 triggerUid");
  }

  // =========================================================================
  // 3. 「當日資料」的定義全天一致：盤前（例如 08:30）手動執行、只有昨天的 K 棒時，結果是 stale（freshCount=0, staleCount=1）
  // =========================================================================
  {
    const { ctx: ctxPreMarket } = loadBackend({
      sheets: {
        持股: [
          ["表頭1"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["2330", "台積電", 500000, 1000, 500, 560, 60000, 0.12],
        ],
      },
      fetch: () => ({
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({
            chart: { data: [{ _ItemName: ["日期", "開", "高", "低", "收", "量"], DataPrice: yestBars }] },
          }),
      }),
    });
    const t0830 = new Date("2026-12-02T08:30:00+08:00");
    const preRun = ctxPreMarket.runDailyTechnicalDiagnosisManual(t0830);
    assert.equal(preRun.freshCount, 0, "盤前只有昨天 K 棒時 freshCount 必須為 0");
    assert.equal(preRun.staleCount, 1, "盤前只有昨天 K 棒時必須歸入 staleCount");
    assert.equal(preRun.ok, false, "無當日新鮮資料時 ok 應為 false");
    assert.equal(preRun.error, "no_fresh_data");
  }

  // =========================================================================
  // 4. 全部失敗要讓人看得到：保留原值，記錄 DIAG_LAST_RUN_STATUS，API diagnosis 帶 lastRunOk:false 與原因，
  //    前端在持股卡上方顯示「今日體檢未完成（原因），顯示的是 yyyy/MM/dd 的資料」
  // =========================================================================
  {
    const { ctx: ctxAllFailUi } = loadBackend({
      sheets: {
        持股: [
          ["表頭1"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["2330", "台積電", 500000, 1000, 500, 560, 60000, 0.12],
        ],
        技術體檢: [
          ctxBase.DIAGNOSIS_HEADERS,
          ["'2330", "台積電", "持股", "上市", "2026/12/01", 560, "+1.00%", 2000, 555, 550, 545, 530, "多頭排列", "-", "-", "1.0%", "+2.0%", 2000, 1800, "1.0x", "-", "-", "K60/D55", "-", 5, "-", "-", "-", "不可用", "立1", "無", "立線", "545", "2.6%", "2026/12/01 14:45:00", "旺得富日K"],
        ],
      },
      fetch: () => ({ getResponseCode: () => 500, getContentText: () => "" }),
    });

    const failRun = ctxAllFailUi.runDailyTechnicalDiagnosis(false, new Date("2026-12-02T14:45:00+08:00"));
    assert.equal(failRun.ok, false);
    assert.equal(failRun.error, "all_targets_failed");

    const apiAfterFail = ctxAllFailUi.getMobileWatchlistData(true, "", "1");
    assert.equal(apiAfterFail.diagnosis.lastRunOk, false, "全部失敗後 API diagnosis.lastRunOk 必須為 false");
    assert.equal(apiAfterFail.diagnosis.lastRunReason, "全部目標日K抓取失敗");
    assert.equal(apiAfterFail.diagnosis.dataDate, "2026/12/01");
    assert.equal(apiAfterFail.diagnosis.holdings["2330"].close, 560, "原本的體檢數值應完整保留");

    // 載入重新產生後的 realstock.html 內嵌腳本，驗證持股卡上方顯示「今日體檢未完成（原因），顯示的是 yyyy/MM/dd 的資料」
    const html = fs.readFileSync(path.resolve(__dirname, "..", "..", "realstock.html"), "utf8");
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch);
    const els = {};
    const getEl = (id) => {
      if (!els[id]) {
        els[id] = {
          id, innerHTML: "", textContent: "", innerText: "", value: "", style: {}, className: "",
          offsetParent: null, clientWidth: 360, clientHeight: 240,
          querySelector: () => ({ innerText: "", textContent: "" }),
          querySelectorAll: () => [],
          insertAdjacentHTML: () => {},
        };
      }
      return els[id];
    };
    const sb = {
      console, Date, Math, JSON, String, Number, Boolean, Array, Object, RegExp, Error,
      parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
      setTimeout: () => {}, clearTimeout: () => {}, setInterval: () => {}, clearInterval: () => {},
      location: { hash: "", pathname: "/realstock.html", search: "" },
      history: { replaceState: () => {} },
      localStorage: { getItem: () => null, setItem: () => {} },
      window: { innerHeight: 800, addEventListener: () => {} },
      document: {
        visibilityState: "hidden",
        body: { classList: { toggle: () => {} } },
        addEventListener: () => {},
        getElementById: getEl,
        querySelector: () => ({ innerText: "", textContent: "", style: {}, querySelectorAll: () => [] }),
        querySelectorAll: () => [],
        createDocumentFragment: () => ({ appendChild: () => {} }),
        createElement: () => ({ style: {}, appendChild: () => {} }),
      },
    };
    sb.window.document = sb.document;
    vm.createContext(sb);
    vm.runInContext(scriptMatch[1], sb, { filename: "realstock.inline.js" });
    sb.renderStocks(JSON.parse(JSON.stringify(apiAfterFail)));
    const stockListHtml = getEl("stock-list").innerHTML;
    assert.ok(
      stockListHtml.includes("今日體檢未完成（全部目標日K抓取失敗），顯示的是 2026/12/01 的資料"),
      `前端持股卡上方應顯示未完成提示與原資料日期：${stockListHtml}`
    );
  }
});

test("s13e 重跑狀態合併修正：每次重新安排遞增 generation、通知後驗證日期/世代/未resolved才合併（保留最新物件全部欄位）、writeDiagnosisLastRunStatus_ 失敗回報與記錄日誌", () => {
  let concurrentScenario = "none"; // "none" | "same_day_resolved" | "cross_day" | "diff_generation" | "valid_merge_preserve_fields"
  let statusWriteShouldThrow = false;

  const {
    ctx,
    propsStore,
    logs,
  } = loadBackend({
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 500000, 1000, 500, 560, 60000, 0.12],
      ],
    },
    fetch: () => ({ getResponseCode: () => 500, getContentText: () => "" }),
  });

  // 1. 驗證每次重新安排重試時遞增 generation 欄位
  const sched1 = ctx.handleDiagnosisRetryAndNotify_(["2330", "2382"], "2026/12/02", false, false);
  assert.equal(sched1.scheduled, true);
  assert.equal(sched1.count, 1);
  assert.equal(sched1.generation, 1);
  assert.equal(JSON.parse(propsStore.DIAG_RETRY_STATE).generation, 1);

  const sched2 = ctx.handleDiagnosisRetryAndNotify_(["2330", "2382"], "2026/12/02", false, true);
  assert.equal(sched2.scheduled, true);
  assert.equal(sched2.count, 2);
  assert.equal(sched2.generation, 2);
  assert.equal(JSON.parse(propsStore.DIAG_RETRY_STATE).generation, 2);

  // 攔截 LockService 以模擬寫入通知期間（retryLock 釋放後、postLock 取得時）的並發狀態變化
  let lockSeq = 0;
  ctx.LockService.getScriptLock = () => ({
    tryLock: () => {
      lockSeq++;
      // lockSeq === 1: retryLock; lockSeq === 2: writeIntelPart_ lock; lockSeq === 3: postLock
      if (lockSeq === 3) {
        if (concurrentScenario === "same_day_resolved") {
          propsStore.DIAG_RETRY_STATE = JSON.stringify({
            date: "2026/12/02",
            generation: 2,
            count: 2,
            notified: false,
            resolved: true,
            triggerIds: [],
            unupdatedCodes: [],
            resolvedBy: "concurrent_manual_or_retry",
          });
        } else if (concurrentScenario === "cross_day") {
          propsStore.DIAG_RETRY_STATE = JSON.stringify({
            date: "2026/12/03",
            generation: 1,
            count: 1,
            notified: false,
            resolved: false,
            triggerIds: ["trig_next_day_1"],
            unupdatedCodes: ["2317"],
          });
        } else if (concurrentScenario === "diff_generation") {
          propsStore.DIAG_RETRY_STATE = JSON.stringify({
            date: "2026/12/02",
            generation: 3,
            count: 1,
            notified: false,
            resolved: false,
            triggerIds: ["trig_new_gen_3"],
            unupdatedCodes: ["2454"],
          });
        } else if (concurrentScenario === "valid_merge_preserve_fields") {
          propsStore.DIAG_RETRY_STATE = JSON.stringify({
            date: "2026/12/02",
            generation: 2,
            count: 2,
            notified: false,
            resolved: false,
            triggerIds: ["kept_trig_id"],
            unupdatedCodes: ["2382"], // 最新狀態只剩 2382 未更新（不同於舊的 ["2330", "2382"]）
            extraAuditField: "must_be_preserved",
          });
        }
      }
      return true;
    },
    releaseLock: () => {},
  });

  // 2. 情境 A：同一天已 resolved（resolved:true）-> 絕不覆寫，保留 resolved:true 與空 unupdatedCodes
  propsStore.DIAG_RETRY_STATE = JSON.stringify({
    date: "2026/12/02",
    generation: 2,
    count: 2,
    notified: false,
    resolved: false,
    triggerIds: [],
    unupdatedCodes: ["2330", "2382"],
  });
  concurrentScenario = "same_day_resolved";
  lockSeq = 0;
  const resResolved = ctx.handleDiagnosisRetryAndNotify_(["2330", "2382"], "2026/12/02", false, true);
  assert.equal(resResolved.notified, false);
  assert.equal(resResolved.skippedOverwrite, true);
  assert.equal(resResolved.skipOverwriteReason, "already_resolved");
  const stateAfterResolved = JSON.parse(propsStore.DIAG_RETRY_STATE);
  assert.equal(stateAfterResolved.resolved, true, "同日已 resolved 的狀態絕不可被通知後覆寫撤銷");
  assert.equal(stateAfterResolved.notified, false);
  assert.deepEqual(stateAfterResolved.unupdatedCodes, [], "不得把舊的 unupdatedCodes 寫回已 resolved 的狀態");
  assert.equal(stateAfterResolved.resolvedBy, "concurrent_manual_or_retry");

  // 3. 情境 B：跨日並發（最新狀態日期已變成 2026/12/03）-> 絕不覆寫新一天的狀態
  propsStore.DIAG_RETRY_STATE = JSON.stringify({
    date: "2026/12/02",
    generation: 2,
    count: 2,
    notified: false,
    resolved: false,
    triggerIds: [],
    unupdatedCodes: ["2330", "2382"],
  });
  concurrentScenario = "cross_day";
  lockSeq = 0;
  const resCrossDay = ctx.handleDiagnosisRetryAndNotify_(["2330", "2382"], "2026/12/02", false, true);
  assert.equal(resCrossDay.notified, false);
  assert.equal(resCrossDay.skippedOverwrite, true);
  assert.equal(resCrossDay.skipOverwriteReason, "date_mismatch");
  const stateAfterCrossDay = JSON.parse(propsStore.DIAG_RETRY_STATE);
  assert.equal(stateAfterCrossDay.date, "2026/12/03", "跨日並發時絕不可用舊日期覆寫新日期的狀態");
  assert.equal(stateAfterCrossDay.generation, 1);
  assert.deepEqual(stateAfterCrossDay.unupdatedCodes, ["2317"]);

  // 4. 情境 C：世代不同（generation 已變成 3 !== 2）-> 絕不覆寫新世代的狀態
  propsStore.DIAG_RETRY_STATE = JSON.stringify({
    date: "2026/12/02",
    generation: 2,
    count: 2,
    notified: false,
    resolved: false,
    triggerIds: [],
    unupdatedCodes: ["2330", "2382"],
  });
  concurrentScenario = "diff_generation";
  lockSeq = 0;
  const resDiffGen = ctx.handleDiagnosisRetryAndNotify_(["2330", "2382"], "2026/12/02", false, true);
  assert.equal(resDiffGen.notified, false);
  assert.equal(resDiffGen.skippedOverwrite, true);
  assert.equal(resDiffGen.skipOverwriteReason, "generation_mismatch");
  const stateAfterDiffGen = JSON.parse(propsStore.DIAG_RETRY_STATE);
  assert.equal(stateAfterDiffGen.generation, 3, "世代不同時絕不可覆寫新世代狀態");
  assert.deepEqual(stateAfterDiffGen.unupdatedCodes, ["2454"]);

  // 5. 情境 D：日期相同、世代相同（generation=2）、且尚未 resolved -> 將 notified:true 合併進最新物件，保留最新物件的所有欄位（不用舊 unupdatedCodes 重建）
  propsStore.DIAG_RETRY_STATE = JSON.stringify({
    date: "2026/12/02",
    generation: 2,
    count: 2,
    notified: false,
    resolved: false,
    triggerIds: [],
    unupdatedCodes: ["2330", "2382"],
  });
  concurrentScenario = "valid_merge_preserve_fields";
  lockSeq = 0;
  const resValidMerge = ctx.handleDiagnosisRetryAndNotify_(["2330", "2382"], "2026/12/02", false, true);
  assert.equal(resValidMerge.notified, true);
  const stateAfterValidMerge = JSON.parse(propsStore.DIAG_RETRY_STATE);
  assert.equal(stateAfterValidMerge.notified, true);
  assert.equal(stateAfterValidMerge.generation, 2);
  assert.deepEqual(stateAfterValidMerge.unupdatedCodes, ["2382"], "必須保留最新狀態物件的 unupdatedCodes，不可用舊的 ['2330','2382'] 重建");
  assert.deepEqual(stateAfterValidMerge.triggerIds, ["kept_trig_id"]);
  assert.equal(stateAfterValidMerge.extraAuditField, "must_be_preserved", "必須完整保留最新物件的所有欄位");
  concurrentScenario = "none";

  // 6. writeDiagnosisLastRunStatus_ 寫入失敗時回傳錯誤，且呼叫端記錄日誌
  const origGetProps = ctx.PropertiesService.getScriptProperties;
  const realProps = origGetProps();
  ctx.PropertiesService.getScriptProperties = () => ({
    getProperty: (k) => realProps.getProperty(k),
    getProperties: () => realProps.getProperties(),
    setProperty: (k, v) => {
      if (statusWriteShouldThrow && k === "DIAG_LAST_RUN_STATUS") {
        throw new Error("Simulated DIAG_LAST_RUN_STATUS quota exceeded");
      }
      return realProps.setProperty(k, v);
    },
    deleteProperty: (k) => realProps.deleteProperty(k),
  });

  statusWriteShouldThrow = true;
  const directWriteRes = ctx.writeDiagnosisLastRunStatus_({ ok: false, error: "all_targets_failed" });
  assert.equal(directWriteRes.ok, false);
  assert.ok(directWriteRes.error.includes("Simulated DIAG_LAST_RUN_STATUS quota exceeded"));

  logs.length = 0;
  const diagRunWithStatusFail = ctx.runDailyTechnicalDiagnosis(false, new Date("2026-12-02T14:45:00+08:00"));
  assert.equal(diagRunWithStatusFail.ok, false);
  assert.ok(String(diagRunWithStatusFail.statusWriteError).includes("Simulated DIAG_LAST_RUN_STATUS quota exceeded"));
  assert.ok(
    logs.some((l) => l.includes("寫入 DIAG_LAST_RUN_STATUS 失敗") && l.includes("Simulated DIAG_LAST_RUN_STATUS quota exceeded")),
    `呼叫端必須記錄 DIAG_LAST_RUN_STATUS 寫入失敗日誌：${logs.join("\n")}`
  );
});

test("階段 2 s16 B6 & B7：技術體檢『資料日』Date 物件格式化與純文字寫入、體檢各階段耗時統計與批次快取優化", () => {
  // 1. B6：測試讀取『技術體檢』工作表時，若『資料日』(E欄) 與『更新時間』(AC欄) 被試算表轉成 Date 物件（或 Date.toString() 字串），
  //    readDiagnosisForApi_ 必須一律以 Asia/Taipei 轉成 yyyy/MM/dd，且 diagnosis.dataDate 正常取各列中最新的 yyyy/MM/dd
  const dateObjDec01 = new Date("2026-12-01T00:00:00+08:00");
  const dateObjDec02 = new Date("2026-12-02T00:00:00+08:00");
  const stampObjDec02 = new Date("2026-12-02T14:46:30+08:00");

  const row2330 = new Array(45).fill("");
  row2330[0] = "2330";
  row2330[1] = "台積電";
  row2330[2] = "持股";
  row2330[3] = "上市";
  row2330[4] = dateObjDec02; // Google Sheets 自動轉成的 Date 物件
  row2330[5] = 1050;
  row2330[10] = 1020;
  row2330[12] = "多頭排列";
  row2330[29] = "立 2（試單）";
  row2330[30] = "無";
  row2330[31] = "立底；立線";
  row2330[32] = "1020.00 (MA20)";
  row2330[33] = "2.9% (1.5x ATR)";
  row2330[34] = stampObjDec02; // Date 物件型態的更新時間
  row2330[35] = "旺得富日K";
  row2330[43] = "明日 出場 ≤ 1015／入場 ≥ 1065";

  const row2382 = new Array(45).fill("");
  row2382[0] = "2382";
  row2382[1] = "廣達";
  row2382[2] = "觀察";
  row2382[3] = "上市";
  row2382[4] = String(dateObjDec01); // 模擬已轉成 "Tue Dec 01 2026 ..." 字串的情況
  row2382[5] = 290;
  row2382[10] = 288;
  row2382[12] = "糾結";
  row2382[29] = "立 1（觀察）";
  row2382[30] = "無";
  row2382[34] = "2026/12/01 14:45:00";
  row2382[35] = "資料未更新";

  const { ctx } = loadBackend({
    sheets: {
      技術體檢: [new Array(45).fill("表頭"), row2330, row2382],
    },
  });

  const diagApi = ctx.readDiagnosisForApi_(
    ctx.SpreadsheetApp.getActiveSpreadsheet(),
    [{ code: "2330", name: "台積電" }],
    [{ code: "2382", name: "廣達" }]
  );
  assert.equal(diagApi.holdings["2330"].date, "2026/12/02", "Date 物件必須格式化為 yyyy/MM/dd，不得回傳 Wed Dec 02 2026...");
  assert.equal(diagApi.holdings["2330"].updatedAt, "2026/12/02 14:46:30", "更新時間 Date 物件必須格式化為 yyyy/MM/dd HH:mm:ss");
  assert.equal(diagApi.watchlist["2382"].date, "2026/12/01", "Date 字串亦必須正規化為 yyyy/MM/dd");
  assert.equal(diagApi.dataDate, "2026/12/02", "diagnosis.dataDate 必須取各列最新的 yyyy/MM/dd，不得為空字串");
  assert.equal(diagApi.updatedAt, "2026/12/02 14:46:30");

  // filterTodayDiagnosisItems_ 對 Date 物件也能正常比對
  const filteredToday = ctx.filterTodayDiagnosisItems_(
    [{ code: "2330", date: dateObjDec02, barSource: "旺得富日K" }, { code: "2382", date: dateObjDec01, barSource: "旺得富日K" }],
    "2026/12/02"
  );
  assert.equal(filteredToday.length, 1);
  assert.equal(filteredToday[0].code, "2330");

  // 2. B6 寫入端與 B7 效能優化：
  // - diagnosisToSheetRow_ 寫入『資料日』時前綴單引號 'yyyy/MM/dd
  // - runDailyTechnicalDiagnosis 將 E:E 設為純文字格式 "@"、回傳 timings 各階段耗時、且當舊列『資料日』為 Date 物件時保留既有列也能正確正規化
  // - parseKlineOhlcv_ 支援毫秒時間戳（> 1e11）純 JS 快速轉換為台北日期 yyyy/MM/dd
  const rowOut = ctx.diagnosisToSheetRow_({
    code: "2330",
    name: "台積電",
    market: "上市",
    scopeType: "持股",
    date: dateObjDec02,
    close: 1050,
    barSource: "旺得富日K",
  });
  assert.equal(rowOut[4], "'2026/12/02", "寫入試算表時『資料日』必須前綴單引號以維持純文字");

  // 測試 parseKlineOhlcv_ 處理毫秒時間戳 (Wantrich DataPrice 格式)
  const epochBarsObj = {
    chart: {
      data: [
        {
          _ItemName: ["日期", "開", "高", "低", "收", "量"],
          DataPrice: [
            [new Date("2026-12-01T00:00:00+08:00").getTime(), 1020, 1035, 1015, 1030, 25000],
            [new Date("2026-12-02T00:00:00+08:00").getTime(), 1040, 1055, 1035, 1050, 32000],
          ],
        },
      ],
    },
  };
  const parsedEpochBars = ctx.parseKlineOhlcv_(epochBarsObj, { maxBars: 10 });
  assert.equal(parsedEpochBars.length, 2);
  assert.equal(parsedEpochBars[0][0], "2026/12/01");
  assert.equal(parsedEpochBars[1][0], "2026/12/02");

  // 測試 runDailyTechnicalDiagnosis 寫入格式與 timings 欄位
  const tdays = ctx.alertTradingDays_("2026/12/02", 130).slice().reverse();
  const sampleBars = tdays.map((d, idx) => {
    const epochMs = new Date(d.replace(/\//g, "-") + "T00:00:00+08:00").getTime();
    return [epochMs, 500 + idx, 505 + idx, 498 + idx, 502 + idx, 2000];
  });
  const { ctx: ctxRun, sheetMap: smRun } = loadBackend({
    sheets: {
      list: [new Array(30).fill("表頭")],
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 500000, 1000, 500, 630, 130000, 0.26],
      ],
    },
    fetch: () => ({
      getResponseCode: () => 200,
      getContentText: () =>
        JSON.stringify({
          chart: {
            data: [{ _ItemName: ["日期", "開", "高", "低", "收", "量"], DataPrice: sampleBars }],
          },
        }),
    }),
  });

  const diagRes = ctxRun.runDailyTechnicalDiagnosis(true, new Date("2026-12-02T15:00:00+08:00"));
  assert.equal(diagRes.ok, true);
  assert.ok(diagRes.timings && typeof diagRes.timings.totalMs === "number", "應記錄各階段 timings");
  assert.ok(typeof diagRes.timings.fetchOhlcvMs === "number");
  assert.ok(typeof diagRes.timings.computeIndicatorsMs === "number");
  assert.ok(typeof diagRes.timings.writeSheetMs === "number");

  const diagSheetVals = smRun["技術體檢"].getDataRange().getValues();
  assert.equal(diagSheetVals[1][4], "'2026/12/02");
  const apiAfterWrite = ctxRun.getMobileWatchlistData(true, "", "1");
  assert.equal(apiAfterWrite.diagnosis.dataDate, "2026/12/02");
  assert.equal(apiAfterWrite.diagnosis.holdings["2330"].date, "2026/12/02");

  // 3. s16b B7 #1：stk／etf 互換恢復原本語意
  //    任何非大盤代號只要第一次抓取失敗（HTTP 5xx、403、404、空資料、解析失敗、fetchAll 拋出例外），都改用另一個端點再試一次；
  //    大盤代號（TSE000、OTC000）不互換；保留 00 開頭先試 etf_tw 的優先順序
  {
    const requestedUrlsByCode = {};
    let throwOnFirstFetchAll = false;
    let fetchAllCallCount = 0;

    const { ctx: ctxSwap } = loadBackend({
      fetch: (url) => {
        const m = url.match(/\/(stk_tw|etf_tw)\/([^/]+)\/(?:k1|ek1)/);
        const endpoint = m ? m[1] : "unknown";
        const code = m ? decodeURIComponent(m[2]) : "unknown";
        if (!requestedUrlsByCode[code]) requestedUrlsByCode[code] = [];
        requestedUrlsByCode[code].push(endpoint);

        // 第 1 次嘗試時模擬各種失敗狀態（非 00 開頭 ETF 01001T、HTTP 502、HTTP 403、HTTP 404、00 開頭 00679B）
        if (!throwOnFirstFetchAll && requestedUrlsByCode[code].length === 1) {
          if (code === "01001T") return { getResponseCode: () => 502, getContentText: () => "Bad Gateway" };
          if (code === "2330") return { getResponseCode: () => 403, getContentText: () => "Forbidden" };
          if (code === "2317") return { getResponseCode: () => 404, getContentText: () => "Not Found" };
          if (code === "00679B") return { getResponseCode: () => 500, getContentText: () => "Internal Error" };
          if (code === "TSE000" || code === "OTC000") return { getResponseCode: () => 503, getContentText: () => "Service Unavailable" };
        }
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              chart: {
                data: [{ _ItemName: ["日期", "開", "高", "低", "收", "量"], DataPrice: sampleBars }],
              },
            }),
        };
      },
    });

    // (a) 測試非 00 開頭 ETF (01001T) 回 502、一般股回 403 / 404、00679B 先試 etf_tw 回 500、大盤 TSE000/OTC000 回 503
    const swapRes1 = ctxSwap.fetchOhlcvFor_(["01001T", "2330", "2317", "00679B", "TSE000", "OTC000"], {
      forceRefresh: true,
      now: new Date("2026-12-02T15:00:00+08:00"),
    });
    assert.deepEqual(requestedUrlsByCode["01001T"], ["stk_tw", "etf_tw"], "非 00 開頭代號首次 5xx 失敗後必須互換至 etf_tw 重試");
    assert.deepEqual(requestedUrlsByCode["2330"], ["stk_tw", "etf_tw"], "首次 HTTP 403 失敗後必須互換重試");
    assert.deepEqual(requestedUrlsByCode["2317"], ["stk_tw", "etf_tw"], "首次 HTTP 404 失敗後必須互換重試");
    assert.deepEqual(requestedUrlsByCode["00679B"], ["etf_tw", "stk_tw"], "00 開頭代號必須先試 etf_tw，失敗後互換至 stk_tw 重試");
    assert.deepEqual(requestedUrlsByCode["TSE000"], ["stk_tw"], "大盤代號 TSE000 不互換");
    assert.deepEqual(requestedUrlsByCode["OTC000"], ["stk_tw"], "大盤代號 OTC000 不互換");
    assert.equal(swapRes1.ohlcv["01001T"].length, 130);
    assert.equal(swapRes1.ohlcv["2330"].length, 130);
    assert.equal(swapRes1.ohlcv["2317"].length, 130);
    assert.equal(swapRes1.ohlcv["00679B"].length, 130);

    // (b) 測試第 1 次 fetchAll 拋出整批例外時，所有非大盤代號仍會進行第 2 次互換重試並成功
    for (const k of Object.keys(requestedUrlsByCode)) delete requestedUrlsByCode[k];
    const origFetchAll = ctxSwap.UrlFetchApp.fetchAll;
    throwOnFirstFetchAll = true;
    fetchAllCallCount = 0;
    ctxSwap.UrlFetchApp.fetchAll = (reqs) => {
      fetchAllCallCount++;
      if (throwOnFirstFetchAll && fetchAllCallCount === 1) {
        throw new Error("Simulated batch fetchAll timeout");
      }
      return origFetchAll(reqs);
    };
    const swapResBatchErr = ctxSwap.fetchOhlcvFor_(["01001T", "0050", "TSE000"], {
      forceRefresh: true,
      now: new Date("2026-12-02T15:00:00+08:00"),
    });
    assert.equal(fetchAllCallCount, 2, "第一次 fetchAll 拋出例外時應對非大盤代號進行第二次互換重試");
    assert.deepEqual(requestedUrlsByCode["01001T"], ["etf_tw"], "第二輪應以互換後的 etf_tw 抓取 01001T");
    assert.deepEqual(requestedUrlsByCode["0050"], ["stk_tw"], "第二輪應以互換後的 stk_tw 抓取 0050");
    assert.equal(requestedUrlsByCode["TSE000"], undefined, "大盤 TSE000 在第二輪不重試互換");
    assert.equal(swapResBatchErr.ohlcv["01001T"].length, 130);
    assert.equal(swapResBatchErr.ohlcv["0050"].length, 130);
    ctxSwap.UrlFetchApp.fetchAll = origFetchAll;
  }

  // 4. s16b B7 #2 & s16c #1：
  //    - CACHE_GETALL_MAX_KEYS = 5（getAll 每批最多 5 個 key，5 × 單值上限 100KB = 500KB）
  //    - putAll 每批最多 20 個 key 且 UTF-8 總量 <= 500KB；遇到單一 item 超過批次上限（或單值上限）時改走分片寫入，不放進批次
  //    - 分片不切在 surrogate pair 中間
  {
    assert.equal(ctxRun.CACHE_GETALL_MAX_KEYS, 5, "CACHE_GETALL_MAX_KEYS 必須為 5");
    const putAllBatches = [];
    const getAllBatches = [];
    const getAllReturnedBytesPerBatch = [];
    const mockCache = ctxRun.CacheService.getScriptCache();
    const origPutAll = mockCache.putAll.bind(mockCache);
    const origGetAll = mockCache.getAll.bind(mockCache);
    mockCache.putAll = (kv, ttl) => {
      putAllBatches.push(kv);
      return origPutAll(kv, ttl);
    };
    mockCache.getAll = (keys) => {
      getAllBatches.push(keys.slice());
      const res = origGetAll(keys);
      const retBytes = Object.keys(res).reduce(
        (sum, k) => sum + Buffer.byteLength(k, "utf8") + Buffer.byteLength(String(res[k] || ""), "utf8"),
        0
      );
      getAllReturnedBytesPerBatch.push(retBytes);
      return res;
    };

    // (a) putAll 大批次項數上限測試：45 個 key -> putAll 分為 20、20、5 共 3 批；getAll 則依 CACHE_GETALL_MAX_KEYS=5 分為 9 批（每批 5 個 key）
    const manyKv = {};
    for (let i = 1; i <= 45; i++) {
      manyKv[`KEY_COUNT_${i}`] = `val_${i}`;
    }
    const putCountRes = ctxRun.cachePutAllBatched_(mockCache, manyKv, 3600);
    assert.equal(putCountRes.batches, 3);
    assert.deepEqual(putAllBatches.map((b) => Object.keys(b).length), [20, 20, 5], "putAll 每批最多 20 個 key");

    const gotMany = ctxRun.cacheGetAllBatched_(mockCache, Object.keys(manyKv));
    assert.deepEqual(getAllBatches.map((b) => b.length), [5, 5, 5, 5, 5, 5, 5, 5, 5], "getAll 每批最多 5 個 key (CACHE_GETALL_MAX_KEYS = 5)");
    assert.equal(Object.keys(gotMany).length, 45);
    assert.equal(gotMany["KEY_COUNT_45"], "val_45");

    // (b) 超過 500KB UTF-8 總量時 putAll 自動分批 + getAll 大值回傳測試（12 個約 79KB 的大值：getAll 分為 5、5、2 三批，每批回傳總量皆 <= 500KB）
    putAllBatches.length = 0;
    getAllBatches.length = 0;
    getAllReturnedBytesPerBatch.length = 0;
    const largeVal = "台股日K線資料測試".repeat(3000); // 27,000 字元 = 81,000 UTF-8 bytes (~79.1 KB)
    const byteCapKv = {};
    for (let i = 1; i <= 12; i++) {
      byteCapKv[`KEY_BYTES_${i}`] = largeVal;
    }
    const putByteRes = ctxRun.cachePutAllBatched_(mockCache, byteCapKv, 3600);
    assert.equal(putByteRes.batches, 2, "12 個 ~79KB 的項目 putAll 應自動分為 2 批（6 + 6）");
    for (const batchObj of putAllBatches) {
      const keys = Object.keys(batchObj);
      assert.ok(keys.length <= 20);
      const totalUtf8 = keys.reduce(
        (sum, k) => sum + Buffer.byteLength(k, "utf8") + Buffer.byteLength(batchObj[k], "utf8"),
        0
      );
      assert.ok(totalUtf8 <= 500 * 1024, `putAll 每批 UTF-8 總量 (${totalUtf8}) 必須 <= 500KB (${500 * 1024})`);
    }

    const gotLarge = ctxRun.cacheGetAllBatched_(mockCache, Object.keys(byteCapKv));
    assert.deepEqual(getAllBatches.map((b) => b.length), [5, 5, 2], "12 個大值 key 的 getAll 應分為 [5, 5, 2] 三批");
    assert.equal(Object.keys(gotLarge).length, 12);
    for (const retBytes of getAllReturnedBytesPerBatch) {
      assert.ok(retBytes <= 500 * 1024, `getAll 每批回傳值 UTF-8 總量 (${retBytes}) 必須 <= 500KB (${500 * 1024})`);
    }

    // (c) s16c #1：cachePutAllBatched_ 遇到單一超大 item（超過批次上限或單值上限）時，改走分片寫入，絕不放進 putAll 批次
    putAllBatches.length = 0;
    const singleHugeItem = "超大單一快取項目測試🚀".repeat(25000); // > 600KB（超過 500KB 批次上限與 80KB 單值上限）
    const mixedKv = {
      NORMAL_1: "small_value_1",
      OVERSIZED_SINGLE: singleHugeItem,
      NORMAL_2: "small_value_2",
    };
    const putMixedRes = ctxRun.cachePutAllBatched_(mockCache, mixedKv, 3600);
    assert.equal(putMixedRes.batches, 1, "2 個一般項目合為 1 個 putAll 批次");
    assert.equal(putMixedRes.chunkedCount, 1, "1 個單一超大項目應改走分片寫入");
    assert.deepEqual(Object.keys(putAllBatches[0]).sort(), ["NORMAL_1", "NORMAL_2"], "單一超大項目不得出現在 putAll 批次中");
    assert.equal(ctxRun.cacheGetChunked_(mockCache, "OVERSIZED_SINGLE"), singleHugeItem, "改走分片寫入的單一超大項目應可透過 cacheGetChunked_ 完整讀回");

    // (d) Emoji (surrogate pair) 剛好在分片切點邊界時的往返驗證：
    //     設定 maxChunkBytes = 30，approxStep = Math.floor(30 / 3) = 10 UTF-16 code units。
    //     構造字串使索引 9 為 high surrogate (0xD83D)、索引 10 為 low surrogate (0xDE80)（即 "123456789🚀abcdef🚀..."）：
    //     若不退格會切在索引 10 拆開 🚀；修正後必須退到索引 9，確保每個分片無孤立 surrogate 且完整還原！
    const boundaryEmojiStr = "123456789🚀abcdefgh🚀1234567🚀尾端測試";
    assert.equal(boundaryEmojiStr.charCodeAt(9), 0xd83d, "確認測試字串在切點前一個字元 (index 9) 為 high surrogate");
    assert.equal(boundaryEmojiStr.charCodeAt(10), 0xde80, "確認測試字串在切點字元 (index 10) 為 low surrogate");

    const chunks = ctxRun.splitStringForCacheChunks_(boundaryEmojiStr, 30);
    assert.ok(chunks.length >= 3);
    assert.equal(chunks[0], "123456789", "切點前一個字元是 high surrogate 時應往前退一格，不拆開 🚀");
    assert.ok(chunks[1].startsWith("🚀"), "完整 🚀 應落入下一個分片開頭");
    for (const ch of chunks) {
      assert.ok(Buffer.byteLength(ch, "utf8") <= 30, `每個分片 UTF-8 長度必須 <= 30，實際=${Buffer.byteLength(ch, "utf8")}`);
      for (let i = 0; i < ch.length; i++) {
        const code = ch.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = ch.charCodeAt(i + 1);
          assert.ok(next >= 0xdc00 && next <= 0xdfff, `分片不得含有孤立 high surrogate: ${ch}`);
          i++;
        } else {
          assert.ok(!(code >= 0xdc00 && code <= 0xdfff), `分片不得含有孤立 low surrogate: ${ch}`);
        }
      }
    }
    assert.equal(ctxRun.cachePutChunked_(mockCache, "EMOJI_BOUNDARY_KEY", boundaryEmojiStr, 3600, 30), true);
    assert.equal(ctxRun.cacheGetChunked_(mockCache, "EMOJI_BOUNDARY_KEY"), boundaryEmojiStr, "Emoji 邊界分片讀回後必須 100% 還原");
  }
});

test("s21 觀察股與 list 沒有的股票用旺得富即時報價補當天 K 棒（涵蓋 1~8 項）", () => {
  const { ctx: ctxPure } = loadBackend();

  // 產生截至昨日 (2026/12/01) 的 130 個交易日 K 線，收盤固定 100（方便手算補上今日收 120 後的 MA20 = (19*100 + 120)/20 = 101）
  const prev130Days = ctxPure.alertTradingDays_("2026/12/01", 130).slice().reverse();
  const barsToYesterday = prev130Days.map((d) => [d, 100, 102, 98, 100, 1000]);
  const barsToToday = barsToYesterday.concat([["2026/12/02", 105, 110, 104, 108, 2500]]);
  // 缺前一交易日 (最後一根停在 2026/11/27，缺 2026/12/01)
  const barsMissingPrevDay = barsToYesterday.slice(0, -1);

  const makeKlineResp = (bars) => ({
    getResponseCode: () => 200,
    getContentText: () =>
      JSON.stringify({
        chart: {
          data: [
            {
              _ItemName: ["日期", "開", "高", "低", "收", "量"],
              DataPrice: bars.map((b) => [b[0].replace(/\//g, ""), b[1], b[2], b[3], b[4], b[5]]),
            },
          ],
        },
      }),
  });

  // 0. 純函式 buildDiagQuoteFromRealtime_ 與 shouldFallbackToRealtimeQuote_ 驗證
  {
    const qValid = ctxPure.buildDiagQuoteFromRealtime_(
      {
        NowDate: "2026-12-02T13:30:00.000+08:00",
        OpenPrice: 115,
        HighPrice: 122,
        LowPrice: 114,
        Price: 120,
        TotalVolume: 18600,
      },
      new Date("2026-12-02T15:05:00+08:00")
    );
    assert.equal(qValid.updateTime, "2026/12/02 15:05:00");
    assert.equal(qValid.dataTime, "12/02 13:30");
    assert.equal(qValid.open, 115);
    assert.equal(qValid.high, 122);
    assert.equal(qValid.low, 114);
    assert.equal(qValid.close, 120);
    assert.equal(qValid.volume, 18.6);

    // 缺 NowDate 時即使有 Time 或 DataPrice 亦視為無效 ("-")，不得用抓取時間代替
    const qNoNowDate = ctxPure.buildDiagQuoteFromRealtime_(
      {
        Time: "12/02 13:30",
        DataPrice: [["2026-12-02T13:30:00+08:00", 120]],
        OpenPrice: 115,
        HighPrice: 122,
        LowPrice: 114,
        Price: 120,
        TotalVolume: 18000,
      },
      "2026/12/02 15:05:00"
    );
    assert.equal(qNoNowDate.dataTime, "-", "缺 NowDate 時必須視為無效，不得改用 Time/DataPrice/抓取時間代替");
    const synNoNow = ctxPure.synthesizeTodayBar_(barsToYesterday, qNoNowDate, "2026/12/02", {
      prevTradingDay: "2026/12/01",
      code: "2382",
    });
    assert.equal(synNoNow.synthesized, false);
    assert.equal(synNoNow.reason, "data_time_not_today");

    // 原因分類檢查
    for (const r of [
      "missing_quote",
      "update_time_not_today",
      "update_time_before_1330",
      "data_time_not_today",
      "data_time_before_1330",
      "ohlc_non_positive",
      "ohlc_out_of_range",
      "invalid_volume",
    ]) {
      assert.equal(ctxPure.shouldFallbackToRealtimeQuote_({ hasTodayBar: false, reason: r }, "2382"), true, `reason=${r} 應列入補抓`);
    }
    for (const r of ["missing_prev_trading_day", "index_no_synthesis", "already_has_today", "invalid_today_key", "empty_bars"]) {
      assert.equal(ctxPure.shouldFallbackToRealtimeQuote_({ hasTodayBar: false, reason: r }, "2382"), false, `reason=${r} 不得列入補抓`);
    }
    assert.equal(ctxPure.shouldFallbackToRealtimeQuote_({ hasTodayBar: false, reason: "missing_quote" }, "TSE000"), false);
    assert.equal(ctxPure.shouldFallbackToRealtimeQuote_({ hasTodayBar: false, reason: "missing_quote" }, "OTC000"), false);
  }

  // 1, 2, 3, 5, 6, 7：綜合測試
  // 目標清單：
  // - 2330 (持股)：在 list 有合法 13:35 報價 → list 補成功 (quoteSource="list分頁")，不抓即時報價
  // - 2454 (持股)：旺得富日 K 已有今日 (2026/12/02) → 日 K 直接成功 (barSource="旺得富日K", quoteSource="")，不抓即時報價
  // - 2317 (持股)：在 list 但更新時間早於 13:30 (13:10) → 列入即時報價補抓 → 即時報價合法補成功 (quoteSource="即時報價")
  // - 2382 (觀察股，不在 list)：即時報價合法 → 補成功 (barSource="盤中報價補值", quoteSource="即時報價")，指標用到今天 K 棒 (收 120, MA20 = 101)
  // - 3008 (觀察股，不在 list)：日 K 缺前一交易日 (missing_prev_trading_day) → 不抓即時報價，列入 unupdatedCodes
  // - 3017 (觀察股，不在 list)：即時報價 NowDate 是昨天 (2026-12-01) → 不補，列入 unupdatedCodes
  // - 3231 (觀察股，不在 list)：即時報價 NowDate 早於 13:30 (13:25) → 不補，列入 unupdatedCodes
  // - 2308 (觀察股，不在 list)：即時報價缺 NowDate → 不補，列入 unupdatedCodes
  // - 2357 (觀察股，不在 list)：即時報價 OHLC 不合理 (LowPrice > OpenPrice) → 不補，列入 unupdatedCodes
  // - 2603 (觀察股，不在 list)：即時報價成交量為 0 (TotalVolume: 0) → 不補，列入 unupdatedCodes
  {
    const listRow = (code, name, updateTime, dataTime, close, open, high, low, vol) => {
      const r = new Array(30).fill("");
      r[10] = code;
      r[11] = code;
      r[12] = name;
      r[14] = updateTime;
      r[16] = dataTime;
      r[17] = "上市";
      r[18] = close;
      r[21] = open;
      r[22] = high;
      r[23] = low;
      r[27] = vol;
      return r;
    };

    const rtFetchBatches = [];
    const { ctx, cacheStore } = loadBackend({
      sheets: {
        list: [
          new Array(30).fill("表頭"),
          listRow("2330", "台積電", "2026/12/02 13:35:00", "12/02 13:30", 110, 108, 112, 107, 15000),
          listRow("2317", "鴻海", "2026/12/02 13:10:00", "12/02 13:10", 105, 104, 106, 103, 8000),
        ],
        持股: [
          ["表頭1"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["2330", "台積電", 100000, 1000, 100, 110, 10000, 0.1],
          ["2454", "聯發科", 100000, 1000, 100, 108, 8000, 0.08],
          ["2317", "鴻海", 100000, 1000, 100, 105, 5000, 0.05],
        ],
        觀察清單: [
          ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
          ["2382", "廣達", "2026/11/10", "AI", "AI", 110, "", "Y"],
          ["3008", "大立光", "2026/11/10", "光學", "光學", 100, "", "Y"],
          ["3017", "奇鋐", "2026/11/10", "散熱", "AI", 100, "", "Y"],
          ["3231", "緯創", "2026/11/10", "AI", "AI", 100, "", "Y"],
          ["2308", "台達電", "2026/11/10", "電源", "AI", 100, "", "Y"],
          ["2357", "華碩", "2026/11/10", "PC", "AI", 100, "", "Y"],
          ["2603", "長榮", "2026/11/10", "航運", "航運", 100, "", "Y"],
        ],
      },
      fetch: (url) => {
        if (url.includes("/api/stock_rt/")) {
          const code = decodeURIComponent(url.split("/api/stock_rt/")[1]);
          const rtPayloads = {
            "2317": {
              NowDate: "2026-12-02T13:30:00.000+08:00",
              OpenPrice: 104,
              HighPrice: 107,
              LowPrice: 103,
              Price: 106,
              TotalVolume: 9400,
            },
            "2382": {
              NowDate: "2026-12-02T13:30:00.000+08:00",
              OpenPrice: 115,
              HighPrice: 122,
              LowPrice: 114,
              Price: 120,
              TotalVolume: 18600,
            },
            "3017": {
              NowDate: "2026-12-01T13:30:00.000+08:00", // 昨天
              OpenPrice: 101,
              HighPrice: 103,
              LowPrice: 100,
              Price: 102,
              TotalVolume: 5000,
            },
            "3231": {
              NowDate: "2026-12-02T13:25:00.000+08:00", // 早於 13:30
              OpenPrice: 101,
              HighPrice: 103,
              LowPrice: 100,
              Price: 102,
              TotalVolume: 5000,
            },
            "2308": {
              // 缺 NowDate
              OpenPrice: 101,
              HighPrice: 103,
              LowPrice: 100,
              Price: 102,
              TotalVolume: 5000,
            },
            "2357": {
              NowDate: "2026-12-02T13:30:00.000+08:00",
              OpenPrice: 100,
              HighPrice: 103,
              LowPrice: 102, // Low > Open 不合理
              Price: 102,
              TotalVolume: 5000,
            },
            "2603": {
              NowDate: "2026-12-02T13:30:00.000+08:00",
              OpenPrice: 101,
              HighPrice: 103,
              LowPrice: 100,
              Price: 102,
              TotalVolume: 0, // 成交量為 0
            },
          };
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify(rtPayloads[code] || {}),
          };
        }
        // 日 K 請求
        if (url.includes("/2454/") || url.includes("/TSE000/")) return makeKlineResp(barsToToday);
        if (url.includes("/3008/")) return makeKlineResp(barsMissingPrevDay);
        return makeKlineResp(barsToYesterday);
      },
    });

    // 攔截 UrlFetchApp.fetchAll 記錄即時報價批次呼叫次數、請求檔數與 headers
    const origFetchAll = ctx.UrlFetchApp.fetchAll.bind(ctx.UrlFetchApp);
    ctx.UrlFetchApp.fetchAll = (reqs) => {
      const hostReqs = Array.from(reqs || []);
      if (hostReqs.some((r) => String(r.url || "").includes("/api/stock_rt/"))) {
        rtFetchBatches.push(hostReqs.map((r) => ({ url: r.url, muteHttpExceptions: r.muteHttpExceptions, headers: r.headers })));
      }
      return origFetchAll(reqs);
    };

    const runRes = ctx.runDailyTechnicalDiagnosis(false, new Date("2026-12-02T15:05:00+08:00"));
    assert.equal(runRes.ok, true);

    // #7：只呼叫一次即時報價 fetchAll，請求數等於補抓清單檔數 (7 檔：2317 + 6 檔觀察股；不含 2330、2454、3008、TSE000、OTC000)
    assert.equal(rtFetchBatches.length, 1, "即時報價補抓只能呼叫一次 fetchAll");
    const rtUrls = rtFetchBatches[0].map((r) => r.url);
    const expectedRtCodes = ["2317", "2382", "3017", "3231", "2308", "2357", "2603"];
    assert.equal(rtUrls.length, expectedRtCodes.length, "請求數必須等於補抓清單檔數");
    assert.deepEqual(
      rtUrls.map((u) => decodeURIComponent(u.split("/api/stock_rt/")[1])),
      expectedRtCodes,
      "2330(list已補)、2454(日K已有今日)、3008(缺前一日)、TSE000/OTC000(大盤) 皆不可出現在補抓請求中"
    );
    for (const reqObj of rtFetchBatches[0]) {
      assert.equal(reqObj.muteHttpExceptions, true);
      assert.equal(reqObj.headers, undefined, "請求不得帶有自訂 User-Agent 或瀏覽器標頭");
    }

    // timings 驗證 (#8)
    assert.equal(runRes.timings.realtimeRequested, 7);
    assert.equal(runRes.timings.realtimeSynthesized, 2); // 2317 與 2382
    assert.ok(typeof runRes.timings.realtimeFetchMs === "number" && runRes.timings.realtimeFetchMs >= 0);

    // 補成功與未更新清單驗證
    assert.deepEqual(Array.from(runRes.synthesizedCodes), ["2330", "2317", "2382"]);
    assert.deepEqual(Array.from(runRes.unupdatedCodes), ["3008", "3017", "3231", "2308", "2357", "2603"]);
    assert.equal(runRes.retryScheduled, true, "仍有未更新股票時照舊安排 30 分鐘重跑");

    // 補值後的 K 線不寫入快取
    assert.equal(cacheStore["OHLCV_2382_20261202_post"], undefined, "即時報價補值後的 K 線不得寫入快取");

    // API 輸出與指標驗證 (#1 & #5)
    const apiData = ctx.getMobileWatchlistData(true, "", "1");
    const d2330 = apiData.diagnosis.holdings["2330"];
    const d2454 = apiData.diagnosis.holdings["2454"];
    const d2317 = apiData.diagnosis.holdings["2317"];
    const d2382 = apiData.diagnosis.watchlist["2382"];
    const d3017 = apiData.diagnosis.watchlist["3017"];

    assert.equal(d2330.barSource, "盤中報價補值");
    assert.equal(d2330.quoteSource, "list分頁", "用 list 補的維持 list分頁");
    assert.equal(d2454.barSource, "旺得富日K");
    assert.equal(d2454.quoteSource, "");
    assert.equal(d2317.barSource, "盤中報價補值");
    assert.equal(d2317.quoteSource, "即時報價", "list 過期退路改用即時報價補成功應標示即時報價");
    assert.equal(d2317.close, 106);

    assert.equal(d2382.date, "2026/12/02");
    assert.equal(d2382.barSource, "盤中報價補值");
    assert.equal(d2382.quoteSource, "即時報價");
    assert.equal(d2382.close, 120);
    assert.equal(d2382.volume, 19); // Math.round(18600 / 1000) = 19 張
    assert.equal(d2382.ma20, 101, "MA20 應使用補進去的今日收盤 120 計算：(19*100 + 120)/20 = 101");

    assert.equal(d3017.barSource, "資料未更新");
    assert.equal(d3017.quoteSource, "");
  }

  // 4. HTTP 非 200、JSON 壞掉、fetchAll 拋錯 → 不補、不拋錯，重跑照常安排
  {
    let throwRtFetchAll = false;
    const { ctx, logs } = loadBackend({
      sheets: {
        觀察清單: [
          ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
          ["2382", "廣達", "2026/11/10", "AI", "AI", 110, "", "Y"],
          ["3017", "奇鋐", "2026/11/10", "散熱", "AI", 100, "", "Y"],
        ],
      },
      fetch: (url) => {
        if (url.includes("/api/stock_rt/2382")) {
          return { getResponseCode: () => 503, getContentText: () => "Service Unavailable" };
        }
        if (url.includes("/api/stock_rt/3017")) {
          return { getResponseCode: () => 200, getContentText: () => "{corrupted_json" };
        }
        return makeKlineResp(barsToYesterday);
      },
    });

    const origFetchAll = ctx.UrlFetchApp.fetchAll.bind(ctx.UrlFetchApp);
    ctx.UrlFetchApp.fetchAll = (reqs) => {
      const hostReqs = Array.from(reqs || []);
      if (throwRtFetchAll && hostReqs.some((r) => String(r.url || "").includes("/api/stock_rt/"))) {
        throw new Error("Simulated stock_rt timeout");
      }
      return origFetchAll(reqs);
    };

    // (4a) HTTP 503 與 JSON 壞掉
    const resHttpAndJsonErr = ctx.runDailyTechnicalDiagnosis(false, new Date("2026-12-02T15:05:00+08:00"));
    assert.equal(resHttpAndJsonErr.timings.realtimeRequested, 2);
    assert.equal(resHttpAndJsonErr.timings.realtimeSynthesized, 0);
    assert.deepEqual(Array.from(resHttpAndJsonErr.unupdatedCodes), ["2382", "3017"]);
    assert.equal(resHttpAndJsonErr.retryScheduled, true);

    // (4b) fetchAll 拋錯：記一行日誌，不拋錯，重跑照常安排
    throwRtFetchAll = true;
    const resFetchAllThrow = ctx.runDailyTechnicalDiagnosisRetry(new Date("2026-12-02T15:35:00+08:00"));
    assert.equal(resFetchAllThrow.timings.realtimeRequested, 2);
    assert.equal(resFetchAllThrow.timings.realtimeSynthesized, 0);
    assert.deepEqual(Array.from(resFetchAllThrow.unupdatedCodes), ["2382", "3017"]);
    assert.equal(resFetchAllThrow.retryScheduled, true);
    assert.equal(resFetchAllThrow.retryCount, 2);
    assert.ok(
      logs.some((l) => l.includes("技術體檢即時報價補抓 fetchAll 失敗") && l.includes("Simulated stock_rt timeout")),
      "fetchAll 拋錯時應記錄一行日誌"
    );
  }

  // 8. 13:30 前執行不抓即時報價
  {
    let rtCalledBeforeClose = false;
    const { ctx } = loadBackend({
      sheets: {
        觀察清單: [
          ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
          ["2382", "廣達", "2026/11/10", "AI", "AI", 110, "", "Y"],
        ],
      },
      fetch: (url) => {
        if (url.includes("/api/stock_rt/")) {
          rtCalledBeforeClose = true;
        }
        return makeKlineResp(barsToYesterday);
      },
    });

    const preCloseRes = ctx.runDailyTechnicalDiagnosis(true, new Date("2026-12-02T13:20:00+08:00"));
    assert.equal(rtCalledBeforeClose, false, "13:30 前執行不得抓取即時報價");
    assert.equal(preCloseRes.timings.realtimeRequested, 0);
    assert.equal(preCloseRes.timings.realtimeSynthesized, 0);
  }
});

test("s21b 修正：NowDate 嚴格 ISO 與台北完整日期核對、單檔 try/catch 失敗邊界、第 45 欄 JSON 精簡為空時 quoteSource 標示未知", () => {
  const { ctx: ctxPure } = loadBackend();
  const prev130Days = ctxPure.alertTradingDays_("2026/12/02", 130).slice().reverse();
  const barsToYesterday = prev130Days.map((d) => [d, 100, 102, 98, 100, 1000]);
  const fetchedAt = "2026/12/03 15:00:00";

  // =========================================================================
  // 1. NowDate 只接受完整、可驗證的 ISO 日期時間，並以 Asia/Taipei 核對完整 yyyy/MM/dd
  // =========================================================================
  {
    const baseQuotePayload = {
      OpenPrice: 110,
      HighPrice: 115,
      LowPrice: 109,
      Price: 114,
      TotalVolume: 12000,
    };

    // (1a) 去年同月日加尾碼 (2025-12-03T14:30garbage) -> 無效
    const qGarbage = ctxPure.buildDiagQuoteFromRealtime_(
      Object.assign({}, baseQuotePayload, { NowDate: "2025-12-03T14:30garbage" }),
      fetchedAt
    );
    assert.equal(qGarbage.dataTime, "-", "含尾碼的非標準字串必須視為無效，不得用部分正規式抽取月日");
    assert.equal(qGarbage.reason, "data_time_not_today");
    const synGarbage = ctxPure.synthesizeTodayBar_(barsToYesterday, qGarbage, "2026/12/03", {
      prevTradingDay: "2026/12/02",
      code: "2382",
    });
    assert.equal(synGarbage.synthesized, false);
    assert.equal(synGarbage.reason, "data_time_not_today");

    // (1b) 非法日曆日期 (2026-02-31T14:30:00+08:00) -> 無效
    const qInvalidCal = ctxPure.buildDiagQuoteFromRealtime_(
      Object.assign({}, baseQuotePayload, { NowDate: "2026-02-31T14:30:00+08:00" }),
      "2026/03/03 15:00:00"
    );
    assert.equal(qInvalidCal.dataTime, "-", "非法日曆日期 2026-02-31 必須視為無效（不可溢位成 03/03）");
    assert.equal(qInvalidCal.reason, "data_time_not_today");

    // (1c) 去年同月日的合法 ISO (2025-12-03T14:30:00+08:00) -> 不同日、無效
    const qLastYear = ctxPure.buildDiagQuoteFromRealtime_(
      Object.assign({}, baseQuotePayload, { NowDate: "2025-12-03T14:30:00+08:00" }),
      fetchedAt
    );
    assert.equal(qLastYear.dataTime, "-", "去年同月日的合法 ISO 因年份不同，必須視為不同日無效");
    assert.equal(qLastYear.reason, "data_time_not_today");

    // (1d) 時區跨日：UTC 字串換算到台北後是隔天或前一天 -> 依台北日期判斷
    // - 2026-12-03T16:30:00Z = 台北 2026/12/04 00:30 (隔天) -> 與抓取日 2026/12/03 不同日、無效
    const qUtcNextDay = ctxPure.buildDiagQuoteFromRealtime_(
      Object.assign({}, baseQuotePayload, { NowDate: "2026-12-03T16:30:00Z" }),
      fetchedAt
    );
    assert.equal(qUtcNextDay.dataTime, "-", "UTC 換算台北為隔天 (2026/12/04) 時必須視為不同日無效");
    assert.equal(qUtcNextDay.reason, "data_time_not_today");

    // - 2026-12-02T15:30:00Z = 台北 2026/12/02 23:30 (前一天) -> 與抓取日 2026/12/03 不同日、無效
    const qUtcPrevDay = ctxPure.buildDiagQuoteFromRealtime_(
      Object.assign({}, baseQuotePayload, { NowDate: "2026-12-02T15:30:00Z" }),
      fetchedAt
    );
    assert.equal(qUtcPrevDay.dataTime, "-", "UTC 換算台北為前一天 (2026/12/02) 時必須視為不同日無效");
    assert.equal(qUtcPrevDay.reason, "data_time_not_today");

    // - 2026-12-03T06:30:00Z = 台北 2026/12/03 14:30 (同一天) -> 有效
    const qUtcSameDay = ctxPure.buildDiagQuoteFromRealtime_(
      Object.assign({}, baseQuotePayload, { NowDate: "2026-12-03T06:30:00Z" }),
      fetchedAt
    );
    assert.equal(qUtcSameDay.dataTime, "12/03 14:30", "UTC 換算台北為同一天 14:30 應有效");
    assert.equal(qUtcSameDay.reason, undefined);

    // (1e) 今天 14:30 的合法 ISO -> 有效
    const qValidToday = ctxPure.buildDiagQuoteFromRealtime_(
      Object.assign({}, baseQuotePayload, { NowDate: "2026-12-03T14:30:00+08:00" }),
      fetchedAt
    );
    assert.equal(qValidToday.dataTime, "12/03 14:30");
    assert.equal(qValidToday.reason, undefined);
    const synValid = ctxPure.synthesizeTodayBar_(barsToYesterday, qValidToday, "2026/12/03", {
      prevTradingDay: "2026/12/02",
      code: "2382",
    });
    assert.equal(synValid.synthesized, true);
    assert.equal(synValid.reason, "ok");
  }

  // =========================================================================
  // 2. 每一檔的處理包在自己的失敗邊界內 (getResponseCode() 拋錯 / 不同日不呼叫 synthesizeTodayBar_)
  // =========================================================================
  {
    const makeKlineResp = (bars) => ({
      getResponseCode: () => 200,
      getContentText: () =>
        JSON.stringify({
          chart: {
            data: [
              {
                _ItemName: ["日期", "開", "高", "低", "收", "量"],
                DataPrice: bars.map((b) => [b[0].replace(/\//g, ""), b[1], b[2], b[3], b[4], b[5]]),
              },
            ],
          },
        }),
    });

    const synthCalledInLoop = [];
    const { ctx, logs } = loadBackend({
      sheets: {
        觀察清單: [
          ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
          ["2382", "廣達", "2026/11/10", "AI", "AI", 110, "", "Y"],
          ["3017", "奇鋐", "2026/11/10", "散熱", "AI", 100, "", "Y"],
          ["3231", "緯創", "2026/11/10", "AI", "AI", 100, "", "Y"],
        ],
      },
      fetch: (url) => {
        if (url.includes("/api/stock_rt/2382")) {
          // 模擬 getResponseCode() 直接拋錯
          return {
            getResponseCode: () => {
              throw new Error("Simulated getResponseCode exception");
            },
            getContentText: () => "{}",
          };
        }
        if (url.includes("/api/stock_rt/3017")) {
          // 模擬去年同月日 NowDate (不同日，不交給 synthesizeTodayBar_)
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({
                NowDate: "2025-12-03T14:30:00+08:00",
                OpenPrice: 105,
                HighPrice: 110,
                LowPrice: 104,
                Price: 108,
                TotalVolume: 9000,
              }),
          };
        }
        if (url.includes("/api/stock_rt/3231")) {
          // 合法今日即時報價
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({
                NowDate: "2026-12-03T14:30:00.000+08:00",
                OpenPrice: 110,
                HighPrice: 116,
                LowPrice: 109,
                Price: 115,
                TotalVolume: 15000,
              }),
          };
        }
        return makeKlineResp(barsToYesterday);
      },
    });

    // 攔截 synthesizeTodayBar_ 確認即時報價階段 (第 2 階段 quote 非 undefined) 時，不同日的 3017 不會交給 synthesizeTodayBar_
    const origSynth = ctx.synthesizeTodayBar_;
    ctx.synthesizeTodayBar_ = (bars, quote, todayKey, opts) => {
      if (quote && typeof quote === "object") {
        synthCalledInLoop.push(opts && opts.code);
      }
      return origSynth(bars, quote, todayKey, opts);
    };

    const runRes = ctx.runDailyTechnicalDiagnosis(false, new Date("2026-12-03T15:05:00+08:00"));
    assert.equal(runRes.ok, true, "單檔 getResponseCode() 拋錯時不得中斷體檢，整體仍應回傳 ok: true");
    assert.equal(runRes.timings.realtimeRequested, 3);
    assert.equal(runRes.timings.realtimeSynthesized, 1, "3231 應照常補值成功");
    assert.deepEqual(Array.from(runRes.synthesizedCodes), ["3231"]);
    assert.deepEqual(Array.from(runRes.unupdatedCodes), ["2382", "3017"], "拋錯的 2382 與不同日的 3017 皆列入 unupdatedCodes");
    assert.equal(runRes.retryScheduled, true, "重跑照常安排");
    assert.deepEqual(synthCalledInLoop, ["3231"], "NowDate 不同日的 3017 不交給 synthesizeTodayBar_");
    assert.ok(
      logs.some((l) => l.includes("code=2382") && l.includes("error_type=status_read_error") && !l.includes("Simulated")),
      "單檔拋錯應記一行只含代號與錯誤類型的日誌"
    );
  }

  // =========================================================================
  // 3. 建議項：第 45 欄 JSON 若因過長而精簡成空字串，讀回時 quoteSource 標示為「未知」，不得誤標為 list分頁
  // =========================================================================
  {
    const diagRt = ctxPure.computeStockDiagnosis_(
      "2382",
      { name: "廣達", scopeType: "觀察", market: "上市", barSource: "盤中報價補值", quoteSource: "即時報價" },
      barsToYesterday.concat([["2026/12/03", 110, 116, 109, 115, 15]]),
      barsToYesterday.concat([["2026/12/03", 110, 116, 109, 115, 15]])
    );
    assert.equal(diagRt.quoteSource, "即時報價");

    // 驗證 serializeNextDayForSheet_ 在極小 maxLen 下回傳空字串 ""
    const emptyJson = ctxPure.serializeNextDayForSheet_(diagRt.nextDay, 10, "即時報價");
    assert.equal(emptyJson, "");

    const rowWithEmptyJson = ctxPure.diagnosisToSheetRow_(diagRt, "2026/12/03 15:05:00");
    rowWithEmptyJson[44] = ""; // 模擬第 45 欄 JSON 因超長精簡為空字串

    const { ctx: ctxRead } = loadBackend({
      sheets: {
        技術體檢: [Array.from(ctxPure.DIAGNOSIS_HEADERS), rowWithEmptyJson],
      },
    });
    const apiDiag = ctxRead.readDiagnosisForApi_(
      ctxRead.SpreadsheetApp.getActiveSpreadsheet(),
      [],
      [{ code: "2382" }]
    );
    assert.equal(apiDiag.watchlist["2382"].barSource, "盤中報價補值");
    assert.equal(
      apiDiag.watchlist["2382"].quoteSource,
      "未知",
      "第 45 欄 JSON 為空字串時，讀回不得誤標為 list分頁，應標示為『未知』"
    );
  }
});

test("s22 有效背離顯示規則、技術體檢第 46 欄與 API、持股/觀察卡灰色參考標籤與不影響 Telegram/三立三破（涵蓋 1~9 項）", () => {
  const { ctx } = loadBackend();

  // 建立 25 根基礎 K 棒 (index 0..24 => n = 25, n-1 = 24, P = 3)
  const makeBars = (lastClose) => {
    const arr = [];
    for (let i = 0; i < 25; i++) {
      const d = `2026/11/${String(i + 1).padStart(2, "0")}`;
      arr.push([d, 150, 152, 148, i === 24 ? lastClose : 150, 1000]);
    }
    return arr;
  };

  // =========================================================================
  // 1. 時效邊界：ageDays 為 0（今天剛確認）、5 有效；6 無效（stale）
  //    n=25 => n-1=24, P=3：
  //    - idx=21 => confirmIdx=24 => ageDays = 24 - 24 = 0 (今天剛確認)
  //    - idx=16 => confirmIdx=19 => ageDays = 24 - 19 = 5 (有效上限)
  //    - idx=15 => confirmIdx=18 => ageDays = 24 - 18 = 6 (超過時效 -> stale)
  // =========================================================================
  {
    const bars = makeBars(148);
    const divBot = {
      bottomDivergence: true,
      bottomReasons: ["KD底背離"],
      topDivergence: false,
      topReasons: [],
    };
    const atr5 = { atr: 5 };

    // ageDays = 0 (剛確認：idx=21, confirmDate=bars[24][0]="2026/11/25")
    const stAge0 = ctx.computeDivergenceStatus_(
      bars,
      { lastLow: { idx: 21, date: "2026/11/22", low: 145.5 }, lastHigh: null },
      divBot,
      atr5,
      ctx.CONFIG.SIGNAL
    );
    assert.equal(stAge0.items.length, 1, "ageDays=0 (今天剛確認) 應為有效");
    assert.equal(stAge0.items[0].ageDays, 0);
    assert.equal(stAge0.items[0].confirmDate, "2026/11/25");
    assert.equal(stAge0.items[0].atrDist, 0.5); // (148 - 145.5) / 5 = 0.50
    assert.equal(stAge0.inactive.length, 0);

    // ageDays = 5 (idx=16, confirmIdx=19 => confirmDate="2026/11/20")
    const stAge5 = ctx.computeDivergenceStatus_(
      bars,
      { lastLow: { idx: 16, date: "2026/11/17", low: 145.5 }, lastHigh: null },
      divBot,
      atr5,
      ctx.CONFIG.SIGNAL
    );
    assert.equal(stAge5.items.length, 1, "ageDays=5 應為有效");
    assert.equal(stAge5.items[0].ageDays, 5);
    assert.equal(stAge5.items[0].confirmDate, "2026/11/20");
    assert.equal(stAge5.inactive.length, 0);

    // ageDays = 6 (idx=15, confirmIdx=18 => 24 - 18 = 6 > 5)
    const stAge6 = ctx.computeDivergenceStatus_(
      bars,
      { lastLow: { idx: 15, date: "2026/11/16", low: 145.5 }, lastHigh: null },
      divBot,
      atr5,
      ctx.CONFIG.SIGNAL
    );
    assert.equal(stAge6.items.length, 0, "ageDays=6 應超過時效無效");
    assert.deepEqual(Array.from(stAge6.inactive).map((x) => ({ side: x.side, reason: x.reason })), [
      { side: "底", reason: "stale" },
    ]);
  }

  // =========================================================================
  // 2. 距離邊界：atrDist 1.99 有效、2.00 無效 (far)、broken (< 0)；底背離與頂背離對稱各一組
  // =========================================================================
  {
    const atr10 = { atr: 10 };
    const divBot = { bottomDivergence: true, bottomReasons: ["KD底背離"], topDivergence: false, topReasons: [] };
    const divTop = { bottomDivergence: false, bottomReasons: [], topDivergence: true, topReasons: ["OSC頂背離"] };
    const pvLow100 = { lastLow: { idx: 19, date: "2026/11/20", low: 100 }, lastHigh: null };
    const pvHigh200 = { lastLow: null, lastHigh: { idx: 19, date: "2026/11/20", high: 200 } };

    // 底背離：atrDist = (119.9 - 100) / 10 = 1.99 -> 有效
    const bot199 = ctx.computeDivergenceStatus_(makeBars(119.9), pvLow100, divBot, atr10, ctx.CONFIG.SIGNAL);
    assert.equal(bot199.items.length, 1);
    assert.equal(bot199.items[0].atrDist, 1.99);

    // 底背離：atrDist = (120.0 - 100) / 10 = 2.00 -> 無效 (far)
    const bot200 = ctx.computeDivergenceStatus_(makeBars(120.0), pvLow100, divBot, atr10, ctx.CONFIG.SIGNAL);
    assert.equal(bot200.items.length, 0);
    assert.equal(bot200.inactive[0].reason, "far");

    // 底背離：收盤 99.5 < 波段低點 100 -> 無效 (broken)
    const botBroken = ctx.computeDivergenceStatus_(makeBars(99.5), pvLow100, divBot, atr10, ctx.CONFIG.SIGNAL);
    assert.equal(botBroken.items.length, 0);
    assert.equal(botBroken.inactive[0].reason, "broken");

    // 頂背離對稱：atrDist = (200 - 180.1) / 10 = 1.99 -> 有效
    const top199 = ctx.computeDivergenceStatus_(makeBars(180.1), pvHigh200, divTop, atr10, ctx.CONFIG.SIGNAL);
    assert.equal(top199.items.length, 1);
    assert.equal(top199.items[0].side, "頂");
    assert.equal(top199.items[0].atrDist, 1.99);

    // 頂背離對稱：atrDist = (200 - 180.0) / 10 = 2.00 -> 無效 (far)
    const top200 = ctx.computeDivergenceStatus_(makeBars(180.0), pvHigh200, divTop, atr10, ctx.CONFIG.SIGNAL);
    assert.equal(top200.items.length, 0);
    assert.equal(top200.inactive[0].side, "頂");
    assert.equal(top200.inactive[0].reason, "far");

    // 頂背離對稱：收盤 200.5 > 波段高點 200 -> 無效 (broken)
    const topBroken = ctx.computeDivergenceStatus_(makeBars(200.5), pvHigh200, divTop, atr10, ctx.CONFIG.SIGNAL);
    assert.equal(topBroken.items.length, 0);
    assert.equal(topBroken.inactive[0].side, "頂");
    assert.equal(topBroken.inactive[0].reason, "broken");
  }

  // =========================================================================
  // 3. ATR 為 null 或 0 -> 無效 (no_atr)
  // =========================================================================
  {
    const bars = makeBars(105);
    const pv = { lastLow: { idx: 19, date: "2026/11/20", low: 100 }, lastHigh: null };
    const divBot = { bottomDivergence: true, bottomReasons: ["KD底背離"], topDivergence: false, topReasons: [] };

    const stNullAtr = ctx.computeDivergenceStatus_(bars, pv, divBot, { atr: null }, ctx.CONFIG.SIGNAL);
    assert.equal(stNullAtr.items.length, 0);
    assert.equal(stNullAtr.inactive[0].reason, "no_atr");

    const stZeroAtr = ctx.computeDivergenceStatus_(bars, pv, divBot, { atr: 0 }, ctx.CONFIG.SIGNAL);
    assert.equal(stZeroAtr.items.length, 0);
    assert.equal(stZeroAtr.inactive[0].reason, "no_atr");
  }

  // =========================================================================
  // 4. 單項 KD、單項 OSC、雙重各一組；同時有底與頂的案例
  // =========================================================================
  {
    const bars = makeBars(150);
    const atr10 = { atr: 10 };
    const pvBoth = {
      lastLow: { idx: 19, date: "2026/11/20", low: 140 },   // atrDist = (150-140)/10 = 1.00
      lastHigh: { idx: 20, date: "2026/11/21", high: 162 }, // atrDist = (162-150)/10 = 1.20
    };

    // 單項 KD
    const stKd = ctx.computeDivergenceStatus_(
      bars,
      pvBoth,
      { bottomDivergence: true, bottomReasons: ["KD底背離"], topDivergence: false, topReasons: [] },
      atr10
    );
    assert.deepEqual(Array.from(stKd.items[0].reasons), ["KD"]);
    assert.equal(stKd.items[0].double, false);

    // 單項 OSC
    const stOsc = ctx.computeDivergenceStatus_(
      bars,
      pvBoth,
      { bottomDivergence: false, bottomReasons: [], topDivergence: true, topReasons: ["OSC頂背離"] },
      atr10
    );
    assert.deepEqual(Array.from(stOsc.items[0].reasons), ["OSC"]);
    assert.equal(stOsc.items[0].double, false);

    // 雙重 + 同時有底與頂
    const stBoth = ctx.computeDivergenceStatus_(
      bars,
      pvBoth,
      {
        bottomDivergence: true,
        bottomReasons: ["KD底背離", "OSC底背離"],
        topDivergence: true,
        topReasons: ["OSC頂背離"],
      },
      atr10
    );
    assert.equal(stBoth.items.length, 2);
    assert.equal(stBoth.items[0].side, "底");
    assert.deepEqual(Array.from(stBoth.items[0].reasons), ["KD", "OSC"]);
    assert.equal(stBoth.items[0].double, true);
    assert.equal(stBoth.items[1].side, "頂");
    assert.deepEqual(Array.from(stBoth.items[1].reasons), ["OSC"]);
    assert.equal(stBoth.items[1].double, false);
  }

  // =========================================================================
  // 5. 12/03 情境：波段低點之後大漲超過 2 倍 ATR -> items 為空
  // =========================================================================
  {
    const barsRally = makeBars(185); // 波段低點 145.5，ATR=5，大漲至 185 (距離 7.9 ATR)
    const stRally = ctx.computeDivergenceStatus_(
      barsRally,
      { lastLow: { idx: 19, date: "2026/11/23", low: 145.5 }, lastHigh: null },
      { bottomDivergence: true, bottomReasons: ["KD底背離", "OSC底背離"], topDivergence: false, topReasons: [] },
      { atr: 5 }
    );
    assert.equal(stRally.items.length, 0, "大漲超過 2 倍 ATR 後 items 必須為空");
    assert.equal(stRally.inactive[0].reason, "far");
  }

  // =========================================================================
  // 6 & 7. 工作表與 API：
  //        - 新欄『有效背離(參考)』在第 46 欄 (index 45)，既有 45 欄工作表自動補表頭
  //        - 資料未更新列新欄為空，API 回傳 []
  //        - JSON 長度上限 600 有作用
  //        - 舊列缺新欄、JSON 壞掉、不合格項目被丟掉，既有 divergence 文字不變
  // =========================================================================
  {
    const fullHeaders = Array.from(ctx.DIAGNOSIS_HEADERS);
    assert.equal(fullHeaders.length, 48);
    assert.equal(fullHeaders[44], "明日關鍵價JSON");
    assert.equal(fullHeaders[45], "有效背離(參考)");
    assert.equal(fullHeaders[46], "下降趨勢線JSON");
    assert.equal(fullHeaders[47], "趨勢圖K線JSON");

    // 既有 45 欄表在尾端補上第 46~48 欄表頭，不重排既有欄位
    const headers45 = fullHeaders.slice(0, 45);
    const row45 = headers45.map((_, i) => (i === 0 ? "'2330" : i === 1 ? "台積電" : i === 4 ? "'2026/12/03" : i === 27 ? "底背離(KD底背離)" : i === 34 ? "2026/12/03 15:05:00" : i === 35 ? "旺得富日K" : i === 44 ? "" : "-"));
    const { ctx: ctxUpg45, sheetMap: smUpg45 } = loadBackend({
      sheets: {
        技術體檢: [headers45, row45.slice()],
      },
    });
    const ssUpg45 = ctxUpg45.SpreadsheetApp.getActiveSpreadsheet();
    ctxUpg45.alertGetSheet_(ssUpg45, "技術體檢", ctxUpg45.DIAGNOSIS_HEADERS);
    assert.equal(smUpg45["技術體檢"].getMaxColumns(), 48);
    assert.deepEqual(smUpg45["技術體檢"]._data[0], fullHeaders);
    assert.deepEqual(smUpg45["技術體檢"]._data[1].slice(0, 45), row45);

    // 舊列沒有第 46 欄時，API 回傳 divergenceActive = []，且既有 divergence 欄位不變
    const apiOld45 = ctxUpg45.readDiagnosisForApi_(ssUpg45, [{ code: "2330" }], []);
    assert.deepEqual(Array.from(apiOld45.holdings["2330"].divergenceActive), []);
    assert.equal(apiOld45.holdings["2330"].divergence, "底背離(KD底背離)");

    // JSON 長度上限 600 檢查
    const sampleActiveItem = {
      side: "底",
      reasons: ["KD", "OSC"],
      double: true,
      pivotDate: "2026/11/28",
      pivotPrice: 145.5,
      confirmDate: "2026/12/01",
      ageDays: 2,
      atrDist: 1.2,
    };
    const serializedNormal = ctx.serializeDivergenceActiveForSheet_([sampleActiveItem], 600);
    assert.ok(serializedNormal.length > 0 && serializedNormal.length <= 600);
    const serializedTooTight = ctx.serializeDivergenceActiveForSheet_([sampleActiveItem], 30);
    assert.equal(serializedTooTight, "", "超過長度上限時不得截斷 JSON，應回傳空字串");

    // 資料未更新列：diagnosisToSheetRow_ 第 46 欄寫空字串
    const bars = makeBars(148);
    const diagSample = ctx.computeStockDiagnosis_("2330", { name: "台積電", barSource: "資料未更新" }, bars, bars);
    diagSample.divergenceStatus = { items: [sampleActiveItem], inactive: [] };
    diagSample.divergenceActive = [sampleActiveItem];
    const staleSheetRow = ctx.diagnosisToSheetRow_(diagSample, "資料過期（原資料日 2026/12/02）");
    assert.equal(staleSheetRow[45], "", "資料未更新的列第 46 欄必須為空字串");

    // API：JSON 壞掉、不合格項目過濾、資料過期列回傳 []
    const rowCorrupt = row45.concat(["{bad_json"]);
    rowCorrupt[0] = "'2317";
    const rowMixedValidInvalid = row45.concat([
      JSON.stringify([
        sampleActiveItem,
        { side: "中", reasons: ["KD"], double: false, pivotDate: "2026/11/28", pivotPrice: 100, confirmDate: "2026/12/01", ageDays: 1, atrDist: 0.5 },
        { side: "頂", reasons: ["RSI"], double: false, pivotDate: "2026/11/28", pivotPrice: 100, confirmDate: "2026/12/01", ageDays: 1, atrDist: 0.5 },
        { side: "頂", reasons: ["KD"], double: false, pivotDate: "2026/11/28", pivotPrice: "NaN", confirmDate: "2026/12/01", ageDays: 1, atrDist: 0.5 },
      ]),
    ]);
    rowMixedValidInvalid[0] = "'2454";
    const rowStaleWithJson = row45.concat([JSON.stringify([sampleActiveItem])]);
    rowStaleWithJson[0] = "'2382";
    rowStaleWithJson[35] = "資料未更新";

    const { ctx: ctxApi } = loadBackend({
      sheets: {
        技術體檢: [fullHeaders, rowCorrupt, rowMixedValidInvalid, rowStaleWithJson],
      },
    });
    const apiRes = ctxApi.readDiagnosisForApi_(
      ctxApi.SpreadsheetApp.getActiveSpreadsheet(),
      [{ code: "2317" }, { code: "2454" }],
      [{ code: "2382" }]
    );
    assert.deepEqual(Array.from(apiRes.holdings["2317"].divergenceActive), [], "JSON 壞掉應回傳 []");
    assert.equal(apiRes.holdings["2454"].divergenceActive.length, 1, "不合格項目應被丟掉，只留合格項目");
    assert.equal(apiRes.holdings["2454"].divergenceActive[0].side, "底");
    assert.deepEqual(Array.from(apiRes.watchlist["2382"].divergenceActive), [], "資料未更新列一律回傳 []");
  }

  // =========================================================================
  // 8 & 9. 前端渲染與不變性驗證：
  //        - 有效背離出現灰色「參考｜...」標籤與 U2 摺疊行 + 一次註記
  //        - 資料未更新時不出現
  //        - 惡意文字跳脫
  //        - 觀察卡不再顯示過期原始背離文字，但仍顯示 KD高檔鈍化(強勢)
  //        - Telegram 7 則體檢訊息與 computeThreeBreakStand_ 完全不變
  // =========================================================================
  {
    const fs = require("fs");
    const path = require("path");
    const vm = require("vm");
    const htmlContent = fs.readFileSync(path.resolve(__dirname, "..", "..", "realstock.html"), "utf8");
    const scriptMatch = htmlContent.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, "realstock.html 應包含內嵌 script");

    const domEls = {
      "watch-list": { innerHTML: "", style: {} },
      "watch-head": { innerHTML: "", style: {} },
      "watch-badge": { innerText: "", style: {} },
    };
    const feSandbox = {
      window: { addEventListener: () => {} },
      document: {
        body: { classList: { toggle: () => {}, add: () => {}, remove: () => {} } },
        getElementById: (id) => {
          if (!domEls[id]) {
            domEls[id] = {
              innerHTML: "",
              innerText: "",
              textContent: "",
              style: {},
              classList: { toggle: () => {}, add: () => {}, remove: () => {} },
            };
          }
          return domEls[id];
        },
        querySelectorAll: () => [],
        addEventListener: () => {},
      },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      location: { href: "https://example.com/realstock.html", search: "", hash: "", pathname: "/realstock.html", replace: () => {} },
      navigator: {},
      URLSearchParams,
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
      setTimeout: () => {},
      clearTimeout: () => {},
      setInterval: () => {},
      clearInterval: () => {},
    };
    vm.createContext(feSandbox);
    vm.runInContext(scriptMatch[1], feSandbox);

    // (8a) 有效背離時出現灰色參考標籤（在「★ 強於大盤」之後、防守價之前）與 U2 摺疊區文字 + 一次註記，且惡意 pivotDate 被跳脫
    const dgActive = {
      code: "2330",
      scopeType: "持股",
      standStatus: "立2(試單)",
      breakStatus: "無",
      rsText: "5日 +4.2 / 20日 +8.1 ★ 強於大盤",
      defensePriceText: "145.50 (波段低點)",
      defenseDistText: "2.5% (1.2x ATR)",
      barSource: "旺得富日K",
      signalReasons: "立底、立線",
      divergenceActive: [
        {
          side: "底",
          reasons: ["KD", "OSC"],
          double: true,
          pivotDate: '2026/11/28',
          pivotPrice: 145.5,
          confirmDate: "2026/12/01",
          ageDays: 2,
          atrDist: 1.2,
        },
        {
          side: "頂",
          reasons: ["OSC"],
          double: false,
          pivotDate: '<img src=x onerror=alert(1)>',
          pivotPrice: 160,
          confirmDate: "2026/12/02",
          ageDays: 1,
          atrDist: 0.85,
        },
      ],
    };
    const htmlActive = feSandbox.buildHoldingDiagHtml_(dgActive, "hold_2330");
    assert.ok(htmlActive.includes("參考｜底背離 KD+OSC 雙重"), "應顯示雙重底背離灰色參考標籤");
    assert.ok(htmlActive.includes("參考｜頂背離 OSC"), "應顯示單項頂背離灰色參考標籤");
    assert.ok(htmlActive.includes("color:#94a3b8;border-color:rgba(148,163,184,0.35)"), "參考標籤配色應為灰色 #94a3b8");
    const idxRs = htmlActive.indexOf("★ 強於大盤");
    const idxRef = htmlActive.indexOf("參考｜底背離 KD+OSC 雙重");
    const idxDef = htmlActive.indexOf("防守 <b>145.50");
    assert.ok(idxRs < idxRef && idxRef < idxDef, "灰色參考標籤必須在『★ 強於大盤』之後、防守價之前");
    feSandbox.showDiagDetail("hold_2330");
    const detailHtmlActive = domEls["dd-body"].innerHTML;
    assert.ok(
      detailHtmlActive.includes("📐 背離（參考）：底背離 KD+OSC 雙重｜波段低 11/28 145.50｜確認後第 2 日｜距波段點 1.20 ATR"),
      "細項彈窗應包含完整格式化背離行"
    );
    assert.equal(
      (detailHtmlActive.match(/回測期間看不出穩定預測力，不列入立破分級/g) || []).length,
      1,
      "細項彈窗無論有幾項有效背離，註記只加一次"
    );
    assert.ok(!detailHtmlActive.includes("<img src=x"), "惡意 HTML 字串必須被跳脫");
    assert.ok(detailHtmlActive.includes("&lt;img src=x onerror=alert(1)&gt;"));

    // (8b) 資料未更新時不出現參考標籤
    const dgStale = Object.assign({}, dgActive, { barSource: "資料未更新" });
    const htmlStale = feSandbox.buildHoldingDiagHtml_(dgStale, "hold_2330");
    assert.ok(!htmlStale.includes("參考｜"), "資料未更新時不得顯示背離參考標籤");

    // (8c) 觀察清單卡：不再顯示原始底背離/頂背離文字，但原始文字含 KD高檔鈍化 時只顯示 KD高檔鈍化(強勢)
    feSandbox.renderWatchlist({
      updateTime: "15:05:00",
      watchlist: [
        { code: "2382", name: "廣達", entryPrice: 300, addedDate: "2026/11/10", reason: "AI", theme: "AI" },
      ],
      diagnosis: {
        updatedAt: "2026/12/03 15:05:00",
        watchlist: {
          "2382": {
            code: "2382",
            name: "廣達",
            scopeType: "觀察",
            close: 310,
            chgPct: "+1.50%",
            maAlignment: "多頭",
            pvPatterns: "攻擊量",
            divergence: "KD高檔鈍化(強勢)、底背離(KD底背離)",
            divergenceActive: [],
            standStatus: "立2(試單)",
            breakStatus: "無",
            barSource: "旺得富日K",
          },
        },
      },
    });
    const watchHtml = domEls["watch-list"].innerHTML;
    assert.ok(watchHtml.includes("KD高檔鈍化(強勢)"), "觀察卡應保留顯示 KD高檔鈍化(強勢)");
    assert.ok(!watchHtml.includes("底背離(KD底背離)"), "觀察卡不得再顯示過期的原始背離文字");

    // (9) 不變性：同一組輸入，buildTelegramDiagnosisMessages_ 與 computeThreeBreakStand_ 在有無有效背離時輸出完全相同
    const itemWithoutDiv = {
      code: "2330",
      name: "台積電",
      scopeType: "持股",
      date: "2026/12/03",
      close: 1050,
      chgPctText: "+1.94%",
      standStatus: "立2(試單)",
      breakStatus: "無",
      signalReasons: "立底、立線",
      defensePriceText: "1010.00 (MA20)",
      defenseDistText: "3.8%",
      barSource: "旺得富日K",
      divergence: { text: "-" },
      divergenceStatus: { items: [], inactive: [] },
      divergenceActive: [],
    };
    const itemWithDiv = Object.assign({}, itemWithoutDiv, {
      divergence: { text: "底背離(KD底背離/OSC底背離)" },
      divergenceStatus: { items: [dgActive.divergenceActive[0]], inactive: [] },
      divergenceActive: [dgActive.divergenceActive[0]],
    });
    const tgMsgs1 = ctx.buildTelegramDiagnosisMessages_([itemWithoutDiv], "2026/12/03", {}, {});
    const tgMsgs2 = ctx.buildTelegramDiagnosisMessages_([itemWithDiv], "2026/12/03", {}, {});
    assert.deepEqual(
      JSON.parse(JSON.stringify(tgMsgs1)),
      JSON.parse(JSON.stringify(tgMsgs2)),
      "Telegram 7 則體檢訊息的內容與雜湊在有無背離時必須完全相同"
    );

    const bars25 = makeBars(150);
    const sig1 = ctx.computeThreeBreakStand_(bars25, { DIV_MAX_AGE_DAYS: 5, DIV_MAX_ATR_DIST: 2 });
    const sig2 = ctx.computeThreeBreakStand_(bars25, { DIV_MAX_AGE_DAYS: 99, DIV_MAX_ATR_DIST: 99 });
    assert.deepEqual(
      JSON.parse(JSON.stringify(sig1)),
      JSON.parse(JSON.stringify(sig2)),
      "computeThreeBreakStand_ 結果完全不受背離參數影響"
    );
  }
});

test("s22b 修正：距離判斷用原始值與無條件捨去輸出、第 46 欄讀回時效與距離上限檢查、修改前 HEAD 固定基準 fixture 不變性驗證", () => {
  const fs = require("fs");
  const path = require("path");
  const { ctx } = loadBackend();

  const makeBars = (lastClose) => {
    const arr = [];
    for (let i = 0; i < 25; i++) {
      const d = `2026/11/${String(i + 1).padStart(2, "0")}`;
      arr.push([d, 100, 102, 98, i === 24 ? lastClose : 100, 1000]);
    }
    return arr;
  };

  // =========================================================================
  // 1. 距離判斷用未四捨五入原始值，輸出改無條件捨去到小數 2 位（底、頂兩側皆測）
  // =========================================================================
  {
    const atr1 = { atr: 1 };
    const pvLow100 = { lastLow: { idx: 18, date: "2026/11/19", low: 100 }, lastHigh: null };
    const pvHigh200 = { lastLow: null, lastHigh: { idx: 18, date: "2026/11/19", high: 200 } };
    const divBot = { bottomDivergence: true, bottomReasons: ["KD底背離"], topDivergence: false, topReasons: [] };
    const divTop = { bottomDivergence: false, bottomReasons: [], topDivergence: true, topReasons: ["OSC頂背離"] };

    // --- 底背離 ---
    // (a) 原始值 1.996 -> 有效，atrDist = 1.99
    const bot1996 = ctx.computeDivergenceStatus_(makeBars(101.996), pvLow100, divBot, atr1, ctx.CONFIG.SIGNAL);
    assert.equal(bot1996.items.length, 1, "底背離原始值 1.996 < 2 必須有效");
    assert.equal(bot1996.items[0].atrDist, 1.99, "輸出應無條件捨去至小數 2 位為 1.99");
    assert.equal(bot1996.inactive.length, 0);

    // (b) 原始值 2.0 -> far
    const bot20 = ctx.computeDivergenceStatus_(makeBars(102.0), pvLow100, divBot, atr1, ctx.CONFIG.SIGNAL);
    assert.equal(bot20.items.length, 0);
    assert.equal(bot20.inactive[0].reason, "far");

    // (c) 原始值 1.9999999 -> 有效，atrDist = 1.99
    const bot19999999 = ctx.computeDivergenceStatus_(makeBars(101.9999999), pvLow100, divBot, atr1, ctx.CONFIG.SIGNAL);
    assert.equal(bot19999999.items.length, 1, "底背離原始值 1.9999999 < 2 必須有效");
    assert.equal(bot19999999.items[0].atrDist, 1.99);

    // (d) 原始值 -5e-10 -> broken
    const botNegTiny = ctx.computeDivergenceStatus_(makeBars(100 - 5e-10), pvLow100, divBot, atr1, ctx.CONFIG.SIGNAL);
    assert.equal(botNegTiny.items.length, 0, "底背離原始值 -5e-10 < 0 必須為 broken");
    assert.equal(botNegTiny.inactive[0].reason, "broken");

    // (e) 原始值 0 -> 有效，atrDist = 0
    const botZero = ctx.computeDivergenceStatus_(makeBars(100), pvLow100, divBot, atr1, ctx.CONFIG.SIGNAL);
    assert.equal(botZero.items.length, 1, "底背離原始值 0 應為有效");
    assert.equal(botZero.items[0].atrDist, 0);

    // --- 頂背離 ---
    // (a) 原始值 1.996 -> 有效，atrDist = 1.99
    const top1996 = ctx.computeDivergenceStatus_(makeBars(200 - 1.996), pvHigh200, divTop, atr1, ctx.CONFIG.SIGNAL);
    assert.equal(top1996.items.length, 1, "頂背離原始值 1.996 < 2 必須有效");
    assert.equal(top1996.items[0].atrDist, 1.99);

    // (b) 原始值 2.0 -> far
    const top20 = ctx.computeDivergenceStatus_(makeBars(198.0), pvHigh200, divTop, atr1, ctx.CONFIG.SIGNAL);
    assert.equal(top20.items.length, 0);
    assert.equal(top20.inactive[0].reason, "far");

    // (c) 原始值 1.9999999 -> 有效，atrDist = 1.99
    const top19999999 = ctx.computeDivergenceStatus_(makeBars(200 - 1.9999999), pvHigh200, divTop, atr1, ctx.CONFIG.SIGNAL);
    assert.equal(top19999999.items.length, 1, "頂背離原始值 1.9999999 < 2 必須有效");
    assert.equal(top19999999.items[0].atrDist, 1.99);

    // (d) 原始值 -5e-10 -> broken
    const topNegTiny = ctx.computeDivergenceStatus_(makeBars(200 + 5e-10), pvHigh200, divTop, atr1, ctx.CONFIG.SIGNAL);
    assert.equal(topNegTiny.items.length, 0, "頂背離原始值 -5e-10 < 0 必須為 broken");
    assert.equal(topNegTiny.inactive[0].reason, "broken");

    // (e) 原始值 0 -> 有效，atrDist = 0
    const topZero = ctx.computeDivergenceStatus_(makeBars(200), pvHigh200, divTop, atr1, ctx.CONFIG.SIGNAL);
    assert.equal(topZero.items.length, 1, "頂背離原始值 0 應為有效");
    assert.equal(topZero.items[0].atrDist, 0);
  }

  // =========================================================================
  // 2. 第 46 欄讀回時加上限檢查（ageDays 整數且 0 <= ageDays <= 5；atrDist 0 <= atrDist < 2）
  // =========================================================================
  {
    const baseItem = {
      side: "底",
      reasons: ["KD"],
      double: false,
      pivotDate: "2026/11/28",
      pivotPrice: 100,
      confirmDate: "2026/12/01",
      ageDays: 5,
      atrDist: 1.99,
    };
    const rawJson = JSON.stringify([
      Object.assign({}, baseItem, { ageDays: 99 }),
      Object.assign({}, baseItem, { ageDays: 5.5 }),
      Object.assign({}, baseItem, { ageDays: -1 }),
      Object.assign({}, baseItem, { atrDist: 9 }),
      Object.assign({}, baseItem, { atrDist: 2 }),
      Object.assign({}, baseItem, { atrDist: 2.00 }),
      baseItem, // 唯一合格：ageDays=5 且 atrDist=1.99
    ]);
    const parsedItems = Array.from(ctx.parseDivergenceActiveFromSheet_(rawJson));
    assert.equal(parsedItems.length, 1, "ageDays 為 99/5.5/-1 或 atrDist 為 9/2/2.00 皆須丟掉，只保留 ageDays=5 且 atrDist=1.99");
    assert.equal(parsedItems[0].ageDays, 5);
    assert.equal(parsedItems[0].atrDist, 1.99);
  }

  // =========================================================================
  // 3. 不變性測試：以修改前程式（HEAD）產生的固定基準 fixture 對照
  // =========================================================================
  {
    const baselinePath = path.resolve(__dirname, "fixtures", "s22_baseline.json");
    const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
    assert.ok(baseline.generatedFromCommit && baseline.generatedFromCommit.length === 40);

    const { ctx: ctxRun, sheetMap: smRun } = loadBackend({
      properties: { TELEGRAM_ENABLED: "Y" },
      sheets: {
        體檢快照: [Array.from(ctx.DIAG_SNAPSHOT_HEADERS)],
      },
    });

    const diagItems = [];
    for (const t of baseline.inputs.targets) {
      const d = ctxRun.computeStockDiagnosis_(t.code, t.meta, t.bars, baseline.inputs.benchBars, ctxRun.CONFIG.SIGNAL);
      diagItems.push(d);
      const expStock = baseline.expected.perStock[t.code];

      assert.equal(d.divergenceText, expStock.divergenceText, `${t.code} divergenceText 必須與修改前一致`);
      assert.equal(d.divergence.topDivergence, expStock.topDivergence);
      assert.equal(d.divergence.bottomDivergence, expStock.bottomDivergence);
      assert.equal(d.standStatus, expStock.standStatus, `${t.code} 三立分級必須與修改前一致`);
      assert.equal(d.breakStatus, expStock.breakStatus, `${t.code} 三破分級必須與修改前一致`);
      assert.equal(d.signalReasons, expStock.signalReasons, `${t.code} 立破原因必須與修改前一致`);
      assert.equal(d.defensePriceText, expStock.defensePriceText, `${t.code} 防守價文字必須與修改前一致`);
      assert.equal(d.defenseDistText, expStock.defenseDistText, `${t.code} 距防守價文字必須與修改前一致`);
      assert.deepEqual(
        JSON.parse(JSON.stringify(d.signal)),
        expStock.signal,
        `${t.code} 三立三破與防守價結構必須與修改前完全相同`
      );
      assert.deepEqual(
        JSON.parse(JSON.stringify(d.nextDay)),
        expStock.nextDay,
        `${t.code} 明日關鍵價必須與修改前完全相同`
      );
    }

    // 體檢快照列對照
    ctxRun.saveTelegramDiagSnapshotForDay_(
      baseline.todayKey,
      diagItems,
      ctxRun.SpreadsheetApp.getActiveSpreadsheet(),
      baseline.stamp
    );
    const actualSnapshotRows = JSON.parse(JSON.stringify(smRun["體檢快照"]._data.slice(1)));
    assert.deepEqual(actualSnapshotRows, baseline.expected.snapshotRows, "體檢快照列必須與修改前完全相同");

    // Telegram 7 則體檢訊息內容與雜湊對照
    const builtTg = ctxRun.buildTelegramDiagnosisMessages_(
      diagItems,
      baseline.inputs.prevSnapshotMap,
      baseline.inputs.pocketLines,
      baseline.prevDateKey,
      baseline.prevDateKey,
      {
        runInfo: { kind: "scheduled", at: "15:05" },
        now: new Date("2026-12-03T15:05:00+08:00"),
      }
    );
    assert.deepEqual(JSON.parse(JSON.stringify(builtTg.counts)), baseline.expected.telegramCounts);
    assert.equal(builtTg.indexLine, baseline.expected.telegramIndexLine);
    assert.equal(builtTg.runInfoLine, baseline.expected.telegramRunInfoLine);

    const actualTgMessages = Array.from(builtTg.messages || []).map((m) => {
      const hashContent = m.hashSource !== undefined && m.hashSource !== null
        ? String(m.hashSource)
        : [m.headerTitle].concat(Array.from(m.stableBlocks || [])).join("\n\n");
      const contentHash = ctxRun.computeTelegramHash_(hashContent);
      return {
        order: m.order,
        eventKey: m.eventKey,
        headerTitle: m.headerTitle,
        subHeaderHtml: m.subHeaderHtml,
        shouldSend: m.shouldSend,
        count: m.count,
        stableBlocks: Array.from(m.stableBlocks || []),
        hashSource: m.hashSource,
        itemHashes: m.itemHashes ? JSON.parse(JSON.stringify(m.itemHashes)) : null,
        contentHash,
      };
    });
    assert.deepEqual(
      actualTgMessages,
      baseline.expected.telegramMessages,
      "Telegram 7 則體檢訊息內容與雜湊必須與修改前 HEAD 完全相同"
    );
  }
});

test("s22c 修正：只在計算時捨去一次（抗浮點誤差且小於上限）、寫入與讀回用 Math.round 正規化後驗證與完整往返測試", () => {
  const { ctx } = loadBackend();

  const makeBars = (lastClose) => {
    const arr = [];
    for (let i = 0; i < 25; i++) {
      const d = `2026/11/${String(i + 1).padStart(2, "0")}`;
      arr.push([d, 100, 102, 98, i === 24 ? lastClose : 100, 1000]);
    }
    return arr;
  };
  const pvLow100 = { lastLow: { idx: 18, date: "2026/11/19", low: 100 }, lastHigh: null };
  const pvHigh200 = { lastLow: null, lastHigh: { idx: 18, date: "2026/11/19", high: 200 } };
  const divBot = { bottomDivergence: true, bottomReasons: ["KD底背離"], topDivergence: false, topReasons: [] };
  const divTop = { bottomDivergence: false, bottomReasons: [], topDivergence: true, topReasons: ["OSC頂背離"] };
  const atr10 = { atr: 10 };
  const atr1 = { atr: 1 };

  // =========================================================================
  // 1. 完整往返：計算 -> 序列化 -> 讀回 -> 再序列化 -> 再讀回，atrDist 維持不變
  //    指定測試值：1.15、1.14、0.29、0.57、1.99、0（底、頂兩側皆實際由計算函式產生）
  // =========================================================================
  {
    const targetDists = [1.15, 1.14, 0.29, 0.57, 1.99, 0];
    for (const expectedDist of targetDists) {
      // 底背離：pivotLow=100, atr=10, close=100 + expectedDist*10 => rawDist === expectedDist
      const closeBot = Number((100 + expectedDist * 10).toFixed(4));
      const stBot = ctx.computeDivergenceStatus_(makeBars(closeBot), pvLow100, divBot, atr10, ctx.CONFIG.SIGNAL);
      assert.equal(stBot.items.length, 1, `底背離 expectedDist=${expectedDist} 應產生 1 筆有效項目`);
      assert.equal(stBot.items[0].atrDist, expectedDist, `底背離計算端應輸出 ${expectedDist}（不得因浮點誤差少 0.01）`);

      const json1Bot = ctx.serializeDivergenceActiveForSheet_(stBot.items, 600);
      const parsed1Bot = Array.from(ctx.parseDivergenceActiveFromSheet_(json1Bot));
      assert.equal(parsed1Bot[0].atrDist, expectedDist, `第 1 次序列化->讀回後 atrDist 必須維持 ${expectedDist}`);

      const json2Bot = ctx.serializeDivergenceActiveForSheet_(parsed1Bot, 600);
      const parsed2Bot = Array.from(ctx.parseDivergenceActiveFromSheet_(json2Bot));
      assert.equal(parsed2Bot[0].atrDist, expectedDist, `第 2 次序列化->讀回後 atrDist 必須維持 ${expectedDist}`);

      // 頂背離：pivotHigh=200, atr=10, close=200 - expectedDist*10 => rawDist === expectedDist
      const closeTop = Number((200 - expectedDist * 10).toFixed(4));
      const stTop = ctx.computeDivergenceStatus_(makeBars(closeTop), pvHigh200, divTop, atr10, ctx.CONFIG.SIGNAL);
      assert.equal(stTop.items.length, 1, `頂背離 expectedDist=${expectedDist} 應產生 1 筆有效項目`);
      assert.equal(stTop.items[0].atrDist, expectedDist);
      const json1Top = ctx.serializeDivergenceActiveForSheet_(stTop.items, 600);
      const parsed1Top = Array.from(ctx.parseDivergenceActiveFromSheet_(json1Top));
      const json2Top = ctx.serializeDivergenceActiveForSheet_(parsed1Top, 600);
      const parsed2Top = Array.from(ctx.parseDivergenceActiveFromSheet_(json2Top));
      assert.equal(parsed2Top[0].atrDist, expectedDist);
    }
  }

  // =========================================================================
  // 2. 計算端：
  //    - 原始值 1.15 -> 1.15（不得是 1.14）
  //    - 1.996 -> 1.99
  //    - 1.9999999999 -> 1.99（不得是 2.00）
  // =========================================================================
  {
    const st115 = ctx.computeDivergenceStatus_(makeBars(101.15), pvLow100, divBot, atr1, ctx.CONFIG.SIGNAL);
    assert.equal(st115.items.length, 1);
    assert.equal(st115.items[0].atrDist, 1.15, "原始值 1.15 輸出必須為 1.15，不得是 1.14");

    const st1996 = ctx.computeDivergenceStatus_(makeBars(101.996), pvLow100, divBot, atr1, ctx.CONFIG.SIGNAL);
    assert.equal(st1996.items.length, 1);
    assert.equal(st1996.items[0].atrDist, 1.99, "1.996 輸出必須為 1.99");

    const stNear2 = ctx.computeDivergenceStatus_(makeBars(101.9999999999), pvLow100, divBot, atr1, ctx.CONFIG.SIGNAL);
    assert.equal(stNear2.items.length, 1);
    assert.equal(stNear2.items[0].atrDist, 1.99, "1.9999999999 輸出必須保證小於上限為 1.99，不得是 2.00");
  }

  // =========================================================================
  // 3. 讀回端：
  //    - 1.994 -> 1.99，保留
  //    - 1.996 -> 2.00，丟掉
  //    - 2 -> 丟掉
  // =========================================================================
  {
    const baseItem = {
      side: "底",
      reasons: ["KD"],
      double: false,
      pivotDate: "2026/11/28",
      pivotPrice: 100,
      confirmDate: "2026/12/01",
      ageDays: 2,
      atrDist: 1.994,
    };
    const rawReadJson = JSON.stringify([
      Object.assign({}, baseItem, { atrDist: 1.994 }),
      Object.assign({}, baseItem, { atrDist: 1.996 }),
      Object.assign({}, baseItem, { atrDist: 2 }),
    ]);
    const parsedRead = Array.from(ctx.parseDivergenceActiveFromSheet_(rawReadJson));
    assert.equal(parsedRead.length, 1, "1.996 四捨五入為 2.00 與 2 皆須丟掉，僅保留 1.994");
    assert.equal(parsedRead[0].atrDist, 1.99, "1.994 正規化後應為 1.99");
  }
});

test("s23 持股卡與觀察清單卡第二行 .d-row-sub 手機版可換行與防孤點驗證", () => {
  const vm = require("vm");
  const { ctx } = loadBackend();
  const html = ctx.buildMobileAppHtml(null, true);
  const realstockHtml = fs.readFileSync(path.resolve(__dirname, "../../realstock.html"), "utf8");

  for (const [label, src] of [
    ["buildMobileAppHtml", html],
    ["realstock.html", realstockHtml],
  ]) {
    const rowSubMatch = src.match(/\.d-row-sub\s*\{([^}]*)\}/);
    assert.ok(rowSubMatch, `${label} 應包含 .d-row-sub 樣式定義`);
    const rowSubCss = rowSubMatch[1];
    assert.ok(rowSubCss.includes("flex-wrap: wrap"), `${label} .d-row-sub 必須設定 flex-wrap: wrap`);
    assert.ok(rowSubCss.includes("row-gap: 2px"), `${label} .d-row-sub 必須設定 row-gap: 2px`);
    assert.ok(!rowSubCss.includes("overflow: hidden"), `${label} .d-row-sub 不得再有 overflow: hidden`);
    assert.ok(!rowSubCss.includes("white-space: nowrap"), `${label} .d-row-sub 不得再有 white-space: nowrap`);
    assert.ok(!rowSubCss.includes("text-overflow: ellipsis"), `${label} .d-row-sub 不得再有 text-overflow: ellipsis`);

    const subLeftMatch = src.match(/\.d-sub-left\s*\{([^}]*)\}/);
    assert.ok(subLeftMatch, `${label} 應包含 .d-sub-left 樣式定義`);
    const subLeftCss = subLeftMatch[1];
    assert.ok(subLeftCss.includes("flex-wrap: wrap"), `${label} .d-sub-left 必須設定 flex-wrap: wrap`);
    assert.ok(subLeftCss.includes("flex-shrink: 1"), `${label} .d-sub-left 必須設定 flex-shrink: 1`);
    assert.ok(subLeftCss.includes("min-width: 0"), `${label} .d-sub-left 必須設定 min-width: 0`);

    const subGroupMatch = src.match(/\.d-sub-group\s*\{([^}]*)\}/);
    assert.ok(subGroupMatch && subGroupMatch[1].includes("white-space: nowrap"), `${label} .d-sub-group 必須設定 white-space: nowrap`);

    const subItemMatch = src.match(/\.d-sub-item\s*\{([^}]*)\}/);
    assert.ok(subItemMatch && subItemMatch[1].includes("white-space: nowrap"), `${label} .d-sub-item 必須設定 white-space: nowrap`);

    const subRtMatch = src.match(/\.d-sub-rt\s*\{([^}]*)\}/);
    assert.ok(subRtMatch, `${label} 應包含 .d-sub-rt 樣式定義`);
    assert.ok(subRtMatch[1].includes("margin-left: auto"), `${label} .d-sub-rt 必須維持 margin-left: auto`);
    assert.ok(subRtMatch[1].includes("flex-shrink: 0"), `${label} .d-sub-rt 必須維持 flex-shrink: 0`);
    assert.ok(subRtMatch[1].includes("white-space: nowrap"), `${label} .d-sub-rt 必須設定 white-space: nowrap`);

    assert.ok(src.includes("body.theme-paper .d-row-sub"), `${label} 淺色主題應包含 .d-row-sub 對應規則`);
  }

  // DOM 渲染驗證：持股卡與觀察清單卡的每個 • 分隔點都與後面的項目包在同一個 .d-sub-group 內
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch);
  const els = {};
  const getEl = (id) => {
    if (!els[id]) {
      els[id] = {
        id,
        innerHTML: "",
        innerText: "",
        textContent: "",
        style: {},
        clientWidth: 375,
        clientHeight: 200,
        getBoundingClientRect: () => ({ top: 100, left: 0, right: 375, bottom: 300, width: 375, height: 200 }),
        addEventListener: () => {},
        querySelector: () => null,
        querySelectorAll: () => [],
      };
    }
    return els[id];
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
    fetch: () => Promise.resolve({ ok: false }),
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { hash: "", pathname: "/realstock.html", search: "", reload: () => {}, replace: () => {} },
    history: { replaceState: () => {} },
    window: { innerHeight: 800, addEventListener: () => {} },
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
  vm.runInContext(scriptMatch[1], domSandbox);

  domSandbox.renderStocks({
    today: "2026/12/03",
    pocket: "combined",
    stocks: [
      {
        code: "3017",
        name: "奇鋐",
        pocket: "2",
        pocketLabel: "錢袋2",
        shares: "12,000",
        sharesNum: 12000,
        avgPrice: "1,234.56",
        cost: "14,814,720",
        costNum: 14814720,
        price: "1,315",
        priceNum: 1315,
        rateText: "+9.98%",
        isUp: true,
        lastBuyDate: "2024/03/15",
        pnlFormatted: "+965,280",
        pnlRate: "+6.52%",
        pnlRateNum: 6.52,
        weightNum: 25,
        weightText: "25.0%",
        todayPnlText: "+12,345",
      },
    ],
  });
  const holdHtml = getEl("stock-list").innerHTML;
  const holdSubLeft = holdHtml.match(/<div class="d-sub-left">([\s\S]*?)<\/div>/);
  assert.ok(holdSubLeft, "持股卡應有 .d-sub-left");
  assert.equal(
    (holdSubLeft[1].match(/<span class="d-sub-group"><span class="d-dot">•<\/span><span class="d-sub-item/g) || []).length,
    3,
    "持股卡的均價、成本、最近買進 3 個項目皆須與前面的 • 包在 .d-sub-group 中"
  );

  domSandbox.renderWatchlist({
    updateTime: "13:30",
    watchlist: [{ code: "3017", name: "奇鋐", entryPrice: "1,234.56", addedDate: "2024/03/15" }],
    diagnosis: {
      updatedAt: "2026/12/03 15:10",
      watchlist: { "3017": { code: "3017", close: "1,315.00", chgPct: "+9.98%" } },
    },
  });
  const watchHtml = getEl("watch-list").innerHTML;
  const watchSubLeft = watchHtml.match(/<div class="d-sub-left">([\s\S]*?)<\/div>/);
  assert.ok(watchSubLeft, "觀察清單卡應有 .d-sub-left");
  assert.equal(
    (watchSubLeft[1].match(/<span class="d-sub-group"><span class="d-dot">•<\/span><span class="d-sub-item/g) || []).length,
    2,
    "觀察清單卡的距預計進場價、加入日 2 個項目皆須與前面的 • 包在 .d-sub-group 中"
  );
});

test("s27：持股卡字體放大 1px（僅限 #stock-list）、體檢與明日關鍵價細項改為彈出視窗、riskChip_ 顯示還差幾天與處置起迄", () => {
  const { ctx } = loadBackend();
  const fullHtml = ctx.buildMobileAppHtml(null, true);

  // 1. 驗證 CSS 字體規則：#stock-list 前綴 +1px，且股名(16px)、損益金額(16px)、損益率徽章(13px)不變
  assert.ok(fullHtml.includes(".d-stock-name { font-size: 16px;"));
  assert.ok(fullHtml.includes(".d-pnl-amount { font-size: 16px;"));
  assert.ok(fullHtml.includes(".d-pnl-badge {\n      font-size: 13px;"));
  assert.ok(fullHtml.includes("#stock-list .d-stock-code { font-size: 12px; }"));
  assert.ok(fullHtml.includes("#stock-list .rk-chip { font-size: 12px; }"));
  assert.ok(fullHtml.includes("#stock-list .d-intel-badge { font-size: 12px; }"));
  assert.ok(fullHtml.includes("#stock-list .d-row-sub, #stock-list .d-sub-rt { font-size: 12px; }"));
  assert.ok(fullHtml.includes("#stock-list .d-dot { font-size: 12px; }"));
  assert.ok(fullHtml.includes("#stock-list .d-row-today { font-size: 12px; }"));
  assert.ok(fullHtml.includes("#stock-list .d-diag-row, #stock-list .d-diag-row .diag-detail-btn { font-size: 12px; }"));
  assert.ok(fullHtml.includes("#stock-list .d-intel-list, #stock-list .d-intel-item { font-size: 12px; }"));
  assert.ok(!fullHtml.includes("#watch-list .d-row-sub"), "觀察清單不應被 +1px 規則覆寫");

  // s27b：驗證 #diag-detail-box 遮罩可垂直捲動與 .modal-box 下邊距，且 #treemap-detail-box 不變
  const diagBoxMatch = fullHtml.match(/<div id="diag-detail-box" style="([^"]+)" onclick="closeDiagDetail\(\)">\s*<div class="modal-box" style="([^"]+)" onclick="event\.stopPropagation\(\)">/);
  assert.ok(diagBoxMatch, "應有 #diag-detail-box 及其內部 .modal-box");
  assert.ok(diagBoxMatch[1].includes("overflow-y:auto"), "s27b：#diag-detail-box 遮罩 style 必須含 overflow-y:auto");
  assert.ok(diagBoxMatch[1].includes("overscroll-behavior:contain"), "s27b：#diag-detail-box 遮罩 style 必須含 overscroll-behavior:contain");
  assert.ok(diagBoxMatch[1].includes("-webkit-overflow-scrolling:touch"), "s27b：#diag-detail-box 遮罩 style 必須含 -webkit-overflow-scrolling:touch");
  assert.ok(diagBoxMatch[2].includes("margin:70px auto 24px"), "s27b：.modal-box 下邊距應為 margin:70px auto 24px");
  assert.ok(
    fullHtml.includes('<div id="treemap-detail-box" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:50;" onclick="closeTreemapDetail()">'),
    "s27b：#treemap-detail-box 維持不改"
  );

  // 2. 載入前端 inline script 驗證彈出視窗與 riskChip_
  const scriptMatch = fullHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch);
  const elements = {};
  const getEl = (id) => {
    if (!elements[id]) {
      elements[id] = {
        innerHTML: "",
        innerText: "",
        textContent: "",
        style: {},
        offsetParent: null,
        getBoundingClientRect: () => ({ top: 0 }),
        classList: { toggle: () => {} },
        querySelectorAll: () => [],
      };
    }
    return elements[id];
  };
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
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: () => {},
    clearTimeout: () => {},
    setInterval: () => {},
    clearInterval: () => {},
    location: { hash: "", pathname: "/realstock.html", search: "" },
    history: { replaceState: () => {} },
    window: { innerHeight: 800, addEventListener: () => {} },
    document: {
      visibilityState: "hidden",
      body: { classList: { toggle: () => {} } },
      addEventListener: () => {},
      getElementById: getEl,
      querySelector: () => ({ innerText: "", textContent: "", style: {}, querySelectorAll: () => [] }),
      querySelectorAll: () => [],
      createDocumentFragment: () => ({ appendChild: () => {} }),
      createElement: () => ({ style: {}, appendChild: () => {} }),
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  };
  sb.window.document = sb.document;
  vm.createContext(sb);
  vm.runInContext(scriptMatch[1], sb);

  // 驗證舊函式與狀態已移除
  assert.equal(typeof sb.toggleDiagDetail, "undefined", "toggleDiagDetail 應已移除");
  assert.equal(typeof sb.loadExpandedDiagKeys_, "undefined", "loadExpandedDiagKeys_ 應已移除");
  assert.equal(typeof sb.saveExpandedDiagKeys_, "undefined", "saveExpandedDiagKeys_ 應已移除");

  // 驗證 riskChip_ 各狀態
  const alertData = {
    alerts: {
      asOf: "2026/12/03",
      summary: { disposed: 4, high: 4, watch: 1 },
      items: {
        "2330": { level: "watch", label: "近期被注意" },
        "3017": {
          level: "high",
          label: "高風險",
          // c5 目前計數為 0，不應計入 (5-0=5)；c1 為 2/3 -> 差 1 天；w10 為 4/6 -> 差 2 天 => 取最小 1 天
          tl: { p: { c1: [2, 3], c5: [0, 5], w10: [4, 6], w30: [5, 12] } },
        },
        "3018": {
          level: "high",
          label: "高風險",
          // w10 已達 6/6 -> 差 0 天 => 已達處置門檻
          tl: { p: { c1: [1, 3], c5: [0, 5], w10: [6, 6], w30: [6, 12] } },
        },
        "3019": {
          level: "high",
          label: "高風險",
          // 無 tl => 維持 ⚠️ 高風險
        },
        "3020": {
          level: "high",
          label: "高風險",
          // 所有計數皆為 0 => 算不出來，維持 ⚠️ 高風險
          tl: { p: { c1: [0, 3], c5: [0, 5], w10: [0, 6], w30: [0, 12] } },
        },
        "6669": { level: "disposed", label: "即將處置", start: "2026/12/04", end: "2026/12/17" },
        "6670": { level: "disposed", label: "即將處置", start: "", end: "2026/12/17" },
        "2454": { level: "disposed", label: "處置中", start: "2026/11/25", end: "2026/12/10" },
        "2455": { level: "disposed", label: "處置中", start: "2026/11/25", end: "" },
      },
    },
  };
  assert.equal(sb.riskChip_(alertData, "2330"), '<span class="rk-chip rk-c-watch">近期被注意</span>');
  assert.equal(sb.riskChip_(alertData, "3017"), '<span class="rk-chip rk-c-high">⚠️ 高風險・再1天</span>');
  assert.equal(sb.riskChip_(alertData, "3018"), '<span class="rk-chip rk-c-high">⚠️ 已達處置門檻</span>');
  assert.equal(sb.riskChip_(alertData, "3019"), '<span class="rk-chip rk-c-high">⚠️ 高風險</span>');
  assert.equal(sb.riskChip_(alertData, "3020"), '<span class="rk-chip rk-c-high">⚠️ 高風險</span>');
  assert.equal(sb.riskChip_(alertData, "6669"), '<span class="rk-chip rk-c-disposed">⛔ 即將處置 12/04起</span>');
  assert.equal(sb.riskChip_(alertData, "6670"), '<span class="rk-chip rk-c-disposed">⛔ 即將處置</span>');
  assert.equal(sb.riskChip_(alertData, "2454"), '<span class="rk-chip rk-c-disposed">⛔ 處置中 至12/10</span>');
  assert.equal(sb.riskChip_(alertData, "2455"), '<span class="rk-chip rk-c-disposed">⛔ 處置中</span>');

  // 驗證 #risk-card 展開時也共用相同的 riskChip_ 輸出
  sb.toggleRisk_();
  sb.renderRisk_(alertData);
  const riskCardHtml = getEl("risk-card").innerHTML;
  assert.ok(riskCardHtml.includes("⚠️ 高風險・再1天"));
  assert.ok(riskCardHtml.includes("⚠️ 已達處置門檻"));
  assert.ok(riskCardHtml.includes("⛔ 即將處置 12/04起"));
  assert.ok(riskCardHtml.includes("⛔ 處置中 至12/10"));

  // 3. 驗證合計頁細項彈窗標題含「・錢袋1」與 XSS 跳脫防護（onclick 僅傳數字索引）
  const xssData = {
    pocket: "combined",
    stocks: [
      {
        code: "2330');alert(1)//",
        name: "台積電<script>",
        pocket: "1",
        pocketLabel: "錢袋1",
        shares: "1,000",
        avgPrice: "1,000",
        cost: "1,000,000",
        costNum: 1000000,
        marketValueNum: 1050000,
        price: "1,050",
        rateText: "+1.0%",
        pnlFormatted: "+50,000",
        pnlRate: "+5.0%",
        weightNum: 100,
        weightText: "100%",
      },
    ],
    diagnosis: {
      holdings: {
        "2330');alert(1)//": {
          code: "2330');alert(1)//",
          name: "台積電<script>",
          standStatus: "立2(試單)",
          breakStatus: "無",
          rsText: "+3.5% ★",
          signalReasons: "<img src=x onerror=alert(2)>",
          defensePriceText: "1,010.00 (MA20)",
          defenseDistText: "3.81%",
          nextDay: {
            summaryText: "明日 出場 ≤ 1005",
            conditionNote: "條件說明<b>evil</b>",
            nearestExit: { text: "1005 <svg onload=alert(3)>" },
            nearestEntry: { text: "1060" },
            breakMa: { text: "1005" },
            standMa: { text: "1015" },
            breakVolLow: { text: "995" },
            breakPivotLow: { text: "980" },
            standMomentum: { text: "1060" },
            standVolText: "42,000 張",
            atrRange: { text: "1030 ~ 1070" },
          },
        },
      },
    },
  };
  sb.renderStocks(xssData);
  const xssHoldHtml = getEl("stock-list").innerHTML;
  const btnMatch = xssHoldHtml.match(/onclick="showDiagDetail\((\d+)\)"/);
  assert.ok(btnMatch, "onclick 必須只傳入整數索引，不得將未處理字串塞入 onclick");
  getEl("diag-detail-box").scrollTop = 240;
  sb.showDiagDetail(Number(btnMatch[1]));
  assert.equal(getEl("diag-detail-box").style.display, "block", "開啟視窗時應設為 display:block");
  assert.equal(getEl("diag-detail-box").scrollTop, 0, "s27b：每次開啟視窗時應將遮罩 scrollTop 歸零");
  assert.equal(getEl("dd-title").textContent, "台積電<script>（2330');alert(1)//）・錢袋1", "合計頁標題應包含・錢袋1且以 textContent 安全寫入");
  const xssBody = getEl("dd-body").innerHTML;
  assert.ok(!xssBody.includes("<img src=x") && !xssBody.includes("<svg onload="), "視窗內容所有動態文字必須經過 esc()");
  assert.ok(xssBody.includes("&lt;img src=x onerror=alert(2)&gt;"));
  assert.ok(xssBody.includes("・破線價：1005") && xssBody.includes("・震盪區間：1030 ~ 1070"));
  sb.closeDiagDetail();
  assert.equal(getEl("diag-detail-box").style.display, "none", "點擊底色或關閉按鈕應關閉視窗");
});

test("s28：priceLevelChip_ 純函式（出場/入場三態、0.5 ATR 邊界、無 ATR、無效值、資料日逾 4 天、盤中時間注入、收盤價標示）與卡片渲染驗證", () => {
  const { ctx } = loadBackend();
  const fullHtml = ctx.buildMobileAppHtml(null, true);
  assert.ok(!fullHtml.includes(".d-nextday-main"), "s28：已移除未使用的 .d-nextday-main CSS");

  const fn = ctx.priceLevelChip_;
  assert.equal(typeof fn, "function", "應匯出純函式 priceLevelChip_");

  // 1. 出場 (exit) 三種狀態與邊界測試
  // (a) 已達：現價 < 出場價 與 現價 === 出場價；非盤中 vs 平日 09:00–13:30
  assert.equal(
    fn("exit", 1010, 1015, 20, { now: "2026-12-04T14:00:00+08:00" }),
    '<span class="pl-chip pl-exit-reached">⚠ 已達出場 1015</span>'
  );
  assert.equal(
    fn("exit", "1,015", 1015, 20, { now: "2026-12-04T09:00:00+08:00" }),
    '<span class="pl-chip pl-exit-reached">⚠ 已達出場 1015・看收盤</span>',
    "剛好等於出場價且平日 09:00 應顯示已達並加・看收盤"
  );
  assert.equal(
    fn("exit", 22.15, 22.15, 0.25, { now: "2026-12-04T13:30:00+08:00" }),
    '<span class="pl-chip pl-exit-reached">⚠ 已達出場 22.15・看收盤</span>',
    "小數價格 22.15 格式與平日 13:30 邊界"
  );
  assert.equal(
    fn("exit", 1015, 1015, 20, { now: "2026-12-04T08:59:00+08:00" }),
    '<span class="pl-chip pl-exit-reached">⚠ 已達出場 1015</span>',
    "08:59 尚未開盤不加・看收盤"
  );
  assert.equal(
    fn("exit", 1015, 1015, 20, { now: "2026-12-04T13:31:00+08:00" }),
    '<span class="pl-chip pl-exit-reached">⚠ 已達出場 1015</span>',
    "13:31 已收盤不加・看收盤"
  );
  assert.equal(
    fn("exit", 1015, 1015, 20, { now: "2026-12-05T10:00:00+08:00" }),
    '<span class="pl-chip pl-exit-reached">⚠ 已達出場 1015</span>',
    "週六 10:00 非平日不加・看收盤"
  );

  // (b) 接近：0 < 現價 - 出場價 <= 0.5 * ATR（含剛好等於 0.5 * ATR）
  // 現價 1025，出場價 1015，差 10，ATR = 20 (0.5 * ATR = 10) -> 剛好等於 0.5 ATR，距離 = 10 / 1025 = 0.9756% -> 1.0%
  assert.equal(
    fn("exit", 1025, 1015, 20, { now: "2026-12-04T10:00:00+08:00" }),
    '<span class="pl-chip pl-near">距出場 1.0%</span>',
    "剛好等於 0.5 ATR 應判為接近"
  );
  // 現價 1021，出場價 1015，差 6 <= 10，距離 = 6 / 1021 = 0.5876% -> 0.6%
  assert.equal(
    fn("exit", 1021, 1015, 20, { now: "2026-12-04T10:00:00+08:00" }),
    '<span class="pl-chip pl-near">距出場 0.6%</span>'
  );

  // (c) 遠：現價 - 出場價 > 0.5 * ATR
  // 現價 1050，出場價 1015，差 35 > 10，距離 = 35 / 1050 = 3.333% -> 3.3%
  assert.equal(
    fn("exit", "1,050", 1015, 20, { now: "2026-12-04T10:00:00+08:00" }),
    '<span class="pl-chip pl-far">出場 1015・距3.3%</span>'
  );

  // (d) 沒有 ATR 時，沒有「接近」狀態，只分「已達」和「遠」
  assert.equal(
    fn("exit", 1021, 1015, null, { now: "2026-12-04T10:00:00+08:00" }),
    '<span class="pl-chip pl-far">出場 1015・距0.6%</span>',
    "無 ATR 時即使只差 0.6% 也應歸為遠"
  );
  assert.equal(
    fn("exit", 1015, 1015, null, { now: "2026-12-04T15:00:00+08:00" }),
    '<span class="pl-chip pl-exit-reached">⚠ 已達出場 1015</span>',
    "無 ATR 時已達仍正常判定"
  );

  // 2. 入場 (entry) 三種狀態與邊界測試
  // (a) 已達：價格 >= 入場價（含剛好等於入場價），測試有/無量條件、即時價（現價）盤中 vs 收盤價（收盤）
  assert.equal(
    fn("entry", 1060, 1060, 20, { hasVolCondition: false, isClosePrice: false, now: "2026-12-04T14:00:00+08:00" }),
    '<span class="pl-chip pl-entry-reached">⚑ 已達入場 1060（現價）</span>'
  );
  assert.equal(
    fn("entry", 1065, 1060, 20, { hasVolCondition: true, isClosePrice: false, now: "2026-12-04T10:30:00+08:00" }),
    '<span class="pl-chip pl-entry-reached">⚑ 已達入場 1060・看量・看收盤（現價）</span>',
    "用即時價、有量條件且在平日盤中時應同時加・看量・看收盤（現價）"
  );
  assert.equal(
    fn("entry", 1060, 1060, 20, { hasVolCondition: true, isClosePrice: true, now: "2026-12-04T10:30:00+08:00" }),
    '<span class="pl-chip pl-entry-reached">⚑ 已達入場 1060・看量（收盤）</span>',
    "用體檢收盤價時即使在平日盤中也不加・看收盤，末尾加（收盤）"
  );

  // (b) 接近：0 < 入場價 - 價格 <= 0.5 * ATR（含剛好等於 0.5 * ATR）
  // 價格 1050，入場價 1060，差 10 === 0.5 * 20，距離 = 10 / 1050 = 0.952% -> 1.0%
  assert.equal(
    fn("entry", 1050, 1060, 20, { isClosePrice: false, now: "2026-12-04T10:00:00+08:00" }),
    '<span class="pl-chip pl-near">距入場 1.0%（現價）</span>',
    "剛好等於 0.5 ATR 且用即時價時應判為接近並標示（現價）"
  );
  assert.equal(
    fn("entry", 1054, 1060, 20, { isClosePrice: true, now: "2026-12-04T10:00:00+08:00" }),
    '<span class="pl-chip pl-near">距入場 0.6%（收盤）</span>'
  );

  // (c) 遠：入場價 - 價格 > 0.5 * ATR
  // 價格 300，入場價 310，差 10 > 0.5 * 8，距離 = 10 / 300 = 3.333% -> 3.3%
  assert.equal(
    fn("entry", 300, 310, 8, { isClosePrice: false, now: "2026-12-04T10:00:00+08:00" }),
    '<span class="pl-chip pl-far">入場 310・距3.3%（現價）</span>'
  );
  assert.equal(
    fn("entry", 300, 310, 8, { isClosePrice: true, now: "2026-12-04T10:00:00+08:00" }),
    '<span class="pl-chip pl-far">入場 310・距3.3%（收盤）</span>'
  );

  // 3. 異常與不顯示邊界：無 nextDay、available 為假、價格無法解析、資料日太舊（> 4 個日曆日）
  assert.equal(fn("exit", 1050, { available: false, price: 1015 }, 20), "");
  assert.equal(fn("exit", 1050, 1015, 20, { available: false }), "");
  assert.equal(fn("exit", 1050, 1015, 20, { nextDay: null }), "");
  assert.equal(fn("exit", "-", 1015, 20), "");
  assert.equal(fn("exit", 0, 1015, 20), "");
  assert.equal(fn("exit", -10, 1015, 20), "");
  assert.equal(fn("exit", "abc", 1015, 20), "");
  assert.equal(fn("exit", 1050, null, 20), "");
  assert.equal(fn("exit", 1050, 0, 20), "");
  // 資料日剛好早 4 個日曆日（2026/12/02 vs 2026/12/06）-> 顯示
  assert.ok(
    fn("exit", 1050, 1015, 20, { dataDate: "2026/12/02", today: "2026/12/06", now: "2026-12-06T10:00:00+08:00" }).includes("出場 1015・距3.3%"),
    "資料日早 4 個日曆日內仍顯示"
  );
  // 資料日早 5 個日曆日（2026/12/01 vs 2026/12/06）-> 不顯示
  assert.equal(
    fn("exit", 1050, 1015, 20, { dataDate: "2026/12/01", today: "2026/12/06", now: "2026-12-06T10:00:00+08:00" }),
    "",
    "資料日比今天早超過 4 個日曆日時不顯示標籤"
  );

  // 4. 前端渲染整合測試：持股卡現價旁標籤、觀察股用持股現價 vs 收盤價、移除卡片明日出場行並保留細項視窗
  const scriptMatch = fullHtml.match(/<script>([\s\S]*?)<\/script>/);
  const elements = {};
  const getEl = (id) => {
    if (!elements[id]) {
      elements[id] = {
        innerHTML: "",
        innerText: "",
        textContent: "",
        style: {},
        offsetParent: null,
        getBoundingClientRect: () => ({ top: 0 }),
        classList: { toggle: () => {} },
        querySelectorAll: () => [],
      };
    }
    return elements[id];
  };
  const sb = {
    console, Date, Math, JSON, String, Number, Boolean, Array, Object, RegExp, Error,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    setTimeout: () => {}, clearTimeout: () => {}, setInterval: () => {}, clearInterval: () => {},
    location: { hash: "", pathname: "/realstock.html", search: "" },
    history: { replaceState: () => {} },
    window: { innerHeight: 800, addEventListener: () => {} },
    document: {
      visibilityState: "hidden",
      body: { classList: { toggle: () => {} } },
      addEventListener: () => {},
      getElementById: getEl,
      querySelector: () => ({ innerText: "", textContent: "", style: {}, querySelectorAll: () => [] }),
      querySelectorAll: () => [],
      createDocumentFragment: () => ({ appendChild: () => {} }),
      createElement: () => ({ style: {}, appendChild: () => {} }),
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  };
  sb.window.document = sb.document;
  vm.createContext(sb);
  vm.runInContext(scriptMatch[1], sb);

  const renderData = {
    today: "2026/12/04",
    now: "2026-12-04T10:15:00+08:00",
    pocket: "1",
    stocks: [
      {
        code: "2330", name: "台積電", price: "1,050", priceNum: 1050, rateText: "+1.94%", isUp: true,
        shares: "1,000", avgPrice: "1,000.00", cost: "1,000,000", costNum: 1000000, marketValueNum: 1050000,
        pnlFormatted: "+50,000", pnlRate: "+5.00%", pnlRateNum: 5, weightNum: 60, weightText: "60.0%",
        todayPnlText: "+20,000", trend: [1040, 1045, 1050], refPrice: 1030,
      },
      {
        code: "3017", name: "奇鋐", price: "1,315", priceNum: 1315, rateText: "+9.98%", isUp: true,
        shares: "1,000", avgPrice: "1,200.00", cost: "1,200,000", costNum: 1200000, marketValueNum: 1315000,
        pnlFormatted: "+115,000", pnlRate: "+9.58%", pnlRateNum: 9.58, weightNum: 40, weightText: "40.0%",
        todayPnlText: "+30,000",
      },
    ],
    watchlist: [
      // 3017 同時是持股（現價 1,315 >= 入場價 1310）-> 用持股現價，不加（收盤），平日盤中加・看量・看收盤
      { code: "3017", name: "奇鋐", entryPrice: 1250, addedDate: "2026/11/01" },
      // 2454 非持股（體檢收盤價 1,290，入場價 1300，ATR 25）-> 用收盤價，加（收盤）
      { code: "2454", name: "聯發科", entryPrice: 1250, addedDate: "2026/11/10" },
    ],
    diagnosis: {
      updatedAt: "2026/12/04 15:10",
      dataDate: "2026/12/04",
      holdings: {
        "2330": {
          code: "2330", name: "台積電", standStatus: "立3(確認)", breakStatus: "無",
          defensePriceText: "1,020.00 (MA20)", defenseDistText: "2.86%",
          nextDay: {
            summaryText: "明日 出場 ≤ 1015／入場 ≥ 1060",
            nearestExit: { available: true, price: 1015, text: "≤ 1015（破線）" },
            nearestEntry: { available: true, price: 1060, text: "≥ 1060（立勢）" },
            atrRange: { atr14: 20, text: "1030 ~ 1070" },
          },
        },
        "3017": {
          code: "3017", name: "奇鋐", standStatus: "立2(試單)", breakStatus: "無",
          defensePriceText: "1,307.00 (大量低)", defenseDistText: "0.61%",
          nextDay: {
            summaryText: "明日 出場 ≤ 1307／入場 ≥ 1320",
            nearestExit: { available: true, price: 1307, text: "≤ 1307（破量低）" },
            atrRange: { atr14: 20, text: "1295 ~ 1335" },
          },
        },
      },
      watchlist: {
        "3017": {
          code: "3017", name: "奇鋐", close: "1,300.00", chgPct: "+8.00%",
          standStatus: "立2(試單)", breakStatus: "無",
          nextDay: {
            summaryText: "明日 出場 ≤ 1250／入場 ≥ 1310",
            nearestEntry: { available: true, price: 1310, requiresMomentumVol: true, volRequired: 18500, text: "≥ 1310（立勢；需量 ≥ 18500 張）" },
            atrRange: { atr14: 20, text: "1280 ~ 1320" },
          },
        },
        "2454": {
          code: "2454", name: "聯發科", close: "1,290.00", chgPct: "+1.18%",
          standStatus: "立1(觀察)", breakStatus: "無",
          nextDay: {
            summaryText: "明日 出場 ≤ 1260／入場 ≥ 1300",
            nearestEntry: { available: true, price: 1300, requiresMomentumVol: false, text: "≥ 1300（立線）" },
            atrRange: { atr14: 25, text: "1265 ~ 1315" },
          },
        },
      },
    },
  };

  sb.renderStocks(renderData);
  sb.renderWatchlist(renderData);
  const hOut = getEl("stock-list").innerHTML;
  const wOut = getEl("watch-list").innerHTML;

  // 驗證持股卡標籤位置在 (+1.94%) 之後、.mini-spark 之前
  const idxRate = hOut.indexOf("(+1.94%)</span>");
  const idxExitChip = hOut.indexOf('<span class="pl-chip pl-far">出場 1015・距3.3%</span>');
  const idxSpark = hOut.indexOf('<span class="mini-spark">');
  assert.ok(idxRate !== -1 && idxExitChip > idxRate && idxSpark > idxExitChip, "出場價標籤必須在漲跌幅之後、走勢小圖之前");
  assert.ok(hOut.includes('<span class="pl-chip pl-near">距出場 0.6%</span>'), "3017 應顯示琥珀色接近標籤");
  assert.ok(!hOut.includes("明日 出場"), "持股卡片上不得再出現『明日 出場』摘要行");

  // 驗證觀察卡標籤位置在「收盤 X (漲跌%)」之後，且區分同為持股（即時價，標（現價））與非持股（收盤價，標（收盤））
  assert.ok(
    wOut.includes('收盤 1,300.00 (+8.00%)</span><span class="pl-chip pl-entry-reached">⚑ 已達入場 1310・看量・看收盤（現價）</span>'),
    "3017 同時為持股時應採用持股現價 1,315 判定已達入場 1310，加・看量・看收盤（現價）"
  );
  assert.ok(
    wOut.includes('收盤 1,290.00 (+1.18%)</span><span class="pl-chip pl-near">距入場 0.8%（收盤）</span>'),
    "2454 非持股時應採用體檢收盤價 1,290 判定接近，末尾加（收盤）"
  );
  assert.ok(!wOut.includes("明日 出場"), "觀察卡片上不得再出現『明日 出場』摘要行");

  // 驗證細項視窗仍保留明日關鍵價各項
  sb.showDiagDetail("hold_1_2330");
  const modalBody = getEl("dd-body").innerHTML;
  assert.ok(modalBody.includes("🎯 明日關鍵價") && modalBody.includes("・最近出場價：≤ 1015（破線）") && modalBody.includes("・最近入場價：≥ 1060（立勢）"));
});

test("s28b：collectFinMindIntelTrigger / setupFinMindTriggers、對象涵蓋錢袋1+錢袋2+觀察股去重、三大法人快取時間規則 (6h/1h/NODATA 1h)、情報頁三大法人單行與展開表格及過期/失敗退回/XSS 驗證", () => {
  // 1. 後端：休市日略過 vs 交易日執行、setupFinMindTriggers 刪舊建新、對象涵蓋錢袋1+錢袋2+觀察股去重且名稱優先用持股
  const sheetsData = {
    持股: [
      ["表頭1"],
      ["股號", "股名", "成本", "股數"],
      ["2330", "台積電(持股名)", 1000000, 1000],
    ],
    持股2: [
      ["表頭1"],
      ["股號", "股名", "成本", "股數"],
      ["3017", "奇鋐", 500000, 1000],
      ["2330", "台積電(錢袋2名)", 500000, 500],
    ],
    觀察清單: [
      ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
      ["2330", "台積電(觀察名)", "2026/11/01", "理由", "AI", 1000, "", "Y"],
      ["2454", "聯發科", "2026/11/05", "理由", "IC", 1250, "", "Y"],
      ["9999", "未啟用股", "2026/11/06", "理由", "", 100, "", "N"],
    ],
  };
  const backendEnv = loadBackend({ sheets: sheetsData });
  const { ctx } = backendEnv;

  // (1a) setupFinMindTriggers 刪舊建新（不誤刪其他觸發器）
  const deletedHandlers = [];
  const createdSpecs = [];
  const existingTriggers = [
    { getHandlerFunction: () => "collectRawNewsMorningTrigger" },
    { getHandlerFunction: () => "collectFinMindIntelTrigger" },
  ];
  ctx.ScriptApp.getProjectTriggers = () => existingTriggers;
  ctx.ScriptApp.deleteTrigger = (t) => deletedHandlers.push(t.getHandlerFunction());
  ctx.ScriptApp.newTrigger = (handler) => {
    const spec = { handler, hour: null, days: null, tz: null };
    const builder = {
      timeBased: () => builder,
      atHour: (h) => { spec.hour = h; return builder; },
      everyDays: (d) => { spec.days = d; return builder; },
      inTimezone: (tz) => { spec.tz = tz; return builder; },
      create: () => { createdSpecs.push(spec); return {}; },
    };
    return builder;
  };
  ctx.setupFinMindTriggers();
  assert.deepEqual(deletedHandlers, ["collectFinMindIntelTrigger"], "只應刪除舊的 collectFinMindIntelTrigger");
  assert.equal(createdSpecs.length, 1);
  assert.deepEqual(createdSpecs[0], {
    handler: "collectFinMindIntelTrigger",
    hour: 21,
    days: 1,
    tz: "Asia/Taipei",
  });

  // (1b) 休市日略過 vs 交易日執行，且對象包含錢袋1 + 錢袋2 + 觀察股（去重，名稱優先用持股）
  let instCapturedCodes = null;
  let revCapturedCodes = null;
  let writtenItems = null;
  ctx.fetchFinMindInstitutionalItems_ = (codes) => {
    instCapturedCodes = JSON.parse(JSON.stringify(codes));
    return {
      items: codes.map((c) => ({ cat: "三大法人", code: c.code, name: c.name, title: "2026/12/04 三大法人買賣超", summary: "摘要", value: "+10 張" })),
      failed: [],
      limited: false,
    };
  };
  ctx.fetchFinMindRevenueItems_ = (codes) => {
    revCapturedCodes = JSON.parse(JSON.stringify(codes));
    return {
      items: codes.map((c) => ({ cat: "月營收", code: c.code, name: c.name, title: "2026/11 月營收", summary: "摘要", value: "+10%" })),
      failed: [],
      limited: false,
    };
  };
  ctx.writeIntelPart_ = (part, date, session, items) => {
    writtenItems = items;
    return { ok: true, written: items.length };
  };

  ctx.isTradingDay_ = () => false;
  const resHoliday = ctx.collectFinMindIntelTrigger();
  assert.equal(resHoliday.skipped, true, "休市日應直接略過");
  assert.equal(instCapturedCodes, null, "休市日不應呼叫抓取");

  ctx.isTradingDay_ = () => true;
  ctx.collectFinMindIntelTrigger();
  assert.deepEqual(
    instCapturedCodes,
    [
      { code: "2330", name: "台積電(持股名)" },
      { code: "3017", name: "奇鋐" },
      { code: "2454", name: "聯發科" },
    ],
    "應涵蓋錢袋1(2330)+錢袋2(3017)+啟用觀察股(2454)，去重且 2330 名稱優先採用持股名稱"
  );
  assert.deepEqual(revCapturedCodes, instCapturedCodes, "月營收也應使用同一份去重對象");
  assert.equal(writtenItems.length, 6);

  // (1c) 三大法人快取 TTL 驗證：latestDate === today 為 6h (21600s)，latestDate !== today 為 1h (3600s)，NODATA 為 1h (3600s)
  const envCache = loadBackend();
  const cachePuts = [];
  envCache.ctx.CacheService = {
    getScriptCache: () => ({
      get: () => null,
      put: (k, v, ttl) => cachePuts.push({ key: k, val: v, ttl }),
    }),
  };
  const realTodayIso = envCache.ctx.Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd");
  envCache.ctx.finMindFetch_ = (dataset, id) => {
    if (id === "2330") {
      // 最新資料日等於今天 -> 6 小時
      return {
        ok: true,
        limited: false,
        data: [{ date: realTodayIso, name: "Foreign_Investor", buy: 200000, sell: 100000 }],
      };
    }
    if (id === "3017") {
      // 最新資料日不是今天（例如 2026-12-01）-> 1 小時
      return {
        ok: true,
        limited: false,
        data: [{ date: "2026-12-01", name: "Foreign_Investor", buy: 100000, sell: 300000 }],
      };
    }
    // 空資料 -> NODATA 1 小時
    return { ok: true, limited: false, data: [] };
  };
  envCache.ctx.fetchFinMindInstitutionalItems_([
    { code: "2330", name: "台積電" },
    { code: "3017", name: "奇鋐" },
    { code: "00999", name: "無資料檔" },
  ]);
  const put2330 = cachePuts.find((p) => p.key.startsWith("FM_INST_2330_"));
  const put3017 = cachePuts.find((p) => p.key.startsWith("FM_INST_3017_"));
  const put00999 = cachePuts.find((p) => p.key.startsWith("FM_INST_00999_"));
  assert.equal(put2330.ttl, 6 * 3600, "資料日等於今天時應快取 6 小時 (21600s)");
  assert.equal(put3017.ttl, 3600, "資料日不是今天時應只快取 1 小時 (3600s)");
  assert.equal(put00999.val, "NODATA");
  assert.equal(put00999.ttl, 3600, "NODATA 負向快取應為 1 小時 (3600s)");

  // 2. 前端：用 computeInstitutionalStats_ 實際產生的 summary / value 測試 parseIntelInstLine_ 與 renderIntel
  // 構造 4 個交易日的原始列（含外資連買3日、投信連買>=4日以觸發 ≥、自營商持平、外資自營商買超12張）
  const rawRowsWithFd = [
    // Day 1 (2026-12-01): 投信買
    { date: "2026-12-01", name: "Foreign_Investor", buy: 0, sell: 500000 },
    { date: "2026-12-01", name: "Investment_Trust", buy: 100000, sell: 0 },
    { date: "2026-12-01", name: "Dealer_self", buy: 50000, sell: 0 },
    // Day 2 (2026-12-02): 外資買、投信買
    { date: "2026-12-02", name: "Foreign_Investor", buy: 1000000, sell: 0 },
    { date: "2026-12-02", name: "Investment_Trust", buy: 200000, sell: 0 },
    { date: "2026-12-02", name: "Dealer_self", buy: 30000, sell: 0 },
    // Day 3 (2026-12-03): 外資買、投信買
    { date: "2026-12-03", name: "Foreign_Investor", buy: 1500000, sell: 0 },
    { date: "2026-12-03", name: "Investment_Trust", buy: 300000, sell: 0 },
    { date: "2026-12-03", name: "Dealer_self", buy: 0, sell: 0 },
    // Day 4 (2026-12-04): 外資買1000張(連買3日)、投信買400張(連買≥4日，全部4天皆買)、自營商0張(持平)、外資自營商+12張
    { date: "2026-12-04", name: "Foreign_Investor", buy: 1000000, sell: 0 },
    { date: "2026-12-04", name: "Investment_Trust", buy: 400000, sell: 0 },
    { date: "2026-12-04", name: "Dealer_self", buy: 0, sell: 0 },
    { date: "2026-12-04", name: "Foreign_Dealer_Self", buy: 12000, sell: 0 },
  ];
  const stats1 = ctx.computeInstitutionalStats_(rawRowsWithFd);
  const instItem1 = {
    cat: "三大法人",
    code: "2330",
    name: "台積電",
    title: stats1.latestDate.replace(/-/g, "/") + " 三大法人買賣超",
    summary: stats1.summary,
    value: stats1.value,
  };
  const parsed1 = ctx.parseIntelInstLine_(instItem1, "2026/12/04");
  assert.equal(parsed1.parsedOk, true);
  assert.equal(parsed1.isStale, false, "資料日等於 diagnosis.dataDate 時不標尚未更新");
  assert.equal(parsed1.collapsedTotalText, "合計買超 1,412 張");
  assert.equal(parsed1.totalSum5dText, "5日 +4,092");
  assert.equal(parsed1.collapsedLineText, "三大法人 12/04　合計買超 1,412 張　5日 +4,092");
  assert.deepEqual(Array.from(parsed1.tags), ["投信連買 ≥ 3 日", "土洋同買"]);
  assert.equal(parsed1.rows.length, 5, "外資自營商不為 0 時應有 5 列（外資、投信、自營商、外資自營商、合計）");
  assert.equal(parsed1.rows[0].latestText, "買超 1,000 張");
  assert.equal(parsed1.rows[0].streakText, "連買 3 日");
  assert.equal(parsed1.rows[0].streakBold, true, "連買 3 日應為粗體");
  assert.equal(parsed1.rows[1].streakText, "連買 ≥4 日", "應保留 ≥ 符號");
  assert.equal(parsed1.rows[1].streakBold, true);
  assert.equal(parsed1.rows[2].latestText, "持平");
  assert.equal(parsed1.rows[2].streakText, "持平");
  assert.equal(parsed1.rows[2].streakBold, false);
  assert.equal(parsed1.rows[3].label, "外資自營商");
  assert.equal(parsed1.rows[3].latestText, "買超 12 張");
  assert.equal(parsed1.rows[4].label, "合計");
  assert.equal(parsed1.rows[4].latestText, "買超 1,412 張");
  assert.equal(parsed1.rows[4].sum5dText, "5日 +4,092");

  // 測試賣超、持平與外資自營商為 0 時不出現，以及「尚未更新」判斷
  const rawRowsSell = [
    { date: "2026-12-01", name: "Foreign_Investor", buy: 0, sell: 200000 },
    { date: "2026-12-02", name: "Foreign_Investor", buy: 0, sell: 300000 },
    { date: "2026-12-02", name: "Investment_Trust", buy: 0, sell: 100000 },
  ];
  const statsSell = ctx.computeInstitutionalStats_(rawRowsSell);
  const instItemSell = {
    cat: "三大法人",
    code: "3017",
    name: "奇鋐",
    title: statsSell.latestDate.replace(/-/g, "/") + " 三大法人買賣超",
    summary: statsSell.summary,
    value: statsSell.value,
  };
  const parsedStale = ctx.parseIntelInstLine_(instItemSell, "2026/12/04");
  assert.equal(parsedStale.parsedOk, true);
  assert.equal(parsedStale.isStale, true, "資料日 12/02 早於 diagnosis.dataDate 12/04 應標示尚未更新");
  assert.equal(parsedStale.collapsedTotalText, "合計賣超 400 張");
  assert.equal(parsedStale.rows.length, 4, "外資自營商為 0 時不應出現，共 4 列");
  assert.equal(parsedStale.rows[0].latestText, "賣超 300 張");
  assert.equal(parsedStale.rows[0].streakText, "連賣 ≥2 日");
  assert.equal(parsedStale.rows[0].streakBold, false, "連賣 2 日 (<3) 不粗體");

  const parsedNoDiagDate = ctx.parseIntelInstLine_(instItemSell, "");
  assert.equal(parsedNoDiagDate.isStale, false, "沒有 diagnosis.dataDate 時不判斷尚未更新");

  // 測試前端 renderIntel：展開明細表格、尚未更新標籤、無法人資料顯示「尚無法人資料」、解析失敗退回原文與惡意文字跳脫
  const fullHtml = ctx.buildMobileAppHtml(null, true);
  const scriptMatch = fullHtml.match(/<script>([\s\S]*?)<\/script>/);
  const elements = {};
  const getEl = (id) => {
    if (!elements[id]) {
      elements[id] = {
        innerHTML: "", innerText: "", textContent: "", style: {}, offsetParent: null,
        getBoundingClientRect: () => ({ top: 0 }), classList: { toggle: () => {} }, querySelectorAll: () => [],
      };
    }
    return elements[id];
  };
  const sb = {
    console, Date, Math, JSON, String, Number, Boolean, Array, Object, RegExp, Error,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    setTimeout: () => {}, clearTimeout: () => {}, setInterval: () => {}, clearInterval: () => {},
    location: { hash: "", pathname: "/realstock.html", search: "" },
    history: { replaceState: () => {} },
    window: { innerHeight: 800, addEventListener: () => {} },
    document: {
      visibilityState: "hidden", body: { classList: { toggle: () => {} } }, addEventListener: () => {},
      getElementById: getEl, querySelector: () => ({ innerText: "", textContent: "", style: {}, querySelectorAll: () => [] }),
      querySelectorAll: () => [], createDocumentFragment: () => ({ appendChild: () => {} }),
      createElement: () => ({ style: {}, appendChild: () => {} }),
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  };
  sb.window.document = sb.document;
  vm.createContext(sb);
  vm.runInContext(scriptMatch[1], sb);

  const intelTestData = {
    today: "2026/12/04",
    stocks: [
      { code: "2330", name: "台積電" },
      { code: "3017", name: "奇鋐" },
      { code: "2454", name: "聯發科" },
      { code: "2382", name: "廣達" },
    ],
    diagnosis: {
      dataDate: "2026/12/04",
    },
    intel: {
      date: "2026/12/04",
      writtenAt: "2026/12/04 20:30",
      parts: { 籌碼財報: { date: "2026/12/04", sessions: ["盤後"] } },
      items: [
        instItem1,
        instItemSell,
        // 2454：無法解析為標準結構且含惡意 HTML -> 應退回原文並跳脫
        {
          cat: "三大法人",
          code: "2454",
          name: "聯發科",
          title: "2026/12/04 三大法人買賣超",
          summary: "自訂格式法人摘要 <img src=x onerror=alert(9)>　【土洋同買】",
          value: "+100 張（土洋同買）",
        },
        // 2382：只有個股新聞，沒有三大法人資料 -> 應顯示「尚無法人資料」
        {
          cat: "個股",
          code: "2382",
          name: "廣達",
          date: "2026/12/04",
          title: "伺服器出貨成長",
          summary: "摘要",
          value: "重訊",
          level: "官方",
        },
      ],
    },
  };

  sb.currentData = intelTestData;
  sb.toggleIntelInstDetail("2330");
  sb.toggleIntelInstDetail("2454");
  const intelHtml = getEl("intel-list").innerHTML;

  assert.ok(intelHtml.includes("合計買超 1,412 張"), "收合列應顯示合計買超 1,412 張");
  assert.ok(intelHtml.includes('<span class="u6-inst-5d">5日 <b class="text-up">+4,092</b></span>'), "收合列應顯示 5日 +4,092");
  assert.ok(intelHtml.includes('<table class="u6-inst-table">'), "展開後應顯示明細表格");
  assert.ok(intelHtml.includes("<b>連買 3 日</b>") && intelHtml.includes("<b>連買 ≥4 日</b>"), "連買 >= 3 日應為粗體且保留 ≥");
  assert.ok(intelHtml.includes('<span class="u6-inst-stale">尚未更新</span>'), "3017 資料日 12/02 < 12/04 應顯示尚未更新");
  assert.ok(intelHtml.includes("尚無法人資料") && !intelHtml.includes("尚無今日法人資料"), "無法人資料時應顯示『尚無法人資料』");
  assert.ok(!intelHtml.includes("<img src=x"), "解析失敗退回原文時惡意字串必須經過跳脫");
  assert.ok(intelHtml.includes("自訂格式法人摘要 &lt;img src=x onerror=alert(9)&gt;"), "解析失敗時應顯示跳脫後的原文");
});

test("s28c：collectFinMindIntel 部分失敗/402/NODATA 時沿用既有舊列、Telegram 只送本次新抓項目、已出清不沿用、0 筆新項目不寫入，以及 finMindSafeMsg_ 遮罩 token 與移除網址", () => {
  const { createMockSheet } = require("./helpers/load_backend");
  const env = loadBackend({
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數"],
        ["1001", "測試甲", 100000, 1000],
        ["1002", "測試乙", 200000, 1000],
      ],
    },
  });
  const { ctx } = env;

  const toastMessages = [];
  const origGetActiveSs = ctx.SpreadsheetApp.getActiveSpreadsheet;
  ctx.SpreadsheetApp.getActiveSpreadsheet = () => {
    const s = origGetActiveSs();
    s.toast = (msg) => toastMessages.push(String(msg));
    return s;
  };
  const ss = ctx.SpreadsheetApp.getActiveSpreadsheet();

  const tgHookCalls = [];
  ctx.dispatchTelegramIntelHook_ = (part, date, session, rows) => {
    tgHookCalls.push({
      part,
      date,
      session,
      rows: rows.map((r) => ({
        cat: String(r[2]),
        code: String(r[3]).replace(/^'/, ""),
        title: String(r[5]).replace(/^'/, ""),
        summary: String(r[6]).replace(/^'/, ""),
        value: String(r[7]).replace(/^'/, ""),
      })),
    });
  };

  const makeInstItem = (code, name, dateStr, netLots) => ({
    cat: "三大法人",
    code,
    name,
    title: `${dateStr} 三大法人買賣超`,
    summary: `外資 ${netLots > 0 ? "+" : ""}${netLots} 張（5日 +500 張｜連買 3 日）　投信 +100 張（5日 +300 張｜連買 3 日）　自營商 0 張（5日 0 張｜持平）　合計 ${netLots > 0 ? "+" : ""}${netLots + 100} 張（5日 +800 張）　【投信連買 ≥ 3 日】`,
    value: `${netLots > 0 ? "+" : ""}${netLots + 100} 張（投信連買 ≥ 3 日）`,
    url: "",
    src: "FinMind",
    level: "官方",
    tc: "",
    verify: false,
  });
  const makeRevItem = (code, name, monthKey, yoyPct) => ({
    cat: "月營收",
    code,
    name,
    title: `${monthKey} 月營收`,
    summary: `${monthKey} 營收 10.00 億元　年增 +${yoyPct}%　月增 +5.0%　累計年增 +20.0%　【近12月新高】`,
    value: `+${yoyPct}%（近12月新高）`,
    url: "",
    src: "FinMind",
    level: "官方",
    tc: "",
    verify: false,
  });

  // (1a) 第 1 次執行：寫入 1001、1002 兩檔的法人與營收（共 4 筆）
  ctx.fetchFinMindInstitutionalItems_ = () => ({
    items: [
      makeInstItem("1001", "測試甲", "2026/12/01", 200),
      makeInstItem("1002", "測試乙", "2026/12/01", 300),
    ],
    failed: [],
    limited: false,
  });
  ctx.fetchFinMindRevenueItems_ = () => ({
    items: [
      makeRevItem("1001", "測試甲", "2026/10", "15.0"),
      makeRevItem("1002", "測試乙", "2026/10", "18.0"),
    ],
    failed: [],
    limited: false,
  });
  ctx.collectFinMindIntel();

  let latest = ctx.readLatestIntel_(ss);
  assert.equal(latest.items.length, 4, "第 1 次應寫入 4 筆");
  assert.equal(tgHookCalls.length, 1);
  assert.equal(tgHookCalls[0].rows.length, 4, "第 1 次全部為新抓，Telegram 收到 4 筆");
  assert.ok(toastMessages[toastMessages.length - 1].includes("沿用舊資料 0 筆"));

  // (1b) 第 2 次執行：1001 法人與營收成功、1002 法人失敗（或 NODATA）、1002 營收成功
  // -> 表中 1002 法人沿用 2026/12/01 舊列，其餘 3 筆用新的；Telegram 只收到 3 筆新項目
  ctx.fetchFinMindInstitutionalItems_ = () => ({
    items: [makeInstItem("1001", "測試甲", "2026/12/04", 500)],
    failed: ["1002"],
    limited: false,
  });
  ctx.fetchFinMindRevenueItems_ = () => ({
    items: [
      makeRevItem("1001", "測試甲", "2026/11", "25.0"),
      makeRevItem("1002", "測試乙", "2026/11", "28.0"),
    ],
    failed: [],
    limited: false,
  });
  ctx.collectFinMindIntel();

  latest = ctx.readLatestIntel_(ss);
  assert.equal(latest.items.length, 4, "1002 法人失敗時仍應保留舊列，共 4 筆");
  const item1001Inst = latest.items.find((it) => it.code === "1001" && it.cat === "三大法人");
  const item1002Inst = latest.items.find((it) => it.code === "1002" && it.cat === "三大法人");
  const item1002Rev = latest.items.find((it) => it.code === "1002" && it.cat === "月營收");
  assert.equal(item1001Inst.title, "2026/12/04 三大法人買賣超", "1001 法人應更新為新資料");
  assert.equal(item1002Inst.title, "2026/12/01 三大法人買賣超", "1002 法人應沿用 12/01 舊標題");
  assert.equal(item1002Inst.value, "+400 張（投信連買 ≥ 3 日）", "1002 法人 value 原樣保留且未雙重加引號");
  assert.equal(item1002Rev.title, "2026/11 月營收", "1002 營收應更新為 2026/11 新資料");
  assert.equal(tgHookCalls.length, 2);
  assert.deepEqual(
    Array.from(tgHookCalls[1].rows.map((r) => `${r.code}:${r.cat}`)),
    ["1001:三大法人", "1001:月營收", "1002:月營收"],
    "Telegram 只應包含本次新抓到的 3 筆，沿用的 1002 法人舊列不得進入 Telegram"
  );
  assert.ok(toastMessages[toastMessages.length - 1].includes("沿用舊資料 1 筆"));

  // (1c) 第 3 次執行：營收部分失敗（1001 營收失敗，其餘 3 筆成功）
  ctx.fetchFinMindInstitutionalItems_ = () => ({
    items: [
      makeInstItem("1001", "測試甲", "2026/12/05", 600),
      makeInstItem("1002", "測試乙", "2026/12/05", 700),
    ],
    failed: [],
    limited: false,
  });
  ctx.fetchFinMindRevenueItems_ = () => ({
    items: [makeRevItem("1002", "測試乙", "2026/11", "30.0")],
    failed: ["1001"],
    limited: false,
  });
  ctx.collectFinMindIntel();

  latest = ctx.readLatestIntel_(ss);
  assert.equal(latest.items.length, 4);
  assert.equal(latest.items.find((it) => it.code === "1001" && it.cat === "月營收").value, "+25.0%（近12月新高）", "1001 營收失敗應沿用上一輪 25.0% 舊列");
  assert.deepEqual(
    Array.from(tgHookCalls[2].rows.map((r) => `${r.code}:${r.cat}`)),
    ["1001:三大法人", "1002:三大法人", "1002:月營收"]
  );

  // (1d) 第 4 次執行：中途回 402 limited（僅 1001 法人成功，1002 法人與全部營收被略過）-> 已抓到的用新的，其餘 3 筆沿用舊列
  ctx.fetchFinMindInstitutionalItems_ = () => ({
    items: [makeInstItem("1001", "測試甲", "2026/12/06", 800)],
    failed: [],
    limited: true,
  });
  ctx.fetchFinMindRevenueItems_ = () => ({
    items: [],
    failed: [],
    limited: true,
  });
  ctx.collectFinMindIntel();

  latest = ctx.readLatestIntel_(ss);
  assert.equal(latest.items.length, 4);
  assert.equal(latest.items.find((it) => it.code === "1001" && it.cat === "三大法人").title, "2026/12/06 三大法人買賣超");
  assert.equal(latest.items.find((it) => it.code === "1002" && it.cat === "三大法人").title, "2026/12/05 三大法人買賣超", "402 略過的 1002 法人應沿用 12/05 舊列");
  assert.equal(tgHookCalls[3].rows.length, 1, "Telegram 只送唯一新抓到的 1001 法人");
  assert.ok(toastMessages[toastMessages.length - 1].includes("沿用舊資料 3 筆"));

  // (1e) 第 5 次執行：全部成功 -> 全部換成新的（沿用舊資料 0 筆）
  ctx.fetchFinMindInstitutionalItems_ = () => ({
    items: [
      makeInstItem("1001", "測試甲", "2026/12/08", 900),
      makeInstItem("1002", "測試乙", "2026/12/08", 950),
    ],
    failed: [],
    limited: false,
  });
  ctx.fetchFinMindRevenueItems_ = () => ({
    items: [
      makeRevItem("1001", "測試甲", "2026/12", "35.0"),
      makeRevItem("1002", "測試乙", "2026/12", "38.0"),
    ],
    failed: [],
    limited: false,
  });
  ctx.collectFinMindIntel();
  latest = ctx.readLatestIntel_(ss);
  assert.equal(latest.items.length, 4);
  assert.ok(latest.items.every((it) => it.title.startsWith("2026/12/08") || it.title.startsWith("2026/12 月營收")));
  assert.ok(toastMessages[toastMessages.length - 1].includes("沿用舊資料 0 筆"));

  // (1f) 已不在對象中的舊列不沿用（模擬 1002 已出清，持股只剩 1001）
  env.sheetMap["持股"] = createMockSheet("持股", [
    ["表頭1"],
    ["股號", "股名", "成本", "股數"],
    ["1001", "測試甲", 100000, 1000],
  ]);
  ctx.fetchFinMindInstitutionalItems_ = () => ({
    items: [makeInstItem("1001", "測試甲", "2026/12/09", 1000)],
    failed: [],
    limited: false,
  });
  ctx.fetchFinMindRevenueItems_ = () => ({
    items: [],
    failed: ["1001"],
    limited: false,
  });
  ctx.collectFinMindIntel();
  latest = ctx.readLatestIntel_(ss);
  assert.equal(latest.items.length, 2, "已出清的 1002 舊列不應被沿用，只剩 1001 的法人(新)與營收(沿用)");
  assert.ok(!latest.items.some((it) => it.code === "1002"), "表中不應再有 1002");

  // (1g) 本次 0 筆新 item -> 不寫入，舊資料原樣保留
  const countBeforeZero = tgHookCalls.length;
  ctx.fetchFinMindInstitutionalItems_ = () => ({ items: [], failed: ["1001"], limited: false });
  ctx.fetchFinMindRevenueItems_ = () => ({ items: [], failed: ["1001"], limited: false });
  ctx.collectFinMindIntel();
  assert.equal(tgHookCalls.length, countBeforeZero, "0 筆新 item 時不應觸發寫入與 Telegram");
  latest = ctx.readLatestIntel_(ss);
  assert.equal(latest.items.length, 2, "既有 2 筆資料應原樣保留");

  // 2. FinMind 日誌與回傳不得含 token 或請求網址（finMindSafeMsg_ 與 finMindFetch_ 驗證）
  const fakeToken = "FM_SECRET_TOK+2026/abc=99";
  const encodedFakeToken = encodeURIComponent(fakeToken);
  ctx.PropertiesService.getScriptProperties().setProperty("FINMIND_TOKEN", fakeToken);

  // (2a) 純函式 finMindSafeMsg_ 直接測試：token 原值、URI 編碼值、https?:// 網址移除與 120 字上限
  const dirtyText = `Request failed for https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockPrice&token=${encodedFakeToken} with raw=${fakeToken} and http://internal.example/path ` + "X".repeat(150);
  const cleaned = ctx.finMindSafeMsg_(dirtyText, fakeToken);
  assert.ok(!cleaned.includes(fakeToken), "不得含 token 原值");
  assert.ok(!cleaned.includes(encodedFakeToken), "不得含 encodeURIComponent(token)");
  assert.ok(!/https?:\/\//i.test(cleaned), "不得含 http:// 或 https:// 網址片段");
  assert.ok(cleaned.includes("***"), "token 應被替換為 ***");
  assert.ok(cleaned.length <= 120, `長度必須 <= 120（實際 ${cleaned.length}）`);

  // (2b) 模擬 UrlFetchApp.fetch 拋出含完整請求網址與 token 的例外
  const capturedLogs = [];
  ctx.Logger.log = (msg) => capturedLogs.push(String(msg));
  ctx.UrlFetchApp.fetch = (reqUrl) => {
    throw new Error(`Exception: Request failed for ${reqUrl} (token=${fakeToken}) returned code 502`);
  };
  const rThrow = ctx.finMindFetch_("TaiwanStockInstitutionalInvestorsBuySell", "2330", "2026-11-15", "2026-12-05");
  assert.equal(rThrow.ok, false);
  assert.ok(!JSON.stringify(rThrow).includes(fakeToken) && !JSON.stringify(rThrow).includes(encodedFakeToken));

  // (2c) 模擬回應 402 與 500 的 msg 欄位含 token 與網址
  ctx.UrlFetchApp.fetch = (reqUrl) => ({
    getResponseCode: () => 402,
    getContentText: () => JSON.stringify({ status: 402, msg: `Quota exceeded for token ${fakeToken} (${encodedFakeToken}) at ${reqUrl}` }),
  });
  const r402 = ctx.finMindFetch_("TaiwanStockInstitutionalInvestorsBuySell", "2330", "2026-11-15", "2026-12-05");
  assert.equal(r402.limited, true);

  ctx.UrlFetchApp.fetch = (reqUrl) => ({
    getResponseCode: () => 500,
    getContentText: () => JSON.stringify({ status: 500, msg: `Backend error token=${fakeToken} url=${reqUrl}` }),
  });
  const r500 = ctx.finMindFetch_("TaiwanStockMonthRevenue", "2330", "2024-01-01", "2026-12-05");
  assert.equal(r500.ok, false);

  const allLogStr = capturedLogs.join("\n");
  const allToastStr = toastMessages.join("\n");
  assert.ok(!allLogStr.includes(fakeToken), "日誌絕不得含假 token 原值");
  assert.ok(!allLogStr.includes(encodedFakeToken), "日誌絕不得含編碼後的假 token");
  assert.ok(!/https?:\/\//i.test(allLogStr), "日誌絕不得含 http/https 網址");
  assert.ok(!allToastStr.includes(fakeToken) && !allToastStr.includes(encodedFakeToken) && !/https?:\/\//i.test(allToastStr), "toast 絕不得含 token 或網址");
});

test("s28d：writeIntelPart_ 持鎖範圍內 carryOver、讀既有列失敗中止寫入（不清空不發 TG）、並行交錯寫入不覆蓋較新值，且其他呼叫端不受影響", () => {
  const env = loadBackend({
    now: new Date("2026-12-06T21:30:00+08:00"),
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數"],
        ["1001", "測試甲", 100000, 1000],
        ["1002", "測試乙", 200000, 1000],
      ],
    },
  });
  const { ctx } = env;

  const capturedLogs = [];
  ctx.Logger.log = (msg) => capturedLogs.push(String(msg));

  const tgHookCalls = [];
  ctx.dispatchTelegramIntelHook_ = (part, date, session, rows) => {
    tgHookCalls.push({
      part,
      date,
      session,
      rows: rows.map((r) => ({
        cat: String(r[2]),
        code: String(r[3]).replace(/^'/, ""),
        title: String(r[5]).replace(/^'/, ""),
        summary: String(r[6]).replace(/^'/, ""),
        value: String(r[7]).replace(/^'/, ""),
      })),
    });
  };

  const makeInstItem = (code, name, dateStr, netLots) => ({
    cat: "三大法人",
    code,
    name,
    title: `${dateStr} 三大法人買賣超`,
    summary: `外資 +${netLots} 張（5日 +500 張｜連買 3 日）　投信 +100 張（5日 +300 張｜連買 3 日）　自營商 0 張（5日 0 張｜持平）　合計 +${netLots + 100} 張（5日 +800 張）　【投信連買 ≥ 3 日】`,
    value: `+${netLots + 100} 張（投信連買 ≥ 3 日）`,
    url: "",
    src: "FinMind",
    level: "官方",
    tc: "",
    verify: false,
  });
  const makeRevItem = (code, name, monthKey, yoyPct) => ({
    cat: "月營收",
    code,
    name,
    title: `${monthKey} 月營收`,
    summary: `${monthKey} 營收 10.00 億元　年增 +${yoyPct}%　月增 +5.0%　累計年增 +20.0%　【近12月新高】`,
    value: `+${yoyPct}%（近12月新高）`,
    url: "",
    src: "FinMind",
    level: "官方",
    tc: "",
    verify: false,
  });

  const ss = ctx.SpreadsheetApp.getActiveSpreadsheet();

  // 0. 初始寫入 v0：1001(+100)、1002(+150) 與兩檔月營收
  ctx.fetchFinMindInstitutionalItems_ = () => ({
    items: [
      makeInstItem("1001", "測試甲", "2026/12/01", 100),
      makeInstItem("1002", "測試乙", "2026/12/01", 150),
    ],
    failed: [],
    limited: false,
  });
  ctx.fetchFinMindRevenueItems_ = () => ({
    items: [
      makeRevItem("1001", "測試甲", "2026/10", "10.0"),
      makeRevItem("1002", "測試乙", "2026/10", "12.0"),
    ],
    failed: [],
    limited: false,
  });
  ctx.collectFinMindIntel();

  let latest = ctx.readLatestIntel_(ss);
  assert.equal(latest.items.length, 4);
  assert.equal(tgHookCalls.length, 1);

  // 1. 讀舊資料失敗時中止寫入：下次執行只有 1001 抓成功，模擬 getRange(2, ...).getValues() 拋錯
  const intelSh = env.sheetMap["每日情報"];
  const origGetRange = intelSh.getRange.bind(intelSh);
  let throwOnRead = true;
  intelSh.getRange = (row, col, numRows, numCols) => {
    const rng = origGetRange(row, col, numRows, numCols);
    if (throwOnRead && row === 2) {
      return Object.assign({}, rng, {
        getValues: () => {
          throw new Error("Simulated Sheets transient read error SECRET_XYZ");
        },
      });
    }
    return rng;
  };

  // 直接驗證 writeIntelPart_ 回傳 read_existing_failed
  const directFailRes = ctx.writeIntelPart_(
    "籌碼財報",
    "2026/12/05",
    "盤後",
    [makeInstItem("1001", "測試甲", "2026/12/05", 300)],
    null,
    {
      carryOver: { targetCodes: ["1001", "1002"], cats: ["三大法人", "月營收"] },
      telegramItems: [makeInstItem("1001", "測試甲", "2026/12/05", 300)],
    }
  );
  assert.equal(directFailRes.ok, false);
  assert.equal(directFailRes.error, "read_existing_failed");
  assert.equal(tgHookCalls.length, 1, "讀取失敗時不得發送 Telegram");

  // 透過 collectFinMindIntel 執行（僅 1001 成功，且讀既有列拋錯）
  ctx.fetchFinMindInstitutionalItems_ = () => ({
    items: [makeInstItem("1001", "測試甲", "2026/12/05", 300)],
    failed: ["1002"],
    limited: false,
  });
  ctx.fetchFinMindRevenueItems_ = () => ({
    items: [],
    failed: ["1001", "1002"],
    limited: false,
  });
  ctx.collectFinMindIntel();
  assert.equal(tgHookCalls.length, 1, "collectFinMindIntel 讀舊資料失敗時不得發送 Telegram");
  assert.ok(
    capturedLogs.some((l) => l.includes("⚠️ 每日情報讀取既有列失敗，中止寫入")),
    "應記錄固定失敗日誌"
  );
  assert.ok(
    !capturedLogs.some((l) => l.includes("SECRET_XYZ")),
    "日誌不得洩漏原始讀取例外內容"
  );

  // 恢復正常 getRange，確認表中 1001 與 1002 的舊列（v0）原封不動保留
  throwOnRead = false;
  intelSh.getRange = origGetRange;
  latest = ctx.readLatestIntel_(ss);
  assert.equal(latest.items.length, 4, "讀取失敗中止後，表中既有 4 筆舊列必須完全不變");
  assert.equal(
    latest.items.find((it) => it.code === "1001" && it.cat === "三大法人").value,
    "+200 張（投信連買 ≥ 3 日）",
    "1001 法人仍為 v0 的 +200 張（未被覆寫）"
  );
  assert.equal(
    latest.items.find((it) => it.code === "1002" && it.cat === "三大法人").value,
    "+250 張（投信連買 ≥ 3 日）",
    "1002 法人仍為 v0 的 +250 張（未被清空）"
  );

  // 2. 並行交錯執行（A 與 B 都在鎖外完成抓取，B 先進 writeIntelPart_ 寫入、A 後進 writeIntelPart_ 寫入）
  // A 在鎖外抓到的結果：1002 失敗，只抓到 1001 法人 vA(+555)
  const itemsFetchedByA = [makeInstItem("1001", "測試甲", "2026/12/06", 555)];
  // B 在鎖外抓到的結果：1001 法人 vB(+777) 與 1002 法人 vB(+888) 皆成功，且兩檔 2026/11 月營收也成功
  const itemsFetchedByB = [
    makeInstItem("1001", "測試甲", "2026/12/05", 777),
    makeInstItem("1002", "測試乙", "2026/12/05", 888),
    makeRevItem("1001", "測試甲", "2026/11", "21.0"),
    makeRevItem("1002", "測試乙", "2026/11", "22.0"),
  ];
  const carryOpts = { targetCodes: ["1001", "1002"], cats: ["三大法人", "月營收"] };

  // B 先取得鎖並完成寫入
  const resB = ctx.writeIntelPart_("籌碼財報", "2026/12/06", "盤後", itemsFetchedByB, null, {
    carryOver: carryOpts,
    telegramItems: itemsFetchedByB,
  });
  assert.equal(resB.ok, true);
  assert.equal(resB.written, 4);
  assert.equal(resB.carried, 0);

  // A 隨後取得鎖並寫入（A 當時沒抓到 1002 法人與兩檔月營收）
  const resA = ctx.writeIntelPart_("籌碼財報", "2026/12/06", "盤後", itemsFetchedByA, null, {
    carryOver: carryOpts,
    telegramItems: itemsFetchedByA,
  });
  assert.equal(resA.ok, true);
  assert.equal(resA.written, 1);
  assert.equal(resA.carried, 3, "A 在鎖內讀取時應沿用 B 剛寫入的 1002 法人與兩檔月營收（共 3 筆）");

  latest = ctx.readLatestIntel_(ss);
  assert.equal(latest.items.length, 4);
  const after1001Inst = latest.items.find((it) => it.code === "1001" && it.cat === "三大法人");
  const after1002Inst = latest.items.find((it) => it.code === "1002" && it.cat === "三大法人");
  const after1002Rev = latest.items.find((it) => it.code === "1002" && it.cat === "月營收");
  assert.equal(after1001Inst.value, "+655 張（投信連買 ≥ 3 日）", "1001 法人應為 A 的新值 vA");
  assert.equal(
    after1002Inst.value,
    "+988 張（投信連買 ≥ 3 日）",
    "1002 法人必須保留 B 剛寫入的新值 vB（+988 張），絕不能被 B 之前的舊值 v0（+250 張）覆蓋"
  );
  assert.equal(after1002Rev.title, "2026/11 月營收", "1002 營收必須保留 B 剛寫入的 2026/11 新值");

  // 驗證 Telegram：B 只送 B 的 4 筆新項目；A 只送 A 的 1 筆新項目
  assert.equal(tgHookCalls.length, 3);
  assert.deepEqual(
    Array.from(tgHookCalls[1].rows.map((r) => `${r.code}:${r.cat}:${r.value}`)),
    [
      "1001:三大法人:+877 張（投信連買 ≥ 3 日）",
      "1002:三大法人:+988 張（投信連買 ≥ 3 日）",
      "1001:月營收:+21.0%（近12月新高）",
      "1002:月營收:+22.0%（近12月新高）",
    ],
    "B 的 Telegram 只送 B 的新項目"
  );
  assert.deepEqual(
    Array.from(tgHookCalls[2].rows.map((r) => `${r.code}:${r.cat}:${r.value}`)),
    ["1001:三大法人:+655 張（投信連買 ≥ 3 日）"],
    "A 的 Telegram 只送 A 的唯一新項目（沿用的 B 列不重送）"
  );

  // 3. 其他呼叫端（未傳 opts.carryOver，如「台股」part）行為完全不變：整批取代同 part，且不影響「籌碼財報」
  const resTw1 = ctx.writeIntelPart_("台股", "2026/12/06", "盤後", [
    { cat: "個股", code: "1001", name: "測試甲", title: "台股舊研究1", summary: "摘要1", value: "", url: "", src: "人工", level: "官方" },
    { cat: "個股", code: "1002", name: "測試乙", title: "台股舊研究2", summary: "摘要2", value: "", url: "", src: "人工", level: "官方" },
  ]);
  assert.equal(resTw1.ok, true);
  assert.equal(resTw1.carried, 0);

  const resTw2 = ctx.writeIntelPart_("台股", "2026/12/06", "盤後", [
    { cat: "個股", code: "1001", name: "測試甲", title: "台股新研究1", summary: "新摘要1", value: "", url: "", src: "人工", level: "官方" },
  ]);
  assert.equal(resTw2.ok, true);
  assert.equal(resTw2.carried, 0);

  latest = ctx.readLatestIntel_(ss);
  const twItems = latest.items.filter((it) => it.part === "台股");
  const chipItems = latest.items.filter((it) => it.part === "籌碼財報");
  assert.equal(twItems.length, 1, "未傳 carryOver 的台股 part 應整批取代為 1 筆，不沿用 1002");
  assert.equal(twItems[0].title, "台股新研究1");
  assert.equal(chipItems.length, 4, "籌碼財報 part 的 4 筆資料不受影響");
});

test("s29：淺色主題情報頁 CSS 覆寫、持股卡情報展開與情報頁共用渲染（法人/營收/新聞/徽章/退回原列法/XSS/在情報頁查看）", () => {
  const { ctx } = loadBackend({});
  const fullHtml = ctx.buildMobileAppHtml(null, true);

  // 1. 檢查淺色主題 body.theme-paper 是否已覆寫 U6 情報頁與相關元素，且移除寫死深色行內樣式
  const requiredPaperSelectors = [
    "body.theme-paper .u6-highlights-card",
    "body.theme-paper .u6-highlights-title",
    "body.theme-paper .u6-hl-row",
    "body.theme-paper .u6-hl-badge.official",
    "body.theme-paper .u6-hl-badge.risk",
    "body.theme-paper .u6-hl-badge.chip_tag",
    "body.theme-paper .u6-stock-card",
    "body.theme-paper .u6-stock-name",
    "body.theme-paper .u6-stock-code",
    "body.theme-paper .u6-role-hold",
    "body.theme-paper .u6-role-watch",
    "body.theme-paper .u6-theme-chip",
    "body.theme-paper .u6-theme-chip.pending",
    "body.theme-paper .u6-metric-line",
    "body.theme-paper .u6-metric-label",
    "body.theme-paper .u6-metric-detail",
    "body.theme-paper .u6-inst-table",
    "body.theme-paper .u6-news-list",
    "body.theme-paper .u6-news-item",
    "body.theme-paper .u6-news-title",
    "body.theme-paper .u6-news-val",
    "body.theme-paper .u6-news-orig",
    "body.theme-paper .u6-news-sum",
    "body.theme-paper .u6-badge-off",
    "body.theme-paper .u6-badge-verify",
    "body.theme-paper .u6-other-box",
    "body.theme-paper .u6-metric-toggle",
    "body.theme-paper .u6-inst-empty",
    "body.theme-paper .u6-sum-toggle",
    "body.theme-paper .d-intel-jump",
  ];
  for (const sel of requiredPaperSelectors) {
    assert.ok(fullHtml.includes(sel), `CSS 必須包含淺色主題規則：${sel}`);
  }

  // 建立前端沙箱環境
  const scriptMatch = fullHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch);
  const elements = {};
  const cardMockMap = {};
  const getEl = (id) => {
    if (!elements[id]) {
      elements[id] = {
        id,
        innerHTML: "",
        innerText: "",
        textContent: "",
        style: {},
        className: "",
        offsetParent: null,
        getBoundingClientRect: () => ({ top: 0 }),
        classList: { toggle: () => {} },
        querySelectorAll: () => [],
      };
    }
    return elements[id];
  };
  const lsStore = {};
  const scrollCalls = [];
  const timeoutCallbacks = [];
  const sb = {
    console, Date, Math, JSON, String, Number, Boolean, Array, Object, RegExp, Error,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    setTimeout: (fn, ms) => {
      timeoutCallbacks.push({ fn, ms });
      return timeoutCallbacks.length;
    },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    location: { hash: "", pathname: "/realstock.html", search: "" },
    history: { replaceState: () => {} },
    window: {
      innerHeight: 800,
      pageYOffset: 320,
      scrollY: 320,
      scrollTo: (x, y) => scrollCalls.push({ x, y }),
      addEventListener: () => {},
    },
    document: {
      visibilityState: "hidden",
      body: { classList: { toggle: () => {} } },
      addEventListener: () => {},
      getElementById: getEl,
      querySelector: (sel) => {
        const m = String(sel).match(/data-code="([^"]+)"/);
        if (m && cardMockMap[m[1]]) return cardMockMap[m[1]];
        return { innerText: "", textContent: "", style: {}, querySelectorAll: () => [] };
      },
      querySelectorAll: (sel) => {
        if (String(sel).includes(".u6-stock-card")) {
          // 依據 intel-list.innerHTML 內的 data-code 動態建立卡片元素 mock
          const html = getEl("intel-list").innerHTML || "";
          const re = /class="u6-stock-card" data-code="([^"]+)"/g;
          const out = [];
          let m;
          while ((m = re.exec(html)) !== null) {
            const c = m[1];
            if (!cardMockMap[c]) {
              const classes = new Set(["u6-stock-card"]);
              cardMockMap[c] = {
                code: c,
                scrolled: false,
                classes,
                getAttribute: (attr) => (attr === "data-code" ? c : ""),
                scrollIntoView: () => { cardMockMap[c].scrolled = true; },
                classList: {
                  add: (cls) => classes.add(cls),
                  remove: (cls) => classes.delete(cls),
                  contains: (cls) => classes.has(cls),
                },
              };
            }
            out.push(cardMockMap[c]);
          }
          return out;
        }
        return [];
      },
      createDocumentFragment: () => ({ appendChild: () => {} }),
      createElement: () => ({ style: {}, appendChild: () => {} }),
    },
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(lsStore, k) ? lsStore[k] : null),
      setItem: (k, v) => { lsStore[k] = String(v); },
      removeItem: (k) => { delete lsStore[k]; },
    },
  };
  sb.window.document = sb.document;
  vm.createContext(sb);
  vm.runInContext(scriptMatch[1], sb);

  // 確認抽出的共用函式存在
  assert.equal(typeof sb.renderIntelInstSectionHtml_, "function");
  assert.equal(typeof sb.renderIntelRevSectionHtml_, "function");
  assert.equal(typeof sb.renderIntelNewsItemHtml_, "function");
  assert.equal(typeof sb.renderHoldingIntelDetailHtml_, "function");
  assert.equal(typeof sb.jumpToIntelStockCard, "function");

  // 2. 測試資料：涵蓋買超/賣超/持平/連買>=4/標籤/尚未更新/無法人資料/解析失敗退回原文/營收/新聞三種標籤/舊日期/原題/非https/股癌/無情報
  const testData = {
    today: "2026/12/04",
    pocket: "1",
    diagnosis: { dataDate: "2026/12/04" },
    stocks: [
      { code: "2330", name: "台積電", shares: "1,000", avgPrice: "1,000", cost: "1,000,000", costNum: 1000000, price: "1,050", rateText: "+1.94%", pnlFormatted: "+50,000", pnlRate: "+5.00%", weightNum: 40, weightText: "40.0%" },
      { code: "3017", name: "奇鋐", shares: "1,000", avgPrice: "600", cost: "600,000", costNum: 600000, price: "650", rateText: "+2.00%", pnlFormatted: "+50,000", pnlRate: "+8.33%", weightNum: 25, weightText: "25.0%" },
      { code: "2454", name: "聯發科", shares: "1,000", avgPrice: "1,200", cost: "1,200,000", costNum: 1200000, price: "1,250", rateText: "+0.00%", pnlFormatted: "+50,000", pnlRate: "+4.17%", weightNum: 20, weightText: "20.0%" },
      { code: "2382", name: "廣達", shares: "1,000", avgPrice: "280", cost: "280,000", costNum: 280000, price: "300", rateText: "+1.00%", pnlFormatted: "+20,000", pnlRate: "+7.14%", weightNum: 10, weightText: "10.0%" },
      { code: "2308", name: "台達電", shares: "1,000", avgPrice: "380", cost: "380,000", costNum: 380000, price: "390", rateText: "+0.50%", pnlFormatted: "+10,000", pnlRate: "+2.63%", weightNum: 3, weightText: "3.0%" },
      { code: "2412", name: "中華電", shares: "1,000", avgPrice: "120", cost: "120,000", costNum: 1200000, price: "122", rateText: "+0.00%", pnlFormatted: "+2,000", pnlRate: "+1.67%", weightNum: 2, weightText: "2.0%" },
    ],
    watchlist: [],
    themes: {
      items: [{ code: "2330", name: "台積電", themes: ["AI晶片"], status: "已確認", isConfirmed: true }],
      confirmedThemes: ["AI晶片"],
      codeThemes: { "2330": ["AI晶片"] },
      themeStocks: {},
    },
    intel: {
      date: "2026/12/04",
      writtenAt: "2026/12/04 20:30",
      parts: {
        籌碼財報: { date: "2026/12/04", sessions: ["盤後"] },
        消息摘要: { date: "2026/12/04", sessions: ["盤後"] },
      },
      items: [
        // 2330：法人買超（含 >=4 日、標籤）、月營收、3 則新聞（官方今日、需查證非今日+原題、第三方非https）+ 1 則股癌
        {
          part: "籌碼財報", date: "2026/12/04", session: "盤後",
          cat: "三大法人", code: "2330", name: "台積電",
          title: "2026/12/04 三大法人買賣超",
          summary: "外資 +1,200 張（5日 +3,500 張｜連買 ≥4 日）　投信 +300 張（5日 +800 張｜連買 3 日）　自營商 -266 張（5日 -1,090 張｜連賣 2 日）　合計 +1,234 張（5日 +3,210 張）　【投信連買 ≥ 3 日、土洋同買】",
          value: "+1,234 張（投信連買 ≥ 3 日、土洋同買）", level: "官方", verify: false,
        },
        {
          part: "籌碼財報", date: "2026/12/04", session: "盤後",
          cat: "月營收", code: "2330", name: "台積電",
          title: "2026/10 月營收",
          summary: "2026/10 營收 3,142.40 億元　年增 +12.3%　月增 +5.1%　累計年增 +20.0%　【近12月新高】",
          value: "+12.3%（近12月新高）", level: "官方", verify: false,
        },
        {
          cat: "個股", code: "2330", name: "台積電", date: "2026/12/04",
          title: "擴充先進封裝產能 <script>alert(1)</script>",
          origTitle: "原標題含惡意標籤 <img src=x onerror=alert(2)>",
          summary: "這是一段很長的新聞摘要，在情報頁會顯示，但在持股卡展開時不應該輸出這段摘要文字。",
          value: "重訊 <b onmouseover=alert(3)>",
          url: "https://mops.twse.com.tw/mops/web/t05st01",
          src: "公開觀測站 <svg onload=alert(4)>",
          level: "官方", verify: false,
        },
        {
          cat: "個股", code: "2330", name: "台積電", date: "2026/12/01",
          title: "外資看好明年資本支出",
          origTitle: "美系外資最新報告",
          summary: "第二則摘要不應出現在持股卡。",
          value: "外資報告",
          url: "http://insecure.example.com/news", // 非 https 不得輸出 <a>
          src: "某媒體",
          level: "第三方", verify: true,
        },
        {
          cat: "個股", code: "2330", name: "台積電", date: "2026/12/04",
          title: "供應鏈設備交期縮短",
          origTitle: "",
          summary: "第三則摘要（第三方且 verify=false）。",
          value: "",
          url: "https://news.example.com/3",
          src: "產業日報",
          level: "第三方", verify: false,
        },
        {
          cat: "股癌", code: "2330", name: "台積電", date: "2026/12/04",
          title: "EP502 討論先進封裝",
          summary: "Podcast 筆記",
          tc: "15:20",
          url: "https://podcasts.apple.com/tw/podcast",
          src: "Apple Podcast",
          level: "第三方", verify: true,
        },
        // 3017：只有籌碼（無新聞），且法人為賣超、日期 12/01 早於 12/04（尚未更新）
        {
          part: "籌碼財報", date: "2026/12/01", session: "盤後",
          cat: "三大法人", code: "3017", name: "奇鋐",
          title: "2026/12/01 三大法人買賣超",
          summary: "外資 -500 張（5日 -1,000 張｜連賣 3 日）　投信 +100 張（5日 +300 張｜連買 3 日）　自營商 0 張（5日 0 張｜持平）　合計 -400 張（5日 -700 張）　【投信連買 ≥ 3 日】",
          value: "-400 張（投信連買 ≥ 3 日）", level: "官方", verify: false,
        },
        // 2454：法人合計持平（0 張），無新聞無標籤（在情報頁會被收進「其他 N 檔」）
        {
          part: "籌碼財報", date: "2026/12/04", session: "盤後",
          cat: "三大法人", code: "2454", name: "聯發科",
          title: "2026/12/04 三大法人買賣超",
          summary: "外資 0 張（5日 +100 張｜持平）　投信 0 張（5日 -50 張｜持平）　自營商 0 張（5日 -50 張｜持平）　合計 0 張（5日 0 張）",
          value: "0 張", level: "官方", verify: false,
        },
        // 2382：只有新聞，沒有法人資料（應顯示「尚無法人資料」）
        {
          cat: "個股", code: "2382", name: "廣達", date: "2026/12/04",
          title: "GB200 出貨順暢",
          summary: "廣達新聞摘要",
          value: "營收利多",
          url: "https://mops.twse.com.tw",
          src: "重訊",
          level: "官方", verify: false,
        },
        // 2308：法人格式異常無法解析為表格 -> 退回原文
        {
          part: "籌碼財報", date: "2026/12/04", session: "盤後",
          cat: "三大法人", code: "2308", name: "台達電",
          title: "2026/12/04 三大法人買賣超",
          summary: "外資與投信自訂格式原文 <script>evil()</script>",
          value: "", level: "官方", verify: false,
        },
        // 2412：完全沒有任何情報項目 -> 不顯示徽章
      ],
    },
  };

  sb.currentData = testData;

  // 驗證 renderStocks 每次渲染只呼叫 buildIntelStockCards_ 一次
  let buildCardsCallCount = 0;
  const origBuildCards = sb.buildIntelStockCards_;
  sb.buildIntelStockCards_ = function (d, t) {
    buildCardsCallCount++;
    return origBuildCards(d, t);
  };
  sb.renderStocks(testData);
  assert.equal(buildCardsCallCount, 1, "renderStocks 每次渲染只應計算 buildIntelStockCards_ 一次，不得每檔重算");

  // 3. 驗證徽章規則
  const stocksHtmlCollapsed = getEl("stock-list").innerHTML;
  // 2330 有 3 則新聞 + 法人 + 營收 + 1 則股癌 -> 📰 3（只算新聞則數，不算籌碼）與 🎙 1
  assert.ok(stocksHtmlCollapsed.includes('toggleIntelCode(&quot;2330&quot;)">📰 3</span>'), "2330 應顯示 📰 3（只算新聞則數）");
  assert.ok(stocksHtmlCollapsed.includes('toggleIntelCode(&quot;2330&quot;)">🎙 1</span>'), "2330 應同時顯示 🎙 1");
  // 3017 無新聞但有法人 -> 顯示 📊 籌碼
  assert.ok(stocksHtmlCollapsed.includes('toggleIntelCode(&quot;3017&quot;)">📊 籌碼</span>'), "3017 無新聞但有法人應顯示 📊 籌碼");
  // 2382 只有 1 則新聞 -> 顯示 📰 1
  assert.ok(stocksHtmlCollapsed.includes('toggleIntelCode(&quot;2382&quot;)">📰 1</span>'), "2382 只有新聞應顯示 📰 1");
  // 2412 無任何情報 -> 不顯示任何 d-intel-badge
  assert.ok(!stocksHtmlCollapsed.includes('toggleIntelCode(&quot;2412&quot;)'), "2412 無任何情報時不得顯示情報徽章");

  // 4. 展開各檔持股情報並與情報頁比對法人行、營收行文字一致性
  sb.renderIntel(testData);
  const builtCards = origBuildCards(testData, "2026/12/04");
  const cardByCode = {};
  builtCards.forEach((c) => { cardByCode[c.code] = c; });

  for (const code of ["2330", "3017", "2454", "2382", "2308"]) {
    const c = cardByCode[code];
    // 情報頁與持股卡抽出的共用法人行與營收行（僅 onclick 函式名不同，顯示文字與結構完全一致）
    const intelInst = sb.renderIntelInstSectionHtml_(code, c.instLine, false, "toggleIntelInstDetail");
    const holdInst = sb.renderIntelInstSectionHtml_(code, c.instLine, false, "toggleHoldIntelInstDetail");
    assert.equal(
      holdInst.replace(/toggleHoldIntelInstDetail/g, "toggleIntelInstDetail"),
      intelInst,
      `${code} 持股卡與情報頁的法人行渲染輸出必須完全一致`
    );
    const intelRev = sb.renderIntelRevSectionHtml_(code, c.revLine, false, "toggleIntelRevDetail");
    const holdRev = sb.renderIntelRevSectionHtml_(code, c.revLine, false, "toggleHoldIntelRevDetail");
    assert.equal(
      holdRev.replace(/toggleHoldIntelRevDetail/g, "toggleIntelRevDetail"),
      intelRev,
      `${code} 持股卡與情報頁的營收行渲染輸出必須完全一致`
    );
  }

  // 展開 2330、3017、2454、2382、2308 的持股卡情報
  for (const code of ["2330", "3017", "2454", "2382", "2308"]) {
    sb.toggleIntelCode(code);
  }
  const stocksHtmlOpen = getEl("stock-list").innerHTML;

  // 法人與營收各情境檢查
  assert.ok(stocksHtmlOpen.includes("合計買超 1,234 張"), "2330 應顯示合計買超 1,234 張");
  assert.ok(stocksHtmlOpen.includes("+3,210"), "2330 應顯示 5日 +3,210");
  assert.ok(stocksHtmlOpen.includes("投信連買 ≥ 3 日"), "2330 應顯示法人標籤");
  assert.ok(!stocksHtmlOpen.includes("三大法人買賣超"), "解析成功時不再出現原始標題『三大法人買賣超』");
  assert.ok(stocksHtmlOpen.includes("合計賣超 400 張"), "3017 應顯示合計賣超 400 張");
  assert.ok(stocksHtmlOpen.includes('<span class="u6-inst-stale">尚未更新</span>'), "3017 應顯示尚未更新");
  assert.ok(stocksHtmlOpen.includes("合計持平"), "2454 應顯示合計持平");
  assert.ok(stocksHtmlOpen.includes("尚無法人資料"), "2382 無法人資料時應顯示『尚無法人資料』");
  assert.ok(stocksHtmlOpen.includes("外資與投信自訂格式原文 &lt;script&gt;evil()&lt;/script&gt;"), "2308 解析失敗時應退回跳脫後的原文");
  assert.ok(stocksHtmlOpen.includes("2026/10 營收") && stocksHtmlOpen.includes("+12.3%") && stocksHtmlOpen.includes("近12月新高"), "2330 應顯示月營收單行摘要與標籤");

  // 持股卡點擊展開法人小表格與營收明細：只重繪持股頁、不重繪情報頁，且保留 scrollY 不跳回頂端
  getEl("intel-list").innerHTML = "INTEL_PAGE_SENTINEL";
  scrollCalls.length = 0;
  sb.toggleHoldIntelInstDetail("2330");
  sb.toggleHoldIntelRevDetail("2330");
  assert.equal(getEl("intel-list").innerHTML, "INTEL_PAGE_SENTINEL", "在持股卡點擊展開法人/營收明細時不得重繪情報頁");
  assert.ok(scrollCalls.length >= 2 && scrollCalls.every((s) => s.y === 320), "重繪持股頁時應維持原捲動位置 320，不得跳回頂端");
  const stocksHtmlTableOpen = getEl("stock-list").innerHTML;
  assert.ok(stocksHtmlTableOpen.includes('<table class="u6-inst-table">'), "點擊後應展開三大法人小表格");
  assert.ok(stocksHtmlTableOpen.includes("<b>連買 ≥4 日</b>"), "小表格內應包含『連買 ≥4 日』粗體");
  assert.ok(stocksHtmlTableOpen.includes("3,142.40 億元"), "點擊後應展開月營收明細");

  // 再點一次收合小表格
  sb.toggleHoldIntelInstDetail("2330");
  assert.ok(!getEl("stock-list").innerHTML.includes('<table class="u6-inst-table">'), "再點一次應收合三大法人小表格");

  // 5. 新聞與 XSS 驗證（持股卡展開不輸出摘要、非 https 不輸出 <a>、標籤/日期/原題齊備）
  assert.ok(stocksHtmlOpen.includes('<span class="u6-badge-off">官方</span>'), "應顯示官方標籤");
  assert.ok(stocksHtmlOpen.includes('<span class="u6-badge-verify">需查證</span>'), "應顯示需查證標籤");
  assert.ok(stocksHtmlOpen.includes('<span class="u6-badge-verify">第三方</span>'), "應顯示第三方標籤");
  assert.ok(stocksHtmlOpen.includes(">12/01</span>"), "非今日新聞應顯示日期 12/01");
  assert.ok(stocksHtmlOpen.includes("原題：原標題含惡意標籤 &lt;img src=x onerror=alert(2)&gt;"), "應顯示跳脫後的原題");
  assert.ok(stocksHtmlOpen.includes("擴充先進封裝產能 &lt;script&gt;alert(1)&lt;/script&gt;"), "標題惡意文字應被跳脫");
  assert.ok(stocksHtmlOpen.includes("重訊 &lt;b onmouseover=alert(3)&gt;"), "value 標籤惡意文字應被跳脫");
  assert.ok(stocksHtmlOpen.includes("公開觀測站 &lt;svg onload=alert(4)&gt; ↗</a>"), "https 連結應輸出 <a> 且來源名稱經過跳脫");
  assert.ok(!stocksHtmlOpen.includes("http://insecure.example.com"), "非 https 連結不得輸出 <a>");
  assert.ok(stocksHtmlOpen.includes('<span class="chip">某媒體</span>'), "非 https 連結時若有來源名稱應退回純文字 chip");
  assert.ok(!stocksHtmlOpen.includes("在持股卡展開時不應該輸出這段摘要文字"), "持股卡展開不得輸出新聞摘要");
  assert.ok(!stocksHtmlOpen.includes("u6-news-sum"), "持股卡展開不得包含 .u6-news-sum 元素");
  assert.ok(stocksHtmlOpen.includes("🎙 EP502 討論先進封裝") && stocksHtmlOpen.includes("⏱ 15:20"), "應保留股癌項目、時間碼與連結");
  assert.ok(stocksHtmlOpen.includes("在情報頁查看 ›"), "最後一列應顯示『在情報頁查看 ›』");

  // 6. 找不到卡片模型時退回原列法
  sb.buildIntelStockCards_ = () => [];
  sb.renderStocks(testData);
  const fallbackHtml = getEl("stock-list").innerHTML;
  assert.ok(fallbackHtml.includes("📰 2026/12/04 三大法人買賣超"), "找不到卡片模型時應退回原列法顯示標題");
  sb.buildIntelStockCards_ = origBuildCards;

  // 7. 測試「在情報頁查看 ›」（jumpToIntelStockCard）：
  // 先切回 holdings、將情報頁篩選設為 OFFICIAL、題材設為 AI晶片、收合「其他 N 檔」
  sb.switchTab("holdings");
  sb.setIntelU6Filter("OFFICIAL");
  sb.setIntelThemeFilter("AI晶片");
  sb.intelOtherStocksOpen = false;
  // 2454 無新聞且無法人標籤，被收在「其他 N 檔」裡
  sb.jumpToIntelStockCard("2454");
  assert.equal(sb.currentTab, "intel", "應切換頁籤到 intel");
  assert.equal(sb.selectedIntelU6Filter, "ALL", "頂部篩選應重設回 ALL");
  assert.equal(sb.selectedIntelTheme, "ALL", "題材篩選應重設回 ALL");
  assert.equal(sb.intelOtherStocksOpen, true, "目標股在『其他 N 檔』中時應自動展開");
  assert.ok(cardMockMap["2454"] && cardMockMap["2454"].scrolled === true, "應捲動到目標個股卡 .u6-stock-card[data-code='2454']");
  assert.ok(cardMockMap["2454"].classList.contains("u6-card-flash"), "應加上 u6-card-flash 短暫醒目標示");
  // 執行 1.5 秒計時器後應移除 u6-card-flash
  const lastTimer = timeoutCallbacks[timeoutCallbacks.length - 1];
  assert.equal(lastTimer.ms, 1500);
  lastTimer.fn();
  assert.ok(!cardMockMap["2454"].classList.contains("u6-card-flash"), "1.5 秒後應移除 u6-card-flash");

  // 找不到卡片時只切換頁籤、不拋錯
  sb.switchTab("holdings");
  assert.doesNotThrow(() => {
    sb.jumpToIntelStockCard("9999");
  }, "找不到卡片時不得拋錯");
  assert.equal(sb.currentTab, "intel", "找不到卡片時仍應切換到情報頁籤");

  // 8. s29b 修正驗證：
  // (8-1) 阻擋項 1：parseIntelInstLine_ 退回原文時不得誤把日期年分或單一法人張數當成合計買賣超方向，必須維持中性色 text-flat
  const fbDateOnly = sb.parseIntelInstLine_(
    { title: "2026/12/04 三大法人買賣超", summary: "", value: "", date: "2026/12/04" },
    "2026/12/04"
  );
  assert.equal(fbDateOnly.parsedOk, false);
  assert.equal(fbDateOnly.isUp, false, "退回含年份標題時 isUp 必須為 false（不得抓 2026 變紅色）");
  assert.equal(fbDateOnly.isDown, false, "退回含年份標題時 isDown 必須為 false");
  assert.equal(fbDateOnly.totalLotsText, "2026/12/04 三大法人買賣超");

  const fbSingleInst = sb.parseIntelInstLine_(
    { title: "2026/12/04 三大法人買賣超", summary: "外資賣超 -100 張", value: "", date: "2026/12/04" },
    "2026/12/04"
  );
  assert.equal(fbSingleInst.parsedOk, false);
  assert.equal(fbSingleInst.isUp, false, "退回單一法人文字時 isUp 必須為 false");
  assert.equal(fbSingleInst.isDown, false, "退回單一法人文字時 isDown 必須為 false（不得把單一法人當成合計變綠色）");
  assert.equal(fbSingleInst.totalLotsText, "外資賣超 -100 張");

  // 驗證情報頁與持股卡渲染退回文字時皆為 <b class="text-flat">...</b>，不得為 text-up 或 text-down
  for (const fbLine of [fbDateOnly, fbSingleInst]) {
    const intelFbHtml = sb.renderIntelInstSectionHtml_("2308", fbLine, false, "toggleIntelInstDetail");
    const holdFbHtml = sb.renderIntelInstSectionHtml_("2308", fbLine, false, "toggleHoldIntelInstDetail");
    for (const h of [intelFbHtml, holdFbHtml]) {
      assert.ok(h.includes(`<b class="text-flat">${fbLine.totalLotsText}</b>`), `退回原文應使用中性色 text-flat：${fbLine.totalLotsText}`);
      assert.ok(!h.includes("text-up") && !h.includes("text-down"), "退回原文時不得出現 text-up 或 text-down");
    }
  }
  // 同時確認 2308 在實際 renderIntel 與 renderStocks 中的退回列也是 text-flat
  const intelListHtml = getEl("intel-list").innerHTML;
  assert.ok(
    intelListHtml.includes('<b class="text-flat">外資與投信自訂格式原文 &lt;script&gt;evil()&lt;/script&gt;</b>'),
    "情報頁 2308 退回原文應為 text-flat"
  );
  assert.ok(
    stocksHtmlOpen.includes('<b class="text-flat">外資與投信自訂格式原文 &lt;script&gt;evil()&lt;/script&gt;</b>'),
    "持股卡 2308 退回原文應為 text-flat"
  );

  // (8-2) Head 要修項 2：當 buildIntelStockCards_ 找到個股卡 ic 時，其他有填代號的分類（如 ADR、題材）不應遺漏，且【通知】應排除
  testData.intel.items.push(
    {
      part: "台股", date: "2026/12/04", session: "早盤",
      cat: "ADR", code: "2330", name: "台積電",
      title: "台積電 ADR 溢價 +18.5% <img src=x onerror=alert(9)>",
      summary: "ADR 收盤表現",
      url: "https://www.nyse.com/quote/XNYS:TSM",
      src: "NYSE <b onclick=evil()>",
      level: "第三方", verify: true,
    },
    {
      part: "通知", date: "2026/12/04", session: "盤後",
      cat: "待查證", code: "2330", name: "台積電",
      title: "【通知】排程測試訊息不應進入個股情報",
      summary: "系統通知",
      level: "官方", verify: true,
    }
  );
  sb.renderStocks(testData);
  const stocksWithAdrHtml = getEl("stock-list").innerHTML;
  // 2330 原本 3 則新聞 + 新增 1 則 ADR（【通知】排除）-> 徽章應為 📰 4
  assert.ok(
    stocksWithAdrHtml.includes('toggleIntelCode(&quot;2330&quot;)">📰 4</span>'),
    "加入 ADR 項目後，2330 的新聞徽章應計入並顯示 📰 4（且排除【通知】）"
  );
  assert.ok(
    stocksWithAdrHtml.includes("📰 台積電 ADR 溢價 +18.5% &lt;img src=x onerror=alert(9)&gt;"),
    "展開的 2330 持股情報應在新聞後列出 ADR 項目並跳脫標題"
  );
  assert.ok(
    stocksWithAdrHtml.includes('href="https://www.nyse.com/quote/XNYS:TSM"') &&
      stocksWithAdrHtml.includes("NYSE &lt;b onclick=evil()&gt; ↗</a>"),
    "ADR 項目應保留 https 連結並跳脫來源名稱"
  );
  assert.ok(
    !stocksWithAdrHtml.includes("【通知】排程測試訊息不應進入個股情報"),
    "【通知】開頭的項目不得出現在持股卡情報展開區"
  );

  // (8-3) Codex 建議項 4-2：快速連續跳轉兩張卡時，前一張卡的 u6-card-flash 應立即清除，只留最後一張
  sb.jumpToIntelStockCard("2330");
  assert.ok(cardMockMap["2330"].classList.contains("u6-card-flash"), "第一次跳轉 2330 應有 u6-card-flash");
  sb.jumpToIntelStockCard("2454");
  assert.equal(cardMockMap["2330"].classList.contains("u6-card-flash"), false, "快速連續跳轉到 2454 時，2330 的 u6-card-flash 應立即移除");
  assert.equal(cardMockMap["2454"].classList.contains("u6-card-flash"), true, "快速連續跳轉後只有最後一張 2454 保留 u6-card-flash");

  // (8-4) Codex 建議項 4-1 & s29c：讀取固定基準檔 tools/test/fixtures/s29_baseline.json（基準 commit 5f74248），
  // 比對情報頁 renderIntelStockCardHtml_ 抽出共用函式前後的實際輸出，不依賴 git 或 child_process
  const baselinePath = path.join(__dirname, "fixtures", "s29_baseline.json");
  const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  assert.equal(baseline.baselineCommit, "5f74248");

  const normalizeText = (html) =>
    String(html || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  // 對照組資料（法人解析成功、營收、新聞含 >80 字長摘要可展開/收合、無法人資料）
  const compareData = JSON.parse(JSON.stringify(testData));
  compareData.intel.items[2].summary =
    "這是一段超過八十字的很長的新聞摘要，用來驗證情報頁個股卡在未展開摘要（顯示 ▸ 展開摘要）以及展開摘要後（顯示 ▾ 收合摘要）的渲染輸出文字，與修改前 HEAD 完全一致，但在持股卡展開時不應該輸出這段摘要文字。";
  const curCards = origBuildCards(compareData, "2026/12/04");
  const curCardMap = {};
  curCards.forEach((c) => { curCardMap[c.code] = c; });

  // 1) 2330（含法人解析成功、月營收、3 則新聞）未展開與展開後文字與 5f74248 基準完全一致
  sb.expandedIntelInstCodes = {};
  sb.expandedIntelRevCodes = {};
  sb.expandedIntelNewsIds = {};
  assert.equal(
    normalizeText(sb.renderIntelStockCardHtml_(curCardMap["2330"], "2026/12/04")),
    baseline.outputs["2330_collapsed"],
    "2330（法人成功＋月營收＋新聞）未展開時，情報頁個股卡輸出文字應與 5f74248 基準完全一致"
  );

  // 展開 2330 法人小表格、營收明細與全部新聞摘要後再比對
  sb.expandedIntelInstCodes = { "2330": true };
  sb.expandedIntelRevCodes = { "2330": true };
  for (const nItem of curCardMap["2330"].newsItems) {
    sb.expandedIntelNewsIds[nItem.id] = true;
  }
  assert.equal(
    normalizeText(sb.renderIntelStockCardHtml_(curCardMap["2330"], "2026/12/04")),
    baseline.outputs["2330_expanded"],
    "2330（法人小表格＋月營收明細＋新聞摘要全部展開）時，情報頁個股卡輸出文字應與 5f74248 基準完全一致"
  );

  // 2) 3017（法人賣超＋尚未更新）、2454（法人持平）、2382（尚無法人資料）與 5f74248 基準完全一致
  for (const code of ["3017", "2454", "2382"]) {
    assert.equal(
      normalizeText(sb.renderIntelStockCardHtml_(curCardMap[code], "2026/12/04")),
      baseline.outputs[code],
      `${code} 情報頁個股卡輸出文字應與 5f74248 基準完全一致`
    );
  }

  // 3) 2308（法人解析失敗退回原文）：驗證蓄意行為變更（5f74248 基準收合行顯示 "-"，新版直接退回顯示 summary/title 原文且中性色 text-flat）
  const head2308Text = baseline.outputs["2308_inst_fallback"];
  const cur2308Html = sb.renderIntelStockCardHtml_(curCardMap["2308"], "2026/12/04");
  const cur2308Text = normalizeText(cur2308Html);
  assert.ok(head2308Text.includes("三大法人 12/04 - ▸ 展開明細"), "5f74248 基準在 value 為空且無『合計 ±N 張』時收合行顯示『-』");
  assert.ok(
    cur2308Text.includes("三大法人 12/04 外資與投信自訂格式原文 &lt;script&gt;evil()&lt;/script&gt; ▸ 展開明細"),
    "s29/s29b 蓄意行為變更：解析失敗時收合行直接退回顯示跳脫後的 summary/title 原文"
  );
  assert.ok(
    cur2308Html.includes('<b class="text-flat">外資與投信自訂格式原文 &lt;script&gt;evil()&lt;/script&gt;</b>') &&
      !cur2308Html.includes("text-up") &&
      !cur2308Html.includes("text-down"),
    "2308 退回原文時必須維持中性色 text-flat"
  );
});
