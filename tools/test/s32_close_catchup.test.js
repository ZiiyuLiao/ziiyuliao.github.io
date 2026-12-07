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

test("s32c §1 & §4 純函式 buildIntradayPnlFromMinuteSeries_：2 檔各 3 點手算對照、往前帶入與第一筆前 refPrice、今日買進股數、Z 與 +08:00 混用、隔日/13:30後/無效點略過、271 列固定時間軸", () => {
  const { ctx } = loadBackend();
  const todayKey = "2026/12/07";

  // 1. 手算對照：2 檔（1101 台泥 1000 股 refPrice=40；2303 聯電 2000 股 refPrice=50），各 3 個有效分鐘點
  //    - 1101 點位：
  //      * 09:02 -> 41 (Z 格式: "2026-12-07T01:02:00.000Z")
  //      * 10:00 -> 42 (+08:00 格式: "2026-12-07T10:00:00+08:00")
  //      * 13:30 -> 40.5 ("13:30")
  //    - 2303 點位：
  //      * 09:00 -> 51 ("2026-12-07T01:00:00.000Z")
  //      * 11:30 -> 49 ("2026-12-07T11:30:00.000+08:00")
  //      * 13:25 -> 52 ("2026-12-07T05:25:00.000Z")
  //      * 外加應略過之點：隔日 ("2026-12-06T09:05:00+08:00", 99)、13:30 之後 ("2026-12-07T13:31:00+08:00", 88)、09:00 之前 ("2026-12-07T08:59:00+08:00", 77)、無法解析 ("not-a-date", 66)
  const holdings = [
    { code: "1101", shares: 1000 },
    { code: "2303", shares: 2000 },
  ];
  const seriesByCode = {
    "1101": {
      refPrice: 40,
      points: [
        ["2026-12-07T01:02:00.000Z", 41, 100],
        ["2026-12-07T10:00:00+08:00", 42, 200],
        ["13:30", 40.5, 300],
      ],
    },
    "2303": {
      refPrice: 50,
      points: [
        ["2026-12-06T09:05:00+08:00", 99, 10], // 隔日（昨天）-> 略過
        ["2026-12-07T08:59:00+08:00", 77, 10], // 早於 09:00 -> 略過
        ["2026-12-07T01:00:00.000Z", 51, 150], // 台北 09:00 -> 51
        ["invalid-timestamp", 66, 10], // 無法解析 -> 略過
        ["2026-12-07T11:30:00.000+08:00", 49, 250], // 台北 11:30 -> 49
        ["2026-12-07T05:25:00.000Z", 52, 350], // 台北 13:25 -> 52
        ["2026-12-07T13:31:00+08:00", 88, 10], // 晚於 13:30 -> 略過
      ],
    },
  };
  // prevValue = 1000*40 + 2000*50 = 140000
  const prevValue = 140000;
  const rows = ctx.buildIntradayPnlFromMinuteSeries_(holdings, seriesByCode, {}, prevValue, todayKey);

  // 回傳恰好 271 列，第一列 09:00、最後一列 13:30
  assert.equal(rows.length, 271);
  assert.equal(rows[0][0], "2026/12/07");
  assert.equal(rows[0][1], "09:00");
  assert.equal(rows[270][1], "13:30");

  const byTime = {};
  for (const r of rows) {
    byTime[r[1]] = { pnl: r[2], rate: r[3] };
  }

  // 手算核對：
  // - 09:00：1101 尚無點位用 refPrice=40 (損益 0)；2303 價格=51 (損益 2000*(51-50)=2000) -> 合計 2000, rate = 2000/140000*100 = 1.429
  assert.deepEqual(byTime["09:00"], { pnl: 2000, rate: 1.429 });
  // - 09:01：1101 仍為 refPrice=40；2303 往前帶入 51 -> 合計 2000
  assert.deepEqual(byTime["09:01"], { pnl: 2000, rate: 1.429 });
  // - 09:02：1101 價格=41 (損益 1000)；2303 往前帶入 51 (損益 2000) -> 合計 3000, rate = 3000/140000*100 = 2.143
  assert.deepEqual(byTime["09:02"], { pnl: 3000, rate: 2.143 });
  // - 09:05：隔日的 99 點必須被略過，故仍為 3000
  assert.deepEqual(byTime["09:05"], { pnl: 3000, rate: 2.143 });
  // - 10:00：1101 價格=42 (損益 2000)；2303 往前帶入 51 (損益 2000) -> 合計 4000, rate = 4000/140000*100 = 2.857
  assert.deepEqual(byTime["10:00"], { pnl: 4000, rate: 2.857 });
  // - 11:30：1101 往前帶入 42 (損益 2000)；2303 價格=49 (損益 -2000) -> 合計 0, rate = 0
  assert.deepEqual(byTime["11:30"], { pnl: 0, rate: 0 });
  // - 13:25：1101 往前帶入 42 (損益 2000)；2303 價格=52 (損益 +4000) -> 合計 6000, rate = 6000/140000*100 = 4.286
  assert.deepEqual(byTime["13:25"], { pnl: 6000, rate: 4.286 });
  // - 13:30：1101 價格=40.5 (損益 +500)；2303 往前帶入 52 (損益 +4000，13:31 的 88 已略過) -> 合計 4500, rate = 4500/140000*100 = 3.214
  assert.deepEqual(byTime["13:30"], { pnl: 4500, rate: 3.214 });

  // 2. 今天買進的股數：沿用 computeTodayPnlForStock_ 的結果
  //    假設 1101 總共持有 1000 股，其中 400 股為先前持有、600 股為今日買進（成本 24300，均價 40.5）
  const todayBuys = {
    "1101": { shares: 600, cost: 24300 },
  };
  const rowsWithTodayBuy = ctx.buildIntradayPnlFromMinuteSeries_(
    [{ code: "1101", shares: 1000 }],
    { "1101": { refPrice: 40, points: [["09:10", 42]] } },
    todayBuys,
    40000,
    todayKey
  );
  const mapBuy = {};
  for (const r of rowsWithTodayBuy) mapBuy[r[1]] = r[2];
  // 09:00（第一筆前 price=refPrice=40）：應與 computeTodayPnlForStock_(1000, 0, 40, todayBuys["1101"]) 完全相等 (400*0 + 600*(40-40.5) = -300)
  const expectedAt0900 = Math.round(ctx.computeTodayPnlForStock_(1000, 0, 40, todayBuys["1101"]));
  assert.equal(mapBuy["09:00"], expectedAt0900);
  // 09:10（price=42, hl=2）：400*2 + 600*(42-40.5) = 800 + 900 = 1700
  const expectedAt0910 = Math.round(ctx.computeTodayPnlForStock_(1000, 2, 42, todayBuys["1101"]));
  assert.equal(expectedAt0910, 1700);
  assert.equal(mapBuy["09:10"], expectedAt0910);
});

test("s32c §1~§4 包裝與閘門驗證：HTTP 500 / NowDate 昨日 / isClose=0 / 一致性差距過大 / 拿不到鎖皆不寫入；成功寫 271 列純文字與清多餘列；自動執行 14:00 vs 14:05、已重建略過、list 未完成不重建、今日買賣略過、雙錢袋共用 1 次 fetchAll；手動執行 13:20 拒絕與今日買賣照樣重建並回傳 tradedToday", () => {
  function makeFullListRow(code, price, hl, qTime = "12/07 13:30", amStatus = "收盤") {
    const row = new Array(40).fill("");
    row[10] = code; // K
    row[11] = code; // L
    row[14] = "2026/12/07 13:50:00"; // O
    row[16] = qTime; // Q
    row[18] = price; // S: 現價
    row[19] = hl; // T: 漲跌
    row[38] = amStatus; // AM: 交易狀態
    return row;
  }

  function createEnv({
    isoNow = "2026-12-07T14:05:00+08:00",
    listRows = null,
    holdings1 = null,
    holdings2 = null,
    trades1 = null,
    trades2 = null,
    intraday1 = null,
    rtOverrideByCode = {},
    lockAvailable = true,
    initialProps = {},
  } = {}) {
    let fetchAllCalls = 0;
    const formatCalls = [];

    const headerList = new Array(40).fill("");
    headerList[10] = "股號";
    headerList[11] = "代號";
    headerList[14] = "更新時間";
    headerList[16] = "資料時間";
    headerList[18] = "現價";
    headerList[19] = "漲跌";
    headerList[38] = "交易狀態";

    const defaultListRows = listRows || [
      makeFullListRow("1101", 42, 2),
      makeFullListRow("2303", 51, 1),
    ];

    const defaultHoldings1 = holdings1 || [
      ["摘要列"],
      ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
      ["1101", "台泥", 40000, 1000, 40, 42, 2000, 0.05],
    ];

    const defaultHoldings2 = holdings2 || [
      ["摘要列"],
      ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
      ["2303", "聯電", 100000, 2000, 50, 51, 2000, 0.02],
    ];

    // 預設在「日內損益」放入 292 列（含 13:31–13:51 共 21 列多餘資料列），驗證重建後會清空 273 列以後的多餘列
    const defaultIntraday1 = intraday1 || (() => {
      const arr = [["日期", "時間", "今日損益", "今日報酬率"]];
      for (let i = 1; i <= 292; i++) {
        arr.push(["2026/12/07", `old_${i}`, 100, 0.1]);
      }
      return arr;
    })();

    const defaultRtByCode = {
      "1101": {
        status: 200,
        body: {
          NowDate: "2026-12-07T13:30:00.000+08:00",
          RefPrice: 40,
          Price: 42,
          HighLow: 2,
          isClose: 1,
          isOpen: 0,
          DataPrice: [
            ["2026-12-07T01:00:00.000Z", 41, 100],
            ["2026-12-07T13:30:00.000+08:00", 42, 200],
          ],
        },
      },
      "2303": {
        status: 200,
        body: {
          NowDate: "2026-12-07T13:30:00.000+08:00",
          RefPrice: 50,
          Price: 51,
          HighLow: 1,
          isClose: 1,
          isOpen: 0,
          DataPrice: [
            ["2026-12-07T01:00:00.000Z", 50.5, 100],
            ["2026-12-07T13:30:00.000+08:00", 51, 200],
          ],
        },
      },
    };

    const sheetsObj = {
      list: [headerList, ...defaultListRows],
      持股: defaultHoldings1,
      持股2: defaultHoldings2,
      入出清單: trades1 || [["股號", "股名", "買日", "持股數", "買價", "買手續費", "買成本", "成本", "現價", "市值", "未實現", "賣日", "結算成本", "賣價", "賣手續費", "證交稅", "實收", "應收付", "損益"]],
      入出清單2: trades2 || [["股號", "股名", "買日", "持股數", "買價", "買手續費", "買成本", "成本", "現價", "市值", "未實現", "賣日", "結算成本", "賣價", "賣手續費", "證交稅", "實收", "應收付", "損益"]],
      日內損益: defaultIntraday1,
    };

    const { ctx, propsStore, sheetMap, logs, menus } = loadBackend({
      properties: Object.assign({}, initialProps),
      sheets: sheetsObj,
      fetch: (url) => {
        const code = decodeURIComponent(url.split("/").pop());
        const cfg = Object.assign({}, defaultRtByCode[code] || defaultRtByCode["1101"], rtOverrideByCode[code] || {});
        if (cfg.rawText !== undefined) {
          return {
            getResponseCode: () => cfg.status || 200,
            getContentText: () => cfg.rawText,
          };
        }
        return {
          getResponseCode: () => cfg.status || 200,
          getContentText: () => JSON.stringify(cfg.body),
        };
      },
    });

    const RealDate = Date;
    let fixedNow = new RealDate(isoNow);
    function MockDate(...args) {
      if (args.length === 0) return new RealDate(fixedNow.getTime());
      return new RealDate(...args);
    }
    MockDate.now = () => fixedNow.getTime();
    MockDate.parse = RealDate.parse;
    MockDate.UTC = RealDate.UTC;
    MockDate.prototype = RealDate.prototype;
    ctx.Date = MockDate;

    ctx.LockService.getScriptLock = () => ({
      tryLock: () => lockAvailable,
      releaseLock: () => {},
    });

    const origFetchAll = ctx.UrlFetchApp.fetchAll;
    ctx.UrlFetchApp.fetchAll = (reqs) => {
      fetchAllCalls += 1;
      return origFetchAll(reqs);
    };
    ctx.processTelegramQueue_ = () => ({ ok: true, skipped: true });
    ctx.updateMarketIndexSheet = () => {};
    ctx.updateSelectedStockChart = () => {};
    ctx.recordIntradaySnapshot_ = () => {};

    // Spy 日內損益 setNumberFormat
    const intra1 = sheetMap["日內損益"];
    const origGetRange1 = intra1.getRange.bind(intra1);
    intra1.getRange = function (row, col, numRows = 1, numCols = 1) {
      const rng = origGetRange1(row, col, numRows, numCols);
      const origSetFmt = rng.setNumberFormat.bind(rng);
      rng.setNumberFormat = function (fmt) {
        formatCalls.push({ row, col, numRows, numCols, fmt });
        return origSetFmt(fmt);
      };
      return rng;
    };

    return {
      ctx,
      propsStore,
      sheetMap,
      logs,
      menus,
      getFetchAllCalls: () => fetchAllCalls,
      resetFetchAllCalls: () => { fetchAllCalls = 0; },
      setIsoNow: (newIso) => { fixedNow = new RealDate(newIso); },
      formatCalls,
    };
  }

  // 1. 一檔 HTTP 500 -> 該錢袋不寫入
  {
    const env = createEnv({
      rtOverrideByCode: { "1101": { status: 500, body: {} } },
    });
    const res = env.ctx.rebuildIntradayPnlForPocket_("1");
    assert.equal(res.ok, false);
    assert.equal(res.reason, "http_or_parse_error");
    assert.equal(env.sheetMap["日內損益"]._data[1][1], "old_1", "失敗時不得改動日內損益原有資料");
  }

  // 2. NowDate 是昨天 -> 不寫入
  {
    const env = createEnv({
      rtOverrideByCode: {
        "1101": {
          status: 200,
          body: {
            NowDate: "2026-12-06T13:30:00+08:00",
            RefPrice: 40,
            isClose: 1,
            DataPrice: [["2026-12-07T09:00:00+08:00", 42]],
          },
        },
      },
    });
    const res = env.ctx.rebuildIntradayPnlForPocket_("1");
    assert.equal(res.ok, false);
    assert.equal(res.reason, "not_today_data");
    assert.equal(env.sheetMap["日內損益"]._data[1][1], "old_1");
  }

  // 3. isClose = 0 -> 不寫入
  {
    const env = createEnv({
      rtOverrideByCode: {
        "1101": {
          status: 200,
          body: {
            NowDate: "2026-12-07T13:25:00+08:00",
            RefPrice: 40,
            isClose: 0,
            DataPrice: [["2026-12-07T09:00:00+08:00", 42]],
          },
        },
      },
    });
    const res = env.ctx.rebuildIntradayPnlForPocket_("1");
    assert.equal(res.ok, false);
    assert.equal(res.reason, "not_closed");
    assert.equal(env.sheetMap["日內損益"]._data[1][1], "old_1");
  }

  // 4. 一致性差距過大（13:30 重建損益與 list 收盤損益差距 > max(100, |今日損益|*1%)）-> 不寫入
  {
    // list 中 1101 漲跌為 +2 (損益 +2000)，但 stock_rt 13:30 價格為 40.5 (損益 +500)，差距 1500 > max(100, 20)
    const env = createEnv({
      rtOverrideByCode: {
        "1101": {
          status: 200,
          body: {
            NowDate: "2026-12-07T13:30:00+08:00",
            RefPrice: 40,
            isClose: 1,
            DataPrice: [["2026-12-07T13:30:00+08:00", 40.5]],
          },
        },
      },
    });
    const res = env.ctx.rebuildIntradayPnlForPocket_("1");
    assert.equal(res.ok, false);
    assert.equal(res.reason, "pnl_mismatch");
    assert.equal(env.sheetMap["日內損益"]._data[1][1], "old_1");
  }

  // 5. 拿不到鎖 -> 不寫入
  {
    const env = createEnv({ lockAvailable: false });
    const res = env.ctx.rebuildIntradayPnlForPocket_("1");
    assert.equal(res.ok, false);
    assert.equal(res.reason, "lock_timeout");
    assert.equal(env.sheetMap["日內損益"]._data[1][1], "old_1");
  }

  // 6. 自動執行：
  //    - 14:00 不重建
  //    - 14:05 complete 才重建（寫入 271 列、A/B 欄純文字、多餘列 273..293 清空、表頭不動、INTRADAY_REBUILD_DATE 寫入、兩個錢袋只發 1 次 fetchAll）
  //    - 已重建過的當天不再重建
  {
    const env = createEnv({ isoNow: "2026-12-07T14:00:00+08:00" });

    // (6a) 14:00 雖然 list complete，但尚未過 14:00 日內記錄時段，不重建
    env.ctx.updateStockWatchlist_(false);
    assert.equal(env.getFetchAllCalls(), 0, "14:00 不應觸發重建 fetchAll");
    assert.equal(env.propsStore.INTRADAY_REBUILD_DATE, undefined);

    // (6b) 14:05 list complete -> 自動重建兩個錢袋，只發 1 次 fetchAll！
    env.setIsoNow("2026-12-07T14:05:00+08:00");
    env.ctx.updateStockWatchlist_(false);
    assert.equal(env.getFetchAllCalls(), 1, "兩個錢袋一起重建時必須共用同一次 fetchAll（只呼叫 1 次）");
    assert.equal(env.propsStore.INTRADAY_REBUILD_DATE, "2026/12/07", "全部錢袋重建成功後寫入 INTRADAY_REBUILD_DATE");

    // 驗證日內損益表：表頭不動、A/B 欄設為純文字 "@"、2..272 列共 271 列（09:00..13:30）、原本 273..293 的多餘列已清空
    const intra1Data = env.sheetMap["日內損益"]._data;
    assert.deepEqual(intra1Data[0], ["日期", "時間", "今日損益", "今日報酬率"], "表頭不動");
    assert.equal(
      env.formatCalls.some((f) => f.row === 2 && f.col === 1 && f.numRows === 271 && f.numCols === 2 && f.fmt === "@"),
      true,
      "寫入前必須先把 271 列的 A、B 欄設成純文字 '@'"
    );
    assert.equal(intra1Data[1][0], "2026/12/07");
    assert.equal(intra1Data[1][1], "09:00");
    assert.equal(intra1Data[271][1], "13:30");
    // 原本第 273..293 列（index 272..292）應被清空為 ""
    for (let r = 272; r < intra1Data.length; r++) {
      assert.deepEqual(intra1Data[r], ["", "", "", ""], `多餘的第 ${r + 1} 列必須清空`);
    }
    const readBack1 = Array.from(env.ctx.readIntradayPnl_(env.ctx.SpreadsheetApp.getActiveSpreadsheet(), "1"));
    const readBack2 = Array.from(env.ctx.readIntradayPnl_(env.ctx.SpreadsheetApp.getActiveSpreadsheet(), "2"));
    assert.equal(readBack1.length, 271);
    assert.equal(readBack2.length, 271);

    // (6c) 14:10 再次執行：因 INTRADAY_REBUILD_DATE 已是今天，不再重建（0 次 fetchAll）
    env.resetFetchAllCalls();
    env.setIsoNow("2026-12-07T14:10:00+08:00");
    env.ctx.updateStockWatchlist_(false);
    assert.equal(env.getFetchAllCalls(), 0, "今日已重建過，後續 5 分鐘檢查點不再重建");
  }

  // 7. 自動執行：list 未完成時只補抓、不重建
  {
    const env = createEnv({
      isoNow: "2026-12-07T14:05:00+08:00",
      listRows: [
        makeFullListRow("1101", 40, 0, "12/07 00:00", "盤前"),
        makeFullListRow("2303", 51, 1, "12/07 13:30", "收盤"),
      ],
    });
    env.ctx.updateStockWatchlist_(false);
    assert.equal(env.getFetchAllCalls(), 1, "list 未完成時只執行補抓的 1 次 fetchAll");
    assert.equal(env.propsStore.INTRADAY_REBUILD_DATE, undefined, "list 未完成那輪只補抓、不重建");
    assert.equal(env.sheetMap["日內損益"]._data[1][1], "old_1", "日內損益尚未在補抓當輪被覆寫");
  }

  // 8. 自動執行：今天有買賣的錢袋略過（保留原本走勢），另一個沒買賣的錢袋正常重建，且寫入 INTRADAY_REBUILD_DATE
  //    手動執行：13:20 拒絕；收盤後有買賣的錢袋照樣重建並回傳 tradedToday: true
  {
    const tradesWithTodaySell = [
      ["股號", "股名", "買日", "持股數", "買價", "買手續費", "買成本", "成本", "現價", "市值", "未實現", "賣日", "結算成本", "賣價", "賣手續費", "證交稅", "實收", "應收付", "損益"],
      ["1101", "台泥", "2026/11/20", 1000, 38, 50, 38000, 38050, 42, 42000, 3950, "2026/12/07", 38050, 41.5, 50, 120, 41330, 41330, 3280],
    ];
    const env = createEnv({
      isoNow: "2026-12-07T14:05:00+08:00",
      trades1: tradesWithTodaySell,
    });

    // (8a) 自動執行：錢袋 1 今天有賣出 -> 略過錢袋 1（保留 old_1），錢袋 2 正常重建，且 INTRADAY_REBUILD_DATE 正常寫入
    env.ctx.updateStockWatchlist_(false);
    assert.equal(env.sheetMap["日內損益"]._data[1][1], "old_1", "自動執行時今日有買賣的錢袋 1 應略過並保留原本走勢");
    const readBack2 = Array.from(env.ctx.readIntradayPnl_(env.ctx.SpreadsheetApp.getActiveSpreadsheet(), "2"));
    assert.equal(readBack2.length, 271, "今日無買賣的錢袋 2 應完成 271 列重建");
    assert.equal(env.propsStore.INTRADAY_REBUILD_DATE, "2026/12/07", "略過的錢袋視為已處理，不阻擋寫入 INTRADAY_REBUILD_DATE");

    // (8b) 手動執行於 13:20（以及 14:00）-> 拒絕（s32d §3 改為 < 14:01 回傳 before_1401）
    env.setIsoNow("2026-12-07T13:20:00+08:00");
    env.resetFetchAllCalls();
    const resEarlyManual = Array.from(env.ctx.rebuildTodayIntradayPnl());
    assert.equal(resEarlyManual.length, 2);
    assert.equal(resEarlyManual[0].ok, false);
    assert.equal(resEarlyManual[0].reason, "before_1401");
    assert.equal(env.getFetchAllCalls(), 0, "13:20 手動執行拒絕，不呼叫 fetchAll");

    // (8c) 手動執行於 14:01 -> 兩個錢袋都重建（今天有買賣的錢袋 1 照樣重建並回傳 tradedToday: true），只發 1 次 fetchAll，回傳不含金額
    env.setIsoNow("2026-12-07T14:01:00+08:00");
    delete env.propsStore.INTRADAY_REBUILD_DATE;
    env.resetFetchAllCalls();
    const resManual = Array.from(env.ctx.rebuildTodayIntradayPnl());
    assert.equal(env.getFetchAllCalls(), 1, "手動執行兩個錢袋仍共用 1 次 fetchAll");
    assert.equal(resManual.length, 2);
    for (const r of resManual) {
      assert.deepEqual(
        Object.keys(r).sort(),
        ["ok", "pocket", "reason", "rows", "tradedToday"],
        "回傳只含 { pocket, ok, reason, rows, tradedToday }，不含任何金額欄位"
      );
    }
    assert.deepEqual(JSON.parse(JSON.stringify(resManual[0])), { pocket: "1", ok: true, reason: "", rows: 271, tradedToday: true });
    assert.deepEqual(JSON.parse(JSON.stringify(resManual[1])), { pocket: "2", ok: true, reason: "", rows: 271, tradedToday: false });
    assert.equal(env.sheetMap["日內損益"]._data[1][1], "09:00", "手動執行時錢袋 1 照樣重建為 271 列");
    assert.equal(env.propsStore.INTRADAY_REBUILD_DATE, "2026/12/07");

    // (8d) 確認試算表選單已加入 rebuildTodayIntradayPnl
    env.ctx.onOpen();
    const allMenuFnNames = [];
    for (const m of env.menus) {
      for (const it of m._items) allMenuFnNames.push(it.fnName);
      for (const sub of m._subMenus) {
        for (const subIt of sub._items) allMenuFnNames.push(subIt.fnName);
      }
    }
    assert.equal(allMenuFnNames.includes("rebuildTodayIntradayPnl"), true, "試算表選單應包含 rebuildTodayIntradayPnl");
  }
});

test("s32d 修正驗證：NowDate 與 DataPrice 嚴格 ISO 時間戳解析（2026-12-07garbage、2026-12-07T13:30:00Z、2026-12-07T16:30:00Z、2026-12-06T16:30:00Z、原始 DataPrice 純 13:25、有效 Z 與 +08:00）、交易表缺失/拋錯/缺買日但賣日今天/不補零字串 fail closed 與手動 unknown、手動 14:01 下限與 fetchAll 單一回應拋錯隔離", () => {
  function makeFullListRow(code, price, hl, qTime = "12/07 13:30", amStatus = "收盤") {
    const row = new Array(40).fill("");
    row[10] = code;
    row[11] = code;
    row[14] = "2026/12/07 13:50:00";
    row[16] = qTime;
    row[18] = price;
    row[19] = hl;
    row[38] = amStatus;
    return row;
  }

  function buildTestEnv({
    isoNow = "2026-12-07T14:05:00+08:00",
    rtByCode = {},
    customResponseByCode = {},
    trades1 = null,
    omitTrades1Sheet = false,
    throwOnTrades1Read = false,
  } = {}) {
    const headerList = new Array(40).fill("");
    headerList[10] = "股號";
    headerList[11] = "代號";
    headerList[14] = "更新時間";
    headerList[16] = "資料時間";
    headerList[18] = "現價";
    headerList[19] = "漲跌";
    headerList[38] = "交易狀態";

    const defaultRt = {
      "1101": {
        NowDate: "2026-12-07T05:30:00.000Z", // 台北 2026/12/07 13:30
        RefPrice: 40,
        Price: 42,
        HighLow: 2,
        isClose: 1,
        DataPrice: [
          ["2026-12-07T01:00:00.000Z", 41, 100],
          ["2026-12-07T13:30:00.000+08:00", 42, 200],
        ],
      },
      "2303": {
        NowDate: "2026-12-07T13:30:00+08:00",
        RefPrice: 50,
        Price: 51,
        HighLow: 1,
        isClose: 1,
        DataPrice: [
          ["2026-12-07T01:00:00Z", 50.5, 100],
          ["2026-12-07T05:30:00Z", 51, 200],
        ],
      },
    };

    const sheets = {
      list: [
        headerList,
        makeFullListRow("1101", 42, 2),
        makeFullListRow("2303", 51, 1),
      ],
      持股: [
        ["摘要"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["1101", "台泥", 40000, 1000, 40, 42, 2000, 0.05],
      ],
      持股2: [
        ["摘要"],
        ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ["2303", "聯電", 100000, 2000, 50, 51, 2000, 0.02],
      ],
      入出清單2: [["股號", "股名", "買日", "持股數", "買價", "買手續費", "買成本", "成本", "現價", "市值", "未實現", "賣日", "結算成本", "賣價", "賣手續費", "證交稅", "實收", "應收付", "損益"]],
      日內損益: [
        ["日期", "時間", "今日損益", "今日報酬率"],
        ["2026/12/07", "keep_old_1", 100, 0.1],
      ],
      日內損益2: [
        ["日期", "時間", "今日損益", "今日報酬率"],
        ["2026/12/07", "keep_old_2", 200, 0.2],
      ],
    };

    if (!omitTrades1Sheet) {
      sheets["入出清單"] = trades1 || [
        ["股號", "股名", "買日", "持股數", "買價", "買手續費", "買成本", "成本", "現價", "市值", "未實現", "賣日", "結算成本", "賣價", "賣手續費", "證交稅", "實收", "應收付", "損益"],
        ["1101", "台泥", "2026/11/10", 1000, 40, 0, 40000, 40000, 42, 42000, 2000, "", "", "", "", "", "", "", ""],
      ];
    }

    const { ctx, propsStore, sheetMap } = loadBackend({
      sheets,
      fetch: (url) => {
        const code = decodeURIComponent(url.split("/").pop());
        if (customResponseByCode[code]) {
          return customResponseByCode[code]();
        }
        const payload = Object.assign({}, defaultRt[code] || defaultRt["1101"], rtByCode[code] || {});
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify(payload),
        };
      },
    });

    if (throwOnTrades1Read && sheetMap["入出清單"]) {
      sheetMap["入出清單"].getRange = () => {
        throw new Error("Simulated trade sheet read error");
      };
    }

    const RealDate = Date;
    let fixedNow = new RealDate(isoNow);
    function MockDate(...args) {
      if (args.length === 0) return new RealDate(fixedNow.getTime());
      return new RealDate(...args);
    }
    MockDate.now = () => fixedNow.getTime();
    MockDate.parse = RealDate.parse;
    MockDate.UTC = RealDate.UTC;
    MockDate.prototype = RealDate.prototype;
    ctx.Date = MockDate;
    ctx.processTelegramQueue_ = () => ({ ok: true, skipped: true });
    ctx.updateMarketIndexSheet = () => {};
    ctx.updateSelectedStockChart = () => {};
    ctx.recordIntradaySnapshot_ = () => {};

    return {
      ctx,
      propsStore,
      sheetMap,
      setIsoNow: (s) => { fixedNow = new RealDate(s); },
    };
  }

  // =========================================================================
  // 1. 阻擋項 1：NowDate 與原始 DataPrice 時間嚴格解析（端到端驗證）
  // =========================================================================
  {
    // (1a) "2026-12-07garbage"：作為 NowDate 時不寫入 (not_today_data)；作為 DataPrice 時被略過 (no_today_minute_points)
    const envGarbageNow = buildTestEnv({
      rtByCode: { "1101": { NowDate: "2026-12-07garbage" } },
    });
    const rGarbageNow = envGarbageNow.ctx.rebuildIntradayPnlForPocket_("1");
    assert.equal(rGarbageNow.ok, false);
    assert.equal(rGarbageNow.reason, "not_today_data", "NowDate='2026-12-07garbage' 不可通過");
    assert.equal(envGarbageNow.sheetMap["日內損益"]._data[1][1], "keep_old_1", "不得寫入");

    const envGarbagePt = buildTestEnv({
      rtByCode: { "1101": { DataPrice: [["2026-12-07garbage", 42, 100]] } },
    });
    const rGarbagePt = envGarbagePt.ctx.rebuildIntradayPnlForPocket_("1");
    assert.equal(rGarbagePt.ok, false);
    assert.equal(rGarbagePt.reason, "no_today_minute_points", "DataPrice='2026-12-07garbage' 必須略過");
    assert.equal(envGarbagePt.sheetMap["日內損益"]._data[1][1], "keep_old_1");

    // (1b) "2026-12-07T13:30:00Z"（與台北已是 12/08 的 "2026-12-07T16:30:00Z"）：作為 NowDate 或 DataPrice 皆不得寫入
    for (const badUtcStr of ["2026-12-07T13:30:00Z", "2026-12-07T16:30:00Z"]) {
      const envUtcNow = buildTestEnv({
        rtByCode: { "1101": { NowDate: badUtcStr } },
      });
      const rUtcNow = envUtcNow.ctx.rebuildIntradayPnlForPocket_("1");
      assert.equal(rUtcNow.ok, false, `NowDate='${badUtcStr}' 不得寫入`);
      assert.equal(rUtcNow.reason, "not_today_data");
      assert.equal(envUtcNow.sheetMap["日內損益"]._data[1][1], "keep_old_1");

      const envUtcPt = buildTestEnv({
        rtByCode: { "1101": { DataPrice: [[badUtcStr, 42, 100]] } },
      });
      const rUtcPt = envUtcPt.ctx.rebuildIntradayPnlForPocket_("1");
      assert.equal(rUtcPt.ok, false, `DataPrice 僅有 '${badUtcStr}' 時該點必須被略過且不寫入`);
      assert.equal(rUtcPt.reason, "no_today_minute_points");
      assert.equal(envUtcPt.sheetMap["日內損益"]._data[1][1], "keep_old_1");
    }

    // (1c) "2026-12-06T16:30:00Z"（台北 2026/12/07 00:30，可解析且台北日期是今天，但不在 09:00–13:30）-> 該點被略過
    const env0030Only = buildTestEnv({
      rtByCode: { "1101": { DataPrice: [["2026-12-06T16:30:00Z", 42, 100]] } },
    });
    const r0030Only = env0030Only.ctx.rebuildIntradayPnlForPocket_("1");
    assert.equal(r0030Only.ok, false);
    assert.equal(r0030Only.reason, "no_today_minute_points", "台北 00:30 不在 09:00–13:30 內，必須略過");
    assert.equal(env0030Only.sheetMap["日內損益"]._data[1][1], "keep_old_1");

    // (1d) 原始 DataPrice 只有 "13:25"（純 HH:mm，無日期）-> 外部回應不得接受純 HH:mm，該點略過且不寫入
    const envBareHm = buildTestEnv({
      rtByCode: { "1101": { DataPrice: [["13:25", 42, 100]] } },
    });
    const rBareHm = envBareHm.ctx.rebuildIntradayPnlForPocket_("1");
    assert.equal(rBareHm.ok, false);
    assert.equal(rBareHm.reason, "no_today_minute_points", "原始 DataPrice 只有純 '13:25' 必須略過");
    assert.equal(envBareHm.sheetMap["日內損益"]._data[1][1], "keep_old_1");

    // (1e) 有效的 Z ("2026-12-07T01:00:00.000Z" = 09:00、"2026-12-07T05:30:00Z" = 13:30) 與 +08:00 ("2026-12-07T10:15:00+08:00")
    //      同時混入上述應略過之點 ("2026-12-06T16:30:00Z"、"13:25") -> 應略過的點不影響結果，有效點正常寫入 271 列
    const envValidMix = buildTestEnv({
      rtByCode: {
        "1101": {
          NowDate: "2026-12-07T05:30:00Z",
          RefPrice: 40,
          Price: 42,
          HighLow: 2,
          isClose: 1,
          DataPrice: [
            ["2026-12-06T16:30:00Z", 99, 10], // 00:30 -> 略過
            ["13:25", 88, 10], // 無日期 -> 略過
            ["2026-12-07T01:00:00.000Z", 41, 100], // 台北 09:00 -> 41 (損益 +1000)
            ["2026-12-07T10:15:00+08:00", 42, 200], // 台北 10:15 -> 42 (損益 +2000)
          ],
        },
      },
    });
    const rValidMix = envValidMix.ctx.rebuildIntradayPnlForPocket_("1");
    assert.equal(rValidMix.ok, true);
    assert.equal(rValidMix.rows, 271);
    const written1 = envValidMix.sheetMap["日內損益"]._data;
    assert.equal(written1[1][1], "09:00");
    assert.equal(written1[1][2], 1000, "09:00 採用有效 Z 點位 (41)，00:30 的 99 已被略過");
    assert.equal(written1[271][1], "13:30");
    assert.equal(written1[271][2], 2000, "13:30 採用有效 +08:00 點位 (42)，純 '13:25' 的 88 已被略過");
  }

  // =========================================================================
  // 2. 阻擋項 2：交易紀錄無法確認時，自動模式不重建（fail closed），手動模式照樣重建並回傳 tradedToday: "unknown"
  // =========================================================================
  {
    // (2a) 交易表缺失 -> 自動模式略過錢袋 1 (skipped_trade_unverifiable)，另一錢袋 2 照常重建，INTRADAY_REBUILD_DATE 有寫入
    const envMissingTrade = buildTestEnv({ omitTrades1Sheet: true });
    envMissingTrade.ctx.updateStockWatchlist_(false);
    assert.equal(envMissingTrade.sheetMap["日內損益"]._data[1][1], "keep_old_1", "交易表缺失時錢袋 1 自動模式不重建");
    assert.equal(envMissingTrade.sheetMap["日內損益2"]._data[1][1], "09:00", "另一錢袋 2 照常重建");
    assert.equal(envMissingTrade.propsStore.INTRADAY_REBUILD_DATE, "2026/12/07", "略過的錢袋視為已處理，日期屬性有寫入");

    const directMissing = envMissingTrade.ctx.rebuildIntradayPnlForPocket_("1", { skipIfTradedToday: true });
    assert.deepEqual(JSON.parse(JSON.stringify(directMissing)), {
      pocket: "1",
      ok: true,
      reason: "skipped_trade_unverifiable",
      rows: 0,
      tradedToday: "unknown",
    });

    // (2b) 交易表讀取拋錯 -> 自動模式略過錢袋 1 (skipped_trade_unverifiable)，另一錢袋 2 照常重建，日期屬性有寫入
    const envThrowTrade = buildTestEnv({ throwOnTrades1Read: true });
    envThrowTrade.ctx.updateStockWatchlist_(false);
    assert.equal(envThrowTrade.sheetMap["日內損益"]._data[1][1], "keep_old_1", "交易表讀取拋錯時錢袋 1 自動模式不重建");
    assert.equal(envThrowTrade.sheetMap["日內損益2"]._data[1][1], "09:00", "另一錢袋 2 照常重建");
    assert.equal(envThrowTrade.propsStore.INTRADAY_REBUILD_DATE, "2026/12/07");

    // (2c) 手動模式遇到 unknown（交易表缺失或讀取拋錯）-> 照樣重建，回傳 tradedToday: "unknown"
    const resManualUnk = Array.from(envThrowTrade.ctx.rebuildTodayIntradayPnl());
    assert.deepEqual(JSON.parse(JSON.stringify(resManualUnk[0])), {
      pocket: "1",
      ok: true,
      reason: "",
      rows: 271,
      tradedToday: "unknown",
    });
    assert.equal(envThrowTrade.sheetMap["日內損益"]._data[1][1], "09:00", "手動模式遇到 unknown 照樣重建");

    // (2d) 某列賣日是今天 (2026/12/07)，但買日空白或股數異常 -> 判為 traded，自動略過 (skipped_traded_today)
    const envSellOnlyRow = buildTestEnv({
      trades1: [
        ["股號", "股名", "買日", "持股數", "買價", "買手續費", "買成本", "成本", "現價", "市值", "未實現", "賣日", "結算成本", "賣價", "賣手續費", "證交稅", "實收", "應收付", "損益"],
        ["", "", "", "N/A", "", "", "", "", "", "", "", "2026/12/07", "", "", "", "", "", "", ""],
      ],
    });
    const rSellOnly = envSellOnlyRow.ctx.rebuildIntradayPnlForPocket_("1", { skipIfTradedToday: true });
    assert.deepEqual(JSON.parse(JSON.stringify(rSellOnly)), {
      pocket: "1",
      ok: true,
      reason: "skipped_traded_today",
      rows: 0,
      tradedToday: true,
    });
    assert.equal(envSellOnlyRow.sheetMap["日內損益"]._data[1][1], "keep_old_1");

    // (2e) 買日是 "2026/12/7" 不補零的字串 -> 判為 traded，自動略過 (skipped_traded_today)
    const envUnpaddedBuy = buildTestEnv({
      trades1: [
        ["股號", "股名", "買日", "持股數", "買價", "買手續費", "買成本", "成本", "現價", "市值", "未實現", "賣日", "結算成本", "賣價", "賣手續費", "證交稅", "實收", "應收付", "損益"],
        ["1101", "台泥", "2026/12/7", 0, "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
      ],
    });
    const rUnpadded = envUnpaddedBuy.ctx.rebuildIntradayPnlForPocket_("1", { skipIfTradedToday: true });
    assert.deepEqual(JSON.parse(JSON.stringify(rUnpadded)), {
      pocket: "1",
      ok: true,
      reason: "skipped_traded_today",
      rows: 0,
      tradedToday: true,
    });
  }

  // =========================================================================
  // 3. 建議項：手動時間下限 14:01 (before_1401) & fetchStockRtBatchForRebuild_ 單一回應拋錯隔離
  // =========================================================================
  {
    const envIso = buildTestEnv({
      isoNow: "2026-12-07T14:00:00+08:00",
      customResponseByCode: {
        "1101": () => ({
          getResponseCode: () => {
            throw new Error("Simulated single response getResponseCode failure");
          },
          getContentText: () => "",
        }),
      },
    });

    // (3a) 14:00 手動執行 -> 拒絕 (before_1401)
    const rAt1400 = Array.from(envIso.ctx.rebuildTodayIntradayPnl());
    assert.equal(rAt1400[0].ok, false);
    assert.equal(rAt1400[0].reason, "before_1401");

    // (3b) 14:01 手動執行：1101 的 getResponseCode() 拋錯 -> 只影響錢袋 1 (http_or_parse_error)，錢袋 2 照常完成重建！
    envIso.setIsoNow("2026-12-07T14:01:00+08:00");
    const rAt1401 = Array.from(envIso.ctx.rebuildTodayIntradayPnl());
    assert.deepEqual(JSON.parse(JSON.stringify(rAt1401[0])), {
      pocket: "1",
      ok: false,
      reason: "http_or_parse_error",
      rows: 0,
      tradedToday: false,
    });
    assert.deepEqual(JSON.parse(JSON.stringify(rAt1401[1])), {
      pocket: "2",
      ok: true,
      reason: "",
      rows: 271,
      tradedToday: false,
    });
    assert.equal(envIso.sheetMap["日內損益"]._data[1][1], "keep_old_1", "失敗的錢袋 1 不寫入");
    assert.equal(envIso.sheetMap["日內損益2"]._data[1][1], "09:00", "正常的錢袋 2 照常寫入 271 列");
    assert.equal(envIso.propsStore.INTRADAY_REBUILD_DATE, undefined, "任一錢袋失敗時不寫入 INTRADAY_REBUILD_DATE");
  }
});

test("s32e 修正驗證：買日 2026/12/07 09:30 與賣日 2026-12-07T09:30 判為 traded、佔位值 -/—/–/空白維持 none、無法解析日期 2026/13/40 判為 unknown（自動略過該錢袋且另一錢袋照常重建）、2026/13/40 與今天並存時回傳 traded", () => {
  const TRADE_HEADER = [
    "股號", "股名", "買日", "持股數", "買價", "買手續費", "買成本", "成本", "現價", "市值", "未實現", "賣日", "結算成本", "賣價", "賣手續費", "證交稅", "實收", "應收付", "損益",
  ];

  function makeListRowForS32e(code, price, hl) {
    const row = new Array(40).fill("");
    row[10] = code;
    row[11] = code;
    row[14] = "2026/12/07 13:50:00";
    row[16] = "12/07 13:30";
    row[18] = price;
    row[19] = hl;
    row[38] = "收盤";
    return row;
  }

  function makeS32eEnv(trades1Rows) {
    const headerList = new Array(40).fill("");
    headerList[10] = "股號";
    headerList[11] = "代號";
    headerList[14] = "更新時間";
    headerList[16] = "資料時間";
    headerList[18] = "現價";
    headerList[19] = "漲跌";
    headerList[38] = "交易狀態";

    const rtMap = {
      "1101": {
        NowDate: "2026-12-07T13:30:00+08:00",
        RefPrice: 40,
        Price: 42,
        HighLow: 2,
        isClose: 1,
        DataPrice: [["2026-12-07T01:00:00Z", 41], ["2026-12-07T13:30:00+08:00", 42]],
      },
      "2303": {
        NowDate: "2026-12-07T13:30:00+08:00",
        RefPrice: 50,
        Price: 51,
        HighLow: 1,
        isClose: 1,
        DataPrice: [["2026-12-07T01:00:00Z", 50.5], ["2026-12-07T13:30:00+08:00", 51]],
      },
    };

    const { ctx, propsStore, sheetMap } = loadBackend({
      sheets: {
        list: [
          headerList,
          makeListRowForS32e("1101", 42, 2),
          makeListRowForS32e("2303", 51, 1),
        ],
        持股: [
          ["摘要"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["1101", "台泥", 40000, 1000, 40, 42, 2000, 0.05],
        ],
        持股2: [
          ["摘要"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["2303", "聯電", 100000, 2000, 50, 51, 2000, 0.02],
        ],
        入出清單: [TRADE_HEADER, ...trades1Rows],
        入出清單2: [
          TRADE_HEADER,
          ["2303", "聯電", "2026/11/01", 2000, 50, 0, 100000, 100000, 51, 102000, 2000, "-", "", "", "", "", "", "", ""],
        ],
        日內損益: [
          ["日期", "時間", "今日損益", "今日報酬率"],
          ["2026/12/07", "keep_old_1", 100, 0.1],
        ],
        日內損益2: [
          ["日期", "時間", "今日損益", "今日報酬率"],
          ["2026/12/07", "keep_old_2", 200, 0.2],
        ],
      },
      fetch: (url) => {
        const code = decodeURIComponent(url.split("/").pop());
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify(rtMap[code] || rtMap["1101"]),
        };
      },
    });

    const RealDate = Date;
    const fixedNow = new RealDate("2026-12-07T14:05:00+08:00");
    function MockDate(...args) {
      if (args.length === 0) return new RealDate(fixedNow.getTime());
      return new RealDate(...args);
    }
    MockDate.now = () => fixedNow.getTime();
    MockDate.parse = RealDate.parse;
    MockDate.UTC = RealDate.UTC;
    MockDate.prototype = RealDate.prototype;
    ctx.Date = MockDate;
    ctx.processTelegramQueue_ = () => ({ ok: true, skipped: true });
    ctx.updateMarketIndexSheet = () => {};
    ctx.updateSelectedStockChart = () => {};
    ctx.recordIntradaySnapshot_ = () => {};

    return { ctx, propsStore, sheetMap, ss: ctx.SpreadsheetApp.getActiveSpreadsheet() };
  }

  // 1. 買日 "2026/12/07 09:30" -> traded
  {
    const env = makeS32eEnv([
      ["1101", "台泥", "2026/12/07 09:30", 1000, 41, 0, 41000, 41000, 42, 42000, 1000, "-", "", "", "", "", "", "", ""],
    ]);
    assert.equal(env.ctx.checkPocketTradeStatusOnDate_(env.ss, "1", "2026/12/07"), "traded");
    env.ctx.updateStockWatchlist_(false);
    assert.equal(env.sheetMap["日內損益"]._data[1][1], "keep_old_1", "買日帶時間字串判為 traded，自動模式略過不覆寫");
    assert.equal(env.sheetMap["日內損益2"]._data[1][1], "09:00", "另一錢袋 2 照常重建");
  }

  // 2. 賣日 "2026-12-07T09:30" -> traded
  {
    const env = makeS32eEnv([
      ["1101", "台泥", "2026/11/10", 1000, 40, 0, 40000, 40000, 42, 42000, 2000, "2026-12-07T09:30", "", "", "", "", "", "", ""],
    ]);
    assert.equal(env.ctx.checkPocketTradeStatusOnDate_(env.ss, "1", "2026/12/07"), "traded");
    env.ctx.updateStockWatchlist_(false);
    assert.equal(env.sheetMap["日內損益"]._data[1][1], "keep_old_1", "賣日帶 T 時間字串判為 traded，自動模式略過不覆寫");
    assert.equal(env.sheetMap["日內損益2"]._data[1][1], "09:00");
  }

  // 3. 賣日 "-"、"—"、"–" 與空白 -> 不影響，維持 none
  {
    const env = makeS32eEnv([
      ["1101", "台泥", "2026/11/10", 1000, 40, 0, 40000, 40000, 42, 42000, 2000, " - ", "", "", "", "", "", "", ""],
      ["1101", "台泥", "2026/11/12", 1000, 40, 0, 40000, 40000, 42, 42000, 2000, "—", "", "", "", "", "", "", ""],
      ["1101", "台泥", "2026/11/15", 1000, 40, 0, 40000, 40000, 42, 42000, 2000, "–", "", "", "", "", "", "", ""],
      ["1101", "台泥", "2026/11/18", 1000, 40, 0, 40000, 40000, 42, 42000, 2000, "   ", "", "", "", "", "", "", ""],
    ]);
    assert.equal(env.ctx.checkPocketTradeStatusOnDate_(env.ss, "1", "2026/12/07"), "none");
    env.ctx.updateStockWatchlist_(false);
    assert.equal(env.sheetMap["日內損益"]._data[1][1], "09:00", "佔位值維持 none，錢袋 1 正常重建");
  }

  // 4. 有一列日期是 "2026/13/40"（以及 "明天"）、其他列都不是今天 -> unknown；自動模式略過該錢袋，另一錢袋照常重建
  {
    const env = makeS32eEnv([
      ["1101", "台泥", "2026/11/10", 1000, 40, 0, 40000, 40000, 42, 42000, 2000, "-", "", "", "", "", "", "", ""],
      ["1101", "台泥", "2026/13/40", 1000, 40, 0, 40000, 40000, 42, 42000, 2000, "明天", "", "", "", "", "", "", ""],
    ]);
    assert.equal(env.ctx.checkPocketTradeStatusOnDate_(env.ss, "1", "2026/12/07"), "unknown");
    env.ctx.updateStockWatchlist_(false);
    assert.equal(env.sheetMap["日內損益"]._data[1][1], "keep_old_1", "含 2026/13/40 判為 unknown，自動模式略過錢袋 1");
    assert.equal(env.sheetMap["日內損益2"]._data[1][1], "09:00", "另一錢袋 2 照常重建");
    assert.equal(env.propsStore.INTRADAY_REBUILD_DATE, "2026/12/07");
  }

  // 5. 有一列 "2026/13/40"、另一列是今天（無論異常列在前或在後）-> traded
  {
    const env = makeS32eEnv([
      ["1101", "台泥", "2026/13/40", 1000, 40, 0, 40000, 40000, 42, 42000, 2000, "-", "", "", "", "", "", "", ""],
      ["1101", "台泥", "2026/11/10", 1000, 40, 0, 40000, 40000, 42, 42000, 2000, "2026/12/07", "", "", "", "", "", "", ""],
    ]);
    assert.equal(
      env.ctx.checkPocketTradeStatusOnDate_(env.ss, "1", "2026/12/07"),
      "traded",
      "同一張表有 2026/13/40 但另一列為今天時，應優先回傳 traded"
    );
    const resDirect = env.ctx.rebuildIntradayPnlForPocket_("1", { skipIfTradedToday: true });
    assert.deepEqual(JSON.parse(JSON.stringify(resDirect)), {
      pocket: "1",
      ok: true,
      reason: "skipped_traded_today",
      rows: 0,
      tradedToday: true,
    });
  }
});




