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
  const sendMsgCallsAfterMod = apiCalls.filter((c) => c.method === "sendMessage");
  assert.ok(sendMsgCallsAfterMod[sendMsgCallsAfterMod.length - 1].body.text.includes("📊 籌碼財報重點（更新）"), "同日同事件內容異動重送時標題必須標註（更新）");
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
    now: new Date("2026-12-02T15:00:00+08:00"),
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
    now: new Date("2026-12-02T14:45:00+08:00"),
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

  ctx.processTelegramQueue_({ nowMs: new Date("2026-12-02T14:46:00+08:00").getTime(), maxItems: 10 });
  assert.equal(sentMessages.length, 7, "s20：應依序送出 7 則拆分訊息");
  const diagText = sentMessages.map((m) => m.text).join("\n\n");

  // 核對錢袋 1/2/合計、前一交易日 (2026/12/01) 升級/降級、破 2 以上、跌破前日防守價、觀察立 3 (併入立2以上)、明日關鍵價
  assert.ok(diagText.includes("錢袋 1：今日損益 <b>+$20,000（+1.94%）</b>｜總市值 $1,050,000｜未實現 +$50,000（+5.00%）"), diagText);
  assert.ok(diagText.includes("錢袋 2：今日損益 <b>-$20,000（-5.00%）</b>｜總市值 $380,000｜未實現 -$20,000（-5.00%）"), diagText);
  assert.ok(diagText.includes("合計：今日損益 <b>$0（0.00%）</b>｜總市值 $1,430,000｜未實現 +$30,000（+2.14%）"), diagText);
  assert.ok(diagText.includes("本次：跌破防守 1｜升級 2｜降級 2｜立2以上 2｜破2以上 1"), diagText);
  assert.ok(diagText.includes("<b>立1 → 立2</b>"));
  assert.ok(diagText.includes("<b>無 → 立3</b>"));
  assert.ok(diagText.includes("<b>立1＋破1 → 破2</b>"));
  assert.ok(diagText.includes("<b>立2 → 立1</b>"));
  assert.ok(diagText.includes("收盤 <b>190</b> 跌破前日防守 <b>195</b>"));
  assert.ok(diagText.includes("<b>🔴 立3</b>"));
  assert.ok(diagText.includes("<b>🟢 破2</b>"));
  assert.ok(diagText.includes("明日 出場 ≤ <b>1010</b>／入場 ≥ <b>1065</b>（量 ≥ 3200 張）"));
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
      now: new Date("2026-12-02T15:05:00+08:00"),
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
      now: new Date("2026-12-02T16:05:00+08:00"),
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
      now: new Date("2026-12-02T15:05:00+08:00"),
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

test("s20 (#1, #2, #3)：體檢快照工作表（upsert 不重複、保留 10 個交易日、工作表缺失略過、未啟用不寫、單次 setValues）、遷移（屬性退路 + 覆寫前技術體檢補成立原因）與 40檔x10天容量 / TG_DIAG_SENT 8KB 降級", () => {
  // 1. 工作表不存在時：讀寫一律靜默略過、記一行日誌，不得拋錯或自動建立工作表；且絕不寫入 TG_DIAG_SNAPSHOT 屬性
  {
    const { ctx, sheetMap, propsStore, logs } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      },
      sheets: {},
    });
    const wRes = ctx.saveTelegramDiagSnapshotForDay_("2026/12/03", [
      {
        code: "2330",
        name: "台積電",
        scopeType: "持股",
        close: 1080,
        standStatus: "立 2（試單）",
        breakStatus: "無",
        signal: { standCount: 2, breakCount: 0, defensePrice: 1050 },
        signalReasons: "立底；立線",
      },
    ]);
    assert.equal(wRes, false, "體檢快照工作表不存在時應靜默回傳 false");
    assert.equal(sheetMap["體檢快照"], undefined, "不得自動建立體檢快照工作表");
    assert.equal(propsStore.TG_DIAG_SNAPSHOT, undefined, "新版絕不得寫入 TG_DIAG_SNAPSHOT 屬性");
    assert.ok(logs.some((l) => l.includes("體檢快照") && l.includes("略過")), "應記一行日誌說明略過");

    const rRes = ctx.loadPrevDiagSnapshotForTelegram_("2026/12/02");
    assert.equal(rRes.dateKey, "");
    assert.equal(rRes.map, null);
  }

  // 2. TELEGRAM_ENABLED 未啟用時不寫快照（即使體檢快照工作表已建立）
  {
    const { ctx, sheetMap, propsStore } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "N",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      },
      sheets: {},
    });
    const initRes = ctx.initDiagSnapshotSheet();
    assert.equal(initRes.ok, true);
    assert.equal(initRes.created, true);
    assert.equal(sheetMap["體檢快照"].isSheetHidden(), true, "initDiagSnapshotSheet 應建立並隱藏工作表");

    const wDisabled = ctx.saveTelegramDiagSnapshotForDay_("2026/12/03", [
      { code: "2330", name: "台積電", scopeType: "持股", close: 1080, standStatus: "立 1", breakStatus: "無" },
    ]);
    assert.equal(wDisabled, false);
    assert.equal(sheetMap["體檢快照"].getLastRow(), 1, "TELEGRAM_ENABLED !== 'Y' 時不得寫入體檢快照");
    assert.equal(propsStore.TG_DIAG_SNAPSHOT, undefined);
  }

  // 3. Upsert 同日同代號不重複、公式注入防護、單次寫入只用 1 次 setValues、保留最近 10 個交易日（40 檔 × 10 天容量驗證）
  {
    const { ctx, sheetMap, propsStore } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      },
      sheets: {},
    });
    ctx.initDiagSnapshotSheet();
    const snapSheet = sheetMap["體檢快照"];

    // 攔截 setValues 次數，驗證每次 saveTelegramDiagSnapshotForDay_ 只呼叫 1 次 setValues
    let setValuesCallCount = 0;
    const origGetRange = snapSheet.getRange.bind(snapSheet);
    snapSheet.getRange = (row, col, numRows, numCols) => {
      const rng = origGetRange(row, col, numRows, numCols);
      return Object.assign({}, rng, {
        setValues: (vals) => {
          setValuesCallCount++;
          return rng.setValues(vals);
        },
      });
    };

    // 先寫入 2026/12/03 的 2 檔（含惡意公式開頭文字）
    setValuesCallCount = 0;
    const ok1 = ctx.saveTelegramDiagSnapshotForDay_(
      "2026/12/03",
      [
        {
          code: "2330",
          name: "=CMD|' /C calc'!A0",
          scopeType: "持股",
          close: 1050,
          standStatus: "立 1（觀察）",
          breakStatus: "無",
          signal: { standCount: 1, breakCount: 0, defensePrice: 1015 },
          signalReasons: "+惡意成立原因 v1",
        },
        {
          code: "2317",
          name: "鴻海",
          scopeType: "持股",
          close: 195,
          standStatus: "無",
          breakStatus: "破 1（警戒）",
          signal: { standCount: 0, breakCount: 1, defensePrice: 190 },
          signalReasons: "破線第 3 日",
        },
      ],
      null,
      "2026/12/03 14:45:00"
    );
    assert.equal(ok1, true);
    assert.equal(setValuesCallCount, 1, "單次寫入只能呼叫 1 次 setValues");
    assert.equal(snapSheet.getLastRow(), 3, "表頭 1 列 + 資料 2 列");

    // 同日重跑 upsert 2330（更新收盤價與成立原因）並新增 2454：2330 不重複加列！
    setValuesCallCount = 0;
    const ok2 = ctx.saveTelegramDiagSnapshotForDay_(
      "2026/12/03",
      [
        {
          code: "2330",
          name: "台積電",
          scopeType: "持股",
          close: 1080,
          standStatus: "立 2（試單）",
          breakStatus: "無",
          signal: { standCount: 2, breakCount: 0, defensePrice: 1030 },
          signalReasons: "立底；立線（重跑更新）",
        },
        {
          code: "2454",
          name: "聯發科",
          scopeType: "觀察",
          close: 1260,
          standStatus: "立 3（確認）",
          breakStatus: "無",
          signal: { standCount: 3, breakCount: 0, defensePrice: 1200 },
          signalReasons: "三立確認",
        },
      ],
      null,
      "2026/12/03 15:15:00"
    );
    assert.equal(ok2, true);
    assert.equal(setValuesCallCount, 1, "Upsert 重寫同樣只能呼叫 1 次 setValues");
    assert.equal(snapSheet.getLastRow(), 4, "同日重跑 2330 覆蓋原列 + 2317 保留 + 2454 新增 = 共 3 筆資料列");

    const rowsAfterUpsert = snapSheet._data.slice(1);
    assert.equal(rowsAfterUpsert[0][0], "'2026/12/03", "日期應加單引號文字前綴");
    assert.equal(rowsAfterUpsert[0][1], "'2330", "代號應加單引號文字前綴");
    assert.equal(rowsAfterUpsert[0][4], 2, "2330 立數應更新為 2");
    assert.equal(rowsAfterUpsert[0][9], 1080, "2330 收盤價應更新為 1080");
    assert.equal(rowsAfterUpsert[0][10], "立底；立線（重跑更新）", "2330 成立原因應更新");

    // 驗證公式注入防護：寫一筆 = 開頭的文字，確認開頭加上單引號 '
    ctx.saveTelegramDiagSnapshotForDay_("2026/12/03", [
      {
        code: "9999",
        name: "=EVIL()",
        scopeType: "@SCOPE",
        close: 50,
        standStatus: "+STAND",
        breakStatus: "-BREAK",
        signal: { standCount: 0, breakCount: 0, defensePrice: 48 },
        signalReasons: "=SUM(A1:A10)",
      },
    ]);
    const evilRow = snapSheet._data.find((r) => String(r[1]).includes("9999"));
    assert.ok(String(evilRow[2]).startsWith("'="), "名稱必須經 intelStr_ 防護公式注入");
    assert.ok(String(evilRow[3]).startsWith("'@"), "對象類別必須經 intelStr_ 防護公式注入");
    assert.ok(String(evilRow[10]).startsWith("'="), "成立原因必須經 intelStr_ 防護公式注入");

    // 模擬 40 檔、連續 12 個交易日的快照寫入：確認只保留最近 10 個交易日（400 列），且不寫入 TG_DIAG_SNAPSHOT 屬性
    snapSheet.getRange(2, 1, snapSheet.getLastRow() - 1, 12).clearContent();
    const tradingDays12 = [
      "2026/11/18",
      "2026/11/19",
      "2026/11/20",
      "2026/11/23",
      "2026/11/24",
      "2026/11/25",
      "2026/11/26",
      "2026/11/27",
      "2026/11/30",
      "2026/12/01",
      "2026/12/02",
      "2026/12/03",
    ];
    for (const dKey of tradingDays12) {
      const items40 = [];
      for (let s = 1; s <= 40; s++) {
        items40.push({
          code: String(2000 + s),
          name: `測試股${s}`,
          scopeType: s <= 20 ? "持股" : "觀察",
          close: 100 + s,
          standStatus: "立 1（觀察）",
          breakStatus: "無",
          signal: { standCount: 1, breakCount: 0, defensePrice: 95 + s },
          signalReasons: `${dKey} 收盤 > MA20 且 MA20 上彎，量能溫和放大`,
        });
      }
      setValuesCallCount = 0;
      const saved = ctx.saveTelegramDiagSnapshotForDay_(dKey, items40);
      assert.equal(saved, true);
      assert.equal(setValuesCallCount, 1);
    }

    assert.equal(propsStore.TG_DIAG_SNAPSHOT, undefined, "40 檔 x 12 天寫入期間絕不得寫入 TG_DIAG_SNAPSHOT 屬性");
    const keptRows = snapSheet._data.slice(1);
    assert.equal(keptRows.length, 400, "只保留最近 10 個交易日 x 40 檔 = 400 列");
    const distinctDates = Array.from(new Set(keptRows.map((r) => String(r[0]).replace(/^'/, "")))).sort();
    assert.deepEqual(distinctDates, tradingDays12.slice(2), "最舊的 11/18、11/19 應被移除，只留最近 10 個交易日");

    // 讀取前一交易日 2026/12/02 的全部列，確認結構與 reasons 完整
    const loaded1202 = ctx.loadPrevDiagSnapshotForTelegram_("2026/12/02");
    assert.equal(loaded1202.dateKey, "2026/12/02");
    assert.equal(loaded1202.source, "sheet");
    assert.equal(Object.keys(loaded1202.map).length, 40);
    assert.equal(loaded1202.map["2001"].reasons, "2026/12/02 收盤 > MA20 且 MA20 上彎，量能溫和放大");
    assert.equal(loaded1202.map["2001"].standCount, 1);
    assert.equal(loaded1202.map["2001"].defensePrice, 96);
  }

  // 4. 遷移測試：工作表沒有前一日資料時，先讀舊屬性 TG_DIAG_SNAPSHOT（無成立原因），並以覆寫前的「技術體檢」列補成立原因（只採資料日 === 前一交易日的列）
  {
    const { ctx, propsStore } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
        TG_DIAG_SNAPSHOT: JSON.stringify({
          byDate: {
            "2026/12/02": {
              "2330": { name: "台積電", scopeType: "持股", standCount: 1, standStatus: "立 1（觀察）", breakCount: 0, breakStatus: "無", defensePrice: 1050, close: 1080 },
              "2317": { name: "鴻海", scopeType: "持股", standCount: 0, standStatus: "無", breakCount: 1, breakStatus: "破 1（警戒）", defensePrice: 190, close: 195 },
              "2454": { name: "聯發科", scopeType: "持股", standCount: 1, standStatus: "立 1（觀察）", breakCount: 0, breakStatus: "無", defensePrice: 1200, close: 1250 },
            },
          },
        }),
      },
      sheets: {},
    });
    ctx.initDiagSnapshotSheet(); // 體檢快照為空表（無 2026/12/02 資料）

    const makeDiagSheetRow = (code, name, scope, dateStr, close, standSt, breakSt, reasons, defTxt, barSrc) => {
      const r = new Array(ctx.DIAGNOSIS_HEADERS.length).fill("");
      r[0] = "'" + code;
      r[1] = name;
      r[2] = scope;
      r[3] = "上市";
      r[4] = "'" + dateStr;
      r[5] = close;
      r[29] = standSt;
      r[30] = breakSt;
      r[31] = reasons;
      r[32] = defTxt;
      r[35] = barSrc || "旺得富日K";
      return r;
    };

    const prevSheetRowsByCode = {
      // 2330：資料日為前一交易日 2026/12/02 -> 應成功補上成立原因
      "2330": makeDiagSheetRow("2330", "台積電", "持股", "2026/12/02", 1080, "立 1（觀察）", "無", "收盤 1080 > MA20 1050 且 MA20 上彎", "1050.00 (MA20)"),
      // 2317：資料日為更舊的 2026/12/01（非前一交易日）-> 絕不可採用該列的舊成立原因！
      "2317": makeDiagSheetRow("2317", "鴻海", "持股", "2026/12/01", 195, "無", "破 1（警戒）", "過期原因不可採用", "190.00"),
      // 3008：屬性裡沒有（例如前一日屬性已滿寫入失敗），但技術體檢工作表有 2026/12/02 的列 -> 應從技術體檢補齊分級與成立原因
      "3008": makeDiagSheetRow("3008", "大立光", "觀察", "2026/12/02", 2400, "立 2（試單）", "無", "立底；立線", "2350.00"),
      // 2454：不在技術體檢內 -> reasons 維持空字串，訊息中必須顯示「前日：無成立原因紀錄」
    };

    const migLoaded = ctx.loadPrevDiagSnapshotForTelegram_("2026/12/02", prevSheetRowsByCode);
    assert.equal(migLoaded.dateKey, "2026/12/02");
    assert.equal(migLoaded.source, "property");
    assert.equal(migLoaded.map["2330"].reasons, "收盤 1080 > MA20 1050 且 MA20 上彎", "資料日等於前一交易日時應補上成立原因");
    assert.equal(migLoaded.map["2317"].reasons, "", "資料日不等於前一交易日時不得採用該列成立原因");
    assert.equal(migLoaded.map["2454"].reasons, "", "無成立原因時為空字串");
    assert.equal(migLoaded.map["3008"].standCount, 2, "技術體檢有前一日列時應補齊分級");
    assert.equal(migLoaded.map["3008"].reasons, "立底；立線");
    assert.equal(migLoaded.map["3008"].defensePrice, 2350);

    // 驗證當前日成立原因不存在時，升級/降級區塊輸出「前日：無成立原因紀錄」而非省略整行
    const builtMig = ctx.buildTelegramDiagnosisMessages_(
      [
        {
          code: "2330",
          name: "台積電",
          scopeType: "持股",
          date: "2026/12/03",
          close: 1125,
          standStatus: "立 2（試單）",
          breakStatus: "無",
          signal: { standCount: 2, breakCount: 0, defensePrice: 1080 },
          signalReasons: "收盤 1125 > MA20 1098 且 MA20 上彎；收盤 > 波段高 1110，量 1.4 倍",
          defensePriceText: "1080",
          defenseDistText: "3.2%",
        },
        {
          code: "2454",
          name: "聯發科",
          scopeType: "持股",
          date: "2026/12/03",
          close: 1300,
          standStatus: "立 2（試單）",
          breakStatus: "無",
          signal: { standCount: 2, breakCount: 0, defensePrice: 1230 },
          signalReasons: "立底；立線",
          defensePriceText: "1230",
          defenseDistText: "5.4%",
        },
      ],
      migLoaded.map,
      [],
      migLoaded.dateKey,
      "2026/12/02",
      { runInfo: { kind: "scheduled", at: "14:45" } }
    );
    const upgMsg = builtMig.messages.find((m) => m.eventKey === "diag_upgrade");
    const upgText = upgMsg.stableBlocks.join("\n\n");
    assert.ok(
      upgText.includes("前日（12/02）：收盤 1080 &gt; MA20 1050 且 MA20 上彎"),
      `有前日原因時應顯示前日（12/02）成立條件：${upgText}`
    );
    assert.ok(
      upgText.includes("前日：無成立原因紀錄"),
      `無前日原因時必須顯示「前日：無成立原因紀錄」，不得省略：${upgText}`
    );
  }

  // 5. 容量與降級：TG_DIAG_SENT_<日期> 超過 8KB 或讀取失敗時，變動行正確降級為「🔁 本則內容有變動（明細無法比對）」，且跨日自動刪除舊的 TG_DIAG_SENT_*
  {
    const sentMessages = [];
    const { ctx, propsStore } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
        TG_TOPIC_20261203: "500",
        TG_DIAG_SENT_20261202: JSON.stringify({ diag_stand2: { "2330": "old_yesterday" } }),
        // 預先塞入超過 8KB (9,000 bytes) 的當日屬性，模擬 > 8KB 降級情境
        TG_DIAG_SENT_20261203: JSON.stringify({ padding: "X".repeat(9000) }),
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
    ctx.initDiagSnapshotSheet();

    // 驗證讀取超過 8KB 的 TG_DIAG_SENT_20261203 時標記為 degraded
    const readOver8k = ctx.readTelegramDiagSentStore_("20261203");
    assert.equal(readOver8k.degraded, true);
    assert.equal(readOver8k.reason, "exceeds_8kb");

    // 先在 TG佇列 放一筆已送出的 diag_overview 與 diag_stand2 舊版，再呼叫 sendTelegramDiagnosisSummary_ 觸發重送
    ctx.enqueueTelegramEvent_("diag_overview", "💰 帳戶總覽", ["舊版總覽"], "2026/12/03");
    ctx.enqueueTelegramEvent_("diag_stand2", "🔴 立2以上（1 檔）", ["舊版區塊"], "2026/12/03", {
      hashSource: "old_hash_source",
    });
    ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T14:46:00+08:00").getTime(), maxItems: 10 });
    sentMessages.length = 0;

    // 恢復塞入 > 8KB 屬性，並執行重跑發送
    propsStore.TG_DIAG_SENT_20261203 = JSON.stringify({ padding: "X".repeat(9000) });
    const rDegraded = ctx.sendTelegramDiagnosisSummary_(
      [
        {
          code: "2330",
          name: "台積電",
          scopeType: "持股",
          date: "2026/12/03",
          close: 1100,
          barSource: "旺得富日K",
          standStatus: "立 2（試單）",
          breakStatus: "無",
          signal: { standCount: 2, breakCount: 0, defensePrice: 1060 },
          signalReasons: "立底；立線",
          defensePriceText: "1060",
          defenseDistText: "3.6%",
        },
      ],
      "2026/12/03",
      { runInfo: { kind: "retry", retryNo: 1, at: "15:15", newlyUpdatedStocks: [{ code: "2330", name: "台積電" }] } }
    );
    assert.equal(rDegraded.ok, true);
    assert.equal(propsStore.TG_DIAG_SENT_20261202, undefined, "跨日應自動清除前一日的 TG_DIAG_SENT_20261202");

    ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T15:16:00+08:00").getTime(), maxItems: 10 });
    assert.equal(sentMessages.length, 1);
    assert.ok(
      sentMessages[0].text.includes("🔁 本則內容有變動（明細無法比對）"),
      `超過 8KB 或讀取失敗時，變動行應降級為「本則內容有變動（明細無法比對）」，實際：${sentMessages[0].text}`
    );

    // 驗證寫入超大 payload (> 8KB) 時，saveTelegramDiagSentStore_ 不會寫入超過 8KB 的字串，而是寫入 _overflow 降級標記
    const hugeSections = { diag_stand2: {} };
    for (let i = 1; i <= 600; i++) {
      hugeSections.diag_stand2[String(1000 + i)] = "h_" + "a".repeat(20);
    }
    const saveOverRes = ctx.saveTelegramDiagSentStore_("20261203", { overviewSent: true, sections: hugeSections });
    assert.equal(saveOverRes.ok, false);
    assert.equal(saveOverRes.degraded, true);
    assert.ok(ctx.utf8ByteLength_(propsStore.TG_DIAG_SENT_20261203) <= 8192, "實際寫入屬性的大小必須 <= 8KB");
    const readAfterOver = ctx.readTelegramDiagSentStore_("20261203");
    assert.equal(readAfterOver.degraded, true);
  }
});

test("s20 (#4, #5, #6, #7)：7 則拆則順序、空段落不送、升級/降級/立破互見分類與排序、HTML 平衡與 blockquote 截斷、執行說明不影響雜湊與重跑 🆕/✏️ 變動標記", () => {
  const sentMessages = [];
  const { ctx, sheetMap } = loadBackend({
    properties: {
      TELEGRAM_ENABLED: "Y",
      TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      TG_TOPIC_20261203: "600",
    },
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 1000000, 1000, 1000, 1125, 125000, 0.125],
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
  ctx.initDiagSnapshotSheet();

  // 先寫入前一交易日（2026/12/02）快照到「體檢快照」工作表
  ctx.saveTelegramDiagSnapshotForDay_(
    "2026/12/02",
    [
      // 2330（持股）：立1 (score +1) -> 今日立2 (score +2, diff +1) => 升級
      {
        code: "2330",
        name: "台積電",
        scopeType: "持股",
        close: 1101,
        standStatus: "立 1（觀察）",
        breakStatus: "無",
        signal: { standCount: 1, breakCount: 0, defensePrice: 1095 },
        signalReasons: "收盤 1101 > MA20 1095 且 MA20 上彎",
      },
      // 2317（持股+觀察，應視為持股）：破1 (score -1) -> 今日立2 (score +2, diff +3) => 升級（且同為持股，幅度 +3 > 2330 的 +1，應排在 2330 之前！）
      {
        code: "2317",
        name: "鴻海",
        scopeType: "持股+觀察",
        close: 195,
        standStatus: "無",
        breakStatus: "破 1（警戒）",
        signal: { standCount: 0, breakCount: 1, defensePrice: 192 },
        signalReasons: "破量低：收盤 195 < 最大量低 198",
      },
      // 3008（觀察）：破2 (score -2) -> 今日立3 (score +3, diff +5) => 升級（雖幅度 +5 最大，但為觀察股，必須排在持股 2317、2330 之後！）
      {
        code: "3008",
        name: "大立光",
        scopeType: "觀察",
        close: 2400,
        standStatus: "無",
        breakStatus: "破 2（減碼）",
        signal: { standCount: 0, breakCount: 2, defensePrice: 2380 },
        signalReasons: "破線；破前低",
      },
      // 2454（持股）：無 (score 0, stand 0, break 0) -> 今日立1+破1 (score 0, stand 1, break 1) => 立破互見（歸入降級並標示「立破互見」）
      {
        code: "2454",
        name: "聯發科",
        scopeType: "持股",
        close: 1280,
        standStatus: "無",
        breakStatus: "無",
        signal: { standCount: 0, breakCount: 0, defensePrice: 1270 },
        signalReasons: "無特殊訊號",
      },
      // 2308（持股）：立1 (score +1) -> 今日破2 (score -2, diff -3)，且收盤 360 < 前日防守 375 => 跌破防守 + 降級 + 破2以上
      {
        code: "2308",
        name: "台達電",
        scopeType: "持股",
        close: 380,
        standStatus: "立 1（觀察）",
        breakStatus: "無",
        signal: { standCount: 1, breakCount: 0, defensePrice: 375 },
        signalReasons: "立線：收盤 > MA20",
      },
    ],
    null,
    "2026/12/02 14:45:00"
  );

  // 今日（2026/12/03）第 1 次排程執行（14:38）
  const todayItemsRun1 = [
    {
      code: "2330",
      name: "台積電",
      scopeType: "持股",
      date: "2026/12/03",
      close: 1125,
      barSource: "旺得富日K",
      standStatus: "立 2（試單）",
      breakStatus: "無",
      signal: { standCount: 2, breakCount: 0, defensePrice: 1080 },
      signalReasons: "收盤 1125 > MA20 1098 且 MA20 上彎；收盤 > 波段高 1110，量 1.4 倍",
      rsText: "5日 +3.8 / 20日 +6.2（★ 強於大盤）",
      defensePriceText: "1080",
      defenseDistText: "3.2%",
      nextDay: { summaryText: "明日 出場 ≤ 1075／入場 ≥ 1135（量 ≥ 3500 張）" },
    },
    {
      code: "2317",
      name: "鴻海",
      scopeType: "持股+觀察",
      date: "2026/12/03",
      close: 208,
      barSource: "旺得富日K",
      standStatus: "立 2（試單）",
      breakStatus: "無",
      signal: { standCount: 2, breakCount: 0, defensePrice: 198 },
      signalReasons: "立底；立線",
      defensePriceText: "198",
      defenseDistText: "4.8%",
      nextDay: { summaryText: "明日 出場 ≤ 197.5／入場 ≥ 212（量 ≥ 5000 張）" },
    },
    {
      code: "3008",
      name: "大立光",
      scopeType: "觀察",
      date: "2026/12/03",
      close: 2550,
      barSource: "旺得富日K",
      standStatus: "立 3（確認）",
      breakStatus: "無",
      signal: { standCount: 3, breakCount: 0, defensePrice: 2450 },
      signalReasons: "三立確認：突破波段高點且量比 1.6x",
      defensePriceText: "2450",
      defenseDistText: "3.9%",
      nextDay: { summaryText: "明日 出場 ≤ 2445／入場 -｜距預計進場價 +2.0%" },
    },
    {
      code: "2454",
      name: "聯發科",
      scopeType: "持股",
      date: "2026/12/03",
      close: 1275,
      barSource: "旺得富日K",
      standStatus: "立 1（觀察）",
      breakStatus: "破 1（警戒）",
      signal: { standCount: 1, breakCount: 1, defensePrice: 1240 },
      signalReasons: "立底成立；但收盤 < 最大量K低點",
      defensePriceText: "1240",
      defenseDistText: "2.7%",
      nextDay: { summaryText: "明日 出場 ≤ 1235／入場 ≥ 1290" },
    },
    {
      code: "2308",
      name: "台達電",
      scopeType: "持股",
      date: "2026/12/03",
      close: 360,
      barSource: "旺得富日K",
      standStatus: "無",
      breakStatus: "破 2（減碼）",
      signal: { standCount: 0, breakCount: 2, defensePrice: 350 },
      signalReasons: "破線第 3 日；破量低",
      defensePriceText: "350",
      defenseDistText: "2.8%",
      nextDay: { summaryText: "明日 出場 ≤ 349.5／入場 ≥ 376" },
    },
    // 6666（觀察）：破 2，但因破2以上預設只列持股（TG_DIAG_BREAK2_SCOPES = ["持股"]），不得進入 diag_break2
    {
      code: "6666",
      name: "觀察破二股",
      scopeType: "觀察",
      date: "2026/12/03",
      close: 80,
      barSource: "旺得富日K",
      standStatus: "無",
      breakStatus: "破 2（減碼）",
      signal: { standCount: 0, breakCount: 2, defensePrice: 75 },
      signalReasons: "觀察股破2不列入破2以上",
      defensePriceText: "75",
      defenseDistText: "6.3%",
    },
  ];

  const rRun1 = ctx.sendTelegramDiagnosisSummary_(todayItemsRun1, "2026/12/03", {
    runInfo: { kind: "scheduled", at: "14:38" },
  });
  assert.equal(rRun1.ok, true);
  assert.deepEqual(
    Array.from(rRun1.enqueuedEvents),
    [
      "diag_overview",
      "diag_defense",
      "diag_keylevels",
      "diag_upgrade",
      "diag_downgrade",
      "diag_stand2",
      "diag_break2",
    ],
    "7 個 eventKey 必須依規格順序入列"
  );

  // 檢查 TG佇列 中的事件鍵順序
  const qRowsRun1 = sheetMap["TG佇列"]._data.slice(1);
  assert.deepEqual(
    qRowsRun1.map((r) => r[2]),
    [
      "diag_overview",
      "diag_defense",
      "diag_keylevels",
      "diag_upgrade",
      "diag_downgrade",
      "diag_stand2",
      "diag_break2",
    ]
  );

  ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T14:39:00+08:00").getTime(), maxItems: 10 });
  assert.equal(sentMessages.length, 7);

  // 逐則檢驗標題、執行說明、排序、重點粗體與 <blockquote expandable>
  const [mOverview, mDefense, mKeylevels, mUpgrade, mDowngrade, mStand2, mBreak2] = sentMessages.map((m) => m.text);

  assert.ok(mOverview.startsWith("<b>💰 帳戶總覽</b>\n14:38 排程執行\n\n"));
  assert.ok(mOverview.includes("本次：跌破防守 1｜升級 3｜降級 2｜立2以上 3｜破2以上 1"), mOverview);

  assert.ok(mDefense.startsWith("<b>🛡️ 跌破前一日防守價（1 檔）</b>\n14:38 排程執行\n\n"));
  assert.ok(mDefense.includes("・<b>2308 台達電</b>（持股）收盤 <b>360</b> 跌破前日防守 <b>375</b>｜防守 <b>350</b>（距 2.8%）"));
  assert.ok(mDefense.includes("<blockquote expandable>今日：破線第 3 日；破量低"));

  assert.ok(mKeylevels.startsWith("<b>🎯 明日關鍵價（5 檔）</b>\n14:38 排程執行\n\n"));
  // 明日關鍵價：持股在前（2330, 2317, 2454, 2308），觀察股（3008）在後
  assert.ok(mKeylevels.indexOf("2308 台達電") < mKeylevels.indexOf("3008 大立光"), "明日關鍵價必須持股在前、觀察股在後");
  assert.ok(mKeylevels.includes("明日 出場 ≤ <b>1075</b>／入場 ≥ <b>1135</b>（量 ≥ 3500 張）"));

  // 分級升級：持股在前（2317 幅度+3 排第 1、2330 幅度+1 排第 2），觀察股在後（3008 幅度+5 排第 3）
  assert.ok(mUpgrade.startsWith("<b>⬆️ 分級升級（3 檔）</b>\n14:38 排程執行\n\n"));
  const idx2317 = mUpgrade.indexOf("2317 鴻海");
  const idx2330 = mUpgrade.indexOf("2330 台積電");
  const idx3008 = mUpgrade.indexOf("3008 大立光");
  assert.ok(idx2317 !== -1 && idx2330 !== -1 && idx3008 !== -1);
  assert.ok(idx2317 < idx2330, "同為持股時，分數變化幅度大者（2317: +3）應排在幅度小者（2330: +1）之前");
  assert.ok(idx2330 < idx3008, "持股必須排在觀察股（3008）之前");
  assert.ok(mUpgrade.includes("・<b>2330 台積電</b>（持股）<b>立1 → 立2</b>｜防守 <b>1080</b>（距 3.2%）"));
  assert.ok(mUpgrade.includes("前日（12/02）：收盤 1101 &gt; MA20 1095 且 MA20 上彎</blockquote>"));

  // 分級降級：2308（立1 -> 破2，幅度 3）在前，2454（無 -> 立1＋破1，立破互見，幅度 0）在後
  assert.ok(mDowngrade.startsWith("<b>⬇️ 分級降級（2 檔）</b>\n14:38 排程執行\n\n"));
  assert.ok(mDowngrade.indexOf("2308 台達電") < mDowngrade.indexOf("2454 聯發科"));
  assert.ok(mDowngrade.includes("・<b>2454 聯發科</b>（持股）<b>無 → 立1＋破1</b>（立破互見）｜防守 <b>1240</b>（距 2.7%）"), mDowngrade);

  // 立2以上：持股（2317、2330）在前，觀察股（3008 立3）併入立2以上且排在後；不再有獨立觀察立3事件
  assert.ok(mStand2.startsWith("<b>🔴 立2以上（3 檔）</b>\n14:38 排程執行\n\n"));
  assert.ok(mStand2.indexOf("2317 鴻海") < mStand2.indexOf("3008 大立光"));
  assert.ok(mStand2.indexOf("2330 台積電") < mStand2.indexOf("3008 大立光"));
  assert.ok(mStand2.includes("・<b>3008 大立光</b>（觀察）<b>🔴 立3</b>｜防守 <b>2450</b>（距 3.9%）"));

  // 破2以上：只列持股（2308），不列觀察股（6666）
  assert.ok(mBreak2.startsWith("<b>🟢 破2以上（1 檔）</b>\n14:38 排程執行\n\n"));
  assert.ok(mBreak2.includes("2308 台達電"));
  assert.ok(!mBreak2.includes("6666"));

  // 驗證全部 7 則訊息的 HTML 標籤平衡（<b> 與 <blockquote expandable> 成對）
  for (const m of sentMessages) {
    const bOpen = (m.text.match(/<b>/g) || []).length;
    const bClose = (m.text.match(/<\/b>/g) || []).length;
    const bqOpen = (m.text.match(/<blockquote expandable>/g) || []).length;
    const bqClose = (m.text.match(/<\/blockquote>/g) || []).length;
    assert.equal(bOpen, bClose, `<b> 標籤必須成對: ${m.text}`);
    assert.equal(bqOpen, bqClose, `<blockquote> 標籤必須成對: ${m.text}`);
  }

  // --- #7：更新說明測試 ---
  // (a) 內容完全沒變，但時間與執行方式改變（例如 14:50 手動執行）：
  //     因為 opts.hashSource 不含執行說明行，且總覽在重跑時不重送，所以 7 則全部被擋下（0 則入列）！
  sentMessages.length = 0;
  const rSameContentManual = ctx.sendTelegramDiagnosisSummary_(todayItemsRun1, "2026/12/03", {
    runInfo: { kind: "manual", at: "14:50" },
  });
  assert.equal(rSameContentManual.enqueuedEvents.length, 0, "同內容重跑時（即使時間與手動執行文字不同）不得重送任何一則");
  assert.equal(rSameContentManual.resultsByEvent.diag_overview.reason, "skip_on_rerun", "重跑時帳戶總覽直接略過不重送");
  assert.equal(rSameContentManual.resultsByEvent.diag_upgrade.reason, "idempotent_duplicate", "其他未變動段落由冪等雜湊擋下");

  // (b) 15:08 第 1 次重跑（補上 6 檔今日 K 線，超過 5 檔應顯示「等 6 檔」），且只有「立2以上」與「明日關鍵價」有變動：
  //     - 在立2以上：新增 2059 南亞、移除 2317 鴻海（改為立1）、內容變動 2330 台積電（收盤與防守價微調）
  //     - 驗證：只重送有變動的段落，總覽不重送，未變動的跌破防守/破2以上不重送；
  //             重送段落標題加「（更新）」、第二行顯示補上 6 檔今日 K 線（列前 5 檔 + 等 6 檔）、第三行顯示 🔁 本則變動、股票行前加 🆕／✏️！
  const todayItemsRun2 = todayItemsRun1.map((x) => Object.assign({}, x));
  // 2330 內容變動（防守價從 1080 改為 1085）
  todayItemsRun2[0] = Object.assign({}, todayItemsRun2[0], {
    defensePriceText: "1085",
    signal: { standCount: 2, breakCount: 0, defensePrice: 1085 },
  });
  // 2317 從立2變成立1（從 diag_stand2 移除，但在 diag_upgrade 仍為升級）
  todayItemsRun2[1] = Object.assign({}, todayItemsRun2[1], {
    standStatus: "立 1（觀察）",
    signal: { standCount: 1, breakCount: 0, defensePrice: 198 },
  });
  // 新增 2059 南亞（立2，進入 diag_stand2）
  todayItemsRun2.push({
    code: "2059",
    name: "南亞",
    scopeType: "觀察",
    date: "2026/12/03",
    close: 65,
    barSource: "旺得富日K",
    standStatus: "立 2（試單）",
    breakStatus: "無",
    signal: { standCount: 2, breakCount: 0, defensePrice: 62 },
    signalReasons: "立底；立線",
    defensePriceText: "62",
    defenseDistText: "4.6%",
  });

  const sixNewlyUpdated = [
    { code: "2059", name: "南亞" },
    { code: "6456", name: "GIS-KY" },
    { code: "3645", name: "達邁" },
    { code: "4916", name: "事欣科" },
    { code: "2382", name: "廣達" },
    { code: "3231", name: "緯創" },
  ];

  const rRerunDiff = ctx.sendTelegramDiagnosisSummary_(todayItemsRun2, "2026/12/03", {
    runInfo: {
      kind: "retry",
      retryNo: 1,
      at: "15:08",
      newlyUpdatedStocks: sixNewlyUpdated,
    },
  });
  assert.equal(rRerunDiff.ok, true);
  assert.ok(!rRerunDiff.enqueuedEvents.includes("diag_overview"), "重跑時總覽絕不重送");
  assert.ok(!rRerunDiff.enqueuedEvents.includes("diag_defense"), "未變動的跌破防守不重送");
  assert.ok(!rRerunDiff.enqueuedEvents.includes("diag_downgrade"), "未變動的降級不重送");
  assert.ok(!rRerunDiff.enqueuedEvents.includes("diag_break2"), "未變動的破2以上不重送");
  assert.deepEqual(
    Array.from(rRerunDiff.enqueuedEvents),
    ["diag_upgrade", "diag_stand2"],
    "只有內容有變動的 diag_upgrade 與 diag_stand2 會重新入列"
  );

  ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T15:09:00+08:00").getTime(), maxItems: 10 });
  assert.equal(sentMessages.length, 2);

  const stand2UpdateText = sentMessages.find((m) => m.text.includes("立2以上")).text;
  assert.ok(stand2UpdateText.startsWith("<b>🔴 立2以上（3 檔）（更新）</b>\n"), stand2UpdateText);
  assert.ok(
    stand2UpdateText.includes("15:08 第 1 次重跑（補上 6 檔今日 K 線：2059 南亞、6456 GIS-KY、3645 達邁、4916 事欣科、2382 廣達等 6 檔）"),
    `應顯示最多 5 檔並加「等 6 檔」：${stand2UpdateText}`
  );
  assert.ok(
    stand2UpdateText.includes("🔁 本則變動：新增 2059 南亞｜移除 2317 鴻海｜內容變動 2330 台積電"),
    `應精準列出新增、移除與內容變動：${stand2UpdateText}`
  );
  assert.ok(stand2UpdateText.includes("✏️ ・<b>2330 台積電</b>"), "內容變動的股票行前應加上 ✏️");
  assert.ok(stand2UpdateText.includes("🆕 ・<b>2059 南亞</b>"), "新增的股票行前應加上 🆕");
  assert.ok(
    stand2UpdateText.includes("\n\n・<b>3008 大立光</b>"),
    "未變動的 3008 大立光前面不加 🆕 或 ✏️"
  );

  // --- #5 & #6：空段落不送、前日無快照時不送升降級、超長單一區塊截斷 blockquote 內文並補上 </blockquote> 結尾標籤 ---
  sentMessages.length = 0;
  const rNoPrevSnap = ctx.buildTelegramDiagnosisMessages_(
    [
      {
        code: "2330",
        name: "台積電<script>",
        scopeType: "持股",
        date: "2026/12/03",
        close: 1100,
        standStatus: "立 1（觀察）",
        breakStatus: "無",
        signal: { standCount: 1, breakCount: 0, defensePrice: 1050 },
        signalReasons: "惡意原因 <b>未跳脫</b> & <script>alert(1)</script>",
      },
    ],
    null,
    ["・錢袋 1：今日損益 <b>+$1,000</b>｜總市值 $100,000｜未實現 +$5,000"],
    "",
    "2026/12/02",
    { runInfo: { kind: "manual", at: "14:26" } }
  );
  const activeMsgsWhenEmpty = Array.from(rNoPrevSnap.messages).filter((m) => m.shouldSend);
  assert.deepEqual(
    activeMsgsWhenEmpty.map((m) => m.eventKey),
    ["diag_overview"],
    "當其他 6 段皆無符合條件的股票且前日無快照時，只送 diag_overview"
  );
  assert.equal(rNoPrevSnap.runInfoLine, "14:26 手動執行");
  assert.ok(rNoPrevSnap.indexLine.includes("分級變化：前一交易日無快照"));

  // 驗證單一區塊含 <blockquote expandable> 且超過上限（如 3,500 字）時，截斷 blockquote 內文並補上 </blockquote>，標籤仍完全平衡
  const overLengthQuoteBlock =
    "・<b>2330 台積電 &amp; Co.</b>（持股）<b>立1 → 立2</b>｜防守 <b>1080</b>（距 3.2%）\n" +
    "<blockquote expandable>今日：" +
    "超長成立原因說明 &amp; 測試 &lt;標籤&gt; 🚀 ".repeat(200) +
    "</blockquote>";
  assert.ok(overLengthQuoteBlock.length > 3500);
  const truncatedBq = ctx.normalizeSingleTelegramBlock_(overLengthQuoteBlock, 3500);
  assert.ok(truncatedBq.length <= 3500, `截斷後長度 (${truncatedBq.length}) 必須 <= 3500`);
  assert.ok(truncatedBq.startsWith("・<b>2330 台積電 &amp; Co.</b>（持股）<b>立1 → 立2</b>｜防守 <b>1080</b>（距 3.2%）\n<blockquote expandable>今日："));
  assert.ok(truncatedBq.endsWith("...</blockquote>"), "必須截斷 blockquote 內文並補上 ...</blockquote> 結尾標籤");
  assert.equal((truncatedBq.match(/<b>/g) || []).length, (truncatedBq.match(/<\/b>/g) || []).length);
  assert.equal((truncatedBq.match(/<blockquote expandable>/g) || []).length, 1);
  assert.equal((truncatedBq.match(/<\/blockquote>/g) || []).length, 1);
});

test("s20b (#1, #3, #4)：setupDiagnosisTriggers 改到 15 點（無 nearMinute）、重跑後段落變空送（0 檔）（更新）且再重跑不送、TG_DIAG_SENT 三次執行跨段落合併", () => {
  // 1. setupDiagnosisTriggers 以 mock ScriptApp 驗證：atHour(15)、沒有呼叫 nearMinute、只刪除 runDailyTechnicalDiagnosis 的舊觸發器
  {
    const { ctx, triggers, logs } = loadBackend();
    const otherTrig1 = ctx.ScriptApp.newTrigger("updateStockWatchlist").timeBased().everyMinutes(1).create();
    const otherTrig2 = ctx.ScriptApp.newTrigger("collectRawNewsMorningTrigger").timeBased().atHour(6).everyDays(1).create();
    const oldDiagTrig1 = ctx.ScriptApp.newTrigger("runDailyTechnicalDiagnosis").timeBased().atHour(14).nearMinute(45).everyDays(1).create();
    const oldDiagTrig2 = ctx.ScriptApp.newTrigger("runDailyTechnicalDiagnosis").timeBased().atHour(14).everyDays(1).create();
    assert.equal(triggers.length, 4);

    let nearMinuteCalled = false;
    let recordedHour = null;
    let recordedEveryDays = null;
    let recordedTz = null;
    const origNewTrigger = ctx.ScriptApp.newTrigger.bind(ctx.ScriptApp);
    ctx.ScriptApp.newTrigger = (handlerName) => {
      const b = origNewTrigger(handlerName);
      const origAtHour = b.atHour.bind(b);
      const origNearMinute = b.nearMinute.bind(b);
      const origEveryDays = b.everyDays.bind(b);
      const origInTimezone = b.inTimezone.bind(b);
      b.atHour = (h) => {
        recordedHour = h;
        return origAtHour(h);
      };
      b.nearMinute = (m) => {
        nearMinuteCalled = true;
        return origNearMinute(m);
      };
      b.everyDays = (d) => {
        recordedEveryDays = d;
        return origEveryDays(d);
      };
      b.inTimezone = (tz) => {
        recordedTz = tz;
        return origInTimezone(tz);
      };
      return b;
    };

    ctx.setupDiagnosisTriggers();
    assert.equal(recordedHour, 15, "setupDiagnosisTriggers 必須設為 atHour(15)");
    assert.equal(nearMinuteCalled, false, "setupDiagnosisTriggers 不得呼叫 nearMinute");
    assert.equal(recordedEveryDays, 1);
    assert.equal(recordedTz, "Asia/Taipei");
    assert.equal(triggers.length, 3, "2 個舊 runDailyTechnicalDiagnosis 觸發器應被刪除，2 個其他觸發器保留 + 1 個新觸發器");
    assert.ok(triggers.includes(otherTrig1) && triggers.includes(otherTrig2), "其他排程觸發器不可被刪除");
    assert.ok(!triggers.includes(oldDiagTrig1) && !triggers.includes(oldDiagTrig2), "舊體檢觸發器必須被刪除");
    const newDiagTrig = triggers.find((t) => t.getHandlerFunction() === "runDailyTechnicalDiagnosis");
    assert.equal(newDiagTrig._atHour, 15);
    assert.equal(newDiagTrig._nearMinute, null);
    assert.equal(newDiagTrig._everyDays, 1);
    assert.equal(newDiagTrig._tz, "Asia/Taipei");
    assert.ok(logs.some((l) => l.includes("已設定每日 15 點（15:00–16:00 之間）自動執行 runDailyTechnicalDiagnosis")));
  }

  // 2. 重跑後段落變空 & Store 跨三次執行合併驗證
  {
    const sentMessages = [];
    const { ctx, propsStore } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
        TG_TOPIC_20261203: "700",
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
    ctx.initDiagSnapshotSheet();

    // 建立前一交易日（2026/12/02）快照：2317（立1）、2330（立1）、2454（立1）
    ctx.saveTelegramDiagSnapshotForDay_("2026/12/02", [
      {
        code: "2317",
        name: "鴻海",
        scopeType: "持股",
        close: 195,
        standStatus: "立 1（觀察）",
        breakStatus: "無",
        signal: { standCount: 1, breakCount: 0, defensePrice: 190 },
        signalReasons: "立線",
      },
      {
        code: "2330",
        name: "台積電",
        scopeType: "持股",
        close: 1100,
        standStatus: "立 1（觀察）",
        breakStatus: "無",
        signal: { standCount: 1, breakCount: 0, defensePrice: 1080 },
        signalReasons: "立線",
      },
      {
        code: "2454",
        name: "聯發科",
        scopeType: "持股",
        close: 1250,
        standStatus: "立 1（觀察）",
        breakStatus: "無",
        signal: { standCount: 1, breakCount: 0, defensePrice: 1200 },
        signalReasons: "立線",
      },
    ]);

    // --- 第 1 次執行（15:12 排程執行）---
    // - 2317 與 2330 皆為立2（進入 diag_upgrade 與 diag_stand2）
    // - 2454 為立1（無變化）
    // - diag_defense、diag_downgrade、diag_break2 從未送過且為空 -> 不送
    const itemsRun1 = [
      {
        code: "2317",
        name: "鴻海",
        scopeType: "持股",
        date: "2026/12/03",
        close: 205,
        barSource: "旺得富日K",
        standStatus: "立 2（試單）",
        breakStatus: "無",
        signal: { standCount: 2, breakCount: 0, defensePrice: 195 },
        signalReasons: "立底；立線",
        defensePriceText: "195",
        defenseDistText: "4.9%",
        nextDay: { summaryText: "明日 出場 ≤ 194.5／入場 ≥ 210" },
      },
      {
        code: "2330",
        name: "台積電",
        scopeType: "持股",
        date: "2026/12/03",
        close: 1125,
        barSource: "旺得富日K",
        standStatus: "立 2（試單）",
        breakStatus: "無",
        signal: { standCount: 2, breakCount: 0, defensePrice: 1090 },
        signalReasons: "立底；立線",
        defensePriceText: "1090",
        defenseDistText: "3.1%",
        nextDay: { summaryText: "明日 出場 ≤ 1085／入場 ≥ 1140" },
      },
      {
        code: "2454",
        name: "聯發科",
        scopeType: "持股",
        date: "2026/12/03",
        close: 1260,
        barSource: "旺得富日K",
        standStatus: "立 1（觀察）",
        breakStatus: "無",
        signal: { standCount: 1, breakCount: 0, defensePrice: 1210 },
        signalReasons: "立線",
        defensePriceText: "1210",
        defenseDistText: "4.0%",
        nextDay: { summaryText: "明日 出場 ≤ 1205／入場 ≥ 1280" },
      },
    ];

    const r1 = ctx.sendTelegramDiagnosisSummary_(itemsRun1, "2026/12/03", {
      runInfo: { kind: "scheduled", at: "15:12" },
    });
    assert.deepEqual(
      Array.from(r1.enqueuedEvents),
      ["diag_overview", "diag_keylevels", "diag_upgrade", "diag_stand2"],
      "第 1 次執行：今天從沒送過且為空的段落（defense, downgrade, break2）不送"
    );
    ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T15:13:00+08:00").getTime(), maxItems: 10 });
    assert.equal(sentMessages.length, 4);

    // --- 第 2 次執行（15:42 第 1 次重跑）---
    // 模擬：2317 與 2330 皆從立2退回立1（因此 diag_stand2 與 diag_upgrade 兩個原本有 2 檔的段落同時變成 0 檔空段落！而 diag_keylevels 完全沒變被冪等擋下！）
    sentMessages.length = 0;
    const itemsRun2 = itemsRun1.map((it) =>
      Object.assign({}, it, {
        standStatus: "立 1（觀察）",
        signal: { standCount: 1, breakCount: 0, defensePrice: it.signal.defensePrice },
      })
    );
    const r2 = ctx.sendTelegramDiagnosisSummary_(itemsRun2, "2026/12/03", {
      runInfo: {
        kind: "retry",
        retryNo: 1,
        at: "15:42",
        newlyUpdatedStocks: [{ code: "2317", name: "鴻海" }, { code: "2330", name: "台積電" }],
      },
    });
    assert.deepEqual(
      Array.from(r2.enqueuedEvents),
      ["diag_upgrade", "diag_stand2"],
      "第 2 次執行：今天已送過且有股票的 diag_upgrade 與 diag_stand2 重跑變空時，必須送出（0 檔）（更新）；未變動的 diag_keylevels 由冪等擋下；從未送過的空段落仍不送"
    );
    ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T15:43:00+08:00").getTime(), maxItems: 10 });
    assert.equal(sentMessages.length, 2);

    const emptyStand2Msg = sentMessages.find((m) => m.text.includes("立2以上")).text;
    const emptyLines = emptyStand2Msg.split("\n");
    assert.equal(emptyLines[0], "<b>🔴 立2以上（0 檔）（更新）</b>", "第 1 行應為 <原標題>（0 檔）（更新）");
    assert.equal(
      emptyLines[1],
      "15:42 第 1 次重跑（補上 2 檔今日 K 線：2317 鴻海、2330 台積電）",
      "第 2 行應為執行說明"
    );
    assert.equal(
      emptyLines[2],
      "🔁 本則變動：移除 2317 鴻海、2330 台積電｜目前無符合條件的股票",
      "第 3 行應列出移除的股票與『目前無符合條件的股票』"
    );

    // 確認 store 中 diag_stand2 已更新為空物件 {}，而第 2 次被冪等擋下沒重送的 diag_keylevels 仍完整保留第 1 次的記錄！
    const storeAfterRun2 = JSON.parse(propsStore.TG_DIAG_SENT_20261203);
    assert.deepEqual(storeAfterRun2.diag_stand2, {}, "變空送出後 store 中的 diag_stand2 應更新為空物件 {}");
    assert.deepEqual(
      Object.keys(storeAfterRun2.diag_keylevels).sort(),
      ["2317", "2330", "2454"],
      "第 2 次沒有重送的 diag_keylevels 必須保留第 1 次的記錄（合併更新）"
    );

    // --- 第 3 次執行（16:12 第 2 次重跑）---
    // - diag_stand2 與 diag_upgrade 仍然是空的 -> 因為第 2 次已更新為空物件，不再重送！
    // - 在第 2 次沒重送的 diag_keylevels，在第 3 次有變動（2454 的出場價改動，且新增 3008 大立光）-> 能正確與第 1 次保留下來的 store 記錄比對出「新增 3008 大立光｜內容變動 2454 聯發科」！
    sentMessages.length = 0;
    const itemsRun3 = itemsRun2.map((it) =>
      it.code === "2454"
        ? Object.assign({}, it, { nextDay: { summaryText: "明日 出場 ≤ 1215／入場 ≥ 1285" } })
        : it
    );
    itemsRun3.push({
      code: "3008",
      name: "大立光",
      scopeType: "觀察",
      date: "2026/12/03",
      close: 2500,
      barSource: "旺得富日K",
      standStatus: "立 1（觀察）",
      breakStatus: "無",
      signal: { standCount: 1, breakCount: 0, defensePrice: 2420 },
      signalReasons: "立線",
      defensePriceText: "2420",
      defenseDistText: "3.2%",
      nextDay: { summaryText: "明日 出場 ≤ 2415／入場 ≥ 2550" },
    });

    const r3 = ctx.sendTelegramDiagnosisSummary_(itemsRun3, "2026/12/03", {
      runInfo: {
        kind: "retry",
        retryNo: 2,
        at: "16:12",
        newlyUpdatedStocks: [{ code: "3008", name: "大立光" }],
      },
    });
    assert.deepEqual(
      Array.from(r3.enqueuedEvents),
      ["diag_keylevels"],
      "第 3 次執行：已送過（0 檔）（更新）且仍為空的 diag_stand2 / diag_upgrade 不再重送；只有變動的 diag_keylevels 送出"
    );
    ctx.processTelegramQueue_({ nowMs: new Date("2026-12-03T16:13:00+08:00").getTime(), maxItems: 10 });
    assert.equal(sentMessages.length, 1);
    const klUpdateText = sentMessages[0].text;
    assert.ok(klUpdateText.startsWith("<b>🎯 明日關鍵價（4 檔）（更新）</b>\n"));
    assert.ok(
      klUpdateText.includes("🔁 本則變動：新增 3008 大立光｜內容變動 2454 聯發科"),
      `第 3 次執行應能正確比對第 2 次未重送的 diag_keylevels 記錄：${klUpdateText}`
    );
    assert.ok(klUpdateText.includes("✏️ ・<b>2454 聯發科</b>"));
    assert.ok(klUpdateText.includes("🆕 ・<b>3008 大立光</b>"));
  }
});

test("s20c (#1 ~ #7)：遷移結果寫入快照表與部分遷移逐檔合併、快照表安全寫入（不先清空/清尾失敗先出現為準）、佇列狀態決定總覽/差異基準/空段落、休市日與異常日期過濾", () => {
  const makeDiagRow = (ctx, code, name, scope, dateStr, close, standSt, breakSt, reasons, defTxt, barSrc) => {
    const r = new Array(ctx.DIAGNOSIS_HEADERS.length).fill("");
    r[0] = "'" + code;
    r[1] = name;
    r[2] = scope;
    r[3] = "上市";
    r[4] = "'" + dateStr;
    r[5] = close;
    r[29] = standSt;
    r[30] = breakSt;
    r[31] = reasons;
    r[32] = defTxt;
    r[35] = barSrc || "旺得富日K";
    return r;
  };

  // =========================================================================
  // 1. 遷移後同日重跑（阻擋項 1）：
  //    - 2026/12/04（週五）第 1 次執行：快照表空、屬性有 2026/12/03、覆寫前「技術體檢」有 2026/12/03 成立原因
  //      -> 升降級帶前日原因，且前日列 (2026/12/03) 與今日列 (2026/12/04) 透過同一次 setValues 寫入快照表！
  //    - 第 2 次執行（同日重跑）：「技術體檢」已經被覆寫為今天 (2026/12/04)，且舊屬性沒有成立原因
  //      -> 直接從快照表讀出 2026/12/03 的成立原因，前日原因仍然存在！
  // =========================================================================
  {
    const sentMessages = [];
    const { ctx, sheetMap } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
        TG_TOPIC_20261204: "801",
        TG_DIAG_SNAPSHOT: JSON.stringify({
          byDate: {
            "2026/12/03": {
              "2330": { name: "台積電", scopeType: "持股", standCount: 1, standStatus: "立 1（觀察）", breakCount: 0, breakStatus: "無", defensePrice: 1080, close: 1100 },
              "2317": { name: "鴻海", scopeType: "持股", standCount: 1, standStatus: "立 1（觀察）", breakCount: 0, breakStatus: "無", defensePrice: 195, close: 200 },
            },
          },
        }),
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
    ctx.initDiagSnapshotSheet();
    const snapSheet = sheetMap["體檢快照"];

    let snapSetValuesCalls = 0;
    const origSnapGetRange = snapSheet.getRange.bind(snapSheet);
    snapSheet.getRange = (row, col, numRows, numCols) => {
      const rng = origSnapGetRange(row, col, numRows, numCols);
      return Object.assign({}, rng, {
        setValues: (vals) => {
          snapSetValuesCalls++;
          return rng.setValues(vals);
        },
      });
    };

    // 第 1 次執行前：技術體檢工作表還是前一日 (2026/12/03) 的資料，帶有成立原因
    const prevSheetRowsRun1 = {
      "2330": makeDiagRow(ctx, "2330", "台積電", "持股", "2026/12/03", 1100, "立 1（觀察）", "無", "前日2330原因：收盤 > MA20 且均線上彎", "1080.00"),
      "2317": makeDiagRow(ctx, "2317", "鴻海", "持股", "2026/12/03", 200, "立 1（觀察）", "無", "前日2317原因：收盤站上月線", "195.00"),
    };

    const items1204Run1 = [
      {
        code: "2330",
        name: "台積電",
        scopeType: "持股",
        date: "2026/12/04",
        close: 1130,
        barSource: "旺得富日K",
        standStatus: "立 2（試單）",
        breakStatus: "無",
        signal: { standCount: 2, breakCount: 0, defensePrice: 1090 },
        signalReasons: "今日2330原因：立底＋立線",
        defensePriceText: "1090",
        defenseDistText: "3.5%",
      },
      {
        code: "2317",
        name: "鴻海",
        scopeType: "持股",
        date: "2026/12/04",
        close: 202,
        barSource: "旺得富日K",
        standStatus: "立 1（觀察）",
        breakStatus: "無",
        signal: { standCount: 1, breakCount: 0, defensePrice: 196 },
        signalReasons: "今日2317原因：立線維持",
        defensePriceText: "196",
        defenseDistText: "3.0%",
      },
    ];

    snapSetValuesCalls = 0;
    const rMig1 = ctx.sendTelegramDiagnosisSummary_(items1204Run1, "2026/12/04", {
      runInfo: { kind: "scheduled", at: "15:10" },
      prevSheetRowsByCode: prevSheetRowsRun1,
    });
    assert.equal(rMig1.ok, true);
    assert.equal(snapSetValuesCalls, 1, "前日遷移列與今日列必須在同一次 setValues 批次寫入");

    // 檢查體檢快照工作表：應同時有 2026/12/03（2 檔，含前日成立原因）與 2026/12/04（2 檔）共 4 列資料
    const snapRowsAfterRun1 = snapSheet._data.slice(1);
    assert.equal(snapRowsAfterRun1.length, 4, "體檢快照應包含 2026/12/03 (2檔) + 2026/12/04 (2檔) 共 4 列");
    const snap1203_2317 = snapRowsAfterRun1.find((r) => r[0] === "'2026/12/03" && r[1] === "'2317");
    assert.ok(snap1203_2317, "2026/12/03 的 2317 必須已持久化寫入體檢快照");
    assert.equal(snap1203_2317[10], "前日2317原因：收盤站上月線");

    ctx.processTelegramQueue_({ nowMs: new Date("2026-12-04T15:11:00+08:00").getTime(), maxItems: 10 });
    const upgMsgRun1 = sentMessages.find((m) => m.text.includes("分級升級")).text;
    assert.ok(upgMsgRun1.includes("前日（12/03）：前日2330原因：收盤 &gt; MA20 且均線上彎"));

    // 第 2 次執行（15:40 同日重跑）：此時「技術體檢」工作表已經是今天 (2026/12/04) 的資料，不再有 12/03 的列！
    // 且 2317 在重跑時升級為立2（觸發 diag_upgrade 更新重送）：驗證 2330 與 2317 的前日原因皆從快照表讀出，完全不遺失！
    sentMessages.length = 0;
    const prevSheetRowsRun2AlreadyToday = {
      "2330": makeDiagRow(ctx, "2330", "台積電", "持股", "2026/12/04", 1130, "立 2（試單）", "無", "今日原因不可當成前日", "1090.00"),
      "2317": makeDiagRow(ctx, "2317", "鴻海", "持股", "2026/12/04", 202, "立 1（觀察）", "無", "今日原因不可當成前日", "196.00"),
    };
    const items1204Run2 = [
      items1204Run1[0],
      Object.assign({}, items1204Run1[1], {
        close: 210,
        standStatus: "立 2（試單）",
        signal: { standCount: 2, breakCount: 0, defensePrice: 198 },
        signalReasons: "今日2317重跑升級立2",
      }),
    ];

    const rMig2 = ctx.sendTelegramDiagnosisSummary_(items1204Run2, "2026/12/04", {
      runInfo: { kind: "retry", retryNo: 1, at: "15:40", newlyUpdatedStocks: [{ code: "2317", name: "鴻海" }] },
      prevSheetRowsByCode: prevSheetRowsRun2AlreadyToday,
    });
    assert.equal(rMig2.ok, true);
    assert.equal(rMig2.prevSource, "sheet", "第 2 次執行應直接從體檢快照工作表讀取前日資料");

    ctx.processTelegramQueue_({ nowMs: new Date("2026-12-04T15:41:00+08:00").getTime(), maxItems: 10 });
    const upgMsgRun2 = sentMessages.find((m) => m.text.includes("分級升級")).text;
    assert.ok(
      upgMsgRun2.includes("前日（12/03）：前日2330原因：收盤 &gt; MA20 且均線上彎"),
      `同日重跑時 2330 前日成立原因仍必須存在：${upgMsgRun2}`
    );
    assert.ok(
      upgMsgRun2.includes("前日（12/03）：前日2317原因：收盤站上月線"),
      `同日重跑時 2317 前日成立原因仍必須存在：${upgMsgRun2}`
    );
    assert.ok(!upgMsgRun2.includes("無成立原因紀錄"), "不得退回無成立原因紀錄");
  }

  // =========================================================================
  // 2. 部分遷移逐檔合併：快照表只有 2 檔前日列（其中 1 檔缺成立原因），其他 3 檔由退路（覆寫前技術體檢 + 舊屬性）補齊
  //    優先序：快照表 > 覆寫前技術體檢（資料日===前一交易日）> 舊屬性；成立原因以有值的來源為準
  // =========================================================================
  {
    const { ctx } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
        TG_DIAG_SNAPSHOT: JSON.stringify({
          byDate: {
            "2026/12/03": {
              // 2330：快照表已有完整資料（立2，原因=快照原因），屬性為舊值（立1）-> 應以快照表為準
              "2330": { name: "台積電", scopeType: "持股", standCount: 1, standStatus: "立 1", breakCount: 0, breakStatus: "無", defensePrice: 1000, close: 1050 },
              // 2317：快照表有分級（破1）但缺成立原因 -> 分級以快照表為準，成立原因從技術體檢補齊
              "2317": { name: "鴻海", scopeType: "持股", standCount: 3, standStatus: "立 3", breakCount: 0, breakStatus: "無", defensePrice: 180, close: 190 },
              // 2454：快照表無，同時存在於技術體檢（立2）與舊屬性（立1）-> 優先序：技術體檢 > 舊屬性
              "2454": { name: "聯發科", scopeType: "持股", standCount: 1, standStatus: "立 1", breakCount: 0, breakStatus: "無", defensePrice: 1150, close: 1200 },
              // 3008：只存在於舊屬性 -> 從舊屬性補上
              "3008": { name: "大立光", scopeType: "觀察", standCount: 2, standStatus: "立 2", breakCount: 0, breakStatus: "無", defensePrice: 2400, close: 2480 },
            },
          },
        }),
      },
      sheets: {
        體檢快照: [
          ["日期", "代號", "名稱", "對象類別", "立數", "立級", "破數", "破級", "防守價", "收盤", "成立原因", "寫入時間"],
          ["'2026/12/03", "'2330", "台積電", "持股", 2, "立 2（試單）", 0, "無", 1080, 1120, "快照表2330原因", "2026/12/03 15:10:00"],
          ["'2026/12/03", "'2317", "鴻海", "持股", 0, "無", 1, "破 1（警戒）", 192, 195, "", "2026/12/03 15:10:00"],
        ],
      },
    });

    const prevDiagRows = {
      "2330": makeDiagRow(ctx, "2330", "台積電", "持股", "2026/12/03", 1100, "立 1", "無", "技術體檢2330原因", "1050"),
      "2317": makeDiagRow(ctx, "2317", "鴻海", "持股", "2026/12/03", 195, "無", "破 2", "技術體檢補齊2317原因", "190"),
      "2454": makeDiagRow(ctx, "2454", "聯發科", "持股", "2026/12/03", 1260, "立 2（試單）", "無", "技術體檢2454原因", "1210"),
      // 2382：只存在於覆寫前技術體檢
      "2382": makeDiagRow(ctx, "2382", "廣達", "觀察", "2026/12/03", 295, "無", "破 1（警戒）", "技術體檢2382原因", "288"),
    };

    const partialRes = ctx.loadPrevDiagSnapshotForTelegram_("2026/12/03", prevDiagRows);
    assert.equal(partialRes.dateKey, "2026/12/03");
    assert.equal(partialRes.usedFallback, true, "部分代號或成立原因使用了退路時 usedFallback 必須為 true");
    assert.deepEqual(Object.keys(partialRes.map).sort(), ["2317", "2330", "2382", "2454", "3008"], "5 檔前日資料應全數補齊");

    // 2330：快照表優先
    assert.equal(partialRes.map["2330"].standCount, 2);
    assert.equal(partialRes.map["2330"].reasons, "快照表2330原因");
    // 2317：分級以快照表為準 (破1)，缺漏的成立原因從技術體檢補齊
    assert.equal(partialRes.map["2317"].breakCount, 1);
    assert.equal(partialRes.map["2317"].reasons, "技術體檢補齊2317原因");
    // 2454：技術體檢 (立2, 防守 1210) 優先於舊屬性 (立1, 防守 1150)
    assert.equal(partialRes.map["2454"].standCount, 2);
    assert.equal(partialRes.map["2454"].defensePrice, 1210);
    assert.equal(partialRes.map["2454"].reasons, "技術體檢2454原因");
    // 2382：來自技術體檢
    assert.equal(partialRes.map["2382"].breakCount, 1);
    assert.equal(partialRes.map["2382"].reasons, "技術體檢2382原因");
    // 3008：來自舊屬性
    assert.equal(partialRes.map["3008"].standCount, 2);
    assert.equal(partialRes.map["3008"].defensePrice, 2400);
  }

  // =========================================================================
  // 3 & 7. 安全寫入（不先 clearContent、setValues 失敗舊資料不變、新表較短清尾、清尾失敗先出現為準）＋ 休市日與異常日期過濾
  // =========================================================================
  {
    const { ctx, sheetMap } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      },
      sheets: {},
    });
    ctx.initDiagSnapshotSheet();
    const snapSheet = sheetMap["體檢快照"];

    // 先寫入 2026/12/02 的 3 檔作為既有資料
    ctx.saveTelegramDiagSnapshotForDay_("2026/12/02", [
      { code: "2330", name: "台積電", scopeType: "持股", close: 1100, standStatus: "立 1", breakStatus: "無", signalReasons: "原1202_2330" },
      { code: "2317", name: "鴻海", scopeType: "持股", close: 195, standStatus: "無", breakStatus: "破 1", signalReasons: "原1202_2317" },
      { code: "2454", name: "聯發科", scopeType: "持股", close: 1250, standStatus: "立 2", breakStatus: "無", signalReasons: "原1202_2454" },
    ]);
    assert.equal(snapSheet.getLastRow(), 4);

    // 追蹤 clearContent 與 setValues 的呼叫順序，並測試：
    // (a) setValues 拋錯 -> 全程未呼叫 clearContent，且舊資料完全不變！
    const opOrder = [];
    let shouldFailSetValues = true;
    let shouldFailTailClear = false;
    const origGetRange = snapSheet.getRange.bind(snapSheet);
    snapSheet.getRange = (row, col, numRows, numCols) => {
      const rng = origGetRange(row, col, numRows, numCols);
      return Object.assign({}, rng, {
        clearContent: () => {
          opOrder.push(`clearContent:${row}:${numRows}`);
          if (shouldFailTailClear) throw new Error("Simulated tail clearContent error");
          return rng.clearContent();
        },
        setValues: (vals) => {
          opOrder.push(`setValues:${row}:${numRows}`);
          if (shouldFailSetValues && row >= 2) throw new Error("Simulated setValues outage");
          return rng.setValues(vals);
        },
      });
    };

    const failWriteRes = ctx.saveTelegramDiagSnapshotForDay_("2026/12/03", [
      { code: "2330", name: "台積電", scopeType: "持股", close: 1125, standStatus: "立 2", breakStatus: "無", signalReasons: "新1203" },
    ]);
    assert.equal(failWriteRes, false, "setValues 拋錯時應回傳 false 不拋出未捕捉例外");
    assert.deepEqual(opOrder, ["setValues:2:4"], "不得在 setValues 之前呼叫 clearContent");
    assert.equal(snapSheet.getLastRow(), 4, "setValues 失敗時舊資料列數與內容必須完好無損");
    assert.equal(snapSheet._data[1][10], "原1202_2330");

    // (b) 正常寫入且新表較長（從 3 列變 4 列）：全程不呼叫任何 clearContent
    shouldFailSetValues = false;
    opOrder.length = 0;
    const okGrowRes = ctx.saveTelegramDiagSnapshotForDay_("2026/12/03", [
      { code: "2330", name: "台積電", scopeType: "持股", close: 1125, standStatus: "立 2", breakStatus: "無", signalReasons: "新1203" },
    ]);
    assert.equal(okGrowRes, true);
    assert.deepEqual(opOrder, ["setValues:2:4"], "新表不比舊表短時全程不呼叫 clearContent");

    // (c) 塞入休市日（2026/11/28 週六、2026/12/25 行憲紀念日休市）、異常日期（"bad-date"、"2026/02/31"）與尾端重複舊列：
    //     寫入時會過濾掉休市日與異常日期，使新表比舊表短 -> 先呼叫 setValues:2:N，成功後才呼叫 clearContent 清掉尾端多出的列！
    snapSheet.getRange = origGetRange;
    snapSheet._data.push(["'2026/11/28", "'2330", "台積電", "持股", 1, "立 1", 0, "無", 1000, 1050, "週六休市日應略過", ""]);
    snapSheet._data.push(["'2026/12/25", "'2330", "台積電", "持股", 1, "立 1", 0, "無", 1000, 1050, "國定假日應略過", ""]);
    snapSheet._data.push(["bad-date", "'2330", "台積電", "持股", 1, "立 1", 0, "無", 1000, 1050, "異常日期應略過", ""]);
    snapSheet._data.push(["'2026/02/31", "'2330", "台積電", "持股", 1, "立 1", 0, "無", 1000, 1050, "非法日曆日應略過", ""]);
    assert.equal(snapSheet.getLastRow(), 9); // 表頭 1 + 有效 4 + 異常/休市 4 = 9 列

    snapSheet.getRange = (row, col, numRows, numCols) => {
      const rng = origGetRange(row, col, numRows, numCols);
      return Object.assign({}, rng, {
        clearContent: () => {
          opOrder.push(`clearContent:${row}:${numRows}`);
          if (shouldFailTailClear) throw new Error("Simulated tail clearContent error");
          return rng.clearContent();
        },
        setValues: (vals) => {
          opOrder.push(`setValues:${row}:${numRows}`);
          return rng.setValues(vals);
        },
      });
    };

    opOrder.length = 0;
    const okShrinkRes = ctx.saveTelegramDiagSnapshotForDay_("2026/12/03", [
      { code: "2330", name: "台積電", scopeType: "持股", close: 1130, standStatus: "立 3", breakStatus: "無", signalReasons: "更新1203_v2" },
    ]);
    assert.equal(okShrinkRes, true);
    assert.deepEqual(
      opOrder,
      ["setValues:2:4", "clearContent:6:4"],
      "必須先 setValues 覆蓋前 4 列，成功後才對多出的第 6..9 列呼叫一次 clearContent 清尾"
    );

    // 確認保留下來的日期全部都是有效交易日
    for (const r of snapSheet._data.slice(1)) {
      const d = String(r[0] || "").replace(/^'/, "");
      if (!d) continue;
      assert.equal(ctx.isValidSnapshotTradingDate_(d), true, `保留的日期 (${d}) 必須是有效交易日`);
    }

    // (d) 清尾失敗（clearContent 拋錯）時留下的舊尾端列：讀取時以「日期＋代號」去重，先出現的新資料為準！
    snapSheet.getRange = origGetRange;
    // 在尾端手動附加一列同日同代號 ('2026/12/03, '2330) 的舊資料，並模擬清尾失敗
    snapSheet._data.push(["'2026/12/03", "'2330", "台積電", "持股", 0, "無", 3, "破 3", 900, 950, "尾端殘留舊列不可蓋掉新列", ""]);
    snapSheet.getRange = (row, col, numRows, numCols) => {
      const rng = origGetRange(row, col, numRows, numCols);
      return Object.assign({}, rng, {
        clearContent: () => {
          if (shouldFailTailClear) throw new Error("Simulated tail clearContent error");
          return rng.clearContent();
        },
        setValues: (vals) => rng.setValues(vals),
      });
    };
    shouldFailTailClear = true;
    const okTailFail = ctx.saveTelegramDiagSnapshotForDay_("2026/12/03", [
      { code: "2330", name: "台積電", scopeType: "持股", close: 1150, standStatus: "立 3", breakStatus: "無", signalReasons: "最新1203_v3_先出現" },
    ]);
    assert.equal(okTailFail, true, "清尾失敗時主寫入已完成，仍回傳 true");
    const loadedDedup = ctx.loadPrevDiagSnapshotForTelegram_("2026/12/03");
    assert.equal(loadedDedup.map["2330"].close, 1150, "讀取時去重應以先出現的新資料為準");
    assert.equal(loadedDedup.map["2330"].standCount, 3);
    assert.equal(loadedDedup.map["2330"].reasons, "最新1203_v3_先出現");
  }

  // =========================================================================
  // 4, 5, 6. 「是否已送過」以佇列狀態為準：
  //   - #4 總覽：入列 -> 標成 failed -> 重跑會重新入列；入列 -> unknown -> 重跑不入列；入列 -> sent -> 重跑不入列
  //   - #5 差異基準：上一版 failed、store 雜湊與 latestActiveEntry 不同 -> 降級文字（不加 🆕/✏️）；相同 -> 正常 🆕/✏️
  //   - #6 段落變空：佇列中該段落今天只有 failed 列 -> 不送「（0 檔）（更新）」
  //   - saveTelegramDiagSentStore_ 寫入失敗時記一行日誌，只有錯誤類型與 bytes，不含內容
  // =========================================================================
  {
    const { ctx, sheetMap, propsStore, logs } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
        TG_TOPIC_20261203: "900",
      },
      sheets: {},
    });
    ctx.setupTelegramQueueSheet();
    ctx.initDiagSnapshotSheet();
    const qSheet = sheetMap["TG佇列"];

    const baseItems = [
      {
        code: "2330",
        name: "台積電",
        scopeType: "持股",
        date: "2026/12/03",
        close: 1100,
        barSource: "旺得富日K",
        standStatus: "立 2（試單）",
        breakStatus: "無",
        signal: { standCount: 2, breakCount: 0, defensePrice: 1060 },
        signalReasons: "立底；立線",
        defensePriceText: "1060",
        defenseDistText: "3.6%",
      },
    ];

    // 第 1 次入列：入列 diag_overview 與 diag_stand2
    const rEnq1 = ctx.sendTelegramDiagnosisSummary_(baseItems, "2026/12/03", {
      runInfo: { kind: "scheduled", at: "15:05" },
    });
    assert.deepEqual(Array.from(rEnq1.enqueuedEvents), ["diag_overview", "diag_stand2"]);

    // 將佇列中的 diag_overview 與 diag_stand2 都標成 "failed"
    for (let i = 1; i < qSheet._data.length; i++) {
      qSheet._data[i][6] = "failed";
    }

    // (#6) 當佇列中 diag_stand2 今天只有 failed 列時，重跑若變成 0 檔（立1），不得送「（0 檔）（更新）」！
    // (#4a) 且因為 diag_overview 在佇列中只有 failed 列，重跑時 diag_overview 必須重新入列！
    const emptyStand2Items = [
      Object.assign({}, baseItems[0], {
        standStatus: "立 1（觀察）",
        signal: { standCount: 1, breakCount: 0, defensePrice: 1060 },
      }),
    ];
    const rAfterFailedEmpty = ctx.sendTelegramDiagnosisSummary_(emptyStand2Items, "2026/12/03", {
      runInfo: { kind: "retry", retryNo: 1, at: "15:35" },
    });
    assert.deepEqual(
      Array.from(rAfterFailedEmpty.enqueuedEvents),
      ["diag_overview"],
      "佇列只有 failed 列時：diag_overview 應重新入列，而變空的 diag_stand2 不得送出（0 檔）（更新）"
    );

    // (#4b) 將最新入列的 diag_overview 標為 "unknown" -> 重跑時不得再入列 diag_overview
    const lastOverviewRowIdx = qSheet._data.length - 1;
    qSheet._data[lastOverviewRowIdx][6] = "unknown";
    const rAfterUnknown = ctx.sendTelegramDiagnosisSummary_(emptyStand2Items, "2026/12/03", {
      runInfo: { kind: "retry", retryNo: 2, at: "16:05" },
    });
    assert.ok(!rAfterUnknown.enqueuedEvents.includes("diag_overview"), "diag_overview 狀態為 unknown 時重跑不得重新入列");
    assert.equal(rAfterUnknown.resultsByEvent.diag_overview.reason, "skip_on_rerun");

    // (#4c) 將 diag_overview 標為 "sent" -> 重跑時同樣不得再入列 diag_overview
    qSheet._data[lastOverviewRowIdx][6] = "sent";
    const rAfterSent = ctx.sendTelegramDiagnosisSummary_(emptyStand2Items, "2026/12/03", {
      runInfo: { kind: "manual", at: "16:10" },
    });
    assert.ok(!rAfterSent.enqueuedEvents.includes("diag_overview"), "diag_overview 狀態為 sent 時重跑不得重新入列");

    // (#5) 差異基準測試：
    // 先送出一版成功的 diag_stand2 (v1: 2330 收 1100，狀態標為 sent)
    const rV1 = ctx.sendTelegramDiagnosisSummary_(baseItems, "2026/12/03", {
      runInfo: { kind: "manual", at: "16:15" },
    });
    assert.deepEqual(Array.from(rV1.enqueuedEvents), ["diag_stand2"]);
    const v1RowIdx = qSheet._data.length - 1;
    qSheet._data[v1RowIdx][6] = "sent";

    // 接著入列 v2（新增 2317 鴻海），但模擬 v2 發送失敗被標成 "failed"！
    // 此時 store 裡的雜湊是 v2，但佇列中 latestActiveEntry 是 v1（兩者雜湊不同）！
    const itemsV2 = baseItems.concat([
      {
        code: "2317",
        name: "鴻海",
        scopeType: "持股",
        date: "2026/12/03",
        close: 205,
        barSource: "旺得富日K",
        standStatus: "立 2（試單）",
        breakStatus: "無",
        signal: { standCount: 2, breakCount: 0, defensePrice: 195 },
        signalReasons: "立底；立線",
        defensePriceText: "195",
        defenseDistText: "4.9%",
      },
    ]);
    const rV2 = ctx.sendTelegramDiagnosisSummary_(itemsV2, "2026/12/03", {
      runInfo: { kind: "manual", at: "16:20" },
    });
    assert.deepEqual(Array.from(rV2.enqueuedEvents), ["diag_stand2"]);
    const v2RowIdx = qSheet._data.length - 1;
    qSheet._data[v2RowIdx][6] = "failed"; // v2 失敗！latestActiveEntry 退回 v1

    // 現在執行 v3（新增 2454 聯發科）：因為 latestActiveEntry(v1) 的雜湊 != store(v2) 的雜湊，
    // 變動行必須降級為「🔁 本則內容有變動（明細無法比對）」，且不加 🆕 或 ✏️！
    const itemsV3 = itemsV2.concat([
      {
        code: "2454",
        name: "聯發科",
        scopeType: "持股",
        date: "2026/12/03",
        close: 1280,
        barSource: "旺得富日K",
        standStatus: "立 2（試單）",
        breakStatus: "無",
        signal: { standCount: 2, breakCount: 0, defensePrice: 1220 },
        signalReasons: "立底；立線",
        defensePriceText: "1220",
        defenseDistText: "4.7%",
      },
    ]);
    const rV3 = ctx.sendTelegramDiagnosisSummary_(itemsV3, "2026/12/03", {
      runInfo: { kind: "manual", at: "16:25" },
    });
    assert.deepEqual(Array.from(rV3.enqueuedEvents), ["diag_stand2"]);
    const v3RowIdx = qSheet._data.length - 1;
    const v3Content = qSheet._data[v3RowIdx][4];
    assert.ok(
      v3Content.includes("🔁 本則內容有變動（明細無法比對）"),
      `store 雜湊與 latestActiveEntry 不同時應輸出降級文字：${v3Content}`
    );
    assert.ok(!v3Content.includes("🆕") && !v3Content.includes("✏️"), "雜湊不一致降級時不得加 🆕 或 ✏️");

    // 接著將 v3 標為 "sent"，並執行 v4（修改 2454 防守價）：此時 latestActiveEntry(v3) 與 store(v3) 雜湊相同 -> 正常顯示 ✏️！
    qSheet._data[v3RowIdx][6] = "sent";
    const itemsV4 = itemsV3.map((it) =>
      it.code === "2454"
        ? Object.assign({}, it, { defensePriceText: "1235", signal: { standCount: 2, breakCount: 0, defensePrice: 1235 } })
        : it
    );
    const rV4 = ctx.sendTelegramDiagnosisSummary_(itemsV4, "2026/12/03", {
      runInfo: { kind: "manual", at: "16:30" },
    });
    assert.deepEqual(Array.from(rV4.enqueuedEvents), ["diag_stand2"]);
    const v4Content = qSheet._data[qSheet._data.length - 1][4];
    assert.ok(v4Content.includes("🔁 本則變動：內容變動 2454 聯發科"), `雜湊一致時應正常比對明細：${v4Content}`);
    assert.ok(v4Content.includes("✏️ ・<b>2454 聯發科</b>"));

    // 驗證 saveTelegramDiagSentStore_ 寫入失敗時，日誌只有 error_type 與 bytes，不含內容或代號
    logs.length = 0;
    const failingProps = {
      getProperties: () => ({}),
      getProperty: () => null,
      setProperty: () => {
        throw new Error("Quota exceeded for secret_stock_2330");
      },
    };
    const failSaveRes = ctx.saveTelegramDiagSentStore_(
      "20261203",
      { sections: { diag_stand2: { "2330": "secret_hash_val" } }, names: { "2330": "台積電" } },
      failingProps
    );
    assert.equal(failSaveRes.ok, false);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /error_type=write_error bytes=\d+/);
    assert.ok(!logs[0].includes("2330") && !logs[0].includes("台積電") && !logs[0].includes("secret"), `日誌不得含內容：${logs[0]}`);
  }
});

test("s20d (#1, #2, #3)：舊 store 缺少 _hashes 時非空與變空段落皆降級（不輸出不可靠明細）、canCompareDiagnosisSectionDiff_ 共用判斷、DIAG_LAST_RUN_STATUS snapshotSaved 三種值驗證", () => {
  // 1. 舊 store 沒有 _hashes，佇列有有效舊版：
  //    (a) 非空段落 -> 降級文字「🔁 本則內容有變動（明細無法比對）」，沒有 🆕／✏️
  //    (b) 變空段落 -> 送「（0 檔）（更新）」，並寫「🔁 本則變動：目前無符合條件的股票（先前明細無法比對）」
  {
    const { ctx, sheetMap, propsStore } = loadBackend({
      properties: {
        TELEGRAM_ENABLED: "Y",
        TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
        TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
        TG_TOPIC_20261203: "950",
        // 模擬舊版格式 store：有股票短雜湊與 _names，但完全沒有 _hashes！
        TG_DIAG_SENT_20261203: JSON.stringify({
          diag_stand2: { "2330": "old_short_hash_1", "2317": "old_short_hash_2" },
          diag_break2: { "2308": "old_short_hash_3" },
          _names: { "2330": "台積電", "2317": "鴻海", "2308": "台達電" },
          _overviewSent: true,
        }),
      },
      sheets: {},
    });
    ctx.setupTelegramQueueSheet();
    ctx.initDiagSnapshotSheet();
    const qSheet = sheetMap["TG佇列"];

    // 單元驗證 canCompareDiagnosisSectionDiff_：缺任一雜湊或不等皆為 false
    assert.equal(ctx.canCompareDiagnosisSectionDiff_(false, "", "queue_hash_1"), false, "缺 store 雜湊必須回傳 false");
    assert.equal(ctx.canCompareDiagnosisSectionDiff_(false, "store_hash_1", ""), false, "缺佇列雜湊必須回傳 false");
    assert.equal(ctx.canCompareDiagnosisSectionDiff_(false, "", ""), false, "兩邊皆空必須回傳 false");
    assert.equal(ctx.canCompareDiagnosisSectionDiff_(false, "hash_a", "hash_b"), false, "兩邊不等必須回傳 false");
    assert.equal(ctx.canCompareDiagnosisSectionDiff_(true, "hash_a", "hash_a"), false, "storeDegraded 為 true 時必須回傳 false");
    assert.equal(ctx.canCompareDiagnosisSectionDiff_(false, "hash_same", "hash_same"), true, "兩邊皆存在且相等才回傳 true");

    // 先在 TG佇列 放入今天已送出的有效舊版列（diag_overview、diag_stand2、diag_break2）
    ctx.enqueueTelegramEvent_("diag_overview", "💰 帳戶總覽", ["舊總覽"], "2026/12/03", { hashSource: "ov_v1" });
    ctx.enqueueTelegramEvent_("diag_stand2", "🔴 立2以上（2 檔）", ["舊立2"], "2026/12/03", { hashSource: "stand2_v1" });
    ctx.enqueueTelegramEvent_("diag_break2", "🟢 破2以上（1 檔）", ["舊破2"], "2026/12/03", { hashSource: "break2_v1" });
    for (let i = 1; i < qSheet._data.length; i++) {
      qSheet._data[i][6] = "sent";
    }

    // 重跑：
    // - diag_stand2 為非空段落（2330 內容變動 + 新增 2454），但舊 store 缺 _hashes -> 必須輸出降級文字，不得有 🆕／✏️！
    // - diag_break2 變為 0 檔空段落（原 2308 改為破1），但舊 store 缺 _hashes -> 必須送「（0 檔）（更新）」且第三行寫「🔁 本則變動：目前無符合條件的股票（先前明細無法比對）」！
    const rerunItems = [
      {
        code: "2330",
        name: "台積電",
        scopeType: "持股",
        date: "2026/12/03",
        close: 1130,
        barSource: "旺得富日K",
        standStatus: "立 2（試單）",
        breakStatus: "無",
        signal: { standCount: 2, breakCount: 0, defensePrice: 1090 },
        signalReasons: "立底；立線",
        defensePriceText: "1090",
        defenseDistText: "3.5%",
      },
      {
        code: "2454",
        name: "聯發科",
        scopeType: "持股",
        date: "2026/12/03",
        close: 1280,
        barSource: "旺得富日K",
        standStatus: "立 2（試單）",
        breakStatus: "無",
        signal: { standCount: 2, breakCount: 0, defensePrice: 1220 },
        signalReasons: "立底；立線",
        defensePriceText: "1220",
        defenseDistText: "4.7%",
      },
      {
        code: "2308",
        name: "台達電",
        scopeType: "持股",
        date: "2026/12/03",
        close: 370,
        barSource: "旺得富日K",
        standStatus: "無",
        breakStatus: "破 1（警戒）",
        signal: { standCount: 0, breakCount: 1, defensePrice: 360 },
        signalReasons: "破量低",
        defensePriceText: "360",
        defenseDistText: "2.7%",
      },
    ];

    const rNoHashes = ctx.sendTelegramDiagnosisSummary_(rerunItems, "2026/12/03", {
      runInfo: { kind: "retry", retryNo: 1, at: "15:40", newlyUpdatedStocks: [{ code: "2454", name: "聯發科" }] },
    });
    assert.deepEqual(Array.from(rNoHashes.enqueuedEvents), ["diag_stand2", "diag_break2"]);

    const qRows = qSheet._data.slice(1);
    const newStand2Row = qRows.filter((r) => r[2] === "diag_stand2").pop();
    const newBreak2Row = qRows.filter((r) => r[2] === "diag_break2").pop();

    // (a) 非空段落：降級文字，無 🆕／✏️
    assert.ok(newStand2Row[4].startsWith("<b>🔴 立2以上（2 檔）（更新）</b>\n"));
    assert.ok(
      newStand2Row[4].includes("🔁 本則內容有變動（明細無法比對）"),
      `舊 store 無 _hashes 時非空段落必須降級：${newStand2Row[4]}`
    );
    assert.ok(!newStand2Row[4].includes("🆕") && !newStand2Row[4].includes("✏️"), "舊 store 無 _hashes 時不得出現 🆕 或 ✏️");

    // (b) 變空段落：送（0 檔）（更新），並寫「🔁 本則變動：目前無符合條件的股票（先前明細無法比對）」
    const break2Lines = newBreak2Row[4].split("\n");
    assert.equal(break2Lines[0], "<b>🟢 破2以上（0 檔）（更新）</b>");
    assert.equal(break2Lines[1], "15:40 第 1 次重跑（補上 1 檔今日 K 線：2454 聯發科）");
    assert.equal(
      break2Lines[2],
      "🔁 本則變動：目前無符合條件的股票（先前明細無法比對）",
      `舊 store 無 _hashes 時變空段落必須寫「先前明細無法比對」：${newBreak2Row[4]}`
    );
    assert.ok(!newBreak2Row[4].includes("移除 2308"), "無 _hashes 時不得輸出未驗證的移除清單");

    // 此時本次重送已把 _hashes 補進 store；將佇列這兩筆標為 sent 後再重跑一次，即可正常比對明細！
    newStand2Row[6] = "sent";
    newBreak2Row[6] = "sent";
    const storeNow = JSON.parse(propsStore.TG_DIAG_SENT_20261203);
    assert.ok(storeNow._hashes && storeNow._hashes.diag_stand2, "重送後應把 _hashes 寫入 store");
  }

  // 2. s20e：DIAG_LAST_RUN_STATUS 在一次體檢中只寫一次且不含 snapshotSaved；
  //          改用獨立屬性 DIAG_SNAPSHOT_LAST（ok、write_error、sheet_missing、skipped、tail_clear_error 及 prevRowsMigrated）；
  //          寫 DIAG_SNAPSHOT_LAST 拋錯時體檢與快照結果不受影響
  {
    const tdays130 = loadBackend().ctx.alertTradingDays_("2026/12/03", 130).slice().reverse();
    const validBars130 = tdays130.map((d, i) => [d.replace(/\//g, ""), 500 + i * 0.5, 502 + i * 0.5, 498 + i * 0.5, 501 + i * 0.5, 1500]);

    const makeDiagEnv = (tgEnabled, createSnapSheet, extraProps) => {
      const env = loadBackend({
        properties: Object.assign(
          {
            TELEGRAM_ENABLED: tgEnabled,
            TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
            TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
            TG_TOPIC_20261203: "960",
          },
          extraProps || {}
        ),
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
              chart: { data: [{ _ItemName: ["日期", "開", "高", "低", "收", "量"], DataPrice: validBars130 }] },
            }),
        }),
      });
      env.ctx.setupTelegramQueueSheet();
      if (createSnapSheet) env.ctx.initDiagSnapshotSheet();
      return env;
    };

    const runTime = new Date("2026-12-03T15:12:30+08:00");

    // 案例 A：result === "ok"（含遷移 prevRowsMigrated 驗證，且 DIAG_LAST_RUN_STATUS 在一次體檢中只寫 1 次、不含 snapshotSaved）
    {
      const { ctx, propsStore, sheetMap } = makeDiagEnv("Y", true, {
        TG_DIAG_SNAPSHOT: JSON.stringify({
          byDate: {
            "2026/12/02": {
              "2330": { name: "台積電", scopeType: "持股", standCount: 1, standStatus: "立 1", breakCount: 0, breakStatus: "無", defensePrice: 540, close: 550 },
              "2317": { name: "鴻海", scopeType: "持股", standCount: 0, standStatus: "無", breakCount: 1, breakStatus: "破 1", defensePrice: 190, close: 195 },
            },
          },
        }),
      });
      let diagLastRunWriteCount = 0;
      const origGetProps = ctx.PropertiesService.getScriptProperties;
      const realProps = origGetProps();
      ctx.PropertiesService.getScriptProperties = () => ({
        getProperty: (k) => realProps.getProperty(k),
        getProperties: () => realProps.getProperties(),
        setProperty: (k, v) => {
          if (k === "DIAG_LAST_RUN_STATUS") diagLastRunWriteCount++;
          return realProps.setProperty(k, v);
        },
        deleteProperty: (k) => realProps.deleteProperty(k),
      });

      const resOk = ctx.runDailyTechnicalDiagnosis(false, runTime);
      assert.equal(resOk.ok, true);
      assert.equal(diagLastRunWriteCount, 1, "DIAG_LAST_RUN_STATUS 在一次體檢中只能寫入 1 次");
      assert.equal(resOk.snapshotSaved, undefined, "runDailyTechnicalDiagnosis 回傳物件不含 snapshotSaved");

      const lastRunParsed = JSON.parse(propsStore.DIAG_LAST_RUN_STATUS);
      assert.equal(lastRunParsed.snapshotSaved, undefined, "DIAG_LAST_RUN_STATUS 不含 snapshotSaved");
      assert.equal(ctx.readDiagnosisLastRunStatus_().snapshotSaved, undefined, "readDiagnosisLastRunStatus_ 不含 snapshotSaved");
      const apiDiag = ctx.readDiagnosisForApi_(ctx.SpreadsheetApp.getActiveSpreadsheet(), [{ code: "2330" }], []);
      assert.equal(apiDiag.snapshotSaved, undefined, "readDiagnosisForApi_ 不含 snapshotSaved");

      const snapLastOk = JSON.parse(propsStore.DIAG_SNAPSHOT_LAST);
      assert.deepEqual(snapLastOk, {
        date: "2026/12/03",
        at: "2026/12/03 15:12:30",
        result: "ok",
        rows: 1,
        prevRowsMigrated: 2,
      });
      assert.equal(sheetMap["體檢快照"].getLastRow(), 6, "表頭 1 列 + 前日遷移 2 列 + 今日個股 1 列 + 今日大盤 2 列 = 6 列");
    }

    // 案例 B：result === "write_error"（setValues 拋錯；日誌只寫錯誤類型與列數，不含內容）
    {
      const { ctx, sheetMap, propsStore, logs } = makeDiagEnv("Y", true);
      const snapSheet = sheetMap["體檢快照"];
      const origGetRange = snapSheet.getRange.bind(snapSheet);
      snapSheet.getRange = (row, col, numRows, numCols) => {
        const rng = origGetRange(row, col, numRows, numCols);
        return Object.assign({}, rng, {
          setValues: () => {
            throw new Error("Simulated secret_stock_2330 snapshot write failure");
          },
        });
      };
      logs.length = 0;
      const resErr = ctx.runDailyTechnicalDiagnosis(false, runTime);
      assert.equal(resErr.ok, true, "快照寫入失敗不得影響體檢成功狀態");
      const snapLastErr = JSON.parse(propsStore.DIAG_SNAPSHOT_LAST);
      assert.deepEqual(snapLastErr, {
        date: "2026/12/03",
        at: "2026/12/03 15:12:30",
        result: "write_error",
        rows: 1,
        prevRowsMigrated: 0,
      });

      const snapFailLogs = logs.filter((l) => l.includes("體檢快照"));
      assert.equal(snapFailLogs.length, 1);
      assert.match(snapFailLogs[0], /error_type=write_error rows=1/);
      assert.ok(!snapFailLogs[0].includes("secret_stock_2330"), `快照寫入失敗日誌不得含例外內容：${snapFailLogs[0]}`);
    }

    // 案例 C：result === "sheet_missing"（體檢快照工作表不存在）
    {
      const { ctx, propsStore } = makeDiagEnv("Y", false);
      const resNoSheet = ctx.runDailyTechnicalDiagnosis(false, runTime);
      assert.equal(resNoSheet.ok, true);
      const snapLastNoSheet = JSON.parse(propsStore.DIAG_SNAPSHOT_LAST);
      assert.deepEqual(snapLastNoSheet, {
        date: "2026/12/03",
        at: "2026/12/03 15:12:30",
        result: "sheet_missing",
        rows: 1,
        prevRowsMigrated: 0,
      });
    }

    // 案例 D：result === "skipped"（TELEGRAM_ENABLED !== "Y"）
    {
      const { ctx, propsStore } = makeDiagEnv("N", true);
      const resSkipped = ctx.runDailyTechnicalDiagnosis(false, runTime);
      assert.equal(resSkipped.ok, true);
      const snapLastSkipped = JSON.parse(propsStore.DIAG_SNAPSHOT_LAST);
      assert.deepEqual(snapLastSkipped, {
        date: "2026/12/03",
        at: "2026/12/03 15:12:30",
        result: "skipped",
        rows: 0,
        prevRowsMigrated: 0,
      });
    }

    // 案例 E：寫入 DIAG_SNAPSHOT_LAST 時拋錯 -> 體檢與快照結果不受影響，只記一行日誌
    {
      const { ctx, sheetMap, logs } = makeDiagEnv("Y", true);
      const origGetProps = ctx.PropertiesService.getScriptProperties;
      const realProps = origGetProps();
      ctx.PropertiesService.getScriptProperties = () => ({
        getProperty: (k) => realProps.getProperty(k),
        getProperties: () => realProps.getProperties(),
        setProperty: (k, v) => {
          if (k === "DIAG_SNAPSHOT_LAST") {
            throw new Error("Simulated DIAG_SNAPSHOT_LAST setProperty failure");
          }
          return realProps.setProperty(k, v);
        },
        deleteProperty: (k) => realProps.deleteProperty(k),
      });
      logs.length = 0;
      const resPropThrow = ctx.runDailyTechnicalDiagnosis(false, runTime);
      assert.equal(resPropThrow.ok, true, "寫 DIAG_SNAPSHOT_LAST 拋錯時體檢不得失敗");
      assert.equal(sheetMap["體檢快照"].getLastRow(), 4, "體檢快照工作表仍正常寫入成功（表頭 1 列 + 今日個股 1 列 + 今日大盤 2 列 = 4 列）");
      assert.ok(logs.some((l) => l.includes("DIAG_SNAPSHOT_LAST") && l.includes("error_type=status_prop_write_error")));
    }
  }
});

test("s31 §1 AI 摘要：送過的不送、過期的不送、pending/superseded/failed/7天外不誤濾、跨session與同session重跑、週報例外、無連結標題去重、&amp; 跳脫、另有N則不影響雜湊與不影響每日情報/API", () => {
  const apiCalls = [];
  let msgSeq = 700;

  const { ctx, sheetMap } = loadBackend({
    now: new Date("2026-12-07T07:35:00+08:00"),
    properties: {
      TELEGRAM_ENABLED: "Y",
      TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      TG_TOPIC_20261207: "201",
      TG_TOPIC_20261206: "200",
      TG_TOPIC_20261208: "202",
    },
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
      ],
      題材對照: [
        ["代號", "名稱", "市場", "官方產業別", "概念題材", "題材來源", "確認狀態", "更新日", "英文名稱", "英文搜尋詞"],
        ["'2330", "台積電", "上市", "半導體業", "CoWoS", "使用者", "已確認", "2026/12/01", "TSMC", ""],
      ],
      消息原始: [
        ["日期", "代號", "題材", "標題", "連結", "來源名稱", "來源等級", "擷取時間", "語言"],
        // 週四 (2026/12/03)：對週一 (2026/12/07) 而言早於前一交易日 (2026/12/04 週五)，應判定過期
        ["2026/12/03", "2330", "", "週四舊新聞原題", "https://news.example.com/thu-old", "經濟日報", "第三方", "2026/12/03 19:00:00", "zh"],
        // 週五 (2026/12/04)：前一交易日，應保留
        ["2026/12/04", "2330", "", "週五新聞原題", "https://news.example.com/fri-keep", "經濟日報", "第三方", "2026/12/04 19:00:00", "zh"],
        // 週六 (2026/12/05)：週末新聞，應保留
        ["2026/12/05", "2330", "", "週六新聞原題", "https://news.example.com/sat-keep", "工商時報", "第三方", "2026/12/05 10:00:00", "zh"],
        // 週日 (2026/12/06)：週末新聞，應保留
        ["2026/12/06", "2330", "", "週日新聞原題", "https://news.example.com/sun-keep", "工商時報", "第三方", "2026/12/06 10:00:00", "zh"],
        // 含 query 與 & 符號之新聞（測試 &amp; 跳脫與正規化比對）
        ["2026/12/07", "2330", "", "含參數新聞原題", "https://news.example.com/query?id=10&lang=zh", "公開觀測站", "官方", "2026/12/07 06:10:00", "zh"],
        // 已在先前送過的新聞
        ["2026/12/07", "2330", "", "已送過新聞原題", "https://news.example.com/already-sent", "經濟日報", "第三方", "2026/12/07 06:10:00", "zh"],
        // 舊版 pending / superseded / failed / 7天外 的新聞
        ["2026/12/07", "2330", "", "pending新聞原題", "https://news.example.com/in-pending", "經濟日報", "第三方", "2026/12/07 06:10:00", "zh"],
        ["2026/12/07", "2330", "", "superseded新聞原題", "https://news.example.com/in-superseded", "經濟日報", "第三方", "2026/12/07 06:10:00", "zh"],
        ["2026/12/07", "2330", "", "failed新聞原題", "https://news.example.com/in-failed", "經濟日報", "第三方", "2026/12/07 06:10:00", "zh"],
        ["2026/12/07", "2330", "", "8天前已送新聞原題", "https://news.example.com/older-than-7d", "經濟日報", "第三方", "2026/12/07 06:10:00", "zh"],
        ["2026/12/07", "2330", "", "早盤新新聞原題", "https://news.example.com/mon-morning-new", "經濟日報", "第三方", "2026/12/07 06:15:00", "zh"],
        ["2026/12/07", "2330", "", "盤後新新聞原題", "https://news.example.com/mon-after-new", "經濟日報", "第三方", "2026/12/07 19:15:00", "zh"],
      ],
      每日情報: [
        ["日期", "時段", "分類", "代號", "名稱", "標題", "摘要", "數值", "來源網址", "來源名稱", "來源等級", "時間碼", "需查證", "寫入時間", "部分", "原始標題"],
      ],
      TG佇列: [
        ["id", "日期", "事件鍵", "序號", "內容", "內容雜湊", "狀態", "notBefore", "嘗試次數", "message_id", "更新時間", "已通知"],
        // 1) 8 天前 (2026/11/28，對 2026/12/07 屬於 7 天外) 已送出的列 -> 不算已送
        [
          "20261128_ai_消息摘要_早盤_h1_1",
          "2026/11/28",
          "ai_消息摘要_早盤",
          "1",
          '<b>🤖 AI 個股消息摘要（2026/11/28 早盤）</b>\n\n・<b>8天前標題</b>\n  └ 摘要（[第三方] <a href="https://news.example.com/older-than-7d">經濟日報</a>）',
          "h1",
          "sent",
          "",
          "1",
          "601",
          "2026/11/28 07:35:00",
          "",
        ],
        // 2) 3 天前 (2026/12/04，7 天內) 已送出的列（含 &amp; 跳脫 URL 與無連結標題） -> 算已送
        [
          "20261204_ai_消息摘要_盤後_h2_1",
          "2026/12/04",
          "ai_消息摘要_盤後",
          "1",
          '<b>🤖 AI 個股消息摘要（2026/12/04 盤後）</b>\n\n・<b>先前已送標題</b>\n  └ 摘要（[第三方] <a href="https://news.example.com/already-sent">經濟日報</a>）\n・<b>含參數已送標題</b>\n  └ 摘要（[官方] <a href="https://news.example.com/query?id=10&amp;lang=zh">公開觀測站</a>）\n・<b>無連結已送標題 &amp; 特殊字</b>\n  └ 無連結摘要（[官方] 公開觀測站）',
          "h2",
          "sent",
          "",
          "1",
          "602",
          "2026/12/04 20:35:00",
          "",
        ],
        // 3) superseded 與 failed 的列 -> 不算已送
        [
          "20261205_ai_消息摘要_早盤_h3_1",
          "2026/12/05",
          "ai_消息摘要_早盤",
          "1",
          '<b>🤖 AI 個股消息摘要</b>\n\n・<b>被取代標題</b>\n  └ 摘要（[第三方] <a href="https://news.example.com/in-superseded">經濟日報</a>）',
          "h3",
          "superseded",
          "",
          "0",
          "",
          "2026/12/05 07:35:00",
          "",
        ],
        [
          "20261205_ai_消息摘要_盤後_h4_1",
          "2026/12/05",
          "ai_消息摘要_盤後",
          "1",
          '<b>🤖 AI 個股消息摘要</b>\n\n・<b>失敗標題</b>\n  └ 摘要（[第三方] <a href="https://news.example.com/in-failed">經濟日報</a>）',
          "h4",
          "failed",
          "",
          "1",
          "",
          "2026/12/05 20:35:00",
          "",
        ],
        // 4) 同日同事件尚未送出的 pending 舊版 -> 其 URL (in-pending) 絕不可被當成已送濾掉！
        [
          "20261207_ai_消息摘要_早盤_hp_1",
          "2026/12/07",
          "ai_消息摘要_早盤",
          "1",
          '<b>🤖 AI 個股消息摘要（2026/12/07 早盤）</b>\n\n📰 <b>個股消息摘要</b>\n\n📌 <b>2330 台積電</b>\n・<b>Pending舊版新聞結論</b>\n  └ 摘要（[第三方] <a href="https://news.example.com/in-pending">經濟日報</a>）',
          "hp_old",
          "pending",
          "",
          "0",
          "",
          "2026/12/07 07:30:00",
          "",
        ],
      ],
    },
    fetch: (url, opts) => {
      const method = url.split("/").pop();
      const body = JSON.parse(opts.payload || "{}");
      apiCalls.push({ method, body });
      msgSeq += 1;
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ ok: true, result: { message_id: msgSeq } }),
      };
    },
  });

  // 1. 驗證原子性（一次入列只讀一次 TG佇列）與完整過濾規則（2026/12/07 週一早盤）：
  //    - 已送過 (already-sent, AI 改寫措辭但連結相同) -> 濾掉
  //    - &amp; 跳脫 URL (query?id=10&lang=zh&utm_source=test) -> 正規化後與 href="...&amp;..." 一致，濾掉
  //    - 無連結但標題已送過 (無連結已送標題 & 特殊字) -> 以正規化標題去重，濾掉
  //    - 無連結且標題未送過 -> 保留
  //    - 週四 (2026/12/03) 新聞 (thu-old) -> 早於週一的前一交易日 (2026/12/04 週五)，過期濾掉
  //    - 週五 (fri-keep)、週六 (sat-keep)、週日 (sun-keep) 新聞 -> >= 2026/12/04，保留
  //    - 消息原始找不到連結的新聞 (unknown-date-url) -> 視為日期不明，保留
  //    - pending 舊版中的 URL (in-pending) -> 不算已送，保留！
  //    - superseded (in-superseded)、failed (in-failed)、7天外 (older-than-7d) -> 不算已送，保留！
  let queueGetValuesCalls = 0;
  const origQueueGetRange = sheetMap["TG佇列"].getRange.bind(sheetMap["TG佇列"]);
  sheetMap["TG佇列"].getRange = function (row, col, numRows, numCols) {
    const rng = origQueueGetRange(row, col, numRows, numCols);
    if (numRows > 1 && col === 1) {
      const origGetValues = rng.getValues.bind(rng);
      rng.getValues = function () {
        queueGetValuesCalls += 1;
        return origGetValues();
      };
    }
    return rng;
  };

  const mondayMorningRows = [
    // 將被濾掉的 4 筆（3 筆已送 + 1 筆週四過期）
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "AI改寫措辭之已送新聞結論", "改寫後的摘要", "", "https://news.example.com/already-sent", "經濟日報", "第三方", "", "是", "2026/12/07 07:31:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "含參數且帶utm之已送新聞", "摘要", "", "https://news.example.com/query?id=10&lang=zh&utm_source=rss", "公開觀測站", "官方", "", "", "2026/12/07 07:31:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "無連結已送標題 & 特殊字", "改寫無連結摘要", "", "", "公開觀測站", "官方", "", "", "2026/12/07 07:31:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "週四過期新聞結論", "週四摘要", "", "https://news.example.com/thu-old", "經濟日報", "第三方", "", "是", "2026/12/07 07:31:00", "消息摘要", ""],
    // 應保留的 9 筆
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "週五保留新聞結論", "週五摘要", "", "https://news.example.com/fri-keep", "經濟日報", "第三方", "", "是", "2026/12/07 07:31:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "週六保留新聞結論", "週六摘要", "", "https://news.example.com/sat-keep", "工商時報", "第三方", "", "是", "2026/12/07 07:31:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "週日保留新聞結論", "週日摘要", "", "https://news.example.com/sun-keep", "工商時報", "第三方", "", "是", "2026/12/07 07:31:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "消息原始無紀錄之日期不明新聞", "日期不明摘要", "", "https://news.example.com/unknown-date-url", "工商時報", "第三方", "", "是", "2026/12/07 07:31:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "Pending舊版新聞結論", "pending摘要", "", "https://news.example.com/in-pending", "經濟日報", "第三方", "", "是", "2026/12/07 07:31:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "Superseded新聞結論", "superseded摘要", "", "https://news.example.com/in-superseded", "經濟日報", "第三方", "", "是", "2026/12/07 07:31:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "Failed新聞結論", "failed摘要", "", "https://news.example.com/in-failed", "經濟日報", "第三方", "", "是", "2026/12/07 07:31:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "8天前新聞再次出現結論", "7天外摘要", "", "https://news.example.com/older-than-7d", "經濟日報", "第三方", "", "是", "2026/12/07 07:31:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "全新無連結新聞標題", "全新無連結摘要", "", "", "公開觀測站", "官方", "", "", "2026/12/07 07:31:00", "消息摘要", ""],
  ];

  queueGetValuesCalls = 0;
  const hookRes1 = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", mondayMorningRows);
  assert.equal(hookRes1.ok, true);
  assert.equal(hookRes1.skipped, false);
  assert.equal(queueGetValuesCalls, 1, "原子性：一次入列只讀取 1 次 TG佇列，不得為去重額外再讀一次");

  const lastRowIdx1 = sheetMap["TG佇列"].getLastRow();
  const enqueuedHtml1 = sheetMap["TG佇列"]._data[lastRowIdx1 - 1][4];
  assert.equal(enqueuedHtml1.includes("already-sent"), false, "已送過的 URL 必須被濾掉");
  assert.equal(enqueuedHtml1.includes("query?id=10"), false, "&amp; 跳脫的已送 URL 必須被正確比對並濾掉");
  assert.equal(enqueuedHtml1.includes("無連結已送標題"), false, "無連結但標題已送過的項目必須被濾掉");
  assert.equal(enqueuedHtml1.includes("thu-old"), false, "週一早盤時，週四的新聞屬於過期，必須被濾掉");

  assert.equal(enqueuedHtml1.includes("fri-keep"), true, "週五新聞應保留");
  assert.equal(enqueuedHtml1.includes("sat-keep"), true, "週六新聞應保留");
  assert.equal(enqueuedHtml1.includes("sun-keep"), true, "週日新聞應保留");
  assert.equal(enqueuedHtml1.includes("unknown-date-url"), true, "消息原始找不到連結時視為日期不明，應保留");
  assert.equal(enqueuedHtml1.includes("in-pending"), true, "pending 舊版的 URL 絕不得被當成已送濾掉");
  assert.equal(enqueuedHtml1.includes("in-superseded"), true, "superseded 的 URL 不算已送，應保留");
  assert.equal(enqueuedHtml1.includes("in-failed"), true, "failed 的 URL 不算已送，應保留");
  assert.equal(enqueuedHtml1.includes("older-than-7d"), true, "7 天外的 URL 不算已送，應保留");
  assert.equal(enqueuedHtml1.includes("全新無連結新聞標題"), true, "未送過的無連結項目應保留");
  assert.equal(
    enqueuedHtml1.includes("（另有 4 則先前已發送或過期，完整內容見情報頁）"),
    true,
    "有項目被略過時，訊息最後應加上固定文字（N=4）"
  );

  // 2. 驗證「另有 N 則」那一行不影響雜湊，且舊版 pending 時重跑內容相同會冪等略過：
  //    此時上一筆新入列的早盤訊息仍在 pending 狀態；若重跑時少帶 1 筆週四過期新聞（使略過數 N 從 4 變成 3，但過濾後保留的 9 筆完全相同），
  //    因為 hashSource 不含「另有 N 則」，雜湊必須完全一致並回傳 idempotent_duplicate！
  const mondayMorningRowsFewerOmitted = mondayMorningRows.filter((r) => r[8] !== "https://news.example.com/thu-old");
  const hookResIdemp = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", mondayMorningRowsFewerOmitted);
  assert.equal(hookResIdemp.ok, true);
  assert.equal(hookResIdemp.skipped, true);
  assert.equal(hookResIdemp.reason, "idempotent_duplicate", "舊版 pending 時重跑過濾後內容相同（即使 N 不同），必須冪等略過");

  // 3. 執行 processTelegramQueue_：舊的 pending 列 (hp_old) 被標為 superseded，新版包含 in-pending 等 9 筆項目正式送出 (sent)
  const procMorning = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-07T07:35:00+08:00").getTime() });
  assert.equal(procMorning.ok, true);
  assert.equal(procMorning.sent, 1);
  assert.equal(procMorning.superseded, 1, "舊的 pending 列應被標為 superseded");
  const sentMorningText = apiCalls.filter((c) => c.method === "sendMessage").pop().body.text;
  assert.equal(sentMorningText.includes("in-pending"), true, "舊 pending 被 superseded 後，送出的新版完整包含該項目");

  // 4. 同 session 重跑：
  //    (4a) 重跑沒有任何新項目 -> 全部被濾光，不入列，回傳 { skipped: true, reason: "no_new_items_after_dedupe" }
  const hookResRerunNoNew = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", mondayMorningRows);
  assert.equal(hookResRerunNoNew.ok, true);
  assert.equal(hookResRerunNoNew.skipped, true);
  assert.equal(hookResRerunNoNew.reason, "no_new_items_after_dedupe", "重跑後全部濾光時不得入列");

  //    (4b) 同 session 重跑多了 1 筆新新聞 (mon-morning-new) -> 只送這 1 筆新項目，標題加「（更新）」，且舊訊息不被刪除
  const mondayMorningRerunWith1New = mondayMorningRows.concat([
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "早盤補抓新新聞結論", "早盤新摘要", "", "https://news.example.com/mon-morning-new", "經濟日報", "第三方", "", "是", "2026/12/07 07:40:00", "消息摘要", ""],
  ]);
  const hookResRerun1New = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", mondayMorningRerunWith1New);
  assert.equal(hookResRerun1New.ok, true);
  assert.equal(hookResRerun1New.skipped, false);
  assert.equal(hookResRerun1New.updated, true, "同 session 重跑有新項目時標題應標為（更新）");
  const procMorningRerun = ctx.processTelegramQueue_({ nowMs: new Date("2026-12-07T07:42:00+08:00").getTime() });
  assert.equal(procMorningRerun.sent, 1);
  assert.equal(procMorningRerun.deleted, 0, "ai_* 事件的新版只有新項目，舊訊息必須保留不得刪除");
  const sentRerunText = apiCalls.filter((c) => c.method === "sendMessage").pop().body.text;
  assert.equal(sentRerunText.includes("🤖 AI 個股消息摘要（2026/12/07 早盤）（更新）"), true);
  assert.equal(sentRerunText.includes("mon-morning-new"), true, "同 session 重跑應包含新項目");
  assert.equal(sentRerunText.includes("fri-keep"), false, "同 session 先前已送過的項目不得重送");
  assert.equal(sentRerunText.includes("（另有 13 則先前已發送或過期，完整內容見情報頁）"), true);

  // 5. 跨 session 去重（同日盤後）：早盤送過的 mon-morning-new 與 fri-keep 不再送，只送盤後新新聞 mon-after-new
  const mondayAfterRows = [
    ["2026/12/07", "盤後", "個股", "2330", "台積電", "早盤已送新聞", "摘要", "", "https://news.example.com/mon-morning-new", "經濟日報", "第三方", "", "是", "2026/12/07 20:30:00", "消息摘要", ""],
    ["2026/12/07", "盤後", "個股", "2330", "台積電", "盤後全新新聞結論", "盤後新摘要", "", "https://news.example.com/mon-after-new", "經濟日報", "第三方", "", "是", "2026/12/07 20:30:00", "消息摘要", ""],
  ];
  const hookResAfter = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "盤後", mondayAfterRows);
  assert.equal(hookResAfter.ok, true);
  assert.equal(hookResAfter.skipped, false);
  const afterHtml = sheetMap["TG佇列"]._data[sheetMap["TG佇列"].getLastRow() - 1][4];
  assert.equal(afterHtml.includes("mon-morning-new"), false, "早盤已送過的新聞在盤後不得再送");
  assert.equal(afterHtml.includes("mon-after-new"), true, "盤後新新聞應送出");
  assert.equal(afterHtml.includes("（另有 1 則先前已發送或過期，完整內容見情報頁）"), true);

  // 6. 連假後的第一個交易日：依 CONFIG.HOLIDAYS 計算
  //    將 2026/12/7 (一) 加入 CONFIG.HOLIDAYS，則 2026/12/08 (二) 的前一交易日為 2026/12/04 (五)：
  //    2026/12/03 (四) 應判定過期濾掉，而 2026/12/04 (五) ~ 2026/12/07 (一) 的未送新聞應保留
  ctx.CONFIG.HOLIDAYS.push("2026/12/7");
  try {
    sheetMap["消息原始"]._data.push(
      ["2026/12/03", "2330", "", "連假前週四新聞", "https://news.example.com/holiday-thu-old", "經濟日報", "第三方", "2026/12/03 18:00:00", "zh"],
      ["2026/12/04", "2330", "", "連假前週五新聞", "https://news.example.com/holiday-fri-keep", "經濟日報", "第三方", "2026/12/04 18:00:00", "zh"]
    );
    const afterHolidayRows = [
      ["2026/12/08", "早盤", "個股", "2330", "台積電", "連假前週四過期結論", "摘要", "", "https://news.example.com/holiday-thu-old", "經濟日報", "第三方", "", "是", "2026/12/08 07:30:00", "消息摘要", ""],
      ["2026/12/08", "早盤", "個股", "2330", "台積電", "連假前週五保留結論", "摘要", "", "https://news.example.com/holiday-fri-keep", "經濟日報", "第三方", "", "是", "2026/12/08 07:30:00", "消息摘要", ""],
    ];
    const hookResHoliday = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/08", "早盤", afterHolidayRows);
    assert.equal(hookResHoliday.ok, true);
    const holidayHtml = sheetMap["TG佇列"]._data[sheetMap["TG佇列"].getLastRow() - 1][4];
    assert.equal(holidayHtml.includes("holiday-thu-old"), false, "連假前早於最後交易日 (12/04) 的 12/03 新聞應濾掉");
    assert.equal(holidayHtml.includes("holiday-fri-keep"), true, "連假前最後交易日 (12/04) 的新聞應保留");
  } finally {
    ctx.CONFIG.HOLIDAYS.pop();
  }

  // 7. 週日週報例外（2026/12/06 為週日，非交易日）：1-1 去重與 1-2 過期規則都不套用
  const sundayWeeklyRows = [
    ["2026/12/06", "盤後", "題材", "", "CoWoS", "週報回顧已送新聞", "週報摘要1", "", "https://news.example.com/already-sent", "經濟日報", "第三方", "", "是", "2026/12/06 20:30:00", "題材消息", ""],
    ["2026/12/06", "盤後", "題材", "", "CoWoS", "週報回顧週四新聞", "週報摘要2", "", "https://news.example.com/thu-old", "經濟日報", "第三方", "", "是", "2026/12/06 20:30:00", "題材消息", ""],
  ];
  const hookResSunday = ctx.dispatchTelegramIntelHook_("題材消息", "2026/12/06", "盤後", sundayWeeklyRows);
  assert.equal(hookResSunday.ok, true);
  assert.equal(hookResSunday.skipped, false);
  const sundayHtml = sheetMap["TG佇列"]._data[sheetMap["TG佇列"].getLastRow() - 1][4];
  assert.equal(sundayHtml.includes("already-sent"), true, "週日週報不套用 1-1 去重，應保留已送新聞");
  assert.equal(sundayHtml.includes("thu-old"), true, "週日週報不套用 1-2 過期規則，應保留週四新聞");
  assert.equal(sundayHtml.includes("先前已發送或過期"), false, "週日週報無略過項目");

  // 8. 確認 writeIntelPart_ 寫入「每日情報」與網頁 API 不受影響（即使 Telegram 端全部濾光，每日情報仍完整寫入）
  const writeRes = ctx.writeIntelPart_(
    "消息摘要",
    "2026/12/07",
    "早盤",
    [
      {
        cat: "個股",
        code: "2330",
        name: "台積電",
        title: "已送過新聞在情報頁仍完整顯示",
        origTitle: "已送過新聞原題",
        summary: "網頁情報頁與每日情報工作表不受 Telegram 去重影響。",
        value: "",
        url: "https://news.example.com/already-sent",
        src: "經濟日報",
        level: "第三方",
        verify: true,
      },
      {
        cat: "個股",
        code: "2330",
        name: "台積電",
        title: "週四新聞在情報頁仍完整顯示",
        origTitle: "週四舊新聞原題",
        summary: "過期規則只影響 Telegram，不影響每日情報。",
        value: "",
        url: "https://news.example.com/thu-old",
        src: "經濟日報",
        level: "第三方",
        verify: true,
      },
    ]
  );
  assert.equal(writeRes.ok, true);
  assert.equal(writeRes.written, 2, "每日情報工作表應完整寫入 2 筆，不受 Telegram 去重/過期影響");
  const latestIntel = ctx.readLatestIntel_(ctx.SpreadsheetApp.getActiveSpreadsheet());
  assert.equal(latestIntel.items.length, 2, "網頁 API 讀取的每日情報項目數仍為完整的 2 筆");
});

test("s31 §2 整份重送事件刪除舊訊息：白名單與非白名單、全部sent才刪、不刪最新版、不跨日跨事件、47小時限制、not found/400/429重試3次上限、每輪20則上限、deleted後重跑（更新）與冪等、診斷（0 檔）（更新）刪舊版", () => {
  const apiCalls = [];
  let deleteBehaviorByMsgId = {};
  let nextSentMsgId = 1000;

  const { ctx, propsStore, sheetMap } = loadBackend({
    properties: {
      TELEGRAM_ENABLED: "Y",
      TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      TG_TOPIC_20261207: "301",
      TG_TOPIC_20261206: "300",
    },
    sheets: {
      體檢快照: [
        ["日期", "代號", "名稱", "對象類別", "立數", "立級", "破數", "破級", "防守價", "收盤", "成立原因", "寫入時間"],
        ["'2026/12/04", "'2330", "台積電", "持股", 2, "立 2（試單）", 0, "無", 1000, 1020, "收盤 > MA20", "2026/12/04 15:10:00"],
      ],
      TG佇列: [
        ["id", "日期", "事件鍵", "序號", "內容", "內容雜湊", "狀態", "notBefore", "嘗試次數", "message_id", "更新時間", "已通知"],
      ],
    },
    fetch: (url, opts) => {
      const method = url.split("/").pop();
      const body = JSON.parse(opts.payload || "{}");
      apiCalls.push({ method, body });
      if (method === "deleteMessage") {
        const mid = String(body.message_id);
        const handler = deleteBehaviorByMsgId[mid];
        if (typeof handler === "function") {
          return handler(body);
        }
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true, result: true }),
        };
      }
      nextSentMsgId += 1;
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ ok: true, result: { message_id: nextSentMsgId } }),
      };
    },
  });

  const nowMs = new Date("2026-12-07T15:30:00+08:00").getTime();

  // 1. 驗證：
  //    - 新版部分未送時（例如新版共 2 段，第 1 段 sent、第 2 段 pending/unknown/failed）絕不刪舊版
  //    - 不跨日（2026/12/06 的同事件舊訊息不刪）、不跨事件（diag_upgrade 的舊訊息不因 diag_stand2 更新而刪）
  //    - 非白名單事件（ai_*、notice_*、diag_overview、test_message）不刪
  sheetMap["TG佇列"]._data.push(
    // (a) 前一日 (2026/12/06) 的 diag_stand2 舊訊息 -> 不跨日，絕不可刪
    ["20261206_diag_stand2_old_1", "2026/12/06", "diag_stand2", "1", "前日立2", "h_prev_day", "sent", "", "1", "801", "2026/12/06 15:10:00", ""],
    // (b) 同日另一個事件 diag_upgrade 的訊息 -> 不跨事件，絕不可刪
    ["20261207_diag_upgrade_v1_1", "2026/12/07", "diag_upgrade", "1", "升級v1", "h_upg_v1", "sent", "", "1", "802", "2026/12/07 15:10:00", ""],
    // (c) 非白名單事件 (diag_overview, ai_消息摘要_早盤, notice_abc, test_message) 雖有舊版與新版皆 sent，也絕不刪除
    ["20261207_diag_overview_v1_1", "2026/12/07", "diag_overview", "1", "總覽v1", "h_ov_1", "sent", "", "1", "803", "2026/12/07 15:10:00", ""],
    ["20261207_diag_overview_v2_1", "2026/12/07", "diag_overview", "1", "總覽v2", "h_ov_2", "sent", "", "1", "804", "2026/12/07 15:20:00", ""],
    ["20261207_ai_消息摘要_早盤_v1_1", "2026/12/07", "ai_消息摘要_早盤", "1", "AIv1", "h_ai_1", "sent", "", "1", "805", "2026/12/07 07:35:00", ""],
    ["20261207_ai_消息摘要_早盤_v2_1", "2026/12/07", "ai_消息摘要_早盤", "1", "AIv2", "h_ai_2", "sent", "", "1", "806", "2026/12/07 07:45:00", ""],
    ["20261207_notice_abc_v1_1", "2026/12/07", "notice_abc", "1", "通知v1", "h_nt_1", "sent", "", "1", "807", "2026/12/07 10:00:00", ""],
    ["20261207_notice_abc_v2_1", "2026/12/07", "notice_abc", "1", "通知v2", "h_nt_2", "sent", "", "1", "808", "2026/12/07 10:05:00", ""],
    // (d) 同日 diag_stand2：舊版 v1 (msgId=810, sent)，新版 v2 共 2 段（第 1 段 sent、第 2 段 failed）-> 部分未送，不得刪舊版 810
    ["20261207_diag_stand2_v1_1", "2026/12/07", "diag_stand2", "1", "立2舊版v1", "h_st2_v1", "sent", "", "1", "810", "2026/12/07 15:10:00", ""],
    ["20261207_diag_stand2_v2_1", "2026/12/07", "diag_stand2", "1", "立2新版v2-1", "h_st2_v2", "sent", "", "1", "811", "2026/12/07 15:20:00", ""],
    ["20261207_diag_stand2_v2_2", "2026/12/07", "diag_stand2", "2", "立2新版v2-2", "h_st2_v2", "failed", "", "1", "", "2026/12/07 15:20:00", ""]
  );

  propsStore.TG_QUEUE_PENDING = "1";
  const resPartial = ctx.processTelegramQueue_({ nowMs });
  assert.equal(resPartial.deleted, 0, "新版部分未送成、跨日、跨事件或非白名單事件皆不得刪除");
  assert.equal(apiCalls.filter((c) => c.method === "deleteMessage").length, 0);

  // 將 diag_stand2 新版 v2 的第 2 段改為 pending，讓 processTelegramQueue_ 把第 2 段送出，使新版 v2 全部變為 sent -> 自動刪除舊版 810，且絕不刪最新版 (811 與新送出的第 2 段)
  sheetMap["TG佇列"]._data[sheetMap["TG佇列"]._data.length - 1][6] = "pending";
  propsStore.TG_QUEUE_PENDING = "1";
  const resFullSent = ctx.processTelegramQueue_({ nowMs });
  assert.equal(resFullSent.sent, 1, "送出新版第 2 段");
  assert.equal(resFullSent.deleted, 1, "新版全部 sent 後應立即刪除舊版 810");
  const delCalls1 = apiCalls.filter((c) => c.method === "deleteMessage");
  assert.equal(delCalls1.length, 1);
  assert.equal(delCalls1[0].body.message_id, 810, "只刪除同日同事件的舊版 810，不刪最新版或跨日 801");
  const row810 = sheetMap["TG佇列"]._data.find((r) => r[9] === "810");
  const row811 = sheetMap["TG佇列"]._data.find((r) => r[9] === "811");
  assert.equal(row810[6], "deleted");
  assert.equal(row811[6], "sent", "最新版絕不被刪除");

  // 2. 驗證舊版變成 deleted 後，下一次重跑的「（更新）」判斷與冪等判斷仍以最新的 sent 版本 (h_st2_v2) 為準：
  //    - 先對 diag_break2 測試：v1 (sent) -> v2 (sent) 後 v1 變成 deleted -> 再入列與 v2 相同內容時必須 idempotent_duplicate；入列 v3 新內容時 updated=true
  ctx.enqueueTelegramEvent_("diag_break2", "🟢 破2以上（1 檔）", ["・<b>2330 台積電</b>：破2 v1"], "2026/12/07", {
    hashSource: "break2_v1",
    useQueueActiveForUpdate: true,
  });
  ctx.processTelegramQueue_({ nowMs });
  const enqBr2V2 = ctx.enqueueTelegramEvent_("diag_break2", "🟢 破2以上（1 檔）", ["・<b>2330 台積電</b>：破2 v2"], "2026/12/07", {
    hashSource: "break2_v2",
    useQueueActiveForUpdate: true,
  });
  assert.equal(enqBr2V2.updated, true);
  const procBr2V2 = ctx.processTelegramQueue_({ nowMs });
  assert.equal(procBr2V2.sent, 1);
  assert.equal(procBr2V2.deleted, 1, "diag_break2 v1 應在 v2 送出後被刪除標為 deleted");

  const enqBr2Dup = ctx.enqueueTelegramEvent_("diag_break2", "🟢 破2以上（1 檔）", ["・<b>2330 台積電</b>：破2 v2"], "2026/12/07", {
    hashSource: "break2_v2",
    useQueueActiveForUpdate: true,
  });
  assert.equal(enqBr2Dup.skipped, true);
  assert.equal(enqBr2Dup.reason, "idempotent_duplicate", "舊版 deleted 後，重跑與最新 sent 版本相同內容仍應冪等略過");

  const enqBr2V3 = ctx.enqueueTelegramEvent_("diag_break2", "🟢 破2以上（1 檔）", ["・<b>2330 台積電</b>：破2 v3"], "2026/12/07", {
    hashSource: "break2_v3",
    useQueueActiveForUpdate: true,
  });
  assert.equal(enqBr2V3.ok, true);
  assert.equal(enqBr2V3.updated, true, "舊版 deleted 後，重跑新內容仍應判定為（更新）");
  ctx.processTelegramQueue_({ nowMs });

  // 3. 驗證診斷「（0 檔）（更新）」送出後，也會刪舊版：
  const diagItemStand2 = {
    code: "2330",
    name: "台積電",
    scopeType: "持股",
    date: "2026/12/07",
    dataDate: "2026/12/07",
    close: 1050,
    standStatus: "立 2（試單）",
    breakStatus: "無",
    signal: { standCount: 2, breakCount: 0, defensePrice: 1010 },
    defensePriceText: "1010.00",
    defenseDistText: "+3.81%",
    signalReasons: "收盤 > MA20",
  };
  const diagItemStand0 = Object.assign({}, diagItemStand2, {
    standStatus: "無",
    signal: { standCount: 0, breakCount: 0, defensePrice: 1010 },
  });
  // 先清除今日佇列中的 diag_* 以獨立測試 sendTelegramDiagnosisSummary_
  sheetMap["TG佇列"]._data.splice(1);
  apiCalls.length = 0;

  ctx.sendTelegramDiagnosisSummary_([diagItemStand2], "2026/12/07", {
    pocketLines: ["・錢袋 1：今日損益 +$1,000"],
    now: new Date("2026-12-07T15:10:00+08:00"),
  });
  ctx.processTelegramQueue_({ nowMs });
  const stand2RowV1 = sheetMap["TG佇列"]._data.find((r) => r[2] === "diag_stand2");
  assert.equal(stand2RowV1[6], "sent");
  const stand2MsgIdV1 = stand2RowV1[9];
  assert.ok(stand2MsgIdV1);

  // 重跑時 2330 變成無立（0 檔） -> 送出「🔴 立2以上（0 檔）（更新）」，送出後舊版 stand2RowV1 必須被刪除！
  ctx.sendTelegramDiagnosisSummary_([diagItemStand0], "2026/12/07", {
    pocketLines: ["・錢袋 1：今日損益 +$1,000"],
    now: new Date("2026-12-07T15:40:00+08:00"),
  });
  const procZeroUpdate = ctx.processTelegramQueue_({ nowMs });
  assert.equal(procZeroUpdate.sent, 2, "送出 diag_downgrade 與 diag_stand2（0 檔）（更新）共 2 則");
  assert.equal(procZeroUpdate.deleted, 1, "診斷『（0 檔）（更新）』送出後，必須刪除舊版訊息");
  assert.equal(stand2RowV1[6], "deleted");

  // 4. 驗證 47 小時限制（delete_skipped）、not found 視為 deleted、其他 400 標 delete_failed、429 重試 3 次後標 delete_failed：
  sheetMap["TG佇列"]._data.splice(1);
  apiCalls.length = 0;
  deleteBehaviorByMsgId = {
    // 902: 回傳 message to delete not found -> 視為 deleted
    "902": () => ({
      getResponseCode: () => 400,
      getContentText: () => JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: message to delete not found" }),
    }),
    // 903: 回傳其他 400 錯誤 -> 標記 delete_failed，不重試
    "903": () => ({
      getResponseCode: () => 400,
      getContentText: () => JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: message can't be deleted for everyone" }),
    }),
    // 904: 持續回傳 429 -> 留待重試，滿 3 次後標記 delete_failed
    "904": () => ({
      getResponseCode: () => 429,
      getContentText: () => JSON.stringify({ ok: false, error_code: 429, parameters: { retry_after: 10 }, description: "Too Many Requests: retry after 10" }),
    }),
  };

  sheetMap["TG佇列"]._data.push(
    // 901: 送出時間距今 47 小時又 1 分鐘（2026/12/05 16:28:00 vs now 2026/12/07 15:30:00，相差 47h02m > 47h） -> delete_skipped，不呼叫 API
    ["20261207_finmind_盤後_old1_1", "2026/12/07", "finmind_盤後", "1", "舊1", "h_fm_old1", "sent", "", "1", "901", "2026/12/05 16:28:00", ""],
    // 902: not found -> deleted
    ["20261207_finmind_盤後_old2_1", "2026/12/07", "finmind_盤後", "1", "舊2", "h_fm_old2", "sent", "", "1", "902", "2026/12/07 15:00:00", ""],
    // 903: 其他 400 -> delete_failed
    ["20261207_finmind_盤後_old3_1", "2026/12/07", "finmind_盤後", "1", "舊3", "h_fm_old3", "sent", "", "1", "903", "2026/12/07 15:05:00", ""],
    // 904: 429 重試 3 次 -> delete_failed
    ["20261207_finmind_盤後_old4_1", "2026/12/07", "finmind_盤後", "1", "舊4", "h_fm_old4", "sent", "", "1", "904", "2026/12/07 15:10:00", ""],
    // 最新版 (已 sent)
    ["20261207_finmind_盤後_new_1", "2026/12/07", "finmind_盤後", "1", "新版", "h_fm_new", "sent", "", "1", "999", "2026/12/07 15:25:00", ""]
  );

  // 第 1 輪：901 -> delete_skipped (不呼叫 API)；902 -> deleted；903 -> delete_failed；904 -> 第 1 次 429 留待重試 (status 仍為 sent)
  propsStore.TG_QUEUE_PENDING = "1";
  const rDelRun1 = ctx.processTelegramQueue_({ nowMs });
  assert.equal(rDelRun1.deleteSkipped, 1, "超過 47 小時的 901 應標為 delete_skipped");
  assert.equal(rDelRun1.deleted, 1, "not found 的 902 應視為 deleted");
  assert.equal(rDelRun1.deleteFailed, 1, "其他 400 的 903 應標為 delete_failed");
  assert.equal(rDelRun1.deferred429, 1, "904 遇到 429 應延後重試");
  assert.equal(
    apiCalls.some((c) => c.method === "deleteMessage" && String(c.body.message_id) === "901"),
    false,
    "超過 47 小時的舊訊息絕不得呼叫 deleteMessage API"
  );
  const row901 = sheetMap["TG佇列"]._data.find((r) => r[9] === "901");
  const row902 = sheetMap["TG佇列"]._data.find((r) => r[9] === "902");
  const row903 = sheetMap["TG佇列"]._data.find((r) => r[9] === "903");
  const row904 = sheetMap["TG佇列"]._data.find((r) => r[9] === "904");
  assert.equal(row901[6], "delete_skipped");
  assert.equal(row902[6], "deleted");
  assert.equal(row903[6], "delete_failed");
  assert.equal(row904[6], "sent", "第 1 次 429 後狀態維持 sent 留待下一輪");
  assert.equal(propsStore.TG_QUEUE_PENDING, "1", "仍有待重試刪除的 904，TG_QUEUE_PENDING 應維持 '1'");

  // 第 2 輪（推進時間 +15 秒越過 notBefore）：904 第 2 次 429 留待重試
  const rDelRun2 = ctx.processTelegramQueue_({ nowMs: nowMs + 15000 });
  assert.equal(rDelRun2.deferred429, 1);
  assert.equal(row904[6], "sent", "第 2 次 429 後狀態仍維持 sent");

  // 第 3 輪（再推進時間 +30 秒）：904 第 3 次 429，達 3 次上限，標記為 delete_failed 並放棄重試
  const rDelRun3 = ctx.processTelegramQueue_({ nowMs: nowMs + 30000 });
  assert.equal(rDelRun3.deleteFailed, 1, "第 3 次嘗試仍失敗時應標為 delete_failed");
  assert.equal(row904[6], "delete_failed");
  assert.equal(propsStore.TG_QUEUE_PENDING, "0", "放棄重試後無待辦項目，TG_QUEUE_PENDING 歸零");
  const calls904 = apiCalls.filter((c) => c.method === "deleteMessage" && String(c.body.message_id) === "904");
  assert.equal(calls904.length, 3, "904 最多只呼叫 3 次 deleteMessage");

  // 5. 驗證每輪刪除上限 20 則（25 則舊訊息分 2 輪：第 1 輪刪 20 則，第 2 輪刪 5 則）：
  sheetMap["TG佇列"]._data.splice(1);
  apiCalls.length = 0;
  deleteBehaviorByMsgId = {};
  for (let idx = 1; idx <= 25; idx++) {
    sheetMap["TG佇列"]._data.push([
      `20261207_diag_keylevels_old_${idx}`,
      "2026/12/07",
      "diag_keylevels",
      "1",
      `舊關鍵價 ${idx}`,
      `h_kl_old_${idx}`,
      "sent",
      "",
      "1",
      String(2000 + idx),
      "2026/12/07 15:00:00",
      "",
    ]);
  }
  sheetMap["TG佇列"]._data.push([
    "20261207_diag_keylevels_latest_1",
    "2026/12/07",
    "diag_keylevels",
    "1",
    "最新關鍵價",
    "h_kl_latest",
    "sent",
    "",
    "1",
    "2999",
    "2026/12/07 15:25:00",
    "",
  ]);
  propsStore.TG_QUEUE_PENDING = "1";
  const rBatch1 = ctx.processTelegramQueue_({ nowMs });
  assert.equal(rBatch1.deleted, 20, "每輪最多刪除 20 則");
  assert.equal(rBatch1.hasMorePending, true, "尚有 5 則待刪，hasMorePending 應為 true");
  assert.equal(propsStore.TG_QUEUE_PENDING, "1");

  const rBatch2 = ctx.processTelegramQueue_({ nowMs });
  assert.equal(rBatch2.deleted, 5, "第 2 輪刪完剩餘 5 則");
  assert.equal(rBatch2.hasMorePending, false);
  assert.equal(propsStore.TG_QUEUE_PENDING, "0");
});

test("s31b 修正驗證：超長題材/個股單則切分與續塊保留去重鍵、第13欄刪除嘗試次數獨立、未通知unknown不刪與交錯重試、7天日曆日視窗第7/8天邊界、送出時間異常保守略過、同連結多檔股票與同批同代號重複", () => {
  const apiCalls = [];
  let nextMsgId = 3000;
  let deleteBehaviorByMsgId = {};
  let send429CountForOld = 0;

  const { ctx, propsStore, sheetMap } = loadBackend({
    properties: {
      TELEGRAM_ENABLED: "Y",
      TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      TG_TOPIC_20261207: "401",
    },
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
        ["2303", "聯電", 100000, 2000, 50, 52, 4000, 0.04],
      ],
      題材對照: [
        ["代號", "名稱", "市場", "官方產業別", "概念題材", "題材來源", "確認狀態", "更新日", "英文名稱", "英文搜尋詞"],
        ["'2330", "台積電", "上市", "半導體業", "AI 伺服器", "使用者", "已確認", "2026/12/01", "TSMC", ""],
      ],
      消息原始: [
        ["日期", "代號", "題材", "標題", "連結", "來源名稱", "來源等級", "擷取時間", "語言"],
      ],
      每日情報: [
        ["日期", "時段", "分類", "代號", "名稱", "標題", "摘要", "數值", "來源網址", "來源名稱", "來源等級", "時間碼", "需查證", "寫入時間", "部分", "原始標題"],
      ],
      // 刻意使用舊版 12 欄表頭，驗證讀取舊 12 欄工作表不出錯且 ensureSheetHeaders_ 自動補上第 13 欄「刪除嘗試次數」
      TG佇列: [
        ["id", "日期", "事件鍵", "序號", "內容", "內容雜湊", "狀態", "notBefore", "嘗試次數", "message_id", "更新時間", "已通知"],
      ],
    },
    fetch: (url, opts) => {
      const method = url.split("/").pop();
      const body = JSON.parse(opts.payload || "{}");
      apiCalls.push({ method, body });
      if (method === "deleteMessage") {
        const mid = String(body.message_id);
        if (typeof deleteBehaviorByMsgId[mid] === "function") {
          return deleteBehaviorByMsgId[mid](body);
        }
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true, result: true }),
        };
      }
      if (method === "sendMessage" && body.text && body.text.includes("發送曾重試兩次之舊版") && send429CountForOld < 2) {
        send429CountForOld += 1;
        return {
          getResponseCode: () => 429,
          getContentText: () => JSON.stringify({ ok: false, error_code: 429, parameters: { retry_after: 5 }, description: "Too Many Requests: retry after 5" }),
        };
      }
      nextMsgId += 1;
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ ok: true, result: { message_id: nextMsgId } }),
      };
    },
  });

  const nowMs = new Date("2026-12-07T08:00:00+08:00").getTime();

  // =========================================================================
  // 1. 阻擋項 1：20 則同題材、各 120 字摘要（Codex 離線重現資料）+ 單則超長摘要
  //    - 真實入列、送出、重跑端到端驗證：
  //      切分後拆為多個 block（續塊開頭為「🏷 <b>題材：AI 伺服器（續）</b>」），每個 block <= 3500 字，不落入純文字截斷；
  //      20 則的 URL 鍵與標題鍵從佇列送出內容 100% 抽得回來；重跑時 20 則全部被濾掉！
  // =========================================================================
  const summary120 = "甲".repeat(120);
  const twentyThemeRows = [];
  for (let i = 1; i <= 20; i++) {
    const u = `https://news.example.com/ai-server-item-${i}`;
    sheetMap["消息原始"]._data.push([
      "2026/12/07",
      "",
      "AI 伺服器",
      `AI伺服器新聞原題${i}`,
      u,
      "經濟日報",
      "第三方",
      "2026/12/07 06:10:00",
      "zh",
    ]);
    twentyThemeRows.push([
      "2026/12/07",
      "早盤",
      "題材",
      "",
      "AI 伺服器",
      `AI伺服器重點結論第${i}則`,
      summary120,
      "",
      u,
      "經濟日報",
      "第三方",
      "",
      "是",
      "2026/12/07 07:30:00",
      "題材消息",
      `AI伺服器新聞原題${i}`,
    ]);
  }

  const enq20Res = ctx.dispatchTelegramIntelHook_("題材消息", "2026/12/07", "早盤", twentyThemeRows);
  assert.equal(enq20Res.ok, true);
  assert.equal(enq20Res.skipped, false);
  assert.ok(enq20Res.enqueuedChunks >= 2, "20 則 120 字摘要超過單則上限，應切分為至少 2 則訊息");
  assert.equal(
    sheetMap["TG佇列"]._data[0].length,
    13,
    "舊 12 欄工作表入列時，ensureSheetHeaders_ 應自動補齊第 13 欄『刪除嘗試次數』表頭"
  );
  assert.equal(sheetMap["TG佇列"]._data[0][12], "刪除嘗試次數");

  // 送出這批題材消息
  const proc20Res = ctx.processTelegramQueue_({ nowMs });
  assert.equal(proc20Res.ok, true);
  assert.equal(proc20Res.sent, enq20Res.enqueuedChunks);

  // 從佇列中已送出的內容抽回 sentKeySet，確認 20 則 URL 鍵與 20 則標題鍵 100% 抽得回來，且包含「（續）」組標題
  const extractedSet = {};
  const sentThemeRows = sheetMap["TG佇列"]._data.slice(1).filter((r) => r[2] === "ai_題材消息_早盤" && r[6] === "sent");
  const combinedSentHtml = sentThemeRows.map((r) => r[4]).join("\n\n");
  assert.equal(
    combinedSentHtml.includes("🏷 <b>題材：AI 伺服器（續）</b>"),
    true,
    "同一題材超過單一 block 上限時，續塊開頭應重複組標題並加『（續）』"
  );
  sentThemeRows.forEach((r) => ctx.extractTelegramAiSentKeysFromHtml_(r[4], extractedSet));
  for (let i = 1; i <= 20; i++) {
    assert.equal(
      extractedSet[`url:https://news.example.com/ai-server-item-${i}`],
      true,
      `第 ${i} 則新聞的 URL 鍵必須從送出內容完整抽回`
    );
    assert.equal(
      extractedSet[`title:AI伺服器重點結論第${i}則`],
      true,
      `第 ${i} 則新聞的標題鍵必須從送出內容完整抽回`
    );
  }

  // 重跑這 20 則：全部被濾掉，不重送！
  const rerun20Res = ctx.dispatchTelegramIntelHook_("題材消息", "2026/12/07", "早盤", twentyThemeRows);
  assert.equal(rerun20Res.ok, true);
  assert.equal(rerun20Res.skipped, true);
  assert.equal(rerun20Res.reason, "no_new_items_after_dedupe", "重跑時 20 則已送新聞必須全部被濾掉");
  assert.equal(rerun20Res.omittedCount, 20);

  // 單則超長摘要（4,000 字）測試：只截短摘要文字，<b>標題</b>、<a href> 連結、等級標籤完整保留且抽得回去重鍵
  const hugeSummary = "乙".repeat(4000);
  const singleHugeBlocks = Array.from(
    ctx.buildTelegramAiSummaryBlocks_([
      {
        cat: "個股",
        code: "2330",
        name: "台積電",
        title: "單則超長摘要測試標題",
        summary: hugeSummary,
        value: "重訊",
        url: "https://news.example.com/huge-single-item",
        src: "公開觀測站",
        level: "官方",
        verify: false,
      },
    ])
  );
  const chunksHuge = Array.from(ctx.splitTelegramBlocksToChunks_("🤖 標題", singleHugeBlocks));
  assert.equal(chunksHuge.length, 1);
  assert.ok(chunksHuge[0].length <= 4096);
  const hugeExtracted = ctx.extractTelegramAiSentKeysFromHtml_(chunksHuge[0], {});
  assert.equal(hugeExtracted["url:https://news.example.com/huge-single-item"], true, "單則超長摘要截短後仍須保留 <a href> 連結鍵");
  assert.equal(hugeExtracted["title:單則超長摘要測試標題"], true, "單則超長摘要截短後仍須保留 <b>標題</b> 鍵");
  assert.equal(chunksHuge[0].includes("[官方]"), true, "單則超長摘要截短後仍須保留等級標籤");

  // =========================================================================
  // 2. 建議項 1（7 天日曆日視窗：寫入日與前 6 天）+ 追加項 5（同一篇新聞對應多檔股票 & 同批同代號重複）
  // =========================================================================
  // 在 TG佇列 放入：
  // - 第 7 天 (2026/12/01，寫入日 2026/12/07 往前 6 天) 已送列 -> 算已送（應濾掉）
  // - 第 8 天 (2026/11/30，寫入日 2026/12/07 往前 7 天) 已送列 -> 不算已送（應保留）
  sheetMap["TG佇列"]._data.push(
    [
      "20261201_ai_消息摘要_早盤_d7_1",
      "2026/12/01",
      "ai_消息摘要_早盤",
      "1",
      '<b>🤖 AI</b>\n\n・<b>第7天標題</b>\n  └ 摘要（[第三方] <a href="https://news.example.com/day7-sent">經濟日報</a>）',
      "hd7",
      "sent",
      "",
      "1",
      "3101",
      "2026/12/01 07:35:00",
      "",
      "0",
    ],
    [
      "20261130_ai_消息摘要_早盤_d8_1",
      "2026/11/30",
      "ai_消息摘要_早盤",
      "1",
      '<b>🤖 AI</b>\n\n・<b>第8天標題</b>\n  └ 摘要（[第三方] <a href="https://news.example.com/day8-outside">經濟日報</a>）',
      "hd8",
      "sent",
      "",
      "1",
      "3102",
      "2026/11/30 07:35:00",
      "",
      "0",
    ]
  );

  // 同批包含：
  // - 第 7 天已送連結 (day7-sent) -> 應被濾掉，計入 N (N=1)
  // - 第 8 天連結 (day8-outside) -> 第 8 天不算已送，應保留
  // - 同一連結 (shared-semi-url) 對應 2330 與 2303 兩檔 -> 首次兩則都保留
  // - 2330 同代號重複出現一筆完全相同連結 (shared-semi-url) -> 靜默去掉，不計入 N（N 仍為 1）
  const multiStockBatchRows = [
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "第7天已送結論", "摘要", "", "https://news.example.com/day7-sent", "經濟日報", "第三方", "", "是", "2026/12/07 07:35:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "第8天視窗外結論", "摘要", "", "https://news.example.com/day8-outside", "經濟日報", "第三方", "", "是", "2026/12/07 07:35:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "晶圓代工雙雄受惠結論(台積電)", "2330摘要", "", "https://news.example.com/shared-semi-url", "經濟日報", "第三方", "", "是", "2026/12/07 07:35:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2330", "台積電", "晶圓代工雙雄受惠結論(台積電重複)", "2330重複摘要", "", "https://news.example.com/shared-semi-url", "經濟日報", "第三方", "", "是", "2026/12/07 07:35:00", "消息摘要", ""],
    ["2026/12/07", "早盤", "個股", "2303", "聯電", "晶圓代工雙雄受惠結論(聯電)", "2303摘要", "", "https://news.example.com/shared-semi-url", "經濟日報", "第三方", "", "是", "2026/12/07 07:35:00", "消息摘要", ""],
  ];

  const enqMultiRes = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", multiStockBatchRows);
  assert.equal(enqMultiRes.ok, true);
  assert.equal(enqMultiRes.skipped, false);
  const multiHtml = sheetMap["TG佇列"]._data[sheetMap["TG佇列"].getLastRow() - 1][4];
  assert.equal(multiHtml.includes("day7-sent"), false, "第 7 天 (2026/12/01) 在 7 個日曆日視窗內，算已送應濾掉");
  assert.equal(multiHtml.includes("day8-outside"), true, "第 8 天 (2026/11/30) 在 7 個日曆日視窗外，不算已送應保留");
  assert.equal(multiHtml.includes("晶圓代工雙雄受惠結論(台積電)"), true, "同一連結對應 2330 應保留");
  assert.equal(multiHtml.includes("晶圓代工雙雄受惠結論(聯電)"), true, "同一連結對應 2303 同批也應保留");
  assert.equal(multiHtml.includes("晶圓代工雙雄受惠結論(台積電重複)"), false, "同批同代號重複出現應靜默去掉");
  assert.equal(
    multiHtml.includes("（另有 1 則先前已發送或過期，完整內容見情報頁）"),
    true,
    "同批同代號重複靜默去掉不計入 N，N 只計真正已送的 day7-sent (N=1)"
  );

  // 送出這則早盤消息後，盤後再送同一連結對應 2330 與 2303 -> 兩則都因為跨次連結去重而被濾掉！
  ctx.processTelegramQueue_({ nowMs: nowMs + 1000 });
  const afterMultiRows = [
    ["2026/12/07", "盤後", "個股", "2330", "台積電", "盤後再送2330", "摘要", "", "https://news.example.com/shared-semi-url", "經濟日報", "第三方", "", "是", "2026/12/07 20:30:00", "消息摘要", ""],
    ["2026/12/07", "盤後", "個股", "2303", "聯電", "盤後再送2303", "摘要", "", "https://news.example.com/shared-semi-url", "經濟日報", "第三方", "", "是", "2026/12/07 20:30:00", "消息摘要", ""],
  ];
  const enqAfterMultiRes = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "盤後", afterMultiRows);
  assert.equal(enqAfterMultiRes.ok, true);
  assert.equal(enqAfterMultiRes.skipped, true);
  assert.equal(enqAfterMultiRes.reason, "no_new_items_after_dedupe", "先前任一檔送過該連結，後續再送時兩檔都濾掉");
  assert.equal(enqAfterMultiRes.omittedCount, 2);

  // =========================================================================
  // 3. 阻擋項 2：發送嘗試次數（第 9 欄）與刪除嘗試次數（第 13 欄）完全分開 + 讀取舊 12 欄資料列 + 刪除 5xx 三次跨輪計數
  // =========================================================================
  sheetMap["TG佇列"]._data.splice(1);
  apiCalls.length = 0;
  send429CountForOld = 0;

  // 舊版 finmind_盤後 入列並經歷 2 次 sendMessage 429、第 3 次成功（此時第 9 欄「嘗試次數」為 "3"，第 13 欄「刪除嘗試次數」為 "0"）
  ctx.enqueueTelegramEvent_("finmind_盤後", "💼 籌碼與營收重點", ["・<b>2330 台積電</b>：發送曾重試兩次之舊版"], "2026/12/07");
  ctx.processTelegramQueue_({ nowMs: nowMs + 10000 }); // 第 1 次 sendMessage 429 (attempts=1)
  ctx.processTelegramQueue_({ nowMs: nowMs + 20000 }); // 第 2 次 sendMessage 429 (attempts=2)
  const sendTry3 = ctx.processTelegramQueue_({ nowMs: nowMs + 30000 }); // 第 3 次 sendMessage 成功 (attempts=3, status=sent)
  assert.equal(sendTry3.sent, 1);
  const oldFinMindRow = sheetMap["TG佇列"]._data[1];
  assert.equal(oldFinMindRow[6], "sent");
  assert.equal(oldFinMindRow[8], "3", "舊版發送嘗試次數（第 9 欄）為 3");
  assert.equal(oldFinMindRow[12], "0", "舊版刪除嘗試次數（第 13 欄）初始為 0");
  const oldFinMindMsgId = oldFinMindRow[9];

  // 再手動放入一筆只有 12 欄（無第 13 欄）的舊資料列，驗證缺欄視為 0 且可正常刪除
  sheetMap["TG佇列"]._data.push([
    "20261207_finmind_盤後_legacy12col_1",
    "2026/12/07",
    "finmind_盤後",
    "1",
    "舊12欄資料",
    "h_legacy12",
    "sent",
    "",
    "5", // 第 9 欄發送次數就算為 5，也不影響第 13 欄刪除次數（缺欄視為 0）
    "3500",
    "2026/12/07 08:00:00",
    "",
  ]);

  // 入列並送出新版 finmind_盤後 -> 舊版（含發送重試 3 次的 oldFinMindRow 與 12 欄舊列 3500）都必須呼叫 deleteMessage 並標記 deleted！
  ctx.enqueueTelegramEvent_("finmind_盤後", "💼 籌碼與營收重點", ["・<b>2330 台積電</b>：新版內容"], "2026/12/07");
  const procNewFinMind = ctx.processTelegramQueue_({ nowMs: nowMs + 40000 });
  assert.equal(procNewFinMind.sent, 1);
  assert.equal(procNewFinMind.deleted, 2, "發送曾重試 3 次的舊版與舊 12 欄列皆應正常呼叫 deleteMessage 刪除");
  assert.equal(oldFinMindRow[6], "deleted");
  assert.equal(oldFinMindRow[8], "3", "刪除流程不得改動第 9 欄發送嘗試次數");
  assert.equal(oldFinMindRow[12], "1", "第 13 欄刪除嘗試次數應記為 1");

  // 驗證刪除遇 5xx 三次跨輪計數（第 13 欄 1 -> 2 -> 3，第 3 次後標 delete_failed）：
  sheetMap["TG佇列"]._data.splice(1);
  apiCalls.length = 0;
  deleteBehaviorByMsgId = {
    "3601": () => ({
      getResponseCode: () => 502,
      getContentText: () => JSON.stringify({ ok: false, error_code: 502, description: "Bad Gateway" }),
    }),
  };
  sheetMap["TG佇列"]._data.push(
    ["20261207_diag_defense_old5xx_1", "2026/12/07", "diag_defense", "1", "舊防守", "h_def_old", "sent", "", "1", "3601", "2026/12/07 08:00:00", "", "0"],
    ["20261207_diag_defense_new_1", "2026/12/07", "diag_defense", "1", "新防守", "h_def_new", "sent", "", "1", "3602", "2026/12/07 08:05:00", "", "0"]
  );
  propsStore.TG_QUEUE_PENDING = "1";
  const r5xx1 = ctx.processTelegramQueue_({ nowMs: nowMs + 50000 });
  assert.equal(r5xx1.deleteFailed, 0);
  assert.equal(sheetMap["TG佇列"]._data[1][6], "sent");
  assert.equal(sheetMap["TG佇列"]._data[1][12], "1", "第 1 次 5xx 後第 13 欄為 1");

  const r5xx2 = ctx.processTelegramQueue_({ nowMs: nowMs + 51000 });
  assert.equal(r5xx2.deleteFailed, 0);
  assert.equal(sheetMap["TG佇列"]._data[1][6], "sent");
  assert.equal(sheetMap["TG佇列"]._data[1][12], "2", "第 2 次 5xx 後第 13 欄為 2");

  const r5xx3 = ctx.processTelegramQueue_({ nowMs: nowMs + 52000 });
  assert.equal(r5xx3.deleteFailed, 1, "第 3 次 5xx 後標記 delete_failed");
  assert.equal(sheetMap["TG佇列"]._data[1][6], "delete_failed");
  assert.equal(sheetMap["TG佇列"]._data[1][12], "3", "第 3 次 5xx 後第 13 欄為 3");

  // =========================================================================
  // 4. 阻擋項 3（未通知的 unknown 列不得刪除，通知重試成功並標 Y 後才刪）+ 建議項 2（送出時間缺失/無法解析/晚於現在保守標 delete_skipped）
  // =========================================================================
  sheetMap["TG佇列"]._data.splice(1);
  apiCalls.length = 0;
  deleteBehaviorByMsgId = {};

  sheetMap["TG佇列"]._data.push(
    // (a) 送出時間缺失 ("") -> delete_skipped，不呼叫 API
    ["20261207_diag_upgrade_ts_empty", "2026/12/07", "diag_upgrade", "1", "時間空", "h_ts_1", "sent", "", "1", "3701", "", "", "0"],
    // (b) 送出時間無法解析 ("invalid-date") -> delete_skipped，不呼叫 API
    ["20261207_diag_upgrade_ts_bad", "2026/12/07", "diag_upgrade", "1", "時間壞", "h_ts_2", "sent", "", "1", "3702", "invalid-date", "", "0"],
    // (c) 送出時間晚於現在 ("2026/12/07 12:00:00" > now 08:01:00) -> delete_skipped，不呼叫 API
    ["20261207_diag_upgrade_ts_future", "2026/12/07", "diag_upgrade", "1", "時間未來", "h_ts_3", "sent", "", "1", "3703", "2026/12/07 12:00:00", "", "0"],
    // (d) 未通知的 unknown 舊列（第 12 欄為空白，有 message_id=3704） -> 未通知前絕不可刪除！
    ["20261207_diag_upgrade_unk_unnotified", "2026/12/07", "diag_upgrade", "1", "未知舊列", "h_ts_4", "unknown", "", "1", "3704", "2026/12/07 07:50:00", "", "0"],
    // (e) 最新版 (已 sent)
    ["20261207_diag_upgrade_latest", "2026/12/07", "diag_upgrade", "1", "最新升級", "h_ts_latest", "sent", "", "1", "3799", "2026/12/07 08:00:00", "", "0"]
  );

  // 模擬第 1 輪：通知寫入失敗（暫時讓 writeIntelPart_ 拋錯）
  const origWriteIntelPart = ctx.writeIntelPart_;
  ctx.writeIntelPart_ = function () {
    throw new Error("Simulated writeIntelPart_ failure");
  };
  propsStore.TG_QUEUE_PENDING = "1";
  const rUnkRun1 = ctx.processTelegramQueue_({ nowMs: nowMs + 60000 });
  assert.equal(rUnkRun1.deleteSkipped, 3, "時間缺失、無法解析、晚於現在的 3 列應標為 delete_skipped");
  assert.equal(rUnkRun1.deleted, 0, "未通知的 unknown 列 3704 絕不可在通知完成前被刪除");
  assert.equal(apiCalls.filter((c) => c.method === "deleteMessage").length, 0, "3701~3703 為 delete_skipped、3704 未通知，本輪 deleteMessage 呼叫數必為 0");
  const row3704 = sheetMap["TG佇列"]._data.find((r) => r[9] === "3704");
  assert.equal(row3704[6], "unknown", "通知寫入失敗時 3704 仍為 unknown");
  assert.equal(row3704[11], "", "通知寫入失敗時第 12 欄仍為空白");
  assert.equal(propsStore.TG_QUEUE_PENDING, "1");

  // 第 2 輪：恢復 writeIntelPart_，本輪步驟 4b 進場時 3704 第 12 欄仍為空白故不刪，接著步驟 6 成功寫入【通知】並將 3704 第 12 欄標為 Y，且保留 TG_QUEUE_PENDING="1"
  ctx.writeIntelPart_ = origWriteIntelPart;
  const rUnkRun2 = ctx.processTelegramQueue_({ nowMs: nowMs + 65000 });
  assert.equal(rUnkRun2.deleted, 0, "步驟 4b 執行時 3704 尚未通知，本輪先完成通知寫入與標記 Y");
  assert.equal(rUnkRun2.notifiedRowCount, 1, "步驟 6 成功為 3704 寫入【通知】");
  assert.equal(row3704[6], "unknown");
  assert.equal(row3704[11], "Y", "通知成功後第 12 欄標為 Y");
  assert.equal(rUnkRun2.hasMorePending, true, "3704 標為 Y 後成為可刪除候選，hasMorePending 必須為 true");
  assert.equal(propsStore.TG_QUEUE_PENDING, "1");

  // 第 3 輪：3704 已通知（第 12 欄 === "Y"），正式呼叫 deleteMessage 刪除並改為 deleted！
  const rUnkRun3 = ctx.processTelegramQueue_({ nowMs: nowMs + 70000 });
  assert.equal(rUnkRun3.deleted, 1, "已通知的 unknown 舊列 3704 在下一輪正式刪除");
  assert.equal(row3704[6], "deleted");
  assert.equal(row3704[11], "Y", "第 12 欄已通知標記 Y 完整保留");
  assert.equal(propsStore.TG_QUEUE_PENDING, "0");
});

test("s31c 修正驗證：連結+對象去重（跨段部分送出重跑不漏送、早盤2330送過盤後2303照送、續塊開頭解析、舊格式相容）、極長來源/跳脫膨脹標題/3000字連結防護（絕不進純文字截斷）、先去同批重複再計N、刪除只寫G/H/K/M欄", () => {
  const apiCalls = [];
  let nextMsgId = 5000;

  const { ctx, propsStore, sheetMap, logs } = loadBackend({
    properties: {
      TELEGRAM_ENABLED: "Y",
      TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      TG_TOPIC_20261207: "501",
    },
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
        ["2303", "聯電", 100000, 2000, 50, 52, 4000, 0.04],
      ],
      消息原始: [
        ["日期", "代號", "題材", "標題", "連結", "來源名稱", "來源等級", "擷取時間", "語言"],
        // 週四 (2026/12/03)：對週一 (2026/12/07) 屬過期
        ["2026/12/03", "2330", "", "週四過期新聞", "https://news.example.com/expired-dup-test", "經濟日報", "第三方", "2026/12/03 19:00:00", "zh"],
        ["2026/12/07", "2330", "", "今日新聞", "https://news.example.com/shared-cross-chunk", "經濟日報", "第三方", "2026/12/07 06:10:00", "zh"],
      ],
      每日情報: [
        ["日期", "時段", "分類", "代號", "名稱", "標題", "摘要", "數值", "來源網址", "來源名稱", "來源等級", "時間碼", "需查證", "寫入時間", "部分", "原始標題"],
      ],
      TG佇列: [
        ["id", "日期", "事件鍵", "序號", "內容", "內容雜湊", "狀態", "notBefore", "嘗試次數", "message_id", "更新時間", "已通知", "刪除嘗試次數"],
      ],
    },
    fetch: (url, opts) => {
      const method = url.split("/").pop();
      const body = JSON.parse(opts.payload || "{}");
      apiCalls.push({ method, body });
      if (method === "deleteMessage") {
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true, result: true }),
        };
      }
      nextMsgId += 1;
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ ok: true, result: { message_id: nextMsgId } }),
      };
    },
  });

  const nowMs = new Date("2026-12-07T08:00:00+08:00").getTime();

  // =========================================================================
  // 1. 阻擋項 1（已依 s31d 更新語意）：buildTelegramAiGroupKey_ 只用於同批去重與組 block、不帶對象抽鍵、部分分段送出後重跑、早盤 2330 送過盤後出現在 2303 不再送
  // =========================================================================
  {
    assert.equal(typeof ctx.parseTelegramAiGroupHeader_, "undefined", "s31d 已移除 parseTelegramAiGroupHeader_");
    const cases = [
      { item: { cat: "個股", code: "2330", name: "台積電" }, expectedKey: "2330" },
      { item: { cat: "個股", code: "00881", name: "國泰台灣5G+" }, expectedKey: "00881" },
      { item: { cat: "個股", code: "", name: "未上市特殊公司 & Co." }, expectedKey: "name:未上市特殊公司 & Co." },
      { item: { cat: "題材", code: "", name: "AI 伺服器 & 水冷" }, expectedKey: "theme:AI 伺服器 & 水冷" },
    ];
    for (const c of cases) {
      const k = ctx.buildTelegramAiGroupKey_(c.item);
      assert.equal(k, c.expectedKey);
    }

    // 分段開頭為「（續）」組標題時，extractTelegramAiSentKeysFromHtml_ 只抽連結鍵與標題鍵（不帶對象）
    const contChunkHtml =
      '<b>🤖 AI 個股消息摘要（2026/12/07 早盤）</b>\n\n📌 <b>2303 聯電（續）</b>\n・<b>聯電續段新聞</b>\n  └ 摘要（[第三方] <a href="https://news.example.com/umc-cont">經濟日報</a>）';
    const contSet = ctx.extractTelegramAiSentKeysFromHtml_(contChunkHtml, {});
    assert.equal(contSet["url:https://news.example.com/umc-cont"], true, "只抽 href 連結鍵，不帶對象");
    assert.equal(contSet["title:聯電續段新聞"], true, "只抽標題鍵，不帶對象");

    // 舊格式內容（無組標題）：同樣以「僅連結」鍵記錄
    const legacyHtml =
      '<b>🤖 AI 個股消息摘要（2026/12/03 早盤）</b>\n\n・<b>舊格式新聞標題</b>\n  └ 摘要（[第三方] <a href="https://news.example.com/legacy-no-group">經濟日報</a>）';
    const legacySet = ctx.extractTelegramAiSentKeysFromHtml_(legacyHtml, {});
    assert.equal(legacySet["url:https://news.example.com/legacy-no-group"], true, "無組標題的舊格式訊息同樣記錄『僅連結』鍵");
  }

  // (1b) 端到端驗證（s31d 語意）：同一連結 (shared-cross-chunk) 對應 2330 與 2303，被分在兩段：
  //      第 1 段（含 2330 + shared-cross-chunk）已 sent，第 2 段（含 2303 + shared-cross-chunk 與 2303 獨立新聞）仍 pending ->
  //      此時重跑帶上新項目並實際執行 processTelegramQueue_ ->
  //      因為 shared-cross-chunk 已在第 1 段送達使用者，新版中 2330 與 2303 的 shared-cross-chunk 都不再送（omittedCount = 12），
  //      而第 2 段未送出的獨立新聞與新增新聞保留在新版中並最終送出，舊第 2 段標為 superseded！
  {
    sheetMap["TG佇列"]._data.splice(1);
    apiCalls.length = 0;

    // 造一組會分成 2 個 chunk 的早盤摘要：2330 有 10 筆填充新聞 + shared-cross-chunk（位於第 1 段），2303 有 10 筆填充新聞 + shared-cross-chunk（位於第 2 段）
    const padSum = "丙".repeat(160);
    const v1Rows = [];
    for (let i = 1; i <= 10; i++) {
      v1Rows.push([
        "2026/12/07",
        "早盤",
        "個股",
        "2330",
        "台積電",
        `台積電填充新聞${i}`,
        padSum,
        "",
        `https://news.example.com/tsmc-pad-${i}`,
        "經濟日報",
        "第三方",
        "",
        "是",
        "2026/12/07 07:30:00",
        "消息摘要",
        "",
      ]);
    }
    v1Rows.push([
      "2026/12/07",
      "早盤",
      "個股",
      "2330",
      "台積電",
      "晶圓代工共同新聞(台積電)",
      "台積電角度摘要",
      "",
      "https://news.example.com/shared-cross-chunk",
      "經濟日報",
      "第三方",
      "",
      "是",
      "2026/12/07 07:30:00",
      "消息摘要",
      "",
    ]);
    for (let i = 1; i <= 10; i++) {
      v1Rows.push([
        "2026/12/07",
        "早盤",
        "個股",
        "2303",
        "聯電",
        `聯電填充新聞${i}`,
        padSum,
        "",
        `https://news.example.com/umc-pad-${i}`,
        "經濟日報",
        "第三方",
        "",
        "是",
        "2026/12/07 07:30:00",
        "消息摘要",
        "",
      ]);
    }
    v1Rows.push([
      "2026/12/07",
      "早盤",
      "個股",
      "2303",
      "聯電",
      "晶圓代工共同新聞(聯電)",
      "聯電角度摘要",
      "",
      "https://news.example.com/shared-cross-chunk",
      "經濟日報",
      "第三方",
      "",
      "是",
      "2026/12/07 07:30:00",
      "消息摘要",
      "",
    ]);

    const enqV1 = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", v1Rows);
    assert.equal(enqV1.ok, true);
    assert.equal(enqV1.enqueuedChunks, 2, "應切分為 2 段：第 1 段為 2330，第 2 段含 2303");

    // 執行 processTelegramQueue_ 時限制 maxItems: 1，使第 1 段（2330）變成 sent，第 2 段（2303）仍留在 pending
    const procPart1 = ctx.processTelegramQueue_({ nowMs, maxItems: 1 });
    assert.equal(procPart1.sent, 1);
    assert.equal(sheetMap["TG佇列"]._data[1][6], "sent", "第 1 段已 sent");
    assert.equal(sheetMap["TG佇列"]._data[2][6], "pending", "第 2 段仍為 pending");
    assert.equal(sheetMap["TG佇列"]._data[1][4].includes("晶圓代工共同新聞(台積電)"), true);
    assert.equal(sheetMap["TG佇列"]._data[2][4].includes("晶圓代工共同新聞(聯電)"), true);

    // 此時早盤重跑，帶上原本 v1Rows 及 1 筆新項目 (rerun-extra-item)：
    // - 第 1 段已送的 11 個連結（含 shared-cross-chunk）跨次只看連結，故 2330 的 11 筆與 2303 的 shared-cross-chunk 共 12 筆被略過
    // - 第 2 段尚未送出的 umc-pad-1..10 與新增的 rerun-extra-item 保留在新版中並送出！
    const v2Rows = v1Rows.concat([
      [
        "2026/12/07",
        "早盤",
        "個股",
        "2303",
        "聯電",
        "早盤重跑新增聯電新聞",
        "新增摘要",
        "",
        "https://news.example.com/rerun-extra-item",
        "經濟日報",
        "第三方",
        "",
        "是",
        "2026/12/07 07:40:00",
        "消息摘要",
        "",
      ],
    ]);
    const enqV2 = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", v2Rows);
    assert.equal(enqV2.ok, true);
    assert.equal(enqV2.skipped, false);
    assert.equal(enqV2.omittedCount, 12, "第 1 段已送的 11 個連結（對應 2330 的 11 筆 + 2303 共用的 1 筆）共 12 筆被略過");

    // 實際執行 processTelegramQueue_ 送出新版（舊版第 2 段被標為 superseded，新版正式送出）
    apiCalls.length = 0;
    const procV2 = ctx.processTelegramQueue_({ nowMs: nowMs + 5000, maxItems: 10 });
    assert.equal(procV2.ok, true);
    assert.equal(procV2.superseded, 1, "舊版未送的第 2 段被標為 superseded");
    const sentV2Texts = apiCalls.filter((c) => c.method === "sendMessage").map((c) => c.body.text).join("\n\n");
    assert.equal(sentV2Texts.includes("晶圓代工共同新聞(台積電)"), false, "已送出的連結不重送");
    assert.equal(sentV2Texts.includes("晶圓代工共同新聞(聯電)"), false, "s31d 跨次只看連結：第 1 段已送過該連結，第 2 段那檔股票的同連結不再送");
    assert.equal(sentV2Texts.includes("聯電填充新聞1"), true, "第 2 段未送出的其他連結新聞完整保留並送出");
    assert.equal(sentV2Texts.includes("早盤重跑新增聯電新聞"), true);
  }

  // (1c) 同一篇新聞早盤在 2330 送過、盤後出現在 2303 -> 跨次只看連結，盤後不送，計入 N
  {
    sheetMap["TG佇列"]._data.splice(1);
    apiCalls.length = 0;
    const morningOnly2330 = [
      ["2026/12/07", "早盤", "個股", "2330", "台積電", "早盤2330獨送新聞", "摘要", "", "https://news.example.com/morning-2330-only", "經濟日報", "第三方", "", "是", "2026/12/07 07:30:00", "消息摘要", ""],
    ];
    ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", morningOnly2330);
    ctx.processTelegramQueue_({ nowMs: nowMs + 10000 });

    const afternoon2303AndNew = [
      ["2026/12/07", "盤後", "個股", "2303", "聯電", "盤後2303出現早盤已送連結", "聯電摘要", "", "https://news.example.com/morning-2330-only", "經濟日報", "第三方", "", "是", "2026/12/07 20:30:00", "消息摘要", ""],
      ["2026/12/07", "盤後", "個股", "2303", "聯電", "盤後2303全新新聞", "聯電新摘要", "", "https://news.example.com/afternoon-2303-fresh", "經濟日報", "第三方", "", "是", "2026/12/07 20:30:00", "消息摘要", ""],
    ];
    const enqAfter = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "盤後", afternoon2303AndNew);
    assert.equal(enqAfter.ok, true);
    assert.equal(enqAfter.skipped, false);
    assert.equal(enqAfter.omittedCount, 1);
    const afterRowHtml = sheetMap["TG佇列"]._data[sheetMap["TG佇列"].getLastRow() - 1][4];
    assert.equal(afterRowHtml.includes("盤後2303出現早盤已送連結"), false, "早盤已在 2330 送過該連結，盤後出現在 2303 不再送");
    assert.equal(afterRowHtml.includes("盤後2303全新新聞"), true);
    assert.equal(afterRowHtml.includes("（另有 1 則先前已發送或過期，完整內容見情報頁）"), true);
  }

  // =========================================================================
  // 2. 阻擋項 2：任何 AI block 都不得進入純文字截斷
  //    - 來源名稱 4,000 字（Codex 重現資料） -> 縮短後鍵抽得回來
  //    - 標題含大量 &<> 跳脫後膨脹 -> 在跳脫後計算長度，長度正確且鍵抽得回來
  //    - 連結 3,000 字 -> 該項目被丟棄 (oversizedDropped=1)，記一行固定日誌，不計入「另有 N 則」，其他項目照送
  //    - spy normalizeSingleTelegramBlock_ 確認所有 AI block 長度皆 <= blockLimit，0 次進入純文字截斷分支
  // =========================================================================
  {
    sheetMap["TG佇列"]._data.splice(1);
    apiCalls.length = 0;
    logs.length = 0;

    let plainTextFallbackTriggered = 0;
    const origNormBlock = ctx.normalizeSingleTelegramBlock_;
    ctx.normalizeSingleTelegramBlock_ = function (blockHtml, maxBlockLen) {
      const limit = typeof maxBlockLen === "number" && maxBlockLen > 0 ? maxBlockLen : 3500;
      const s = String(blockHtml || "").trim();
      if (s.length > limit) {
        plainTextFallbackTriggered += 1;
      }
      return origNormBlock.call(this, blockHtml, maxBlockLen);
    };

    try {
      const src4000 = "源".repeat(4000);
      const val2000 = "值".repeat(2000);
      const ampTitle = "&<>".repeat(40); // 120 字元含大量 &<>，跳脫後膨脹為 520 字元，依規則縮短至 60 字以內並保留連結鍵
      const url3000 = "https://news.example.com/" + "u".repeat(3000);

      const extremeRows = [
        // (a) 來源名稱 4,000 字 + value 2,000 字
        [
          "2026/12/07",
          "早盤",
          "個股",
          "2330",
          "台積電",
          "來源名稱4000字測試標題",
          "正常摘要內容",
          val2000,
          "https://news.example.com/src-4000-url",
          src4000,
          "第三方",
          "",
          "是",
          "2026/12/07 07:30:00",
          "消息摘要",
          "",
        ],
        // (b) 標題含大量 &<> 跳脫後膨脹 + 超長摘要 3,400 字
        [
          "2026/12/07",
          "早盤",
          "個股",
          "2330",
          "台積電",
          ampTitle,
          "摘".repeat(3400),
          "重訊&<>".repeat(15),
          "https://news.example.com/amp-title-url",
          "公開觀測站&<>".repeat(10),
          "官方",
          "",
          "",
          "2026/12/07 07:30:00",
          "消息摘要",
          "",
        ],
        // (c) 連結本身極長 (3,000 字) -> 必須被丟棄 (oversizedDropped=1)，不寫入 Telegram、不計入「另有 N 則」
        [
          "2026/12/07",
          "早盤",
          "個股",
          "2330",
          "台積電",
          "連結3000字極長項目",
          "這筆因連結極長應被丟棄",
          "",
          url3000,
          "經濟日報",
          "第三方",
          "",
          "是",
          "2026/12/07 07:30:00",
          "消息摘要",
          "",
        ],
      ];

      const enqExtreme = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", extremeRows);
      assert.equal(enqExtreme.ok, true);
      assert.equal(enqExtreme.skipped, false);
      assert.equal(enqExtreme.oversizedDropped, 1, "連結 3,000 字的項目應計入 oversizedDropped=1");
      assert.equal(plainTextFallbackTriggered, 0, "任何 AI block 都不得超過切分上限或進入 normalizeSingleTelegramBlock_ 截斷分支");
      assert.ok(
        logs.some((l) => l.includes("Telegram AI 摘要略過超長或無法保留去重鍵之項目: count=1")),
        "丟棄超長連結項目時應記一行固定日誌"
      );

      const enqRows = sheetMap["TG佇列"]._data.slice(1);
      const allEnqHtml = enqRows.map((r) => r[4]).join("\n\n");
      assert.equal(allEnqHtml.includes("連結3000字極長項目"), false, "連結 3,000 字項目不得寫入 Telegram");
      assert.equal(allEnqHtml.includes("先前已發送或過期"), false, "oversizedDropped 不得計入『另有 N 則先前已發送或過期』");

      const extractedExtreme = {};
      enqRows.forEach((r) => ctx.extractTelegramAiSentKeysFromHtml_(r[4], extractedExtreme));
      assert.equal(
        extractedExtreme["url:https://news.example.com/src-4000-url"],
        true,
        "來源名稱 4,000 字縮短後，URL 鍵必須完整抽回"
      );
      assert.equal(
        extractedExtreme["url:https://news.example.com/amp-title-url"],
        true,
        "標題含大量 &<> 跳脫膨脹縮短後，URL 鍵必須完整抽回"
      );
    } finally {
      ctx.normalizeSingleTelegramBlock_ = origNormBlock;
    }
  }

  // =========================================================================
  // 3. 阻擋項 3：先去同批重複，再判斷已送與過期
  //    - 同連結同代號重複兩筆且先前已送，另有 1 筆新新聞 -> N = 1
  //    - 同連結同代號重複兩筆且過期，另有 1 筆新新聞 -> N = 1
  // =========================================================================
  {
    sheetMap["TG佇列"]._data.splice(1);
    sheetMap["TG佇列"]._data.push([
      "20261206_ai_消息摘要_盤後_prev_1",
      "2026/12/06",
      "ai_消息摘要_盤後",
      "1",
      '<b>🤖 AI</b>\n\n📌 <b>2330 台積電</b>\n・<b>先前已送標題</b>\n  └ 摘要（[第三方] <a href="https://news.example.com/already-sent-dup">經濟日報</a>）',
      "h_prev",
      "sent",
      "",
      "1",
      "5201",
      "2026/12/06 20:35:00",
      "",
      "0",
    ]);

    // (3a) 同連結同代號重複兩筆且先前已送 + 1 筆新新聞 -> N = 1
    const dupSentBatch = [
      ["2026/12/07", "早盤", "個股", "2330", "台積電", "已送重複筆1", "摘要1", "", "https://news.example.com/already-sent-dup", "經濟日報", "第三方", "", "是", "2026/12/07 07:30:00", "消息摘要", ""],
      ["2026/12/07", "早盤", "個股", "2330", "台積電", "已送重複筆2", "摘要2", "", "https://news.example.com/already-sent-dup", "經濟日報", "第三方", "", "是", "2026/12/07 07:30:00", "消息摘要", ""],
      ["2026/12/07", "早盤", "個股", "2330", "台積電", "今日新新聞A", "新摘要A", "", "https://news.example.com/new-item-a", "經濟日報", "第三方", "", "是", "2026/12/07 07:30:00", "消息摘要", ""],
    ];
    const resDupSent = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", dupSentBatch);
    assert.equal(resDupSent.ok, true);
    const htmlDupSent = sheetMap["TG佇列"]._data[sheetMap["TG佇列"].getLastRow() - 1][4];
    assert.equal(
      htmlDupSent.includes("（另有 1 則先前已發送或過期，完整內容見情報頁）"),
      true,
      "同連結同代號重複兩筆且先前已送時，先去同批重複再計已送，N 必須為 1（非 2）"
    );

    // (3b) 同連結同代號重複兩筆且在消息原始屬過期 (2026/12/03 週四) + 1 筆新新聞 -> N = 1
    const dupExpiredBatch = [
      ["2026/12/07", "盤後", "個股", "2330", "台積電", "過期重複筆1", "摘要1", "", "https://news.example.com/expired-dup-test", "經濟日報", "第三方", "", "是", "2026/12/07 20:30:00", "消息摘要", ""],
      ["2026/12/07", "盤後", "個股", "2330", "台積電", "過期重複筆2", "摘要2", "", "https://news.example.com/expired-dup-test", "經濟日報", "第三方", "", "是", "2026/12/07 20:30:00", "消息摘要", ""],
      ["2026/12/07", "盤後", "個股", "2330", "台積電", "今日新新聞B", "新摘要B", "", "https://news.example.com/new-item-b", "經濟日報", "第三方", "", "是", "2026/12/07 20:30:00", "消息摘要", ""],
    ];
    const resDupExpired = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "盤後", dupExpiredBatch);
    assert.equal(resDupExpired.ok, true);
    const htmlDupExpired = sheetMap["TG佇列"]._data[sheetMap["TG佇列"].getLastRow() - 1][4];
    assert.equal(
      htmlDupExpired.includes("（另有 1 則先前已發送或過期，完整內容見情報頁）"),
      true,
      "同連結同代號重複兩筆且過期時，先去同批重複再計過期，N 必須為 1（非 2）"
    );
  }

  // =========================================================================
  // 4. 建議項：刪除流程只寫實際需要的欄位（G、需要時的 H、K、M），第 9 欄與第 12 欄絕不寫入
  // =========================================================================
  {
    sheetMap["TG佇列"]._data.splice(1);
    sheetMap["TG佇列"]._data.push(
      ["20261207_diag_stand2_old_1", "2026/12/07", "diag_stand2", "1", "舊立2", "h_st2_old", "sent", "", "1", "5301", "2026/12/07 07:50:00", "", "0"],
      ["20261207_diag_stand2_new_1", "2026/12/07", "diag_stand2", "1", "新立2", "h_st2_new", "sent", "", "1", "5302", "2026/12/07 07:55:00", "", "0"]
    );

    const writtenRanges = [];
    const origGetRange = sheetMap["TG佇列"].getRange.bind(sheetMap["TG佇列"]);
    sheetMap["TG佇列"].getRange = function (row, col, numRows = 1, numCols = 1) {
      const rng = origGetRange(row, col, numRows, numCols);
      const origSetValues = rng.setValues.bind(rng);
      rng.setValues = function (vals) {
        writtenRanges.push({ row, col, numRows, numCols });
        return origSetValues(vals);
      };
      return rng;
    };

    try {
      propsStore.TG_QUEUE_PENDING = "1";
      const delRes = ctx.processTelegramQueue_({ nowMs: nowMs + 20000 });
      assert.equal(delRes.deleted, 1);
      // 檢查對第 2 列（舊列 5301）寫入的所有欄範圍：只能包含 G(7)、H(8)、K(11)、M(13)，絕不能涵蓋第 9 欄(I)、第 10 欄(J) 或第 12 欄(L)
      assert.ok(writtenRanges.length > 0);
      for (const wr of writtenRanges) {
        const startCol = wr.col;
        const endCol = wr.col + wr.numCols - 1;
        for (let c = startCol; c <= endCol; c++) {
          assert.ok(
            c === 7 || c === 8 || c === 11 || c === 13,
            `刪除流程寫入欄位不得包含第 ${c} 欄（實際寫入範圍 col=${wr.col}, numCols=${wr.numCols}）`
          );
        }
      }
    } finally {
      sheetMap["TG佇列"].getRange = origGetRange;
    }
  }
});

test("s31d 修正驗證：Codex verify2 重現資料（無代號數字名2330、英文代號TSLA、題材晶片與晶片（續））、同連結跨次只看連結、部分分段重跑（2330+X已送、2303+X與2317+Y待送時重跑只送2317+Y）、刪除次數先寫再呼叫三種故障注入", () => {
  const apiCalls = [];
  let nextMsgId = 6000;
  let customDeleteHandler = null;

  const { ctx, propsStore, sheetMap } = loadBackend({
    properties: {
      TELEGRAM_ENABLED: "Y",
      TELEGRAM_BOT_TOKEN: FAKE_BOT_TOKEN,
      TELEGRAM_CHAT_ID: FAKE_CHAT_ID,
      TG_TOPIC_20261207: "601",
    },
    sheets: {
      持股: [
        ["表頭1"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2330", "台積電", 1000000, 1000, 1000, 1050, 50000, 0.05],
        ["2303", "聯電", 100000, 2000, 50, 52, 4000, 0.04],
        ["2317", "鴻海", 200000, 1000, 200, 210, 10000, 0.05],
      ],
      消息原始: [
        ["日期", "代號", "題材", "標題", "連結", "來源名稱", "來源等級", "擷取時間", "語言"],
      ],
      每日情報: [
        ["日期", "時段", "分類", "代號", "名稱", "標題", "摘要", "數值", "來源網址", "來源名稱", "來源等級", "時間碼", "需查證", "寫入時間", "部分", "原始標題"],
      ],
      TG佇列: [
        ["id", "日期", "事件鍵", "序號", "內容", "內容雜湊", "狀態", "notBefore", "嘗試次數", "message_id", "更新時間", "已通知", "刪除嘗試次數"],
      ],
    },
    fetch: (url, opts) => {
      const method = url.split("/").pop();
      const body = JSON.parse(opts.payload || "{}");
      apiCalls.push({ method, body });
      if (method === "deleteMessage") {
        if (typeof customDeleteHandler === "function") {
          return customDeleteHandler(body);
        }
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true, result: true }),
        };
      }
      nextMsgId += 1;
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ ok: true, result: { message_id: nextMsgId } }),
      };
    },
  });

  const nowMs = new Date("2026-12-07T08:00:00+08:00").getTime();

  // =========================================================================
  // 1. Codex verify2 的重現資料都不再被丟棄（keptItemsCount = 1, oversizedDropped = 0），重跑時也能正確濾掉
  //    - {cat:"個股", code:"", name:"2330", title:"新聞", url:"https://example.com/a"}
  //    - 英文代號 TSLA
  //    - 題材「晶片」與「晶片（續）」
  // =========================================================================
  {
    const reproNoCode2330 = { cat: "個股", code: "", name: "2330", title: "新聞", summary: "無代號數字名稱摘要", url: "https://example.com/a", src: "來源", level: "第三方" };
    const st1 = ctx.buildTelegramAiSummaryBlocksWithStats_([reproNoCode2330]);
    assert.equal(st1.keptItemsCount, 1, "無代號數字名稱 2330 不得被丟棄");
    assert.equal(st1.oversizedDropped, 0);

    const reproTsla = { cat: "個股", code: "TSLA", name: "Tesla", title: "特斯拉新聞", summary: "英文代號摘要", url: "https://example.com/tsla", src: "Reuters", level: "第三方" };
    const st2 = ctx.buildTelegramAiSummaryBlocksWithStats_([reproTsla]);
    assert.equal(st2.keptItemsCount, 1, "英文代號 TSLA 不得被丟棄");
    assert.equal(st2.oversizedDropped, 0);

    const reproChip1 = { cat: "題材", code: "", name: "晶片", title: "晶片題材新聞", summary: "晶片摘要", url: "https://example.com/chip-shared", src: "經濟日報", level: "第三方" };
    const reproChip2 = { cat: "題材", code: "", name: "晶片（續）", title: "晶片續題材新聞", summary: "晶片（續）摘要", url: "https://example.com/chip-shared", src: "經濟日報", level: "第三方" };
    const stChip1 = ctx.buildTelegramAiSummaryBlocksWithStats_([reproChip1]);
    const stChip2 = ctx.buildTelegramAiSummaryBlocksWithStats_([reproChip2]);
    assert.equal(stChip1.keptItemsCount, 1);
    assert.equal(stChip1.oversizedDropped, 0);
    assert.equal(stChip2.keptItemsCount, 1);
    assert.equal(stChip2.oversizedDropped, 0);
    assert.notEqual(
      ctx.buildTelegramAiGroupKey_(reproChip1),
      ctx.buildTelegramAiGroupKey_(reproChip2),
      "題材『晶片』與『晶片（續）』的同批對象鍵必須區分開，不得合併"
    );

    // 同一批同時送出上述四筆（其中「晶片」與「晶片（續）」共用同一連結 https://example.com/chip-shared）：
    // 首次同批對象不同，4 筆都送出；重跑時因連結皆已送出，4 筆全部濾掉！
    const reproRows = [
      ["2026/12/07", "早盤", "個股", "", "2330", "新聞", "無代號數字名稱摘要", "", "https://example.com/a", "來源", "第三方", "", "", "2026/12/07 07:30:00", "消息摘要", ""],
      ["2026/12/07", "早盤", "個股", "TSLA", "Tesla", "特斯拉新聞", "英文代號摘要", "", "https://example.com/tsla", "Reuters", "第三方", "", "", "2026/12/07 07:30:00", "消息摘要", ""],
      ["2026/12/07", "早盤", "題材", "", "晶片", "晶片題材新聞", "晶片摘要", "", "https://example.com/chip-shared", "經濟日報", "第三方", "", "", "2026/12/07 07:30:00", "題材消息", ""],
      ["2026/12/07", "早盤", "題材", "", "晶片（續）", "晶片續題材新聞", "晶片（續）摘要", "", "https://example.com/chip-shared", "經濟日報", "第三方", "", "", "2026/12/07 07:30:00", "題材消息", ""],
    ];
    const enqRepro = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", reproRows);
    assert.equal(enqRepro.ok, true);
    assert.equal(enqRepro.skipped, false);
    assert.equal(enqRepro.oversizedDropped, 0);
    const procRepro = ctx.processTelegramQueue_({ nowMs });
    assert.equal(procRepro.sent, 1);
    const sentReproText = apiCalls.filter((c) => c.method === "sendMessage").map((c) => c.body.text).join("\n\n");
    assert.equal(sentReproText.includes("無代號數字名稱摘要"), true);
    assert.equal(sentReproText.includes("英文代號摘要"), true);
    assert.equal(sentReproText.includes("晶片題材新聞"), true, "題材『晶片』應送出");
    assert.equal(sentReproText.includes("晶片續題材新聞"), true, "題材『晶片（續）』同批同連結也應送出");

    // 重跑：全部被濾掉！
    const rerunRepro = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", reproRows);
    assert.equal(rerunRepro.ok, true);
    assert.equal(rerunRepro.skipped, true);
    assert.equal(rerunRepro.reason, "no_new_items_after_dedupe");
    assert.equal(rerunRepro.omittedCount, 4);
  }

  // =========================================================================
  // 2. 同一連結：
  //    - 首次在 2330、2303 兩檔底下都送
  //    - 之後任何一檔都不再送
  //    - 早盤在 2330 送過，盤後出現在 2303 -> 不送，計入 N
  // =========================================================================
  {
    sheetMap["TG佇列"]._data.splice(1);
    apiCalls.length = 0;

    const firstBoth = [
      ["2026/12/07", "早盤", "個股", "2330", "台積電", "共同新聞2330標題", "2330摘要", "", "https://example.com/same-link-1", "經濟日報", "第三方", "", "", "2026/12/07 07:30:00", "消息摘要", ""],
      ["2026/12/07", "早盤", "個股", "2303", "聯電", "共同新聞2303標題", "2303摘要", "", "https://example.com/same-link-1", "經濟日報", "第三方", "", "", "2026/12/07 07:30:00", "消息摘要", ""],
    ];
    const enqBoth = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", firstBoth);
    assert.equal(enqBoth.ok, true);
    assert.equal(enqBoth.skipped, false);
    ctx.processTelegramQueue_({ nowMs: nowMs + 1000 });
    const firstBothText = apiCalls.filter((c) => c.method === "sendMessage").map((c) => c.body.text).join("\n\n");
    assert.equal(firstBothText.includes("共同新聞2330標題"), true, "首次在 2330 送出");
    assert.equal(firstBothText.includes("共同新聞2303標題"), true, "首次在 2303 也送出");

    // 之後出現在 2317（任何一檔）都不再送
    const laterAnyStock = [
      ["2026/12/07", "盤後", "個股", "2317", "鴻海", "共同新聞2317標題", "2317摘要", "", "https://example.com/same-link-1", "經濟日報", "第三方", "", "", "2026/12/07 20:30:00", "消息摘要", ""],
    ];
    const enqLaterAny = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "盤後", laterAnyStock);
    assert.equal(enqLaterAny.ok, true);
    assert.equal(enqLaterAny.skipped, true);
    assert.equal(enqLaterAny.omittedCount, 1, "之後在任何一檔都不再送並計入 N=1");

    // 早盤只在 2330 送過 same-link-2，盤後出現在 2303 -> 不送，計入 N
    const morning2330 = [
      ["2026/12/07", "早盤", "個股", "2330", "台積電", "早盤2330標題", "摘要", "", "https://example.com/same-link-2", "經濟日報", "第三方", "", "", "2026/12/07 07:40:00", "消息摘要", ""],
    ];
    ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", morning2330);
    ctx.processTelegramQueue_({ nowMs: nowMs + 2000 });

    const afternoon2303Only = [
      ["2026/12/07", "盤後", "個股", "2303", "聯電", "盤後2303標題", "摘要", "", "https://example.com/same-link-2", "經濟日報", "第三方", "", "", "2026/12/07 20:30:00", "消息摘要", ""],
    ];
    const enqAfter2303 = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "盤後", afternoon2303Only);
    assert.equal(enqAfter2303.ok, true);
    assert.equal(enqAfter2303.skipped, true);
    assert.equal(enqAfter2303.omittedCount, 1, "早盤在 2330 送過，盤後出現在 2303 不送且計入 N=1");
  }

  // =========================================================================
  // 3. 部分分段重跑：第 1 段已送（2330 + X）、第 2 段待送（2303 + X、2317 + Y）
  //    - 新版只帶 2317 + Y
  //    - 舊第 2 段 superseded
  //    - 斷言 Y 最終送出、X 不重送
  // =========================================================================
  {
    sheetMap["TG佇列"]._data.splice(1);
    apiCalls.length = 0;

    // 讓第 1 段為 2330 + X（摘要 3,200 字，單一 block 約 3,300 字），第 2 段為 2303 + X（摘要 1,500 字）與 2317 + Y（3300 + 1600 > 4096 拆成第 2 段）
    const batchRows = [
      ["2026/12/07", "早盤", "個股", "2330", "台積電", "2330的X新聞", "丁".repeat(3200), "", "https://example.com/news-X", "經濟日報", "第三方", "", "", "2026/12/07 07:30:00", "消息摘要", ""],
      ["2026/12/07", "早盤", "個股", "2303", "聯電", "2303的X新聞", "戊".repeat(1500), "", "https://example.com/news-X", "經濟日報", "第三方", "", "", "2026/12/07 07:30:00", "消息摘要", ""],
      ["2026/12/07", "早盤", "個股", "2317", "鴻海", "2317的Y新聞", "摘要Y", "", "https://example.com/news-Y", "經濟日報", "第三方", "", "", "2026/12/07 07:30:00", "消息摘要", ""],
    ];

    const enqInit = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", batchRows);
    assert.equal(enqInit.ok, true);
    assert.equal(enqInit.enqueuedChunks, 2, "分為 2 段：第 1 段為 2330+X，第 2 段為 2303+X 與 2317+Y");

    // 先只送第 1 段（maxItems: 1）
    const p1 = ctx.processTelegramQueue_({ nowMs: nowMs + 5000, maxItems: 1 });
    assert.equal(p1.sent, 1);
    assert.equal(sheetMap["TG佇列"]._data[1][6], "sent");
    assert.equal(sheetMap["TG佇列"]._data[2][6], "pending");
    assert.equal(sheetMap["TG佇列"]._data[1][4].includes("2330的X新聞"), true);
    assert.equal(sheetMap["TG佇列"]._data[2][4].includes("2303的X新聞"), true);
    assert.equal(sheetMap["TG佇列"]._data[2][4].includes("2317的Y新聞"), true);

    // 重跑同一批 batchRows：第 1 段的連結 X 已送出，所以新版只帶 2317 + Y（2330+X 與 2303+X 共 2 筆被略過，omittedCount = 2）
    const enqRerun = ctx.dispatchTelegramIntelHook_("消息摘要", "2026/12/07", "早盤", batchRows);
    assert.equal(enqRerun.ok, true);
    assert.equal(enqRerun.skipped, false);
    assert.equal(enqRerun.omittedCount, 2, "2330+X 與 2303+X 共 2 筆因連結 X 已送出而被略過");

    apiCalls.length = 0;
    const p2 = ctx.processTelegramQueue_({ nowMs: nowMs + 6000, maxItems: 10 });
    assert.equal(p2.ok, true);
    assert.equal(p2.superseded, 1, "舊第 2 段被標為 superseded");
    assert.equal(sheetMap["TG佇列"]._data[2][6], "superseded");

    const rerunSentTexts = apiCalls.filter((c) => c.method === "sendMessage").map((c) => c.body.text).join("\n\n");
    assert.equal(rerunSentTexts.includes("2317的Y新聞"), true, "Y 最終送出");
    assert.equal(rerunSentTexts.includes("https://example.com/news-Y"), true, "Y 的連結最終送出");
    assert.equal(rerunSentTexts.includes("2330的X新聞"), false, "X 不重送");
    assert.equal(rerunSentTexts.includes("2303的X新聞"), false, "2303 的 X 也不重送");
    assert.equal(rerunSentTexts.includes("https://example.com/news-X"), false, "連結 X 不重送");
  }

  // =========================================================================
  // 4. 刪除次數先寫再呼叫（s31d §2 三種故障注入）
  //    (4a) 次數寫入失敗 -> 不呼叫 API
  //    (4b) 狀態寫入失敗 -> 下一輪 not found -> deleted
  //    (4c) 429 後次數已寫入 -> 累計到 3 次，標 delete_failed
  // =========================================================================
  {
    // (4a) 次數寫入失敗（第 13 欄 M setValues 拋錯） -> 不呼叫 deleteMessage API
    sheetMap["TG佇列"]._data.splice(1);
    apiCalls.length = 0;
    customDeleteHandler = null;
    sheetMap["TG佇列"]._data.push(
      ["20261207_diag_defense_old_a", "2026/12/07", "diag_defense", "1", "舊防守A", "h_old_a", "sent", "", "1", "6101", "2026/12/07 07:50:00", "", "0"],
      ["20261207_diag_defense_new_a", "2026/12/07", "diag_defense", "1", "新防守A", "h_new_a", "sent", "", "1", "6102", "2026/12/07 07:55:00", "", "0"]
    );

    const origGetRange = sheetMap["TG佇列"].getRange.bind(sheetMap["TG佇列"]);
    sheetMap["TG佇列"].getRange = function (row, col, numRows = 1, numCols = 1) {
      const rng = origGetRange(row, col, numRows, numCols);
      if (row === 2 && col === 13) {
        rng.setValues = function () {
          throw new Error("Simulated col 13 write failure");
        };
      }
      return rng;
    };

    try {
      propsStore.TG_QUEUE_PENDING = "1";
      const resFailCol13 = ctx.processTelegramQueue_({ nowMs: nowMs + 10000 });
      assert.equal(resFailCol13.deleted, 0);
      assert.equal(
        apiCalls.filter((c) => c.method === "deleteMessage").length,
        0,
        "第 13 欄刪除次數寫入失敗時，本輪絕不可呼叫 deleteMessage API"
      );
      assert.equal(sheetMap["TG佇列"]._data[1][6], "sent", "狀態仍為 sent 留待下一輪");
      assert.equal(sheetMap["TG佇列"]._data[1][12], "0", "第 13 欄未寫入成功");
      assert.equal(propsStore.TG_QUEUE_PENDING, "1", "待辦旗標保持為 1");
    } finally {
      sheetMap["TG佇列"].getRange = origGetRange;
    }

    // (4b) 狀態寫入失敗（第 1 輪第 13 欄寫入成功、API 刪除成功，但第 7 欄 G 狀態寫回拋錯） ->
    //      第 2 輪恢復寫入後再呼叫 deleteMessage 得到 "message to delete not found" -> 視為 deleted！
    sheetMap["TG佇列"]._data.splice(1);
    apiCalls.length = 0;
    let msg6201DeletedOnRemote = false;
    customDeleteHandler = (body) => {
      if (String(body.message_id) === "6201") {
        if (!msg6201DeletedOnRemote) {
          msg6201DeletedOnRemote = true;
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({ ok: true, result: true }),
          };
        }
        return {
          getResponseCode: () => 400,
          getContentText: () => JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: message to delete not found" }),
        };
      }
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({ ok: true, result: true }),
      };
    };

    sheetMap["TG佇列"]._data.push(
      ["20261207_diag_defense_old_b", "2026/12/07", "diag_defense", "1", "舊防守B", "h_old_b", "sent", "", "1", "6201", "2026/12/07 07:50:00", "", "0"],
      ["20261207_diag_defense_new_b", "2026/12/07", "diag_defense", "1", "新防守B", "h_new_b", "sent", "", "1", "6202", "2026/12/07 07:55:00", "", "0"]
    );

    let failStatusWriteOnce = true;
    sheetMap["TG佇列"].getRange = function (row, col, numRows = 1, numCols = 1) {
      const rng = origGetRange(row, col, numRows, numCols);
      if (failStatusWriteOnce && row === 2 && col === 7) {
        rng.setValues = function () {
          throw new Error("Simulated col 7 status write failure");
        };
      }
      return rng;
    };

    try {
      propsStore.TG_QUEUE_PENDING = "1";
      const resRound1 = ctx.processTelegramQueue_({ nowMs: nowMs + 20000 });
      assert.equal(resRound1.deleted, 0, "第 1 輪狀態寫回失敗");
      assert.equal(msg6201DeletedOnRemote, true, "第 1 輪已實際呼叫 deleteMessage");
      assert.equal(sheetMap["TG佇列"]._data[1][12], "1", "第 1 輪呼叫前已先寫入第 13 欄次數 = 1");
      assert.equal(sheetMap["TG佇列"]._data[1][6], "sent", "狀態寫回失敗故仍為 sent");
      assert.equal(propsStore.TG_QUEUE_PENDING, "1", "待辦旗標保持為 1");

      // 第 2 輪：恢復第 7 欄寫入，API 回傳 not found -> 視為 deleted！
      failStatusWriteOnce = false;
      const resRound2 = ctx.processTelegramQueue_({ nowMs: nowMs + 25000 });
      assert.equal(resRound2.deleted, 1, "第 2 輪收到 not found 視為 deleted");
      assert.equal(sheetMap["TG佇列"]._data[1][6], "deleted");
      assert.equal(sheetMap["TG佇列"]._data[1][12], "2", "第 2 輪第 13 欄次數 = 2");
      assert.equal(propsStore.TG_QUEUE_PENDING, "0");
    } finally {
      sheetMap["TG佇列"].getRange = origGetRange;
    }

    // (4c) 429 後次數已寫入（即使 429 後的狀態/notBefore 寫回在前兩次失敗） -> 累計到 3 次即標 delete_failed，絕不超過 3 次 API 呼叫
    sheetMap["TG佇列"]._data.splice(1);
    apiCalls.length = 0;
    customDeleteHandler = () => ({
      getResponseCode: () => 429,
      getContentText: () => JSON.stringify({ ok: false, error_code: 429, description: "Too Many Requests: retry after 1", parameters: { retry_after: 1 } }),
    });

    sheetMap["TG佇列"]._data.push(
      ["20261207_diag_defense_old_c", "2026/12/07", "diag_defense", "1", "舊防守C", "h_old_c", "sent", "", "1", "6301", "2026/12/07 07:50:00", "", "0"],
      ["20261207_diag_defense_new_c", "2026/12/07", "diag_defense", "1", "新防守C", "h_new_c", "sent", "", "1", "6302", "2026/12/07 07:55:00", "", "0"]
    );

    let fail429StatusWrite = true;
    sheetMap["TG佇列"].getRange = function (row, col, numRows = 1, numCols = 1) {
      const rng = origGetRange(row, col, numRows, numCols);
      if (fail429StatusWrite && row === 2 && col === 7) {
        rng.setValues = function () {
          throw new Error("Simulated post-429 status/notBefore write failure");
        };
      }
      return rng;
    };

    try {
      propsStore.TG_QUEUE_PENDING = "1";
      // 第 1 次 429：呼叫前 M 已寫成 1，呼叫後 G:H 寫入失敗
      ctx.processTelegramQueue_({ nowMs: nowMs + 30000 });
      assert.equal(sheetMap["TG佇列"]._data[1][12], "1", "第 1 次 429 前第 13 欄已寫為 1");
      assert.equal(sheetMap["TG佇列"]._data[1][6], "sent");

      // 第 2 次 429：呼叫前 M 已寫成 2，呼叫後 G:H 寫入失敗
      ctx.processTelegramQueue_({ nowMs: nowMs + 35000 });
      assert.equal(sheetMap["TG佇列"]._data[1][12], "2", "第 2 次 429 前第 13 欄已寫為 2");
      assert.equal(sheetMap["TG佇列"]._data[1][6], "sent");

      // 第 3 次 429：恢復 G:H 寫入，呼叫前 M 寫成 3，達 3 次上限標為 delete_failed
      fail429StatusWrite = false;
      const r429Try3 = ctx.processTelegramQueue_({ nowMs: nowMs + 40000 });
      assert.equal(r429Try3.deleteFailed, 1, "累計 3 次 429 後標為 delete_failed");
      assert.equal(sheetMap["TG佇列"]._data[1][12], "3", "第 13 欄為 3");
      assert.equal(sheetMap["TG佇列"]._data[1][6], "delete_failed");
      assert.equal(
        apiCalls.filter((c) => c.method === "deleteMessage").length,
        3,
        "總共只呼叫 3 次 deleteMessage，不會超過 3 次"
      );
    } finally {
      sheetMap["TG佇列"].getRange = origGetRange;
      customDeleteHandler = null;
    }
  }
  // s31 最終修正：模擬第 13 欄緩衝寫入，只有 flush 成功才持久化。
  {
    const sh = sheetMap["TG佇列"];
    const origGetRange = sh.getRange.bind(sh);
    const origFlush = ctx.SpreadsheetApp.flush;
    let buffered = null;
    let failFlush = true;
    sh._data.splice(1);
    sh._data.push(
      ["old", "2026/12/07", "diag_defense", "1", "舊", "old", "sent", "", "1", "6401", "2026/12/07 07:50:00", "", "0"],
      ["new", "2026/12/07", "diag_defense", "1", "新", "new", "sent", "", "1", "6402", "2026/12/07 07:55:00", "", "0"]
    );
    sh.getRange = function (row, col, nr = 1, nc = 1) {
      const rng = origGetRange(row, col, nr, nc);
      if (row === 2 && col === 13) rng.setValues = function (values) { buffered = values[0][0]; };
      return rng;
    };
    ctx.SpreadsheetApp.flush = function () {
      if (failFlush) { buffered = null; throw new Error("simulated flush failure"); }
      if (buffered !== null) { sh._data[1][12] = buffered; buffered = null; }
    };
    customDeleteHandler = () => ({ getResponseCode: () => 500, getContentText: () => JSON.stringify({ ok: false, error_code: 500 }) });
    apiCalls.length = 0;
    try {
      propsStore.TG_QUEUE_PENDING = "1";
      ctx.processTelegramQueue_({ nowMs: nowMs + 50000 });
      assert.equal(apiCalls.filter(c => c.method === "deleteMessage").length, 0);
      assert.equal(sh._data[1][12], "0");
      assert.equal(propsStore.TG_QUEUE_PENDING, "1");
      failFlush = false;
      for (let n = 0; n < 4; n++) ctx.processTelegramQueue_({ nowMs: nowMs + 55000 + n * 1000 });
      assert.equal(apiCalls.filter(c => c.method === "deleteMessage").length, 3);
      assert.equal(sh._data[1][12], "3");
      assert.equal(sh._data[1][6], "delete_failed");

      // 第 3 次遠端成功，但狀態回寫失敗：下一輪以結果不明終態結束。
      sh._data[1][6] = "sent";
      sh._data[1][12] = "2";
      apiCalls.length = 0;
      propsStore.TG_QUEUE_PENDING = "1";
      customDeleteHandler = () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true, result: true }) });
      let failStatus = true;
      const bufferedGetRange = sh.getRange;
      sh.getRange = function (row, col, nr = 1, nc = 1) {
        const rng = bufferedGetRange(row, col, nr, nc);
        if (failStatus && row === 2 && col === 7) rng.setValues = () => { throw new Error("status failure"); };
        return rng;
      };
      ctx.processTelegramQueue_({ nowMs: nowMs + 65000 });
      assert.equal(sh._data[1][12], "3");
      assert.equal(sh._data[1][6], "sent");
      failStatus = false;
      ctx.processTelegramQueue_({ nowMs: nowMs + 66000 });
      assert.equal(sh._data[1][6], "delete_failed");
      assert.equal(apiCalls.filter(c => c.method === "deleteMessage").length, 1);
    } finally {
      sh.getRange = origGetRange;
      ctx.SpreadsheetApp.flush = origFlush;
      customDeleteHandler = null;
    }
  }
});

