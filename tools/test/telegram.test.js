const test = require("node:test");
const assert = require("node:assert/strict");
const { loadBackend } = require("./helpers/load_backend");

const FAKE_BOT_TOKEN = "999888777:AAFakeBotTokenSecret_ForUnitTestOnly";
const FAKE_CHAT_ID = "-1009876543210";
const VALID_WEBAPP = "webapp_secret_token_111111";
const VALID_INTEL = "intel_secret_token_222222";
const VALID_AI = "ai_summary_token_333333";

test("階段 T-1 (D-T6 & D-T8)：總開關 TELEGRAM_ENABLED 與工作表缺失靜默略過、未設定屬性靜默略過（不記錄 eventKey）、深層機密遮罩與群組編號遮罩", () => {
  // 0. D-T8 總開關測試：TELEGRAM_ENABLED 必須嚴格為 "Y" 才會入列與處理佇列
  //    當 TELEGRAM_ENABLED 未設定或為其他值（""、"N"、"true"、"1"、"y"）時，即使已填妥 TELEGRAM_BOT_TOKEN、TELEGRAM_CHAT_ID 與 TG_QUEUE_PENDING="1"，
  //    入列直接略過，processTelegramQueue_ 只讀 TELEGRAM_ENABLED 一個屬性後立即返回（< 50ms），絕不碰 TG佇列 工作表
  for (const disabledVal of [undefined, "", "N", "true", "1", "y", "yes"]) {
    const propReadKeys = [];
    const baseProps = {
      WEBAPP_TOKEN: VALID_WEBAPP,
      INTEL_TOKEN: VALID_INTEL,
      AI_SUMMARY_TOKEN: VALID_AI,
      TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      TG_QUEUE_PENDING: "1",
    };
    if (disabledVal !== undefined) baseProps.TELEGRAM_ENABLED = disabledVal;

    const { ctx, getFetchCalls, getSpreadsheetOpenCalls, resetSpreadsheetOpenCalls } = loadBackend({
      properties: baseProps,
      sheets: {
        TG佇列: [["id", "日期", "事件鍵", "序號", "內容", "內容雜湊", "狀態", "notBefore", "嘗試次數", "message_id", "更新時間"]],
      },
    });
    const origGetProps = ctx.PropertiesService.getScriptProperties;
    const realProps = origGetProps();
    ctx.PropertiesService.getScriptProperties = () => ({
      getProperty: (k) => {
        propReadKeys.push(k);
        return realProps.getProperty(k);
      },
      getProperties: () => realProps.getProperties(),
      setProperty: (k, v) => realProps.setProperty(k, v),
      deleteProperty: (k) => realProps.deleteProperty(k),
    });

    resetSpreadsheetOpenCalls();
    const rEnqDisabled = ctx.enqueueTelegramEvent_("ev_disabled", "標題", ["內容"], "2026/12/02");
    assert.equal(rEnqDisabled.ok, false);
    assert.equal(rEnqDisabled.skipped, true);
    assert.equal(rEnqDisabled.reason, "telegram_disabled");
    assert.equal(getSpreadsheetOpenCalls(), 0, `TELEGRAM_ENABLED=${disabledVal} 時入列不得開啟試算表或碰 TG佇列`);

    propReadKeys.length = 0;
    const tStart = Date.now();
    const rProcDisabled = ctx.processTelegramQueue_();
    const elapsedMs = Date.now() - tStart;
    assert.equal(rProcDisabled.ok, true);
    assert.equal(rProcDisabled.skipped, true);
    assert.equal(rProcDisabled.reason, "telegram_disabled");
    assert.deepEqual(propReadKeys, ["TELEGRAM_ENABLED"], "TELEGRAM_ENABLED 非 Y 時 processTelegramQueue_ 只讀 1 個屬性即返回");
    assert.ok(elapsedMs < 50, `TELEGRAM_ENABLED 非 Y 時必須在 50ms 內返回，實際=${elapsedMs}ms`);
    assert.equal(getSpreadsheetOpenCalls(), 0, "TELEGRAM_ENABLED 非 Y 時不得碰 TG佇列 工作表");
    assert.equal(getFetchCalls(), 0);
  }

  // 0b. D-T8：TELEGRAM_ENABLED="Y" 但「TG佇列」工作表不存在時，入列與處理佇列同樣靜默略過、不拋錯、不自動建表
  {
    const { ctx, sheetMap, propsStore, getFetchCalls } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
        TG_QUEUE_PENDING: "1",
      },
      sheets: {}, // 無 TG佇列 工作表
    });
    const rEnqMissingSheet = ctx.enqueueTelegramEvent_("ev_no_sheet", "標題", ["內容"], "2026/12/02");
    assert.equal(rEnqMissingSheet.ok, false);
    assert.equal(rEnqMissingSheet.skipped, true);
    assert.equal(rEnqMissingSheet.reason, "queue_sheet_missing");
    assert.equal(sheetMap["TG佇列"], undefined, "工作表不存在時不得自動建立");

    const rProcMissingSheet = ctx.processTelegramQueue_();
    assert.equal(rProcMissingSheet.ok, true);
    assert.equal(rProcMissingSheet.skipped, true);
    assert.equal(rProcMissingSheet.reason, "queue_sheet_missing");
    assert.equal(propsStore.TG_QUEUE_PENDING, "0");
    assert.equal(getFetchCalls(), 0);
  }

  // 1. TELEGRAM_ENABLED="Y" 但未設定 TELEGRAM_BOT_TOKEN 或 TELEGRAM_CHAT_ID（缺失、空白、讀取拋錯）時一律靜默略過、不連網、不拋錯，且日誌不得記錄原始 eventKey
  for (const badProps of [
    {},
    { TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN },
    { TELEGRAM_CHAT_ID: FAKE_CHAT_ID },
    { TELEGRAM_BOT_TOKEN: "   ", TELEGRAM_CHAT_ID: "   " },
  ]) {
    const { ctx, logs, getFetchCalls } = loadBackend({
      properties: Object.assign(
        { TELEGRAM_ENABLED: "Y", WEBAPP_TOKEN: VALID_WEBAPP, INTEL_TOKEN: VALID_INTEL, AI_SUMMARY_TOKEN: VALID_AI },
        badProps
      ),
    });
    const secretEventKey = "notice_secret_sensitive_title_hash_xyz";
    const rSend = ctx.telegramSend_(secretEventKey, "標題", ["內容"], "2026/12/02");
    assert.equal(rSend.ok, false);
    assert.equal(rSend.skipped, true);
    assert.equal(rSend.reason, "telegram_not_configured");

    const rProc = ctx.processTelegramQueue_();
    assert.equal(rProc.ok, true);
    assert.equal(rProc.skipped, true);

    const rTestMsg = ctx.telegramSendTestMessage(new Date("2026-12-02T10:00:00+08:00"));
    assert.equal(rTestMsg.ok, false);
    assert.equal(rTestMsg.skipped, true);
    assert.equal(getFetchCalls(), 0, "未設定完整屬性時所有入列、處理與測試函式皆不得發出任何網路請求");

    if (!String(badProps.TELEGRAM_BOT_TOKEN || "").trim()) {
      const rDisc = ctx.telegramDiscoverChatId();
      assert.equal(rDisc.ok, false);
      assert.equal(rDisc.skipped, true);
      assert.equal(getFetchCalls(), 0);
    }
    const allLogs = logs.join("\n");
    assert.ok(!allLogs.includes(FAKE_BOT_TOKEN), "日誌不得包含 TELEGRAM_BOT_TOKEN");
    assert.ok(!allLogs.includes(secretEventKey), "未設定屬性時日誌不得記錄原始 eventKey");
  }

  // PropertiesService.getScriptProperties() 拋錯時亦不得中斷原本情報寫入
  {
    const { ctx, sheetMap, getFetchCalls } = loadBackend({
      properties: { WEBAPP_TOKEN: VALID_WEBAPP, INTEL_TOKEN: VALID_INTEL },
      sheets: {
        每日情報: [
          ["日期", "時段", "分類", "代號", "名稱", "標題", "摘要", "數值", "來源網址", "來源名稱", "來源等級", "時間碼", "需查證", "寫入時間", "部分"],
        ],
      },
    });
    const origGetProps = ctx.PropertiesService.getScriptProperties;
    ctx.PropertiesService.getScriptProperties = () => {
      throw new Error("Simulated PropertiesService outage");
    };
    const rWrite = ctx.writeIntelPart_("籌碼財報", "2026/12/02", "盤後", [
      {
        cat: "三大法人",
        code: "2330",
        name: "台積電",
        title: "2026/12/02 三大法人買賣超",
        summary: "外資 +1,000 張　投信 +500 張（連買 3 日）　【投信連買 ≥ 3 日、土洋同買】",
        value: "+1,500 張（投信連買 ≥ 3 日、土洋同買）",
        src: "FinMind",
        level: "官方",
      },
    ]);
    assert.equal(rWrite.ok, true, "PropertiesService 異常時原本的情報寫入仍必須成功");
    assert.equal(sheetMap["每日情報"].getLastRow(), 2);
    assert.equal(getFetchCalls(), 0);
    ctx.PropertiesService.getScriptProperties = origGetProps;
  }

  // 2. 深層遮罩驗證（D-T6 測試項目 10：字串、數字型態 chat_id、物件 key、超過最大遞迴深度一律變 "[redacted]"）
  {
    const { ctx } = loadBackend({
      properties: {
        WEBAPP_TOKEN: VALID_WEBAPP,
        INTEL_TOKEN: VALID_INTEL,
        AI_SUMMARY_TOKEN: VALID_AI,
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      },
    });

    const deepPayload = {
      strLeak: `url=https://api.telegram.org/bot${FAKE_BOT_TOKEN}/sendMessage&chat=${FAKE_CHAT_ID}`,
      numericChatId: Number(FAKE_CHAT_ID), // -1009876543210 (number 型態)
      supergroupNumber: -1001234567890,
      [`key_with_${FAKE_BOT_TOKEN}`]: "val1",
      [`key_chat_${FAKE_CHAT_ID}`]: "val2",
      lv1: {
        lv2: {
          lv3: {
            lv4: {
              lv5: {
                lv6_too_deep: `secret_at_depth_6_${FAKE_BOT_TOKEN}`,
              },
            },
          },
        },
      },
    };
    const redacted = ctx.redactSensitiveObject_(deepPayload);
    const serialized = JSON.stringify(redacted);
    assert.ok(!serialized.includes(FAKE_BOT_TOKEN), `不得包含 TELEGRAM_BOT_TOKEN: ${serialized}`);
    assert.ok(!serialized.includes(FAKE_CHAT_ID), `不得包含 TELEGRAM_CHAT_ID（含數字與 key）: ${serialized}`);
    assert.ok(!serialized.includes("-1001234567890"), `不得包含超級群組數字 ID: ${serialized}`);
    assert.equal(redacted.numericChatId, "[redacted]");
    assert.equal(redacted.supergroupNumber, "[redacted]");
    assert.equal(redacted.lv1.lv2.lv3.lv4.lv5.lv6_too_deep, "[redacted]", "超過最大遞迴深度 (depth > 5) 必須替換為 '[redacted]'");

    // telegramApiCallWithRetry_ 只回傳安全欄位（ok、message_id、thread_id、error_code、retry_after、description、unknownRemoteState）
    const { ctx: ctxApi } = loadBackend({
      properties: {
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      },
      fetch: () => ({
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({
            ok: true,
            result: {
              message_id: 789,
              message_thread_id: 456,
              chat: { id: Number(FAKE_CHAT_ID), title: "SecretGroupTitle" },
              from: { id: 999888777, username: "secret_bot" },
            },
          }),
      }),
    });
    const safeApiRes = ctxApi.telegramApiCallWithRetry_(FAKE_BOT_TOKEN, "sendMessage", { chat_id: FAKE_CHAT_ID, text: "hi" });
    assert.deepEqual(Object.keys(safeApiRes).sort(), [
      "description",
      "error_code",
      "message_id",
      "ok",
      "retry_after",
      "thread_id",
      "unknownRemoteState",
    ]);
    assert.equal(safeApiRes.ok, true);
    assert.equal(safeApiRes.message_id, 789);
    assert.equal(safeApiRes.thread_id, 456);
    assert.ok(!JSON.stringify(safeApiRes).includes("SecretGroupTitle"), "不得回傳原始 result.chat 等多餘欄位");
  }

  // 3. A3 & A5：telegramDiscoverChatId() 允許在 TELEGRAM_ENABLED 未啟用時手動執行，
  //    且寫入 Logger.log 之前即把群組名稱遮罩為「前 2 字 + …」（含群組名稱帶有敏感字串的情況），chat_id 仍顯示於編輯器 Logger；
  //    透過 Web App action:"run" (debug:true) 取回時 logs 必須連同 chat_id 一併遮罩
  {
    const sensitiveGroupTitle = `台股每日摘要_${VALID_INTEL}_機密群組`;
    const { ctx, logs } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "N", // A5：手動探索工具允許在未啟用時執行
        WEBAPP_TOKEN: VALID_WEBAPP,
        INTEL_TOKEN: VALID_INTEL,
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      },
      fetch: (url) => {
        assert.equal(url, `https://api.telegram.org/bot${FAKE_BOT_TOKEN}/getUpdates`);
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              ok: true,
              result: [
                { update_id: 1, message: { chat: { id: 111222, type: "private", first_name: "PrivateUser" } } },
                { update_id: 2, message: { chat: { id: -555666, type: "group", title: "一般群組" } } },
                { update_id: 3, message: { chat: { id: -1001234567890, type: "supergroup", title: sensitiveGroupTitle } } },
                { update_id: 4, message: { chat: { id: -1001234567890, type: "supergroup", title: sensitiveGroupTitle } } },
              ],
            }),
        };
      },
    });
    // 直接在編輯器執行：Logger 內群組名稱只留前 2 字加「…」（台股…），且保留 chat_id 供複製
    const discRes = ctx.telegramDiscoverChatId();
    assert.equal(discRes.ok, true);
    assert.equal(discRes.supergroupCount, 1);
    assert.ok(!JSON.stringify(discRes).includes("-1001234567890"));
    const rawEditorLog = logs.join("\n");
    assert.ok(rawEditorLog.includes("超級群組：台股…｜chat_id=-1001234567890"), `Logger 應遮罩群組名稱只留前 2 字加…：${rawEditorLog}`);
    assert.ok(!rawEditorLog.includes("每日摘要"), "完整群組名稱不得出現在 Logger");
    assert.ok(!rawEditorLog.includes(VALID_INTEL), "群組名稱中的敏感字串不得出現在 Logger");
    assert.ok(!rawEditorLog.includes(FAKE_BOT_TOKEN));

    // 透過 Web App action:"run" (debug:true) 呼叫時，回應的 logs 必須將群組編號 -1001234567890 遮罩為 [REDACTED]
    const runResp = JSON.parse(
      ctx
        .doPost({
          postData: {
            contents: JSON.stringify({
              token: VALID_WEBAPP,
              action: "run",
              fn: "telegramDiscoverChatId",
              args: [],
              debug: true,
            }),
          },
        })
        .getContent()
    );
    const runSerialized = JSON.stringify(runResp);
    assert.ok(!runSerialized.includes("-1001234567890"), `透過 run 取回的 logs 必須遮罩群組編號：${runSerialized}`);
    assert.ok(!runSerialized.includes(FAKE_BOT_TOKEN), `透過 run 取回的 logs 必須遮罩 token：${runSerialized}`);
    assert.ok(runResp.logs.includes("超級群組：[REDACTED]"));
  }

  // 4. A5：TELEGRAM_ENABLED !== "Y" 時，sendTelegramDiagnosisSummary_ 不得寫入 TG_DIAG_SNAPSHOT
  {
    const { ctx, propsStore } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "N",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      },
    });
    const rDiagDisabled = ctx.sendTelegramDiagnosisSummary_(
      [
        {
          code: "2330",
          name: "台積電",
          scopeType: "持股",
          date: "2026/12/02",
          close: 1050,
          barSource: "旺得富日K",
          standStatus: "立 2（試單）",
          breakStatus: "無",
          signal: { standCount: 2, breakCount: 0, defensePrice: 1015 },
        },
      ],
      "2026/12/02"
    );
    assert.equal(rDiagDisabled.ok, false);
    assert.equal(rDiagDisabled.skipped, true);
    assert.equal(rDiagDisabled.reason, "telegram_disabled");
    assert.equal(propsStore.TG_DIAG_SNAPSHOT, undefined, "TELEGRAM_ENABLED !== 'Y' 時絕不得寫入 TG_DIAG_SNAPSHOT");
  }
});

test("階段 T-2 (D-T1 / D-T2 / D-T3)：佇列空時快速結束（不開試算表）、同事件並行入列只送一次、不同事件並行入列不互相覆蓋", () => {
  const apiCalls = [];
  let topicSeq = 100;

  const { ctx, propsStore, sheetMap, getSpreadsheetOpenCalls, resetSpreadsheetOpenCalls } = loadBackend({
    properties: {
      TELEGRAM_ENABLED: "Y",
      TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      TG_TOPIC_20261110: "11", // > 14 天舊屬性，建立新 topic 時應清理
      TG_TOPIC_20261201: "99", // 14 天內屬性，應保留
    },
    sheets: {},
    fetch: (url, opts) => {
      const method = url.split("/").pop();
      const body = JSON.parse(opts.payload || "{}");
      apiCalls.push({ method, body });
      if (method === "createForumTopic") {
        topicSeq += 1;
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true, result: { message_thread_id: topicSeq, name: body.name } }),
        };
      }
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ ok: true, result: { message_id: 500 + apiCalls.length } }),
      };
    },
  });

  // 1. 測試項目 8：佇列空時（TG_QUEUE_PENDING !== "1"）的快速結束（< 50ms，且不開試算表）
  resetSpreadsheetOpenCalls();
  const t0 = Date.now();
  const fastExitRes = ctx.processTelegramQueue_();
  const elapsedFastMs = Date.now() - t0;
  assert.equal(fastExitRes.ok, true);
  assert.equal(fastExitRes.skipped, true);
  assert.equal(fastExitRes.reason, "queue_empty_fast");
  assert.equal(getSpreadsheetOpenCalls(), 0, "TG_QUEUE_PENDING !== '1' 時絕不得開啟試算表");
  assert.ok(elapsedFastMs < 50, `佇列為空時應在 50ms 內結束，實際=${elapsedFastMs}ms`);

  // 建立並隱藏「TG佇列」工作表（setupTelegramQueueSheet）
  const setupRes = ctx.setupTelegramQueueSheet();
  assert.equal(setupRes.ok, true);
  assert.equal(setupRes.created, true);
  assert.equal(sheetMap["TG佇列"].isSheetHidden(), true, "TG佇列工作表建立後必須設為隱藏");

  // 2. 測試項目 1：同事件並行入列只送一次（入列時不呼叫 Telegram API，交由 processTelegramQueue_ 單一處理者發送）
  const rEnq1 = ctx.enqueueTelegramEvent_("finmind_20261202", "📊 籌碼財報重點", ["・<b>2330 台積電</b>：投信連買 4 日"], "2026/12/02");
  const rEnq1Dup = ctx.enqueueTelegramEvent_("finmind_20261202", "📊 籌碼財報重點", ["・<b>2330 台積電</b>：投信連買 4 日"], "2026/12/02");
  assert.equal(rEnq1.ok, true);
  assert.equal(rEnq1.enqueuedCount, 1);
  assert.equal(rEnq1Dup.ok, true);
  assert.equal(rEnq1Dup.skipped, true);
  assert.equal(rEnq1Dup.reason, "idempotent_duplicate");
  assert.equal(apiCalls.length, 0, "D-T1：入列時不得直接呼叫 Telegram API");
  assert.equal(propsStore.TG_QUEUE_PENDING, "1");
  assert.equal(sheetMap["TG佇列"].getLastRow(), 2, "同事件同內容重複入列只會寫入 1 列");

  // 3. 測試項目 2：不同事件並行入列不會互相覆蓋
  const rEnq2 = ctx.enqueueTelegramEvent_("ai_早盤_消息摘要", "🌅 早盤個股消息摘要", ["・<b>2317 鴻海</b>：AI 伺服器出貨強勁"], "2026/12/02");
  const rEnq3 = ctx.enqueueTelegramEvent_("ai_早盤_題材消息", "🌅 早盤題材消息摘要", ["・<b>CoWoS</b>：先進封裝擴產"], "2026/12/02");
  assert.equal(rEnq2.ok, true);
  assert.equal(rEnq3.ok, true);
  assert.equal(sheetMap["TG佇列"].getLastRow(), 4, "3 個不同事件應各自獨立存在於 TG佇列，互不覆蓋");

  // 4. 單一處理者 processTelegramQueue_ 執行：建立當日 topic 並依序送出 3 則訊息，佇列清空後將 TG_QUEUE_PENDING 設為 "0"
  const procRes = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T08:00:00+08:00").getTime() });
  assert.equal(procRes.ok, true);
  assert.equal(procRes.processed, 3);
  assert.equal(procRes.sent, 3);
  assert.equal(procRes.hasMorePending, false);
  assert.equal(propsStore.TG_QUEUE_PENDING, "0", "全部處理完畢後 TG_QUEUE_PENDING 應設為 '0'");
  assert.equal(propsStore.TG_TOPIC_20261202, "101");
  assert.equal(propsStore.TG_TOPIC_20261110, undefined, "超過 14 天的舊 TG_TOPIC_ 屬性應被清理");
  assert.equal(propsStore.TG_TOPIC_20261201, "99", "14 天內的 TG_TOPIC_ 屬性應保留");

  const createTopicCalls = apiCalls.filter((c) => c.method === "createForumTopic");
  const sendMsgCalls = apiCalls.filter((c) => c.method === "sendMessage");
  assert.equal(createTopicCalls.length, 1, "同一天只建立 1 個 topic");
  assert.equal(createTopicCalls[0].body.name, "2026/12/02（三）");
  assert.equal(sendMsgCalls.length, 3, "3 個不同事件各發送 1 則訊息");
  assert.equal(sendMsgCalls[0].body.message_thread_id, 101);

  // 再次執行 processTelegramQueue_：因 TG_QUEUE_PENDING === "0"，不開試算表立即返回
  resetSpreadsheetOpenCalls();
  const procAgain = ctx.processTelegramQueue_();
  assert.equal(procAgain.skipped, true);
  assert.equal(getSpreadsheetOpenCalls(), 0);

  // 5. 同日同事件若內容變更重新入列：標題自動加上「（更新）」並送出
  const rEnqModified = ctx.enqueueTelegramEvent_("finmind_20261202", "📊 籌碼財報重點", ["・<b>2330 台積電</b>：投信連買 5 日（修正）"], "2026/12/02");
  assert.equal(rEnqModified.ok, true);
  assert.equal(rEnqModified.updated, true);
  const procMod = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T08:05:00+08:00").getTime() });
  assert.equal(procMod.sent, 1);
  assert.ok(apiCalls[apiCalls.length - 1].body.text.includes("📊 籌碼財報重點（更新）"), "同日同事件內容異動重送時標題必須標註（更新）");
});

test("階段 T-3 (D-T4)：狀態寫入失敗放棄發送、結果不明 (unknown) 不重送且寫【通知】、429 notBefore 延後處理、topic creating/unknown 流程", () => {
  const apiCalls = [];
  let fetchBehavior = "ok";

  const { ctx, propsStore, sheetMap } = loadBackend({
    properties: {
      TELEGRAM_ENABLED: "Y",
      TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
    },
    sheets: {
      每日情報: [
        ["日期", "時段", "分類", "代號", "名稱", "標題", "摘要", "數值", "來源網址", "來源名稱", "來源等級", "時間碼", "需查證", "寫入時間", "部分"],
      ],
    },
    fetch: (url, opts) => {
      const method = url.split("/").pop();
      const body = JSON.parse(opts.payload || "{}");
      apiCalls.push({ method, body });
      if (fetchBehavior === "topic_timeout" && method === "createForumTopic") {
        throw new Error("Socket timeout while calling createForumTopic");
      }
      if (fetchBehavior === "send_timeout" && method === "sendMessage") {
        throw new Error("Connection reset by peer during sendMessage");
      }
      if (fetchBehavior === "send_429" && method === "sendMessage") {
        return {
          getResponseCode: () => 429,
          getContentText: () => JSON.stringify({ ok: false, error_code: 429, parameters: { retry_after: 60 }, description: "Too Many Requests: retry after 60" }),
        };
      }
      if (fetchBehavior === "send_400" && method === "sendMessage") {
        return {
          getResponseCode: () => 400,
          getContentText: () => JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: can't parse entities" }),
        };
      }
      if (method === "createForumTopic") {
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true, result: { message_thread_id: 888, name: body.name } }),
        };
      }
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ ok: true, result: { message_id: 900 + apiCalls.length } }),
      };
    },
  });
  ctx.setupTelegramQueueSheet();

  // 1. 測試項目 7：topic creating / unknown 流程
  // 建立 topic 前先寫 TG_TOPIC_20261202=creating；若網路逾時結果不明，寫為 unknown，當天不再建立新 topic，改發到一般區（不帶 message_thread_id）且標題加「（主題建立結果不明）」
  let sawCreatingState = false;
  const origSetProp = ctx.PropertiesService.getScriptProperties().setProperty;
  const realProps = ctx.PropertiesService.getScriptProperties();
  ctx.PropertiesService.getScriptProperties = () => ({
    getProperty: (k) => realProps.getProperty(k),
    getProperties: () => realProps.getProperties(),
    setProperty: (k, v) => {
      if (k === "TG_TOPIC_20261202" && v === "creating") sawCreatingState = true;
      return origSetProp(k, v);
    },
    deleteProperty: (k) => realProps.deleteProperty(k),
  });

  ctx.enqueueTelegramEvent_("ev_topic_unknown", "早盤重點", ["第一則內容"], "2026/12/02");
  fetchBehavior = "topic_timeout";
  const rTopicUnknown = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T08:00:00+08:00").getTime() });
  assert.equal(sawCreatingState, true, "呼叫 createForumTopic 前必須先寫入 TG_TOPIC_<日期>=creating");
  assert.equal(propsStore.TG_TOPIC_20261202, "unknown", "createForumTopic 網路異常結果不明時必須寫為 unknown");
  assert.equal(rTopicUnknown.sent, 1);

  const sendCallsAfterTopicUnknown = apiCalls.filter((c) => c.method === "sendMessage");
  assert.equal(sendCallsAfterTopicUnknown.length, 1);
  assert.equal(sendCallsAfterTopicUnknown[0].body.message_thread_id, undefined, "topic 為 unknown 時訊息應發到一般區（不帶 message_thread_id）");
  assert.ok(sendCallsAfterTopicUnknown[0].body.text.startsWith("<b>（主題建立結果不明）"), "topic 為 unknown 時標題前必須加上（主題建立結果不明）");

  // 同一天再送第 2 則：不得再呼叫 createForumTopic
  fetchBehavior = "ok";
  ctx.enqueueTelegramEvent_("ev_topic_unknown_2", "盤後重點", ["第二則內容"], "2026/12/02");
  ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T08:01:00+08:00").getTime() });
  assert.equal(apiCalls.filter((c) => c.method === "createForumTopic").length, 1, "當天 TG_TOPIC 為 unknown 時不得再呼叫 createForumTopic");

  // 2. 測試項目 3：狀態寫入失敗（setProperty 寫 creating 失敗、或佇列 setValues 寫 sending 失敗）時，絕不得發出網路請求
  apiCalls.length = 0;
  ctx.enqueueTelegramEvent_("ev_fail_write_state", "狀態寫入失敗測試", ["內容"], "2026/12/03");

  // (a) 模擬寫入 TG_TOPIC_20261203=creating 時 setProperty 拋錯 -> 不得呼叫 createForumTopic 或 sendMessage
  ctx.PropertiesService.getScriptProperties = () => ({
    getProperty: (k) => realProps.getProperty(k),
    getProperties: () => realProps.getProperties(),
    setProperty: (k, v) => {
      if (k === "TG_TOPIC_20261203" && v === "creating") throw new Error("Simulated setProperty failure");
      return origSetProp(k, v);
    },
    deleteProperty: (k) => realProps.deleteProperty(k),
  });
  const rPropFail = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T08:00:00+08:00").getTime() });
  assert.equal(rPropFail.sent, 0);
  assert.equal(apiCalls.length, 0, "TG_TOPIC creating 狀態寫入失敗時不得呼叫 Telegram API");
  ctx.PropertiesService.getScriptProperties = () => realProps;

  // (b) 模擬寫入 TG佇列 sending 狀態時 getRange().setValues 拋錯 -> 不得呼叫 sendMessage
  propsStore.TG_TOPIC_20261203 = "888";
  const qSheet = sheetMap["TG佇列"];
  const origGetRange = qSheet.getRange.bind(qSheet);
  qSheet.getRange = (row, col, numRows, numCols) => {
    const rng = origGetRange(row, col, numRows, numCols);
    if (row >= 2) {
      return Object.assign({}, rng, {
        setValues: () => {
          throw new Error("Simulated sheet setValues failure before send");
        },
      });
    }
    return rng;
  };
  const rSheetFail = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T08:01:00+08:00").getTime() });
  assert.equal(rSheetFail.sent, 0);
  assert.equal(apiCalls.length, 0, "佇列 sending 狀態寫入失敗時絕不得呼叫 sendMessage");
  qSheet.getRange = origGetRange;

  // 3. 測試項目 4：結果不明（unknown）—— sendMessage 網路錯誤或逾時，狀態寫為 unknown，不自動重送，且寫一筆【通知】到每日情報（不再次入列 TG佇列）
  fetchBehavior = "send_timeout";
  const intelRowsBefore = sheetMap["每日情報"].getLastRow();
  const qRowsBefore = qSheet.getLastRow();
  const rSendUnknown = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T08:02:00+08:00").getTime() });
  assert.equal(rSendUnknown.unknown, 1);
  assert.equal(rSendUnknown.sent, 0);

  // 驗證佇列該列狀態為 unknown
  const qDataAfterUnknown = qSheet.getDataRange().getValues();
  const unknownRow = qDataAfterUnknown.find((r) => r[2] === "ev_fail_write_state");
  assert.equal(unknownRow[6], "unknown", "網路逾時結果不明時狀態必須標為 unknown");

  // 驗證已寫入一筆【通知】到每日情報，且未觸發新的 TG佇列入列
  const intelVals = sheetMap["每日情報"].getDataRange().getValues();
  const sendUnknownNoticeRow = intelVals.find((r) => String(r[5]).startsWith("【通知】Telegram 訊息發送結果不明"));
  assert.ok(sendUnknownNoticeRow, `結果不明時應寫入一筆【通知】到每日情報：${JSON.stringify(intelVals)}`);
  assert.ok(String(sendUnknownNoticeRow[6]).includes("ev_fail_write_state"));
  assert.equal(qSheet.getLastRow(), qRowsBefore, "結果不明寫入的【通知】不得再次入列 TG佇列以免循環");

  // 後續再次執行 processTelegramQueue_，unknown 列絕不重送
  fetchBehavior = "ok";
  apiCalls.length = 0;
  propsStore.TG_QUEUE_PENDING = "1";
  ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T08:03:00+08:00").getTime() });
  assert.equal(apiCalls.length, 0, "狀態為 unknown 的列絕不得自動重送");

  // 4. 測試項目 5：429 延後處理（notBefore）—— 寫入 notBefore 並把狀態改回 pending，不在同一次執行內 sleep 等待
  const sleepCalls = [];
  ctx.Utilities.sleep = (ms) => sleepCalls.push(ms);
  ctx.enqueueTelegramEvent_("ev_429_defer", "測試 429 延後", ["429 內容"], "2026/12/03");
  fetchBehavior = "send_429";
  const baseNow = new Date("2026-12-03T09:00:00+08:00").getTime();
  const r429 = ctx.processTelegramQueue_({ nowMs: baseNow });
  assert.equal(r429.rateLimited, 1);
  assert.equal(r429.sent, 0);
  assert.equal(sleepCalls.length, 0, "D-T4：遇 429 不在同一執行內等待 sleep，應寫入 notBefore 交由後續排程處理");
  assert.equal(propsStore.TG_QUEUE_PENDING, "1", "尚有延後處理的 pending 列時 TG_QUEUE_PENDING 必須維持 '1'");

  const row429 = qSheet.getDataRange().getValues().find((r) => r[2] === "ev_429_defer");
  assert.equal(row429[6], "pending", "429 後狀態應改回 pending");
  assert.equal(Number(row429[7]), baseNow + 60000, "notBefore 應設為 nowMs + retry_after * 1000");

  // 在 notBefore 之前執行：跳過不發送
  fetchBehavior = "ok";
  apiCalls.length = 0;
  const rBeforeNotBefore = ctx.processTelegramQueue_({ nowMs: baseNow + 30000 });
  assert.equal(rBeforeNotBefore.sent, 0);
  assert.equal(apiCalls.length, 0, "未達 notBefore 時間前不得發送");

  // 到達 notBefore 之後執行：成功發送並標為 sent
  const rAfterNotBefore = ctx.processTelegramQueue_({ nowMs: baseNow + 61000 });
  assert.equal(rAfterNotBefore.sent, 1);
  assert.equal(apiCalls.length, 1);
  const row429After = qSheet.getDataRange().getValues().find((r) => r[2] === "ev_429_defer");
  assert.equal(row429After[6], "sent");
});

test("階段 T-4 (D-T3 / D-T5)：單次時間預算 (20秒) 與單次上限 (10筆)、區塊切分（超長單一區塊純文字截斷、多區塊接近 4096、HTML 實體不切斷）", () => {
  const sentBodies = [];
  let simulatedClockMs = new Date("2026-12-02T10:00:00+08:00").getTime();
  let advanceMsPerSend = 100;

  const { ctx, propsStore, sheetMap } = loadBackend({
    properties: {
      TELEGRAM_ENABLED: "Y",
      TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      TG_TOPIC_20261202: "555",
    },
    fetch: (url, opts) => {
      const body = JSON.parse(opts.payload || "{}");
      sentBodies.push(body);
      simulatedClockMs += advanceMsPerSend;
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ ok: true, result: { message_id: sentBodies.length } }),
      };
    },
  });
  ctx.setupTelegramQueueSheet();

  // 1. 測試項目 9：區塊切分（D-T5）
  // (a) 單一區塊超過 3,500 字元：先移除 HTML 標籤，對純文字截斷後再做 tgEscapeHtml_（結果不含任何 HTML 標籤，且不會切在 &amp; 等實體中間）
  const hugeRawBlock =
    '・<b>2330 台積電</b>：<a href="https://mops.twse.com.tw/test?a=1&amp;b=2">連結文字</a> ' +
    "說明 &amp; 細節 &lt;重點&gt; 🚀🔥".repeat(350); // > 4500 字元
  const normalizedSingle = ctx.normalizeSingleTelegramBlock_(hugeRawBlock, 3500);
  assert.ok(normalizedSingle.length <= 3500, `超長單一區塊截斷後長度 (${normalizedSingle.length}) 必須 <= 3500`);
  assert.ok(!normalizedSingle.includes("<b>") && !normalizedSingle.includes("<a "), "超長單一區塊退回純文字截斷後不得殘留任何 HTML 標籤");
  assert.ok(normalizedSingle.endsWith("..."));
  // 確認結尾截斷處沒有半個 HTML 實體（例如以 &am 或 &l 結尾）
  const beforeEllipsis = normalizedSingle.slice(0, normalizedSingle.length - "...".length);
  assert.ok(!/&[a-zA-Z0-9#]*$/.test(beforeEllipsis), "不得切在 HTML 實體中間");

  // (b) 多區塊組合接近 4,096 字元：只在區塊與區塊之間切分，每個區塊的 HTML 標籤保持完整
  const blocks = [];
  for (let i = 1; i <= 25; i++) {
    blocks.push(
      `・<b>${2300 + i} 測試股${i}</b>｜立 2（試單）｜收盤 100.00｜<a href="https://mops.twse.com.tw/stock/${2300 + i}">官方重訊 &amp; 公告</a>\n  原因：收盤 &gt; MA20 且量比 1.5x &amp; 突破波段高點，防守價距離 3.2%（1.5x ATR），明日 出場 &lt;= 96.5／入場 &gt;= 103.5`
    );
  }
  const chunks = ctx.splitTelegramBlocksToChunks_("📋 2026/12/02 技術體檢與訊號摘要", blocks, 4096);
  assert.ok(chunks.length >= 2, "多區塊總長超過 4096 時應切分為多則");
  for (const [idx, ch] of chunks.entries()) {
    assert.ok(ch.length <= 4096, `第 ${idx + 1} 則長度 (${ch.length}) 必須 <= 4096`);
    assert.equal((ch.match(/<b>/g) || []).length, (ch.match(/<\/b>/g) || []).length, "<b> 標籤必須完整成對");
    assert.equal((ch.match(/<a\s/g) || []).length, (ch.match(/<\/a>/g) || []).length, "<a> 標籤必須完整成對");
    assert.ok(!/&(?!(?:amp|lt|gt|quot|#39);)/.test(ch), "所有 & 都必須是完整 HTML 實體，不得切斷實體");
  }

  // 2. A4：單次時間預算（20 秒，每次呼叫 Telegram API 前檢查剩餘時間 >= 8 秒）與一般時段 5 筆／盤中（09:00–13:50）2 筆上限
  // 先入列 10 個獨立事件（共 10 列 pending）
  for (let i = 1; i <= 10; i++) {
    ctx.enqueueTelegramEvent_(`ev_batch_${i}`, `批次訊息 #${i}`, [`內容區塊 #${i}`], "2026/12/02");
  }
  assert.equal(sheetMap["TG佇列"].getLastRow(), 11);

  // (a) 盤中時段（2026/12/02 週三 10:00，屬 09:00–13:50 交易時段）：預設每輪最多處理 2 筆，避免延誤每分鐘報價更新
  simulatedClockMs = new Date("2026-12-02T10:00:00+08:00").getTime();
  advanceMsPerSend = 100;
  const rBatchTrading = ctx.processTelegramQueue_({
    now: new Date(simulatedClockMs),
    nowFn: () => simulatedClockMs,
    timeBudgetMs: 20000,
  });
  assert.equal(rBatchTrading.isTradingHours, true);
  assert.equal(rBatchTrading.maxItemsUsed, 2);
  assert.equal(rBatchTrading.processed, 2, "盤中（09:00–13:50）每輪最多處理 2 筆");
  assert.equal(rBatchTrading.sent, 2);
  assert.equal(rBatchTrading.hasMorePending, true);
  assert.equal(propsStore.TG_QUEUE_PENDING, "1");

  // (b) 非盤中時段（2026/12/02 週三 15:00）：預設每輪最多處理 5 筆
  simulatedClockMs = new Date("2026-12-02T15:00:00+08:00").getTime();
  const rBatchAfterHours = ctx.processTelegramQueue_({
    now: new Date(simulatedClockMs),
    nowFn: () => simulatedClockMs,
    timeBudgetMs: 20000,
  });
  assert.equal(rBatchAfterHours.isTradingHours, false);
  assert.equal(rBatchAfterHours.maxItemsUsed, 5);
  assert.equal(rBatchAfterHours.processed, 5, "一般時段每輪最多處理 5 筆");
  assert.equal(rBatchAfterHours.sent, 5);
  assert.equal(rBatchAfterHours.hasMorePending, true);
  assert.equal(propsStore.TG_QUEUE_PENDING, "1");

  // (c) 每次呼叫 Telegram API 之前檢查剩餘時間，不足 8 秒就停止本輪：
  //     目前還剩 3 筆 pending。模擬每筆 API 耗時 7,000ms：
  //     - 第 1 筆呼叫前：已過 0ms，剩餘 20,000ms >= 8,000ms -> 發送（耗時後已過 7,000ms）
  //     - 第 2 筆呼叫前：已過 7,000ms，剩餘 13,000ms >= 8,000ms -> 發送（耗時後已過 14,000ms）
  //     - 第 3 筆呼叫前：已過 14,000ms，剩餘 6,000ms < 8,000ms -> 立即停止本輪，不發出第 3 筆 API 呼叫！
  advanceMsPerSend = 7000;
  const rBatchBudget = ctx.processTelegramQueue_({
    now: new Date(simulatedClockMs),
    nowFn: () => simulatedClockMs,
    timeBudgetMs: 20000,
  });
  assert.equal(rBatchBudget.processed, 2, "剩餘時間不足 8 秒時必須在呼叫 API 前停止本輪");
  assert.equal(rBatchBudget.sent, 2);
  assert.equal(rBatchBudget.stoppedByBudget, true);
  assert.equal(rBatchBudget.hasMorePending, true);
  assert.equal(propsStore.TG_QUEUE_PENDING, "1");

  // (d) 驗證在呼叫 createForumTopic 之前若剩餘時間不足 8 秒，同樣不會呼叫 createForumTopic
  delete propsStore.TG_TOPIC_20261202;
  const callsBeforeTopicBudget = sentBodies.length;
  const rTopicBudgetStop = ctx.processTelegramQueue_({
    now: new Date(simulatedClockMs),
    nowFn: () => simulatedClockMs,
    elapsedMsFn: () => 13000, // 剩餘 7,000ms < 8,000ms
    timeBudgetMs: 20000,
  });
  assert.equal(rTopicBudgetStop.processed, 0, "createForumTopic 呼叫前剩餘時間不足 8 秒應立即停止");
  assert.equal(rTopicBudgetStop.stoppedByBudget, true);
  assert.equal(sentBodies.length, callsBeforeTopicBudget);

  // (e) 恢復正常耗時，把最後 1 筆處理完，TG_QUEUE_PENDING 變為 "0"
  propsStore.TG_TOPIC_20261202 = "555";
  advanceMsPerSend = 100;
  const rBatchFinal = ctx.processTelegramQueue_({
    now: new Date(simulatedClockMs),
    nowFn: () => simulatedClockMs,
    timeBudgetMs: 20000,
  });
  assert.equal(rBatchFinal.processed, 1);
  assert.equal(rBatchFinal.sent, 1);
  assert.equal(rBatchFinal.hasMorePending, false);
  assert.equal(propsStore.TG_QUEUE_PENDING, "0");
});

test("階段 T-6 (s16 A1/A2 & s16b D-T9/D-T10)：佇列禁止 clear-and-rewrite、TG_QUEUE_PENDING 自癒、D-T9 新舊兩版同時 pending 只送新版、D-T10 佇列第 12 欄『已通知』（unknown 後中斷、通知寫入失敗重試、並發時其他列不受影響）", () => {
  const apiCalls = [];
  const { ctx, propsStore, sheetMap } = loadBackend({
    properties: {
      TELEGRAM_ENABLED: "Y",
      TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      TG_TOPIC_20261202: "777",
    },
    sheets: {
      每日情報: [
        ["日期", "時段", "分類", "代號", "名稱", "標題", "摘要", "數值", "來源網址", "來源名稱", "來源等級", "時間碼", "需查證", "寫入時間", "部分"],
      ],
    },
    fetch: (url, opts) => {
      const method = url.split("/").pop();
      const body = JSON.parse(opts.payload || "{}");
      apiCalls.push({ method, body });
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ ok: true, result: { message_id: 1000 + apiCalls.length } }),
      };
    },
  });
  ctx.setupTelegramQueueSheet();
  const qSheet = sheetMap["TG佇列"];

  // 確認 TG_PENDING_NOTICES 屬性與常數已完全移除，且 TG佇列 表頭第 12 欄為「已通知」
  assert.equal(ctx.TG_PENDING_NOTICES_PROP, undefined, "D-T10：TG_PENDING_NOTICES_PROP 應已移除");
  assert.equal(ctx.readTelegramPendingNotices_, undefined, "D-T10：readTelegramPendingNotices_ 應已移除");
  assert.equal(ctx.writeTelegramPendingNotices_, undefined, "D-T10：writeTelegramPendingNotices_ 應已移除");
  assert.equal(qSheet.getRange(1, 1, 1, 12).getValues()[0][11], "已通知", "D-T10：TG佇列 第 12 欄表頭應為『已通知』");

  // 1. A1：入列與更新狀態絕不呼叫 clearContent()，且當附加新列寫入失敗時，既有佇列列完好無損
  let clearContentCalledOnQueue = false;
  const origGetRange = qSheet.getRange.bind(qSheet);

  // 先正常入列 2 筆事件
  assert.equal(ctx.enqueueTelegramEvent_("ev_keep_1", "保留事件 1", ["內容 1"], "2026/12/02").ok, true);
  assert.equal(ctx.enqueueTelegramEvent_("ev_keep_2", "保留事件 2", ["內容 2"], "2026/12/02").ok, true);
  assert.equal(qSheet.getLastRow(), 3);

  // 模擬第 3 筆入列時 setValues 拋錯（且攔截 clearContent）
  let failNextAppend = true;
  qSheet.getRange = (row, col, numRows, numCols) => {
    const rng = origGetRange(row, col, numRows, numCols);
    return Object.assign({}, rng, {
      clearContent: () => {
        clearContentCalledOnQueue = true;
        return rng.clearContent();
      },
      setValues: (vals) => {
        if (failNextAppend && row >= 4) {
          throw new Error("Simulated append setValues failure");
        }
        return rng.setValues(vals);
      },
    });
  };

  const rFailEnq = ctx.enqueueTelegramEvent_("ev_fail_3", "失敗事件 3", ["內容 3"], "2026/12/02");
  assert.equal(rFailEnq.ok, false);
  assert.equal(clearContentCalledOnQueue, false, "入列時絕不得對 TG佇列 呼叫 clearContent");
  assert.equal(qSheet.getLastRow(), 3, "寫入失敗時既有 2 列必須完好無損");
  const preservedVals = qSheet.getDataRange().getValues();
  assert.equal(preservedVals[1][2], "ev_keep_1");
  assert.equal(preservedVals[2][2], "ev_keep_2");

  // 驗證更新狀態時只寫狀態欄（col 7..11，共 5 欄），不重寫 A~F 欄
  failNextAppend = false;
  const statusWriteRanges = [];
  qSheet.getRange = (row, col, numRows, numCols) => {
    const rng = origGetRange(row, col, numRows, numCols);
    return Object.assign({}, rng, {
      clearContent: () => {
        clearContentCalledOnQueue = true;
        return rng.clearContent();
      },
      setValues: (vals) => {
        statusWriteRanges.push({ row, col, numRows, numCols });
        return rng.setValues(vals);
      },
    });
  };
  const rProc2 = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:00:00+08:00").getTime() });
  assert.equal(rProc2.sent, 2);
  assert.equal(clearContentCalledOnQueue, false);
  assert.ok(statusWriteRanges.length >= 4, "每筆應寫 sending 與 sent 狀態");
  for (const wr of statusWriteRanges) {
    assert.equal(wr.col, 7, "更新狀態時只能修改第 7 欄起的狀態欄（G~K 欄）");
    assert.equal(wr.numCols, 5, "更新狀態時只寫 5 欄（狀態、notBefore、嘗試次數、message_id、更新時間）");
  }
  qSheet.getRange = origGetRange;

  // 2. D-T9：新舊兩版同時是 pending 時，入列時不再去改舊列的狀態；處理者只發最新入列的那一組分段，較舊的 pending 列標為 superseded（即使標記寫入失敗也只送新版）
  apiCalls.length = 0;
  ctx.enqueueTelegramEvent_("ev_dt9_version", "版本測試標題", ["舊版內容 v1"], "2026/12/02");
  const v1RowNum = qSheet.getLastRow();
  ctx.enqueueTelegramEvent_("ev_dt9_version", "版本測試標題", ["新版內容 v2"], "2026/12/02");
  const v2RowNum = qSheet.getLastRow();

  // 驗證入列時不再去改舊列的狀態（v1 與 v2 在入列後同時維持 pending）
  assert.equal(qSheet.getRange(v1RowNum, 7, 1, 1).getValues()[0][0], "pending", "D-T9：入列新版時不再修改舊列狀態，新舊兩版同時為 pending");
  assert.equal(qSheet.getRange(v2RowNum, 7, 1, 1).getValues()[0][0], "pending");

  // 執行處理者：只送 v2（新版），且將 v1 順手標記為 superseded
  const rDt9 = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:02:00+08:00").getTime() });
  assert.equal(rDt9.sent, 1, "D-T9：新舊兩版同時是 pending 時只發送 1 則（新版）");
  assert.equal(rDt9.superseded, 1, "D-T9：舊版 pending 列應被標記為 superseded");
  assert.equal(apiCalls.length, 1);
  assert.ok(apiCalls[0].body.text.includes("新版內容 v2") && !apiCalls[0].body.text.includes("舊版內容 v1"), "發送內容必須是新版 v2");
  assert.equal(qSheet.getRange(v1RowNum, 7, 1, 1).getValues()[0][0], "superseded");
  assert.equal(qSheet.getRange(v2RowNum, 7, 1, 1).getValues()[0][0], "sent");

  // 進一步驗證（s16c #2）：舊列標記為 superseded 失敗、新版已經發送成功（狀態變為 sent），下一輪絕不得把殘留為 pending 的舊版送出！
  apiCalls.length = 0;
  ctx.enqueueTelegramEvent_("ev_dt9_fail_sup", "防呆測試", ["舊版內容 A"], "2026/12/02");
  const rowOldA = qSheet.getLastRow();
  ctx.enqueueTelegramEvent_("ev_dt9_fail_sup", "防呆測試", ["新版內容 B"], "2026/12/02");
  const rowNewB = qSheet.getLastRow();
  qSheet.getRange = (row, col, numRows, numCols) => {
    const rng = origGetRange(row, col, numRows, numCols);
    return Object.assign({}, rng, {
      setValues: (vals) => {
        if (row === rowOldA && vals && vals[0] && vals[0][0] === "superseded") {
          throw new Error("Simulated superseded write failure");
        }
        return rng.setValues(vals);
      },
    });
  };
  const rDt9FailSup = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:03:00+08:00").getTime() });
  qSheet.getRange = origGetRange;
  assert.equal(rDt9FailSup.sent, 1);
  assert.equal(apiCalls.length, 1);
  assert.ok(apiCalls[0].body.text.includes("新版內容 B"), "第 1 輪：即使 superseded 寫入失敗，也只發送最新版 B");
  // 此時工作表上：舊列 rowOldA 因寫入失敗仍為 "pending"，而新列 rowNewB 已變成 "sent"
  assert.equal(qSheet.getRange(rowOldA, 7, 1, 1).getValues()[0][0], "pending", "工作表上舊列因寫入失敗仍停留為 pending");
  assert.equal(qSheet.getRange(rowNewB, 7, 1, 1).getValues()[0][0], "sent", "工作表上新列已變成 sent");

  // 第 2 輪執行 processTelegramQueue_：因為從所有狀態（含 sent）中識別出 rowNewB 才是最新版本，舊列 rowOldA 絕不可被發送，並於本輪成功補標為 superseded！
  apiCalls.length = 0;
  propsStore.TG_QUEUE_PENDING = "1";
  const rDt9Round2 = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:04:00+08:00").getTime() });
  assert.equal(rDt9Round2.sent, 0, "s16c #2：新版已成功為 sent 時，下一輪絕不得把舊列當成最新送出");
  assert.equal(apiCalls.length, 0, "不得發出任何 Telegram API 請求");
  assert.equal(qSheet.getRange(rowOldA, 7, 1, 1).getValues()[0][0], "superseded", "下一輪順手將舊列標為 superseded");

  // 3. A1：TG_QUEUE_PENDING 旗標寫入失敗與定時掃描自癒
  const origGetProps = ctx.PropertiesService.getScriptProperties;
  const realProps = origGetProps();
  let failPendingFlagWrite = true;
  ctx.PropertiesService.getScriptProperties = () => ({
    getProperty: (k) => realProps.getProperty(k),
    getProperties: () => realProps.getProperties(),
    setProperty: (k, v) => {
      if (failPendingFlagWrite && k === "TG_QUEUE_PENDING" && v === "1") {
        throw new Error("Simulated TG_QUEUE_PENDING write failure");
      }
      return realProps.setProperty(k, v);
    },
    deleteProperty: (k) => realProps.deleteProperty(k),
  });

  const rEnqFlagFail = ctx.enqueueTelegramEvent_("ev_flag_heal_1", "旗標自癒測試 1", ["自癒內容 1"], "2026/12/02");
  assert.equal(rEnqFlagFail.ok, true);
  assert.equal(rEnqFlagFail.flagWriteFailed, true);
  assert.equal(propsStore.TG_QUEUE_PENDING, "0", "模擬旗標寫入失敗時 TG_QUEUE_PENDING 仍為 '0'");

  failPendingFlagWrite = false;
  ctx.PropertiesService.getScriptProperties = origGetProps;
  const rHeal1 = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:05:00+08:00").getTime() });
  assert.equal(rHeal1.selfHealedFlag, true, "應自動偵測 pending 列並將旗標自癒");
  assert.equal(rHeal1.sent, 1, "自癒後應立即將該列送出");
  assert.equal(propsStore.TG_QUEUE_PENDING, "0");

  // 定時 30 分鐘掃描自癒
  ctx.enqueueTelegramEvent_("ev_periodic_heal", "定時掃描自癒測試", ["30 分鐘自癒內容"], "2026/12/02");
  propsStore.TG_QUEUE_PENDING = "0";
  propsStore.TG_QUEUE_LAST_SCAN_MS = String(new Date("2026-12-02T15:05:00+08:00").getTime());

  const rFastBefore30m = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:10:00+08:00").getTime() });
  assert.equal(rFastBefore30m.skipped, true);
  assert.equal(rFastBefore30m.reason, "queue_empty_fast");

  const rPeriodicHealAfter30m = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:36:00+08:00").getTime() });
  assert.equal(rPeriodicHealAfter30m.isPeriodicScan, true, "滿 30 分鐘應觸發定時掃描");
  assert.equal(rPeriodicHealAfter30m.selfHealedFlag, true, "定時掃描發現 pending 列應自癒旗標");
  assert.equal(rPeriodicHealAfter30m.sent, 1, "自癒後應處理並送出該列");
  assert.equal(propsStore.TG_QUEUE_PENDING, "0");

  // 4. D-T10：通知狀態放在佇列列第 12 欄「已通知」（空白或 Y）
  //    測試：(a) 卡在 sending > 5 分鐘改成 unknown 之後中斷 -> 下一輪仍能找到該列；
  //          (b) 通知寫入失敗 -> 「已通知」維持空白，下一輪重試；
  //          (c) 釋放鎖寫通知期間若有並發新增/修改其他列，重新取鎖後只把這幾列的「已通知」(第 12 欄) 改成 Y，其他列與 TG_QUEUE_PENDING 不受影響！
  ctx.enqueueTelegramEvent_("ev_stuck_sending", "卡在 sending 測試", ["疑似逾時內容"], "2026/12/02");
  const stuckRowIdx = qSheet.getLastRow();
  // 將該列改為 sending，更新時間設為 15:30:00（距 15:36:00 已超過 5 分鐘）
  qSheet.getRange(stuckRowIdx, 7, 1, 5).setValues([["sending", "", "1", "", "2026/12/02 15:30:00"]]);

  // (a) 模擬把 sending 改成 unknown 之後、呼叫 writeIntelPart_ 之前執行中斷 (simulateInterruptBeforeNotice: true)
  const apiCallsBeforeStuck = apiCalls.length;
  const rStuckInterrupt = ctx.processTelegramQueue_({
    nowMs: new Date("2026-12-02T15:36:00+08:00").getTime(),
    simulateInterruptBeforeNotice: true,
  });
  assert.equal(rStuckInterrupt.staleSendingRecovered, 1, "應偵測到 1 筆卡在 sending > 5 分鐘的列");
  assert.equal(rStuckInterrupt.unknown, 1);
  assert.equal(apiCalls.length, apiCallsBeforeStuck, "卡在 sending 的列轉 unknown 後絕不得重送");
  const stuckRowAfterInterrupt = qSheet.getRange(stuckRowIdx, 1, 1, 12).getValues()[0];
  assert.equal(stuckRowAfterInterrupt[6], "unknown", "狀態已改為 unknown");
  assert.equal(stuckRowAfterInterrupt[11], "", "中斷時第 12 欄『已通知』仍為空白");
  assert.equal(propsStore.TG_PENDING_NOTICES, undefined, "D-T10：不使用 TG_PENDING_NOTICES 屬性");
  assert.equal(propsStore.TG_QUEUE_PENDING, "1", "尚有未通知的 unknown 列時 TG_QUEUE_PENDING 應為 '1'");

  // (b) 下一輪（15:36:30）：找到了狀態為 unknown 且「已通知」空白的列，但模擬寫入『每日情報』通知失敗
  const intelSheet = sheetMap["每日情報"];
  const origIntelGetRange = intelSheet.getRange.bind(intelSheet);
  let failIntelWrite = true;
  intelSheet.getRange = (row, col, numRows, numCols) => {
    const rng = origIntelGetRange(row, col, numRows, numCols);
    return Object.assign({}, rng, {
      setValues: (vals) => {
        if (failIntelWrite && row >= 2) {
          throw new Error("Simulated intel notice write failure");
        }
        return rng.setValues(vals);
      },
    });
  };

  const rNoticeFail = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:36:30+08:00").getTime() });
  assert.equal(rNoticeFail.noticesPendingCount, 1, "通知寫入失敗時仍剩 1 筆未通知 unknown 列");
  assert.equal(qSheet.getRange(stuckRowIdx, 12, 1, 1).getValues()[0][0], "", "通知寫入失敗時第 12 欄『已通知』必須保持空白");
  assert.equal(propsStore.TG_QUEUE_PENDING, "1", "通知寫入失敗後 TG_QUEUE_PENDING 維持 '1'");

  // (c) 第三輪（15:37:00）：恢復『每日情報』寫入正常，且模擬在釋放鎖寫通知期間（onBeforeNoticeWrite）有另一行程並發入列一筆新事件 ev_concurrent_new！
  //     驗證：重新取鎖後只把 stuckRowIdx 的第 12 欄改成 "Y"，並發新增的 ev_concurrent_new 完好無損，且 TG_QUEUE_PENDING 保持 "1"！
  failIntelWrite = false;
  intelSheet.getRange = origIntelGetRange;
  let concurrentRowIdx = 0;
  const col12Writes = [];
  qSheet.getRange = (row, col, numRows, numCols) => {
    const rng = origGetRange(row, col, numRows, numCols);
    return Object.assign({}, rng, {
      setValues: (vals) => {
        if (col === 12) col12Writes.push({ row, col, numRows, numCols, val: vals[0][0] });
        return rng.setValues(vals);
      },
    });
  };

  const rNoticeOkConcurrent = ctx.processTelegramQueue_({
    nowMs: new Date("2026-12-02T15:37:00+08:00").getTime(),
    onBeforeNoticeWrite: () => {
      // 在鎖釋放期間並發入列一筆新 pending 事件
      const rConc = ctx.enqueueTelegramEvent_("ev_concurrent_new", "並發新事件", ["並發內容"], "2026/12/02");
      assert.equal(rConc.ok, true);
      concurrentRowIdx = qSheet.getLastRow();
    },
  });
  qSheet.getRange = origGetRange;

  assert.equal(rNoticeOkConcurrent.noticesPendingCount, 0, "通知寫入成功後待通知數應歸零");
  assert.deepEqual(col12Writes, [{ row: stuckRowIdx, col: 12, numRows: 1, numCols: 1, val: "Y" }], "重新取鎖後只把該 unknown 列的第 12 欄改成 Y");
  assert.equal(qSheet.getRange(stuckRowIdx, 12, 1, 1).getValues()[0][0], "Y");
  assert.ok(concurrentRowIdx > stuckRowIdx, "並發入列的新列應存在於工作表尾部");
  const concRowVals = qSheet.getRange(concurrentRowIdx, 1, 1, 12).getValues()[0];
  assert.equal(concRowVals[2], "ev_concurrent_new", "並發新增的其他列不受影響");
  assert.equal(concRowVals[6], "pending", "並發新增列的狀態仍為 pending");
  assert.equal(propsStore.TG_QUEUE_PENDING, "1", "因有並發新增的 pending 列，TG_QUEUE_PENDING 必須維持 '1'");

  const intelRowsAfterRetry = intelSheet.getDataRange().getValues();
  const recoveredNotice = intelRowsAfterRetry.find(
    (r) => String(r[5]).startsWith("【通知】Telegram 訊息發送結果不明") && String(r[6]).includes("ev_stuck_sending")
  );
  assert.ok(recoveredNotice, `應成功寫入 unknown 列的【通知】：${JSON.stringify(intelRowsAfterRetry)}`);

  // 第四輪（15:38:00）：把並發入列的 ev_concurrent_new 送出，且已標記「已通知=Y」的 stuckRowIdx 不會再重複觸發通知，完成後 TG_QUEUE_PENDING 變為 "0"
  const intelCountBeforeRound4 = intelSheet.getLastRow();
  const rRound4 = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:38:00+08:00").getTime() });
  assert.equal(rRound4.sent, 1);
  assert.equal(rRound4.noticesPendingCount, 0);
  assert.equal(intelSheet.getLastRow(), intelCountBeforeRound4, "已通知=Y 的 unknown 列不會重複寫通知");
  assert.equal(propsStore.TG_QUEUE_PENDING, "0");

  // 5. D-T10 (s16c #3)：通知分批（超過 INTEL_SUMMARY_MAX_LEN = 1,500 字時自動拆成多組）與跨組寫入失敗時只標記成功組別的列為 Y
  assert.equal(ctx.INTEL_SUMMARY_MAX_LEN, 1500, "INTEL_SUMMARY_MAX_LEN 應為 1500");
  const manyUnknownSheetRows = [];
  for (let u = 1; u <= 30; u++) {
    const evName = `ev_bulk_unknown_long_event_name_${String(u).padStart(2, "0")}_测试事件摘要分批`;
    ctx.enqueueTelegramEvent_(evName, `大批量未知事件 #${u}`, [`內容 #${u}`], "2026/12/02");
    const rIdx = qSheet.getLastRow();
    // 直接將該列狀態設為 unknown，且第 12 欄「已通知」保持空白
    qSheet.getRange(rIdx, 7, 1, 5).setValues([["unknown", "", "1", "", "2026/12/02 15:39:00"]]);
    manyUnknownSheetRows.push({ sheetRow: rIdx, evName });
  }

  // 驗證 buildUnknownNoticeBatches_ 將 30 筆分成 2 組，且每組摘要長度皆 <= 1,500 字（不會被 writeIntelPart_ 截斷）
  const previewBatches = ctx.buildUnknownNoticeBatches_(
    manyUnknownSheetRows.map((x) => ({
      sheetRow: x.sheetRow,
      rowId: `id_${x.sheetRow}`,
      rowDate: "2026/12/02",
      rowEvKey: x.evName,
      rowSeq: "1",
    })),
    ctx.INTEL_SUMMARY_MAX_LEN
  );
  assert.equal(previewBatches.length, 2, "30 筆長事件名稱之 unknown 通知總長超過 1,500 字，應自動分成 2 組");
  assert.ok(previewBatches[0].summary.length <= 1500, `第 1 組摘要長度 (${previewBatches[0].summary.length}) 必須 <= 1500`);
  assert.ok(previewBatches[1].summary.length <= 1500, `第 2 組摘要長度 (${previewBatches[1].summary.length}) 必須 <= 1500`);
  const batch1RowCount = previewBatches[0].rows.length;
  const batch2RowCount = previewBatches[1].rows.length;
  assert.equal(batch1RowCount + batch2RowCount, 30);

  // 模擬跨組寫入失敗：第 1 組 writeIntelPart_ 成功，第 2 組 writeIntelPart_ 失敗！
  let intelNoticeCallSeq = 0;
  const origWriteIntelPart = ctx.writeIntelPart_;
  ctx.writeIntelPart_ = function (part, date, session, items, podcastEp, opts) {
    if (part === "通知") {
      intelNoticeCallSeq++;
      if (intelNoticeCallSeq === 2) {
        return { ok: false, error: "simulated_second_notice_batch_failure" };
      }
    }
    return origWriteIntelPart(part, date, session, items, podcastEp, opts);
  };

  propsStore.TG_QUEUE_PENDING = "1";
  const rCrossBatchFail = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:40:00+08:00").getTime() });
  ctx.writeIntelPart_ = origWriteIntelPart;

  assert.equal(rCrossBatchFail.noticeBatchesCount, 2);
  assert.equal(rCrossBatchFail.notifiedRowCount, batch1RowCount, "第 1 組成功、第 2 組失敗時，只標記第 1 組的列數");
  assert.equal(rCrossBatchFail.noticesPendingCount, batch2RowCount, "第 2 組的列數應保留為待通知");
  assert.equal(propsStore.TG_QUEUE_PENDING, "1", "尚有第 2 組未通知完成時 TG_QUEUE_PENDING 必須保持 '1'");

  // 核對工作表第 12 欄「已通知」：前 batch1RowCount 列必須為 "Y"，後 batch2RowCount 列必須仍為空白 ""
  for (let idx = 0; idx < manyUnknownSheetRows.length; idx++) {
    const sr = manyUnknownSheetRows[idx].sheetRow;
    const cell12 = qSheet.getRange(sr, 12, 1, 1).getValues()[0][0];
    if (idx < batch1RowCount) {
      assert.equal(cell12, "Y", `第 1 組的第 ${idx + 1} 筆 (row=${sr}) 應標記為 Y`);
    } else {
      assert.equal(cell12, "", `第 2 組的第 ${idx + 1} 筆 (row=${sr}) 因寫入失敗必須保持空白`);
    }
  }

  // 下一輪（15:41:00）：恢復正常寫入 -> 只處理剩下的第 2 組（batch2RowCount 筆），寫入成功後全部 30 筆的「已通知」皆為 "Y"，且每日情報完整包含全部 30 筆事件名稱無截斷遺漏！
  const rCrossBatchRecover = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:41:00+08:00").getTime() });
  assert.equal(rCrossBatchRecover.noticeBatchesCount, 1, "下一輪只需處理剩餘的 1 組");
  assert.equal(rCrossBatchRecover.notifiedRowCount, batch2RowCount);
  assert.equal(rCrossBatchRecover.noticesPendingCount, 0);
  assert.equal(propsStore.TG_QUEUE_PENDING, "0");

  const finalIntelText = JSON.stringify(intelSheet.getDataRange().getValues());
  for (let idx = 0; idx < manyUnknownSheetRows.length; idx++) {
    const sr = manyUnknownSheetRows[idx].sheetRow;
    assert.equal(qSheet.getRange(sr, 12, 1, 1).getValues()[0][0], "Y");
    assert.ok(finalIntelText.includes(manyUnknownSheetRows[idx].evName), `每日情報必須完整包含第 ${idx + 1} 筆事件名稱 (${manyUnknownSheetRows[idx].evName})，不得被 1500 字截斷遺漏`);
  }
});

test("階段 T-5 (D-T7)：技術體檢前一交易日比對（跨週末/休市日精準比對、前一交易日缺快照輸出『前一交易日無快照，無法比較』）與四類事件完整驗證", () => {
  const sentMessages = [];
  const rawNewsUrl = "https://mops.twse.com.tw/mops/web/t05st01?code=2330";

  const listHeader = new Array(30).fill("表頭");
  const listRow2330 = new Array(30).fill("");
  listRow2330[1] = "2026/12/02 13:35:00";
  listRow2330[10] = "2330";
  listRow2330[11] = "2330";
  listRow2330[16] = "12/02 13:35";
  listRow2330[17] = "上市";
  listRow2330[18] = 1050;
  listRow2330[19] = 20;
  listRow2330[20] = 0.0194;
  listRow2330[21] = 1040;
  listRow2330[22] = 1055;
  listRow2330[23] = 1035;
  listRow2330[24] = 1030;
  listRow2330[27] = 3500;

  const listRow2317 = new Array(30).fill("");
  listRow2317[1] = "2026/12/02 13:35:00";
  listRow2317[10] = "2317";
  listRow2317[11] = "2317";
  listRow2317[16] = "12/02 13:35";
  listRow2317[17] = "上市";
  listRow2317[18] = 190;
  listRow2317[19] = -10;
  listRow2317[20] = -0.05;
  listRow2317[21] = 195;
  listRow2317[22] = 196;
  listRow2317[23] = 188;
  listRow2317[24] = 200;
  listRow2317[27] = 5000;

  // 2026/12/02 是週三，前一交易日應為 2026/12/01（週二）。
  // 先測試 D-T7 測試項目 11-(a)：若快照只有 2026/11/27（缺少前一交易日 2026/12/01 的快照），不得拿更舊的 2026/11/27 來比，必須輸出「前一交易日無快照，無法比較」
  const { ctx, propsStore } = loadBackend({
    properties: {
      TELEGRAM_ENABLED: "Y",
      WEBAPP_TOKEN: VALID_WEBAPP,
      INTEL_TOKEN: VALID_INTEL,
      AI_SUMMARY_TOKEN: VALID_AI,
      TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      TG_TOPIC_20261202: "300",
      TG_DIAG_SNAPSHOT: JSON.stringify({
        byDate: {
          "2026/11/27": {
            "2330": { name: "台積電", scopeType: "持股", standCount: 1, standStatus: "立 1（觀察）", breakCount: 0, breakStatus: "無", defensePrice: 1000, close: 1030 },
          },
        },
      }),
    },
    sheets: {
      list: [listHeader, listRow2330, listRow2317],
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
      ],
      持股2: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2317", "鴻海", 400000, 2000, 200, 190, -20000, -0.05],
      ],
      題材對照: [
        ["代號", "名稱", "市場", "官方產業別", "概念題材", "題材來源", "確認狀態", "更新日"],
        ["2330", "台積電", "上市", "半導體業", "CoWoS", "使用者", "已確認", "2026/12/01"],
      ],
      消息原始: [
        ["日期", "代號", "題材", "標題", "連結", "來源名稱", "來源等級", "擷取時間"],
        ["2026/12/02", "'2330", "CoWoS", "台積電重訊", rawNewsUrl, "公開資訊觀測站(上市重訊)", "官方", "2026/12/02 07:05:00"],
      ],
    },
    fetch: (url, opts) => {
      const method = url.split("/").pop();
      const body = JSON.parse(opts.payload || "{}");
      if (method === "sendMessage") sentMessages.push(body);
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ ok: true, result: { message_id: sentMessages.length } }),
      };
    },
  });
  ctx.setupTelegramQueueSheet();

  // 驗證 getExpectedPrevTradingDay_：跨週末與國定假日
  // 2026/10/26 (週一) 為光復節補假休市，則 2026/10/27 (週二) 的前一交易日應跨過 10/26 休市與週末回到 2026/10/23 (週五)
  // 2026/12/25 (週五) 為行憲紀念日休市，則 2026/12/28 (週一) 的前一交易日應跨過週末與 12/25 休市回到 2026/12/24 (週四)
  assert.equal(ctx.getExpectedPrevTradingDay_("2026/10/27"), "2026/10/23", "遇國定假日與週末應往回找到真正的上一個交易日");
  assert.equal(ctx.getExpectedPrevTradingDay_("2026/12/28"), "2026/12/24", "遇週末與週五國定假日應往回找到週四交易日");
  assert.equal(ctx.getExpectedPrevTradingDay_("2026/12/02"), "2026/12/01");

  const diagItemsInput = [
    {
      code: "2330",
      name: "台積電",
      scopeType: "持股",
      date: "2026/12/02",
      close: 1050,
      barSource: "旺得富日K",
      standStatus: "立 2（試單）",
      breakStatus: "無",
      signal: { standCount: 2, breakCount: 0, defensePrice: 1015 },
      signalReasons: "立底：收盤 > 最大量K高點；立線：收盤 > MA20 且均線上揚",
      defensePriceText: "1015.00 (MA20)",
      defenseDistText: "3.3% (1.8x ATR)",
      nextDay: { summaryText: "明日 出場 ≤ 1010／入場 ≥ 1065（量 ≥ 3200 張）" },
    },
    {
      code: "2317",
      name: "鴻海",
      scopeType: "持股",
      date: "2026/12/02",
      close: 190,
      barSource: "盤中報價補值",
      standStatus: "無",
      breakStatus: "破 2（減碼）",
      signal: { standCount: 0, breakCount: 2, defensePrice: 185 },
      signalReasons: "破線：收盤 190 < MA20 196.00，第 3 日；破量低：收盤 190 < 最大量K低點 193",
      defensePriceText: "185.00 (波段低)",
      defenseDistText: "2.6% (1.1x ATR)",
      nextDay: { summaryText: "明日 出場 ≤ 184.5／入場 ≥ 196.5" },
    },
    {
      code: "2454",
      name: "聯發科",
      scopeType: "持股",
      date: "2026/12/02",
      close: 1260,
      barSource: "旺得富日K",
      standStatus: "立 1（觀察）",
      breakStatus: "無",
      signal: { standCount: 1, breakCount: 0, defensePrice: 1210 },
      signalReasons: "立線：收盤 > MA20 且均線上揚",
      defensePriceText: "1210.00 (MA20)",
      defenseDistText: "4.0% (1.5x ATR)",
      nextDay: { summaryText: "明日 出場 ≤ 1205／入場 ≥ 1295（量 ≥ 1500 張）" },
    },
    {
      code: "3008",
      name: "大立光",
      scopeType: "觀察",
      date: "2026/12/02",
      close: 2550,
      barSource: "旺得富日K",
      standStatus: "立 3（確認）",
      breakStatus: "無",
      signal: { standCount: 3, breakCount: 0, defensePrice: 2450 },
      signalReasons: "立底；立線；立勢：收盤 2550 > 波段高點 2500 且量比 1.50x ≥ 1.3x",
      defensePriceText: "2450.00 (MA20)",
      defenseDistText: "3.9% (1.6x ATR)",
      nextDay: { summaryText: "明日 出場 ≤ 2445／入場 -" },
    },
    {
      code: "2382",
      name: "廣達",
      scopeType: "觀察",
      date: "2026/12/01",
      close: 290,
      barSource: "資料未更新",
      standStatus: "立 3（確認）",
      breakStatus: "無",
      signal: { standCount: 3, breakCount: 0, defensePrice: 280 },
      signalReasons: "舊資料不應發送",
      defensePriceText: "280.00",
      defenseDistText: "3.4%",
      nextDay: { summaryText: "明日 出場 ≤ 279.5／入場 -" },
    },
  ];

  // (A) 當 2026/12/01（前一交易日）無快照時（即使有 2026/11/27 舊快照），必須輸出「前一交易日無快照，無法比較」
  const missingSnapBlocks = ctx.buildTelegramDiagnosisBlocks_(
    diagItemsInput.slice(0, 4),
    { "2330": { name: "台積電", standCount: 1 } },
    [],
    "2026/11/27",
    "2026/12/01"
  );
  const missingSnapText = missingSnapBlocks.join("\n\n");
  assert.ok(missingSnapText.includes("前一交易日無快照，無法比較"), `缺少前一交易日 (2026/12/01) 快照時必須顯示「前一交易日無快照，無法比較」，實際：${missingSnapText}`);
  assert.ok(!missingSnapText.includes("2026/11/27"), "不得拿非前一交易日的更舊快照來比對");

  // (B) 補上 2026/12/01（前一交易日）快照後，執行入列與發送，驗證完整變化比對
  propsStore.TG_DIAG_SNAPSHOT = JSON.stringify({
    byDate: {
      "2026/12/01": {
        "2330": { name: "台積電", scopeType: "持股", standCount: 1, standStatus: "立 1（觀察）", breakCount: 0, breakStatus: "無", defensePrice: 1000, close: 1030 },
        "2317": { name: "鴻海", scopeType: "持股", standCount: 1, standStatus: "立 1（觀察）", breakCount: 1, breakStatus: "破 1（警戒）", defensePrice: 195, close: 200 },
        "2454": { name: "聯發科", scopeType: "持股", standCount: 2, standStatus: "立 2（試單）", breakCount: 0, breakStatus: "無", defensePrice: 1200, close: 1280 },
        "3008": { name: "大立光", scopeType: "觀察", standCount: 0, standStatus: "無", breakCount: 0, breakStatus: "無", defensePrice: 2400, close: 2450 },
      },
    },
  });

  const rDiag = ctx.dispatchTelegramDiagnosisSummary_(diagItemsInput, "2026/12/02");
  assert.equal(rDiag.ok, true);
  assert.equal(rDiag.sentCount, 4, "未更新之 2382 必須被過濾，只入列今日 4 檔有效體檢");
  assert.equal(sentMessages.length, 0, "dispatchTelegramDiagnosisSummary_ 只入列不直接發送");

  ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T14:46:00+08:00").getTime() });
  assert.equal(sentMessages.length, 1);
  const diagText = sentMessages[0].text;

  // 核對錢袋 1/2/合計、前一交易日 (2026/12/01) 升級/降級/新出現/消失、破 2 以上、跌破前日防守價、觀察立 3、明日關鍵價
  assert.ok(diagText.includes("<b>錢袋 1</b>：今日損益 +$20,000（+1.94%）｜總市值 $1,050,000｜未實現 +$50,000（+5.00%）"), diagText);
  assert.ok(diagText.includes("<b>錢袋 2</b>：今日損益 -$20,000（-5.00%）｜總市值 $380,000｜未實現 -$20,000（-5.00%）"), diagText);
  assert.ok(diagText.includes("<b>合計</b>：今日損益 $0（0.00%）｜總市值 $1,430,000｜未實現 +$30,000（+2.14%）"), diagText);
  assert.ok(diagText.includes("2026/12/01"), "應比對前一交易日 2026/12/01 快照");
  assert.ok(diagText.includes("立升級(立1→立2)"));
  assert.ok(diagText.includes("立消失(立1→無)、破升級(破1→破2)"));
  assert.ok(diagText.includes("立降級(立2→立1)"));
  assert.ok(diagText.includes("立新出現(無→立3)"));
  assert.ok(diagText.includes("收盤 190 跌破前日防守價 195.00"));
  assert.ok(diagText.includes("觀察股立 3"));
  assert.ok(diagText.includes("明日 出場 ≤ 1010／入場 ≥ 1065（量 ≥ 3200 張）"));
  assert.ok(!diagText.includes("2382") && !diagText.includes("廣達"));

  // (C) 籌碼財報、AI 消息摘要、【通知】透過 writeIntelPart_ 入列並由 processTelegramQueue_ 發送
  sentMessages.length = 0;
  ctx.writeIntelPart_("籌碼財報", "2026/12/02", "盤後", [
    {
      cat: "三大法人",
      code: "2330",
      name: "台積電",
      title: "2026/12/02 三大法人買賣超",
      summary: "外資 +2,000 張　投信 +600 張（連買 4 日）　【投信連買 ≥ 3 日、土洋同買】",
      value: "+2,600 張（投信連買 ≥ 3 日、土洋同買）",
      src: "FinMind",
      level: "官方",
    },
    {
      cat: "三大法人",
      code: "2412",
      name: "中華電",
      title: "2026/12/02 三大法人買賣超",
      summary: "外資 +10 張（連買 1 日）　投信 0 張（持平）",
      value: "+10 張",
      src: "FinMind",
      level: "官方",
    },
  ]);
  ctx.writeIntelPart_("消息摘要", "2026/12/02", "早盤", [
    {
      cat: "個股",
      code: "2330",
      name: "台積電",
      title: "台積電傳擴大 CoWoS 產能",
      origTitle: "台積電重訊",
      summary: "市場傳出明年產能將倍增。",
      value: "產能倍增",
      url: rawNewsUrl,
      src: "公開資訊觀測站(上市重訊)",
      level: "官方",
      verify: true,
    },
  ]);
  const notice1 = {
    cat: "待查證",
    title: "【通知】第一則排程異常通知",
    summary: "早盤擷取部分來源逾時。",
    value: "逾時 1 項",
    src: "系統監控",
    level: "官方",
    verify: true,
  };
  const notice2 = {
    cat: "待查證",
    title: "【通知】第二則參數調整建議",
    summary: "破 2 後 10 日內收復比例偏高。",
    value: "誤報率 55%",
    src: "系統監控",
    level: "官方",
    verify: true,
  };
  ctx.writeIntelPart_("通知", "2026/12/02", "早盤", [notice1]);
  ctx.writeIntelPart_("通知", "2026/12/02", "盤後", [notice1, notice2]); // 只入列新增的 notice2

  assert.equal(sentMessages.length, 0, "writeIntelPart_ 只入列不直接呼叫 Telegram API");
  ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T20:35:00+08:00").getTime() });
  assert.equal(sentMessages.length, 4, "籌碼財報(1) + 消息摘要(1) + 通知1(1) + 通知2(1) 共 4 則");
  assert.ok(sentMessages[0].text.includes("2330 台積電") && !sentMessages[0].text.includes("2412"));
  assert.ok(sentMessages[1].text.includes("【需查證】"));
  assert.ok(sentMessages[2].text.includes("第一則排程異常通知"));
  assert.ok(sentMessages[3].text.includes("第二則參數調整建議") && !sentMessages[3].text.includes("第一則排程異常通知"));
});

test("階段 T (#12 / s17 追加)：每日 50 則通知上限已滿與跨批中途達上限時，unknown 列不標 Y、保留 TG_QUEUE_PENDING=1，並以固定上限通知取代最舊通知", () => {
  // 情境 A：當日「每日情報」的通知已滿 50 則時，unknown 列不得標記為 Y，且寫入「【通知】今日通知已達上限，部分 Telegram 異常未列出」取代當日最舊一則通知
  {
    const existing50Notices = [
      ["日期", "時段", "分類", "代號", "名稱", "標題", "摘要", "數值", "來源連結", "來源名稱", "來源等級", "時間碼", "需查證", "寫入時間", "部分", "原標題"],
    ];
    for (let i = 1; i <= 50; i++) {
      existing50Notices.push([
        "2026/12/02",
        "盤後",
        "待查證",
        "",
        "",
        `【通知】既有通知 #${i}`,
        `既有摘要 #${i}`,
        "系統提醒",
        "",
        "系統監控",
        "官方",
        "",
        "是",
        `2026/12/02 10:00:${String(i).padStart(2, "0")}`,
        "通知",
        "",
      ]);
    }

    const { ctx, sheetMap } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
        TG_QUEUE_PENDING: "1",
      },
      sheets: {
        每日情報: existing50Notices,
        TG佇列: [
          ["id", "日期", "事件鍵", "序號", "內容", "內容雜湊", "狀態", "notBefore", "嘗試次數", "message_id", "更新時間", "已通知"],
          ["id_cap_full_1", "2026/12/02", "籌碼財報", "1", "<b>籌碼1</b>", "h_cap_1", "unknown", "", "1", "", "2026/12/02 15:01:00", ""],
        ],
      },
    });

    const res = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:05:00+08:00").getTime() });
    assert.equal(res.ok, true);
    assert.equal(
      sheetMap["TG佇列"]._data[1][11],
      "",
      "當日 50 則通知上限已滿被擋下 (droppedByCap > 0) 時，絕不可將該列標記為 Y"
    );
    assert.equal(
      ctx.PropertiesService.getScriptProperties().getProperty("TG_QUEUE_PENDING"),
      "1",
      "尚有未成功寫入通知的 unknown 列時，TG_QUEUE_PENDING 必須維持為 '1'"
    );

    const intelRows = sheetMap["每日情報"]._data.slice(1);
    assert.equal(intelRows.length, 50, "每日情報通知總數仍維持 50 則上限");
    assert.ok(
      !intelRows.some((r) => String(r[5]) === "【通知】既有通知 #1"),
      "最舊的第 1 則通知應被取代"
    );
    const capOverflowRow = intelRows.find((r) => String(r[5]) === "【通知】今日通知已達上限，部分 Telegram 異常未列出");
    assert.ok(capOverflowRow, "必須寫入固定標題『【通知】今日通知已達上限，部分 Telegram 異常未列出』");
  }

  // 情境 B：跨多批處理時中途達到 50 則上限（既有 49 則通知 + 分成 2 批的 unknown 列：第 1 批成功寫入第 50 則並標 Y，第 2 批被上限擋下不標 Y 並寫入上限警告）
  {
    const existing49Notices = [
      ["日期", "時段", "分類", "代號", "名稱", "標題", "摘要", "數值", "來源連結", "來源名稱", "來源等級", "時間碼", "需查證", "寫入時間", "部分", "原標題"],
    ];
    for (let i = 1; i <= 49; i++) {
      existing49Notices.push([
        "2026/12/02",
        "盤後",
        "待查證",
        "",
        "",
        `【通知】既有通知 #${i}`,
        `既有摘要 #${i}`,
        "系統提醒",
        "",
        "系統監控",
        "官方",
        "",
        "是",
        `2026/12/02 10:00:${String(i).padStart(2, "0")}`,
        "通知",
        "",
      ]);
    }

    const queueRows = [
      ["id", "日期", "事件鍵", "序號", "內容", "內容雜湊", "狀態", "notBefore", "嘗試次數", "message_id", "更新時間", "已通知"],
    ];
    const longEventSuffix = "長事件鍵名稱_" + "A".repeat(380);
    for (let i = 1; i <= 5; i++) {
      queueRows.push([
        `id_mid_${i}`,
        "2026/12/02",
        `ev_${i}_${longEventSuffix}`,
        "1",
        `<b>通知${i}</b>`,
        `h_mid_${i}`,
        "unknown",
        "",
        "1",
        "",
        "2026/12/02 16:01:00",
        "",
      ]);
    }

    const { ctx, sheetMap } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
        TG_QUEUE_PENDING: "1",
      },
      sheets: {
        每日情報: existing49Notices,
        TG佇列: queueRows,
      },
    });

    const resMid = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T16:05:00+08:00").getTime() });
    assert.equal(resMid.ok, true);

    const qData = sheetMap["TG佇列"]._data;
    // 第 1 批（前 3 筆）摘要 <= 1500 字，成功寫入第 50 則通知並標為 Y；第 2 批（後 2 筆）遇到 50 則上限 droppedByCap > 0，不標為 Y
    assert.equal(qData[1][11], "Y", "第 1 批成功寫入第 50 則通知，應標為 Y");
    assert.equal(qData[2][11], "Y", "第 1 批成功寫入第 50 則通知，應標為 Y");
    assert.equal(qData[3][11], "Y", "第 1 批成功寫入第 50 則通知，應標為 Y");
    assert.equal(qData[4][11], "", "第 2 批因達 50 則上限被擋下，不得標為 Y");
    assert.equal(qData[5][11], "", "第 2 批因達 50 則上限被擋下，不得標為 Y");
    assert.equal(ctx.PropertiesService.getScriptProperties().getProperty("TG_QUEUE_PENDING"), "1", "第 2 批尚未標 Y，TG_QUEUE_PENDING 必須保持為 '1'");

    const intelRowsMid = sheetMap["每日情報"]._data.slice(1);
    assert.equal(intelRowsMid.length, 50);
    assert.ok(
      intelRowsMid.some((r) => String(r[5]) === "【通知】今日通知已達上限，部分 Telegram 異常未列出"),
      "中途達上限時亦應寫入上限提醒通知取代最舊一則"
    );
  }

  // 情境 C (s17b #4)：資料逆序、缺時間與同時間，以及上限提醒寫入失敗時回傳錯誤並保留待處理狀態
  {
    // 建立 50 則「時間逆序」（#1 為最新 10:50，#50 為較舊 10:01），且將 #20 與 #35 設為「缺時間 ""」
    const reverse50Notices = [
      ["日期", "時段", "分類", "代號", "名稱", "標題", "摘要", "數值", "來源連結", "來源名稱", "來源等級", "時間碼", "需查證", "寫入時間", "部分", "原標題"],
    ];
    for (let i = 1; i <= 50; i++) {
      const revSec = 51 - i; // #1 -> 10:00:50 (最新), #50 -> 10:00:01 (有時間中最舊)
      const wt = i === 20 || i === 35 ? "" : `2026/12/02 10:00:${String(revSec).padStart(2, "0")}`;
      reverse50Notices.push([
        "2026/12/02",
        "盤後",
        "待查證",
        "",
        "",
        `【通知】逆序通知 #${i}`,
        `逆序摘要 #${i}`,
        "系統提醒",
        "",
        "系統監控",
        "官方",
        "",
        "是",
        wt,
        "通知",
        "",
      ]);
    }

    const { ctx: ctxRev, sheetMap: smRev } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
        TG_QUEUE_PENDING: "1",
      },
      sheets: {
        每日情報: reverse50Notices,
        TG佇列: [
          ["id", "日期", "事件鍵", "序號", "內容", "內容雜湊", "狀態", "notBefore", "嘗試次數", "message_id", "更新時間", "已通知"],
          ["id_rev_1", "2026/12/02", "籌碼財報", "1", "<b>籌碼1</b>", "h_rev_1", "unknown", "", "1", "", "2026/12/02 15:01:00", ""],
        ],
      },
    });

    // 第 1 次觸發 replaceOldestOnCap：缺時間的 #20 與 #35 排最前，且相同（皆缺時間）時依列順序應先取代 #20（不得誤刪第 1 列 #1）
    const res1 = ctxRev.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:05:00+08:00").getTime() });
    assert.equal(res1.ok, true);
    let rowsNow = smRev["每日情報"]._data.slice(1);
    assert.ok(rowsNow.some((r) => String(r[5]) === "【通知】逆序通知 #1"), "時間較新的第 1 列 (#1) 絕不可被誤刪");
    assert.ok(!rowsNow.some((r) => String(r[5]) === "【通知】逆序通知 #20"), "缺時間且列順序最前的 #20 應最先被取代");
    assert.ok(rowsNow.some((r) => String(r[5]) === "【通知】逆序通知 #35"), "同為缺時間但列順序在後的 #35 尚未被取代");

    // 測試再寫入另一則不同標題的 replaceOldestOnCap 通知：此時應取代剩餘唯一缺時間的 #35；再下一則應取代有時間中最舊的 #50 (10:00:01)
    ctxRev.writeIntelPart_(
      "通知",
      "2026/12/02",
      "盤後",
      [{ cat: "待查證", title: "【通知】上限測試替換A", summary: "替換 #35", src: "系統", level: "官方", verify: true }],
      null,
      { skipTelegramEnqueue: true, replaceOldestOnCap: true }
    );
    rowsNow = smRev["每日情報"]._data.slice(1);
    assert.ok(!rowsNow.some((r) => String(r[5]) === "【通知】逆序通知 #35"), "第 2 次應取代缺時間的 #35");
    assert.ok(rowsNow.some((r) => String(r[5]) === "【通知】逆序通知 #50"), "#50 尚未被取代");

    ctxRev.writeIntelPart_(
      "通知",
      "2026/12/02",
      "盤後",
      [{ cat: "待查證", title: "【通知】上限測試替換B", summary: "替換最舊時間 #50", src: "系統", level: "官方", verify: true }],
      null,
      { skipTelegramEnqueue: true, replaceOldestOnCap: true }
    );
    rowsNow = smRev["每日情報"]._data.slice(1);
    assert.ok(!rowsNow.some((r) => String(r[5]) === "【通知】逆序通知 #50"), "全部皆有時間時，應依 writtenAt 由舊到新取代最舊的 #50 (10:00:01)");
    assert.ok(rowsNow.some((r) => String(r[5]) === "【通知】逆序通知 #1"), "最新的 #1 (10:00:50) 仍保留");

    // 驗證當上限提醒本身寫入失敗（如寫入鎖忙碌 busy）時，processTelegramQueue_ 回傳 ok: false 與錯誤原因，並保留 TG_QUEUE_PENDING="1" 與待處理狀態供下一輪重試
    const origWriteIntelPart = ctxRev.writeIntelPart_;
    ctxRev.writeIntelPart_ = function (part, date, session, items, podcastEp, opts) {
      if (opts && opts.replaceOldestOnCap) {
        return { ok: false, error: "busy" };
      }
      return origWriteIntelPart(part, date, session, items, podcastEp, opts);
    };
    const resCapFail = ctxRev.processTelegramQueue_({ nowMs: new Date("2026-12-02T15:10:00+08:00").getTime() });
    assert.equal(resCapFail.ok, false, "上限提醒寫入失敗時必須回傳 ok: false");
    assert.equal(resCapFail.error, "busy");
    assert.equal(resCapFail.hasMorePending, true);
    assert.equal(smRev["TG佇列"]._data[1][11], "", "佇列列仍未標 Y");
    assert.equal(
      ctxRev.PropertiesService.getScriptProperties().getProperty("TG_QUEUE_PENDING"),
      "1",
      "必須保留 TG_QUEUE_PENDING='1' 待下一輪重試"
    );
    ctxRev.writeIntelPart_ = origWriteIntelPart;
  }
});
