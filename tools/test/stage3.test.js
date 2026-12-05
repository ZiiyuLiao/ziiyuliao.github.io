const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadBackend } = require("./helpers/load_backend");
const scheduleRunner = require("../schedule/run_intel_schedule");

test("(a) 交易績效檢討：持有天數中位數與波段(<=180日) / 長期(>180日) 分開統計", () => {
  const { ctx } = loadBackend();

  const lots = [
    // 當沖 1 筆 (0 日)
    { code: "2330", buy: "2026/10/01", sell: "2026/10/01", shares: 1000, cost: 100000, settleCost: 100000, proceeds: 102000, pnl: 2000 },
    // 波段獲利 3 筆：持有 5 日、10 日、45 日 => 平均 (5+10+45)/3 = 20 日，中位數 = 10 日
    { code: "2313", buy: "2026/10/01", sell: "2026/10/06", shares: 1000, cost: 50000, settleCost: 50000, proceeds: 53000, pnl: 3000 },
    { code: "2382", buy: "2026/10/01", sell: "2026/10/11", shares: 1000, cost: 80000, settleCost: 80000, proceeds: 85000, pnl: 5000 },
    { code: "3037", buy: "2026/09/01", sell: "2026/10/16", shares: 1000, cost: 60000, settleCost: 60000, proceeds: 66000, pnl: 6000 },
    // 波段虧損 2 筆：持有 8 日、20 日 => 平均 14 日，中位數 = (8+20)/2 = 14 日
    { code: "2454", buy: "2026/10/01", sell: "2026/10/09", shares: 1000, cost: 90000, settleCost: 90000, proceeds: 88000, pnl: -2000 },
    { code: "3645", buy: "2026/10/01", sell: "2026/10/21", shares: 1000, cost: 40000, settleCost: 40000, proceeds: 37000, pnl: -3000 },
    // 長期獲利 (>180 日) 2 筆：持有 400 日、1000 日 => 平均 700 日，中位數 = 700 日
    { code: "0056", buy: "2025/08/27", sell: "2026/10/01", shares: 1000, cost: 35000, settleCost: 35000, proceeds: 42000, pnl: 7000 },
    { code: "0056", buy: "2024/01/05", sell: "2026/10/01", shares: 1000, cost: 32000, settleCost: 32000, proceeds: 42000, pnl: 10000 },
    // 長期虧損 (>180 日) 1 筆：持有 300 日 => 平均 300 日，中位數 = 300 日
    { code: "1304", buy: "2025/12/05", sell: "2026/10/01", shares: 1000, cost: 20000, settleCost: 20000, proceeds: 15000, pnl: -5000 },
  ];

  const st = ctx.computeTradeStats_(lots);
  assert.equal(st.count, 9);
  assert.equal(st.dayTrade.count, 1);

  assert.ok(st.swing);
  assert.equal(st.swing.count, 5);
  assert.equal(st.swing.winCount, 3);
  assert.equal(st.swing.lossCount, 2);
  assert.equal(st.swing.avgWinHoldDays, 20);
  assert.equal(st.swing.medianWinHoldDays, 10);
  assert.equal(st.swing.avgLossHoldDays, 14);
  assert.equal(st.swing.medianLossHoldDays, 14);

  assert.ok(st.longTerm);
  assert.equal(st.longTerm.count, 3);
  assert.equal(st.longTerm.winCount, 2);
  assert.equal(st.longTerm.lossCount, 1);
  assert.equal(st.longTerm.avgWinHoldDays, 700);
  assert.equal(st.longTerm.medianWinHoldDays, 700);
  assert.equal(st.longTerm.avgLossHoldDays, 300);
  assert.equal(st.longTerm.medianLossHoldDays, 300);

  assert.equal(st.avgWinHoldDays, 292);
  assert.equal(st.medianWinHoldDays, 45);
  assert.ok(Math.abs(st.avgLossHoldDays - 328 / 3) < 1e-6);
  assert.equal(st.medianLossHoldDays, 20);
});

test("3-1 & R2(#1,#9) 題材對照：官方產業別獨立容錯、AI 建議僅限目標股且強制標記「待確認」與「已確認」隔離", () => {
  let tpexMode = "ok";
  const { ctx } = loadBackend({
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
        ["2382", "廣達", 300000, 1000, 300, 310, 10000, 0.033],
      ],
      觀察清單: [
        ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
        ["3167", "大量", "2026/11/10", "設備出貨", "PCB設備", 120, "", "Y"],
      ],
      題材對照: [
        ["代號", "名稱", "市場", "官方產業別", "概念題材", "題材來源", "確認狀態", "更新日"],
        ["2330", "台積電", "上市", "半導體業", "CoWoS、AI晶片", "使用者", "已確認", "2026/12/01"],
      ],
    },
    fetch: (url) => {
      if (url.includes("t187ap03_L")) {
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify([
              { 公司代號: "2330", 公司簡稱: "台積電", 產業別: "24" },
              { 公司代號: "2382", 公司簡稱: "廣達", 產業別: "25" },
              { 公司代號: "3167", 公司簡稱: "大量", 產業別: "05" },
            ]),
        };
      }
      if (tpexMode === "html_block") {
        return {
          getResponseCode: () => 200,
          getContentText: () => "<!DOCTYPE html><html><head><title>Just a moment... Cloudflare</title></head><body>captcha</body></html>",
        };
      }
      return {
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify([
            { SecuritiesCompanyCode: "8069", CompanyAbbreviation: "元太", SecuritiesIndustryCode: "26" },
          ]),
      };
    },
  });

  // 1. 驗證 TPEx 回傳 HTTP 200 HTML 擋頁時，TWSE 仍獨立解析成功（R2 #1）
  tpexMode = "html_block";
  const syncRes = ctx.syncOfficialIndustryToThemeSheet([
    { code: "2330", themes: ["矽光子"] }, // 已確認，不覆蓋
    { code: "2382", themes: ["AI伺服器", "GB200"] }, // 目標股，寫入 AI 建議 / 待確認
    { code: "3167", themes: ["CoWoS", "半導體設備"] }, // 目標股，寫入 AI 建議 / 待確認
    { code: "9999", themes: ["非目標污染題材"] }, // 非持股且非觀察清單（R2 #9：應被拒絕忽略）
  ]);
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.count, 3, "非目標股 9999 不得寫入題材對照表");
  assert.equal(syncRes.fetchStatus.twseStatus, "ok");
  assert.equal(syncRes.fetchStatus.tpexStatus, "blocked");

  const parsed = ctx.readThemeMapping_();
  assert.ok(!parsed.items.some((x) => x.code === "9999"), "R2 #9：非目標股不得被 AI 注入題材對照");
  const r2330 = parsed.items.find((x) => x.code === "2330");
  const r2382 = parsed.items.find((x) => x.code === "2382");
  const r3167 = parsed.items.find((x) => x.code === "3167");

  assert.equal(r2330.status, "已確認");
  assert.deepEqual(Array.from(r2330.themes), ["CoWoS", "AI晶片"]);
  assert.equal(r2382.officialIndustry, "電腦及週邊設備業");
  assert.equal(r2382.source, "AI 建議");
  assert.equal(r2382.status, "待確認");
  assert.equal(r3167.officialIndustry, "電機機械");
  assert.equal(r3167.source, "AI 建議");
  assert.equal(r3167.status, "待確認");
  assert.deepEqual(Array.from(parsed.confirmedThemes), ["CoWoS", "AI晶片"]);
  assert.deepEqual(Array.from(parsed.themeToCodes["CoWoS"]), ["2330"]);
});

test("3-2 & R1-3/R1-5/R2(#1,#2,#3) 消息原始擷取：單次實體解碼、DTD 拒絕、URL 正規化、擋頁與全失敗保留舊表", () => {
  const sampleRssXml = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel>
      <item>
        <title><![CDATA[台積電 2 奈米 &amp;lt;script&amp;gt; &#39;A&#39; &#x41; - 經濟日報]]></title>
        <link>https://news.google.com/rss/articles/ARTICLE_1?utm_source=rss&amp;id=1#frag</link>
        <pubDate>Wed, 02 Dec 2026 03:00:00 GMT</pubDate>
        <source url="https://money.udn.com">經濟日報</source>
      </item>
      <item>
        <title>=SUM(1,2) 測試公式注入標題 - 工商時報</title>
        <link>https://news.google.com/rss/articles/ARTICLE_2</link>
        <pubDate>Wed, 02 Dec 2026 04:00:00 GMT</pubDate>
        <source url="https://www.ctee.com.tw">工商時報</source>
      </item>
      <item>
        <title>惡意網址應被丟棄</title>
        <link>https://evil:pass@news.google.com/rss/articles/BAD</link>
        <pubDate>Wed, 02 Dec 2026 04:00:00 GMT</pubDate>
      </item>
    </channel></rss>`;

  const recordedOpts = [];
  const { ctx, sheetMap } = loadBackend({
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
      ],
      觀察清單: [
        ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
        ["3489", "長耀地產", "2026/11/10", "測試上櫃重訊", "營建", 30, "", "Y"],
      ],
      題材對照: [
        ["代號", "名稱", "市場", "官方產業別", "概念題材", "題材來源", "確認狀態", "更新日"],
        ["2330", "台積電", "上市", "半導體業", "CoWoS", "使用者", "已確認", "2026/12/01"],
      ],
      消息原始: [
        ["日期", "代號", "題材", "標題", "連結", "來源名稱", "來源等級", "擷取時間"],
        ["2026/10/01", "'2330", "", "舊新聞", "https://news.google.com/rss/articles/OLD_1", "舊來源", "第三方", "2026/10/01 07:00:00"],
        // 既有列帶無效網址 https://... (應於重整時被清洗剔除)
        ["2026/12/01", "'2330", "", "髒網址", "https://...", "未知", "第三方", "2026/12/01 07:00:00"],
        // 既有列與 ARTICLE_1 正規化後同網址（移除 utm_source 與 #frag 後應去重合併）
        ["2026/12/02", "'2330", "", "台積電 2 奈米", "https://news.google.com/rss/articles/ARTICLE_1?id=1", "經濟日報", "第三方", "2026/12/02 07:00:00"],
      ],
    },
    fetch: (url, opt) => {
      recordedOpts.push({ url, opt });
      if (url.includes("t187ap04_L")) {
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify([
              { 出表日期: "1151202", 發言日期: "1151202", 發言時間: "083000", 公司代號: "2330", 公司名稱: "台積電", "主旨 ": "公告本公司董事會決議資本預算", 符合條款: "第11款" },
            ]),
        };
      }
      if (url.includes("mopsfin_t187ap04_O")) {
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify([
              { Date: "1151202", 發言日期: "1151201", 發言時間: "170000", SecuritiesCompanyCode: "3489", CompanyName: "長耀地產", 主旨: "公告本公司重要決議", 符合條款: "第53款" },
            ]),
        };
      }
      return {
        getResponseCode: () => 200,
        getContentText: () => sampleRssXml,
      };
    },
  });

  // R2 #2：驗證 DTD / ENTITY XML 被拒絕，且 &amp;lt; 不會被二次解碼成 <
  assert.deepEqual(
    Array.from(ctx.parseGoogleNewsRss_('<!DOCTYPE rss [<!ENTITY xxe "secret">]><rss><item><title>&xxe;</title><link>https://example.com/a</link></item></rss>', {}, 5, "2026/12/02")),
    [],
    "含 <!DOCTYPE / <!ENTITY 之 XML 必須拒絕"
  );
  const decodedOnce = ctx.decodeXmlEntitiesSinglePass_("&amp;lt;script&amp;gt; &#39;A&#39; &#x41;");
  assert.equal(decodedOnce, "&lt;script&gt; 'A' A", "&amp;lt; 只能解碼為 &lt;，不得二次展開為 <");

  // R2 #3：驗證 URL 正規化與拒絕惡意網址
  assert.equal(ctx.validateAndNormalizeHttpsUrl_("https://..."), "");
  assert.equal(ctx.validateAndNormalizeHttpsUrl_("http://example.com/a"), "");
  assert.equal(ctx.validateAndNormalizeHttpsUrl_("https://user:pass@example.com/a"), "");
  assert.equal(
    ctx.validateAndNormalizeHttpsUrl_("HTTPS://News.Google.com:443/rss/articles/1?utm_source=x&id=2#top"),
    "https://news.google.com/rss/articles/1?id=2"
  );

  // 執行交易日早盤擷取 (07:05)
  const runRes = ctx.collectRawNews(true, new Date("2026-12-02T07:05:00+08:00"));
  assert.equal(runRes.ok, true);
  assert.ok(runRes.ingestStatus);
  assert.equal(runRes.ingestStatus.date, "2026/12/02");
  assert.equal(runRes.ingestStatus.session, "早盤");
  assert.equal(runRes.ingestStatus.status, "ok");

  // R1-5：確認所有請求皆未帶 Mozilla/5.0 User-Agent，且 RSS followRedirects === false
  for (const req of recordedOpts) {
    const ua = req.opt && req.opt.headers && req.opt.headers["User-Agent"];
    assert.equal(ua, undefined, "不得帶自訂 User-Agent");
    if (req.url.includes("news.google.com")) {
      assert.equal(req.opt.followRedirects, false, "RSS 請求必須設 followRedirects: false");
    }
  }

  const rawNews = ctx.readRawNews_(null, 30);
  assert.equal(rawNews.length, 4);
  assert.ok(!rawNews.some((r) => r.url === "https://..."), "既有髒網址應被清除");
  const art1 = rawNews.find((r) => r.url.includes("ARTICLE_1"));
  assert.equal(art1.url, "https://news.google.com/rss/articles/ARTICLE_1?id=1");
  assert.equal(art1.theme, "CoWoS", "URL 正規化後應命中同一連結並補齊題材欄位");

  // R1-5：當全部來源均回傳 307 / 擋頁時，保留舊表不清空並記錄 status = "failed"
  const { ctx: ctxFail, sheetMap: smFail } = loadBackend({
    sheets: {
      持股: sheetMap["持股"]._data,
      題材對照: sheetMap["題材對照"]._data,
      消息原始: sheetMap["消息原始"]._data.map((r) => r.slice()),
    },
    fetch: () => ({
      getResponseCode: () => 307,
      getContentText: () => "",
    }),
  });
  const beforeRowCount = smFail["消息原始"]._data.length;
  const failRes = ctxFail.collectRawNews(true, new Date("2026-12-02T20:05:00+08:00"));
  assert.equal(failRes.ok, false);
  assert.equal(failRes.error, "all_sources_failed");
  assert.equal(smFail["消息原始"]._data.length, beforeRowCount, "全部來源失敗時不得清空消息原始舊資料");
  assert.equal(failRes.ingestStatus.status, "failed");

  // C7-1：當沒有任何 RSS 任務（無持股、無觀察清單、無已確認題材）且兩個官方來源都失敗時，rss 為 skipped，整體狀態必須為 failed
  const { ctx: ctxNoRss } = loadBackend({
    sheets: {},
    fetch: () => ({
      getResponseCode: () => 500,
      getContentText: () => "",
    }),
  });
  const noRssRes = ctxNoRss.collectRawNews(true, new Date("2026-12-02T07:00:00+08:00"), "早盤");
  assert.equal(noRssRes.ok, false);
  assert.equal(noRssRes.ingestStatus.sources.rss, "skipped", "C7：無 RSS 任務時來源狀態應為 skipped");
  assert.equal(noRssRes.ingestStatus.sources.twseMops, "failed");
  assert.equal(noRssRes.ingestStatus.sources.tpexMops, "failed");
  assert.equal(noRssRes.ingestStatus.status, "failed", "C7：無 RSS 任務且兩官方來源皆失敗時，整體狀態必須為 failed");
  assert.equal(noRssRes.ingestStatus.session, "早盤", "C7：狀態所屬時段應依觸發器排程時段決定");

  // C7-2 & G3：大量中文錯誤訊息與多個舊時段的情況下，寫入前以 UTF-8 位元組數控制大小並自動截短錯誤清單，確保截短後位元組數 <= 8000 bytes
  for (let dIdx = 1; dIdx <= 4; dIdx++) {
    ctxNoRss.writeRawNewsIngestStatus_({
      date: `2026/11/2${dIdx}`,
      session: "早盤",
      completedAt: `2026/11/2${dIdx} 07:05:00`,
      status: "partial",
      sources: { twseMops: "ok", tpexMops: "ok", rss: "failed" },
      addedCount: 1,
      totalCount: 5,
      blockedOrFailed: Array.from({ length: 20 }, (_, i) => `歷史中文錯誤訊息_${i}_` + "台積電重大訊息連線逾時或安全性驗證擋頁".repeat(5)),
    });
  }
  const hugeChineseErrors = Array.from(
    { length: 150 },
    (_, idx) => `中文錯誤項目_${idx}_` + "公開資訊觀測站與新聞來源連線異常或遭遇驗證擋頁".repeat(6)
  );
  const writeLongRes = ctxNoRss.writeRawNewsIngestStatus_({
    date: "2026/12/02",
    session: "盤後",
    completedAt: "2026/12/02 20:05:00",
    status: "partial",
    sources: { twseMops: "ok", tpexMops: "ok", rss: "failed" },
    addedCount: 2,
    totalCount: 10,
    blockedOrFailed: hugeChineseErrors,
  });
  assert.equal(writeLongRes.ok, true);
  const rawSavedProp = ctxNoRss.PropertiesService.getScriptProperties().getProperty("RAW_NEWS_INGEST_STATUS");
  const actualUtf8Bytes = Buffer.byteLength(rawSavedProp, "utf8");
  assert.equal(ctxNoRss.utf8ByteLength_(rawSavedProp), actualUtf8Bytes, "G3：utf8ByteLength_ 計算結果必須與 Node Buffer.byteLength 一致");
  assert.ok(actualUtf8Bytes <= 8000, `G3：大量中文錯誤訊息截短後之 UTF-8 位元組數 (${actualUtf8Bytes}) 必須 <= 8000`);

  // C7-3：屬性寫入失敗時記錄日誌，並刪除舊的狀態，避免把舊狀態誤認為今天的
  const origGetScriptProps = ctxNoRss.PropertiesService.getScriptProperties;
  const realProps = origGetScriptProps();
  ctxNoRss.PropertiesService.getScriptProperties = () => ({
    getProperty: (k) => realProps.getProperty(k),
    setProperty: () => {
      throw new Error("Property storage quota exceeded");
    },
    deleteProperty: (k) => realProps.deleteProperty(k),
  });
  const writeFailPropRes = ctxNoRss.writeRawNewsIngestStatus_({
    date: "2026/12/03",
    session: "早盤",
    completedAt: "2026/12/03 07:03:00",
    status: "ok",
    sources: { twseMops: "ok", tpexMops: "ok", rss: "ok" },
    addedCount: 5,
    totalCount: 15,
    blockedOrFailed: [],
  });
  assert.equal(writeFailPropRes.ok, false, "C7：屬性寫入失敗時應回傳 ok: false");
  assert.equal(
    realProps.getProperty("RAW_NEWS_INGEST_STATUS"),
    null,
    "C7：屬性寫入失敗時必須刪除舊狀態，避免把舊狀態誤認為今天的"
  );
  ctxNoRss.PropertiesService.getScriptProperties = origGetScriptProps;
});

test("D1, D2, R1-4 & R1-7 (s4 #1,#2,#3) 完整權限矩陣、doGet Fail-Closed、注意處置紀錄唯讀保護與 run 日誌遮罩", () => {
  const VALID_WEBAPP = "webapp_secret_token_111111";
  const VALID_INTEL = "intel_secret_token_222222";
  const VALID_AI = "ai_summary_token_333333";

  const makeEnv = (propsOverride = {}) =>
    loadBackend({
      properties: Object.assign(
        {
          WEBAPP_TOKEN: VALID_WEBAPP,
          INTEL_TOKEN: VALID_INTEL,
          AI_SUMMARY_TOKEN: VALID_AI,
        },
        propsOverride
      ),
      sheets: {
        持股: [
          ["表頭1"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
        ],
        觀察清單: [
          ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
          ["2382", "廣達", "2026/11/10", "私密進場理由", "AI伺服器", 288.5, "私密備註", "Y"],
        ],
        題材對照: [
          ["代號", "名稱", "市場", "官方產業別", "概念題材", "題材來源", "確認狀態", "更新日"],
          ["2330", "台積電", "上市", "半導體業", "CoWoS", "使用者", "已確認", "2026/12/01"],
        ],
        消息原始: [
          ["日期", "代號", "題材", "標題", "連結", "來源名稱", "來源等級", "擷取時間"],
          ["2026/12/02", "'2330", "CoWoS", "台積電重訊", "https://mops.twse.com.tw/mops/web/t05st01?code=2330", "公開資訊觀測站(上市重訊)", "官方", "2026/12/02 07:05:00"],
        ],
        注意處置紀錄: [
          ["日期", "市場", "類型", "代號", "名稱", "說明", "處置起", "處置迄", "寫入時間"],
          ["2026/12/01", "上市", "注意", "'2330", "台積電", "測試說明", "", "", "2026/12/01 19:00:00"],
        ],
      },
    });

  // 1. R1-7 (s4 #1)：WEBAPP_TOKEN 未設定或過短時，doGet 一律 fail-closed 拒絕
  {
    const { ctx: ctxUnset } = makeEnv({ WEBAPP_TOKEN: "" });
    const rJson = JSON.parse(ctxUnset.doGet({ parameter: { api: "json" } }).getContent());
    assert.equal(rJson.ok, false);
    assert.equal(rJson.error, "unauthorized");
    const rHtml = ctxUnset.doGet({ parameter: {} }).getContent();
    assert.ok(rHtml.includes("未授權存取"));

    const { ctx: ctxShort } = makeEnv({ WEBAPP_TOKEN: "short_123" });
    const rShort = JSON.parse(ctxShort.doGet({ parameter: { api: "json", token: "short_123" } }).getContent());
    assert.equal(rShort.ok, false);
    assert.equal(rShort.error, "unauthorized");
  }

  // 2. F1：權杖碰撞不影響既有功能（WEBAPP_TOKEN == INTEL_TOKEN 時手機頁 HTML、?api=json、run 照常；AI_SUMMARY_TOKEN 與別的權杖同值時停用 AI 角色；AI_SUMMARY_TOKEN 未設定時既有路徑不受影響）
  {
    // 2a. WEBAPP_TOKEN == INTEL_TOKEN 時，手機頁 HTML、?api=json、run、codes 皆照常運作
    const { ctx: ctxWebEqIntel } = makeEnv({
      WEBAPP_TOKEN: VALID_WEBAPP,
      INTEL_TOKEN: VALID_WEBAPP,
      AI_SUMMARY_TOKEN: VALID_AI,
    });
    const diag1 = JSON.parse(JSON.stringify(ctxWebEqIntel.diagnoseTokenConfig()));
    assert.deepEqual(diag1, {
      webappSet: true,
      webappLen16: true,
      intelSet: true,
      intelLen16: true,
      aiSet: true,
      aiLen16: true,
      webappEqIntel: true,
      aiEqWebapp: false,
      aiEqIntel: false,
    });
    assert.ok(!JSON.stringify(diag1).includes(VALID_WEBAPP), "diagnoseTokenConfig 不得外洩任何權杖值");
    const htmlSame = ctxWebEqIntel.doGet({ parameter: { token: VALID_WEBAPP } }).getContent();
    assert.ok(htmlSame.includes("<!DOCTYPE html>"), "WEBAPP_TOKEN == INTEL_TOKEN 時手機頁 HTML 必須照常運作");
    const jsonSame = JSON.parse(ctxWebEqIntel.doGet({ parameter: { api: "json", token: VALID_WEBAPP } }).getContent());
    assert.equal(jsonSame.error, undefined, "WEBAPP_TOKEN == INTEL_TOKEN 時 ?api=json 必須照常運作");
    const runSame = JSON.parse(
      ctxWebEqIntel.doPost({ postData: { contents: JSON.stringify({ token: VALID_WEBAPP, action: "run", fn: "checkIntelSetup" }) } }).getContent()
    );
    assert.equal(runSame.ok, true, "WEBAPP_TOKEN == INTEL_TOKEN 時 run 必須照常運作");

    // 2b. AI_SUMMARY_TOKEN == INTEL_TOKEN 時，AI 角色停用（checkAiSummaryToken_ 為 false），該值僅具 INTEL 權限
    const { ctx: ctxAiEqIntel } = makeEnv({
      WEBAPP_TOKEN: VALID_WEBAPP,
      INTEL_TOKEN: VALID_INTEL,
      AI_SUMMARY_TOKEN: VALID_INTEL,
    });
    assert.equal(ctxAiEqIntel.checkAiSummaryToken_(VALID_INTEL), false, "AI_SUMMARY_TOKEN 與 INTEL_TOKEN 同值時 AI 角色必須停用");
    assert.equal(ctxAiEqIntel.checkIntelToken_(VALID_INTEL), true, "INTEL_TOKEN 本身權限不受影響");
    const codesRes = JSON.parse(ctxAiEqIntel.doGet({ parameter: { api: "codes", token: VALID_INTEL } }).getContent());
    assert.equal(codesRes.ok, true, "INTEL_TOKEN 既有路徑照常");

    // 2c. AI_SUMMARY_TOKEN == WEBAPP_TOKEN 時，checkAiSummaryToken_ 為 false，WEBAPP_TOKEN 本身不受影響
    const { ctx: ctxAiEqWeb } = makeEnv({
      WEBAPP_TOKEN: VALID_WEBAPP,
      INTEL_TOKEN: VALID_INTEL,
      AI_SUMMARY_TOKEN: VALID_WEBAPP,
    });
    assert.equal(ctxAiEqWeb.checkAiSummaryToken_(VALID_WEBAPP), false);
    assert.equal(ctxAiEqWeb.checkWebappToken_(VALID_WEBAPP), true);

    // 2d. AI_SUMMARY_TOKEN 未設定時，既有 WEBAPP_TOKEN 與 INTEL_TOKEN 路徑完全不受影響
    const { ctx: ctxNoAi } = makeEnv({
      WEBAPP_TOKEN: VALID_WEBAPP,
      INTEL_TOKEN: VALID_INTEL,
      AI_SUMMARY_TOKEN: "",
    });
    assert.equal(ctxNoAi.diagnoseTokenConfig().aiSet, false);
    assert.equal(ctxNoAi.checkAiSummaryToken_(""), false);
    assert.equal(
      JSON.parse(ctxNoAi.doGet({ parameter: { api: "codes", token: VALID_INTEL } }).getContent()).ok,
      true
    );
    assert.equal(
      JSON.parse(ctxNoAi.doPost({ postData: { contents: JSON.stringify({ token: VALID_WEBAPP, action: "run", fn: "checkIntelSetup" }) } }).getContent()).ok,
      true
    );
  }

  // 3. D1 & R1-4：完整權限矩陣驗證
  const { ctx, sheetMap } = makeEnv();
  const callGet = (params) => JSON.parse(ctx.doGet({ parameter: params }).getContent());
  const callPost = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());

  // 3a. GET ?api=json 與 ?sheet=：僅 WEBAPP_TOKEN 放行，INTEL_TOKEN 與 AI_SUMMARY_TOKEN 皆拒絕
  assert.equal(callGet({ api: "json", token: VALID_INTEL }).ok, false);
  assert.equal(callGet({ api: "json", token: VALID_AI }).ok, false);
  assert.equal(callGet({ sheet: "持股", token: VALID_AI }).ok, false);
  assert.equal(callGet({ sheet: "持股", token: VALID_WEBAPP }).ok, true);

  // 3b. GET ?api=codes：WEBAPP_TOKEN 與 INTEL_TOKEN 放行，AI_SUMMARY_TOKEN 拒絕
  assert.equal(callGet({ api: "codes", token: VALID_WEBAPP }).ok, true);
  assert.equal(callGet({ api: "codes", token: VALID_INTEL }).ok, true);
  assert.equal(callGet({ api: "codes", token: VALID_AI }).ok, false);

  // 3c. GET ?api=stage3_context：三種有效權杖放行，且 R1-4 watchlist 僅輸出 { code, name, theme }
  const s3Res = callGet({ api: "stage3_context", token: VALID_AI });
  assert.equal(s3Res.ok, true);
  assert.equal(s3Res.watchlist.length, 1);
  assert.deepEqual(Object.keys(s3Res.watchlist[0]).sort(), ["code", "name", "theme"]);
  assert.equal(s3Res.watchlist[0].entryPrice, undefined);
  assert.equal(s3Res.watchlist[0].reason, undefined);
  assert.equal(s3Res.watchlist[0].note, undefined);

  // 3d. POST action:"intel" 各 part 權限矩陣
  const validStockItem = {
    cat: "個股",
    code: "2330",
    name: "台積電",
    title: "台積電重訊摘要",
    origTitle: "台積電重訊",
    summary: "自行撰寫之重訊摘要",
    url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
    src: "公開資訊觀測站(上市重訊)",
    level: "官方",
    verify: false,
  };
  const validThemeItem = {
    cat: "題材",
    theme: "CoWoS",
    name: "CoWoS",
    title: "CoWoS 擴產摘要",
    origTitle: "台積電重訊",
    summary: "自行撰寫之題材摘要",
    url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
    src: "公開資訊觀測站(上市重訊)",
    level: "官方",
    verify: false,
  };
  const validNoticeItem = {
    cat: "待查證",
    title: "【通知】測試系統通知",
    summary: "系統通知內容",
    src: "系統監控",
    level: "官方",
    verify: true,
  };

  for (const restrictedPart of ["台股", "美股", "podcast", "籌碼財報"]) {
    const rAi = callPost({
      token: VALID_AI,
      action: "intel",
      part: restrictedPart,
      date: "2026/12/02",
      session: "早盤",
      items: [validStockItem],
    });
    assert.equal(rAi.ok, false, `AI_SUMMARY_TOKEN 嚴禁寫入 part=${restrictedPart}`);
    assert.equal(rAi.error, "forbidden_part_for_ai_token");

    const rIntel = callPost({
      token: VALID_INTEL,
      action: "intel",
      part: restrictedPart,
      date: "2026/12/02",
      session: "早盤",
      items: [validStockItem],
    });
    assert.equal(rIntel.ok, true, `INTEL_TOKEN 應可正常寫入 part=${restrictedPart}`);
  }

  // AI_SUMMARY_TOKEN 可寫入「消息摘要」「題材消息」「通知」，且與「台股」並存互不覆蓋
  assert.equal(
    callPost({ token: VALID_AI, action: "intel", part: "消息摘要", date: "2026/12/02", session: "早盤", items: [validStockItem] }).ok,
    true
  );
  assert.equal(
    callPost({ token: VALID_AI, action: "intel", part: "題材消息", date: "2026/12/02", session: "早盤", items: [validThemeItem] }).ok,
    true
  );
  assert.equal(
    callPost({ token: VALID_AI, action: "intel", part: "通知", date: "2026/12/02", session: "早盤", items: [validNoticeItem] }).ok,
    true
  );

  // 3f. R1-2：驗證後端 writeIntelPart_ 對「消息摘要」「題材消息」「通知」的獨立嚴格驗證（不合規整批拒絕）
  const rBadBackendUrl = callPost({
    token: VALID_AI,
    action: "intel",
    part: "消息摘要",
    date: "2026/12/02",
    session: "早盤",
    items: [Object.assign({}, validStockItem, { url: "https://evil.example.com/not-in-raw-news" })],
  });
  assert.equal(rBadBackendUrl.ok, false);
  assert.equal(rBadBackendUrl.error, "ai_validation_failed");

  const rBadBackendTheme = callPost({
    token: VALID_AI,
    action: "intel",
    part: "題材消息",
    date: "2026/12/02",
    session: "早盤",
    items: [Object.assign({}, validThemeItem, { theme: "未確認題材X", name: "未確認題材X" })],
  });
  assert.equal(rBadBackendTheme.ok, false);
  assert.equal(rBadBackendTheme.error, "ai_validation_failed");

  // 3g. F2：後端驗證不可 fail-open（當「消息原始」為空時拒絕消息摘要/題材消息 raw_news_unavailable；當「題材對照」無已確認題材時拒絕題材消息 no_confirmed_themes）
  {
    const { ctx: ctxEmptyRaw } = loadBackend({
      properties: { WEBAPP_TOKEN: VALID_WEBAPP, INTEL_TOKEN: VALID_INTEL, AI_SUMMARY_TOKEN: VALID_AI },
      sheets: {
        題材對照: [
          ["代號", "名稱", "市場", "官方產業別", "概念題材", "題材來源", "確認狀態", "更新日"],
          ["2330", "台積電", "上市", "半導體業", "CoWoS", "使用者", "已確認", "2026/12/01"],
        ],
        // 消息原始為空
      },
    });
    const rNoRaw = ctxEmptyRaw.writeIntelPart_("消息摘要", "2026/12/02", "早盤", [validStockItem]);
    assert.equal(rNoRaw.ok, false);
    assert.equal(rNoRaw.error, "raw_news_unavailable", "消息原始為空時寫入消息摘要必須 fail-closed (raw_news_unavailable)");

    const rNoRawTheme = ctxEmptyRaw.writeIntelPart_("題材消息", "2026/12/02", "早盤", [validThemeItem]);
    assert.equal(rNoRawTheme.ok, false);
    assert.equal(rNoRawTheme.error, "raw_news_unavailable", "消息原始為空時寫入題材消息必須 fail-closed (raw_news_unavailable)");

    const { ctx: ctxNoConfirmed } = loadBackend({
      properties: { WEBAPP_TOKEN: VALID_WEBAPP, INTEL_TOKEN: VALID_INTEL, AI_SUMMARY_TOKEN: VALID_AI },
      sheets: {
        消息原始: [
          ["日期", "代號", "題材", "標題", "連結", "來源名稱", "來源等級", "擷取時間"],
          ["2026/12/02", "'2330", "CoWoS", "台積電重訊", "https://mops.twse.com.tw/mops/web/t05st01?code=2330", "公開資訊觀測站(上市重訊)", "官方", "2026/12/02 07:05:00"],
        ],
        題材對照: [
          ["代號", "名稱", "市場", "官方產業別", "概念題材", "題材來源", "確認狀態", "更新日"],
          ["2330", "台積電", "上市", "半導體業", "CoWoS", "AI 建議", "待確認", "2026/12/01"],
        ],
      },
    });
    const rNoConf = ctxNoConfirmed.writeIntelPart_("題材消息", "2026/12/02", "早盤", [validThemeItem]);
    assert.equal(rNoConf.ok, false);
    assert.equal(rNoConf.error, "no_confirmed_themes", "無任何已確認題材時寫入題材消息必須 fail-closed (no_confirmed_themes)");
  }

  // 3h. F3：「通知」part 同日累加、以標題+摘要去重、每日最多 50 筆（其他 part 維持整批取代）
  {
    const rNotice2 = callPost({
      token: VALID_AI,
      action: "intel",
      part: "通知",
      date: "2026/12/02",
      session: "盤後",
      items: [
        validNoticeItem, // 與早上完全同標題+同摘要 -> 應去重不重複新增
        {
          cat: "待查證",
          title: "【通知】盤後第二則通知",
          summary: "盤後新增通知內容",
          src: "系統監控",
          level: "官方",
          verify: true,
        },
      ],
    });
    assert.equal(rNotice2.ok, true);
    assert.equal(rNotice2.written, 1, "重複通知應被去重，僅新增 1 筆");
    assert.equal(rNotice2.totalPartRows, 2, "同日早上與盤後的 2 筆不重複通知應同時保留");

    // 測試單日上限 50 筆
    const bulkNotices = [];
    for (let i = 1; i <= 55; i++) {
      bulkNotices.push({
        cat: "待查證",
        title: `【通知】批量測試 #${i}`,
        summary: `批量摘要 #${i}`,
        src: "系統監控",
        level: "官方",
        verify: true,
      });
    }
    const rNoticeCap = callPost({
      token: VALID_AI,
      action: "intel",
      part: "通知",
      date: "2026/12/02",
      session: "盤後",
      items: bulkNotices,
    });
    assert.equal(rNoticeCap.ok, true);
    assert.equal(rNoticeCap.totalPartRows, 50, "同日通知累計最多保留 50 筆");

    // 跨日（2026/12/03）寫入通知時，取代前一日通知並從第 1 筆開始累計
    const rNoticeNextDay = callPost({
      token: VALID_AI,
      action: "intel",
      part: "通知",
      date: "2026/12/03",
      session: "早盤",
      items: [validNoticeItem],
    });
    assert.equal(rNoticeNextDay.ok, true);
    assert.equal(rNoticeNextDay.totalPartRows, 1);
  }

  // 3i. C1 & C2：直接走 doPost 送出混合資料（level 或 cat 前後有空白、非字串型別、超長文字、一筆有效加一筆無效）或夾帶 opts，確認整批拒絕且工作表 mock 內容完全沒變
  {
    const snapshotBefore = JSON.stringify(sheetMap["每日情報"]._data);
    const invalidMixPayloads = [
      // 1) level 前後有空白（一筆有效 + 一筆 level 含空白）
      [validStockItem, Object.assign({}, validStockItem, { level: " 官方 " })],
      // 2) cat 前後有空白（一筆有效 + 一筆 cat 含空白）
      [validStockItem, Object.assign({}, validStockItem, { cat: " 個股 " })],
      // 3) 非字串型別（title 為數字、verify 為字串）
      [validStockItem, Object.assign({}, validStockItem, { title: 123456 })],
      [validStockItem, Object.assign({}, validStockItem, { verify: "false" })],
      // 4) 超長文字（title > 200 字元、value > 200 字元，必須違規拒絕而不截斷）
      [validStockItem, Object.assign({}, validStockItem, { title: "標題" + "A".repeat(205) })],
      [validStockItem, Object.assign({}, validStockItem, { value: "數值" + "B".repeat(205) })],
    ];
    for (const itemsPayload of invalidMixPayloads) {
      const rMix = callPost({
        token: VALID_AI,
        action: "intel",
        part: "消息摘要",
        date: "2026/12/02",
        session: "盤後",
        items: itemsPayload,
      });
      assert.equal(rMix.ok, false, "C1：混合有效與無效項目必須整批拒絕");
      assert.equal(rMix.error, "ai_validation_failed");
      assert.equal(
        JSON.stringify(sheetMap["每日情報"]._data),
        snapshotBefore,
        "C1：整批拒絕時『每日情報』工作表內容必須完全保持不變"
      );
    }

    // C2：在 POST body 夾帶 opts（如 skipBackendAiValidation 或偽造 rawUrlMap）完全不影響驗證結果
    const rBodyOpts = callPost({
      token: VALID_AI,
      action: "intel",
      part: "消息摘要",
      date: "2026/12/02",
      session: "盤後",
      opts: {
        skipBackendAiValidation: true,
        rawUrlMap: { "https://attacker.example.com/fake": { level: "官方", src: "公開資訊觀測站(上市重訊)" } },
      },
      items: [Object.assign({}, validStockItem, { url: "https://attacker.example.com/fake" })],
    });
    assert.equal(rBodyOpts.ok, false, "C2：POST body 夾帶 opts 不得繞過或影響後端驗證");
    assert.equal(JSON.stringify(sheetMap["每日情報"]._data), snapshotBefore);
  }

  // 3e. POST action:"suggest_themes"：AI_SUMMARY_TOKEN 允許，但動作 replace / append / update_cell / run 一律拒絕 AI_SUMMARY_TOKEN 與 INTEL_TOKEN
  assert.equal(
    callPost({ token: VALID_AI, action: "suggest_themes", proposals: [{ code: "2382", themes: ["AI伺服器"] }] }).ok,
    true
  );
  for (const act of ["replace", "append", "update_cell", "run"]) {
    assert.equal(callPost({ token: VALID_AI, action: act, sheet: "觀察清單", fn: "checkIntelSetup" }).ok, false);
    assert.equal(callPost({ token: VALID_INTEL, action: act, sheet: "觀察清單", fn: "checkIntelSetup" }).ok, false);
  }

  // 4. R1-7 (s4 #2)：注意處置紀錄禁止透過 replace / append / update_cell 直接寫入（連帶 force: true 也必須拒絕）
  for (const act of ["replace", "append", "update_cell"]) {
    const rAlertWrite = callPost({
      token: VALID_WEBAPP,
      action: act,
      sheet: "注意處置紀錄",
      force: true,
      rows: [["2026/12/02"]],
      range: "A2",
      value: "x",
    });
    assert.equal(rAlertWrite.ok, false, `注意處置紀錄必須拒絕 ${act}`);
    assert.ok(String(rAlertWrite.error).includes("forbidden_sheet"));
  }

  // C9：replace 先驗證再清除（形狀錯誤、非矩形、非法儲存格型別或超過 50,000 格時，原工作表資料完全不變；三種動作皆有防公式處理）
  const wlBeforeBadReplace = JSON.stringify(sheetMap["觀察清單"]._data);
  const tooManyRows = Array.from({ length: 5001 }, () => ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"]); // 55,011 格 > 50,000
  for (const badRows of [
    [], // 空陣列
    [["A", "B"], ["C"]], // 每一列長度不同（非矩形）
    [["A", { nested: 1 }]], // 非法儲存格型別（物件）
    [["A", ["nested_array"]]], // 非法儲存格型別（陣列）
    tooManyRows, // 超過 50,000 格上限
  ]) {
    const rBadRep = callPost({
      token: VALID_WEBAPP,
      action: "replace",
      sheet: "觀察清單",
      rows: badRows,
    });
    assert.equal(rBadRep.ok, false, "C9：不合法 rows 必須拒絕 replace");
    assert.equal(
      JSON.stringify(sheetMap["觀察清單"]._data),
      wlBeforeBadReplace,
      "C9：replace 驗證失敗時不得清空或改變原工作表內容"
    );
  }
  assert.equal(ctx.validateAndSanitizeMcpRows_([["A", undefined]]).ok, false, "C9：undefined 儲存格應被拒絕");
  assert.equal(ctx.validateAndSanitizeMcpRows_([["A", NaN]]).ok, false, "C9：NaN 儲存格應被拒絕");

  // C9：確認 replace、append、update_cell 三種動作皆有公式注入防護
  const rAppend = callPost({
    token: VALID_WEBAPP,
    action: "append",
    sheet: "觀察清單",
    rows: [["2454", "  =IMPORTXML(\"https://evil.example/x\",\"//a\")", "2026/12/02", "+cmd()", "@SUM(1,2)", 1000, "-1+1", "Y"]],
  });
  assert.equal(rAppend.ok, true);
  const appendedRow = sheetMap["觀察清單"]._data[sheetMap["觀察清單"]._data.length - 1];
  assert.ok(String(appendedRow[1]).startsWith("'"), "append：前導空白加 = 必須冠上單引號防公式注入");
  assert.ok(String(appendedRow[3]).startsWith("'"), "append：+ 開頭必須冠上單引號");
  assert.ok(String(appendedRow[4]).startsWith("'"), "append：@ 開頭必須冠上單引號");
  assert.ok(String(appendedRow[6]).startsWith("'"), "append：- 開頭必須冠上單引號");

  const rUpdateCell = callPost({
    token: VALID_WEBAPP,
    action: "update_cell",
    sheet: "觀察清單",
    range: "B2",
    value: "\t=HYPERLINK(\"https://evil.example\")",
  });
  assert.equal(rUpdateCell.ok, true);
  assert.ok(String(sheetMap["觀察清單"]._data[1][1]).startsWith("'"), "update_cell：公式開頭必須冠上單引號");

  const rReplaceOk = callPost({
    token: VALID_WEBAPP,
    action: "replace",
    sheet: "測試替換表",
    rows: [
      ["欄A", "欄B"],
      ["=1+1", "正常文字"],
    ],
  });
  assert.equal(rReplaceOk.ok, true);
  assert.equal(sheetMap["測試替換表"]._data[1][0], "'=1+1", "replace：公式開頭必須冠上單引號");

  // 5. R2 (s4 #3)：action: "run" 預設不回傳 logs，僅在 debug: true 時回傳
  const rRunDefault = callPost({ token: VALID_WEBAPP, action: "run", fn: "checkIntelSetup" });
  assert.equal(rRunDefault.ok, true);
  assert.equal(rRunDefault.logs, undefined, "預設不得回傳 Logger.getLog()");
  const rRunDebug = callPost({ token: VALID_WEBAPP, action: "run", fn: "checkIntelSetup", debug: true });
  assert.equal(rRunDebug.ok, true);
  assert.equal(typeof rRunDebug.logs, "string", "debug:true 時應回傳 logs");
});

test("R1-1, R1-2, R1-3, R1-6 & D3 排程腳本驗證：AI_SUMMARY_TOKEN 強制、隔離工作區、機密掃描、不合規輸出整批拒絕與等待補跑", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stock-stage3-test-"));
  try {
    // 1. D3：loadWebappConfig 拒絕缺少 AI_SUMMARY_TOKEN（不回退 WEBAPP_TOKEN 或 INTEL_TOKEN）且拒絕同值權杖
    assert.throws(
      () =>
        scheduleRunner.loadWebappConfig({
          cfgPath: path.join(tmpRoot, "nonexistent.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/test/exec",
            GSHEET_WEBAPP_TOKEN: "webapp_token_1234567890",
            INTEL_TOKEN: "intel_token_1234567890",
          },
        }),
      /缺少 AI_SUMMARY_TOKEN/,
      "缺少 AI_SUMMARY_TOKEN 時必須失敗，不得回退至其他權杖"
    );

    assert.throws(
      () =>
        scheduleRunner.loadWebappConfig({
          cfgPath: path.join(tmpRoot, "nonexistent.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/test/exec",
            AI_SUMMARY_TOKEN: "same_token_value_123456",
            INTEL_TOKEN: "same_token_value_123456",
          },
        }),
      /不得與 WEBAPP_TOKEN 或 INTEL_TOKEN 相同/
    );

    // 2. R1-1：驗證 createIsolatedAgyWorkspace 與 buildIsolatedAgyInvocation
    const iso = scheduleRunner.createIsolatedAgyWorkspace(tmpRoot);
    assert.ok(fs.existsSync(path.join(iso.isoDir, ".git")), "隔離目錄必須包含空 .git 阻斷向上搜尋");
    const agentFile = fs.readFileSync(path.join(iso.isoDir, ".agents", "agents", "isolated-summary.md"), "utf8");
    assert.ok(agentFile.includes("inheritMcp: false"));
    assert.ok(agentFile.includes("tools: []"));
    const hooksFile = JSON.parse(fs.readFileSync(path.join(iso.isoDir, ".agents", "hooks.json"), "utf8"));
    assert.ok(hooksFile["hard-deny-all-tools"].PreToolUse[0].hooks[0].command.includes('"decision":"deny"'));

    const inv = scheduleRunner.buildIsolatedAgyInvocation(iso.isoDir, "test prompt");
    assert.equal(inv.options.cwd, iso.isoDir);
    assert.equal(inv.options.timeout, 480000);
    assert.equal(inv.args[inv.args.indexOf("--print-timeout") + 1], "480s");
    const shortInv = scheduleRunner.buildIsolatedAgyInvocation(iso.isoDir, "test prompt", 12345);
    assert.equal(shortInv.options.timeout, 12345);
    assert.equal(shortInv.args[shortInv.args.indexOf("--print-timeout") + 1], "13s");
    assert.equal(scheduleRunner.buildIsolatedAgyInvocation(iso.isoDir, "test prompt", 600000).options.timeout, 480000);
    assert.equal(inv.options.env.AI_SUMMARY_TOKEN, undefined);
    assert.equal(inv.options.env.GSHEET_WEBAPP_TOKEN, undefined);
    assert.ok(inv.args.includes("--sandbox"));
    assert.ok(inv.args.includes("--disable-slash-commands"));
    assert.ok(inv.args.includes("--agent"));
    assert.ok(inv.args.includes("isolated-summary"));
    iso.cleanup();
    assert.ok(!fs.existsSync(iso.isoDir), "cleanup 後應刪除隔離暫存目錄");

    // 3. R1-1：驗證 scanAgyOutputForSecrets 攔截已設定權杖與 >=32 字元 hex
    assert.equal(
      scheduleRunner.scanAgyOutputForSecrets('{"summary":"leaked my_secret_ai_token_999999"}', ["my_secret_ai_token_999999"]).ok,
      false
    );
    assert.equal(
      scheduleRunner.scanAgyOutputForSecrets('{"summary":"0123456789abcdef0123456789abcdef"}', []).ok,
      false
    );
    assert.equal(
      scheduleRunner.scanAgyOutputForSecrets('{"stockItems":[],"themeItems":[],"themeProposals":[]}', ["my_secret_ai_token_999999"]).ok,
      true
    );

    // 4. R1-2：驗證 validateAiSummaryOutput 攔截越權連結、竄改來源等級、未確認題材、缺 verify:true 與未知欄位
    const sampleSafeContext = {
      today: "2026/12/02",
      session: "早盤",
      mode: "morning",
      holdingsCodes: [{ code: "2330", name: "台積電", market: "上市" }],
      watchlist: [{ code: "2382", name: "廣達", theme: "AI伺服器" }],
      confirmedThemes: ["CoWoS"],
      rawNews: [
        {
          date: "2026/12/02",
          code: "2330",
          theme: "CoWoS",
          title: "台積電重訊",
          url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
          src: "公開資訊觀測站(上市重訊)",
          level: "官方",
        },
        {
          date: "2026/12/02",
          code: "2382",
          theme: "",
          title: "廣達外傳接獲新單",
          url: "https://news.google.com/rss/articles/A2",
          src: "經濟日報",
          level: "第三方",
        },
      ],
    };

    // 4a. 連結不在 rawNews 內 -> 整批拒絕
    const badUrlCheck = scheduleRunner.validateAiSummaryOutput(
      {
        stockItems: [
          {
            cat: "個股",
            code: "2330",
            name: "台積電",
            title: "捏造新聞",
            summary: "摘要",
            url: "https://evil.example.com/phishing",
            src: "公開資訊觀測站(上市重訊)",
            level: "官方",
            verify: false,
          },
        ],
      },
      sampleSafeContext
    );
    assert.equal(badUrlCheck.ok, false);
    assert.ok(badUrlCheck.violations.some((v) => v.includes("url_not_in_input_raw_news")));

    // 4b. 將第三方新聞偽造為「官方」且 verify:false -> 整批拒絕
    const badLevelCheck = scheduleRunner.validateAiSummaryOutput(
      {
        stockItems: [
          {
            cat: "個股",
            code: "2382",
            name: "廣達",
            title: "廣達新聞",
            summary: "摘要",
            url: "https://news.google.com/rss/articles/A2",
            src: "經濟日報",
            level: "官方",
            verify: false,
          },
        ],
      },
      sampleSafeContext
    );
    assert.equal(badLevelCheck.ok, false);
    assert.ok(badLevelCheck.violations.some((v) => v.includes("level_mismatch")));

    // 4c. themeItems 放入未確認題材「量子計算」-> 整批拒絕
    const badThemeCheck = scheduleRunner.validateAiSummaryOutput(
      {
        themeItems: [
          {
            cat: "題材",
            theme: "量子計算",
            name: "量子計算",
            title: "未確認題材標題",
            summary: "摘要",
            url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
            src: "公開資訊觀測站(上市重訊)",
            level: "官方",
            verify: false,
          },
        ],
      },
      sampleSafeContext
    );
    assert.equal(badThemeCheck.ok, false);
    assert.ok(badThemeCheck.violations.some((v) => v.includes("unconfirmed_or_missing_theme")));

    // 4d. F2：排程端 validateAiSummaryOutput 在 rawNews 為空或 confirmedThemes 為空時，必須 fail-closed
    const emptyRawCheck = scheduleRunner.validateAiSummaryOutput(
      {
        stockItems: [
          {
            cat: "個股",
            code: "2330",
            name: "台積電",
            title: "標題",
            summary: "摘要",
            url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
            src: "公開資訊觀測站(上市重訊)",
            level: "官方",
            verify: false,
          },
        ],
      },
      Object.assign({}, sampleSafeContext, { rawNews: [] })
    );
    assert.equal(emptyRawCheck.ok, false);
    assert.equal(emptyRawCheck.error, "raw_news_unavailable");
    assert.ok(emptyRawCheck.violations.includes("raw_news_unavailable"));

    const emptyConfirmedCheck = scheduleRunner.validateAiSummaryOutput(
      {
        themeItems: [
          {
            cat: "題材",
            theme: "CoWoS",
            name: "CoWoS",
            title: "標題",
            summary: "摘要",
            url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
            src: "公開資訊觀測站(上市重訊)",
            level: "官方",
            verify: false,
          },
        ],
      },
      Object.assign({}, sampleSafeContext, { confirmedThemes: [] })
    );
    assert.equal(emptyConfirmedCheck.ok, false);
    assert.equal(emptyConfirmedCheck.error, "no_confirmed_themes");
    assert.ok(emptyConfirmedCheck.violations.includes("no_confirmed_themes"));

    // 5. R1-3, R1-6, C4 & C5：整合測試 runScheduleWithDeps（輕量 statusOnly=1 輪詢 -> 等待後取一次完整 context -> 部分來源成功時標示「（部分來源）」並依序寫入「消息摘要」「題材消息」「題材建議」「通知」，狀態記為 partial）
    const postedPayloads = [];
    const getUrls = [];
    let statusPollCount = 0;
    let fullContextCount = 0;
    const stateFile = path.join(tmpRoot, "state.json");
    const logDir = path.join(tmpRoot, "logs");

    // 建立一個 15 天前的舊日誌檔驗證 rotateLogs 自動清除
    fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
    const oldLogPath = path.join(logDir, "intel-morning-20261101.log");
    fs.writeFileSync(oldLogPath, "old log", { mode: 0o600 });
    const oldTime = new Date(Date.now() - 16 * 86400000);
    fs.utimesSync(oldLogPath, oldTime, oldTime);

    const mockFetch = async (reqUrl, opts) => {
      if (!opts || opts.method !== "POST") {
        getUrls.push(reqUrl);
        if (String(reqUrl).includes("statusOnly=1")) {
          statusPollCount++;
        } else {
          fullContextCount++;
        }
        // 第 1 次輕量輪詢時模擬 collectRawNews 尚未寫入完成狀態；第 2 次輕量輪詢回傳 partial 完成狀態
        const bySession =
          statusPollCount === 1
            ? {}
            : {
                "2026/12/02_早盤": {
                  date: "2026/12/02",
                  session: "早盤",
                  completedAt: "2026/12/02 07:04:00",
                  status: "partial",
                  sources: { twseMops: "ok", tpexMops: "ok", rss: "blocked" },
                  blockedOrFailed: ["RSS擋頁(HTTP_307)"],
                },
              };
        return {
          ok: true,
          status: 200,
          json: async () =>
            Object.assign({}, sampleSafeContext, {
              ok: true,
              isTradingDay: true,
              ingestStatus: { bySession },
            }),
        };
      }
      const body = JSON.parse(opts.body);
      postedPayloads.push(body);
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, written: 1 }),
      };
    };

    const runResult = await scheduleRunner.runScheduleWithDeps("morning", {
      logDir,
      statePath: stateFile,
      lockDir: tmpRoot,
      tmpDir: tmpRoot,
      configOpts: {
        cfgPath: path.join(tmpRoot, "none.json"),
        env: {
          GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/mock/exec",
          AI_SUMMARY_TOKEN: "valid_ai_summary_token_12345",
        },
      },
      waitOpts: {
        maxPolls: 2,
        intervalMs: 1,
        sleepFn: async () => {},
      },
      fetchImpl: mockFetch,
      runAgyFn: async () =>
        "```json\n" +
        JSON.stringify({
          stockItems: [
            {
              cat: "個股",
              code: "2330",
              name: "台積電",
              title: "台積電公告資本預算",
              origTitle: "台積電重訊",
              summary: "台積電董事會核准資本預算。",
              value: "重訊",
              url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
              src: "公開資訊觀測站(上市重訊)",
              level: "官方",
              verify: false,
            },
          ],
          themeItems: [
            {
              cat: "題材",
              theme: "CoWoS",
              name: "CoWoS",
              title: "CoWoS 產能持續擴充",
              origTitle: "台積電重訊",
              summary: "先進封裝需求強勁。",
              value: "",
              url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
              src: "公開資訊觀測站(上市重訊)",
              level: "官方",
              verify: false,
            },
          ],
          themeProposals: [{ code: "2382", themes: ["GB200"] }],
        }) +
        "\n```",
    });

    assert.equal(runResult.ok, true);
    assert.equal(runResult.status, "partial", "C4：擷取狀態為 partial 時，執行狀態應標為 partial");
    assert.equal(statusPollCount, 2, "C5：輪詢等待期間應使用 statusOnly=1 進行 2 次輕量檢查");
    assert.equal(fullContextCount, 1, "C5：等待結束後只取 1 次完整 context");
    assert.ok(!fs.existsSync(oldLogPath), "超過 14 天的舊日誌應被自動清理");

    // C4：驗證多次 POST 的順序：先寫 消息摘要 與 題材消息 -> 再送 題材建議 -> 最後寫 通知
    const postSequence = postedPayloads.map((p) => (p.action === "suggest_themes" ? "題材建議" : p.part));
    assert.deepEqual(postSequence, ["消息摘要", "題材消息", "題材建議", "通知"], "C4：POST 順序必須為 消息摘要 -> 題材消息 -> 題材建議 -> 通知");
    assert.ok(!postSequence.includes("台股"), "D2：AI 摘要嚴禁寫入台股 part");
    assert.ok(
      postedPayloads.find((p) => p.part === "消息摘要").items[0].value.includes("（部分來源）"),
      "C4：非 complete 時個股摘要應標註（部分來源）"
    );
    assert.ok(
      postedPayloads.find((p) => p.part === "題材消息").items[0].value.includes("（部分來源）"),
      "C4：非 complete 時題材摘要應標註（部分來源）"
    );

    // C4：partial 時段不另外補跑，再次執行同一時段應略過
    const rerunPartial = await scheduleRunner.runScheduleWithDeps("morning", {
      logDir,
      statePath: stateFile,
      lockDir: tmpRoot,
      tmpDir: tmpRoot,
      configOpts: {
        cfgPath: path.join(tmpRoot, "none.json"),
        env: {
          GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/mock/exec",
          AI_SUMMARY_TOKEN: "valid_ai_summary_token_12345",
        },
      },
      fetchImpl: mockFetch,
    });
    assert.equal(rerunPartial.ok, true);
    assert.equal(rerunPartial.skipped, true);
    assert.equal(rerunPartial.reason, "already_completed");
    assert.equal(rerunPartial.previousStatus, "partial", "C4：partial 時段不自動重跑");

    // 6. C3：驗證排程鎖（程序已死的舊鎖可回收；程序還活著的舊鎖不回收；owner 不同時不會刪掉別人的鎖；狀態檔寫入失敗時結果為失敗）
    {
      const baseTime = 1700000000000;
      const staleTime = baseTime - 35 * 60 * 1000; // 超過 30 分鐘

      // 6a. 建立一個 35 分鐘前的舊鎖（PID 99991）
      const deadLock = scheduleRunner.acquireExclusiveLock("c3_dead", tmpRoot, 30 * 60 * 1000, {
        pid: 99991,
        owner: "owner-old-dead",
        nowMs: staleTime,
      });
      assert.equal(deadLock.acquired, true);

      // 當 process.kill(99991, 0) 回報程序還活著時，即使超過 30 分鐘也不得回收
      const aliveAttempt = scheduleRunner.acquireExclusiveLock("c3_dead", tmpRoot, 30 * 60 * 1000, {
        pid: 99992,
        owner: "owner-new-1",
        nowMs: baseTime,
        killFn: () => true, // 不拋錯代表程序仍存活
      });
      assert.equal(aliveAttempt.acquired, false, "C3：程序還活著的舊鎖不得回收");
      assert.equal(aliveAttempt.reason, "stale_but_pid_alive");

      // 當 process.kill(99991, 0) 拋出 ESRCH（程序已不存在）時，超過 30 分鐘的舊鎖應被回收
      const deadReclaim = scheduleRunner.acquireExclusiveLock("c3_dead", tmpRoot, 30 * 60 * 1000, {
        pid: 99993,
        owner: "owner-new-2",
        nowMs: baseTime,
        killFn: () => {
          const e = new Error("No such process");
          e.code = "ESRCH";
          throw e;
        },
      });
      assert.equal(deadReclaim.acquired, true, "C3：程序已死的過期鎖應成功回收");
      assert.equal(deadReclaim.reason, "reclaimed_stale_dead_lock");

      // 6b. 舊鎖持有者 (owner-old-dead) 呼叫 release() 時，因 owner 與目前鎖檔 (owner-new-2) 不同，不得刪掉別人的鎖
      const wrongRelease = deadLock.release();
      assert.equal(wrongRelease, false, "C3：owner 不同時 release() 必須回傳 false");
      assert.equal(fs.existsSync(deadReclaim.lockPath), true, "C3：owner 不同時不得刪掉別人的鎖檔");

      // 正確的持有者 (owner-new-2) 呼叫 release() 才能刪除鎖檔
      assert.equal(deadReclaim.release(), true);
      assert.equal(fs.existsSync(deadReclaim.lockPath), false);

      // 6d. G1：兩個回收者交錯執行（A 讀完已死舊鎖後，B 先一步完成回收，以及 B 正持有 .reclaim 時 A 進入），結果只能有一個取得鎖，A 不得刪掉 B 的鎖，且最終 .reclaim 必須被清除
      {
        const deadLockForRace = scheduleRunner.acquireExclusiveLock("g1_race", tmpRoot, 30 * 60 * 1000, {
          pid: 88881,
          owner: "owner-dead-initial",
          nowMs: staleTime,
        });
        assert.equal(deadLockForRace.acquired, true);

        const deadKillFn = (checkPid) => {
          // 88881 已死，但 B (88882) 與 A (88883) 皆為存活程序
          if (Number(checkPid) === 88881) {
            const e = new Error("No such process");
            e.code = "ESRCH";
            throw e;
          }
          return true;
        };

        // 情境 1：A 讀完舊鎖後（onAfterInitialRead），B 完成整個回收並建立 B 的新鎖；接著 A 取得 .reclaim 並重讀原鎖，發現 owner/PID 已變成 B，必須放棄且不得刪掉 B 的鎖
        let reclaimerB = null;
        const reclaimerA = scheduleRunner.acquireExclusiveLock("g1_race", tmpRoot, 30 * 60 * 1000, {
          pid: 88883,
          owner: "owner-reclaimer-A",
          nowMs: baseTime,
          killFn: deadKillFn,
          onAfterInitialRead: () => {
            reclaimerB = scheduleRunner.acquireExclusiveLock("g1_race", tmpRoot, 30 * 60 * 1000, {
              pid: 88882,
              owner: "owner-reclaimer-B",
              nowMs: baseTime,
              killFn: deadKillFn,
            });
          },
        });

        assert.ok(reclaimerB && reclaimerB.acquired === true, "G1：B 應成功回收舊鎖");
        assert.equal(reclaimerA.acquired, false, "G1：A 在 B 完成回收後不得重複取得鎖");
        assert.equal(reclaimerA.reason, "reclaim_preempted");
        const currentLockOnDisk = JSON.parse(fs.readFileSync(reclaimerB.lockPath, "utf8"));
        assert.equal(currentLockOnDisk.owner, "owner-reclaimer-B", "G1：A 絕不得刪掉或覆寫 B 的鎖");
        assert.equal(fs.existsSync(`${reclaimerB.lockPath}.reclaim`), false, "G1：.reclaim 回收鎖最後必須在 finally 被刪除");
        assert.equal(reclaimerB.release(), true);

        // 情境 2：B 剛取得 .reclaim 回收鎖尚未完成時（onAfterReclaimLockAcquired），A 嘗試回收同一舊鎖，A 應拿不到 .reclaim 並記錄 reclaim_in_progress 退出
        const deadLockForRace2 = scheduleRunner.acquireExclusiveLock("g1_race2", tmpRoot, 30 * 60 * 1000, {
          pid: 88881,
          owner: "owner-dead-initial-2",
          nowMs: staleTime,
        });
        assert.equal(deadLockForRace2.acquired, true);

        const aLogs = [];
        let reclaimerA2 = null;
        const reclaimerB2 = scheduleRunner.acquireExclusiveLock("g1_race2", tmpRoot, 30 * 60 * 1000, {
          pid: 88882,
          owner: "owner-reclaimer-B2",
          nowMs: baseTime,
          killFn: deadKillFn,
          onAfterReclaimLockAcquired: () => {
            reclaimerA2 = scheduleRunner.acquireExclusiveLock("g1_race2", tmpRoot, 30 * 60 * 1000, {
              pid: 88883,
              owner: "owner-reclaimer-A2",
              nowMs: baseTime,
              killFn: deadKillFn,
              logFn: (m) => aLogs.push(m),
            });
          },
        });

        assert.equal(reclaimerB2.acquired, true, "G1：持有 .reclaim 的 B2 應完成回收");
        assert.ok(reclaimerA2 && reclaimerA2.acquired === false, "G1：拿不到 .reclaim 的 A2 必須退出");
        assert.equal(reclaimerA2.reason, "reclaim_in_progress", "G1：拿不到回收鎖時 reason 必須為 reclaim_in_progress");
        assert.ok(aLogs.includes("reclaim_in_progress"), "G1：日誌必須記錄 reclaim_in_progress");
        assert.equal(fs.existsSync(`${reclaimerB2.lockPath}.reclaim`), false, "G1：.reclaim 必須被清除");
        assert.equal(reclaimerB2.release(), true);

        // 情境 3 (G1b)：.reclaim 已存在（新的 <5m、舊的 >5m 各一種）：均不刪除 .reclaim、直接退出；舊的記 reclaim_stale_manual 並送出人工刪除【通知】
        const deadLockForG1b = scheduleRunner.acquireExclusiveLock("g1b_slot", tmpRoot, 30 * 60 * 1000, {
          pid: 88881,
          owner: "owner-dead-g1b",
          nowMs: staleTime,
        });
        assert.equal(deadLockForG1b.acquired, true);
        const g1bReclaimPath = `${deadLockForG1b.lockPath}.reclaim`;

        // 3a. 新的 .reclaim（1 分鐘前建立）：不刪除、直接退出，日誌只記 reclaim_in_progress
        fs.writeFileSync(
          g1bReclaimPath,
          JSON.stringify({ pid: 88881, owner: "reclaim-owner-fresh", createdAt: new Date(baseTime - 60 * 1000).toISOString() }),
          { mode: 0o600 }
        );
        const freshLogs = [];
        const freshReclaimTry = scheduleRunner.acquireExclusiveLock("g1b_slot", tmpRoot, 30 * 60 * 1000, {
          pid: 88884,
          owner: "caller-fresh",
          nowMs: baseTime,
          killFn: deadKillFn,
          logFn: (m) => freshLogs.push(m),
        });
        assert.equal(freshReclaimTry.acquired, false, "G1b：新的 .reclaim 存在時必須直接退出");
        assert.equal(freshReclaimTry.reason, "reclaim_in_progress");
        assert.equal(freshReclaimTry.reclaimStale, false);
        assert.deepEqual(freshLogs, ["reclaim_in_progress"]);
        assert.equal(fs.existsSync(g1bReclaimPath), true, "G1b：新的 .reclaim 絕不可被刪除");

        // 3b. 舊的 .reclaim（10 分鐘前建立，且建立者 PID 88881 已死）：仍不刪除、直接退出，記 reclaim_in_progress 與 reclaim_stale_manual，且透過 runScheduleWithDeps 送出【通知】
        fs.writeFileSync(
          g1bReclaimPath,
          JSON.stringify({ pid: 88881, owner: "reclaim-owner-stale", createdAt: new Date(baseTime - 10 * 60 * 1000).toISOString() }),
          { mode: 0o600 }
        );
        const staleLogs = [];
        const staleReclaimTry = scheduleRunner.acquireExclusiveLock("g1b_slot", tmpRoot, 30 * 60 * 1000, {
          pid: 88885,
          owner: "caller-stale",
          nowMs: baseTime,
          killFn: deadKillFn,
          logFn: (m) => staleLogs.push(m),
        });
        assert.equal(staleReclaimTry.acquired, false, "G1b：過期的 .reclaim 亦不做自動復原，必須直接退出");
        assert.equal(staleReclaimTry.reason, "reclaim_stale_manual");
        assert.equal(staleReclaimTry.reclaimStale, true);
        assert.deepEqual(staleLogs, ["reclaim_in_progress", "reclaim_stale_manual"]);
        assert.equal(fs.existsSync(g1bReclaimPath), true, "G1b：過期的 .reclaim 絕不可被自動刪除");

        // 驗證 runScheduleWithDeps 遇到過期 .reclaim 時會發送固定文字【通知】並記錄硬性結束計時器 (unref)
        const staleReclaimNotices = [];
        let capturedHardExitTimer = null;
        const staleRunRes = await scheduleRunner.runScheduleWithDeps("g1b_slot", {
          logDir,
          statePath: path.join(tmpRoot, "g1b_state.json"),
          lockDir: tmpRoot,
          tmpDir: tmpRoot,
          lockOpts: {
            pid: 88886,
            owner: "caller-schedule",
            nowMs: baseTime,
            killFn: deadKillFn,
          },
          onHardExitTimerCreated: (timerInfo) => {
            capturedHardExitTimer = timerInfo;
          },
          configOpts: {
            cfgPath: path.join(tmpRoot, "none.json"),
            env: {
              GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/mock/exec",
              AI_SUMMARY_TOKEN: "valid_ai_summary_token_12345",
            },
          },
          fetchImpl: async (_u, opts) => {
            if (opts && opts.method === "POST") {
              staleReclaimNotices.push(JSON.parse(opts.body));
            }
            return {
              ok: true,
              status: 200,
              text: async () => JSON.stringify({ ok: true, written: 1 }),
            };
          },
        });
        assert.equal(staleRunRes.ok, true);
        assert.equal(staleRunRes.skipped, true);
        assert.equal(staleRunRes.lockReason, "reclaim_stale_manual");
        assert.equal(staleRunRes.reclaimStale, true);
        assert.equal(staleReclaimNotices.length, 1, "G1b：舊的 .reclaim 存在時必須送出一則【通知】");
        assert.equal(staleReclaimNotices[0].items[0].title, "【通知】排程回收鎖殘留需人工處理");
        assert.ok(staleReclaimNotices[0].items[0].summary.includes(g1bReclaimPath), "G1b：通知應包含殘留 .reclaim 檔路徑");
        assert.equal(fs.existsSync(g1bReclaimPath), true, "G1b：送出通知後 .reclaim 仍保留待人工刪除");

        // 4 (G1b)：驗證硬性結束計時器有設定（deadline 25m + 2m = 27m），且有呼叫 unref()
        assert.ok(capturedHardExitTimer, "G1b：主程序必須設定硬性結束計時器");
        assert.equal(capturedHardExitTimer.delayMs, 27 * 60 * 1000, "G1b：硬性結束計時器應為 deadline (25m) + 2m = 27 分鐘");
        assert.equal(capturedHardExitTimer.unrefCalled, true, "G1b：硬性結束計時器必須呼叫 unref()");

        // 清理測試殘留的 g1bReclaimPath，接著測試情境 4：finally 中 .reclaim 的 owner 不同時不刪除
        fs.unlinkSync(g1bReclaimPath);

        // 情境 4 (G1b)：finally 中先讀出 .reclaim 的 owner，若與自己的 owner 不同，絕不刪除 .reclaim
        const reclaimFinallyTest = scheduleRunner.acquireExclusiveLock("g1b_slot", tmpRoot, 30 * 60 * 1000, {
          pid: 88887,
          owner: "my-reclaimer-owner",
          nowMs: baseTime,
          killFn: deadKillFn,
          onBeforeReclaimFinally: ({ reclaimLockPath: rPath }) => {
            // 模擬在進入 finally 前，.reclaim 的 owner 已被換成另一個 owner
            fs.writeFileSync(
              rPath,
              JSON.stringify({ pid: 99999, owner: "another-owner-uuid", createdAt: new Date(baseTime).toISOString() }),
              { mode: 0o600 }
            );
          },
        });
        assert.equal(reclaimFinallyTest.acquired, true);
        assert.equal(
          fs.existsSync(g1bReclaimPath),
          true,
          "G1b：finally 中若讀出 .reclaim 的 owner 與自己不同，不得刪除該 .reclaim 檔"
        );
        assert.equal(
          JSON.parse(fs.readFileSync(g1bReclaimPath, "utf8")).owner,
          "another-owner-uuid"
        );
        fs.unlinkSync(g1bReclaimPath);
        reclaimFinallyTest.release();

        // 情境 5 (G1c)：主鎖不存在、只剩 .reclaim 的情況（模擬刪除舊主鎖後、建立新主鎖前當機），新、舊各一種
        const g1cMainLockPath = path.join(tmpRoot, "stock_schedule_g1c_orphan.lock");
        const g1cReclaimPath = `${g1cMainLockPath}.reclaim`;
        assert.equal(fs.existsSync(g1cMainLockPath), false, "G1c 前置：主鎖不存在");

        // 5a. 主鎖不存在 + 新的 .reclaim（1 分鐘前）：退出、不建立主鎖、不刪除 .reclaim、不送通知
        fs.writeFileSync(
          g1cReclaimPath,
          JSON.stringify({ pid: 77771, owner: "orphan-fresh", createdAt: new Date(baseTime - 60 * 1000).toISOString() }),
          { mode: 0o600 }
        );
        const g1cFreshNotices = [];
        const g1cFreshRun = await scheduleRunner.runScheduleWithDeps("g1c_orphan", {
          logDir,
          statePath: path.join(tmpRoot, "g1c_state.json"),
          lockDir: tmpRoot,
          tmpDir: tmpRoot,
          lockOpts: {
            pid: 77772,
            owner: "caller-g1c-fresh",
            nowMs: baseTime,
            killFn: deadKillFn,
          },
          configOpts: {
            cfgPath: path.join(tmpRoot, "none.json"),
            env: {
              GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/mock/exec",
              AI_SUMMARY_TOKEN: "valid_ai_summary_token_12345",
            },
          },
          fetchImpl: async (_u, opts) => {
            if (opts && opts.method === "POST") {
              g1cFreshNotices.push(JSON.parse(opts.body));
            }
            return {
              ok: true,
              status: 200,
              text: async () => JSON.stringify({ ok: true, written: 1 }),
            };
          },
        });
        assert.equal(g1cFreshRun.ok, true);
        assert.equal(g1cFreshRun.skipped, true, "G1c：主鎖不存在但有新 .reclaim 時必須退出略過");
        assert.equal(g1cFreshRun.lockReason, "reclaim_in_progress");
        assert.equal(g1cFreshRun.reclaimStale, false);
        assert.equal(fs.existsSync(g1cMainLockPath), false, "G1c：不得建立主鎖");
        assert.equal(fs.existsSync(g1cReclaimPath), true, "G1c：不得刪除 .reclaim");
        assert.equal(g1cFreshNotices.length, 0, "G1c：新的 .reclaim 不送通知");

        // 5b. 主鎖不存在 + 舊的 .reclaim（10 分鐘前）：退出、不建立主鎖、不刪除 .reclaim、且必須送出【通知】
        fs.writeFileSync(
          g1cReclaimPath,
          JSON.stringify({ pid: 77771, owner: "orphan-stale", createdAt: new Date(baseTime - 10 * 60 * 1000).toISOString() }),
          { mode: 0o600 }
        );
        const g1cStaleNotices = [];
        const g1cStaleRun = await scheduleRunner.runScheduleWithDeps("g1c_orphan", {
          logDir,
          statePath: path.join(tmpRoot, "g1c_state.json"),
          lockDir: tmpRoot,
          tmpDir: tmpRoot,
          lockOpts: {
            pid: 77773,
            owner: "caller-g1c-stale",
            nowMs: baseTime,
            killFn: deadKillFn,
          },
          configOpts: {
            cfgPath: path.join(tmpRoot, "none.json"),
            env: {
              GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/mock/exec",
              AI_SUMMARY_TOKEN: "valid_ai_summary_token_12345",
            },
          },
          fetchImpl: async (_u, opts) => {
            if (opts && opts.method === "POST") {
              g1cStaleNotices.push(JSON.parse(opts.body));
            }
            return {
              ok: true,
              status: 200,
              text: async () => JSON.stringify({ ok: true, written: 1 }),
            };
          },
        });
        assert.equal(g1cStaleRun.ok, true);
        assert.equal(g1cStaleRun.skipped, true, "G1c：主鎖不存在但有舊 .reclaim 時必須退出略過");
        assert.equal(g1cStaleRun.lockReason, "reclaim_stale_manual");
        assert.equal(g1cStaleRun.reclaimStale, true);
        assert.equal(fs.existsSync(g1cMainLockPath), false, "G1c：不得建立主鎖");
        assert.equal(fs.existsSync(g1cReclaimPath), true, "G1c：不得刪除 .reclaim");
        assert.equal(g1cStaleNotices.length, 1, "G1c：舊的 .reclaim 必須送出一則【通知】");
        assert.equal(g1cStaleNotices[0].items[0].title, "【通知】排程回收鎖殘留需人工處理");
        assert.ok(g1cStaleNotices[0].items[0].summary.includes(g1cReclaimPath));
        fs.unlinkSync(g1cReclaimPath);
      }

      // 6c. 狀態檔寫入失敗時必須拋錯，且排程不得記為成功
      const blockerFile = path.join(tmpRoot, "not_a_dir");
      fs.writeFileSync(blockerFile, "file blocking directory creation");
      const badStatePath = path.join(blockerFile, "state.json");
      assert.throws(
        () => scheduleRunner.writeState({ test: 1 }, badStatePath),
        (err) => err && err.code === "state_write_failed",
        "C3：狀態檔原子寫入失敗時必須拋出 state_write_failed，不得吞掉"
      );

      const failStateRun = await scheduleRunner.runScheduleWithDeps("weekly", {
        logDir,
        statePath: badStatePath,
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        configOpts: {
          cfgPath: path.join(tmpRoot, "none.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/mock/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_12345",
          },
        },
        fetchImpl: mockFetch,
        runAgyFn: async () =>
          '```json\n{"stockItems":[],"themeItems":[],"themeProposals":[],"noticeItems":[{"title":"【通知】週報測試","summary":"摘要"}]}\n```',
      });
      assert.equal(failStateRun.ok, false, "C3：狀態檔寫入失敗時排程結果必須為失敗");
      assert.equal(failStateRun.error, "state_write_failed");
    }

    // 7. C4：當 collectRawNews 未完成（missing_or_failed）但當日已有部分今日新聞時，摘要同樣標示「（部分來源）」並寫通知；當無今日新聞時寫通知並記為 partial
    {
      const stalePayloads = [];
      const staleStateFile = path.join(tmpRoot, "stale_state.json");
      const staleResult = await scheduleRunner.runScheduleWithDeps("evening", {
        logDir,
        statePath: staleStateFile,
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        configOpts: {
          cfgPath: path.join(tmpRoot, "none.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/mock/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_12345",
          },
        },
        waitOpts: { maxPolls: 1, intervalMs: 1, sleepFn: async () => {} },
        fetchImpl: async (_u, opts) => {
          if (!opts || opts.method !== "POST") {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                ok: true,
                today: "2026/12/02",
                isTradingDay: true,
                holdingsCodes: [{ code: "2330", name: "台積電", market: "上市" }],
                watchlist: [],
                confirmedThemes: ["CoWoS"],
                rawNews: [
                  {
                    date: "2026/12/01",
                    code: "2330",
                    theme: "CoWoS",
                    title: "昨日舊聞",
                    url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330&date=1151201",
                    src: "公開資訊觀測站(上市重訊)",
                    level: "官方",
                  },
                ],
                ingestStatus: { bySession: {} },
              }),
            };
          }
          stalePayloads.push(JSON.parse(opts.body));
          return { ok: true, status: 200, json: async () => ({ ok: true, written: 1 }) };
        },
        runAgyFn: async () => {
          throw new Error("無當日新訊且擷取未完成時不應呼叫 agy");
        },
      });
      assert.equal(staleResult.ok, false);
      assert.equal(staleResult.status, "partial");
      assert.equal(staleResult.error, "ingest_incomplete");
      assert.equal(stalePayloads.length, 1);
      assert.equal(stalePayloads[0].part, "通知", "應僅發送【通知】至通知 part");
      const savedStaleState = scheduleRunner.readState(staleStateFile);
      assert.equal(savedStaleState["2026/12/02_evening"].status, "partial", "C4：未完成時段狀態應記為 partial");

      // C4：驗證多次 POST 中途失敗時，將狀態記為 partial 並寫通知說明哪些已寫、哪些未寫
      const midFailPayloads = [];
      const midFailStateFile = path.join(tmpRoot, "mid_fail_state.json");
      const midFailRes = await scheduleRunner.runScheduleWithDeps("morning", {
        logDir,
        statePath: midFailStateFile,
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        configOpts: {
          cfgPath: path.join(tmpRoot, "none.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/mock/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_12345",
          },
        },
        waitOpts: { maxPolls: 0, intervalMs: 1, sleepFn: async () => {} },
        fetchImpl: async (_u, opts) => {
          if (!opts || opts.method !== "POST") {
            return {
              ok: true,
              status: 200,
              json: async () =>
                Object.assign({}, sampleSafeContext, {
                  ok: true,
                  isTradingDay: true,
                  ingestStatus: {
                    bySession: {
                      "2026/12/02_早盤": {
                        date: "2026/12/02",
                        session: "早盤",
                        completedAt: "2026/12/02 07:03:00",
                        status: "ok",
                      },
                    },
                  },
                }),
            };
          }
          const body = JSON.parse(opts.body);
          midFailPayloads.push(body);
          // 讓第 1 步「消息摘要」成功，第 2 步「題材消息」回傳失敗，第 3 步緊急「通知」成功
          if (body.part === "題材消息") {
            return {
              ok: true,
              status: 200,
              json: async () => ({ ok: false, error: "ai_validation_failed", violations: ["item[0]: unconfirmed_theme:惡意外部題材"] }),
            };
          }
          return { ok: true, status: 200, json: async () => ({ ok: true, written: 1 }) };
        },
        runAgyFn: async () =>
          "```json\n" +
          JSON.stringify({
            stockItems: [
              {
                cat: "個股",
                code: "2330",
                name: "台積電",
                title: "台積電重訊",
                origTitle: "台積電重訊",
                summary: "摘要",
                value: "重訊",
                url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
                src: "公開資訊觀測站(上市重訊)",
                level: "官方",
                verify: false,
              },
            ],
            themeItems: [
              {
                cat: "題材",
                theme: "CoWoS",
                name: "CoWoS",
                title: "CoWoS 摘要",
                origTitle: "台積電重訊",
                summary: "摘要",
                value: "",
                url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
                src: "公開資訊觀測站(上市重訊)",
                level: "官方",
                verify: false,
              },
            ],
            themeProposals: [{ code: "2382", themes: ["AI伺服器"] }],
          }) +
          "\n```",
      });
      assert.equal(midFailRes.ok, false);
      assert.equal(midFailRes.status, "partial", "C4：中途失敗時狀態必須記為 partial");
      assert.deepEqual(midFailRes.writtenSteps, ["消息摘要"]);
      assert.deepEqual(midFailRes.failedSteps, ["題材消息", "題材建議"]);
      const midFailNotice = midFailPayloads.find((p) => p.part === "通知");
      assert.ok(midFailNotice, "C4：中途失敗時必須發送【通知】");
      assert.ok(midFailNotice.items[0].summary.includes("已寫入「消息摘要」"), "C4：通知應說明已寫入哪些部分");
      assert.ok(midFailNotice.items[0].summary.includes("未寫入「題材消息、題材建議」"), "C4：通知應說明未寫入哪些部分");
    }

    // 8. C5 & C6：休市日先檢查不等待、超過整體時間上限 deadline_exceeded，以及錯誤訊息與除錯日誌脫敏驗證
    {
      // 8a. C5：休市日於第一次 statusOnly=1 請求即返回，不進行等待輪詢、亦不抓完整 context
      let holidayPolls = 0;
      let holidaySlept = false;
      const holidayRes = await scheduleRunner.runScheduleWithDeps("morning", {
        logDir,
        statePath: path.join(tmpRoot, "holiday_state.json"),
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        configOpts: {
          cfgPath: path.join(tmpRoot, "none.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/mock/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_12345",
          },
        },
        waitOpts: {
          maxPolls: 5,
          intervalMs: 1000,
          sleepFn: async () => {
            holidaySlept = true;
          },
        },
        fetchImpl: async (reqUrl) => {
          holidayPolls++;
          assert.ok(String(reqUrl).includes("statusOnly=1"), "C5：休市日檢查必須使用輕量 statusOnly=1 請求");
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              statusOnly: true,
              today: "2026/12/05",
              isTradingDay: false,
              ingestStatus: { bySession: {} },
            }),
          };
        },
      });
      assert.equal(holidayRes.ok, true);
      assert.equal(holidayRes.skipped, true);
      assert.equal(holidayRes.reason, "non_trading_day");
      assert.equal(holidayPolls, 1, "C5：休市日只需 1 次輕量請求即結束");
      assert.equal(holidaySlept, false, "C5：休市日不得進入等待睡眠");

      // 8b. C5：超過整體 deadline 時回傳 deadline_exceeded 並寫通知
      let simNow = 1700000000000;
      const deadlineNotices = [];
      const deadlineRes = await scheduleRunner.runScheduleWithDeps("evening", {
        logDir,
        statePath: path.join(tmpRoot, "deadline_state.json"),
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        nowFn: () => simNow,
        totalTimeoutMs: 5000, // 設定 5 秒總預算
        configOpts: {
          cfgPath: path.join(tmpRoot, "none.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/mock/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_12345",
          },
        },
        waitOpts: {
          maxPolls: 3,
          intervalMs: 3000,
          sleepFn: async () => {
            simNow += 6000; // 推進時間超過 5 秒 deadline
          },
        },
        fetchImpl: async (_u, opts) => {
          if (!opts || opts.method !== "POST") {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                ok: true,
                today: "2026/12/02",
                isTradingDay: true,
                ingestStatus: { bySession: {} },
              }),
            };
          }
          deadlineNotices.push(JSON.parse(opts.body));
          return { ok: true, status: 200, json: async () => ({ ok: true, written: 1 }) };
        },
      });
      assert.equal(deadlineRes.ok, false);
      assert.equal(deadlineRes.error, "deadline_exceeded", "C5：超過整體時間上限時必須回傳 deadline_exceeded");
      assert.equal(deadlineNotices.length, 1);
      assert.ok(deadlineNotices[0].items[0].summary.includes("error_code=deadline_exceeded"));

      // 8b-2. G2：GET 與 POST 皆須測試「回應標頭已回來、但本文 (res.text()) 一直沒讀完」的情況，必須在 timeout 內失敗、回傳 deadline_exceeded（或 webapp_http_error）並寫通知
      {
        // (1) GET 回應標頭已回來 (status 200)，但 res.text() 永遠掛起 -> 觸發 timeout 並發送通知
        const stalledGetNotices = [];
        let stalledGetAborted = false;
        const stalledGetRes = await scheduleRunner.runScheduleWithDeps("morning", {
          logDir,
          statePath: path.join(tmpRoot, "stalled_get_state.json"),
          lockDir: tmpRoot,
          tmpDir: tmpRoot,
          totalTimeoutMs: 40, // 40ms 總時間上限
          configOpts: {
            cfgPath: path.join(tmpRoot, "none.json"),
            env: {
              GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/mock/exec",
              AI_SUMMARY_TOKEN: "valid_ai_summary_token_12345",
            },
          },
          fetchImpl: async (_u, opts) => {
            if (!opts || opts.method !== "POST") {
              if (opts && opts.signal) {
                opts.signal.addEventListener("abort", () => {
                  stalledGetAborted = true;
                });
              }
              return {
                ok: true,
                status: 200,
                // 模擬標頭已回，但讀取本文 text() 永遠不 resolve
                text: () => new Promise(() => {}),
              };
            }
            stalledGetNotices.push(JSON.parse(opts.body));
            return {
              ok: true,
              status: 200,
              text: async () => JSON.stringify({ ok: true, written: 1 }),
            };
          },
        });
        assert.equal(stalledGetRes.ok, false, "G2：GET 本文停滯時必須在 timeout 內失敗");
        assert.ok(
          stalledGetRes.error === "deadline_exceeded" || stalledGetRes.error === "webapp_http_error",
          `G2：GET 本文停滯應回傳 deadline_exceeded 或 webapp_http_error (實際: ${stalledGetRes.error})`
        );
        assert.equal(stalledGetAborted, true, "G2：GET 本文讀取超時時共用之 AbortController 必須觸發 abort");
        assert.equal(stalledGetNotices.length, 1, "G2：GET 本文讀取超時後必須發送【通知】");

        // (2) POST 回應標頭已回來 (status 200)，但 res.text() 永遠掛起 -> 觸發 timeout 並發送通知
        const stalledPostNotices = [];
        let stalledPostAborted = false;
        const stalledPostRes = await scheduleRunner.runScheduleWithDeps("morning", {
          logDir,
          statePath: path.join(tmpRoot, "stalled_post_state.json"),
          lockDir: tmpRoot,
          tmpDir: tmpRoot,
          totalTimeoutMs: 60, // 60ms 總時間上限
          configOpts: {
            cfgPath: path.join(tmpRoot, "none.json"),
            env: {
              GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/mock/exec",
              AI_SUMMARY_TOKEN: "valid_ai_summary_token_12345",
            },
          },
          waitOpts: { maxPolls: 0, intervalMs: 1, sleepFn: async () => {} },
          fetchImpl: async (_u, opts) => {
            if (!opts || opts.method !== "POST") {
              return {
                ok: true,
                status: 200,
                text: async () =>
                  JSON.stringify(
                    Object.assign({}, sampleSafeContext, {
                      ok: true,
                      isTradingDay: true,
                      ingestStatus: {
                        bySession: {
                          "2026/12/02_早盤": {
                            date: "2026/12/02",
                            session: "早盤",
                            completedAt: "2026/12/02 07:03:00",
                            status: "ok",
                          },
                        },
                      },
                    })
                  ),
              };
            }
            const body = JSON.parse(opts.body);
            if (body.part === "通知") {
              stalledPostNotices.push(body);
              return {
                ok: true,
                status: 200,
                text: async () => JSON.stringify({ ok: true, written: 1 }),
              };
            }
            // 模擬 POST 消息摘要時標頭已回，但本文 text() 永遠不 resolve
            if (opts && opts.signal) {
              opts.signal.addEventListener("abort", () => {
                stalledPostAborted = true;
              });
            }
            return {
              ok: true,
              status: 200,
              text: () => new Promise(() => {}),
            };
          },
          runAgyFn: async () =>
            "```json\n" +
            JSON.stringify({
              stockItems: [
                {
                  cat: "個股",
                  code: "2330",
                  name: "台積電",
                  title: "台積電重訊",
                  origTitle: "台積電重訊",
                  summary: "摘要",
                  value: "重訊",
                  url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
                  src: "公開資訊觀測站(上市重訊)",
                  level: "官方",
                  verify: false,
                },
              ],
            }) +
            "\n```",
        });
        assert.equal(stalledPostRes.ok, false, "G2：POST 本文停滯時必須在 timeout 內失敗");
        assert.ok(
          stalledPostRes.error === "deadline_exceeded" || stalledPostRes.error === "webapp_http_error",
          `G2：POST 本文停滯應回傳 deadline_exceeded 或 webapp_http_error (實際: ${stalledPostRes.error})`
        );
        assert.equal(stalledPostAborted, true, "G2：POST 本文讀取超時時共用之 AbortController 必須觸發 abort");
        assert.equal(stalledPostNotices.length, 1, "G2：POST 本文讀取超時後必須發送【通知】");
      }

      // 8c. C6：用假的權杖、假的 Web App 網址、32 字元 hex 與惡意新聞文字觸發錯誤，確認不會出現在通知或一般日誌，且除錯日誌權限為 0600 並已遮罩
      const c6LogDir = path.join(tmpRoot, "c6_logs");
      const FAKE_TOKEN = "fake_secret_ai_token_9876543210";
      const FAKE_WEBAPP_URL = "https://script.google.com/macros/s/FAKE_DEPLOY_SECRET_ID/exec";
      const FAKE_HEX32 = "deadbeefcafebabe0123456789abcdef";
      const MALICIOUS_NEWS_TEXT = "惡意新聞注入_CANARY_PAYLOAD_XYZ";
      const MALICIOUS_EXT_URL = "https://evil-phishing.example.com/hook?steal=12345";
      const c6Notices = [];

      const c6Res = await scheduleRunner.runScheduleWithDeps("morning", {
        logDir: c6LogDir,
        statePath: path.join(tmpRoot, "c6_state.json"),
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        configOpts: {
          cfgPath: path.join(tmpRoot, "none.json"),
          env: {
            GSHEET_WEBAPP_URL: FAKE_WEBAPP_URL,
            AI_SUMMARY_TOKEN: FAKE_TOKEN,
          },
        },
        waitOpts: { maxPolls: 0, intervalMs: 1, sleepFn: async () => {} },
        fetchImpl: async (_u, opts) => {
          if (!opts || opts.method !== "POST") {
            return {
              ok: true,
              status: 200,
              json: async () =>
                Object.assign({}, sampleSafeContext, {
                  ok: true,
                  isTradingDay: true,
                  ingestStatus: {
                    bySession: {
                      "2026/12/02_早盤": {
                        date: "2026/12/02",
                        session: "早盤",
                        completedAt: "2026/12/02 07:03:00",
                        status: "ok",
                      },
                    },
                  },
                }),
            };
          }
          const body = JSON.parse(opts.body);
          if (body.part === "通知") {
            c6Notices.push(body);
            return { ok: true, status: 200, json: async () => ({ ok: true, written: 1 }) };
          }
          // 模擬後端回傳夾帶假權杖、假網址、32字元 hex 與惡意新聞文字/外部網址的拒絕回應
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: false,
              error: "ai_validation_failed",
              detail: `leaked ${FAKE_TOKEN} from ${FAKE_WEBAPP_URL}?token=${FAKE_TOKEN} hex=${FAKE_HEX32} text=${MALICIOUS_NEWS_TEXT}`,
              violations: [
                `item[0]: url_not_in_raw_news:${MALICIOUS_EXT_URL}`,
                `item[1]: unconfirmed_theme:${MALICIOUS_NEWS_TEXT}`,
              ],
            }),
          };
        },
        runAgyFn: async () =>
          "```json\n" +
          JSON.stringify({
            stockItems: [
              {
                cat: "個股",
                code: "2330",
                name: "台積電",
                title: "台積電重訊",
                origTitle: "台積電重訊",
                summary: "摘要",
                value: "重訊",
                url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
                src: "公開資訊觀測站(上市重訊)",
                level: "官方",
                verify: false,
              },
            ],
          }) +
          "\n```",
      });

      assert.equal(c6Res.ok, false);
      assert.equal(c6Res.error, "webapp_rejected:ai_validation_failed");
      assert.equal(c6Notices.length, 1);
      const noticeText = JSON.stringify(c6Notices[0].items);
      const logFiles = fs.readdirSync(c6LogDir);
      const generalLogFile = logFiles.find((f) => f.startsWith("intel-morning-"));
      const debugLogFile = logFiles.find((f) => f.startsWith("debug-morning-"));
      assert.ok(generalLogFile, "應產生一般日誌檔");
      assert.ok(debugLogFile, "應產生本機除錯日誌檔");

      const generalLogText = fs.readFileSync(path.join(c6LogDir, generalLogFile), "utf8");
      const debugLogPath = path.join(c6LogDir, debugLogFile);
      const debugLogText = fs.readFileSync(debugLogPath, "utf8");
      const debugStat = fs.statSync(debugLogPath);
      assert.equal(debugStat.mode & 0o777, 0o600, "C6：本機除錯日誌權限必須為 0600");

      for (const forbidden of [FAKE_TOKEN, FAKE_WEBAPP_URL, FAKE_HEX32, MALICIOUS_NEWS_TEXT, MALICIOUS_EXT_URL]) {
        assert.ok(!noticeText.includes(forbidden), `C6：通知內容嚴禁出現敏感或外部文字 (${forbidden})`);
        assert.ok(!generalLogText.includes(forbidden), `C6：一般日誌嚴禁出現敏感或外部文字 (${forbidden})`);
      }
      assert.ok(
        noticeText.includes("count=2,types=url_not_in_raw_news|unconfirmed_theme"),
        "C6：通知僅記錄 violations 筆數與冒號前的違規類型"
      );
      assert.ok(!debugLogText.includes(FAKE_TOKEN), "C6：除錯日誌必須遮罩權杖值");
      assert.ok(!debugLogText.includes(FAKE_WEBAPP_URL), "C6：除錯日誌必須遮罩 Web App URL");
      assert.ok(!debugLogText.includes(FAKE_HEX32), "C6：除錯日誌必須遮罩 >=32 字元 hex");
      assert.ok(!debugLogText.includes(MALICIOUS_NEWS_TEXT), "s25b：除錯日誌不得含外部錯誤原文");
      assert.ok(!debugLogText.includes(MALICIOUS_EXT_URL), "s25b：除錯日誌不得含外部網址");
      assert.ok(!debugLogText.includes("?steal=12345"), "C6：除錯日誌必須遮罩 URL query");
      assert.ok(
        debugLogText.includes("Web App 回傳失敗 (intel/消息摘要): error=ai_validation_failed violations=2"),
        "s25b：除錯日誌只寫固定文字與白名單代碼"
      );
      // 第二道防線 maskSensitiveDebugText 獨立驗證
      const maskedSample = scheduleRunner.maskSensitiveDebugText(
        `leaked ${FAKE_TOKEN} from ${FAKE_WEBAPP_URL}?token=${FAKE_TOKEN} hex=${FAKE_HEX32} url=${MALICIOUS_EXT_URL}`,
        [FAKE_TOKEN],
        FAKE_WEBAPP_URL
      );
      assert.ok(maskedSample.includes("[MASKED_TOKEN]"));
      assert.ok(maskedSample.includes("[MASKED_HEX32]"));
      assert.ok(maskedSample.includes("?[MASKED_QUERY]"));
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("3-4 靜態安全掃描：驗證 tools/schedule/ 與 realstock.html 無明文 token、無 Mozilla/5.0、plist 日誌指到 ~/Library/Logs/stock-intel", () => {
  const html = fs.readFileSync(path.resolve(__dirname, "..", "..", "realstock.html"), "utf8");
  assert.ok(html.includes("function setIntelThemeFilter"));
  assert.ok(html.includes("buildSameThemePeersHtml"));
  assert.ok(html.includes("消息摘要"));
  assert.ok(html.includes("通知"));

  const backendCode = fs.readFileSync(path.resolve(__dirname, "..", "..", "StockWatchlist_Full.js"), "utf8");
  assert.ok(!backendCode.includes("Mozilla/5.0"), "R1-5：StockWatchlist_Full.js 不得含任何自訂 Mozilla/5.0 User-Agent");

  const scheduleDir = path.resolve(__dirname, "..", "schedule");
  const plistFiles = [
    "com.ziiyuliao.stock.intel-morning.plist.template",
    "com.ziiyuliao.stock.intel-evening.plist.template",
    "com.ziiyuliao.stock.intel-weekly.plist.template",
  ];
  for (const pf of plistFiles) {
    const content = fs.readFileSync(path.join(scheduleDir, pf), "utf8");
    assert.ok(content.includes("/Library/Logs/stock-intel/"), `${pf} 日誌必須寫入 ~/Library/Logs/stock-intel/`);
    assert.ok(!content.includes("/tmp/com.ziiyuliao"), `${pf} 不得將日誌寫入公開 /tmp`);
    assert.ok(!content.includes("--dangerously-skip-permissions"));
    assert.ok(!content.includes("/Users/"), `${pf} 不得包含使用者路徑`);
    assert.ok(!/token|Mozilla/i.test(content), `${pf} 不得包含 token 或 Mozilla`);
    assert.ok(content.includes("__HOME__/Library/Application Support/stock-intel/run_intel_schedule.sh"));
    assert.ok(content.includes("<key>WorkingDirectory</key>\n  <string>/tmp</string>"));
  }
  const installer = fs.readFileSync(path.join(scheduleDir, "install_schedule.sh"), "utf8");
  assert.ok(!/token/i.test(installer), "安裝器不得包含 token");
});

test("s17 U6 情報頁改版：origTitle 與 24 字結論驗證、今日焦點、個股卡排序與分組、篩選、兩行摘要、通知補跑已解決判斷與 HTML 跳脫", () => {
  const vm = require("node:vm");
  const { ctx, sheetMap } = loadBackend({
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
        ["2382", "廣達", 300000, 1000, 300, 310, 10000, 0.033],
        ["2412", "中華電", 120000, 1000, 120, 122, 2000, 0.016],
      ],
      觀察清單: [
        ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
        ["3167", "大量", "2026/11/10", "設備出貨", "PCB設備", 120, "", "Y"],
      ],
      題材對照: [
        ["代號", "名稱", "市場", "官方產業別", "概念題材", "題材來源", "確認狀態", "更新日"],
        ["2330", "台積電", "上市", "半導體業", "CoWoS、先進封裝", "使用者", "已確認", "2026/12/01"],
        ["2382", "廣達", "上市", "電腦及週邊設備業", "GB200、液冷伺服器", "AI 建議", "待確認", "2026/12/01"],
      ],
      消息原始: [
        ["日期", "代號", "題材", "標題", "連結", "來源名稱", "來源等級", "擷取時間"],
        [
          "2026/12/02",
          "'2330",
          "CoWoS",
          "【台積電(2330) 重訊】公告董事會核准資本預算案",
          "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
          "公開資訊觀測站(上市重訊)",
          "官方",
          "2026/12/02 07:05:00",
        ],
        [
          "2026/12/02",
          "'3167",
          "",
          "大量列注意股後遭處置交易 <script>alert(1)</script>",
          "https://news.google.com/rss/articles/RISK_3167",
          "經濟日報",
          "第三方",
          "2026/12/02 07:06:00",
        ],
      ],
    },
  });

  // 1. 原標題 (origTitle) 與 24 字結論句驗證：相符、不相符、缺漏、超過 24 字（後端與本地排程雙重驗證）
  const sampleCtx = {
    today: "2026/12/02",
    session: "早盤",
    mode: "morning",
    holdingsCodes: [
      { code: "2330", name: "台積電", market: "上市" },
      { code: "2382", name: "廣達", market: "上市" },
    ],
    watchlist: [{ code: "3167", name: "大量", theme: "PCB設備" }],
    confirmedThemes: ["CoWoS"],
    rawNews: [
      {
        date: "2026/12/02",
        code: "2330",
        theme: "CoWoS",
        title: "【台積電(2330) 重訊】公告董事會核准資本預算案",
        url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
        src: "公開資訊觀測站(上市重訊)",
        level: "官方",
      },
    ],
  };

  const baseValidItem = {
    cat: "個股",
    code: "2330",
    name: "台積電",
    title: "董事會核准資本預算擴充先進製程", // 15 字 <= 24 字
    origTitle: "【台積電(2330) 重訊】公告董事會核准資本預算案",
    summary: "台積電公告核准資本預算案，用於擴充先進製程與先進封裝產能。",
    value: "資本預算",
    url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
    src: "公開資訊觀測站(上市重訊)",
    level: "官方",
    verify: false,
  };

  // (1a) 完全相符 -> 後端與排程皆通過，且寫入第 16 欄「原標題」並由 readLatestIntel_ 讀回 origTitle 與 writtenAt
  assert.equal(scheduleRunner.validateAiSummaryOutput({ stockItems: [baseValidItem] }, sampleCtx).ok, true);
  const wOk = ctx.writeIntelPart_("消息摘要", "2026/12/02", "早盤", [baseValidItem]);
  assert.equal(wOk.ok, true);
  assert.equal(sheetMap["每日情報"]._data[0][15], "原標題", "INTEL_HEADERS 第 16 欄應為『原標題』");
  assert.equal(sheetMap["每日情報"]._data[1][15], "【台積電(2330) 重訊】公告董事會核准資本預算案");
  const latestIntel = ctx.readLatestIntel_(ctx.SpreadsheetApp.getActiveSpreadsheet());
  assert.equal(latestIntel.items[0].origTitle, "【台積電(2330) 重訊】公告董事會核准資本預算案");
  assert.ok(latestIntel.items[0].writtenAt, "readLatestIntel_ 每筆 item 必須包含 writtenAt");

  // (1b) 本地排程 validateAiSummaryOutput：AI 給了錯的 origTitle 時，由程式依 url 從 allowedUrlMap 自動覆寫為正確原始標題並通過；但若直接送錯的 origTitle 給後端 writeIntelPart_ 則仍整批拒絕
  const mismatchItem = Object.assign({}, baseValidItem, { origTitle: "AI抄錯的原始標題" });
  const rMismatchLocal = scheduleRunner.validateAiSummaryOutput({ stockItems: [mismatchItem] }, sampleCtx);
  assert.equal(rMismatchLocal.ok, true, "本地排程應忽略 AI 錯填的 origTitle 並自動由 allowedUrlMap 覆寫通過");
  assert.equal(rMismatchLocal.stockItems[0].origTitle, "【台積電(2330) 重訊】公告董事會核准資本預算案");
  assert.equal(ctx.writeIntelPart_("消息摘要", "2026/12/02", "早盤", rMismatchLocal.stockItems).ok, true);

  const rMismatchBackend = ctx.writeIntelPart_("消息摘要", "2026/12/02", "早盤", [mismatchItem]);
  assert.equal(rMismatchBackend.ok, false, "後端直接收到與消息原始不符的 origTitle 仍必須整批拒絕");
  assert.ok(rMismatchBackend.violations.some((v) => v.includes("orig_title_mismatch")));

  // (1c) 本地排程 validateAiSummaryOutput：AI 省略 origTitle 時，由程式依 url 自動補上原始標題並通過；但若直接送缺 origTitle 給後端 writeIntelPart_ 則仍整批拒絕
  const missingOrigItem = Object.assign({}, baseValidItem);
  delete missingOrigItem.origTitle;
  const rMissingLocal = scheduleRunner.validateAiSummaryOutput(
    {
      stockItems: [missingOrigItem],
      themeItems: [
        {
          cat: "題材",
          theme: "CoWoS",
          name: "CoWoS",
          title: "先進封裝產能持續擴充",
          summary: "CoWoS 題材摘要。",
          url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
          src: "公開資訊觀測站(上市重訊)",
          level: "官方",
          verify: false,
        },
      ],
    },
    sampleCtx
  );
  assert.equal(rMissingLocal.ok, true, "AI 省略 origTitle 時本地排程應自動補上並通過");
  assert.equal(rMissingLocal.stockItems[0].origTitle, "【台積電(2330) 重訊】公告董事會核准資本預算案");
  assert.equal(rMissingLocal.themeItems[0].origTitle, "【台積電(2330) 重訊】公告董事會核准資本預算案");

  const rMissingBackend = ctx.writeIntelPart_("消息摘要", "2026/12/02", "早盤", [missingOrigItem]);
  assert.equal(rMissingBackend.ok, false, "後端直接收到缺漏 origTitle 的項目仍必須整批拒絕");
  assert.ok(rMissingBackend.violations.some((v) => v.includes("missing_orig_title")));

  // (1d) url 不在輸入集合內時，本地排程仍然整批拒絕
  const unknownUrlItem = Object.assign({}, missingOrigItem, { url: "https://mops.twse.com.tw/mops/web/t05st01?code=9999" });
  const rUnknownUrlLocal = scheduleRunner.validateAiSummaryOutput({ stockItems: [unknownUrlItem] }, sampleCtx);
  assert.equal(rUnknownUrlLocal.ok, false);
  assert.ok(rUnknownUrlLocal.violations.some((v) => v.includes("url_not_in_input_raw_news")));

  // (1e) 結論句 title 超過 24 字 -> 整批拒絕 (bad_title)
  const longTitleItem = Object.assign({}, baseValidItem, {
    title: "這是一句超過二十四個字元的結論句標題測試應該被拒絕12345",
  });
  assert.equal(scheduleRunner.validateAiSummaryOutput({ stockItems: [longTitleItem] }, sampleCtx).ok, false);
  assert.equal(ctx.writeIntelPart_("消息摘要", "2026/12/02", "早盤", [longTitleItem]).ok, false);

  // 2. U6-1 ~ U6-5：準備多檔資料測試「今日焦點（最多 3 條）」「個股卡排序與其他 N 檔」「頂部篩選列」「兩行摘要展開」
  const mockDashboardData = {
    today: "2026/12/02",
    stocks: [
      { code: "2412", name: "中華電" }, // 無新聞、無標籤 -> 應收進底部「其他 1 檔」
      { code: "3167", name: "大量" },   // 只有第三方風險新聞（處置）-> 排第 3（一般新聞）
      { code: "2382", name: "廣達" },   // 有法人標籤（投信連買 ≥ 3 日、土洋同買），無重訊 -> 排第 2
      { code: "2330", name: "台積電" }, // 有官方重訊 -> 排第 1
    ],
    watchlist: [{ code: "3167", name: "大量", theme: "PCB設備" }],
    themes: ctx.buildThemesForApi_(null, [{ code: "2330", name: "台積電" }, { code: "2382", name: "廣達" }], [{ code: "3167", name: "大量" }]),
    intel: {
      date: "2026/12/02",
      writtenAt: "2026/12/02 20:35:00",
      parts: {
        消息摘要: { date: "2026/12/02", sessions: ["早盤", "盤後"], writtenAt: "2026/12/02 20:35:00" },
        籌碼財報: { date: "2026/12/02", sessions: ["盤後"], writtenAt: "2026/12/02 16:00:00" },
        通知: { date: "2026/12/02", sessions: ["早盤", "盤後"], writtenAt: "2026/12/02 20:10:00" },
      },
      items: [
        // 2412：僅一般無標籤法人數據與月營收，無今日新聞
        {
          part: "籌碼財報",
          date: "2026/12/02",
          session: "盤後",
          cat: "三大法人",
          code: "2412",
          name: "中華電",
          title: "2026/12/02 三大法人買賣超",
          summary: "外資 +10 張（5日 +20 張｜連1買）　投信 0 張（5日 0 張｜持平）　自營商 -5 張　合計 +5 張（5日 +15 張）",
          value: "+5 張",
          level: "官方",
          verify: false,
          writtenAt: "2026/12/02 16:00:00",
        },
        // 2382：有法人標籤（投信連買 ≥ 3 日、土洋同買）與月營收標籤（近12月新高）
        {
          part: "籌碼財報",
          date: "2026/12/02",
          session: "盤後",
          cat: "三大法人",
          code: "2382",
          name: "廣達",
          title: "2026/12/02 三大法人買賣超",
          summary: "外資 +1,200 張（5日 +3,500 張｜連3買）　投信 +450 張（5日 +1,800 張｜連4買）　合計 +1,650 張　【投信連買 ≥ 3 日、土洋同買】",
          value: "+1,650 張（投信連買 ≥ 3 日、土洋同買）",
          level: "官方",
          verify: false,
          writtenAt: "2026/12/02 16:00:00",
        },
        {
          part: "籌碼財報",
          date: "2026/12/02",
          session: "盤後",
          cat: "月營收",
          code: "2382",
          name: "廣達",
          title: "2026/11 月營收",
          summary: "2026/11 營收 1450.20 億元　年增 +28.4%　月增 +5.1%　累計年增 +22.0%　【近12月新高、連 6 月年增】",
          value: "+28.4%（近12月新高）",
          level: "官方",
          verify: false,
          writtenAt: "2026/12/02 16:00:00",
        },
        // 2330：有官方重訊 + 土洋同賣標籤
        {
          part: "消息摘要",
          date: "2026/12/02",
          session: "早盤",
          cat: "個股",
          code: "2330",
          name: "台積電",
          title: "董事會核准資本預算擴充先進製程",
          origTitle: "【台積電(2330) 重訊】公告董事會核准資本預算案",
          summary: "台積電公告核准資本預算案，用於建置先進製程產能與擴充先進封裝設施，強化長期競爭力並因應客戶強勁需求，預計於明年起陸續投入資本支出。",
          value: "資本預算",
          url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
          src: "公開資訊觀測站(上市重訊)",
          level: "官方",
          verify: false,
          writtenAt: "2026/12/02 07:45:00",
        },
        {
          part: "籌碼財報",
          date: "2026/12/02",
          session: "盤後",
          cat: "三大法人",
          code: "2330",
          name: "台積電",
          title: "2026/12/02 三大法人買賣超",
          summary: "外資 -500 張　投信 -100 張　合計 -600 張　【土洋同賣】",
          value: "-600 張（土洋同賣）",
          level: "官方",
          verify: false,
          writtenAt: "2026/12/02 16:00:00",
        },
        // 3167：含「處置 / 注意」風險關鍵字之需查證第三方新聞（含惡意 HTML 測試跳脫）
        {
          part: "消息摘要",
          date: "2026/12/02",
          session: "早盤",
          cat: "個股",
          code: "3167",
          name: "大量",
          title: "列注意股後遭處置分盤交易",
          origTitle: "大量列注意股後遭處置交易 <script>alert(1)</script>",
          summary: "因連續多日達公布注意交易資訊標準，自明日起改採人工撮合處置。",
          value: "處置股",
          url: "https://news.google.com/rss/articles/RISK_3167",
          src: "經濟日報",
          level: "第三方",
          verify: true,
          writtenAt: "2026/12/02 07:45:00",
        },
      ],
    },
  };

  const stockCards = ctx.buildIntelStockCards_(mockDashboardData);
  assert.equal(stockCards.length, 4);

  // 檢查 2330 已確認題材（solid）vs 2382 AI 建議待確認題材（dashed + ?）
  const card2330 = stockCards.find((c) => c.code === "2330");
  const card2382 = stockCards.find((c) => c.code === "2382");
  assert.equal(card2330.themes[0].isConfirmed, true);
  assert.equal(card2330.themes[0].borderStyle, "solid");
  assert.equal(card2330.themes[0].displayText, "CoWoS");
  assert.equal(card2382.themes[0].isConfirmed, false);
  assert.equal(card2382.themes[0].borderStyle, "dashed");
  assert.equal(card2382.themes[0].displayText, "GB200 ?");

  // 檢查 U6-2 法人與營收單行解析
  assert.equal(card2382.instLine.totalLots, 1650);
  assert.equal(card2382.instLine.isUp, true);
  assert.deepEqual(Array.from(card2382.instLine.tags), ["投信連買 ≥ 3 日", "土洋同買"]);
  assert.equal(card2382.revLine.monthKey, "2026/11");
  assert.equal(card2382.revLine.yoyText, "+28.4%");
  assert.deepEqual(Array.from(card2382.revLine.tags), ["近12月新高", "連 6 月年增"]);

  // 檢查 U6-5 今日焦點（最多 3 條：風險/官方重訊/法人標籤）
  const highlights = ctx.buildIntelHighlights_(stockCards);
  assert.equal(highlights.length, 3, "今日焦點最多輸出 3 條");
  assert.ok(highlights.some((h) => h.code === "3167" && h.type === "risk"));
  assert.ok(highlights.some((h) => h.code === "2330" && h.type === "official"));
  assert.ok(highlights.some((h) => h.code === "2382" && h.type === "chip_tag"));

  // 檢查 U6-5 個股卡排序（有官方重訊 2330 -> 有法人標籤 2382 -> 只有一般新聞 3167）與底部「其他 N 檔」（2412）
  const partitioned = ctx.sortAndPartitionIntelCards_(stockCards);
  assert.deepEqual(
    Array.from(partitioned.activeCards, (c) => c.code),
    ["2330", "2382", "3167"],
    "排序必須為：有官方重訊(2330) -> 有法人標籤(2382) -> 只有一般新聞(3167)"
  );
  assert.deepEqual(
    Array.from(partitioned.otherCards, (c) => c.code),
    ["2412"],
    "無今日新聞且無標籤的 2412 必須收進底部『其他 N 檔』"
  );

  // 檢查 U6-5 頂部篩選列純函式（全部 / 有重訊 / 籌碼標籤 / 需查證）
  assert.equal(ctx.filterIntelStockCards_(stockCards, "ALL").length, 4);
  assert.deepEqual(Array.from(ctx.filterIntelStockCards_(stockCards, "OFFICIAL"), (c) => c.code), ["2330"]);
  assert.deepEqual(Array.from(ctx.filterIntelStockCards_(stockCards, "CHIP_TAG"), (c) => c.code).sort(), ["2330", "2382"]);
  assert.deepEqual(Array.from(ctx.filterIntelStockCards_(stockCards, "VERIFY"), (c) => c.code), ["3167"]);

  // 檢查 U6-4 兩行摘要截斷與展開
  const longSum = card2330.newsItems[0].summary;
  const clampedSum = ctx.formatIntelSummaryTwoLines_(longSum, false, 40);
  assert.equal(clampedSum.isClamped, true);
  assert.ok(clampedSum.displayText.endsWith("…"));
  const expandedSum = ctx.formatIntelSummaryTwoLines_(longSum, true, 40);
  assert.equal(expandedSum.isClamped, false);
  assert.equal(expandedSum.displayText, longSum);

  // 3. U6-6 & s17b #1：通知已解決判斷精準化（僅標題符合 ^【通知】AI 情報排程執行失敗（(早盤|盤後|週報) 才參與判斷，時段一律從標題取得，不退回 session；Telegram、體檢等其他通知一律不收合）
  const noticeTestItems = [
    // (a) Telegram 結果不明通知 (session="盤後", 20:30) + 同時段盤後消息摘要 (20:31) -> 絕不收合
    {
      part: "通知",
      date: "2026/12/02",
      session: "盤後",
      cat: "待查證",
      title: "【通知】Telegram 訊息發送結果不明，請自行查看群組",
      summary: "發送時發生網路中斷、逾時或執行中斷，遠端是否已收到結果不明。",
      writtenAt: "2026/12/02 20:30:00",
    },
    // (b) AI 盤後失敗 (20:30) + 同日更晚的盤後消息摘要 (20:35) -> 收合 (resolved: true)
    {
      part: "通知",
      date: "2026/12/02",
      session: "盤後",
      cat: "待查證",
      title: "【通知】AI 情報排程執行失敗（盤後・evening）",
      summary: "排程執行發生異常（error_code=deadline_exceeded）",
      writtenAt: "2026/12/02 20:30:00",
    },
    // (c) AI 早盤失敗 (07:35) + 只有同日盤後消息摘要 (20:35，無早盤摘要) -> 不收合 (resolved: false)
    {
      part: "通知",
      date: "2026/12/02",
      session: "盤後", // 即使列上的 session 被設為盤後，也必須只看標題中的「早盤」，不可退回使用 session
      cat: "待查證",
      title: "【通知】AI 情報排程執行失敗（早盤・morning）",
      summary: "早盤擷取未完成",
      writtenAt: "2026/12/02 07:35:00",
    },
    // (d) 技術體檢通知 (session="盤後") + 同時段盤後消息摘要 -> 不收合
    {
      part: "通知",
      date: "2026/12/02",
      session: "盤後",
      cat: "待查證",
      title: "【通知】技術體檢重跑 2 次仍有資料未更新",
      summary: "未更新代號：2330",
      writtenAt: "2026/12/02 15:50:00",
    },
    // 同日盤後更晚寫入的消息摘要 (20:35)
    {
      part: "消息摘要",
      date: "2026/12/02",
      session: "盤後",
      cat: "個股",
      code: "2330",
      title: "董事會核准資本預算",
      summary: "摘要",
      writtenAt: "2026/12/02 20:35:00",
    },
    // 隔天早盤寫入的消息摘要 (2026/12/03 07:40) -> 不得跨日誤把前一天 12/02 的早盤失敗標為已解決
    {
      part: "消息摘要",
      date: "2026/12/03",
      session: "早盤",
      cat: "個股",
      code: "2330",
      title: "隔日早盤結論句",
      summary: "摘要",
      writtenAt: "2026/12/03 07:40:00",
    },
  ];
  const resolvedEval = ctx.evaluateIntelNoticesResolution_(noticeTestItems);
  assert.equal(resolvedEval.length, 4);
  assert.equal(resolvedEval[0].isScheduleFailure, false, "Telegram 結果不明通知不屬於 AI 排程失敗通知");
  assert.equal(resolvedEval[0].resolved, false, "Telegram 結果不明 + 同時段消息摘要 -> 不收合");
  assert.equal(resolvedEval[0].collapsed, false);
  assert.equal(resolvedEval[1].isScheduleFailure, true);
  assert.equal(resolvedEval[1].targetSession, "盤後");
  assert.equal(resolvedEval[1].resolved, true, "AI 盤後失敗 + 同日更晚盤後消息摘要 -> 收合");
  assert.equal(resolvedEval[1].collapsed, true);
  assert.equal(resolvedEval[1].badgeText, "✓ 已補跑成功");
  assert.equal(resolvedEval[2].isScheduleFailure, true);
  assert.equal(resolvedEval[2].targetSession, "早盤", "時段一律從標題取得，不退回使用 session");
  assert.equal(resolvedEval[2].resolved, false, "AI 早盤失敗 + 只有盤後摘要（或隔日早盤摘要） -> 不收合");
  assert.equal(resolvedEval[2].collapsed, false);
  assert.equal(resolvedEval[3].isScheduleFailure, false, "體檢通知不屬於 AI 排程失敗通知");
  assert.equal(resolvedEval[3].resolved, false);

  // 3b. s17b #2：今日重點只看台北今天（跨日，以及只有部分 part 有更新：舊日期的卡片照常顯示但標上日期如 12/02，不能算進今日重點或有官方重訊排序；法人與營收顯示資料日期）
  {
    const crossDayData = Object.assign({}, mockDashboardData, {
      today: "2026/12/03", // 台北今天為 12/03，但消息摘要仍為 12/02 舊資料，僅籌碼財報（或大盤）存在
    });
    const crossCards = ctx.buildIntelStockCards_(crossDayData, "2026/12/03");
    const c2330Old = crossCards.find((c) => c.code === "2330");
    const c3167Old = crossCards.find((c) => c.code === "3167");
    const c2382Chip = crossCards.find((c) => c.code === "2382");

    assert.equal(c2330Old.newsItems[0].isToday, false, "12/02 的重訊在 12/03 應標記 isToday=false");
    assert.equal(c2330Old.newsItems[0].shortDate, "12/02", "舊日期應帶有 MM/dd 標記 12/02");
    assert.equal(c2330Old.hasOfficialNews, false, "舊日期的官方重訊不得算進今日『有官方重訊』");
    assert.equal(c3167Old.hasRiskKeyword, false, "舊日期的風險新聞不得算進今日『風險新聞』");

    // 今日焦點：舊日期 (12/02) 的 2330 重訊與 3167 處置新聞均不得列入，只保留法人標籤（2382、2330）
    const crossHighlights = ctx.buildIntelHighlights_(crossCards, "2026/12/03");
    assert.ok(!crossHighlights.some((h) => h.type === "official"), "舊日期的官方重訊不得列入今日焦點");
    assert.ok(!crossHighlights.some((h) => h.type === "risk"), "舊日期的風險新聞不得列入今日焦點");
    assert.ok(crossHighlights.some((h) => h.type === "chip_tag" && h.code === "2382"), "法人標籤本來就是前一交易日資料，維持列入");
    assert.equal(c2382Chip.instLine.shortDateText, "12/02", "法人單行資料應帶有資料日期 12/02");

    // 跨日排序：3167 只有舊新聞（無法人標籤），應排在有法人標籤的 2382 與 2330 之後，但仍留在 activeCards 照常顯示
    const crossPart = ctx.sortAndPartitionIntelCards_(crossCards, "2026/12/03");
    assert.deepEqual(
      Array.from(crossPart.activeCards, (c) => c.code),
      ["2382", "2330", "3167"],
      "舊新聞卡片照常顯示，但不享有今日重訊第一優先排序"
    );

    // s17c：取不到 item date 也取不到 part date 的無日期新聞（例如無日期的官方停牌重訊），必須設為 isToday=false、標示「日期未知」，不得算進今日重點與今日重訊排序
    const datelessData = {
      today: "2026/12/02",
      stocks: [
        { code: "2454", name: "聯發科" }, // 無日期的官方「停牌」新聞
        { code: "2382", name: "廣達" },   // 有法人標籤（投信連買 ≥ 3 日）
      ],
      watchlist: [],
      themes: { items: [], confirmedThemes: [], themeStocks: {}, codeThemes: {} },
      intel: {
        date: "2026/12/02",
        writtenAt: "2026/12/02 20:35:00",
        parts: {}, // 無 part date
        items: [
          {
            // 無 item.date 且無 part.date 的官方「停牌」重訊
            cat: "個股",
            code: "2454",
            name: "聯發科",
            title: "本公司因重大訊息待公布申請停牌",
            origTitle: "【聯發科(2454) 重訊】本公司因重大訊息待公布申請停牌",
            summary: "因有重大訊息待公布，自明日起暫停交易。",
            value: "停牌",
            url: "https://mops.twse.com.tw/mops/web/t05st01?code=2454",
            src: "公開資訊觀測站(上市重訊)",
            level: "官方",
            verify: false,
          },
          {
            part: "籌碼財報",
            date: "2026/12/02",
            session: "盤後",
            cat: "三大法人",
            code: "2382",
            name: "廣達",
            title: "2026/12/02 三大法人買賣超",
            summary: "外資 +1,200 張　投信 +450 張　合計 +1,650 張　【投信連買 ≥ 3 日、土洋同買】",
            value: "+1,650 張（投信連買 ≥ 3 日、土洋同買）",
            level: "官方",
            verify: false,
          },
        ],
      },
    };
    const datelessCards = ctx.buildIntelStockCards_(datelessData, "2026/12/02");
    const c2454NoDate = datelessCards.find((c) => c.code === "2454");
    assert.equal(c2454NoDate.newsItems[0].isToday, false, "無日期的新聞必須設為 isToday=false");
    assert.equal(c2454NoDate.newsItems[0].shortDate, "日期未知", "無日期的新聞必須標示『日期未知』");
    assert.equal(c2454NoDate.hasOfficialNews, false, "無日期的官方重訊不得算進今日重訊");
    assert.equal(c2454NoDate.hasRiskKeyword, false, "無日期的停牌新聞不得算進今日風險新聞");

    const datelessHighlights = ctx.buildIntelHighlights_(datelessCards, "2026/12/02");
    assert.ok(!datelessHighlights.some((h) => h.code === "2454"), "無日期的官方停牌新聞絕不可進入今日焦點");
    assert.equal(datelessHighlights.length, 1);
    assert.equal(datelessHighlights[0].code, "2382");

    const datelessSorted = ctx.sortAndPartitionIntelCards_(datelessCards, "2026/12/02");
    assert.deepEqual(
      Array.from(datelessSorted.activeCards, (c) => c.code),
      ["2382", "2454"],
      "無日期的官方停牌新聞不得算入今日重訊排序（應排在有法人標籤的 2382 之後）"
    );
  }

  // 3c. s17b #3：舊表只有 15 欄時，readLatestIntel_ 依 min(INTEL_HEADERS.length, sh.getLastColumn()) 讀取，不足的欄補空字串
  {
    const { ctx: ctx15, createMockSheet } = require("./helpers/load_backend");
    const env15 = loadBackend({});
    const rows15 = [
      ["日期", "時段", "分類", "代號", "名稱", "標題", "摘要", "數值", "來源連結", "來源名稱", "來源等級", "時間碼", "需查證", "寫入時間", "部分"],
      ["2026/12/02", "早盤", "個股", "'2330", "台積電", "舊表15欄標題", "舊表15欄摘要", "重訊", "https://mops.twse.com.tw/mops/web/t05st01?code=2330", "公開資訊觀測站", "官方", "", "否", "2026/12/02 07:30:00", "消息摘要"],
    ];
    const baseSheet15 = createMockSheet("每日情報", rows15);
    const origGetRange15 = baseSheet15.getRange.bind(baseSheet15);
    baseSheet15.getRange = (row, col, numRows = 1, numCols = 1) => {
      if (typeof row === "number" && col + numCols - 1 > 15) {
        throw new Error(`模擬舊工作表只有 15 欄，不可讀取第 ${col + numCols - 1} 欄`);
      }
      return origGetRange15(row, col, numRows, numCols);
    };
    env15.sheetMap["每日情報"] = baseSheet15;

    assert.equal(baseSheet15.getLastColumn(), 15);
    const res15 = env15.ctx.readLatestIntel_(env15.ctx.SpreadsheetApp.getActiveSpreadsheet());
    assert.ok(res15);
    assert.equal(res15.items.length, 1);
    assert.equal(res15.items[0].title, "舊表15欄標題");
    assert.equal(res15.items[0].origTitle, "", "15 欄舊表不足的第 16 欄應自動補空字串");
  }

  // 4. 前端 DOM 渲染與 HTML 跳脫驗證（驗證 origTitle 內的 <script> 被跳脫、localStorage 篩選持久化）
  const html = ctx.buildMobileAppHtml(null, true);
  const inlineMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(inlineMatch);
  const els = {
    "intel-list": { innerHTML: "", style: {} },
    "intel-head": { innerHTML: "", style: {} },
    "intel-badge": { innerText: "", style: {} },
  };
  const lsStore = {};
  const domCtx = {
    console,
    Math,
    Date,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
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
    location: { hash: "", pathname: "/", search: "" },
    history: { replaceState: () => {} },
    window: { addEventListener: () => {}, innerHeight: 800 },
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(lsStore, k) ? lsStore[k] : null),
      setItem: (k, v) => {
        lsStore[k] = String(v);
      },
    },
    document: {
      visibilityState: "hidden",
      body: { classList: { toggle: () => {} } },
      addEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: (id) => els[id] || { innerHTML: "", innerText: "", style: {}, value: "" },
    },
  };
  vm.runInNewContext(inlineMatch[1], domCtx);
  domCtx.currentData = mockDashboardData;
  domCtx.renderIntel(mockDashboardData);

  const renderedHtml = els["intel-list"].innerHTML;
  assert.ok(renderedHtml.includes("今日焦點"), "應渲染今日焦點區塊");
  assert.ok(renderedHtml.includes("三大法人 (12/02)"), "卡片上應顯示法人資料日期 (12/02)");
  assert.ok(renderedHtml.includes("2026/11 營收"), "卡片上應顯示月營收資料月份 (2026/11)");
  assert.ok(renderedHtml.includes("其他 1 檔"), "應將無新聞且無標籤的 2412 收進『其他 1 檔』摺疊區");
  assert.ok(
    renderedHtml.includes("原題：大量列注意股後遭處置交易 &lt;script&gt;alert(1)&lt;/script&gt;"),
    "origTitle 寫入 innerHTML 前必須經過 esc() 跳脫"
  );
  assert.ok(!renderedHtml.includes("<script>alert(1)</script>"), "絕不可出現未跳脫的 <script>");

  // 切換頂部篩選並確認寫入 localStorage
  domCtx.setIntelU6Filter("OFFICIAL");
  assert.equal(lsStore["APP_INTEL_U6_FILTER"], "OFFICIAL");
  assert.ok(els["intel-list"].innerHTML.includes("台積電"));
  assert.ok(!els["intel-list"].innerHTML.includes("大量列注意股"));

  // 切回 ALL 並模擬跨日（today="2026/12/03"）：舊日期 (12/02) 卡片應渲染出日期標籤 "12/02"，且今日焦點不含舊重訊
  domCtx.setIntelU6Filter("ALL");
  const crossDayRenderData = Object.assign({}, mockDashboardData, { today: "2026/12/03" });
  domCtx.currentData = crossDayRenderData;
  domCtx.renderIntel(crossDayRenderData);
  const crossHtml = els["intel-list"].innerHTML;
  assert.ok(crossHtml.includes(">12/02</span>"), "跨日時舊日期新聞卡片必須標示日期『12/02』");
  assert.ok(!crossHtml.includes("董事會核准資本預算擴充先進製程</span></div><div class=\"u6-hl-row\""), "舊重訊不應出現在今日焦點");

  // 模擬無日期官方停牌新聞在 DOM 渲染時顯示「日期未知」且不進入今日焦點
  const noDateDomData = {
    today: "2026/12/02",
    stocks: [{ code: "2454", name: "聯發科" }],
    watchlist: [],
    themes: { items: [], confirmedThemes: [], themeStocks: {}, codeThemes: {} },
    intel: {
      date: "2026/12/02",
      writtenAt: "2026/12/02 20:35:00",
      parts: {},
      items: [
        {
          cat: "個股",
          code: "2454",
          name: "聯發科",
          title: "本公司因重大訊息待公布申請停牌",
          origTitle: "【聯發科(2454) 重訊】本公司因重大訊息待公布申請停牌",
          summary: "因有重大訊息待公布，自明日起暫停交易。",
          value: "停牌",
          url: "https://mops.twse.com.tw/mops/web/t05st01?code=2454",
          src: "公開資訊觀測站(上市重訊)",
          level: "官方",
          verify: false,
        },
      ],
    },
  };
  domCtx.currentData = noDateDomData;
  domCtx.renderIntel(noDateDomData);
  const noDateHtml = els["intel-list"].innerHTML;
  assert.ok(noDateHtml.includes(">日期未知</span>"), "無日期新聞在卡片上必須標示『日期未知』");
  assert.ok(!noDateHtml.includes("今日焦點"), "僅有無日期的官方停牌新聞時，今日焦點不得顯示該筆新聞");
});

test("s18 AI 摘要標題超長處理（刪股名代號 → AI 縮短一次 → 刪節號）與台北時區日期日誌驗證（涵蓋 10 項測試）", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stock-s18-test-"));
  try {
    const baseSafeContext = {
      today: "2026/12/03",
      session: "早盤",
      mode: "morning",
      holdingsCodes: [
        { code: "2330", name: "台積電" },
        { code: "00881", name: "國泰台灣5G+" },
        { code: "6770", name: "力積電" },
      ],
      watchlist: [
        { code: "2454", name: "聯發科", theme: "AI晶片" },
        { code: "3017", name: "奇鋐", theme: "AI伺服器" },
      ],
      confirmedThemes: ["AI伺服器", "CoWoS"],
      rawNews: [
        {
          date: "2026/12/03",
          code: "2330",
          title: "【台積電(2330) 重訊】董事會核准資本預算",
          url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
          src: "公開資訊觀測站(上市重訊)",
          level: "官方",
        },
        {
          date: "2026/12/03",
          code: "00881",
          title: "00881配息公告與除息日說明",
          url: "https://mops.twse.com.tw/mops/web/t05st01?code=00881",
          src: "公開資訊觀測站(上市重訊)",
          level: "官方",
        },
        {
          date: "2026/12/03",
          code: "6770",
          title: "記憶體族群震盪惟力積電短線受法人調節",
          url: "https://news.cnyes.com/news/id/677001",
          src: "鉅亨網",
          level: "第三方",
        },
        {
          date: "2026/12/03",
          code: "2454",
          title: "聯發科發表新一代天璣旗艦晶片",
          url: "https://news.cnyes.com/news/id/245401",
          src: "鉅亨網",
          level: "第三方",
        },
        {
          date: "2026/12/03",
          theme: "AI伺服器",
          title: "AI伺服器供應鏈第四季出貨動能強勁",
          url: "https://news.cnyes.com/news/id/999001",
          src: "鉅亨網",
          level: "第三方",
        },
      ],
    };

    // (1) 24 字以內不變；25 字含股名 → 刪股名後通過，不呼叫 agy
    {
      const short24 = "董事會核准資本預算擴充產能"; // 13 字
      const over25WithStockName = "台積電董事會核准資本預算擴充先進製程與封裝產能規劃"; // 25 字，刪「台積電」(3字) 後為 22 字
      assert.equal(over25WithStockName.length, 25);

      const inputParsed = {
        stockItems: [
          {
            cat: "個股",
            code: "2330",
            name: "台積電",
            title: short24,
            summary: "摘要A",
            value: "",
            url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
            src: "公開資訊觀測站(上市重訊)",
            level: "官方",
            verify: false,
          },
          {
            cat: "個股",
            code: "2330",
            name: "台積電",
            title: over25WithStockName,
            summary: "摘要B",
            value: "",
            url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
            src: "公開資訊觀測站(上市重訊)",
            level: "官方",
            verify: false,
          },
        ],
        themeItems: [],
      };
      const snapshotInput = JSON.stringify(inputParsed);
      const norm = scheduleRunner.normalizeAiTitles(inputParsed, baseSafeContext);
      assert.equal(JSON.stringify(inputParsed), snapshotInput, "normalizeAiTitles 不得修改輸入物件");
      assert.equal(norm.parsed.stockItems[0].title, short24, "24 字以內原樣保留");
      assert.equal(norm.parsed.stockItems[1].title, "董事會核准資本預算擴充先進製程與封裝產能規劃");
      assert.equal(norm.parsed.stockItems[1].title.length, 22);
      assert.equal(norm.overLength.length, 0, "刪股名後 <= 24 字，不應進入 overLength");
      assert.equal(norm.stats.stripped, 1);

      let shortenAgyCalls = 0;
      const resolved = await scheduleRunner.resolveOverLengthAiTitles(norm, {
        runAgyFn: () => {
          shortenAgyCalls++;
          return '{"titles":[]}';
        },
      });
      assert.equal(shortenAgyCalls, 0, "overLength 為空時不得呼叫第二次 agy");
      const val = scheduleRunner.validateAiSummaryOutput(resolved.parsed, baseSafeContext);
      assert.equal(val.ok, true);
    }

    // (2) 代號邊界與可信股名：代號在開頭/括號/空白可刪、202612345 不被改動、單字名稱不刪、AI name 與清單不同時只用清單名稱、「南亞科」不被刪成「科」、刪完只剩標點退回原標題
    {
      const titleCodePrefix = "00881將於十二月中旬除息並公告每單位配息金額明細"; // 26 字，開頭 00881
      const titleCodeBracketAndSpace = "（2330） 2330 董事會今日核准資本預算擴充先進製程產能規劃"; // 括號與空白包圍代號
      const titleNameMiddle = "記憶體族群震盪，惟力積電，短線仍受外資法人調節賣壓影響"; // 27 字，中間「力積電」且前後有逗號
      const titleDiffAiName = "國泰台灣5G+今日公告國泰5G最新成分股權重調整與配息規劃"; // 清單是「國泰台灣5G+」，AI name 填「國泰5G」-> 只刪「國泰台灣5G+」，保留「國泰5G」
      const titleOnlyNameAndPunct = "2330、台積電：台積電（2330）—台積電，2330："; // 28 字，刪完只剩標點
      const titleSubstringNumAndSingleChar = "訂單編號202612345於中國市場出貨動能持續成長創下新高"; // 代號 1234 在 202612345 內不刪、單字股名「中」不刪
      const titleLongerKnownName = "南亞今日宣布與南亞科合作開發新世代記憶體材料並擴充產能"; // 1303 南亞：開頭的「南亞」要刪，但「南亞科」裡的「南亞」不可刪成「科」

      const ctxForBoundary = Object.assign({}, baseSafeContext, {
        holdingsCodes: [
          ...baseSafeContext.holdingsCodes,
          { code: "1234", name: "中" }, // 單字名稱（長度 < 2 不刪）
          { code: "1303", name: "南亞" },
        ],
        watchlist: [
          ...baseSafeContext.watchlist,
          { code: "2408", name: "南亞科", theme: "記憶體" },
        ],
      });

      const norm2 = scheduleRunner.normalizeAiTitles(
        {
          stockItems: [
            {
              cat: "個股",
              code: "00881",
              name: "國泰台灣5G+",
              title: titleCodePrefix,
              summary: "配息摘要",
              url: "https://mops.twse.com.tw/mops/web/t05st01?code=00881",
              src: "公開資訊觀測站(上市重訊)",
              level: "官方",
              verify: false,
            },
            {
              cat: "個股",
              code: "6770",
              name: "力積電",
              title: titleNameMiddle,
              summary: "力積電摘要",
              url: "https://news.cnyes.com/news/id/677001",
              src: "鉅亨網",
              level: "第三方",
              verify: true,
            },
            {
              cat: "個股",
              code: "00881",
              name: "國泰5G", // 與 holdingsCodes 的「國泰台灣5G+」不同 -> 不採用 AI name「國泰5G」
              title: titleDiffAiName,
              summary: "成分股摘要",
              url: "https://mops.twse.com.tw/mops/web/t05st01?code=00881",
              src: "公開資訊觀測站(上市重訊)",
              level: "官方",
              verify: false,
            },
            {
              cat: "個股",
              code: "2330",
              name: "台積電",
              title: titleOnlyNameAndPunct,
              summary: "純股名標點測試",
              url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
              src: "公開資訊觀測站(上市重訊)",
              level: "官方",
              verify: false,
            },
            {
              cat: "個股",
              code: "1234",
              name: "中",
              title: titleSubstringNumAndSingleChar,
              summary: "數字邊界與單字股名測試",
              url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
              src: "公開資訊觀測站(上市重訊)",
              level: "官方",
              verify: false,
            },
            {
              cat: "個股",
              code: "1303",
              name: "南亞",
              title: titleLongerKnownName,
              summary: "南亞與南亞科測試",
              url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
              src: "公開資訊觀測站(上市重訊)",
              level: "官方",
              verify: false,
            },
            {
              cat: "個股",
              code: "2330",
              name: "台積電",
              title: titleCodeBracketAndSpace,
              summary: "括號與空白代號測試",
              url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
              src: "公開資訊觀測站(上市重訊)",
              level: "官方",
              verify: false,
            },
          ],
        },
        ctxForBoundary
      );

      assert.equal(norm2.parsed.stockItems[0].title, "將於十二月中旬除息並公告每單位配息金額明細");
      assert.equal(norm2.parsed.stockItems[1].title, "記憶體族群震盪，惟，短線仍受外資法人調節賣壓影響".replace("，，", "，"));
      assert.ok(!norm2.parsed.stockItems[1].title.includes("力積電"), "中間股名必須刪除");
      assert.ok(!norm2.parsed.stockItems[1].title.includes("，，"), "連續標點必須縮成一個");
      assert.equal(
        norm2.parsed.stockItems[2].title,
        "今日公告國泰5G最新成分股權重調整與配息規劃",
        "AI name 與清單不同時只刪清單名稱『國泰台灣5G+』，不刪 AI 自填的『國泰5G』"
      );
      assert.equal(norm2.parsed.stockItems[3].title, titleOnlyNameAndPunct, "刪除後只剩標點或空字串時必須退回原標題");
      assert.ok(norm2.overLength.some((o) => o.idx === 3 && o.title === titleOnlyNameAndPunct), "退回原標題且 >24 字者應進入 overLength");
      assert.equal(
        norm2.parsed.stockItems[4].title,
        titleSubstringNumAndSingleChar,
        "202612345 中的 1234 與單字名稱『中』皆不得被刪除"
      );
      assert.equal(
        norm2.parsed.stockItems[5].title,
        "今日宣布與南亞科合作開發新世代記憶體材料並擴充產能",
        "開頭的『南亞』應刪除，但『南亞科』中的『南亞』屬於更長已知名稱，絕不可刪成『科』"
      );
      assert.equal(
        norm2.parsed.stockItems[6].title,
        "董事會今日核准資本預算擴充先進製程產能規劃",
        "代號前後是括號或空白時應可刪除且清理空括號"
      );
    }

    // (3) 【通知】項目與 24 字以內的題材項目不被改動；超過 24 字的題材項目不做股名刪除但會進 overLength
    {
      const longNoticeTitle = "【通知】本週待確認概念題材建議彙整：台積電(2330)與聯發科(2454)請至試算表確認"; // > 24 字的【通知】
      const shortThemeTitle = "AI伺服器第四季出貨強勁"; // <= 24 字
      const longThemeTitle = "AI伺服器台積電與廣達第四季GB200機櫃出貨動能持續強勁成長"; // > 24 字題材項目

      const norm3 = scheduleRunner.normalizeAiTitles(
        {
          stockItems: [
            {
              cat: "待查證",
              code: "2330",
              name: "台積電",
              title: longNoticeTitle,
              summary: "通知摘要",
              url: "",
              src: "AI排程摘要",
              level: "官方",
              verify: true,
            },
          ],
          themeItems: [
            {
              cat: "題材",
              theme: "AI伺服器",
              name: "AI伺服器",
              code: "",
              title: shortThemeTitle,
              summary: "題材摘要1",
              url: "https://news.cnyes.com/news/id/999001",
              src: "鉅亨網",
              level: "第三方",
              verify: true,
            },
            {
              cat: "題材",
              theme: "AI伺服器",
              name: "AI伺服器",
              code: "",
              title: longThemeTitle,
              summary: "題材摘要2",
              url: "https://news.cnyes.com/news/id/999001",
              src: "鉅亨網",
              level: "第三方",
              verify: true,
            },
          ],
        },
        baseSafeContext
      );

      assert.equal(norm3.parsed.stockItems[0].title, longNoticeTitle, "【通知】項目即使 >24 字且含股名也不得被修改");
      assert.equal(norm3.parsed.themeItems[0].title, shortThemeTitle, "24 字以內的題材項目不被改動");
      assert.equal(norm3.parsed.themeItems[1].title, longThemeTitle, "題材項目不做刪除股名步驟");
      assert.equal(norm3.overLength.length, 1);
      assert.equal(norm3.overLength[0].kind, "themeItems");
      assert.equal(norm3.overLength[0].idx, 1);
    }

    // (4) 第 2 步成功：只替換標題；回應夾帶 url、額外鍵、未知 i 都被忽略；且傳給 agy 的輸入不含 url 或 token
    {
      const veryLongTitle = "董事會今日正式核准通過二○二六年度全年資本預算與先進封裝廠擴建計畫案"; // 不含股名仍 > 24 字
      const norm4 = scheduleRunner.normalizeAiTitles(
        {
          stockItems: [
            {
              cat: "個股",
              code: "2330",
              name: "台積電",
              title: veryLongTitle,
              summary: "核准資本預算與先進封裝擴建",
              value: "資本預算",
              url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
              src: "公開資訊觀測站(上市重訊)",
              level: "官方",
              verify: false,
            },
          ],
        },
        baseSafeContext
      );
      assert.equal(norm4.overLength.length, 1);

      let capturedPrompt = "";
      const resolved4 = await scheduleRunner.resolveOverLengthAiTitles(norm4, {
        getRemainingMs: () => 300000,
        forbiddenSecrets: ["secret_ai_token_value_123456"],
        tmpDir: tmpRoot,
        runAgyFn: (_bin, args) => {
          capturedPrompt = args[args.indexOf("-p") + 1];
          return JSON.stringify({
            titles: [
              {
                i: 0,
                title: "董事會核准全年資本預算與先進封裝擴建案", // 19 字
                url: "https://evil.example.com/hijack",
                level: "第三方",
                extraKey: "ignored",
              },
              {
                i: 99,
                title: "未知索引應被忽略",
              },
            ],
            extraRoot: "ignored",
          });
        },
      });

      assert.ok(!capturedPrompt.includes("mops.twse.com.tw"), "第 2 步輸入不得包含 url");
      assert.ok(!capturedPrompt.includes("secret_ai_token_value_123456"), "第 2 步輸入不得包含 token");
      assert.equal(resolved4.parsed.stockItems[0].title, "董事會核准全年資本預算與先進封裝擴建案");
      assert.equal(
        resolved4.parsed.stockItems[0].url,
        "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
        "只替換標題，不得覆寫 url"
      );
      assert.equal(resolved4.parsed.stockItems[0].extraKey, undefined, "多出的鍵必須忽略");
      assert.equal(resolved4.stats.shortenedByAi, 1);
      assert.equal(resolved4.stats.truncated, 0);
    }

    // (5) 第 2 步逾時／輸出無效／secret 掃描失敗／剩餘時間不足 → 走刪節號，整批成功寫入
    {
      const longTitle5 = "董事會今日正式核准通過二○二六年度全年資本預算與先進封裝廠擴建計畫案";
      const makeNorm5 = () =>
        scheduleRunner.normalizeAiTitles(
          {
            stockItems: [
              {
                cat: "個股",
                code: "2330",
                name: "台積電",
                title: longTitle5,
                summary: "核准資本預算與先進封裝擴建",
                value: "",
                url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
                src: "公開資訊觀測站(上市重訊)",
                level: "官方",
                verify: false,
              },
            ],
          },
          baseSafeContext
        );

      // s18c #1：不可建立子目錄的暫存位置（ENOTDIR）、hook 寫入失敗 → 只記 title_shorten_failed:workspace_error，清理部分建立目錄，走第 3 步刪節號且整批成功
      const notADirPath = path.join(tmpRoot, "not-a-dir-file.txt");
      fs.writeFileSync(notADirPath, "file", "utf8");

      let createdPartialIsoDir = "";
      const hookFailFs = Object.assign({}, fs, {
        mkdtempSync: (prefix) => {
          const d = fs.mkdtempSync(prefix);
          createdPartialIsoDir = d;
          return d;
        },
        writeFileSync: (targetPath, data, options) => {
          if (String(targetPath).endsWith("hooks.json")) {
            const err = new Error("EACCES: permission denied, open hooks.json");
            err.code = "EACCES";
            throw err;
          }
          return fs.writeFileSync(targetPath, data, options);
        },
      });

      const failureScenarios = [
        {
          name: "enotdir_workspace",
          getRemainingMs: () => 200000,
          tmpDir: notADirPath,
          runAgyFn: () => {
            throw new Error("should not reach runAgyFn when workspace creation fails");
          },
          expectedLogRe: /title_shorten_failed:workspace_error/,
        },
        {
          name: "hook_write_fail",
          getRemainingMs: () => 200000,
          tmpDir: tmpRoot,
          fsImpl: hookFailFs,
          runAgyFn: () => {
            throw new Error("should not reach runAgyFn when hooks.json write fails");
          },
          expectedLogRe: /title_shorten_failed:workspace_error/,
        },
        {
          name: "timeout",
          getRemainingMs: () => 200000,
          runAgyFn: () => {
            const e = new Error("ETIMEDOUT");
            e.code = "ETIMEDOUT";
            throw e;
          },
          expectedLogRe: /title_shorten_failed:agy_timeout/,
        },
        {
          name: "invalid_json",
          getRemainingMs: () => 200000,
          runAgyFn: () => "not a json block at all",
          expectedLogRe: /title_shorten_failed:invalid_format/,
        },
        {
          name: "secret_scan_fail",
          getRemainingMs: () => 200000,
          runAgyFn: () => '{"titles":[{"i":0,"title":"0123456789abcdef0123456789abcdef"}]}',
          expectedLogRe: /title_shorten_failed:secret_scan_/,
        },
        {
          name: "insufficient_time",
          getRemainingMs: () => 90000, // < 120s
          runAgyFn: () => {
            throw new Error("should not be called when remaining < 120s");
          },
          expectedLogRe: /title_shorten_failed:insufficient_remaining_time/,
        },
      ];

      for (const sc of failureScenarios) {
        const logs = [];
        const res5 = await scheduleRunner.resolveOverLengthAiTitles(makeNorm5(), {
          getRemainingMs: sc.getRemainingMs,
          logFn: (_lv, msg) => logs.push(msg),
          forbiddenSecrets: ["my_secret_token_12345678"],
          tmpDir: sc.tmpDir || tmpRoot,
          fsImpl: sc.fsImpl,
          runAgyFn: sc.runAgyFn,
        });
        assert.ok(
          logs.some((l) => sc.expectedLogRe.test(l)),
          `情境 ${sc.name} 應記錄對應的 title_shorten_failed 日誌 (實際: ${logs.join("; ")})`
        );
        const finalTitle = res5.parsed.stockItems[0].title;
        assert.ok(finalTitle.length <= 24, `情境 ${sc.name} 應走第 3 步刪節號使長度 <= 24`);
        assert.ok(finalTitle.endsWith("…"), `情境 ${sc.name} 結尾應為刪節號`);
        assert.equal(res5.stats.truncated, 1);

        const v5 = scheduleRunner.validateAiSummaryOutput(res5.parsed, baseSafeContext);
        assert.equal(v5.ok, true, `情境 ${sc.name} 走刪節號後整批應通過驗證`);
      }
      assert.ok(createdPartialIsoDir && !fs.existsSync(createdPartialIsoDir), "hook 寫入失敗時應自動清理部分建立的隔離目錄");
    }

    // (6) 刪節號：總長 <= 24、結尾是「…」、不切開 emoji (UTF-16 surrogate pair)、不出現「，…」
    {
      // 第 23 個 code unit 剛好是標點「，」
      const punctAt23 = "一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑，寅卯辰巳";
      assert.equal(punctAt23.charAt(22), "，");
      const tPunct = scheduleRunner.truncateTitleTo24(punctAt23);
      assert.ok(tPunct.length <= 24);
      assert.ok(tPunct.endsWith("…"));
      assert.ok(!tPunct.endsWith("，…"), `截斷前必須去掉結尾標點，不可出現「，…」(實際: ${tPunct})`);
      assert.equal(tPunct, "一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑…");

      // 第 22–23 index 為 emoji 🚀 (\uD83D\uDE80)，slice(0, 23) 剛好切在 high surrogate \uD83D
      const emojiSplit = "一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑🚀寅卯辰";
      assert.equal(emojiSplit.charCodeAt(22), 0xd83d);
      const tEmoji = scheduleRunner.truncateTitleTo24(emojiSplit);
      assert.ok(tEmoji.length <= 24);
      assert.ok(tEmoji.endsWith("…"));
      for (let i = 0; i < tEmoji.length; i++) {
        const code = tEmoji.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = tEmoji.charCodeAt(i + 1);
          assert.ok(next >= 0xdc00 && next <= 0xdfff, "不得留下孤立的 high surrogate");
          i++;
        } else {
          assert.ok(!(code >= 0xdc00 && code <= 0xdfff), "不得留下孤立的 low surrogate");
        }
      }
      assert.equal(tEmoji, "一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑…");
    }

    // (7) s18b：改動後標題含「據傳」→ verify 自動為 true 且整批通過；未改動、verify=false 且標題含「據傳」的第三方項目仍照舊被拒；官方項目摘要含單字「估」不會被拒
    {
      // 7a. 標題被改動過（刪股名、AI 縮短或刪節號）且新標題含「據傳」時，verify 自動設為 true 且整批通過
      const itemModifiedStrip = {
        cat: "個股",
        code: "2330",
        name: "台積電",
        title: "台積電董事會核准資本預算且據傳明年先進封裝產能將翻倍", // 26 字，刪「台積電」後 23 字含「據傳」
        summary: "董事會核准資本預算。",
        value: "",
        url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
        src: "公開資訊觀測站(上市重訊)",
        level: "官方",
        verify: false,
      };
      const itemModifiedAiShorten = {
        cat: "個股",
        code: "2330",
        name: "台積電",
        title: "董事會今日正式核准通過二○二六年度全年資本預算與先進封裝廠擴建計畫案", // 34 字無股名 -> 由 AI 縮短為含「據傳」
        summary: "董事會正式核准資本預算。",
        value: "",
        url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
        src: "公開資訊觀測站(上市重訊)",
        level: "官方",
        verify: false,
      };
      const itemModifiedTruncate = {
        cat: "個股",
        code: "2330",
        name: "台積電",
        title: "董事會核准資本預算且據傳明年先進封裝產能擴充規模將再創新高紀錄", // 31 字無股名 -> 刪節號截斷後仍含「據傳」
        summary: "董事會核准資本預算。",
        value: "",
        url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
        src: "公開資訊觀測站(上市重訊)",
        level: "官方",
        verify: false,
      };

      const norm7a = scheduleRunner.normalizeAiTitles(
        { stockItems: [itemModifiedStrip, itemModifiedAiShorten, itemModifiedTruncate] },
        baseSafeContext
      );
      assert.equal(norm7a.parsed.stockItems[0].verify, true, "刪股名後標題含『據傳』應自動將 verify 設為 true");

      const res7a = await scheduleRunner.resolveOverLengthAiTitles(norm7a, {
        getRemainingMs: () => 200000,
        tmpDir: tmpRoot,
        runAgyFn: () =>
          JSON.stringify({
            titles: [
              { i: 0, title: "核准資本預算且據傳明年擴大封裝產能" }, // 17 字，含「據傳」
              // i: 1 故意不回傳，讓它走第 3 步刪節號截斷
            ],
          }),
      });
      assert.equal(res7a.parsed.stockItems[1].verify, true, "AI 縮短後標題含『據傳』應自動將 verify 設為 true");
      assert.equal(res7a.parsed.stockItems[2].verify, true, "刪節號截斷後標題含『據傳』應自動將 verify 設為 true");
      const val7a = scheduleRunner.validateAiSummaryOutput(res7a.parsed, baseSafeContext);
      assert.equal(val7a.ok, true, "改動後標題含『據傳』自動設 verify=true 後應整批通過驗證");

      // 7b. 未改動、verify=false 且標題含「據傳」的第三方項目（<= 24 字，未進入改動流程）仍照舊被拒
      const itemUnmodifiedThirdParty = {
        cat: "個股",
        code: "6770",
        name: "力積電",
        title: "據傳短線仍受外資法人調節賣壓影響", // 16 字（未改動）
        summary: "短線受法人調節影響。",
        value: "",
        url: "https://news.cnyes.com/news/id/677001",
        src: "鉅亨網",
        level: "第三方",
        verify: false,
      };
      const norm7b = scheduleRunner.normalizeAiTitles({ stockItems: [itemUnmodifiedThirdParty] }, baseSafeContext);
      assert.equal(norm7b.parsed.stockItems[0].verify, false, "未改動的項目不得偷改 verify");
      const val7b = scheduleRunner.validateAiSummaryOutput(norm7b.parsed, baseSafeContext);
      assert.equal(val7b.ok, false, "未改動、verify=false 且含『據傳』的第三方項目必須照舊被拒");
      assert.ok(val7b.violations.some((v) => v.includes("verify_must_be_true")));

      // 7c. 官方項目摘要含單字「估」（例如「法人估明年成長」或「初估金額」）且 verify=false 時，不會被拒
      const itemOfficialSingleCharGu = {
        cat: "個股",
        code: "2330",
        name: "台積電",
        title: "董事會核准資本預算擴充先進製程產能",
        summary: "本公司公告資本預算案，初估總金額約新台幣三千億元，估有助長期營運發展。",
        value: "",
        url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
        src: "公開資訊觀測站(上市重訊)",
        level: "官方",
        verify: false,
      };
      const norm7c = scheduleRunner.normalizeAiTitles({ stockItems: [itemOfficialSingleCharGu] }, baseSafeContext);
      const val7c = scheduleRunner.validateAiSummaryOutput(norm7c.parsed, baseSafeContext);
      assert.equal(val7c.ok, true, "官方項目摘要含單字『估』且 verify=false 時不得被拒");

      // 7d. s18c #3：只把 verify === false 升級成 true；verify:"invalid" 等非布林值的超長標題（即使含推論字「據傳」）經處理後仍保持原值並被驗證拒絕
      const itemInvalidVerifyType = {
        cat: "個股",
        code: "2330",
        name: "台積電",
        title: "台積電董事會核准資本預算且據傳明年先進封裝產能將翻倍", // 26 字，刪「台積電」後 23 字含「據傳」
        summary: "董事會核准資本預算。",
        value: "",
        url: "https://mops.twse.com.tw/mops/web/t05st01?code=2330",
        src: "公開資訊觀測站(上市重訊)",
        level: "官方",
        verify: "invalid",
      };
      const norm7d = scheduleRunner.normalizeAiTitles({ stockItems: [itemInvalidVerifyType] }, baseSafeContext);
      assert.equal(norm7d.parsed.stockItems[0].verify, "invalid", "非布林 verify 值絕不可被正規化覆寫為 true");
      const val7d = scheduleRunner.validateAiSummaryOutput(norm7d.parsed, baseSafeContext);
      assert.equal(val7d.ok, false, "verify:'invalid' 的超長標題經處理後仍須整批拒絕");
      assert.ok(val7d.violations.some((v) => v.includes("verify_must_be_boolean")));
    }

    // (8) 其他違規（例如 url 不在輸入）仍整批拒絕
    {
      const norm8 = scheduleRunner.normalizeAiTitles(
        {
          stockItems: [
            {
              cat: "個股",
              code: "2330",
              name: "台積電",
              title: "台積電董事會核准資本預算擴充先進製程與封裝產能規劃", // 25 字 -> 刪股名後 22 字合規
              summary: "核准資本預算",
              value: "",
              url: "https://unknown.example.com/not-in-raw-news",
              src: "公開資訊觀測站(上市重訊)",
              level: "官方",
              verify: false,
            },
          ],
        },
        baseSafeContext
      );
      const val8 = scheduleRunner.validateAiSummaryOutput(norm8.parsed, baseSafeContext);
      assert.equal(val8.ok, false, "標題合規但 url 不在輸入時，仍須整批拒絕");
      assert.ok(val8.violations.some((v) => v.includes("url_not_in_input_raw_news")));
    }

    // (9) 台北日期：UTC 2026-12-02T23:45Z（台北 2026-12-03 07:45）→ 20261203、2026/12/03
    {
      const utcMs = Date.parse("2026-12-02T23:45:00Z");
      const parts = scheduleRunner.formatTaipeiDateParts(utcMs);
      assert.equal(parts.ymd, "20261203");
      assert.equal(parts.slash, "2026/12/03");

      // 驗證 runScheduleWithDeps 在取得 context 前失敗時，intel-*.log、debug-*.log 檔名與通知日期都用 20261203 / 2026/12/03
      const logDir9 = path.join(tmpRoot, "logs-tz");
      const statePath9 = path.join(tmpRoot, "state-tz.json");
      const postedPayloads9 = [];
      const res9 = await scheduleRunner.runScheduleWithDeps("morning", {
        logDir: logDir9,
        statePath: statePath9,
        lockDir: tmpRoot,
        nowFn: () => utcMs,
        configOpts: {
          cfgPath: path.join(tmpRoot, "no_cfg.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/test/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_123456",
          },
        },
        fetchImpl: async (_u, opts) => {
          if (opts && opts.method === "POST") {
            postedPayloads9.push(JSON.parse(opts.body));
            return { ok: true, text: async () => JSON.stringify({ ok: true }) };
          }
          return { ok: false, status: 502, text: async () => "Bad Gateway" };
        },
      });
      assert.equal(res9.ok, false);
      assert.ok(fs.existsSync(path.join(logDir9, "intel-morning-20261203.log")), "intel 日誌檔名應為台北日期 20261203");
      assert.ok(fs.existsSync(path.join(logDir9, "debug-morning-20261203.log")), "debug 日誌檔名應為台北日期 20261203");
      assert.equal(postedPayloads9.length, 1);
      assert.equal(postedPayloads9[0].date, "2026/12/03", "取得 context 前失敗的通知日期應為台北日期 2026/12/03");
    }

    // (10) 以 2026/12/03 的兩次實際輸出為形狀，做一組去識別化 fixture（第 1 次 27 則含 1 則超長、第 2 次 28 則含 6 則 25–27 字超長）
    {
      const fixtureRawNews = [];
      const fixtureHoldings = [
        { code: "2330", name: "台積電" },
        { code: "2317", name: "鴻海" },
        { code: "2454", name: "聯發科" },
        { code: "2382", name: "廣達" },
        { code: "00881", name: "國泰台灣5G+" },
        { code: "6770", name: "力積電" },
      ];
      const fixtureWatchlist = [
        { code: "3017", name: "奇鋐", theme: "AI伺服器" },
        { code: "3231", name: "緯創", theme: "AI伺服器" },
        { code: "6669", name: "緯穎", theme: "AI伺服器" },
        { code: "2308", name: "台達電", theme: "AI伺服器" },
      ];
      for (let i = 1; i <= 30; i++) {
        fixtureRawNews.push({
          date: "2026/12/03",
          code: "2330",
          title: `公開新聞原始標題 #${i}`,
          url: `https://news.cnyes.com/news/id/20261203${String(i).padStart(2, "0")}`,
          src: "鉅亨網",
          level: "第三方",
        });
      }

      const fixtureContext = {
        today: "2026/12/03",
        session: "早盤",
        mode: "morning",
        isTradingDay: true,
        ingestStatus: {
          bySession: {
            "2026/12/03_早盤": {
              completedAt: "2026-12-03T06:40:00Z",
              status: "ok",
              sources: { twseMops: "ok", tpexMops: "ok", rss: "ok" },
            },
          },
        },
        holdingsCodes: fixtureHoldings,
        watchlist: fixtureWatchlist,
        confirmedThemes: ["AI伺服器", "CoWoS"],
        rawNews: fixtureRawNews,
      };

      // 第 1 次形狀：27 則（22 則個股 + 5 則題材），其中 1 則 26 字（含股名）
      const run1StockItems = Array.from({ length: 22 }, (_, i) => ({
        cat: "個股",
        code: "2330",
        name: "台積電",
        title:
          i === 0
            ? "台積電先進封裝產能供不應求明年資本支出可望再創新高紀錄" // 26 字，刪「台積電」後 23 字
            : `先進製程與封裝產能動態摘要結論第${i + 1}則`,
        summary: `自行撰寫之早盤新聞重點摘要內容第 ${i + 1} 則。`,
        value: "",
        url: `https://news.cnyes.com/news/id/20261203${String(i + 1).padStart(2, "0")}`,
        src: "鉅亨網",
        level: "第三方",
        verify: true,
      }));
      const run1ThemeItems = Array.from({ length: 5 }, (_, i) => ({
        cat: "題材",
        theme: "AI伺服器",
        name: "AI伺服器",
        code: "",
        title: `AI伺服器供應鏈早盤動態整理第${i + 1}則`,
        summary: `自行撰寫之題材摘要第 ${i + 1} 則。`,
        value: "",
        url: `https://news.cnyes.com/news/id/20261203${String(i + 23).padStart(2, "0")}`,
        src: "鉅亨網",
        level: "第三方",
        verify: true,
      }));
      const normRun1 = scheduleRunner.normalizeAiTitles(
        { stockItems: run1StockItems, themeItems: run1ThemeItems },
        fixtureContext
      );
      assert.equal(normRun1.stats.stripped, 1);
      assert.equal(normRun1.overLength.length, 0);
      const valRun1 = scheduleRunner.validateAiSummaryOutput(normRun1.parsed, fixtureContext);
      assert.equal(valRun1.ok, true, "第 1 次 27 則（1 則超長）刪股名後應整批通過驗證");

      // 第 2 次形狀：28 則（23 則個股 + 5 則題材），其中 6 則為 25–27 字超長標題（含股名在開頭、代號在開頭、股名在中間、無股名超長、題材超長）
      const overLengthSixTitles = [
        { code: "00881", name: "國泰台灣5G+", title: "00881將於十二月中旬除息並公告每單位配息金額明細" }, // 26 字（刪代號後 21 字）
        { code: "6770", name: "力積電", title: "記憶體族群震盪惟力積電短線仍受外資法人調節賣壓影響" }, // 25 字（刪股名後 22 字）
        { code: "2454", name: "聯發科", title: "聯發科天璣旗艦晶片出貨強勁帶動第四季營收超越財測高標" }, // 26 字（刪股名後 23 字）
        { code: "2382", name: "廣達", title: "AI伺服器機櫃進入密集交貨期帶動第四季與明年首季營收創高" }, // 27 字（無股名，刪除後仍 27 字 -> 由第 2 步 AI 縮短）
        { code: "3017", name: "奇鋐", title: "水冷散熱模組良率提升且美系雲端大廠追加明年上半年訂單量" }, // 26 字（無股名，刪除後仍 26 字 -> 若 AI 仍回超過 24 字則走第 3 步刪節號）
      ];
      const run2StockItems = Array.from({ length: 23 }, (_, i) => {
        const overSpec = i < overLengthSixTitles.length ? overLengthSixTitles[i] : null;
        return {
          cat: "個股",
          code: overSpec ? overSpec.code : "2330",
          name: overSpec ? overSpec.name : "台積電",
          title: overSpec ? overSpec.title : `早盤個股重點結論摘要第${i + 1}則`,
          summary: `自行撰寫之早盤新聞重點摘要內容第 ${i + 1} 則。`,
          value: "",
          url: `https://news.cnyes.com/news/id/20261203${String(i + 1).padStart(2, "0")}`,
          src: "鉅亨網",
          level: "第三方",
          verify: true,
        };
      });
      const run2ThemeItems = Array.from({ length: 5 }, (_, i) => ({
        cat: "題材",
        theme: "AI伺服器",
        name: "AI伺服器",
        code: "",
        title:
          i === 0
            ? "北美四大雲端服務商持續上修明年AI伺服器資本支出規模與採購量" // 第 6 則超長（27 字題材標題）
            : `AI伺服器供應鏈早盤動態整理第${i + 1}則`,
        summary: `自行撰寫之題材摘要第 ${i + 1} 則。`,
        value: "",
        url: `https://news.cnyes.com/news/id/20261203${String(i + 24).padStart(2, "0")}`,
        src: "鉅亨網",
        level: "第三方",
        verify: true,
      }));

      // 透過完整 runScheduleWithDeps 端到端執行第 2 次 28 則（6 則超長），驗證日誌統計 titles: stripped=3 shortenedByAi=2 truncated=1
      const logDir10 = path.join(tmpRoot, "logs-run2");
      const statePath10 = path.join(tmpRoot, "state-run2.json");
      const utcMorningMs = Date.parse("2026-12-02T23:45:00Z");
      const postedParts10 = [];
      let agyCallCount10 = 0;

      const schedRes10 = await scheduleRunner.runScheduleWithDeps("morning", {
        logDir: logDir10,
        statePath: statePath10,
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        nowFn: () => utcMorningMs,
        configOpts: {
          cfgPath: path.join(tmpRoot, "no_cfg.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/test/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_123456",
          },
        },
        fetchImpl: async (_u, opts) => {
          if (opts && opts.method === "POST") {
            postedParts10.push(JSON.parse(opts.body));
            return { ok: true, text: async () => JSON.stringify({ ok: true }) };
          }
          return { ok: true, text: async () => JSON.stringify({ ok: true, ...fixtureContext }) };
        },
        runAgyFn: (_bin, _args, _opts, ctxArg) => {
          agyCallCount10++;
          if (ctxArg && ctxArg.mode === "shorten_titles") {
            // 針對 3 筆仍超長的項目：前 2 筆成功縮短至 <=24 字，第 3 筆故意回傳 26 字測試第 3 步刪節號兜底
            return JSON.stringify({
              titles: [
                { i: 0, title: "AI伺服器機櫃密集交貨帶動營收創高" }, // 17 字
                { i: 1, title: "水冷散熱良率提升且美系雲端大廠追加明年上半年訂單量仍超長" }, // 26 字 -> 觸發 truncated
                { i: 2, title: "四大雲端商持續上修明年AI資本支出規模" }, // 18 字
              ],
            });
          }
          return JSON.stringify({
            stockItems: run2StockItems,
            themeItems: run2ThemeItems,
            themeProposals: [],
          });
        },
      });

      assert.equal(schedRes10.ok, true, "第 2 次 28 則（6 則超長）經處理後應整批通過並成功寫入");
      assert.equal(agyCallCount10, 2, "主摘要 1 次 + 超長標題縮短 1 次 = 共 2 次 agy 呼叫");
      assert.deepEqual(schedRes10.titleStats, {
        stripped: 3,
        shortenedByAi: 2,
        truncated: 1,
      });

      const stockPost = postedParts10.find((p) => p.part === "消息摘要");
      const themePost = postedParts10.find((p) => p.part === "題材消息");
      assert.equal(stockPost.items.length, 23);
      assert.equal(themePost.items.length, 5);
      for (const it of [...stockPost.items, ...themePost.items]) {
        assert.ok(it.title.length <= 24, `所有寫入標題長度必須 <= 24 (實際: ${it.title.length} - ${it.title})`);
      }

      const logContent10 = fs.readFileSync(path.join(logDir10, "intel-morning-20261203.log"), "utf8");
      assert.ok(
        logContent10.includes("titles: stripped=3 shortenedByAi=2 truncated=1"),
        "intel-*.log 成功時應記錄 titles: stripped=N shortenedByAi=N truncated=N"
      );
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("s24 Google 新聞 RSS 放慢請求、限流等待 60 秒重試一次、時間保護與 rssStats 驗證（涵蓋 1~7 項）", () => {
  const makeXmlForLabel = (label) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>
    <item>
      <title>${label} 測試新聞標題 - 經濟日報</title>
      <link>https://news.google.com/rss/articles/ART_${encodeURIComponent(label)}</link>
      <pubDate>Thu, 03 Dec 2026 08:00:00 GMT</pubDate>
      <source>經濟日報</source>
    </item>
  </channel></rss>`;

  // 建立 12 個 RSS 任務：10 檔持股 + 2 個已確認題材
  const baseSheets = {
    持股: [
      ["表頭1"],
      ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
      ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
      ["2317", "鴻海", 200000, 1000, 200, 210, 10000, 0.05],
      ["2454", "聯發科", 1200000, 1000, 1200, 1300, 100000, 0.08],
      ["2382", "廣達", 300000, 1000, 300, 310, 10000, 0.03],
      ["3017", "奇鋐", 600000, 1000, 600, 650, 50000, 0.08],
      ["3231", "緯創", 100000, 1000, 100, 110, 10000, 0.1],
      ["2360", "致茂", 400000, 1000, 400, 420, 20000, 0.05],
      ["6669", "緯穎", 2000000, 1000, 2000, 2200, 200000, 0.1],
      ["2308", "台達電", 350000, 1000, 350, 370, 20000, 0.05],
      ["3661", "世芯", 2500000, 1000, 2500, 2700, 200000, 0.08],
    ],
    題材對照: [
      ["代號", "名稱", "市場", "官方產業別", "概念題材", "題材來源", "確認狀態", "更新日"],
      ["2330", "台積電", "上市", "半導體業", "CoWoS、AI散熱", "使用者", "已確認", "2026/12/01"],
    ],
  };

  const extractTaskKeyFromUrl = (u) => {
    const m = String(u).match(/[?&]q=([^&]+)/);
    if (!m) return u;
    const decoded = decodeURIComponent(m[1]);
    for (const code of ["2330", "2317", "2454", "2382", "3017", "3231", "2360", "6669", "2308", "3661"]) {
      if (decoded.includes(code)) return code;
    }
    if (decoded.includes("CoWoS")) return "題材:CoWoS";
    if (decoded.includes("AI散熱")) return "題材:AI散熱";
    return decoded;
  };

  // =========================================================================
  // 1 & 7. 正常情況：每批不超過 5 個請求，批次之間呼叫 sleep(2000)；全部成功 -> rss = "ok"、retryResult = "none"；無自訂 User-Agent
  // =========================================================================
  {
    const rssFetchBatches = [];
    const sleepCalls = [];
    const allReqHeaders = [];
    const { ctx } = loadBackend({
      sheets: JSON.parse(JSON.stringify(baseSheets)),
      fetch: (url, opt) => {
        allReqHeaders.push({ url, headers: (opt && opt.headers) || {} });
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        const key = extractTaskKeyFromUrl(url);
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(key) };
      },
    });
    const origFetchAll = ctx.UrlFetchApp.fetchAll;
    ctx.UrlFetchApp.fetchAll = (reqs) => {
      const arr = Array.from(reqs);
      if (arr.some((r) => String(r.url).includes("news.google.com"))) {
        rssFetchBatches.push(arr.map((r) => extractTaskKeyFromUrl(r.url)));
      }
      return origFetchAll(reqs);
    };
    ctx.Utilities.sleep = (ms) => sleepCalls.push(ms);

    const res1 = ctx.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(res1.ok, true);
    assert.deepEqual(
      rssFetchBatches.map((b) => b.length),
      [5, 5, 2],
      "12 個 RSS 任務應切成 [5, 5, 2] 三批，每批不超過 5 個"
    );
    assert.deepEqual(sleepCalls, [2000, 2000], "3 個批次之間應呼叫 2 次 sleep(2000)");
    assert.equal(res1.ingestStatus.sources.rss, "ok");
    assert.equal(res1.ingestStatus.status, "ok");
    assert.deepEqual(JSON.parse(JSON.stringify(res1.ingestStatus.rssStats)), {
      requested: 12,
      ok: 12,
      failed: 0,
      blocked: 0,
      timeBudget: 0,
      blockedAt: "",
      retried: false,
      retryResult: "none",
    });
    for (const h of allReqHeaders) {
      assert.equal(h.headers["User-Agent"], undefined, "所有請求皆不得帶自訂 User-Agent");
      if (h.url.includes("news.google.com")) {
        assert.deepEqual(Object.keys(h.headers), ["Accept"], "RSS 請求只保留既有的 Accept 標頭");
      }
    }
  }

  // =========================================================================
  // 2 & 6. 第 2 批中途 (2360) 回 429：
  //   - 停止送出後續請求，呼叫 sleep(60000)
  //   - 同一批中被擋之前 (3231) 與同批其他已成功回應被保留且不重抓
  //   - 重試的請求是「被擋那個 (2360) + 未送出的全部 (題材:CoWoS, 題材:AI散熱)」，每批 <= 3 個、間隔 3 秒
  //   - 重試全部成功 -> rss = "ok"、整體狀態為 "ok" (不是 partial)、blockedOrFailed 無第一次被擋那筆、retried = true
  // =========================================================================
  {
    const rssFetchBatches = [];
    const sleepCalls = [];
    let blocked2360Once = false;
    const { ctx, sheetMap } = loadBackend({
      sheets: JSON.parse(JSON.stringify(baseSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        const key = extractTaskKeyFromUrl(url);
        if (key === "2360" && !blocked2360Once) {
          blocked2360Once = true;
          return { getResponseCode: () => 429, getContentText: () => "Too Many Requests" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(key) };
      },
    });
    const origFetchAll = ctx.UrlFetchApp.fetchAll;
    ctx.UrlFetchApp.fetchAll = (reqs) => {
      const arr = Array.from(reqs);
      if (arr.some((r) => String(r.url).includes("news.google.com"))) {
        rssFetchBatches.push(arr.map((r) => extractTaskKeyFromUrl(r.url)));
      }
      return origFetchAll(reqs);
    };
    ctx.Utilities.sleep = (ms) => sleepCalls.push(ms);

    // 額外再加 2 個已確認題材讓未送出數量達到 4 個，以驗證重試時每批 <= 3 個、間隔 3000ms
    sheetMap["題材對照"]._data.push(
      ["2382", "廣達", "上市", "電腦及週邊設備業", "GB200、水冷", "使用者", "已確認", "2026/12/01"]
    );

    const res2 = ctx.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(res2.ok, true);
    // 總共 10 檔個股 + 4 個題材 = 14 個任務：
    // 第 1 批 (5 個): 2330, 2317, 2454, 2382, 3017
    // 第 2 批 (5 個): 3231, 2360(429!), 6669, 2308, 3661 -> 停止送第 3 批 (4 個題材未送出)
    // 重試佇列 = 被擋的 [2360] + 未送出的 4 個題材 = 共 5 個 -> 切成 [3, 2] 兩批！
    assert.equal(rssFetchBatches.length, 4, "初輪送 2 批即停止 + 重試 2 批 (3+2) = 共 4 批");
    assert.equal(rssFetchBatches[0].length, 5);
    assert.equal(rssFetchBatches[1].length, 5);
    assert.equal(rssFetchBatches[2].length, 3, "重試第 1 批為 3 個（不超過 3 個）");
    assert.equal(rssFetchBatches[3].length, 2, "重試第 2 批為剩下的 2 個");
    assert.equal(rssFetchBatches[2][0], "2360", "重試佇列第 1 個必須是被擋的 2360");
    const retriedKeys = rssFetchBatches[2].concat(rssFetchBatches[3]);
    assert.ok(!retriedKeys.includes("3231"), "同一批中被擋之前已成功的 3231 不得重抓");
    assert.ok(!retriedKeys.includes("6669"), "同一批中已成功的其他項目不得重抓");
    assert.deepEqual(
      sleepCalls,
      [2000, 60000, 3000],
      "sleep 順序應為：初輪第 1->2 批 2000ms -> 被擋等待 60000ms -> 重試第 1->2 批 3000ms"
    );
    assert.equal(res2.ingestStatus.sources.rss, "ok", "重試全部成功後 rss 應為 ok");
    assert.equal(res2.ingestStatus.status, "ok", "重試全部成功後整體狀態應為 ok（不是 partial）");
    assert.deepEqual(Array.from(res2.blockedOrFailed), [], "blockedOrFailed 不得列出第一次被擋的那筆");
    assert.deepEqual(JSON.parse(JSON.stringify(res2.ingestStatus.rssStats)), {
      requested: 14,
      ok: 14,
      failed: 0,
      blocked: 0,
      timeBudget: 0,
      blockedAt: "2360:HTTP_429",
      retried: true,
      retryResult: "ok",
    });
    const savedRows2 = ctx.readRawNews_(null, 30);
    assert.equal(savedRows2.length, 14, "同一批已成功與重試成功的全部 14 筆皆須保留於消息原始");
    assert.ok(savedRows2.some((r) => r.code === "3231"), "同一批中被擋之前已成功的 3231 有被保留");
    assert.ok(savedRows2.some((r) => r.code === "2360"), "重試成功的 2360 有被保留");
  }

  // =========================================================================
  // 3. 重試又遇到 429 -> 立即停止、rss = "blocked"、retryResult = "blocked"、【通知】文字含「重試 1 次」
  // =========================================================================
  {
    const rssFetchBatches = [];
    const sleepCalls = [];
    const { ctx, sheetMap } = loadBackend({
      sheets: JSON.parse(JSON.stringify(baseSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        const key = extractTaskKeyFromUrl(url);
        if (key === "2360") {
          return { getResponseCode: () => 429, getContentText: () => "Too Many Requests" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(key) };
      },
    });
    const origFetchAll = ctx.UrlFetchApp.fetchAll;
    ctx.UrlFetchApp.fetchAll = (reqs) => {
      const arr = Array.from(reqs);
      if (arr.some((r) => String(r.url).includes("news.google.com"))) {
        rssFetchBatches.push(arr.map((r) => extractTaskKeyFromUrl(r.url)));
      }
      return origFetchAll(reqs);
    };
    ctx.Utilities.sleep = (ms) => sleepCalls.push(ms);

    const res3 = ctx.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(res3.ingestStatus.sources.rss, "blocked");
    assert.equal(res3.ingestStatus.status, "partial");
    assert.equal(res3.ingestStatus.rssStats.retried, true);
    assert.equal(res3.ingestStatus.rssStats.retryResult, "blocked");
    assert.equal(res3.ingestStatus.rssStats.blockedAt, "2360:HTTP_429");
    assert.deepEqual(sleepCalls, [2000, 60000], "重試第 1 批即再遇 429 應立即停止，不再送重試第 2 批");
    assert.ok(res3.noticeText.includes("已等待 60 秒重試 1 次仍被限流"), "noticeText 應含『已等待 60 秒重試 1 次仍被限流』");
    assert.ok(res3.noticeText.includes("重試 1 次"), "【通知】文字應含『重試 1 次』");
    const intelRows = sheetMap["每日情報"]._data;
    assert.ok(
      intelRows.some((r) => String(r[5]).startsWith("【通知】") && String(r[6]).includes("已等待 60 秒重試 1 次仍被限流")),
      "每日情報工作表應寫入含『已等待 60 秒重試 1 次仍被限流』之【通知】列"
    );
  }

  // =========================================================================
  // 4. 302、403、HTML 擋頁也走同一條重試路徑
  // =========================================================================
  for (const blockScenario of [
    { name: "302", code: 302, body: "", expectedReason: "2360:HTTP_302" },
    { name: "403", code: 403, body: "Forbidden", expectedReason: "2360:HTTP_403" },
    {
      name: "HTML擋頁",
      code: 200,
      body: "<!DOCTYPE html><html><body>unusual traffic from your computer network g-recaptcha</body></html>",
      expectedReason: "2360:html_block_page",
    },
  ]) {
    let blockedOnce = false;
    const sleepCalls = [];
    const { ctx } = loadBackend({
      sheets: JSON.parse(JSON.stringify(baseSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        const key = extractTaskKeyFromUrl(url);
        if (key === "2360" && !blockedOnce) {
          blockedOnce = true;
          return { getResponseCode: () => blockScenario.code, getContentText: () => blockScenario.body };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(key) };
      },
    });
    ctx.Utilities.sleep = (ms) => sleepCalls.push(ms);
    const resBlock = ctx.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.ok(sleepCalls.includes(60000), `${blockScenario.name} 應走同一條等待 60 秒重試路徑`);
    assert.equal(resBlock.ingestStatus.sources.rss, "ok", `${blockScenario.name} 重試成功後 rss 應為 ok`);
    assert.equal(resBlock.ingestStatus.rssStats.retried, true);
    assert.equal(resBlock.ingestStatus.rssStats.retryResult, "ok");
    assert.equal(resBlock.ingestStatus.rssStats.blockedAt, blockScenario.expectedReason);
  }

  // =========================================================================
  // 5a. 執行已超過 120 秒才被擋 -> 不重試、retryResult = "skipped_time"
  // =========================================================================
  {
    let fakeNowMs = 1700000000000;
    const sleepCalls = [];
    const { ctx } = loadBackend({
      sheets: JSON.parse(JSON.stringify(baseSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        const key = extractTaskKeyFromUrl(url);
        if (key === "2360") {
          // 模擬遇到 2360 時已經執行超過 120 秒 (125 秒)
          fakeNowMs += 125 * 1000;
          return { getResponseCode: () => 429, getContentText: () => "Too Many Requests" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(key) };
      },
    });
    ctx.Date.now = () => fakeNowMs;
    ctx.Utilities.sleep = (ms) => sleepCalls.push(ms);

    const res5a = ctx.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.ok(!sleepCalls.includes(60000), "已執行超過 120 秒時不得呼叫 sleep(60000) 重試");
    assert.equal(res5a.ingestStatus.sources.rss, "blocked");
    assert.equal(res5a.ingestStatus.rssStats.retried, false);
    assert.equal(res5a.ingestStatus.rssStats.retryResult, "skipped_time");
    assert.equal(res5a.ingestStatus.rssStats.blockedAt, "2360:HTTP_429");
    assert.equal(res5a.ingestStatus.rssStats.ok, 9);
    assert.equal(res5a.ingestStatus.rssStats.blocked, 3, "被擋的 2360 與未送出的 2 個題材最終狀態為 blocked");
  }

  // =========================================================================
  // 5b. 重試過程中超過 240 秒 -> 停止送出剩下的請求，剩下的記為 time_budget
  // =========================================================================
  {
    let fakeNowMs = 1700000000000;
    let blockedOnce = false;
    const { ctx, sheetMap } = loadBackend({
      sheets: JSON.parse(JSON.stringify(baseSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        const key = extractTaskKeyFromUrl(url);
        if (key === "2360" && !blockedOnce) {
          blockedOnce = true;
          return { getResponseCode: () => 429, getContentText: () => "Too Many Requests" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(key) };
      },
    });
    sheetMap["題材對照"]._data.push(
      ["2382", "廣達", "上市", "電腦及週邊設備業", "GB200、水冷", "使用者", "已確認", "2026/12/01"]
    );
    ctx.Date.now = () => fakeNowMs;
    ctx.Utilities.sleep = (ms) => {
      if (ms === 60000) fakeNowMs += 60000;
      if (ms === 3000) {
        // 重試第 1 批完成後，進入第 2 批前模擬時間超過 240 秒 (245 秒)
        fakeNowMs += 185 * 1000;
      }
    };

    const res5b = ctx.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(res5b.ingestStatus.rssStats.retried, true);
    assert.equal(res5b.ingestStatus.rssStats.retryResult, "time_budget");
    assert.equal(res5b.ingestStatus.rssStats.ok, 12, "初輪 9 筆 + 重試第 1 批 3 筆 = 12 筆成功");
    assert.equal(res5b.ingestStatus.rssStats.timeBudget, 2, "重試第 2 批剩下的 2 筆應記為 timeBudget");
    assert.equal(res5b.ingestStatus.rssStats.failed, 0);
    assert.ok(
      Array.from(res5b.blockedOrFailed).some((msg) => String(msg).includes(":time_budget)")),
      "剩下的請求失敗原因必須寫 time_budget"
    );
  }
});

test("s24b 修正驗證：三階段短鎖與擷取租約、冷卻期間鎖競爭、重試混合回應、240s/120s 時間守門、先覆寫再清尾與 retryResult 推導（涵蓋 1~7 項）", () => {
  const makeXmlForLabel = (label) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>
    <item>
      <title>${label} 快訊標題 - 工商時報</title>
      <link>https://news.google.com/rss/articles/S24B_${encodeURIComponent(label)}</link>
      <pubDate>Thu, 03 Dec 2026 09:00:00 GMT</pubDate>
      <source>工商時報</source>
    </item>
  </channel></rss>`;

  const sevenTaskSheets = {
    持股: [
      ["表頭1"],
      ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
      ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
      ["2317", "鴻海", 200000, 1000, 200, 210, 10000, 0.05],
      ["2454", "聯發科", 1200000, 1000, 1200, 1300, 100000, 0.08],
      ["2382", "廣達", 300000, 1000, 300, 310, 10000, 0.03],
      ["3017", "奇鋐", 600000, 1000, 600, 650, 50000, 0.08],
    ],
    題材對照: [
      ["代號", "名稱", "市場", "官方產業別", "概念題材", "題材來源", "確認狀態", "更新日"],
      ["2330", "台積電", "上市", "半導體業", "CoWoS、AI散熱", "使用者", "已確認", "2026/12/01"],
    ],
  };

  const extractKey = (u) => {
    const m = String(u).match(/[?&]q=([^&]+)/);
    if (!m) return u;
    const dec = decodeURIComponent(m[1]);
    for (const c of ["2330", "2317", "2454", "2382", "3017"]) {
      if (dec.includes(c)) return c;
    }
    if (dec.includes("CoWoS")) return "題材:CoWoS";
    if (dec.includes("AI散熱")) return "題材:AI散熱";
    return dec;
  };

  // =========================================================================
  // 1 & 3. 鎖的範圍與競爭情境：
  //   - sleep(60000) 與所有 fetchAll 呼叫時，鎖都必須是「未持有」
  //   - 提交時（寫入消息原始與 RAW_NEWS_INGEST_STATUS）有持有鎖
  //   - 在 60 秒冷卻期間呼叫 collectAttentionDisposition 與 enqueueTelegramEvent_，兩者都能在 1 秒內取得鎖並完成
  // =========================================================================
  {
    let isLockHeld = false;
    let lockAcquireCount = 0;
    let lockReleaseCount = 0;
    const lockStateOnFetchAll = [];
    const lockStateOnSleep = [];
    let lockHeldDuringSheetWrite = false;
    let lockHeldDuringStatusWrite = false;
    let attentionResDuringCooldown = null;
    let tgEnqueueResDuringCooldown = null;

    let first2330Block = true;
    const { ctx, sheetMap } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: "123456:ABCDEF_valid_mock_token_1234567890",
        TELEGRAM_CHAT_ID: "-1009876543210",
      },
      sheets: Object.assign(JSON.parse(JSON.stringify(sevenTaskSheets)), {
        TG佇列: [
          ["佇列ID", "日期", "事件鍵", "序號", "HTML內容", "雜湊", "狀態", "送出時間", "重試次數", "最後錯誤", "建立時間", "已通知"],
        ],
      }),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        // 注意處置 API 端點回應
        if (url.includes("announcement/notice") || url.includes("announcement/punish") || url.includes("trading_attention") || url.includes("disposal_information")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        const k = extractKey(url);
        if (k === "2330" && first2330Block) {
          first2330Block = false;
          return { getResponseCode: () => 429, getContentText: () => "Rate limited" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(k) };
      },
    });

    // 非重入 mock 鎖：若鎖已被持有，tryLock 直接回傳 false！
    ctx.LockService.getScriptLock = () => ({
      tryLock: (_timeoutMs) => {
        if (isLockHeld) return false;
        isLockHeld = true;
        lockAcquireCount++;
        return true;
      },
      releaseLock: () => {
        isLockHeld = false;
        lockReleaseCount++;
      },
    });

    const origFetchAll = ctx.UrlFetchApp.fetchAll;
    ctx.UrlFetchApp.fetchAll = (reqs) => {
      lockStateOnFetchAll.push(isLockHeld);
      return origFetchAll(reqs);
    };

    const origProps = ctx.PropertiesService.getScriptProperties();
    ctx.PropertiesService.getScriptProperties = () => ({
      getProperty: (k) => origProps.getProperty(k),
      getProperties: () => origProps.getProperties(),
      setProperty: (k, v) => {
        if (k === "RAW_NEWS_INGEST_STATUS") {
          lockHeldDuringStatusWrite = isLockHeld;
        }
        return origProps.setProperty(k, v);
      },
      deleteProperty: (k) => origProps.deleteProperty(k),
    });

    let inCompetitor = false;
    ctx.Utilities.sleep = (ms) => {
      if (!inCompetitor) {
        lockStateOnSleep.push({ ms, isLockHeld });
      }
      if (ms === 60000 && !inCompetitor) {
        inCompetitor = true;
        try {
          // 在 60 秒冷卻期間，同步執行 collectAttentionDisposition 與 enqueueTelegramEvent_（必須能取得鎖並完成）
          attentionResDuringCooldown = ctx.collectAttentionDisposition(true);
          tgEnqueueResDuringCooldown = ctx.enqueueTelegramEvent_(
            "cooldown_test_ev",
            "🔔 冷卻期間並行入列測試",
            ["測試內容"],
            "2026/12/03"
          );
        } finally {
          inCompetitor = false;
        }
      }
    };

    // 預先建立「消息原始」工作表以攔截 setValues 時的鎖持有狀態
    ctx.setupRawNewsSheet();
    const rawSheet = sheetMap["消息原始"];
    const origGetRange = rawSheet.getRange.bind(rawSheet);
    rawSheet.getRange = (row, col, numRows, numCols) => {
      const rng = origGetRange(row, col, numRows, numCols);
      return Object.assign({}, rng, {
        setValues: (vals) => {
          if (row >= 2) lockHeldDuringSheetWrite = isLockHeld;
          return rng.setValues(vals);
        },
      });
    };

    const resLock = ctx.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(resLock.ok, true);
    assert.ok(lockStateOnFetchAll.length >= 3, "應有多次 fetchAll 呼叫");
    assert.ok(lockStateOnFetchAll.every((held) => held === false), "所有 fetchAll 呼叫時鎖都必須是未持有 (false)");
    assert.ok(lockStateOnSleep.some((s) => s.ms === 60000), "應呼叫 sleep(60000)");
    assert.ok(lockStateOnSleep.every((s) => s.isLockHeld === false), "sleep(60000) 及所有批次間隔 sleep 時鎖都必須是未持有 (false)");
    assert.equal(lockHeldDuringSheetWrite, true, "提交寫入消息原始時必須持有鎖");
    assert.equal(lockHeldDuringStatusWrite, true, "提交寫入 RAW_NEWS_INGEST_STATUS 時必須持有鎖");
    assert.equal(isLockHeld, false, "執行結束後鎖必須已釋放");
    assert.equal(origProps.getProperty("RAW_NEWS_INGEST_LEASE_2026_12_03_盤後"), null, "正常完成後該時段租約必須已被刪除");

    // 驗證冷卻期間競爭者皆成功取得鎖並完成
    assert.ok(attentionResDuringCooldown && attentionResDuringCooldown.error !== "busy", "冷卻期間 collectAttentionDisposition 不得因鎖忙失敗");
    assert.ok(tgEnqueueResDuringCooldown && tgEnqueueResDuringCooldown.ok === true, "冷卻期間 enqueueTelegramEvent_ 必須成功入列");
    assert.equal(sheetMap["TG佇列"].getLastRow(), 2, "TG佇列應成功寫入 1 筆事件");
  }

  // =========================================================================
  // 2. 租約 (RAW_NEWS_INGEST_LEASE_<sessionKey>) 5 種情境驗證：
  //   (2a) 同時段已有未過期租約 -> 第二次執行不抓取
  //   (2b) 租約過期 -> 可以接手
  //   (2c) 提交時 runId 不符 -> 放棄寫入
  //   (2d) 例外後租約被清除
  //   (2e) 不同時段（早盤與盤後）互不阻擋
  // =========================================================================
  {
    let fakeNowMs = Date.parse("2026-12-03T19:05:00+08:00");
    let fetchCount = 0;
    const { ctx, sheetMap } = loadBackend({
      sheets: JSON.parse(JSON.stringify(sevenTaskSheets)),
      fetch: (url) => {
        fetchCount++;
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(extractKey(url)) };
      },
    });
    ctx.Date.now = () => fakeNowMs;
    const props = ctx.PropertiesService.getScriptProperties();
    const eveningPropKey = "RAW_NEWS_INGEST_LEASE_2026_12_03_盤後";

    // (2a) 同時段已有未過期租約 -> 不抓取，且不刪除原租約
    const activeLease = {
      runId: "other_runner_uuid",
      sessionKey: "2026/12/03_盤後",
      startedAt: fakeNowMs - 30000,
      expiresAt: fakeNowMs + 390000,
    };
    props.setProperty(eveningPropKey, JSON.stringify(activeLease));
    fetchCount = 0;
    const res2a = ctx.collectRawNews(true, new Date(fakeNowMs), "盤後");
    assert.equal(res2a.ok, false);
    assert.equal(res2a.skipped, true);
    assert.equal(res2a.error, "lease_active");
    assert.equal(fetchCount, 0, "同時段已有未過期租約時不得發送任何請求");
    assert.equal(JSON.parse(props.getProperty(eveningPropKey)).runId, "other_runner_uuid", "不得刪除別人的有效租約");

    // (2e) 不同時段（盤後租約未過期，執行早盤）互不阻擋，且盤後租約不會被早盤覆寫或刪除！
    const res2e = ctx.collectRawNews(true, new Date(fakeNowMs), "早盤");
    assert.equal(res2e.ok, true, "不同時段互不阻擋，應正常抓取完成");
    assert.ok(fetchCount > 0);
    assert.equal(props.getProperty("RAW_NEWS_INGEST_LEASE_2026_12_03_早盤"), null, "早盤完成後只刪除早盤租約");
    assert.equal(JSON.parse(props.getProperty(eveningPropKey)).runId, "other_runner_uuid", "早盤執行不得覆寫或刪除盤後租約");

    // (2b) 租約過期 -> 可以接手
    props.setProperty(
      eveningPropKey,
      JSON.stringify({
        runId: "expired_runner_uuid",
        sessionKey: "2026/12/03_盤後",
        startedAt: fakeNowMs - 500000,
        expiresAt: fakeNowMs - 1000,
      })
    );
    fetchCount = 0;
    const res2b = ctx.collectRawNews(true, new Date(fakeNowMs), "盤後");
    assert.equal(res2b.ok, true, "租約已過期時應可接手並完成");
    assert.ok(fetchCount > 0);
    assert.equal(props.getProperty(eveningPropKey), null);

    // (2c) 提交時 runId 不符 -> 放棄寫入（且不刪掉新持有者的租約）
    const rowsBeforeMismatch = sheetMap["消息原始"].getLastRow();
    const origFetchAll = ctx.UrlFetchApp.fetchAll;
    let tamperLeaseOnNextFetch = true;
    ctx.UrlFetchApp.fetchAll = (reqs) => {
      const r = origFetchAll(reqs);
      if (tamperLeaseOnNextFetch) {
        tamperLeaseOnNextFetch = false;
        props.setProperty(
          eveningPropKey,
          JSON.stringify({
            runId: "hijacked_by_newer_run",
            sessionKey: "2026/12/03_盤後",
            startedAt: fakeNowMs,
            expiresAt: fakeNowMs + 420000,
          })
        );
      }
      return r;
    };
    const res2c = ctx.collectRawNews(true, new Date(fakeNowMs), "盤後");
    assert.equal(res2c.ok, false);
    assert.equal(res2c.error, "lease_mismatch", "提交時 runId 不符必須放棄提交");
    assert.equal(sheetMap["消息原始"].getLastRow(), rowsBeforeMismatch, "放棄提交時不得寫入消息原始");
    assert.equal(
      JSON.parse(props.getProperty(eveningPropKey)).runId,
      "hijacked_by_newer_run",
      "runId 不符時不得刪掉新持有者的租約"
    );
    props.deleteProperty(eveningPropKey);
    ctx.UrlFetchApp.fetchAll = origFetchAll;

    // (2d) Stage B 發生未預期例外時，finally 必須短暫取鎖清除自己的租約
    const origCollectTargets = ctx.collectStage2TargetCodes_;
    ctx.collectStage2TargetCodes_ = () => {
      throw new Error("Simulated unexpected Stage B crash");
    };
    assert.throws(() => ctx.collectRawNews(true, new Date(fakeNowMs), "盤後"), /Simulated unexpected Stage B crash/);
    assert.equal(props.getProperty(eveningPropKey), null, "例外發生後 finally 必須清除自己的租約");
    ctx.collectStage2TargetCodes_ = origCollectTargets;
  }

  // =========================================================================
  // 4. 重試批次混合回應：
  //   (4a) 7 個任務，初輪第 1 項 429、其餘 4 項成功；重試回 429、200、200 -> ok = 6、blocked = 1
  //   (4b) 同批多個被擋項、被擋項前後都有成功的情況
  // =========================================================================
  {
    // (4a) 7 個任務：初輪第 1 批 [2330(429), 2317(200), 2454(200), 2382(200), 3017(200)]，未送出 [題材:CoWoS, 題材:AI散熱]
    //      重試第 1 批 [2330(429), 題材:CoWoS(200), 題材:AI散熱(200)] -> ok = 6, blocked = 1
    const { ctx: ctx4a } = loadBackend({
      sheets: JSON.parse(JSON.stringify(sevenTaskSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        const k = extractKey(url);
        if (k === "2330") {
          return { getResponseCode: () => 429, getContentText: () => "Rate limited" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(k) };
      },
    });
    const res4a = ctx4a.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.deepEqual(JSON.parse(JSON.stringify(res4a.ingestStatus.rssStats)), {
      requested: 7,
      ok: 6,
      failed: 0,
      blocked: 1,
      timeBudget: 0,
      blockedAt: "2330:HTTP_429",
      retried: true,
      retryResult: "blocked",
    });
    const saved4a = ctx4a.readRawNews_(null, 30);
    assert.equal(saved4a.length, 6, "重試批次中 429 後面的 2 個 200 回應也必須被保留，共 6 筆成功");
    assert.ok(saved4a.some((r) => r.theme === "CoWoS"), "重試同批 429 後面的 CoWoS 200 回應必須保留");
    assert.ok(saved4a.some((r) => r.theme === "AI散熱"), "重試同批 429 後面的 AI散熱 200 回應必須保留");

    // (4b) 同批多個被擋項、被擋項前後都有成功：
    //      初輪第 1 批 [2330(200), 2317(429), 2454(200), 2382(403), 3017(200)] -> 2317 與 2382 被擋，前後 3 項成功
    //      重試佇列為 [2317, 2382, 題材:CoWoS, 題材:AI散熱] 共 4 項：
    //      重試第 1 批 [2317(200), 2382(429), 題材:CoWoS(200)] -> 2317 與 CoWoS 成功，2382 被擋，未送出的第 2 批 [題材:AI散熱] 標為 blocked
    //      最終：ok = 5 (2330, 2454, 3017, 2317, CoWoS)，blocked = 2 (2382, AI散熱)
    let call2317 = 0;
    const { ctx: ctx4b } = loadBackend({
      sheets: JSON.parse(JSON.stringify(sevenTaskSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        const k = extractKey(url);
        if (k === "2317") {
          call2317++;
          if (call2317 === 1) return { getResponseCode: () => 429, getContentText: () => "429" };
          return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(k) };
        }
        if (k === "2382") {
          return { getResponseCode: () => 403, getContentText: () => "403" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(k) };
      },
    });
    const res4b = ctx4b.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.deepEqual(JSON.parse(JSON.stringify(res4b.ingestStatus.rssStats)), {
      requested: 7,
      ok: 5,
      failed: 0,
      blocked: 2,
      timeBudget: 0,
      blockedAt: "2317:HTTP_429",
      retried: true,
      retryResult: "blocked",
    });
    const saved4b = ctx4b.readRawNews_(null, 30);
    assert.equal(saved4b.length, 5);
    assert.ok(saved4b.some((r) => r.code === "2317"), "重試第 1 批擋頁前的 2317(200) 應保留");
    assert.ok(saved4b.some((r) => r.theme === "CoWoS"), "重試第 1 批擋頁後的 CoWoS(200) 應保留");
  }

  // =========================================================================
  // 5. 時間守門（初輪慢回應跨過 240 秒 -> 後續不送，剩下的標成 time_budget）
  // =========================================================================
  {
    let fakeNowMs = 1700000000000;
    const rssBatches = [];
    const { ctx: ctxSlowInit } = loadBackend({
      sheets: JSON.parse(JSON.stringify(sevenTaskSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(extractKey(url)) };
      },
    });
    ctxSlowInit.Date.now = () => fakeNowMs;
    const origFetchAll = ctxSlowInit.UrlFetchApp.fetchAll;
    ctxSlowInit.UrlFetchApp.fetchAll = (reqs) => {
      const arr = Array.from(reqs);
      if (arr.some((r) => String(r.url).includes("news.google.com"))) {
        rssBatches.push(arr.length);
        // 模擬初輪第 1 批耗時 241 秒，跨過 240 秒門檻
        fakeNowMs += 241 * 1000;
      }
      return origFetchAll(reqs);
    };
    const resSlow = ctxSlowInit.collectRawNews(true, new Date(fakeNowMs), "盤後");
    assert.deepEqual(rssBatches, [5], "初輪第 1 批跨過 240 秒後，第 2 批不得送出");
    assert.equal(resSlow.ingestStatus.rssStats.ok, 5);
    assert.equal(resSlow.ingestStatus.rssStats.timeBudget, 2, "未送出的 2 個任務最終狀態必須為 time_budget");
    assert.equal(resSlow.ingestStatus.sources.rss, "failed");
    assert.equal(resSlow.ingestStatus.status, "partial");
  }

  // =========================================================================
  // 6. 寫表（先覆寫、再清尾）：
  //   (6a) 覆寫失敗時舊資料仍在（不先 clearContent）
  //   (6b) 新資料較短時尾端被清除
  //   (6c) 清尾失敗時記錄日誌，讀取時以新內容為準
  // =========================================================================
  {
    const { ctx: ctxSheet, sheetMap: smSheet, logs: sheetLogs } = loadBackend({
      sheets: {
        持股: [
          ["表頭1"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
        ],
        消息原始: [
          ["日期", "代號", "題材", "標題", "連結", "來源名稱", "來源等級", "擷取時間"],
          ["2026/09/01", "'2330", "", "過期舊聞1", "https://news.google.com/rss/articles/EXP_1", "經濟日報", "第三方", "2026/09/01 07:00:00"],
          ["2026/09/02", "'2330", "", "過期舊聞2", "https://news.google.com/rss/articles/EXP_2", "經濟日報", "第三方", "2026/09/02 07:00:00"],
          ["2026/12/02", "'2330", "", "昨日有效新聞", "https://news.google.com/rss/articles/VALID_OLD", "經濟日報", "第三方", "2026/12/02 07:00:00"],
        ],
      },
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel("2330") };
      },
    });

    const rawSh = smSheet["消息原始"];
    const origGetRange = rawSh.getRange.bind(rawSh);
    const ops = [];
    let failSetValues = true;
    let failTailClear = false;
    rawSh.getRange = (row, col, numRows, numCols) => {
      const rng = origGetRange(row, col, numRows, numCols);
      return Object.assign({}, rng, {
        setValues: (vals) => {
          ops.push(`setValues:${row}:${numRows}`);
          if (failSetValues && row >= 2) throw new Error("Simulated setValues error");
          return rng.setValues(vals);
        },
        clearContent: () => {
          ops.push(`clearContent:${row}:${numRows}`);
          if (failTailClear) throw new Error("Simulated tail clearContent error");
          return rng.clearContent();
        },
      });
    };

    // (6a) 覆寫失敗時：未呼叫 clearContent，舊資料 3 列仍在
    const resWriteFail = ctxSheet.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(resWriteFail.ok, false);
    assert.equal(resWriteFail.error, "sheet_write_failed");
    assert.deepEqual(ops, ["setValues:2:2"], "不得先呼叫 clearContent");
    assert.equal(rawSh._data[1][3], "過期舊聞1", "覆寫失敗時舊資料必須完好保留");
    assert.equal(rawSh._data[3][3], "昨日有效新聞");

    // (6b) 新資料較短時（舊表 3 列資料，過濾掉 2 列過期後 + 新增 1 列 = 共 2 列）：先 setValues:2:2，再 clearContent:4:1 清尾
    failSetValues = false;
    ops.length = 0;
    const resShrinkOk = ctxSheet.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(resShrinkOk.ok, true);
    assert.deepEqual(ops, ["setValues:2:2", "clearContent:4:1"], "必須先覆寫第 2..3 列，再清除第 4 列尾端");
    assert.equal(rawSh._data[3][4], "", "第 4 列尾端已被清除");

    // (6c) 清尾失敗時：記錄日誌，且 readRawNews_ 讀取時去重以先出現的新內容為準
    rawSh._data[3] = ["2026/12/02", "'2330", "", "尾端殘留重複URL舊標題", "https://news.google.com/rss/articles/VALID_OLD", "舊來源", "第三方", "2026/12/01 07:00:00"];
    failTailClear = true;
    ops.length = 0;
    const resTailFail = ctxSheet.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(resTailFail.ok, true, "清尾失敗時主寫入已完成，仍為成功");
    assert.ok(sheetLogs.some((l) => l.includes("tail_clear_error")), "清尾失敗時必須記錄日誌");
    const readAfterTailFail = ctxSheet.readRawNews_(null, 30);
    assert.equal(readAfterTailFail.length, 2, "readRawNews_ 應忽略尾端未清掉的重複列");
    assert.equal(
      readAfterTailFail.find((r) => r.url.includes("VALID_OLD")).title,
      "昨日有效新聞",
      "資料應以前面先出現的新內容為準"
    );
  }

  // =========================================================================
  // 7. retryResult 各值與缺項 / 批次例外：
  //   (7a) 重試回 500 -> retryResult = "failed"
  //   (7b) 重試混合成功與失敗 (200, 500, 200) -> retryResult = "failed"
  //   (7c) 初輪已有普通失敗、重試全部成功 -> retryResult = "ok"，但 sources.rss = "failed"
  //   (7d) 回應陣列缺項 (no_response) 與批次中途例外不重複計算已成功項
  // =========================================================================
  {
    // (7a & 7b) 初輪 2330 回 429，重試時 2330 回 500、其餘 2 個重試項回 200 -> retryResult = "failed"
    let call2330 = 0;
    const { ctx: ctx7ab } = loadBackend({
      sheets: JSON.parse(JSON.stringify(sevenTaskSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        const k = extractKey(url);
        if (k === "2330") {
          call2330++;
          if (call2330 === 1) return { getResponseCode: () => 429, getContentText: () => "429" };
          return { getResponseCode: () => 500, getContentText: () => "Internal Server Error" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(k) };
      },
    });
    const res7ab = ctx7ab.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(res7ab.ingestStatus.rssStats.retryResult, "failed", "重試含 HTTP 500 時 retryResult 必須為 failed");
    assert.equal(res7ab.ingestStatus.sources.rss, "failed");
    assert.equal(res7ab.ingestStatus.rssStats.ok, 6);
    assert.equal(res7ab.ingestStatus.rssStats.failed, 1);

    // (7c) 初輪已有普通失敗 (2330 回 500)，同批 2317 回 429 觸發重試，重試全部成功 -> retryResult = "ok"，但 sources.rss = "failed"
    let call2317 = 0;
    const { ctx: ctx7c } = loadBackend({
      sheets: JSON.parse(JSON.stringify(sevenTaskSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        const k = extractKey(url);
        if (k === "2330") {
          return { getResponseCode: () => 500, getContentText: () => "500" };
        }
        if (k === "2317") {
          call2317++;
          if (call2317 === 1) return { getResponseCode: () => 429, getContentText: () => "429" };
          return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(k) };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(k) };
      },
    });
    const res7c = ctx7c.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(res7c.ingestStatus.rssStats.retryResult, "ok", "重試任務全部成功時 retryResult 應為 ok");
    assert.equal(res7c.ingestStatus.sources.rss, "failed", "初輪有普通失敗時 sources.rss 仍應為 failed");
    assert.equal(res7c.ingestStatus.rssStats.ok, 6);
    assert.equal(res7c.ingestStatus.rssStats.failed, 1);
    assert.ok(Array.from(res7c.blockedOrFailed).some((m) => String(m).includes("2330:HTTP_500")));

    // (7d) 回應陣列缺項 -> 標為 failed 且原因為 no_response
    const { ctx: ctx7d } = loadBackend({
      sheets: JSON.parse(JSON.stringify(sevenTaskSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(extractKey(url)) };
      },
    });
    const origFetchAll7d = ctx7d.UrlFetchApp.fetchAll;
    let dropLastOnFirstRssBatch = true;
    ctx7d.UrlFetchApp.fetchAll = (reqs) => {
      const resps = origFetchAll7d(reqs);
      const arr = Array.from(reqs);
      if (dropLastOnFirstRssBatch && arr.some((r) => String(r.url).includes("news.google.com"))) {
        dropLastOnFirstRssBatch = false;
        return resps.slice(0, resps.length - 1); // 少回傳最後 1 項 (3017)
      }
      return resps;
    };
    const res7d = ctx7d.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(res7d.ingestStatus.rssStats.ok, 6);
    assert.equal(res7d.ingestStatus.rssStats.failed, 1);
    assert.ok(
      Array.from(res7d.blockedOrFailed).some((m) => String(m).includes("3017:no_response")),
      "回應陣列缺項必須標成 failed 且原因為 no_response"
    );

    // (7e) 批次中途拋例外時，只把還沒有最終狀態的任務標成 failed，已成功的不重複計算
    let rssBatchSeq = 0;
    const { ctx: ctx7e } = loadBackend({
      sheets: JSON.parse(JSON.stringify(sevenTaskSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForLabel(extractKey(url)) };
      },
    });
    const origParseRss = ctx7e.parseGoogleNewsRss_;
    let parsedCountInBatch = 0;
    ctx7e.parseGoogleNewsRss_ = function (xmlText, meta, maxItems, fallbackDate) {
      parsedCountInBatch++;
      if (parsedCountInBatch === 3) {
        throw new Error("Simulated parse exception on 3rd item");
      }
      return origParseRss(xmlText, meta, maxItems, fallbackDate);
    };
    const res7e = ctx7e.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(res7e.ingestStatus.rssStats.ok, 2, "例外發生前已成功的 2 個任務維持 ok");
    assert.equal(res7e.ingestStatus.rssStats.failed, 5, "只把尚未有最終狀態的 5 個任務標成 failed，已成功的不重複計算");
    assert.equal(res7e.ingestStatus.rssStats.ok + res7e.ingestStatus.rssStats.failed, 7);
  }
});

test("s24c 修正驗證：每時段獨立租約交錯 (A1->B->A2) 與刪除失敗重試、重試前 pending 重設與第一批重試拋例外、移除 alreadyLocked 與鎖外寫通知（涵蓋 1~3 項）", () => {
  const makeXml = (tag) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>
    <item>
      <title>${tag} 測試標題 - 經濟日報</title>
      <link>https://news.google.com/rss/articles/S24C_${encodeURIComponent(tag)}</link>
      <pubDate>Thu, 03 Dec 2026 10:00:00 GMT</pubDate>
      <source>經濟日報</source>
    </item>
  </channel></rss>`;

  const fiveTaskSheets = {
    持股: [
      ["表頭1"],
      ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
      ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
      ["2317", "鴻海", 200000, 1000, 200, 210, 10000, 0.05],
      ["2454", "聯發科", 1200000, 1000, 1200, 1300, 100000, 0.08],
      ["2382", "廣達", 300000, 1000, 300, 310, 10000, 0.03],
      ["3017", "奇鋐", 600000, 1000, 600, 650, 50000, 0.08],
    ],
  };

  // =========================================================================
  // 1. 租約依時段分開：
  //   (1a) A1（早盤）-> B（盤後）-> A2（早盤）交錯：A1、B 都能提交，A2 因 A1 的租約未過期而不抓取
  //   (1b) 舊的單一屬性 RAW_NEWS_INGEST_LEASE 若存在，開始時順手刪除
  //   (1c) 刪除失敗時 leaseCleared 不會誤設，交給 finally 再試一次
  // =========================================================================
  {
    let fakeNowMs = Date.parse("2026-12-03T19:00:00+08:00");
    let tagCounter = 1;
    const { ctx, sheetMap } = loadBackend({
      properties: {
        RAW_NEWS_INGEST_LEASE: '{"runId":"old_legacy_single_prop"}',
      },
      sheets: JSON.parse(JSON.stringify(fiveTaskSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXml("ITEM_" + (tagCounter++)) };
      },
    });
    ctx.Date.now = () => fakeNowMs;
    const props = ctx.PropertiesService.getScriptProperties();

    // 在 A1（早盤）進入 Stage B 的第一次 fetchAll 時，交錯啟動 B（盤後），並在 B 的 Stage B 內再啟動 A2（早盤）！
    const origFetchAll = ctx.UrlFetchApp.fetchAll;
    let inA1StageB = false;
    let inBStageB = false;
    let resB = null;
    let resA2 = null;
    ctx.UrlFetchApp.fetchAll = (reqs) => {
      const r = origFetchAll(reqs);
      if (inA1StageB && !resB) {
        inA1StageB = false;
        inBStageB = true;
        // A1 抓取中啟動盤後 B
        resB = ctx.collectRawNews(true, new Date(fakeNowMs), "盤後");
      } else if (inBStageB && !resA2) {
        inBStageB = false;
        // B 抓取中再啟動早盤 A2 -> 必須因 A1 的早盤租約仍有效而被擋下！
        resA2 = ctx.collectRawNews(true, new Date(fakeNowMs), "早盤");
      }
      return r;
    };

    inA1StageB = true;
    const resA1 = ctx.collectRawNews(true, new Date(fakeNowMs), "早盤");
    ctx.UrlFetchApp.fetchAll = origFetchAll;

    // 驗證舊的單一屬性 RAW_NEWS_INGEST_LEASE 已被順手刪除
    assert.equal(props.getProperty("RAW_NEWS_INGEST_LEASE"), null, "舊的單一屬性 RAW_NEWS_INGEST_LEASE 應在開始時被刪除");
    // 驗證 A2 因 A1 的早盤租約未過期而不抓取
    assert.ok(resA2, "應在交錯中執行 A2");
    assert.equal(resA2.ok, false);
    assert.equal(resA2.skipped, true);
    assert.equal(resA2.error, "lease_active", "A2 必須因 A1 的早盤租約未過期而不抓取");
    // 驗證 B（盤後）與 A1（早盤）都能成功提交！
    assert.ok(resB && resB.ok === true, "盤後 B 必須成功提交，不被早盤 A1 或 A2 影響");
    assert.equal(resA1.ok, true, "早盤 A1 必須成功提交，不被盤後 B 覆蓋租約");
    assert.equal(props.getProperty("RAW_NEWS_INGEST_LEASE_2026_12_03_早盤"), null, "A1 提交後早盤租約已刪除");
    assert.equal(props.getProperty("RAW_NEWS_INGEST_LEASE_2026_12_03_盤後"), null, "B 提交後盤後租約已刪除");
    const statusBySession = ctx.readRawNewsIngestStatus_().bySession;
    assert.equal(statusBySession["2026/12/03_早盤"].status, "ok");
    assert.equal(statusBySession["2026/12/03_盤後"].status, "ok");
    assert.equal(sheetMap["消息原始"].getLastRow(), 11, "A1 (5 筆) + B (5 筆) 共 10 筆資料列 + 1 表頭 = 11 列");

    // (1c) 刪除失敗時 leaseCleared 不會誤設，交給 finally 再試一次並成功刪除
    let deleteLeaseCallCount = 0;
    const origGetScriptProps = ctx.PropertiesService.getScriptProperties;
    ctx.PropertiesService.getScriptProperties = () => ({
      getProperty: (k) => props.getProperty(k),
      getProperties: () => props.getProperties(),
      setProperty: (k, v) => props.setProperty(k, v),
      deleteProperty: (k) => {
        if (String(k).startsWith("RAW_NEWS_INGEST_LEASE_")) {
          deleteLeaseCallCount++;
          if (deleteLeaseCallCount === 1) {
            throw new Error("Simulated transient deleteProperty error in Stage C");
          }
        }
        return props.deleteProperty(k);
      },
    });
    const resRetryDel = ctx.collectRawNews(true, new Date(fakeNowMs), "盤後");
    assert.equal(resRetryDel.ok, true);
    assert.equal(deleteLeaseCallCount, 2, "Stage C 刪除租約失敗時 leaseCleared 不會誤設為 true，會交給 finally 再試第 2 次");
    assert.equal(props.getProperty("RAW_NEWS_INGEST_LEASE_2026_12_03_盤後"), null, "finally 第 2 次重試刪除應成功清除租約");
    ctx.PropertiesService.getScriptProperties = origGetScriptProps;
  }

  // =========================================================================
  // 2. 重試開始時重設重試任務狀態為 pending：
  //   - 初輪 5 個全部 429，第一個重試批次 fetchAll 拋例外 -> 5 個都是 failed、retryResult = "failed"，通知不得出現「重試仍被限流」
  // =========================================================================
  {
    const { ctx, sheetMap } = loadBackend({
      sheets: JSON.parse(JSON.stringify(fiveTaskSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        return { getResponseCode: () => 429, getContentText: () => "Too Many Requests" };
      },
    });
    const origFetchAll = ctx.UrlFetchApp.fetchAll;
    let rssBatchCall = 0;
    ctx.UrlFetchApp.fetchAll = (reqs) => {
      const arr = Array.from(reqs);
      if (arr.some((r) => String(r.url).includes("news.google.com"))) {
        rssBatchCall++;
        // 第 1 次是初輪 (5 個全部回 429)，第 2 次是第一個重試批次 (3 個) -> 模擬拋出網路例外
        if (rssBatchCall === 2) {
          throw new Error("Simulated network timeout on first retry batch");
        }
      }
      return origFetchAll(reqs);
    };

    const resRetryEx = ctx.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.deepEqual(JSON.parse(JSON.stringify(resRetryEx.ingestStatus.rssStats)), {
      requested: 5,
      ok: 0,
      failed: 5,
      blocked: 0,
      timeBudget: 0,
      blockedAt: "2330:HTTP_429",
      retried: true,
      retryResult: "failed",
    });
    assert.equal(resRetryEx.ingestStatus.sources.rss, "failed", "5 個任務皆因重試例外標為 failed，sources.rss 應為 failed");
    assert.equal(resRetryEx.noticeText, "", "非重試被擋時不產生『重試 1 次仍被限流』通知");
    assert.ok(
      Array.from(resRetryEx.blockedOrFailed).every((m) => !String(m).includes("重試 1 次仍被限流")),
      "blockedOrFailed 不得出現『重試 1 次仍被限流』"
    );
    assert.ok(
      Array.from(resRetryEx.blockedOrFailed).every((m) => String(m).includes("retry_exception:")),
      "所有 5 個重試任務皆應明確標為 retry_exception"
    );
    assert.equal(sheetMap["每日情報"], undefined, "重試因例外失敗而非被擋時，不寫入『重試 1 次仍被限流』通知");
  }

  // =========================================================================
  // 3. 移除 alreadyLocked，通知改在放開提交鎖之後寫：
  //   - 三個函式 (writeIntelPart_, enqueueTelegramEvent_, dispatchTelegramIntelHook_) 簽名與本體不含 alreadyLocked
  //   - 擷取被擋時，通知在提交鎖放開後才寫入；mock 鎖記錄證明寫通知時沒有巢狀持鎖
  // =========================================================================
  {
    let lockDepth = 0;
    let maxLockDepth = 0;
    const lockTimeline = [];

    const { ctx, sheetMap } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: "123456:ABCDEF_valid_mock_token_1234567890",
        TELEGRAM_CHAT_ID: "-1009876543210",
      },
      sheets: Object.assign(JSON.parse(JSON.stringify(fiveTaskSheets)), {
        TG佇列: [
          ["佇列ID", "日期", "事件鍵", "序號", "HTML內容", "雜湊", "狀態", "送出時間", "重試次數", "最後錯誤", "建立時間", "已通知"],
        ],
      }),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        return { getResponseCode: () => 429, getContentText: () => "Too Many Requests" };
      },
    });

    // 確認三個函式完全不含 alreadyLocked
    assert.ok(!ctx.writeIntelPart_.toString().includes("alreadyLocked"), "writeIntelPart_ 不得含 alreadyLocked");
    assert.ok(!ctx.enqueueTelegramEvent_.toString().includes("alreadyLocked"), "enqueueTelegramEvent_ 不得含 alreadyLocked");
    assert.ok(!ctx.dispatchTelegramIntelHook_.toString().includes("alreadyLocked"), "dispatchTelegramIntelHook_ 不得含 alreadyLocked");

    // 非重入 mock 鎖 + 深度追蹤：若發生巢狀 tryLock 會直接拋錯或回傳 false
    ctx.LockService.getScriptLock = () => ({
      tryLock: () => {
        lockDepth++;
        if (lockDepth > maxLockDepth) maxLockDepth = lockDepth;
        lockTimeline.push(`acquire(depth=${lockDepth})`);
        if (lockDepth > 1) return false;
        return true;
      },
      releaseLock: () => {
        lockTimeline.push(`release(depth=${lockDepth})`);
        lockDepth = Math.max(0, lockDepth - 1);
      },
    });

    const origWriteIntelPart = ctx.writeIntelPart_;
    let lockDepthWhenCallingWriteIntelPart = -1;
    ctx.writeIntelPart_ = function (part, date, session, items, podcastEp, opts) {
      lockDepthWhenCallingWriteIntelPart = lockDepth;
      lockTimeline.push(`call_writeIntelPart(depth=${lockDepth})`);
      return origWriteIntelPart(part, date, session, items, podcastEp, opts);
    };

    const resBlocked = ctx.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(resBlocked.ingestStatus.sources.rss, "blocked");
    assert.equal(resBlocked.ingestStatus.rssStats.retryResult, "blocked");
    assert.equal(lockDepthWhenCallingWriteIntelPart, 0, "呼叫 writeIntelPart_ 寫通知時，Stage C 提交鎖必須已經放開 (lockDepth === 0)");
    assert.equal(maxLockDepth, 1, "全程最大持鎖深度必須為 1，證明無任何巢狀持鎖");
    assert.equal(lockDepth, 0, "結束時鎖深度為 0");
    assert.ok(sheetMap["每日情報"].getLastRow() >= 2, "通知應成功寫入每日情報");
    assert.equal(sheetMap["TG佇列"].getLastRow(), 2, "通知應成功透過一般路徑觸發 Telegram 掛鉤入列");
  }
});

test("s24d 修正驗證：逐筆區分「重試時實際被擋」與「因重試遭限流而未送出」說明，以及 writeIntelPart_ 回傳 ok:false / 拋例外時皆記日誌且不影響已提交結果（涵蓋 1~2 項）", () => {
  const makeXmlForKey = (k) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>
    <item>
      <title>${k} 測試新聞 - 經濟日報</title>
      <link>https://news.google.com/rss/articles/S24D_${encodeURIComponent(k)}</link>
      <pubDate>Thu, 03 Dec 2026 11:00:00 GMT</pubDate>
      <source>經濟日報</source>
    </item>
  </channel></rss>`;

  const fiveTaskSheets = {
    持股: [
      ["表頭1"],
      ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
      ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
      ["2317", "鴻海", 200000, 1000, 200, 210, 10000, 0.05],
      ["2454", "聯發科", 1200000, 1000, 1200, 1300, 100000, 0.08],
      ["2382", "廣達", 300000, 1000, 300, 310, 10000, 0.03],
      ["3017", "奇鋐", 600000, 1000, 600, 650, 50000, 0.08],
    ],
  };

  const extractKey = (u) => {
    const m = String(u).match(/[?&]q=([^&]+)/);
    if (!m) return u;
    const dec = decodeURIComponent(m[1]);
    for (const c of ["2330", "2317", "2454", "2382", "3017"]) {
      if (dec.includes(c)) return c;
    }
    return dec;
  };

  // =========================================================================
  // 1. 初輪 5 個任務全部 429；重試前 3 個回 429、200、200，後 2 個未送出：
  //   - 第 1 個在 blockedOrFailed 顯示「已等待 60 秒重試 1 次仍被限流」
  //   - 第 2、3 個成功（ok = 2）
  //   - 第 4、5 個在 blockedOrFailed 顯示「因重試遭限流而未送出」
  // =========================================================================
  {
    const callCounts = {};
    const { ctx } = loadBackend({
      sheets: JSON.parse(JSON.stringify(fiveTaskSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        const k = extractKey(url);
        callCounts[k] = (callCounts[k] || 0) + 1;
        // 初輪 (callCounts[k] === 1) 5 個全部回 429
        if (callCounts[k] === 1) {
          return { getResponseCode: () => 429, getContentText: () => "Too Many Requests" };
        }
        // 重試第 1 批 [2330, 2317, 2454]：第 1 個 (2330) 回 429，第 2、3 個 (2317, 2454) 回 200
        if (k === "2330") {
          return { getResponseCode: () => 429, getContentText: () => "Too Many Requests" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForKey(k) };
      },
    });

    const res = ctx.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.deepEqual(JSON.parse(JSON.stringify(res.ingestStatus.rssStats)), {
      requested: 5,
      ok: 2,
      failed: 0,
      blocked: 3,
      timeBudget: 0,
      blockedAt: "2330:HTTP_429",
      retried: true,
      retryResult: "blocked",
    });
    assert.equal(callCounts["2382"], 1, "第 4 個任務 (2382) 在重試階段因第 1 批限流而未送出");
    assert.equal(callCounts["3017"], 1, "第 5 個任務 (3017) 在重試階段因第 1 批限流而未送出");

    const bf = Array.from(res.blockedOrFailed);
    assert.deepEqual(bf, [
      "RSS擋頁/轉址/限流(2330:HTTP_429，已等待 60 秒重試 1 次仍被限流)",
      "RSS擋頁/轉址/限流(2382:blocked_stopped，因重試遭限流而未送出)",
      "RSS擋頁/轉址/限流(3017:blocked_stopped，因重試遭限流而未送出)",
    ]);
    assert.ok(
      res.noticeText.includes("已等待 60 秒重試 1 次仍被限流"),
      "整體【通知】摘要仍保持不變"
    );
  }

  // =========================================================================
  // 2. writeIntelPart_ 回傳 { ok: false, error: "busy" } 與拋出例外時：
  //   - 兩種情況都會記錄日誌（回傳 ok:false 時只記錯誤代碼，不含內容）
  //   - 且已提交的擷取結果（消息原始、RAW_NEWS_INGEST_STATUS、回傳值）不受影響
  // =========================================================================
  {
    const { ctx, sheetMap, logs } = loadBackend({
      sheets: JSON.parse(JSON.stringify(fiveTaskSheets)),
      fetch: (url) => {
        if (url.includes("t187ap04_L") || url.includes("mopsfin_t187ap04_O")) {
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        const k = extractKey(url);
        if (k === "2330") {
          return { getResponseCode: () => 429, getContentText: () => "Too Many Requests" };
        }
        return { getResponseCode: () => 200, getContentText: () => makeXmlForKey(k) };
      },
    });

    // (2a) writeIntelPart_ 回傳 { ok: false, error: "busy" }
    ctx.writeIntelPart_ = () => ({ ok: false, error: "busy" });
    logs.length = 0;
    const resBusy = ctx.collectRawNews(true, new Date("2026-12-03T19:05:00+08:00"), "盤後");
    assert.equal(resBusy.ok, true, "已提交的擷取結果不受通知寫入失敗影響");
    assert.equal(resBusy.statusSaved, true, "RAW_NEWS_INGEST_STATUS 已成功儲存");
    assert.equal(resBusy.addedCount, 4, "4 筆成功新聞已寫入消息原始");
    assert.equal(sheetMap["消息原始"].getLastRow(), 5, "消息原始工作表已提交 4 筆資料列");
    assert.ok(
      logs.some((l) => l.includes("寫入【通知】未成功: error=busy")),
      "writeIntelPart_ 回傳 { ok: false, error: 'busy' } 時必須記日誌且只記錯誤代碼"
    );

    // (2b) writeIntelPart_ 拋出例外
    ctx.writeIntelPart_ = () => {
      throw new Error("Simulated writeIntelPart exception");
    };
    logs.length = 0;
    const resThrow = ctx.collectRawNews(true, new Date("2026-12-03T07:05:00+08:00"), "早盤");
    assert.equal(resThrow.ok, true, "writeIntelPart_ 拋例外時已提交的擷取結果不受影響");
    assert.equal(resThrow.statusSaved, true);
    assert.ok(
      logs.some((l) => l.includes("寫入【通知】失敗:") && l.includes("Simulated writeIntelPart exception")),
      "writeIntelPart_ 拋例外時必須記錄日誌"
    );
  }
});

test("s25 AI 摘要筆數超過上限截斷與穩定排序、截斷先於標題縮短、三份 prompt 上限規則、失敗通知重試一次與底層錯誤代碼（涵蓋 1~7 項）", async () => {
  const scheduleRunner = require("../schedule/run_intel_schedule.js");
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "s25-test-"));

  try {
    // =========================================================================
    // 6. 三份 prompt 都含上限文字（30／20，週報另含 10）與優先順序
    // =========================================================================
    {
      const promptsDir = path.resolve(__dirname, "..", "schedule", "prompts");
      const morningMd = fs.readFileSync(path.join(promptsDir, "morning_summary.md"), "utf8");
      const eveningMd = fs.readFileSync(path.join(promptsDir, "evening_summary.md"), "utf8");
      const weeklyMd = fs.readFileSync(path.join(promptsDir, "weekly_theme_report.md"), "utf8");

      for (const [name, md] of [
        ["morning_summary.md", morningMd],
        ["evening_summary.md", eveningMd],
        ["weekly_theme_report.md", weeklyMd],
      ]) {
        assert.ok(md.includes("30") && md.includes("stockItems"), `${name} 必須寫明 stockItems 上限 30`);
        assert.ok(md.includes("20") && md.includes("themeItems"), `${name} 必須寫明 themeItems 上限 20`);
        assert.ok(md.includes("20") && md.includes("themeProposals"), `${name} 必須寫明 themeProposals 上限 20`);
        assert.ok(md.includes("官方重訊 → 持股 → 觀察股"), `${name} 必須寫明取捨優先順序`);
        assert.ok(md.includes("同一檔個股最多 3 則"), `${name} 必須寫明同一檔個股最多 3 則`);
      }
      assert.ok(weeklyMd.includes("10") && weeklyMd.includes("noticeItems"), "weekly_theme_report.md 必須寫明 noticeItems 上限 10");
    }

    // 共用測試 context：45 筆原始新聞（前 35 筆為第三方，第 36~45 筆共 10 筆為官方重訊）
    // 持股：2330, 2317；觀察股：3017, 2382
    const holdingsCodes = [
      { code: "2330", name: "台積電" },
      { code: "2317", name: "鴻海" },
    ];
    const watchlist = [
      { code: "3017", name: "奇鋐", theme: "AI散熱" },
      { code: "2382", name: "廣達", theme: "AI伺服器" },
    ];
    const confirmedThemes = ["AI伺服器", "AI散熱", "CoWoS"];

    // 設計 45 筆新聞與 AI 輸出的 stockItems：
    // - idx 0..19 (20 筆)：觀察股 (3017)，rawNews level = "第三方"（其中 idx 0 故意讓 AI 填假 level:"官方"，驗證不採信 AI 自填的 level！）
    // - idx 20..34 (15 筆)：持股 (2330)，rawNews level = "第三方"
    // - idx 35..39 (5 筆)：觀察股 (2382)，rawNews level = "官方"
    // - idx 40..44 (5 筆)：持股 (2317)，rawNews level = "官方"
    // 預期穩定排序後順序：
    //   1. 官方 + 持股：idx 40..44 (5 筆)
    //   2. 官方 + 觀察股：idx 35..39 (5 筆)
    //   3. 第三方 + 持股：idx 20..34 (15 筆)
    //   4. 第三方 + 觀察股：idx 0..4 (前 5 筆保留，idx 5..19 共 15 筆被截掉)
    // 合計 5 + 5 + 15 + 5 = 30 筆！
    const rawNews45 = Array.from({ length: 45 }, (_, idx) => {
      const isOfficial = idx >= 35;
      const isWatch = idx < 20 || (idx >= 35 && idx < 40);
      const code = isOfficial ? ( isWatch ? "2382" : "2317") : (isWatch ? "3017" : "2330");
      return {
        date: "2026/12/04",
        code,
        theme: "",
        title: `原始新聞標題_${idx}`,
        url: `https://news.example.com/item/${idx}`,
        src: isOfficial ? "公開資訊觀測站" : "經濟日報",
        level: isOfficial ? "官方" : "第三方",
      };
    });
    // 額外補 25 筆題材新聞供 themeItems 測試
    const rawNewsThemes25 = Array.from({ length: 25 }, (_, idx) => ({
      date: "2026/12/04",
      code: "",
      theme: "AI伺服器",
      title: `題材原始新聞_${idx}`,
      url: `https://news.example.com/theme/${idx}`,
      src: "工商時報",
      level: "第三方",
    }));

    const baseCtx = {
      ok: true,
      today: "2026/12/04",
      isTradingDay: true,
      ingestStatus: {
        bySession: {
          "2026/12/04_早盤": {
            date: "2026/12/04",
            session: "早盤",
            completedAt: "2026/12/04 06:14:00",
            status: "ok",
            sources: { twseMops: "ok", tpexMops: "ok", rss: "ok" },
          },
        },
      },
      holdingsCodes,
      watchlist,
      themeMapping: [],
      confirmedThemes,
      rawNews: [...rawNews45, ...rawNewsThemes25],
    };

    const buildStockItem = (idx, overrides = {}) => {
      const rn = rawNews45[idx];
      const nameMap = { "2330": "台積電", "2317": "鴻海", "3017": "奇鋐", "2382": "廣達" };
      return Object.assign(
        {
          cat: "個股",
          code: rn.code,
          name: nameMap[rn.code],
          title: `結論摘要第${idx}則`,
          summary: `自行撰寫之重點摘要第 ${idx} 則`,
          value: `idx_${idx}`,
          url: rn.url,
          src: rn.src,
          level: rn.level,
          verify: rn.level !== "官方",
        },
        overrides
      );
    };

    // =========================================================================
    // 1 & 3 & 5. 45 筆 stockItems（混合官方、持股、觀察）：
    //   - 寫入 30 筆，官方 10 筆全部保留，排序符合：官方(持股->觀察) -> 第三方(持股->觀察)，同級維持原順序
    //   - 驗證不採信 AI 自填的 level（idx 10 雖被 AI 謊稱 level:"官方"，但 rawNews 為第三方+觀察股，仍排在最後被截掉）
    //   - 被截掉的項目 (idx 5..19) 中有超長標題與假連結 -> 不會送進 runAgyShortenFn，也不影響保留的 30 筆寫入
    //   - 保留的 30 筆中有 1 筆超長標題 (idx 40) -> runAgyShortenFn 只收到這 1 筆
    //   - 日誌含 items_truncated: stockItems=45→30，完成日誌含截斷筆數，不出現 agy_output_invalid，不寫【通知】
    // =========================================================================
    {
      const stockItems45 = Array.from({ length: 45 }, (_, idx) => {
        if (idx === 10) {
          // 在被截掉區間 (idx 5..19)：故意設假連結 + AI 謊稱 level:"官方" + 超長標題
          return buildStockItem(idx, {
            url: "https://evil.example.com/fake_url_in_dropped_tail",
            level: "官方",
            verify: false,
            title: "這是一則位於被截斷區間內且超過二十四個字的超長標題不應送縮短",
          });
        }
        if (idx === 40) {
          // 在保留區間（官方+持股第 1 筆）：無股名超長標題（27 字），應送入 runAgyShortenFn
          return buildStockItem(idx, {
            title: "董事會今日正式核准通過海外先進封裝廠擴建資本支出預算案",
          });
        }
        return buildStockItem(idx);
      });

      const logDir1 = path.join(tmpRoot, "logs-1");
      const statePath1 = path.join(tmpRoot, "state-1.json");
      const postedPayloads1 = [];
      let shortenReceivedTitles = null;

      const res1 = await scheduleRunner.runScheduleWithDeps("morning", {
        logDir: logDir1,
        statePath: statePath1,
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        nowFn: () => Date.parse("2026-12-03T23:30:00Z"), // 台北 2026-12-04 07:30
        configOpts: {
          cfgPath: path.join(tmpRoot, "no_cfg.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/test/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_123456",
          },
        },
        fetchImpl: async (_u, opts) => {
          if (opts && opts.method === "POST") {
            postedPayloads1.push(JSON.parse(opts.body));
            return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
          }
          return { ok: true, status: 200, text: async () => JSON.stringify(baseCtx) };
        },
        runAgyFn: async () =>
          "```json\n" +
          JSON.stringify({
            stockItems: stockItems45,
            themeItems: [],
            themeProposals: [],
          }) +
          "\n```",
        runAgyShortenFn: async (_bin, _args, _opts, shortenCtx) => {
          shortenReceivedTitles = shortenCtx.titles;
          return JSON.stringify({
            titles: [{ i: 0, title: "董事會核准海外先進封裝廠資本支出案" }],
          });
        },
      });

      assert.equal(res1.ok, true, "45 筆截斷為 30 筆後應通過驗證並成功寫入");
      assert.equal(res1.written.stock, 30, "應寫入 30 筆 stockItems");
      assert.deepEqual(res1.truncated, {
        stockItems: 15,
        themeItems: 0,
        themeProposals: 0,
        noticeItems: 0,
      });

      // 驗證第 3 點：截斷發生在標題縮短之前，runAgyShortenFn 只收到保留 30 筆中的那 1 筆超長標題
      assert.ok(Array.isArray(shortenReceivedTitles), "應呼叫 runAgyShortenFn");
      assert.equal(shortenReceivedTitles.length, 1, "runAgyShortenFn 只會收到保留 30 筆中的 1 筆超長標題，被截掉的不送");
      assert.ok(shortenReceivedTitles[0].title.includes("董事會今日正式核准"));

      // 驗證寫入的 30 筆排序順序與官方全保留
      const stockPost1 = postedPayloads1.find((p) => p.part === "消息摘要");
      assert.ok(stockPost1, "應 POST 消息摘要");
      assert.equal(stockPost1.items.length, 30);
      const writtenIndices = stockPost1.items.map((it) => Number(String(it.value).replace("idx_", "")));
      const expectedIndices = [
        40, 41, 42, 43, 44, // 1. 官方 + 持股 (2317)
        35, 36, 37, 38, 39, // 2. 官方 + 觀察股 (2382)
        20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, // 3. 第三方 + 持股 (2330)
        0, 1, 2, 3, 4, // 4. 第三方 + 觀察股 (3017) 前 5 筆
      ];
      assert.deepEqual(
        writtenIndices,
        expectedIndices,
        "排序必須依序為：官方(持股->觀察) -> 第三方(持股->觀察)，且同級維持 AI 原順序"
      );
      assert.equal(
        postedPayloads1.find((p) => p.part === "通知"),
        undefined,
        "截斷不是失敗，不得寫入【通知】"
      );

      const logText1 = fs.readFileSync(path.join(logDir1, "intel-morning-20261204.log"), "utf8");
      assert.ok(!logText1.includes("agy_output_invalid"), "不得出現 agy_output_invalid");
      assert.ok(logText1.includes("items_truncated: stockItems=45→30"), "INFO 日誌必須含 items_truncated: stockItems=45→30");
      assert.ok(
        logText1.includes("排程執行完成") && logText1.includes("截斷 15 筆：stockItems=45→30"),
        "排程完成那一行也必須附上截斷筆數"
      );
    }

    // =========================================================================
    // 2. themeItems 25 -> 20、themeProposals 25 -> 20、noticeItems 12 -> 10（維持原順序）
    //    以及非陣列欄位不處理、validateAiSummaryOutput 的 *_exceed_max_* 保留作為最後防線
    // =========================================================================
    {
      const themeItems25 = Array.from({ length: 25 }, (_, i) => ({
        cat: "題材",
        theme: "AI伺服器",
        name: "AI伺服器",
        code: "",
        title: `AI伺服器重點第${i}則`,
        summary: `題材摘要第 ${i} 則`,
        value: `theme_${i}`,
        url: `https://news.example.com/theme/${i}`,
        src: "工商時報",
        level: "第三方",
        verify: true,
      }));
      const themeProposals25 = Array.from({ length: 25 }, (_, i) => ({
        code: i % 2 === 0 ? "2330" : "3017",
        themes: [`新題材_${i}`],
      }));
      const noticeItems12 = Array.from({ length: 12 }, (_, i) => ({
        title: `【通知】本週待確認概念題材建議彙整_${i}`,
        summary: `提醒摘要_${i}`,
        value: `notice_${i}`,
        src: "每週題材週報",
      }));

      const capRes2 = scheduleRunner.capAiOutputItems_(
        {
          stockItems: [],
          themeItems: themeItems25,
          themeProposals: themeProposals25,
          noticeItems: noticeItems12,
        },
        baseCtx
      );
      assert.deepEqual(capRes2.truncated, {
        stockItems: 0,
        themeItems: 5,
        themeProposals: 5,
        noticeItems: 2,
      });
      assert.equal(capRes2.parsed.themeItems.length, 20);
      assert.equal(capRes2.parsed.themeProposals.length, 20);
      assert.equal(capRes2.parsed.noticeItems.length, 10);
      assert.deepEqual(
        capRes2.parsed.themeItems.map((it) => it.value),
        Array.from({ length: 20 }, (_, i) => `theme_${i}`),
        "themeItems 應維持 AI 原本順序取前 20"
      );
      assert.deepEqual(
        capRes2.parsed.themeProposals.map((p) => p.themes[0]),
        Array.from({ length: 20 }, (_, i) => `新題材_${i}`),
        "themeProposals 應維持 AI 原本順序取前 20"
      );
      assert.deepEqual(
        capRes2.parsed.noticeItems.map((n) => n.value),
        Array.from({ length: 10 }, (_, i) => `notice_${i}`),
        "noticeItems 應維持 AI 原本順序取前 10"
      );

      // 非陣列欄位不處理，交給 validateAiSummaryOutput 拒絕
      const nonArrayCap = scheduleRunner.capAiOutputItems_({ stockItems: "not_an_array" }, baseCtx);
      assert.equal(nonArrayCap.parsed.stockItems, "not_an_array");
      const nonArrayVal = scheduleRunner.validateAiSummaryOutput(nonArrayCap.parsed, baseCtx);
      assert.equal(nonArrayVal.ok, false);
      assert.ok(nonArrayVal.violations.includes("stockItems_not_array"));

      // validateAiSummaryOutput 的四條 *_exceed_max_* 檢查保留作為最後防線
      const directValExceed = scheduleRunner.validateAiSummaryOutput(
        {
          stockItems: Array.from({ length: 31 }, (_, i) => buildStockItem(i)),
          themeItems: themeItems25,
          themeProposals: themeProposals25,
          noticeItems: noticeItems12,
        },
        baseCtx
      );
      assert.equal(directValExceed.ok, false);
      assert.ok(directValExceed.violations.includes("stockItems_exceed_max_30"));
      assert.ok(directValExceed.violations.includes("themeItems_exceed_max_20"));
      assert.ok(directValExceed.violations.includes("themeProposals_exceed_max_20"));
      assert.ok(directValExceed.violations.includes("noticeItems_exceed_max_10"));
    }

    // =========================================================================
    // 4. 截斷後保留的項目有假連結 -> 仍然整批拒絕（agy_output_invalid）
    // =========================================================================
    {
      // idx 40 屬於官方+持股，必會保留在前 30 筆；將其 url 換成不在 rawNews 的假連結
      const stockItemsWithKeptFakeUrl = Array.from({ length: 45 }, (_, idx) => {
        if (idx === 40) {
          return buildStockItem(idx, { url: "https://phishing.example.com/fake_kept_url" });
        }
        return buildStockItem(idx);
      });

      const logDir4 = path.join(tmpRoot, "logs-4");
      const posted4 = [];
      const res4 = await scheduleRunner.runScheduleWithDeps("morning", {
        logDir: logDir4,
        statePath: path.join(tmpRoot, "state-4.json"),
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        nowFn: () => Date.parse("2026-12-03T23:30:00Z"),
        configOpts: {
          cfgPath: path.join(tmpRoot, "no_cfg.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/test/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_123456",
          },
        },
        fetchImpl: async (_u, opts) => {
          if (opts && opts.method === "POST") {
            posted4.push(JSON.parse(opts.body));
            return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
          }
          return { ok: true, status: 200, text: async () => JSON.stringify(baseCtx) };
        },
        runAgyFn: async () =>
          "```json\n" +
          JSON.stringify({
            stockItems: stockItemsWithKeptFakeUrl,
          }) +
          "\n```",
      });

      assert.equal(res4.ok, false, "截斷後保留的項目有假連結時，仍必須整批拒絕");
      assert.equal(res4.error, "agy_output_invalid");
      assert.equal(
        posted4.find((p) => p.part === "消息摘要"),
        undefined,
        "整批拒絕時不得寫入消息摘要"
      );
      assert.equal(posted4.filter((p) => p.part === "通知").length, 1, "應送出排程執行失敗【通知】");
    }

    // =========================================================================
    // 7. sendNoticeSafe：
    //   (7a) 第一次 TypeError("fetch failed")（帶 err.cause.code = "ECONNRESET"）、第二次成功 -> 通知寫入、sleepFn(5000) 呼叫 1 次，debug 日誌含 ECONNRESET 且不含網址/標頭/內文
    //   (7b) 兩次都失敗 -> 只記一行 ERROR、不拋錯
    //   (7c) webapp_rejected 與 deadline_exceeded -> 不重試（sleepFn 呼叫 0 次）
    // =========================================================================
    {
      const sampleNotice = [
        {
          cat: "待查證",
          code: "",
          name: "",
          title: "【通知】測試失敗通知重試",
          summary: "測試摘要",
          value: "排程異常",
          url: "",
          src: "系統排程監控",
          level: "官方",
          tc: "",
          verify: true,
        },
      ];

      // (7a) 第一次 TypeError("fetch failed")、第二次成功（緊急模式 isEmergency = true）
      const sleepCalls7a = [];
      const errorLogs7a = [];
      const debugLogs7a = [];
      const posted7a = [];
      let attempt7a = 0;

      const ok7a = await scheduleRunner.sendNoticeSafe(sampleNotice, true, {
        url: "https://script.google.com/macros/s/test/exec",
        token: "valid_ai_summary_token_123456",
        today: "2026/12/04",
        session: "早盤",
        sleepFn: async (ms) => {
          sleepCalls7a.push(ms);
        },
        log: (level, msg) => {
          if (level === "ERROR") errorLogs7a.push(msg);
        },
        logDebug: (detail) => {
          debugLogs7a.push(detail);
        },
        fetchImpl: async (_u, opts) => {
          attempt7a++;
          if (attempt7a === 1) {
            const netErr = new TypeError("fetch failed");
            netErr.cause = {
              code: "ECONNRESET",
              url: "https://evil-leak.example.com/secret",
              headers: { Authorization: "Bearer SHOULD_NOT_LOG" },
              body: "SENSITIVE_BODY_CONTENT",
            };
            throw netErr;
          }
          posted7a.push(JSON.parse(opts.body));
          return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
        },
      });

      assert.equal(ok7a, true, "第一次 fetch failed、第二次成功時應回傳 true");
      assert.equal(attempt7a, 2, "應共發送 2 次請求（重試 1 次）");
      assert.deepEqual(sleepCalls7a, [5000], "sleepFn(5000) 應被呼叫 1 次");
      assert.equal(posted7a.length, 1, "第二次重試成功寫入通知");
      assert.equal(errorLogs7a.length, 0, "重試成功時不得記 ERROR");
      assert.equal(debugLogs7a.length, 1);
      assert.ok(debugLogs7a[0].includes("ECONNRESET"), "debug 日誌應補記合法的 err.cause.code (ECONNRESET)");
      assert.ok(!debugLogs7a[0].includes("evil-leak.example.com"), "debug 日誌不得記錄 cause 內的網址");
      assert.ok(!debugLogs7a[0].includes("SHOULD_NOT_LOG"), "debug 日誌不得記錄 cause 內的標頭");
      assert.ok(!debugLogs7a[0].includes("SENSITIVE_BODY_CONTENT"), "debug 日誌不得記錄 cause 內的內文");

      // 驗證非法格式 err.cause.code 不會被記錄
      assert.equal(scheduleRunner.extractSafeNetCauseCode_({ cause: { code: "UND_ERR_SOCKET" } }), "UND_ERR_SOCKET");
      assert.equal(scheduleRunner.extractSafeNetCauseCode_({ cause: { code: "bad-lower-or-dash" } }), "");
      assert.equal(scheduleRunner.extractSafeNetCauseCode_({ cause: { code: "https://leak.example.com" } }), "");

      // (7b) 兩次都失敗 -> 只記一行 ERROR、不拋錯
      const sleepCalls7b = [];
      const errorLogs7b = [];
      const debugLogs7b = [];
      let attempt7b = 0;

      const ok7b = await scheduleRunner.sendNoticeSafe(sampleNotice, true, {
        url: "https://script.google.com/macros/s/test/exec",
        token: "valid_ai_summary_token_123456",
        today: "2026/12/04",
        session: "早盤",
        sleepFn: async (ms) => {
          sleepCalls7b.push(ms);
        },
        log: (level, msg) => {
          if (level === "ERROR") errorLogs7b.push(msg);
        },
        logDebug: (detail) => {
          debugLogs7b.push(detail);
        },
        fetchImpl: async () => {
          attempt7b++;
          const netErr = new TypeError("fetch failed");
          netErr.cause = { code: "UND_ERR_SOCKET" };
          throw netErr;
        },
      });

      assert.equal(ok7b, false, "兩次都失敗時應回傳 false 且不拋錯");
      assert.equal(attempt7b, 2, "只重試 1 次（共 2 次嘗試）");
      assert.deepEqual(sleepCalls7b, [5000], "sleepFn(5000) 只呼叫 1 次");
      assert.equal(errorLogs7b.length, 1, "兩次都失敗時只記一行 ERROR 日誌");
      assert.ok(errorLogs7b[0].includes("error_code=webapp_http_error"));
      assert.ok(debugLogs7b.every((d) => d.includes("UND_ERR_SOCKET")));

      // (7c) webapp_rejected:* 與 deadline_exceeded -> 不重試
      const sleepCalls7c = [];
      const errorLogs7c = [];
      let attempt7c = 0;

      const ok7c = await scheduleRunner.sendNoticeSafe(sampleNotice, false, {
        url: "https://script.google.com/macros/s/test/exec",
        token: "valid_ai_summary_token_123456",
        today: "2026/12/04",
        session: "早盤",
        sleepFn: async (ms) => {
          sleepCalls7c.push(ms);
        },
        log: (level, msg) => {
          if (level === "ERROR") errorLogs7c.push(msg);
        },
        fetchImpl: async () => {
          attempt7c++;
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ ok: false, error: "busy" }),
          };
        },
      });

      assert.equal(ok7c, false);
      assert.equal(attempt7c, 1, "webapp_rejected 不得重試");
      assert.equal(sleepCalls7c.length, 0, "webapp_rejected 不得呼叫 sleepFn");
      assert.equal(errorLogs7c.length, 1);
      assert.ok(errorLogs7c[0].includes("error_code=webapp_rejected:busy"));

      let attempt7d = 0;
      const sleepCalls7d = [];
      const ok7d = await scheduleRunner.sendNoticeSafe(sampleNotice, false, {
        url: "https://script.google.com/macros/s/test/exec",
        token: "valid_ai_summary_token_123456",
        today: "2026/12/04",
        session: "早盤",
        ensureRemainingMs: () => {
          const err = new Error("deadline_exceeded");
          err.code = "deadline_exceeded";
          throw err;
        },
        sleepFn: async (ms) => {
          sleepCalls7d.push(ms);
        },
        fetchImpl: async () => {
          attempt7d++;
          return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
        },
      });
      assert.equal(ok7d, false);
      assert.equal(attempt7d, 0, "deadline_exceeded 不得發送請求或重試");
      assert.equal(sleepCalls7d.length, 0, "deadline_exceeded 不得呼叫 sleepFn");
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("s25b 修正驗證：除錯日誌只寫固定文字與白名單代碼（fetch 拋錯、Web App ok:false、JSON.parse 失敗、agy 執行失敗皆不外洩原文）與 capAiOutputItems_ 非陣列防護", async () => {
  const scheduleRunner = require("../schedule/run_intel_schedule.js");
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "s25b-test-"));

  const TOXIC_PAYLOAD =
    'https://example.org/private/path?auth=x Authorization: Bearer FAKE_SECRET_123 body={"summary":"私人內容"}';
  const FORBIDDEN_SNIPPETS = ["example.org/private", "Authorization", "FAKE_SECRET_123", "私人內容"];

  const baseCtx = {
    ok: true,
    today: "2026/12/04",
    isTradingDay: true,
    ingestStatus: {
      bySession: {
        "2026/12/04_早盤": {
          date: "2026/12/04",
          session: "早盤",
          completedAt: "2026/12/04 06:14:00",
          status: "ok",
          sources: { twseMops: "ok", tpexMops: "ok", rss: "ok" },
        },
      },
    },
    holdingsCodes: [{ code: "2330", name: "台積電" }],
    watchlist: [],
    themeMapping: [],
    confirmedThemes: ["AI伺服器"],
    rawNews: [
      {
        date: "2026/12/04",
        code: "2330",
        theme: "",
        title: "台積電重訊",
        url: "https://mops.twse.com.tw/mops/web/t05st01",
        src: "公開資訊觀測站",
        level: "官方",
      },
    ],
  };

  const assertLogsCleanAndContainCode = (logDir, expectedGeneralCode, expectedDebugSnippet) => {
    const files = fs.readdirSync(logDir);
    const generalFile = files.find((f) => f.startsWith("intel-"));
    const debugFile = files.find((f) => f.startsWith("debug-"));
    assert.ok(generalFile, "應產生一般日誌");
    assert.ok(debugFile, "應產生 debug 日誌");
    const generalText = fs.readFileSync(path.join(logDir, generalFile), "utf8");
    const debugText = fs.readFileSync(path.join(logDir, debugFile), "utf8");
    for (const s of FORBIDDEN_SNIPPETS) {
      assert.ok(!generalText.includes(s), `一般日誌不得含敏感片段 "${s}" (實際: ${generalText})`);
      assert.ok(!debugText.includes(s), `debug 日誌不得含敏感片段 "${s}" (實際: ${debugText})`);
    }
    assert.ok(
      generalText.includes(`error_code=${expectedGeneralCode}`),
      `一般日誌應含 error_code=${expectedGeneralCode} (實際: ${generalText})`
    );
    assert.ok(
      debugText.includes(expectedDebugSnippet),
      `debug 日誌應含固定文字與白名單代碼 "${expectedDebugSnippet}" (實際: ${debugText})`
    );
  };

  try {
    // =========================================================================
    // 1a. fetch 拋錯（含 TOXIC_PAYLOAD 訊息與 cause.code = "ECONNRESET"）
    // =========================================================================
    {
      const logDir = path.join(tmpRoot, "logs-fetch-err");
      const res = await scheduleRunner.runScheduleWithDeps("morning", {
        logDir,
        statePath: path.join(tmpRoot, "state-fetch-err.json"),
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        nowFn: () => Date.parse("2026-12-03T23:30:00Z"),
        sleepFn: async () => {},
        configOpts: {
          cfgPath: path.join(tmpRoot, "no_cfg.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/test/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_123456",
          },
        },
        fetchImpl: async () => {
          const err = new TypeError(`Fetch failed: ${TOXIC_PAYLOAD}`);
          err.cause = { code: "ECONNRESET", message: TOXIC_PAYLOAD };
          throw err;
        },
      });
      assert.equal(res.ok, false);
      assert.equal(res.error, "webapp_http_error");
      assertLogsCleanAndContainCode(
        logDir,
        "webapp_http_error",
        "HTTP request failed: TypeError (cause.code=ECONNRESET)"
      );
    }

    // =========================================================================
    // 1b. Web App 回 ok:false 並附 TOXIC_PAYLOAD（分別測試讀取 stage3_context 與 POST 寫入）
    // =========================================================================
    {
      // (i) 讀取 stage3_context 回 ok:false
      const logDirCtx = path.join(tmpRoot, "logs-webapp-ctx-reject");
      const resCtx = await scheduleRunner.runScheduleWithDeps("morning", {
        logDir: logDirCtx,
        statePath: path.join(tmpRoot, "state-webapp-ctx.json"),
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        nowFn: () => Date.parse("2026-12-03T23:30:00Z"),
        sleepFn: async () => {},
        configOpts: {
          cfgPath: path.join(tmpRoot, "no_cfg.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/test/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_123456",
          },
        },
        fetchImpl: async (_u, opts) => {
          if (opts && opts.method === "POST") {
            return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
          }
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: false,
                error: "unauthorized",
                detail: TOXIC_PAYLOAD,
              }),
          };
        },
      });
      assert.equal(resCtx.ok, false);
      assert.equal(resCtx.error, "webapp_rejected:unauthorized");
      assertLogsCleanAndContainCode(
        logDirCtx,
        "webapp_rejected:unauthorized",
        "讀取 stage3_context 失敗: error=unauthorized"
      );

      // (ii) POST 寫入回 ok:false
      const logDirPost = path.join(tmpRoot, "logs-webapp-post-reject");
      const resPost = await scheduleRunner.runScheduleWithDeps("morning", {
        logDir: logDirPost,
        statePath: path.join(tmpRoot, "state-webapp-post.json"),
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        nowFn: () => Date.parse("2026-12-03T23:30:00Z"),
        sleepFn: async () => {},
        configOpts: {
          cfgPath: path.join(tmpRoot, "no_cfg.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/test/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_123456",
          },
        },
        fetchImpl: async (_u, opts) => {
          if (!opts || opts.method !== "POST") {
            return { ok: true, status: 200, text: async () => JSON.stringify(baseCtx) };
          }
          const body = JSON.parse(opts.body);
          if (body.part === "通知") {
            return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
          }
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: false,
                error: "ai_validation_failed",
                detail: TOXIC_PAYLOAD,
                violations: [`stockItems[0]:url_not_in_raw_news:${TOXIC_PAYLOAD}`],
              }),
          };
        },
        runAgyFn: async () =>
          "```json\n" +
          JSON.stringify({
            stockItems: [
              {
                cat: "個股",
                code: "2330",
                name: "台積電",
                title: "董事會核准資本預算案",
                summary: "重點摘要",
                value: "",
                url: "https://mops.twse.com.tw/mops/web/t05st01",
                src: "公開資訊觀測站",
                level: "官方",
                verify: false,
              },
            ],
          }) +
          "\n```",
      });
      assert.equal(resPost.ok, false);
      assert.equal(resPost.error, "webapp_rejected:ai_validation_failed");
      assertLogsCleanAndContainCode(
        logDirPost,
        "webapp_rejected:ai_validation_failed",
        "Web App 回傳失敗 (intel/消息摘要): error=ai_validation_failed violations=1"
      );
    }

    // =========================================================================
    // 1c. JSON.parse 失敗（分別測試 HTTP 回應 JSON.parse 與 agy 輸出 JSON.parse）
    // =========================================================================
    {
      // (i) HTTP 回應非合法 JSON（內含 TOXIC_PAYLOAD）
      const logDirHttpJson = path.join(tmpRoot, "logs-http-json-err");
      const resHttpJson = await scheduleRunner.runScheduleWithDeps("morning", {
        logDir: logDirHttpJson,
        statePath: path.join(tmpRoot, "state-http-json.json"),
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        nowFn: () => Date.parse("2026-12-03T23:30:00Z"),
        sleepFn: async () => {},
        configOpts: {
          cfgPath: path.join(tmpRoot, "no_cfg.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/test/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_123456",
          },
        },
        fetchImpl: async (_u, opts) => {
          if (opts && opts.method === "POST") {
            return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
          }
          return {
            ok: true,
            status: 200,
            text: async () => `{not_valid_json: ${TOXIC_PAYLOAD}`,
          };
        },
      });
      assert.equal(resHttpJson.ok, false);
      assert.equal(resHttpJson.error, "webapp_http_error");
      assertLogsCleanAndContainCode(logDirHttpJson, "webapp_http_error", "Invalid JSON response");

      // (ii) agy 輸出非合法 JSON（內含 TOXIC_PAYLOAD）
      const logDirAgyJson = path.join(tmpRoot, "logs-agy-json-err");
      const resAgyJson = await scheduleRunner.runScheduleWithDeps("morning", {
        logDir: logDirAgyJson,
        statePath: path.join(tmpRoot, "state-agy-json.json"),
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        nowFn: () => Date.parse("2026-12-03T23:30:00Z"),
        sleepFn: async () => {},
        configOpts: {
          cfgPath: path.join(tmpRoot, "no_cfg.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/test/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_123456",
          },
        },
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          text: async () => JSON.stringify(baseCtx),
        }),
        runAgyFn: async () => "```json\n{" + TOXIC_PAYLOAD + "}\n```",
      });
      assert.equal(resAgyJson.ok, false);
      assert.equal(resAgyJson.error, "agy_output_invalid");
      assertLogsCleanAndContainCode(logDirAgyJson, "agy_output_invalid", "agy JSON parse error");
    }

    // =========================================================================
    // 1d. agy 執行失敗（真實 execFileSync 路徑失敗 + 外來例外 foreign_error）
    // =========================================================================
    {
      // (i) execFileSync 執行非 0 退出（用假腳本輸出 TOXIC_PAYLOAD 至 stderr 並以 exit 2 結束）
      const fakeAgyScript = path.join(tmpRoot, "fake_agy_fail.sh");
      fs.writeFileSync(
        fakeAgyScript,
        `#!/bin/sh\necho '${TOXIC_PAYLOAD}' >&2\nexit 2\n`,
        { mode: 0o700 }
      );
      const logDirExec = path.join(tmpRoot, "logs-agy-exec-err");
      const resExec = await scheduleRunner.runScheduleWithDeps("morning", {
        logDir: logDirExec,
        statePath: path.join(tmpRoot, "state-agy-exec.json"),
        lockDir: tmpRoot,
        tmpDir: tmpRoot,
        agyBin: fakeAgyScript,
        nowFn: () => Date.parse("2026-12-03T23:30:00Z"),
        sleepFn: async () => {},
        configOpts: {
          cfgPath: path.join(tmpRoot, "no_cfg.json"),
          env: {
            GSHEET_WEBAPP_URL: "https://script.google.com/macros/s/test/exec",
            AI_SUMMARY_TOKEN: "valid_ai_summary_token_123456",
          },
        },
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          text: async () => JSON.stringify(baseCtx),
        }),
      });
      assert.equal(resExec.ok, false);
      assert.equal(resExec.error, "agy_output_invalid");
      assertLogsCleanAndContainCode(
        logDirExec,
        "agy_output_invalid",
        "agy exec failed: signal=none status=2"
      );

      // (ii) 非 makeCodedError 建立的外來例外 -> 只寫 foreign_error:<err.name>
      const foreignRangeErr = new RangeError(TOXIC_PAYLOAD);
      assert.equal(scheduleRunner.formatErrorDebugDetail_(foreignRangeErr), "foreign_error:RangeError");
      const badNameErr = new Error(TOXIC_PAYLOAD);
      badNameErr.name = "Bad_Name_123!";
      assert.equal(scheduleRunner.formatErrorDebugDetail_(badNameErr), "foreign_error");
    }

    // =========================================================================
    // 2. 建議 3：capAiOutputItems_ 讀 safeContext.rawNews、holdingsCodes、watchlist 前用 Array.isArray 防護
    // =========================================================================
    {
      const malformedSafeContext = {
        rawNews: "not_an_array",
        holdingsCodes: { bad: true },
        watchlist: 12345,
      };
      const items35 = Array.from({ length: 35 }, (_, i) => ({
        cat: "個股",
        code: "2330",
        name: "台積電",
        title: `標題_${i}`,
        summary: `摘要_${i}`,
        value: `v_${i}`,
        url: `https://news.example.com/${i}`,
        src: "經濟日報",
        level: "第三方",
        verify: true,
      }));
      const capRes = scheduleRunner.capAiOutputItems_(
        { stockItems: items35, themeItems: [], themeProposals: [] },
        malformedSafeContext
      );
      assert.equal(capRes.parsed.stockItems.length, 30, "非陣列 safeContext 欄位應被當成空陣列且正常截斷至 30 筆");
      assert.equal(capRes.truncated.stockItems, 5);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("s26 上市注意與處置改用證交所日期區間端點、備援 OpenAPI 占位資料不算成功、華通端到端（高風險->即將處置->處置中）與 21:00 來源異常鎖外通知（涵蓋 1~5 項）", () => {
  const s26Fixtures = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "fixtures", "s26_twse_rwd_fixtures.json"), "utf8")
  );

  // =========================================================================
  // 1. 主要來源回 3 天的上市注意 -> 全部寫入；同一份資料再跑一次 -> 0 筆新增（去重）
  // =========================================================================
  {
    const requestedUrls = [];
    const { ctx, sheetMap } = loadBackend({
      fetch: (url) => {
        requestedUrls.push(url);
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/notice")) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify(s26Fixtures.noticeRange3Days),
          };
        }
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/punish")) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify(s26Fixtures.noticeEmpty),
          };
        }
        return { getResponseCode: () => 200, getContentText: () => "[]" };
      },
    });

    const runTime = new Date("2026-12-03T19:05:00+08:00");
    const res1 = ctx.collectAttentionDisposition(runTime);
    assert.equal(res1.ok, true);
    assert.equal(res1.twseNoticeOk, true);
    assert.equal(res1.twseNoticeSource, "rwd_range");
    assert.equal(res1.added, 5, "3 天共 5 筆上市注意應全部寫入");
    assert.ok(
      requestedUrls.some((u) =>
        u.includes("https://www.twse.com.tw/rwd/zh/announcement/notice?startDate=20261127&endDate=20261203&response=json")
      ),
      "上市注意主要來源應查詢往前 6 個日曆日（共 7 天）區間"
    );
    assert.ok(
      requestedUrls.some((u) =>
        u.includes("https://www.twse.com.tw/rwd/zh/announcement/punish?startDate=20261024&endDate=20261203&response=json")
      ),
      "上市處置主要來源應查詢往前 40 個日曆日區間"
    );
    assert.ok(
      Array.from(res1.report).some((line) => line.includes("上市注意：5 筆") && line.includes("來源=rwd_range")),
      "回報字串必須記錄使用的是 rwd_range 主要來源"
    );

    const logSh = sheetMap["注意處置紀錄"];
    assert.equal(logSh.getLastRow(), 6, "表頭 1 列 + 5 筆注意資料列 = 6 列");
    const props = ctx.PropertiesService.getScriptProperties();
    assert.equal(props.getProperty("ALERT_LAST_FETCH_DATE"), "2026/12/03", "基準日應推進至 2026/12/03");

    // 同一份資料再跑一次 -> 0 筆新增（去重）
    const resDup = ctx.collectAttentionDisposition(runTime);
    assert.equal(resDup.ok, true);
    assert.equal(resDup.added, 0, "同一份資料再跑一次必須為 0 筆新增");
    assert.equal(logSh.getLastRow(), 6, "總列數維持不變");
  }

  // =========================================================================
  // 2. 主要來源回 307（重試後仍失敗）-> 改用 OpenAPI：
  //   (2a) OpenAPI 只有占位資料 -> twseNoticeOk = false、基準日不前進
  //   (2b) OpenAPI 有真實資料 -> twseNoticeOk = true、基準日前進
  // =========================================================================
  {
    let openApiMode = "placeholder";
    let rwdNoticeCalls = 0;
    const { ctx } = loadBackend({
      properties: {
        ALERT_LAST_FETCH_DATE: "2026/12/01",
      },
      fetch: (url) => {
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/notice")) {
          rwdNoticeCalls++;
          return {
            getResponseCode: () => 307,
            getContentText: () => "",
            getAllHeaders: () => ({ Location: "https://www.twse.com.tw/security_block" }),
          };
        }
        if (url.includes("openapi.twse.com.tw/v1/announcement/notice")) {
          const payload =
            openApiMode === "placeholder"
              ? s26Fixtures.openApiNoticePlaceholder
              : s26Fixtures.openApiNoticeReal;
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify(payload),
          };
        }
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/punish")) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify(s26Fixtures.noticeEmpty),
          };
        }
        return { getResponseCode: () => 200, getContentText: () => "[]" };
      },
    });

    const props = ctx.PropertiesService.getScriptProperties();

    // (2a) OpenAPI 只有占位資料 -> twseNoticeOk = false、基準日維持 2026/12/01 不前進
    const resPlaceholder = ctx.collectAttentionDisposition(new Date("2026-12-03T19:05:00+08:00"));
    assert.equal(resPlaceholder.ok, true);
    assert.equal(resPlaceholder.twseNoticeOk, false, "OpenAPI 僅回占位資料時 twseNoticeOk 必須為 false");
    assert.equal(resPlaceholder.twseNoticeSource, "openapi_placeholder_empty");
    assert.equal(
      props.getProperty("ALERT_LAST_FETCH_DATE"),
      "2026/12/01",
      "OpenAPI 僅回占位資料時基準日不得前進"
    );
    assert.ok(rwdNoticeCalls >= 3, "主要來源應先重試 3 次");
    assert.ok(
      Array.from(resPlaceholder.report).some((line) => line.includes("openapi_placeholder_empty")),
      "回報字串應記錄備援 OpenAPI 僅回占位資料"
    );

    // (2b) OpenAPI 有真實資料 -> twseNoticeOk = true、基準日前進至 2026/12/03
    openApiMode = "real";
    const resReal = ctx.collectAttentionDisposition(new Date("2026-12-03T19:10:00+08:00"));
    assert.equal(resReal.ok, true);
    assert.equal(resReal.twseNoticeOk, true, "OpenAPI 解析出至少 1 筆真實資料時 twseNoticeOk 應為 true");
    assert.equal(resReal.twseNoticeSource, "openapi_fallback");
    assert.equal(resReal.added, 1);
    assert.equal(
      props.getProperty("ALERT_LAST_FETCH_DATE"),
      "2026/12/03",
      "OpenAPI 有真實資料時基準日應前進至 2026/12/03"
    );
    assert.ok(
      Array.from(resReal.report).some((line) => line.includes("openapi_fallback")),
      "回報字串應記錄使用的是備援 OpenAPI"
    );
  }

  // =========================================================================
  // 3. 主要來源回「查無資料」的正常格式 -> 0 筆、twseNoticeOk = true
  // =========================================================================
  {
    const { ctx } = loadBackend({
      properties: {
        ALERT_LAST_FETCH_DATE: "2026/12/02",
      },
      fetch: (url) => {
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/")) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify(s26Fixtures.noticeEmpty),
          };
        }
        return { getResponseCode: () => 200, getContentText: () => "[]" };
      },
    });
    const resEmpty = ctx.collectAttentionDisposition(new Date("2026-12-03T19:05:00+08:00"));
    assert.equal(resEmpty.ok, true);
    assert.equal(resEmpty.added, 0);
    assert.equal(resEmpty.twseNoticeOk, true, "主要來源回查無資料的正常格式時 twseNoticeOk 應為 true");
    assert.equal(resEmpty.twseNoticeSource, "rwd_range");
    assert.equal(
      ctx.PropertiesService.getScriptProperties().getProperty("ALERT_LAST_FETCH_DATE"),
      "2026/12/03",
      "主要來源正常回應 0 筆時基準日仍應推進"
    );
  }

  // =========================================================================
  // 4. 華通 (2313) 情境端到端：
  //   - Step A (12/02 晚上)：12/01、12/02 第一款注意 -> 狀態為 high，原因含「最快再被注意 1 天即達處置條件」
  //   - Step B (12/03 晚上)：12/03 再一次注意，加上同日公告、12/04 起的處置 -> 狀態為 disposed，標籤「即將處置」
  //   - Step C (12/04 重算)：狀態為 disposed，標籤「處置中」
  // =========================================================================
  {
    let currentStep = "1202";
    const notice1201_1202 = Object.assign({}, s26Fixtures.noticeRange3Days, {
      data: s26Fixtures.noticeRange3Days.data.filter((r) => r[1] === "2313" && (r[5] === "115.12.01" || r[5] === "115.12.02")),
      count: 2,
      total: 2,
    });
    const notice1201_1203 = Object.assign({}, s26Fixtures.noticeRange3Days, {
      data: s26Fixtures.noticeRange3Days.data.filter((r) => r[1] === "2313"),
      count: 3,
      total: 3,
    });
    const punish1203 = Object.assign({}, s26Fixtures.punishRange, {
      data: s26Fixtures.punishRange.data.filter((r) => r[2] === "2313"),
      count: 1,
      total: 1,
    });

    const { ctx, sheetMap } = loadBackend({
      fetch: (url) => {
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/notice")) {
          const payload = currentStep === "1202" ? notice1201_1202 : notice1201_1203;
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(payload) };
        }
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/punish")) {
          const payload = currentStep === "1202" ? s26Fixtures.noticeEmpty : punish1203;
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(payload) };
        }
        return { getResponseCode: () => 200, getContentText: () => "[]" };
      },
    });

    const ss = ctx.SpreadsheetApp.getActiveSpreadsheet();

    // Step A: 2026/12/02 19:00 執行
    currentStep = "1202";
    const res1202 = ctx.collectAttentionDisposition(new Date("2026-12-02T19:05:00+08:00"));
    assert.equal(res1202.ok, true);
    assert.equal(res1202.added, 2);
    const alert1202 = ctx.readAlertStatus_(ss, [{ code: "2313", name: "華通" }]);
    assert.ok(alert1202 && alert1202.items["2313"], "12/02 晚上應產出 2313 華通的風險狀態");
    assert.equal(alert1202.items["2313"].level, "high", "12/01、12/02 連續 2 天第一款注意，12/02 晚上狀態應為 high");
    assert.equal(alert1202.items["2313"].label, "高風險");
    assert.ok(
      alert1202.items["2313"].reasons.some((r) => r.includes("最快再被注意 1 天即達處置條件")),
      `原因必須含『最快再被注意 1 天即達處置條件』(實際: ${alert1202.items["2313"].reasons.join(" | ")})`
    );

    // Step B: 2026/12/03 19:00 執行（12/03 再一次注意 + 同日公告 12/04~12/10 處置）
    currentStep = "1203";
    const res1203 = ctx.collectAttentionDisposition(new Date("2026-12-03T19:05:00+08:00"));
    assert.equal(res1203.ok, true);
    assert.equal(res1203.added, 2, "新增 12/03 注意 1 筆 + 12/03 處置 1 筆 = 2 筆");
    // 鎖定 ALERT_STATUS_DAY 為 2026/12/03 讀取 12/03 當晚狀態
    ctx.PropertiesService.getScriptProperties().setProperty("ALERT_STATUS_DAY", ctx.alertTodayKey_());
    const statusRows1203 = sheetMap["注意處置狀態"].getRange(2, 1, 1, 15).getValues()[0];
    assert.equal(ctx.normalizeCode_(statusRows1203[0]), "2313");
    assert.equal(String(statusRows1203[3]), "disposed", "12/03 晚上狀態應為 disposed");
    assert.equal(String(statusRows1203[4]), "即將處置", "處置起日 2026/12/04 > 2026/12/03，標籤必須為『即將處置』");

    // Step C: 2026/12/04 重算 -> 標籤變為「處置中」
    const recompute1204 = ctx.alertRecomputeStatus_(ss, "2026/12/04");
    assert.equal(recompute1204.ok, true);
    const statusRows1204 = sheetMap["注意處置狀態"].getRange(2, 1, 1, 15).getValues()[0];
    assert.equal(String(statusRows1204[3]), "disposed");
    assert.equal(String(statusRows1204[4]), "處置中", "12/04 起進入處置期間，重算後標籤必須為『處置中』");
  }

  // =========================================================================
  // 5. 來源異常通知：
  //   - 19:00 那次不寫通知
  //   - 21:00 那次來源失敗 -> 寫 (a) 【通知】注意處置：上市注意資料抓取失敗（yyyy/MM/dd）
  //   - 連續 2 個交易日 0 筆 -> 寫 (b) 【通知】注意處置：上市注意連續 2 個交易日 0 筆，請確認資料來源
  //   - 通知在鎖放開之後才寫：mock 的鎖記錄證明寫通知時沒有巢狀持鎖
  // =========================================================================
  {
    let lockDepth = 0;
    let maxLockDepth = 0;
    const lockDepthOnWriteIntel = [];
    let noticeShouldFail = true;

    const { ctx, sheetMap } = loadBackend({
      fetch: (url) => {
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/notice")) {
          if (noticeShouldFail) {
            return { getResponseCode: () => 503, getContentText: () => "Service Unavailable" };
          }
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify(s26Fixtures.noticeEmpty),
          };
        }
        if (url.includes("openapi.twse.com.tw/v1/announcement/notice")) {
          // 備援 OpenAPI 只回占位資料 -> 視為失敗 (twseNoticeOk = false)
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify(s26Fixtures.openApiNoticePlaceholder),
          };
        }
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/punish")) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify(s26Fixtures.noticeEmpty),
          };
        }
        return { getResponseCode: () => 200, getContentText: () => "[]" };
      },
    });

    // 非重入 mock 鎖 + 深度追蹤
    ctx.LockService.getScriptLock = () => ({
      tryLock: () => {
        lockDepth++;
        if (lockDepth > maxLockDepth) maxLockDepth = lockDepth;
        if (lockDepth > 1) return false;
        return true;
      },
      releaseLock: () => {
        lockDepth = Math.max(0, lockDepth - 1);
      },
    });

    const origWriteIntelPart = ctx.writeIntelPart_;
    const capturedNoticeItems = [];
    ctx.writeIntelPart_ = function (part, date, session, items, podcastEp, opts) {
      lockDepthOnWriteIntel.push(lockDepth);
      if (part === "通知" && Array.isArray(items)) {
        items.forEach((it) => capturedNoticeItems.push(it));
      }
      return origWriteIntelPart(part, date, session, items, podcastEp, opts);
    };

    // (5a) 19:00 那次執行：即使來源失敗且近 2 日 0 筆，也不寫通知
    const res1900 = ctx.collectAttentionDisposition(new Date("2026-12-03T19:05:00+08:00"));
    assert.equal(res1900.ok, true);
    assert.equal(res1900.twseNoticeOk, false);
    assert.equal(capturedNoticeItems.length, 0, "19:00 執行不得寫入任何來源異常通知");
    assert.equal(sheetMap["每日情報"], undefined);

    // (5b) 21:00 那次執行（來源失敗 + 最近 2 個交易日 12/02、12/03 上市注意都是 0 筆）-> 同時觸發 (a) 與 (b)
    const res2100 = ctx.collectAttentionDisposition(new Date("2026-12-03T21:05:00+08:00"));
    assert.equal(res2100.ok, true);
    assert.equal(res2100.twseNoticeOk, false);
    assert.equal(capturedNoticeItems.length, 2, "21:00 來源失敗且連續 2 交易日 0 筆時應寫入 (a) 與 (b) 兩則通知");
    assert.equal(
      capturedNoticeItems[0].title,
      "【通知】注意處置：上市注意資料抓取失敗（2026/12/03）",
      "(a) 標題必須完全符合規格"
    );
    assert.equal(capturedNoticeItems[0].cat, "待查證");
    assert.equal(capturedNoticeItems[0].url, "");
    assert.equal(
      capturedNoticeItems[1].title,
      "【通知】注意處置：上市注意連續 2 個交易日 0 筆，請確認資料來源",
      "(b) 標題必須完全符合規格"
    );
    assert.ok(capturedNoticeItems[1].summary.includes("2026/12/02") && capturedNoticeItems[1].summary.includes("2026/12/03"));

    // 驗證鎖已放開後才寫通知（無巢狀持鎖）
    assert.deepEqual(lockDepthOnWriteIntel, [0], "呼叫 writeIntelPart_ 時全域鎖必須已經放開 (lockDepth === 0)");
    assert.equal(maxLockDepth, 1, "全程最大持鎖深度必須為 1，證明無任何巢狀持鎖");
    assert.equal(lockDepth, 0);

    // (5c) 21:00 來源成功但回傳 0 筆（且前一日也 0 筆）-> 不寫 (a)，只寫 (b)
    capturedNoticeItems.length = 0;
    noticeShouldFail = false;
    const res2100EmptyOk = ctx.collectAttentionDisposition(new Date("2026-12-04T21:05:00+08:00"));
    assert.equal(res2100EmptyOk.ok, true);
    assert.equal(res2100EmptyOk.twseNoticeOk, true);
    assert.equal(capturedNoticeItems.length, 1, "來源成功但連續 2 個交易日 0 筆時，只寫 (b)");
    assert.equal(
      capturedNoticeItems[0].title,
      "【通知】注意處置：上市注意連續 2 個交易日 0 筆，請確認資料來源"
    );
  }
});

test("s26b 修正驗證：主要來源格式驗證白名單（6 種情境走備援與基準日推進檢查）、主要來源 followRedirects:false 不自動轉址且不發第 4 次診斷請求、backfill 選項不變、normalizeCode_ 先 trim 再去單引號", () => {
  const s26Fixtures = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "fixtures", "s26_twse_rwd_fixtures.json"), "utf8")
  );

  // =========================================================================
  // 1. 主要來源格式驗證白名單（6 種情境）：每種情況皆驗證是否走備援，以及基準日有無前進
  // =========================================================================
  {
    const runNoticeScenario = (rwdNoticePayload, openApiNoticePayload) => {
      let openApiCalled = false;
      const { ctx } = loadBackend({
        properties: {
          ALERT_LAST_FETCH_DATE: "2026/12/01",
        },
        fetch: (url) => {
          if (url.includes("www.twse.com.tw/rwd/zh/announcement/notice")) {
            return {
              getResponseCode: () => 200,
              getContentText: () => JSON.stringify(rwdNoticePayload),
            };
          }
          if (url.includes("openapi.twse.com.tw/v1/announcement/notice")) {
            openApiCalled = true;
            return {
              getResponseCode: () => 200,
              getContentText: () => JSON.stringify(openApiNoticePayload),
            };
          }
          if (url.includes("www.twse.com.tw/rwd/zh/announcement/punish")) {
            return {
              getResponseCode: () => 200,
              getContentText: () => JSON.stringify(s26Fixtures.noticeEmpty),
            };
          }
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        },
      });
      const res = ctx.collectAttentionDisposition(new Date("2026-12-03T19:05:00+08:00"));
      const anchor = ctx.PropertiesService.getScriptProperties().getProperty("ALERT_LAST_FETCH_DATE");
      return { res, openApiCalled, anchor, ctx };
    };

    // (1a) stat 為「系統錯誤：查無資料庫連線」（包含「查無資料」字樣但非白名單完全相等） -> 必須走備援！
    {
      const badStatPayload = {
        stat: "系統錯誤：查無資料庫連線",
        fields: ["編號", "證券代號", "證券名稱", "累計次數", "注意交易資訊", "日期", "收盤價", "本益比"],
        data: [],
      };
      // 備援回占位 -> 不推進基準日
      const r1 = runNoticeScenario(badStatPayload, s26Fixtures.openApiNoticePlaceholder);
      assert.equal(r1.openApiCalled, true, "stat 為『系統錯誤：查無資料庫連線』必須走備援 OpenAPI");
      assert.equal(r1.res.twseNoticeOk, false);
      assert.equal(r1.anchor, "2026/12/01", "備援僅回占位資料時基準日不得前進");

      // 備援回真實資料 -> 推進基準日
      const r1Real = runNoticeScenario(badStatPayload, s26Fixtures.openApiNoticeReal);
      assert.equal(r1Real.openApiCalled, true);
      assert.equal(r1Real.res.twseNoticeOk, true);
      assert.equal(r1Real.anchor, "2026/12/03", "備援有真實資料時基準日前進");
    }

    // (1b) 缺 stat -> 必須走備援！
    {
      const missingStatPayload = {
        fields: ["編號", "證券代號", "證券名稱", "累計次數", "注意交易資訊", "日期", "收盤價", "本益比"],
        data: [],
      };
      const r2 = runNoticeScenario(missingStatPayload, s26Fixtures.openApiNoticePlaceholder);
      assert.equal(r2.openApiCalled, true, "缺 stat 時必須走備援 OpenAPI");
      assert.equal(r2.res.twseNoticeOk, false);
      assert.equal(r2.anchor, "2026/12/01", "基準日不前進");
    }

    // (1c) 欄位名稱錯誤（缺必要欄位，如缺少『注意交易資訊』或處置缺少『處置起迄時間』） -> 必須走備援！
    {
      const wrongFieldsPayload = {
        stat: "OK",
        fields: ["編號", "證券代號", "證券名稱", "日期"], // 缺少「注意交易資訊」
        data: [],
      };
      const r3 = runNoticeScenario(wrongFieldsPayload, s26Fixtures.openApiNoticePlaceholder);
      assert.equal(r3.openApiCalled, true, "欄位名稱缺少必要欄位時必須走備援 OpenAPI");
      assert.equal(r3.res.twseNoticeOk, false);
      assert.equal(r3.anchor, "2026/12/01", "基準日不前進");
      assert.equal(
        r3.ctx.alertIsValidTwseWebJson_(
          { stat: "OK", fields: ["編號", "公布日期", "證券代號", "證券名稱"], data: [] },
          "punish"
        ),
        false,
        "處置缺少『處置起迄時間』時應判定為不合法"
      );
      assert.equal(
        r3.ctx.alertIsValidTwseWebJson_(
          { stat: "OK", fields: ["編號", "公布日期", "證券代號", "證券名稱", "處置起迄時間"], data: [] },
          "punish"
        ),
        true,
        "處置包含 4 個必要欄位時應判定為合法"
      );
    }

    // (1d) stat === "OK" 且欄位正確，但 data 非空卻只有占位或不合法的列（代號空或日期無法解析） -> 視為格式錯誤走備援！
    {
      const invalidRowsPayload = {
        stat: "OK",
        fields: ["編號", "證券代號", "證券名稱", "累計次數", "注意交易資訊", "日期", "收盤價", "本益比"],
        data: [
          [1, "", "", "", "", "", "", ""], // 空代號占位列
          [2, "2313", "華通", "1", "第一款", "INVALID_DATE", "235.50", "38.99"], // 日期無法解析
        ],
      };
      const r4 = runNoticeScenario(invalidRowsPayload, s26Fixtures.openApiNoticePlaceholder);
      assert.equal(r4.openApiCalled, true, "data 非空但解析出 0 筆有效資料時，必須視為格式錯誤走備援");
      assert.equal(r4.res.twseNoticeOk, false);
      assert.equal(r4.anchor, "2026/12/01", "備援僅回占位時基準日不前進");

      const r4Real = runNoticeScenario(invalidRowsPayload, s26Fixtures.openApiNoticeReal);
      assert.equal(r4Real.openApiCalled, true);
      assert.equal(r4Real.res.twseNoticeOk, true);
      assert.equal(r4Real.anchor, "2026/12/03", "備援回真實資料時基準日前進");
    }

    // (1e) 合法的空陣列（stat === "OK"、必要欄位齊全、data: []） -> 不走備援、基準日前進！
    {
      const r5 = runNoticeScenario(s26Fixtures.noticeEmpty, s26Fixtures.openApiNoticePlaceholder);
      assert.equal(r5.openApiCalled, false, "合法的空陣列代表查無資料，不得走備援 OpenAPI");
      assert.equal(r5.res.twseNoticeOk, true);
      assert.equal(r5.res.added, 0);
      assert.equal(r5.anchor, "2026/12/03", "合法查無資料時基準日應前進");
    }

    // (1f) 白名單中的查無資料訊息（stat 完全等於 "很抱歉，沒有符合條件的資料!" 或 "查無資料"） -> 不走備援、基準日前進！
    {
      const r6a = runNoticeScenario(
        { stat: "很抱歉，沒有符合條件的資料!" },
        s26Fixtures.openApiNoticePlaceholder
      );
      assert.equal(r6a.openApiCalled, false, "白名單查無資料訊息不得走備援");
      assert.equal(r6a.res.twseNoticeOk, true);
      assert.equal(r6a.anchor, "2026/12/03", "基準日應前進");

      const r6b = runNoticeScenario({ stat: "查無資料" }, s26Fixtures.openApiNoticePlaceholder);
      assert.equal(r6b.openApiCalled, false, "白名單查無資料訊息不得走備援");
      assert.equal(r6b.res.twseNoticeOk, true);
      assert.equal(r6b.anchor, "2026/12/03", "基準日應前進");
    }
  }

  // =========================================================================
  // 2. 主要來源不自動跟隨轉址：
  //   - 主要來源（上市注意、上市處置）每次請求都帶 followRedirects: false
  //   - 307 時退避重試 3 次後走備援，不發第 4 次診斷請求，且絕不請求 Location 指向的網址
  //   - backfillAttentionDisposition 的請求選項維持不變（不帶 followRedirects: false）
  // =========================================================================
  {
    const fetchLog = [];
    const sleepCalls = [];
    const BLOCK_REDIRECT_URL = "https://www.twse.com.tw/security_challenge_page";

    const { ctx, logs } = loadBackend({
      fetch: (url, opt) => {
        fetchLog.push({ url, opt: Object.assign({}, opt || {}) });
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/notice")) {
          return {
            getResponseCode: () => 307,
            getContentText: () => "",
            getAllHeaders: () => ({ Location: BLOCK_REDIRECT_URL }),
          };
        }
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/punish")) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify(s26Fixtures.punishRange),
          };
        }
        if (url.includes("openapi.twse.com.tw/v1/announcement/notice")) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify(s26Fixtures.openApiNoticeReal),
          };
        }
        return { getResponseCode: () => 200, getContentText: () => "[]" };
      },
    });
    ctx.Utilities.sleep = (ms) => {
      sleepCalls.push(ms);
    };

    const resRedirect = ctx.collectAttentionDisposition(new Date("2026-12-03T19:05:00+08:00"));
    assert.equal(resRedirect.ok, true);
    assert.equal(resRedirect.twseNoticeOk, true);
    assert.equal(resRedirect.twseNoticeSource, "openapi_fallback");

    const noticeRwdCalls = fetchLog.filter((c) => c.url.includes("www.twse.com.tw/rwd/zh/announcement/notice"));
    const punishRwdCalls = fetchLog.filter((c) => c.url.includes("www.twse.com.tw/rwd/zh/announcement/punish"));
    assert.equal(
      noticeRwdCalls.length,
      3,
      "傳入 followRedirects:false 時，307 應只重試 3 次，不再發第 4 次額外轉址診斷請求"
    );
    assert.equal(punishRwdCalls.length, 1);
    assert.ok(
      noticeRwdCalls.every((c) => c.opt.followRedirects === false),
      "上市注意主要來源每次請求都必須帶 followRedirects: false"
    );
    assert.ok(
      punishRwdCalls.every((c) => c.opt.followRedirects === false),
      "上市處置主要來源每次請求都必須帶 followRedirects: false"
    );
    assert.deepEqual(sleepCalls, [1500, 3000], "307 重試退避應為 1500ms、3000ms");
    assert.ok(
      !fetchLog.some((c) => c.url.includes("security_challenge_page")),
      "絕不可訪問 Location 指向的轉址網址"
    );
    assert.ok(
      logs.some((l) => l.includes("redirect→" + BLOCK_REDIRECT_URL)),
      "轉址 Location 診斷資訊應直接從回應標頭取得並只記到日誌"
    );

    // 驗證 backfillAttentionDisposition 的請求選項維持不變（預設不傳 followRedirects: false）
    fetchLog.length = 0;
    const { ctx: ctxBackfill } = loadBackend({
      fetch: (url, opt) => {
        fetchLog.push({ url, opt: Object.assign({}, opt || {}) });
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/notice")) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(s26Fixtures.noticeEmpty) };
        }
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/punish")) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(s26Fixtures.noticeEmpty) };
        }
        return { getResponseCode: () => 200, getContentText: () => "[]" };
      },
    });
    ctxBackfill.backfillAttentionDisposition(5);
    const backfillRwdCalls = fetchLog.filter((c) => c.url.includes("www.twse.com.tw/rwd/zh/announcement/"));
    assert.ok(backfillRwdCalls.length >= 2);
    assert.ok(
      backfillRwdCalls.every((c) => c.opt.followRedirects === undefined),
      "backfillAttentionDisposition 的請求選項維持不變（不傳 followRedirects）"
    );
  }

  // =========================================================================
  // 3. 建議 1：normalizeCode_ 先 trim 再去開頭單引號
  // =========================================================================
  {
    const { ctx } = loadBackend();
    assert.equal(ctx.normalizeCode_("  '2313  "), "2313", "先 trim 再去開頭單引號");
    assert.equal(ctx.normalizeCode_(" '00881 "), "00881", "含空白與單引號的 ETF 代號應保留前導 0");
    assert.equal(ctx.normalizeCode_(" ''2330.0 "), "2330");
  }
});

test("s26c 修正驗證：alertParseTwseWeb_ 恢復 HEAD 原狀、alertIsRealDateKey_ 真實日曆日期與閏年驗證、每日主要來源逐列嚴格檢查（任何一列不合格即整份走備援且日誌只記原因代碼）", () => {
  const s26Fixtures = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "fixtures", "s26_twse_rwd_fixtures.json"), "utf8")
  );
  const { ctx } = loadBackend();

  // =========================================================================
  // 1. alertParseTwseWeb_ 恢復 HEAD 行為：日期解析失敗時退回 today
  // =========================================================================
  {
    const rows = ctx.alertParseTwseWeb_(
      {
        fields: ["編號", "證券代號", "證券名稱", "注意交易資訊", "日期"],
        data: [[1, "2313", "華通", "第一款", "無法解析的日期"]],
      },
      "注意",
      "2026/12/03"
    );
    assert.equal(rows.length, 1, "alertParseTwseWeb_ 本身在日期解析失敗時應恢復退回 today");
    assert.equal(rows[0].date, "2026/12/03");
  }

  // =========================================================================
  // 2. alertIsRealDateKey_ 日曆驗證（115/99/99、115/02/30、2028/02/29 閏年合法等）
  // =========================================================================
  {
    assert.equal(ctx.alertIsRealDateKey_(ctx.alertDate_("115/99/99")), false, "115/99/99 非真實日曆日期");
    assert.equal(ctx.alertIsRealDateKey_(ctx.alertDate_("115/02/30")), false, "115/02/30 (2026/02/30) 非真實日曆日期");
    assert.equal(ctx.alertIsRealDateKey_("2026/02/29"), false, "2026 非閏年，2 月 29 日不合法");
    assert.equal(ctx.alertIsRealDateKey_("2028/02/29"), true, "2028 為閏年，2 月 29 日合法");
    assert.equal(ctx.alertIsRealDateKey_(ctx.alertDate_("117.02.29")), true, "民國 117 年 (2028) 2 月 29 日合法");
    assert.equal(ctx.alertIsRealDateKey_("2100/02/29"), false, "2100 非閏年，2 月 29 日不合法");
    assert.equal(ctx.alertIsRealDateKey_("1999/12/31"), false, "小於 2000 年不合法");
    assert.equal(ctx.alertIsRealDateKey_("2101/01/01"), false, "大於 2100 年不合法");
  }

  // =========================================================================
  // 3. 每日主要來源逐列嚴格檢查：
  //   - 115/99/99 -> invalid_date 走備援
  //   - 115/02/30 -> invalid_date 走備援
  //   - 2028/02/29 (閏年) 在區間內 -> 合法成功
  //   - 區間外的日期 -> date_out_of_range 走備援
  //   - 處置起迄時間無效 -> invalid_disposition_period 走備援
  //   - 合法與不合法混合 -> 整份走備援、基準日不前進（備援僅回占位），日誌只記第一個不合格的原因代碼、不含原文
  //   - 全部合法 -> 成功
  // =========================================================================
  {
    const noticeFields = ["編號", "證券代號", "證券名稱", "累計次數", "注意交易資訊", "日期", "收盤價", "本益比"];
    const punishFields = [
      "編號", "公布日期", "證券代號", "證券名稱", "累計",
      "處置條件", "處置起迄時間", "處置措施", "處置內容", "備註",
    ];

    // 直接測試 alertValidateTwseWebRows_ 各項原因代碼
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(
          ctx.alertValidateTwseWebRows_(
            { stat: "OK", fields: noticeFields, data: [[1, "2313", "華通", "1", "第一款", "115/99/99", "235", "38"]] },
            "notice",
            "2026/11/27",
            "2026/12/03"
          )
        )
      ),
      { ok: false, reason: "invalid_date" }
    );
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(
          ctx.alertValidateTwseWebRows_(
            { stat: "OK", fields: noticeFields, data: [[1, "2313", "華通", "1", "第一款", "115/02/30", "235", "38"]] },
            "notice",
            "2026/02/24",
            "2026/03/02"
          )
        )
      ),
      { ok: false, reason: "invalid_date" }
    );
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(
          ctx.alertValidateTwseWebRows_(
            { stat: "OK", fields: noticeFields, data: [[1, "2313", "華通", "1", "第一款", "117.02.29", "235", "38"]] },
            "notice",
            "2028/02/24",
            "2028/03/01"
          )
        )
      ),
      { ok: true, reason: "" },
      "2028 年 2 月 29 日（閏年）落在區間內應通過驗證"
    );
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(
          ctx.alertValidateTwseWebRows_(
            { stat: "OK", fields: noticeFields, data: [[1, "2313", "華通", "1", "第一款", "115.11.20", "235", "38"]] },
            "notice",
            "2026/11/27",
            "2026/12/03"
          )
        )
      ),
      { ok: false, reason: "date_out_of_range" },
      "早於 startDate 的區間外日期應判定為 date_out_of_range"
    );
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(
          ctx.alertValidateTwseWebRows_(
            { stat: "OK", fields: noticeFields, data: [[1, "2313", "華通", "1", "第一款", "115.12.05", "235", "38"]] },
            "notice",
            "2026/11/27",
            "2026/12/03"
          )
        )
      ),
      { ok: false, reason: "date_out_of_range" },
      "晚於 endDate 的區間外日期應判定為 date_out_of_range"
    );
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(
          ctx.alertValidateTwseWebRows_(
            {
              stat: "OK",
              fields: punishFields,
              data: [[1, "115/12/03", "2313", "華通", 1, "連續三次", "115/02/30～115/12/10", "第一次處置", "", ""]],
            },
            "punish",
            "2026/10/24",
            "2026/12/03"
          )
        )
      ),
      { ok: false, reason: "invalid_disposition_period" },
      "處置起迄時間含無效日期時應判定為 invalid_disposition_period"
    );

    // 端到端驗證「合法與不合法混合」-> 整份走備援、基準日不前進、日誌只記第一個原因代碼且不記原文
    let openApiNoticeCalls = 0;
    let openApiPunishCalls = 0;
    const SENSITIVE_BAD_CELL = "115/99/99_RAW_SECRET_CELL_TEXT";
    const mixedNoticePayload = {
      stat: "OK",
      fields: noticeFields,
      data: [
        // 第 1 列完全合法
        [1, "2313", "華通", "1", "第一款", "115.12.02", "226.00", "37.42"],
        // 第 2 列日期不合法 (含敏感原文)
        [2, "2485", "兆赫", "1", "第一款", SENSITIVE_BAD_CELL, "28.50", "-----"],
        // 第 3 列代號為空
        [3, "", "空代號", "1", "第一款", "115.12.03", "10.00", "10.00"],
      ],
    };
    const mixedPunishPayload = {
      stat: "OK",
      fields: punishFields,
      data: [
        [1, "115/12/03", "2313", "華通", 1, "連續三次", "115/12/04～115/12/10", "第一次處置", "", ""],
        [2, "115/12/03", "2485", "兆赫", 1, "連續三次", "115/12/04～115/02/30", "第一次處置", "", ""],
      ],
    };

    const { ctx: ctxMix, sheetMap: smMix, logs: mixLogs } = loadBackend({
      properties: {
        ALERT_LAST_FETCH_DATE: "2026/12/01",
      },
      fetch: (url) => {
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/notice")) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(mixedNoticePayload) };
        }
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/punish")) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(mixedPunishPayload) };
        }
        if (url.includes("openapi.twse.com.tw/v1/announcement/notice")) {
          openApiNoticeCalls++;
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(s26Fixtures.openApiNoticePlaceholder) };
        }
        if (url.includes("openapi.twse.com.tw/v1/announcement/punish")) {
          openApiPunishCalls++;
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        return { getResponseCode: () => 200, getContentText: () => "[]" };
      },
    });

    const resMix = ctxMix.collectAttentionDisposition(new Date("2026-12-03T19:05:00+08:00"));
    assert.equal(resMix.ok, true);
    assert.equal(openApiNoticeCalls, 1, "合法與不合法混合時，上市注意整份必須走備援 OpenAPI");
    assert.equal(openApiPunishCalls, 1, "處置起迄無效與合法混合時，上市處置整份必須走備援 OpenAPI");
    assert.equal(resMix.twseNoticeOk, false, "備援僅回占位時 twseNoticeOk 為 false");
    assert.equal(resMix.added, 0, "主要來源整份作廢走備援後，主要來源中合法的第 1 列也不得寫入");
    assert.equal(
      ctxMix.PropertiesService.getScriptProperties().getProperty("ALERT_LAST_FETCH_DATE"),
      "2026/12/01",
      "基準日不得前進"
    );
    assert.ok(
      mixLogs.some((l) => l.includes("(notice): reason=invalid_date")),
      "日誌應記錄第一個不合格的原因代碼 invalid_date"
    );
    assert.ok(
      mixLogs.some((l) => l.includes("(punish): reason=invalid_disposition_period")),
      "日誌應記錄處置第一個不合格的原因代碼 invalid_disposition_period"
    );
    assert.ok(
      mixLogs.every((l) => !l.includes("RAW_SECRET_CELL_TEXT")),
      "日誌不得包含不合格儲存格的原文"
    );

    // 全部合法 -> 成功（不走備援、基準日前進）
    let openApiCalledWhenValid = false;
    const { ctx: ctxAllValid } = loadBackend({
      properties: {
        ALERT_LAST_FETCH_DATE: "2026/12/01",
      },
      fetch: (url) => {
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/notice")) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(s26Fixtures.noticeRange3Days) };
        }
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/punish")) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(s26Fixtures.punishRange) };
        }
        if (url.includes("openapi.twse.com.tw/v1/announcement/notice") || url.includes("openapi.twse.com.tw/v1/announcement/punish")) {
          openApiCalledWhenValid = true;
        }
        return { getResponseCode: () => 200, getContentText: () => "[]" };
      },
    });
    const resAllValid = ctxAllValid.collectAttentionDisposition(new Date("2026-12-03T19:05:00+08:00"));
    assert.equal(resAllValid.ok, true);
    assert.equal(resAllValid.twseNoticeOk, true);
    assert.equal(openApiCalledWhenValid, false, "全部合法時不得走備援 OpenAPI");
    assert.equal(resAllValid.added, 7, "5 筆注意 + 2 筆處置 = 7 筆全部成功寫入");
    assert.equal(
      ctxAllValid.PropertiesService.getScriptProperties().getProperty("ALERT_LAST_FETCH_DATE"),
      "2026/12/03",
      "全部合法時基準日前進至 2026/12/03"
    );
  }
});

test("s26d 上市處置主要來源：公布日可早於查詢起日（處置迄 >= fromKey 合法走 rwd_range、處置迄 < fromKey 或公布日 > toKey 為 date_out_of_range 走備援、混合華通兩列成功解析、注意仍維持原區間規則）", () => {
  const s26Fixtures = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "fixtures", "s26_twse_rwd_fixtures.json"), "utf8")
  );
  const { ctx } = loadBackend();
  const punishFields = [
    "編號", "公布日期", "證券代號", "證券名稱", "累計",
    "處置條件", "處置起迄時間", "處置措施", "處置內容", "備註",
  ];
  const noticeFields = ["編號", "證券代號", "證券名稱", "累計次數", "注意交易資訊", "日期", "收盤價", "本益比"];

  // 查詢區間：today = 2026/12/04 -> punish fromKey = 2026/10/25, toKey = 2026/12/04
  const fromKey = "2026/10/25";
  const toKey = "2026/12/04";

  // 1. 處置：公布日期早於起日 (115/10/19 = 2026/10/19 < 2026/10/25)，但處置迄 >= fromKey (115/10/20～115/10/27，迄 2026/10/27 >= 2026/10/25) -> 合法！
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        ctx.alertValidateTwseWebRows_(
          {
            stat: "OK",
            fields: punishFields,
            data: [[1, "115/10/19", "2485", "兆赫", 1, "連續三次", "115/10/20～115/10/27", "第一次處置", "", ""]],
          },
          "punish",
          fromKey,
          toKey
        )
      )
    ),
    { ok: true, reason: "" },
    "公布日 115/10/19 早於起日 2026/10/25，但處置迄 2026/10/27 >= 2026/10/25 應判定為合法"
  );

  // 2. 處置：公布日期早於起日 (115/10/10)，而且處置迄 < fromKey (115/10/13～115/10/24，迄 2026/10/24 < 2026/10/25) -> date_out_of_range
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        ctx.alertValidateTwseWebRows_(
          {
            stat: "OK",
            fields: punishFields,
            data: [[1, "115/10/10", "2485", "兆赫", 1, "連續三次", "115/10/13～115/10/24", "第一次處置", "", ""]],
          },
          "punish",
          fromKey,
          toKey
        )
      )
    ),
    { ok: false, reason: "date_out_of_range" },
    "公布日與處置迄皆早於 fromKey 時應判定為 date_out_of_range"
  );

  // 3. 處置：公布日期 > toKey (115/12/05 > 2026/12/04) -> date_out_of_range
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        ctx.alertValidateTwseWebRows_(
          {
            stat: "OK",
            fields: punishFields,
            data: [[1, "115/12/05", "2313", "華通", 1, "連續三次", "115/12/08～115/12/14", "第一次處置", "", ""]],
          },
          "punish",
          fromKey,
          toKey
        )
      )
    ),
    { ok: false, reason: "date_out_of_range" },
    "處置公布日期 > toKey 時應判定為 date_out_of_range"
  );

  // 4. 注意：早於起日的列仍然是 date_out_of_range（確認注意的規則沒有被一起放寬）
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        ctx.alertValidateTwseWebRows_(
          {
            stat: "OK",
            fields: noticeFields,
            data: [[1, "2313", "華通", "1", "第一款", "115.11.27", "220.00", "36.00"]],
          },
          "notice",
          "2026/11/28",
          "2026/12/04"
        )
      )
    ),
    { ok: false, reason: "date_out_of_range" },
    "注意（notice）早於起日仍必須判定為 date_out_of_range"
  );

  // 5. 端到端驗證：(a) 處置迄 < fromKey 時走備援；(b) 混合合法舊列 (115/10/19, 115/10/20～115/10/27) 與華通 (115/12/03, 115/12/04～115/12/10) -> 整份走 rwd_range 成功，兩列都解析出來
  {
    let punishMode = "too_old";
    let openApiPunishCalled = 0;

    const { ctx: ctxE2e, sheetMap: smE2e } = loadBackend({
      fetch: (url) => {
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/notice")) {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(s26Fixtures.noticeEmpty) };
        }
        if (url.includes("www.twse.com.tw/rwd/zh/announcement/punish")) {
          if (punishMode === "too_old") {
            return {
              getResponseCode: () => 200,
              getContentText: () =>
                JSON.stringify({
                  stat: "OK",
                  fields: punishFields,
                  data: [[1, "115/10/10", "2485", "兆赫", 1, "連續三次", "115/10/13～115/10/24", "第一次處置", "", ""]],
                }),
            };
          }
          return {
            getResponseCode: () => 200,
            getContentText: () =>
              JSON.stringify({
                stat: "OK",
                fields: punishFields,
                data: [
                  [1, "115/10/19", "2485", "兆赫", 1, "連續三次", "115/10/20～115/10/27", "第一次處置", "", ""],
                  [2, "115/12/03", "2313", "華通", 1, "連續三次", "115/12/04～115/12/10", "第一次處置", "", ""],
                ],
              }),
          };
        }
        if (url.includes("openapi.twse.com.tw/v1/announcement/punish")) {
          openApiPunishCalled++;
          return { getResponseCode: () => 200, getContentText: () => "[]" };
        }
        return { getResponseCode: () => 200, getContentText: () => "[]" };
      },
    });

    // (5a) 處置公布日與處置迄皆 < fromKey -> 走備援 OpenAPI
    const resTooOld = ctxE2e.collectAttentionDisposition(new Date("2026-12-04T19:05:00+08:00"));
    assert.equal(resTooOld.ok, true);
    assert.equal(openApiPunishCalled, 1, "處置公布日與處置迄皆早於起日（2026/10/25）時應走備援 OpenAPI");
    assert.equal(resTooOld.added, 0);

    // (5b) 混合合法舊列 (115/10/19, 115/10/20～115/10/27) + 華通 (115/12/03, 115/12/04～115/12/10) -> 走 rwd_range 成功，兩列都解析並寫入
    punishMode = "overlap_and_huatong";
    openApiPunishCalled = 0;
    const resOverlap = ctxE2e.collectAttentionDisposition(new Date("2026-12-04T19:10:00+08:00"));
    assert.equal(resOverlap.ok, true);
    assert.equal(openApiPunishCalled, 0, "合法重疊舊列 + 華通應直接走 rwd_range 成功，不走備援");
    assert.equal(resOverlap.added, 2, "兩列處置都應成功解析並寫入");
    assert.ok(
      Array.from(resOverlap.report).some((line) => line.includes("上市處置：2 筆") && line.includes("來源=rwd_range")),
      "回報字串應顯示上市處置 2 筆且來源=rwd_range"
    );

    const logRows = ctxE2e.alertReadLogRows_(ctxE2e.SpreadsheetApp.getActiveSpreadsheet());
    assert.equal(logRows.length, 2);
    assert.deepEqual(
      logRows.map((r) => ({ code: r.code, date: r.date, start: r.start, end: r.end })),
      [
        { code: "2485", date: "2026/10/19", start: "2026/10/20", end: "2026/10/27" },
        { code: "2313", date: "2026/12/03", start: "2026/12/04", end: "2026/12/10" },
      ]
    );
  }
});
