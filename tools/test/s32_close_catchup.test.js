const test = require("node:test");
const assert = require("node:assert/strict");
const { loadBackend } = require("./helpers/load_backend");

function makeListRow(code, oUpdateTime, qDataTime, amStatus) {
  const row = new Array(40).fill("");
  row[10] = code; // K (col 11): 股號
  row[11] = code; // L (col 12): 代號
  row[12] = code ? `名稱_${code}` : ""; // M (col 13): 股名
  row[14] = oUpdateTime || ""; // O (col 15): 更新時間
  row[16] = qDataTime !== undefined ? qDataTime : ""; // Q (col 17): 資料時間
  row[38] = amStatus || ""; // AM (col 39): 交易狀態
  return row;
}

test("s32 §2 純函式 isListCloseDataComplete_：收盤完成判斷、混合盤前/開盤/收盤、字串與 Date 型態、停牌早於今日、13:29 未完成、異常值與空白代號略過", () => {
  const { ctx } = loadBackend();
  const todayKey = "2026/12/07";

  // 1. 全部「收盤 + 今天 13:30」（含字串 MM/dd HH:mm、M/d H:mm、MM/dd HH:mm:ss 與 Date 物件）-> complete: true
  {
    const rows = [
      ["2330", "12/07 13:30", "收盤"],
      ["2303", "12/7 13:30", "收盤"],
      ["2317", "12/07 13:30:00", "收盤"],
      ["2454", new Date("2026-12-07T13:30:00+08:00"), "收盤"],
      ["0050", new Date("2026-12-07T13:35:00+08:00"), "收盤"],
    ];
    const res = ctx.isListCloseDataComplete_(rows, todayKey);
    assert.deepEqual(Object.keys(res).sort(), ["complete", "done", "pending", "total"], "只回傳計數與 complete，不回傳代號清單");
    assert.equal(res.complete, true);
    assert.equal(res.total, 5);
    assert.equal(res.done, 5);
    assert.equal(res.pending, 0);
  }

  // 2. 混合情境（重現 12/07 實際情況：22 檔 12/07 00:00「盤前」、9 檔 13:17「開盤」，外加 2 檔 13:30「收盤」）-> complete: false，計數正確
  {
    const mixedRows = [];
    for (let i = 1; i <= 22; i++) {
      mixedRows.push([`11${String(i).padStart(2, "0")}`, "12/07 00:00", "盤前"]);
    }
    for (let i = 1; i <= 9; i++) {
      mixedRows.push([`23${String(i).padStart(2, "0")}`, "12/07 13:17", "開盤"]);
    }
    mixedRows.push(["3008", "12/07 13:30", "收盤"]);
    mixedRows.push(["3034", new Date("2026-12-07T13:30:00+08:00"), "收盤"]);

    const res = ctx.isListCloseDataComplete_(mixedRows, todayKey);
    assert.equal(res.complete, false);
    assert.equal(res.total, 33);
    assert.equal(res.done, 2);
    assert.equal(res.pending, 31);
  }

  // 3. 收盤但日期早於今天（停牌或當天無成交：含字串與 Date、跨年 Date）-> 算完成
  {
    const suspendedRows = [
      ["2330", "12/04 13:30", "收盤"],
      ["2303", "11/28 13:25", "收盤"],
      ["2317", new Date("2026-12-04T13:30:00+08:00"), "收盤"],
      ["2454", new Date("2026-12-06T09:15:00+08:00"), "收盤"],
    ];
    const res = ctx.isListCloseDataComplete_(suspendedRows, todayKey);
    assert.equal(res.complete, true);
    assert.equal(res.total, 4);
    assert.equal(res.done, 4);
    assert.equal(res.pending, 0);

    // 跨年 Date 物件依完整台北日期比較（2025/12/31 < 2026/01/02）
    const crossYearRes = ctx.isListCloseDataComplete_(
      [["2330", new Date("2025-12-31T13:30:00+08:00"), "收盤"]],
      "2026/01/02"
    );
    assert.equal(crossYearRes.complete, true);
    assert.equal(crossYearRes.done, 1);
  }

  // 4. 今天 13:29 收盤（字串與 Date）-> 未完成
  {
    const earlyCloseRows = [
      ["2330", "12/07 13:29", "收盤"],
      ["2303", "12/7 13:29:59", "收盤"],
      ["2317", new Date("2026-12-07T13:29:59+08:00"), "收盤"],
    ];
    const res = ctx.isListCloseDataComplete_(earlyCloseRows, todayKey);
    assert.equal(res.complete, false);
    assert.equal(res.total, 3);
    assert.equal(res.done, 0);
    assert.equal(res.pending, 3);
  }

  // 5. "-"、空白、無法解析的資料時間或非「收盤」狀態 -> 未完成
  {
    const invalidRows = [
      ["2330", "-", "收盤"],
      ["2303", "", "收盤"],
      ["2317", "   ", "收盤"],
      ["2454", "not-a-time", "收盤"],
      ["2881", "13:30", "收盤"], // 缺少月/日
      ["2882", new Date("invalid"), "收盤"],
      ["2884", null, "收盤"],
      ["2885", "12/07 13:30", "-"],
      ["2886", "12/07 13:30", ""],
      ["2887", "12/07 13:30", "開盤"],
      ["2888", "12/07 13:30", "盤前"],
    ];
    const res = ctx.isListCloseDataComplete_(invalidRows, todayKey);
    assert.equal(res.complete, false);
    assert.equal(res.total, 11);
    assert.equal(res.done, 0);
    assert.equal(res.pending, 11);
  }

  // 6. 代號空白的列略過，不計入 total
  {
    const rowsWithBlankCodes = [
      ["", "-", "-"],
      ["   ", "12/07 00:00", "盤前"],
      [null, "", ""],
      [undefined, "", ""],
      ["2330", "12/07 13:30", "收盤"],
      ["'", "", ""],
    ];
    const res = ctx.isListCloseDataComplete_(rowsWithBlankCodes, todayKey);
    assert.equal(res.complete, true);
    assert.equal(res.total, 1);
    assert.equal(res.done, 1);
    assert.equal(res.pending, 0);
  }
});

test("s32 §1 & §3 收盤後報價補抓閘門驗證：13:52 節流、13:55 完成略過、13:55 未完成補抓並寫回、15:00 不抓、非交易日 14:00 不抓、13:40 盤中照舊抓、processTelegramQueue_ 恆呼叫一次", () => {
  function runScenario({ isoNow, listRows, expectCheckRead, expectFetchAll, expectWrite }) {
    let fetchAllCalls = 0;
    let tgQueueCalls = 0;
    const readCols = [];
    const writtenCols = [];

    const headerRow = new Array(40).fill("");
    headerRow[10] = "股號";
    headerRow[11] = "代號";
    headerRow[14] = "更新時間";
    headerRow[16] = "資料時間";
    headerRow[38] = "交易狀態";

    const { ctx, sheetMap, logs } = loadBackend({
      sheets: {
        list: [headerRow, ...listRows],
      },
      fetch: (url) => {
        const code = decodeURIComponent(url.split("/").pop());
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              NowDate: "2026-12-07T13:30:00+08:00",
              Mode: "上市",
              Price: 1050,
              HighLow: 15,
              HighLowRate: 1.45,
              RefPrice: 1035,
              OpenPrice: 1040,
              HighPrice: 1055,
              LowPrice: 1038,
              AvgPrice: 1048,
              Amplitude: 1.64,
              TotalVolume: 25000000,
              TotalValue: 26200000000,
              tradeVolumeAtAsk: 15000000,
              tradeVolumeAtBid: 10000000,
              HighPriceLimit: 1135,
              LowPriceLimit: 932,
              BestBids: [[1045, 100]],
              BestAsks: [[1050, 120]],
              BidsAsksDiff: -20,
              BidsAsksRatio: 0.83,
              isClose: 1,
              isOpen: 0,
              DataPrice: [
                ["2026-12-07T09:00:00+08:00", 1040],
                ["2026-12-07T13:30:00+08:00", 1050],
              ],
              _code: code,
            }),
        };
      },
    });

    // Spy Date 使 new Date() 回傳指定測試時刻，同時保留 new Date(arg) 行為
    const RealDate = Date;
    const fixedNow = new RealDate(isoNow);
    function MockDate(...args) {
      if (args.length === 0) return new RealDate(fixedNow.getTime());
      return new RealDate(...args);
    }
    MockDate.now = () => fixedNow.getTime();
    MockDate.parse = RealDate.parse;
    MockDate.UTC = RealDate.UTC;
    MockDate.prototype = RealDate.prototype;
    ctx.Date = MockDate;

    // Spy processTelegramQueue_
    ctx.processTelegramQueue_ = () => {
      tgQueueCalls += 1;
      return { ok: true, skipped: true };
    };

    // Spy UrlFetchApp.fetchAll（並避免大盤/個股走勢圖干擾主表斷言）
    const origFetchAll = ctx.UrlFetchApp.fetchAll;
    ctx.UrlFetchApp.fetchAll = (reqs) => {
      fetchAllCalls += 1;
      return origFetchAll(reqs);
    };
    ctx.updateMarketIndexSheet = () => {};
    ctx.updateSelectedStockChart = () => {};
    ctx.recordIntradaySnapshot_ = () => {};

    // Spy list sheet getRange
    const listSheet = sheetMap["list"];
    const origGetRange = listSheet.getRange.bind(listSheet);
    listSheet.getRange = function (row, col, numRows = 1, numCols = 1) {
      const rng = origGetRange(row, col, numRows, numCols);
      const origGetValues = rng.getValues.bind(rng);
      const origSetValues = rng.setValues.bind(rng);
      rng.getValues = function () {
        readCols.push({ row, col, numRows, numCols });
        return origGetValues();
      };
      rng.setValues = function (vals) {
        writtenCols.push({ row, col, numRows, numCols });
        return origSetValues(vals);
      };
      return rng;
    };

    ctx.updateStockWatchlist_(false);

    assert.equal(tgQueueCalls, 1, `情境 ${isoNow} 下 processTelegramQueue_ 必須剛好被呼叫 1 次`);
    const didReadDataTimeCol = readCols.some((r) => r.row === 2 && r.col === 17 && r.numCols === 1);
    assert.equal(didReadDataTimeCol, expectCheckRead, `情境 ${isoNow} 是否讀取 Q 欄（資料時間）檢查收盤完成度應為 ${expectCheckRead}`);
    assert.equal(fetchAllCalls > 0, expectFetchAll, `情境 ${isoNow} 是否呼叫 fetchAll 應為 ${expectFetchAll}`);

    const didWriteOCol = writtenCols.some((w) => w.row === 2 && w.col === 15);
    const didWriteQANCols = writtenCols.some((w) => w.row === 2 && w.col === 17);
    assert.equal(didWriteOCol, expectWrite, `情境 ${isoNow} 是否寫入 O 欄應為 ${expectWrite}`);
    assert.equal(didWriteQANCols, expectWrite, `情境 ${isoNow} 是否寫入 Q:AN 欄應為 ${expectWrite}`);

    return { sheetMap, logs, readCols, writtenCols, fetchAllCalls };
  }

  // (a) 13:52（非 5 的倍數）-> 不讀資料時間欄、不呼叫 fetchAll、不寫入
  runScenario({
    isoNow: "2026-12-07T13:52:10+08:00",
    listRows: [
      makeListRow("2330", "2026/12/07 13:50:00", "12/07 00:00", "盤前"),
      makeListRow("2303", "2026/12/07 13:50:00", "12/07 13:17", "開盤"),
    ],
    expectCheckRead: false,
    expectFetchAll: false,
    expectWrite: false,
  });

  // (b) 13:55，全部完成 -> 讀取檢查欄、記一行固定日誌、不呼叫 fetchAll、不寫入
  const resAllDone = runScenario({
    isoNow: "2026-12-07T13:55:05+08:00",
    listRows: [
      makeListRow("2330", "2026/12/07 13:50:00", "12/07 13:30", "收盤"),
      makeListRow("2303", "2026/12/07 13:50:00", new Date("2026-12-07T13:30:00+08:00"), "收盤"),
    ],
    expectCheckRead: true,
    expectFetchAll: false,
    expectWrite: false,
  });
  assert.equal(
    resAllDone.logs.some((l) => l.includes("收盤後報價檢查：list 分頁已全部為今日收盤資料")),
    true,
    "13:55 全部完成時應記一行固定日誌"
  );

  // (c) 13:55，有未完成 -> 呼叫 fetchAll，並寫入 O 欄與 Q:AN 欄，更新為收盤狀態
  const resCatchup = runScenario({
    isoNow: "2026-12-07T13:55:05+08:00",
    listRows: [
      makeListRow("2330", "2026/12/07 13:50:00", "12/07 00:00", "盤前"),
      makeListRow("2303", "2026/12/07 13:50:00", "12/07 13:30", "收盤"),
    ],
    expectCheckRead: true,
    expectFetchAll: true,
    expectWrite: true,
  });
  const updatedListData = resCatchup.sheetMap["list"]._data;
  assert.equal(updatedListData[1][14], "2026/12/07 13:55:05", "O 欄更新時間應寫為 13:55:05");
  assert.equal(updatedListData[1][16], "12/07 13:30", "Q 欄資料時間應更新為 12/07 13:30");
  assert.equal(updatedListData[1][18], 1050, "S 欄現價應寫入最新收盤價");
  assert.equal(updatedListData[1][38], "收盤", "AM 欄交易狀態應更新為『收盤』");

  // (d) 15:00（超出 14:59 補抓視窗）-> 不抓
  runScenario({
    isoNow: "2026-12-07T15:00:00+08:00",
    listRows: [makeListRow("2330", "2026/12/07 13:50:00", "12/07 00:00", "盤前")],
    expectCheckRead: false,
    expectFetchAll: false,
    expectWrite: false,
  });

  // (e) 非交易日 14:00（週日 2026-12-06 與國定假日 2026-12-25）-> 不抓
  runScenario({
    isoNow: "2026-12-06T14:00:00+08:00",
    listRows: [makeListRow("2330", "2026/12/04 13:50:00", "12/04 00:00", "盤前")],
    expectCheckRead: false,
    expectFetchAll: false,
    expectWrite: false,
  });
  runScenario({
    isoNow: "2026-12-25T14:00:00+08:00",
    listRows: [makeListRow("2330", "2026/12/24 13:50:00", "12/24 00:00", "盤前")],
    expectCheckRead: false,
    expectFetchAll: false,
    expectWrite: false,
  });

  // (f) 13:40（原本的盤中時段，非 5 的倍數 13:42 也一樣）-> 照舊抓，不做收盤完成度單欄檢查
  runScenario({
    isoNow: "2026-12-07T13:40:00+08:00",
    listRows: [makeListRow("2330", "2026/12/07 13:39:00", "12/07 13:30", "收盤")],
    expectCheckRead: false,
    expectFetchAll: true,
    expectWrite: true,
  });
});

test("s32b 修正驗證：不可能月日 (02/30, 02/31, 04/31) pending、02/29 合法處理、跨年 12/31 與無年份字串推定、邊界時刻 (13:50/13:51/14:55/14:59)、14:03 手動強制更新與 13:51–14:59 整段節流 13 次驗證", () => {
  const { ctx } = loadBackend();

  // =========================================================================
  // 1. 純函式：不可能的月日 (02/30, 02/31, 04/31, 06/31, 09/31, 11/31) + 收盤 -> pending
  // =========================================================================
  {
    const impossibleRows = [
      ["2330", "02/30 13:30", "收盤"],
      ["2303", "02/31 13:30", "收盤"],
      ["2317", "04/31 13:30", "收盤"],
      ["2454", "06/31 13:30", "收盤"],
      ["2881", "09/31 13:30", "收盤"],
      ["2882", "11/31 13:30", "收盤"],
    ];
    const res = ctx.isListCloseDataComplete_(impossibleRows, "2026/12/07");
    assert.equal(res.complete, false, "不可能的月日一律視為未完成");
    assert.equal(res.total, 6);
    assert.equal(res.done, 0);
    assert.equal(res.pending, 6);
  }

  // =========================================================================
  // 2. 純函式：02/29 13:30 + 收盤 -> 今天 02/29 完成；今天是其他日期視為早於今天，完成
  // =========================================================================
  {
    const resSameDay = ctx.isListCloseDataComplete_([["2330", "02/29 13:30", "收盤"]], "2028/02/29");
    assert.equal(resSameDay.complete, true);
    assert.equal(resSameDay.done, 1);

    const resSameDayEarly = ctx.isListCloseDataComplete_([["2330", "02/29 13:20", "收盤"]], "2028/02/29");
    assert.equal(resSameDayEarly.complete, false, "今天 02/29 但時間 13:20 < 13:30 應為 pending");
    assert.equal(resSameDayEarly.pending, 1);

    const resOtherDay = ctx.isListCloseDataComplete_([["2330", "02/29 13:30", "收盤"]], "2026/12/07");
    assert.equal(resOtherDay.complete, true, "今天是其他日期時，02/29 視為早於今天，狀態收盤算完成");
    assert.equal(resOtherDay.done, 1);
  }

  // =========================================================================
  // 3. 純函式：無年份字串的跨年處理與無年份字串推定
  //    - 今天 2027/01/04，"12/31 13:30" + 收盤 -> 完成
  //    - 今天 2026/12/07，"12/08 13:30" + 收盤 -> 依 s32b §2 無年份字串推定視為早於今天，完成
  // =========================================================================
  {
    const resJan = ctx.isListCloseDataComplete_([["2330", "12/31 13:30", "收盤"]], "2027/01/04");
    assert.equal(resJan.complete, true, "一月初遇到 12/31 13:30 + 收盤應視為早於今天（停牌完成）");
    assert.equal(resJan.done, 1);
    assert.equal(resJan.pending, 0);

    // 註明：這是無年份字串的推定（字串無年份且真實資料時間不可能晚於今天，月日不等於今天即視為早於今天）
    const resYearlessPresumption = ctx.isListCloseDataComplete_([["2330", "12/08 13:30", "收盤"]], "2026/12/07");
    assert.equal(
      resYearlessPresumption.complete,
      true,
      "無年份字串推定：今天 2026/12/07 時，'12/08 13:30' 因月日不等於今天，依 s32b §2 視為早於今天（完成）"
    );
    assert.equal(resYearlessPresumption.done, 1);

    // 對照：若是 Date 物件且完整台北日期晚於今天 (2026/12/08 > 2026/12/07)，仍維持未完成
    const resFutureDateObj = ctx.isListCloseDataComplete_(
      [["2330", new Date("2026-12-08T13:30:00+08:00"), "收盤"]],
      "2026/12/07"
    );
    assert.equal(resFutureDateObj.complete, false, "Date 物件依完整台北日期比較，晚於今天仍為 pending");
  }

  // =========================================================================
  // 4. 閘門測試：13:50、13:51、14:55 未完成、14:59、14:03 手動強制更新、以及 02/31 無效日期觸發補抓
  // =========================================================================
  function runGateCase({ isoNow, isManual = false, qTime = "12/07 00:00", amStatus = "盤前" }) {
    let fetchAllCalls = 0;
    let tgQueueCalls = 0;
    const readCols = [];
    const writtenCols = [];

    const headerRow = new Array(40).fill("");
    headerRow[10] = "股號";
    headerRow[11] = "代號";
    headerRow[14] = "更新時間";
    headerRow[16] = "資料時間";
    headerRow[38] = "交易狀態";

    const { ctx: gCtx, sheetMap } = loadBackend({
      sheets: {
        list: [headerRow, makeListRow("2330", "2026/12/07 13:50:00", qTime, amStatus)],
      },
      fetch: () => ({
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({
            NowDate: "2026-12-07T13:30:00+08:00",
            Mode: "上市",
            Price: 1050,
            RefPrice: 1035,
            isClose: 1,
            isOpen: 0,
            DataPrice: [["2026-12-07T13:30:00+08:00", 1050]],
          }),
      }),
    });

    const RealDate = Date;
    const fixedNow = new RealDate(isoNow);
    function MockDate(...args) {
      if (args.length === 0) return new RealDate(fixedNow.getTime());
      return new RealDate(...args);
    }
    MockDate.now = () => fixedNow.getTime();
    MockDate.parse = RealDate.parse;
    MockDate.UTC = RealDate.UTC;
    MockDate.prototype = RealDate.prototype;
    gCtx.Date = MockDate;

    gCtx.processTelegramQueue_ = () => {
      tgQueueCalls += 1;
      return { ok: true, skipped: true };
    };
    const origFetchAll = gCtx.UrlFetchApp.fetchAll;
    gCtx.UrlFetchApp.fetchAll = (reqs) => {
      fetchAllCalls += 1;
      return origFetchAll(reqs);
    };
    gCtx.updateMarketIndexSheet = () => {};
    gCtx.updateSelectedStockChart = () => {};
    gCtx.recordIntradaySnapshot_ = () => {};

    const listSheet = sheetMap["list"];
    const origGetRange = listSheet.getRange.bind(listSheet);
    listSheet.getRange = function (row, col, numRows = 1, numCols = 1) {
      const rng = origGetRange(row, col, numRows, numCols);
      const origGetValues = rng.getValues.bind(rng);
      const origSetValues = rng.setValues.bind(rng);
      rng.getValues = function () {
        readCols.push({ row, col, numRows, numCols });
        return origGetValues();
      };
      rng.setValues = function (vals) {
        writtenCols.push({ row, col, numRows, numCols });
        return origSetValues(vals);
      };
      return rng;
    };

    gCtx.updateStockWatchlist_(isManual);

    const didCheckRead = readCols.some((r) => r.row === 2 && r.col === 17 && r.numCols === 1);
    const didWrite = writtenCols.some((w) => w.row === 2 && w.col === 15);
    return { tgQueueCalls, didCheckRead, fetchAllCalls, didWrite };
  }

  // (a) 13:50 -> 原本的盤中更新，不做完成檢查
  {
    const r1350 = runGateCase({ isoNow: "2026-12-07T13:50:00+08:00", qTime: "12/07 13:30", amStatus: "收盤" });
    assert.equal(r1350.tgQueueCalls, 1);
    assert.equal(r1350.didCheckRead, false, "13:50 為盤中最後一分鐘，不做收盤完成檢查");
    assert.equal(r1350.fetchAllCalls, 1, "13:50 照舊抓取");
    assert.equal(r1350.didWrite, true);
  }

  // (b) 13:51 -> 不讀 Q/AM 欄、不抓
  {
    const r1351 = runGateCase({ isoNow: "2026-12-07T13:51:00+08:00" });
    assert.equal(r1351.tgQueueCalls, 1);
    assert.equal(r1351.didCheckRead, false, "13:51 非 5 的倍數分鐘，不讀 Q/AM 欄");
    assert.equal(r1351.fetchAllCalls, 0, "13:51 不抓");
    assert.equal(r1351.didWrite, false);
  }

  // (c) 14:55 未完成 -> 補抓
  {
    const r1455 = runGateCase({ isoNow: "2026-12-07T14:55:00+08:00" });
    assert.equal(r1455.tgQueueCalls, 1);
    assert.equal(r1455.didCheckRead, true, "14:55 為最後一個補抓檢查點，應讀取檢查欄");
    assert.equal(r1455.fetchAllCalls, 1, "14:55 未完成應執行補抓");
    assert.equal(r1455.didWrite, true);
  }

  // (c2) 13:55 資料時間為不可能月日 "02/31 13:30" + 收盤 -> 視為未完成並觸發補抓
  {
    const r0231 = runGateCase({ isoNow: "2026-12-07T13:55:00+08:00", qTime: "02/31 13:30", amStatus: "收盤" });
    assert.equal(r0231.didCheckRead, true);
    assert.equal(r0231.fetchAllCalls, 1, "02/31 無效月日不得當成舊收盤略過，必須補抓");
    assert.equal(r0231.didWrite, true);
  }

  // (d) 14:59 -> 不讀、不抓
  {
    const r1459 = runGateCase({ isoNow: "2026-12-07T14:59:00+08:00" });
    assert.equal(r1459.tgQueueCalls, 1);
    assert.equal(r1459.didCheckRead, false, "14:59 非 5 的倍數分鐘，不讀");
    assert.equal(r1459.fetchAllCalls, 0, "14:59 不抓");
    assert.equal(r1459.didWrite, false);
  }

  // (e) 手動強制更新 (isManual === true) 於 14:03 -> 照舊完整更新，不做完成檢查
  {
    const rManual1403 = runGateCase({
      isoNow: "2026-12-07T14:03:00+08:00",
      isManual: true,
      qTime: "12/07 13:30",
      amStatus: "收盤",
    });
    assert.equal(rManual1403.tgQueueCalls, 1);
    assert.equal(rManual1403.didCheckRead, false, "手動強制更新不做完成檢查");
    assert.equal(rManual1403.fetchAllCalls, 1, "14:03 手動強制更新照舊完整抓取");
    assert.equal(rManual1403.didWrite, true);
  }

  // =========================================================================
  // 5. 模擬 13:51–14:59 每分鐘各呼叫一次（共 69 個分鐘）、全部未完成 -> fetchAll 剛好 13 次
  // =========================================================================
  {
    let totalFetchAll = 0;
    let totalTgCalls = 0;
    const headerRow = new Array(40).fill("");
    headerRow[10] = "股號";
    headerRow[11] = "代號";
    headerRow[14] = "更新時間";
    headerRow[16] = "資料時間";
    headerRow[38] = "交易狀態";

    const { ctx: loopCtx } = loadBackend({
      sheets: {
        list: [headerRow, makeListRow("2330", "2026/12/07 13:50:00", "12/07 00:00", "盤前")],
      },
      fetch: () => ({
        getResponseCode: () => 200,
        // 模擬來源持續回傳 00:00 盤前舊資料（使每次檢查皆為未完成）
        getContentText: () =>
          JSON.stringify({
            NowDate: "2026-12-07T00:00:00+08:00",
            Mode: "上市",
            Price: 1035,
            RefPrice: 1035,
            isClose: 0,
            isOpen: 0,
            DataPrice: [],
          }),
      }),
    });

    const RealDate = Date;
    let currentSimulatedNow = new RealDate("2026-12-07T13:51:00+08:00");
    function LoopMockDate(...args) {
      if (args.length === 0) return new RealDate(currentSimulatedNow.getTime());
      return new RealDate(...args);
    }
    LoopMockDate.now = () => currentSimulatedNow.getTime();
    LoopMockDate.parse = RealDate.parse;
    LoopMockDate.UTC = RealDate.UTC;
    LoopMockDate.prototype = RealDate.prototype;
    loopCtx.Date = LoopMockDate;

    loopCtx.processTelegramQueue_ = () => {
      totalTgCalls += 1;
      return { ok: true, skipped: true };
    };
    const origFetchAll = loopCtx.UrlFetchApp.fetchAll;
    loopCtx.UrlFetchApp.fetchAll = (reqs) => {
      totalFetchAll += 1;
      return origFetchAll(reqs);
    };
    loopCtx.updateMarketIndexSheet = () => {};
    loopCtx.updateSelectedStockChart = () => {};
    loopCtx.recordIntradaySnapshot_ = () => {};

    // 13:51..13:59 (9 分鐘) + 14:00..14:59 (60 分鐘) = 69 分鐘
    for (let hr = 13; hr <= 14; hr++) {
      const startMin = hr === 13 ? 51 : 0;
      for (let min = startMin; min <= 59; min++) {
        const hhStr = String(hr).padStart(2, "0");
        const mmStr = String(min).padStart(2, "0");
        currentSimulatedNow = new RealDate(`2026-12-07T${hhStr}:${mmStr}:00+08:00`);
        loopCtx.updateStockWatchlist_(false);
      }
    }

    assert.equal(totalTgCalls, 69, "13:51–14:59 共 69 分鐘，每分鐘皆呼叫 processTelegramQueue_ 一次");
    assert.equal(totalFetchAll, 13, "13:51–14:59 全部未完成時，fetchAll 剛好在 13:55..14:55 共呼叫 13 次");
  }
});

