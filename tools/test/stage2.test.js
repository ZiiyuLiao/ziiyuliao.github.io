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
  const rawBars130 = genBars(130, 50, 0.2, 2000).map((b) => [
    b[0].replace(/\//g, ""),
    b[1],
    b[2],
    b[3],
    b[4],
    b[5] * 1000, // 以「股」為單位測試自動轉「張」
  ]);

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
  const rawBars360 = genBars(360, 50, 0.2, 2000).map((b) => [
    b[0].replace(/\//g, ""),
    b[1],
    b[2],
    b[3],
    b[4],
    b[5],
  ]);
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

  const diagRun = ctxDiag.runDailyTechnicalDiagnosis(true);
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

  const partRun = ctxPart.runDailyTechnicalDiagnosis(true);
  assert.equal(partRun.ok, true);
  assert.equal(partRun.count, 2); // 2330, 3167 成功
  assert.deepEqual(Array.from(partRun.stalePreservedCodes), ["2382"]);
  const partApi = ctxPart.getMobileWatchlistData(true, "", "1");
  assert.equal(partApi.diagnosis.holdings["3167"].rsText, "不可用", "OTC000 缺失時上櫃股票 RS 必須標記為不可用，不得拿 TSE000 頂替");
  assert.ok(partApi.diagnosis.watchlist["2382"], "抓取失敗之 2382 必須保留舊列");
  assert.ok(partApi.diagnosis.watchlist["2382"].updatedAt.includes("資料過期（原資料日 2026/12/01）"));

  // 全目標失敗時回傳 ok: false 且保留既有工作表資料不清空
  failAll = true;
  ctxPart.CacheService.getScriptCache().removeAll(["OHLCV_2330_" + ctxPart.Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd") + "_pre", "OHLCV_2330_" + ctxPart.Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd") + "_post"]);
  const allFailRes = ctxPart.fetchOhlcvFor_(["2330", "3167", "2382"], { forceRefresh: true });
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
  const totalFailRun = ctxAllFail.runDailyTechnicalDiagnosis(true);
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
    "OHLCV_2330_" + ctxPart.Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd") + "_pre",
    "OHLCV_3167_" + ctxPart.Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd") + "_pre",
    "OHLCV_2382_" + ctxPart.Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd") + "_pre",
  ]);
  const c8Run = ctxPart.runDailyTechnicalDiagnosis(true);
  assert.equal(c8Run.ok, true, "C8：單檔 null 或例外時，其他正常股票應照常完成");
  assert.equal(c8Run.count, 1, "C8：僅 2330 計算成功");
  assert.deepEqual(Array.from(c8Run.stalePreservedCodes).sort(), ["2382", "3167"], "C8：回傳 null 與拋出例外的標的皆應保留舊列");
  assert.equal(countAtClearTime, 3, "C8：必須先把全部 3 檔資料計算準備完成後，才執行 clearContent");
  const c8Api = ctxPart.getMobileWatchlistData(true, "", "1");
  assert.ok(c8Api.diagnosis.holdings["3167"].updatedAt.includes("資料過期"), "C8：回傳 null 的 3167 舊列應標示資料過期");
  assert.ok(c8Api.diagnosis.watchlist["2382"].updatedAt.includes("資料過期"), "C8：拋出例外的 2382 舊列應標示資料過期");
});
