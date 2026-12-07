// ==========================================
// 全域設定區
// ==========================================
var APP_VERSION = "2026.12.07-4";
var APP_FRONTEND_HASH = "6b914b03772e4d8b";

var CONFIG = {
  LIST_SHEET_NAME: "list",          // 自選股清單分頁名稱
  CHART_SHEET_NAME: "個股走勢",     // 個股大圖表分頁名稱
  MARKET_SHEET_NAME: "大盤走勢",    // 上市櫃大盤走勢分頁名稱
  STOCK_NAME_COL: "M",              // list 分頁中「股名」欄位 (若在 A 或 K 欄可在此修改)

  // 台股休市日 (yyyy/M/d)，自動更新與每日快照會跳過這些日期；請每年依證交所公告更新
  HOLIDAYS: [
    "2026/10/26",   // 光復節補假 (10/25 適逢週日)
    "2026/12/25"    // 行憲紀念日
  ],

  // 已實現損益所在儲存格 (例如 "記錄!X1")；留空則自動搜尋
  REALIZED_PNL_CELL: "記錄!I1",

  // 手機頁強制刷新的最短間隔 (秒)，避免被重複呼叫耗盡配額
  FORCE_REFRESH_MIN_SEC: 20,

  // 「持股」分頁 D 欄庫存單位：1 = 股；若填的是「張」請改為 1000 (用於計算今日損益)
  SHARES_UNIT: 1,

  // 每日資產快照分頁名稱 (績效曲線資料來源，會自動建立)
  EQUITY_SHEET_NAME: "資產曲線",

  // 獨立網頁版固定連線的 Web App 網址 (權杖不寫死，仍由使用者在網頁上輸入一次)
  STANDALONE_API_URL: "https://script.google.com/macros/s/AKfycbxurgUKVPtpP68JlUnuDN_fmCbm86KE16bj8wiP4_eO3_7dCArHFMhWesf96AbBO_HF/exec",

  // 全部重建的起始日：
  //   "FIRST_SELL" = 從「入出清單」最早的賣日開始 (預設)；若該錢袋完全沒有賣出紀錄
  //                  (例如整批都是尚未平倉、剛搬過來的庫存)，會自動改用最早買日
  //   "yyyy/MM/dd" = 指定日期；留空 = 從「記錄」第一筆開始
  //   也可以針對個別錢袋分別指定，例如：{ "1": "FIRST_SELL", "2": "2023/06/01" }
  // 錢袋2：入出清單2裡最早的「賣日」剛好是今天 (3167 大量 11/6 買、11/11 賣)，
  // 但還有多筆更早買進、尚未賣出的部位 (最早是 8046 南電 2026/10/22)，
  // 若用 FIRST_SELL 會只從今天開始重建、漏掉這些未平倉部位的完整歷史，
  // 所以錢袋2 指定明確從最早買日 2026/10/22 開始重建。
  REBUILD_START: { "1": "FIRST_SELL", "2": "2026/10/22" },

  // 重建時市值是否扣除預估賣出手續費與證交稅
  // true = 扣除 (與「持股」分頁未結損益、每晚快照的口徑一致，建議)；false = 不扣；null = 依原記錄自動判斷
  REBUILD_DEDUCT_SELL_COST: true,

  // 匯入「記錄」歷史時，K 欄是否計入已實現損益
  IMPORT_INCLUDE_K: false,

  // 階段 2：三立三破與技術體檢參數 (定義 A 結構口徑；集中管理、可調整)
  SIGNAL: {
    KEY_MA: 20,              // 關鍵均線：MA20（MA10 只作早期警示，不計入破數）
    WARN_MA: 10,             // 早期警示均線：MA10
    BREAK_MA_DAYS: 3,        // 破線確認：收盤 < MA20 連續 3 個交易日（含當日）
    MAX_VOL_LOOKBACK: 20,    // 最大量回溯：近 20 個交易日（不含當日）
    PIVOT_BARS: 3,           // 波段高低點：左右各 3 根確認（最新 3 根內不判定）
    STAND_VOL_MULT: 1.3,     // 立勢量能門檻：當日量 >= 1.3 * MAV5
    DIV_MAX_AGE_DAYS: 5,     // s22 有效背離確認後時效上限（交易日）
    DIV_MAX_ATR_DIST: 2      // s22 有效背離距波段點上限（ATR 倍數）
  }
};

// ==========================================
// 多錢袋設定：每個錢袋各自獨立的「持股／入出清單／記錄／資產曲線／日內損益」分頁，
// 但共用同一份「list」報價分頁 (同一檔股票不會因為放在不同錢袋就重複抓報價)。
// 要新增第 3 個錢袋，直接在這裡多加一組設定即可，其他程式碼都是依這個設定走，不用再改。
// ==========================================
var POCKETS = {
  "1": {
    key: "1", label: "錢袋1",
    holdingsSheet: "持股", tradeSheet: "入出清單", tradeSheetAlt: "清單",
    recordSheet: "記錄", recordSheetAlt: "記錄頁", rebuildSheet: "記錄(重建)",
    equitySheet: "資產曲線", intradaySheet: "日內損益"
  },
  "2": {
    key: "2", label: "錢袋2",
    holdingsSheet: "持股2", tradeSheet: "入出清單2", tradeSheetAlt: "清單2",
    recordSheet: "記錄2", recordSheetAlt: "記錄頁2", rebuildSheet: "記錄2(重建)",
    equitySheet: "資產曲線2", intradaySheet: "日內損益2"
  }
};
var DEFAULT_POCKET_KEY = "1"; // 沒指定錢袋時的預設值，確保舊的呼叫方式/觸發器行為完全不變

/**
 * 取得錢袋設定；傳入無效/空白值一律回退到預設錢袋 (錢袋1)，向下相容舊程式碼。
 */
function pocketCfg_(pocketKey) {
  return POCKETS[pocketKey] || POCKETS[DEFAULT_POCKET_KEY];
}

/**
 * 判斷是否為台股交易日 (排除週末與 CONFIG.HOLIDAYS)
 */
function isTradingDay_(date) {
  var d = date || new Date();
  var dow = parseInt(Utilities.formatDate(d, "Asia/Taipei", "u"), 10);
  if (dow > 5) return false;
  var key = Utilities.formatDate(d, "Asia/Taipei", "yyyy/M/d");
  var keyPadded = Utilities.formatDate(d, "Asia/Taipei", "yyyy/MM/dd");
  return CONFIG.HOLIDAYS.indexOf(key) === -1 && CONFIG.HOLIDAYS.indexOf(keyPadded) === -1;
}

/**
 * 自動判斷「今天台股是否有開盤」(可偵測颱風假等臨時休市)
 * 作法：讀大盤 IX0001 的最新成交點時間，日期是今天就代表有開盤
 * - 結果存入指令碼屬性 (MARKET_OPEN_STATUS = "yyyy/MM/dd:1 或 0")，一天只需判斷一次，晚上的快照也能沿用盤中判斷
 * - 09:10 前若還看不到今日資料，回傳 false 但不寫入快取 (可能只是尚未開出第一筆)
 */
function isMarketOpenToday_() {
  var now = new Date();
  if (!isTradingDay_(now)) return false; // 週末或手動列入的休市日
  var todayKey = Utilities.formatDate(now, "Asia/Taipei", "yyyy/MM/dd");
  var props = PropertiesService.getScriptProperties();
  var saved = props.getProperty("MARKET_OPEN_STATUS") || "";
  if (saved === todayKey + ":1") return true;
  if (saved === todayKey + ":0") return false;

  var dataDate = "";
  try {
    var res = UrlFetchApp.fetch("https://wantrich.chinatimes.com/api/stock_rt/IX0001", {
      muteHttpExceptions: true
    });
    if (res.getResponseCode() === 200) dataDate = getQuoteDataDate_(JSON.parse(res.getContentText()));
  } catch (e) {
    Logger.log("開盤判斷失敗: " + e.message);
    return isTradingDay_(now); // API 異常時退回日曆判斷，避免整天停擺
  }

  if (dataDate === todayKey) {
    props.setProperty("MARKET_OPEN_STATUS", todayKey + ":1");
    props.deleteProperty("MARKET_OPEN_PENDING");
    return true;
  }
  var timeNum = parseInt(Utilities.formatDate(now, "Asia/Taipei", "HHmm"), 10);
  if (timeNum >= 910 && dataDate) {
    // 連續兩次 (間隔至少 5 分鐘) 都偵測不到今日資料，才正式判定「今日休市」並鎖定一整天，
    // 避免單一次 API 延遲/異常就誤判，拖垮整天的報價更新與日內快照
    var pendingKey = "MARKET_OPEN_PENDING";
    var pending = props.getProperty(pendingKey) || "";
    var nowMs = now.getTime();
    if (pending.indexOf(todayKey + ":") === 0) {
      var firstMs = parseInt(pending.split(":")[1], 10);
      if (nowMs - firstMs >= 5 * 60 * 1000) {
        props.setProperty("MARKET_OPEN_STATUS", todayKey + ":0");
        props.deleteProperty(pendingKey);
        Logger.log("今日休市 (連續偵測 5 分鐘以上仍無今日資料，最新資料日期 " + dataDate + ")");
      }
    } else {
      props.setProperty(pendingKey, todayKey + ":" + nowMs);
      Logger.log("疑似今日休市 (資料日期 " + dataDate + ")，先觀察 5 分鐘再判定");
    }
  }
  return false;
}

/**
 * 手動清除「今日是否開盤」的判斷快取 (MARKET_OPEN_STATUS / MARKET_OPEN_PENDING)。
 * 若遇到誤判「今日休市」導致報價、今日損益、日內快照整天沒更新，
 * 可從選單執行這個函式(或直接在指令碼屬性內刪除 MARKET_OPEN_STATUS)，
 * 下一次觸發就會重新即時判斷。
 */
function resetMarketOpenStatus() {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty("MARKET_OPEN_STATUS");
  props.deleteProperty("MARKET_OPEN_PENDING");
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast("已清除開盤狀態快取，下次更新會重新判斷", "✅ 完成", 5);
  } catch (e) {}
  Logger.log("已手動清除 MARKET_OPEN_STATUS / MARKET_OPEN_PENDING");
}

/**
 * 取得行情 JSON 的資料日期 (yyyy/MM/dd)：優先用最後一筆分時點，其次 NowDate
 */
function getQuoteDataDate_(d) {
  if (!d) return "";
  var candidates = [];
  if (d.DataPrice && d.DataPrice.length) candidates.push(d.DataPrice[d.DataPrice.length - 1][0]);
  if (d.NowDate) candidates.push(d.NowDate);
  for (var i = 0; i < candidates.length; i++) {
    var c = candidates[i];
    if (!c) continue;
    var dt = new Date(c);
    if (!isNaN(dt.getTime())) return Utilities.formatDate(dt, "Asia/Taipei", "yyyy/MM/dd");
    var m = String(c).match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
    if (m) return m[1] + "/" + ("0" + m[2]).slice(-2) + "/" + ("0" + m[3]).slice(-2);
  }
  return "";
}

/**
 * 股號正規化：純數字且不足 4 碼者補 0 (例如 50 -> 0050)，去除 ".0"，轉大寫
 */
function normalizeCode_(val) {
  var s = String(val === null || val === undefined ? "" : val).trim().replace(/^'+/, "").replace(/\.0$/, "").trim().toUpperCase();
  if (/^\d{1,3}$/.test(s)) s = ("0000" + s).slice(-4);
  return s;
}

/**
 * 建立或更新 COMBO 圖表：依錨點位置找到既有圖表就 modify()，避免每次刪除重建造成閃爍
 */
function upsertComboChart_(sheet, range, anchorRow, anchorCol, options) {
  var charts = sheet.getCharts();
  var target = null;
  for (var i = 0; i < charts.length; i++) {
    var info = charts[i].getContainerInfo();
    if (info.getAnchorRow() === anchorRow && info.getAnchorColumn() === anchorCol) {
      if (!target) target = charts[i];
      else sheet.removeChart(charts[i]); // 清除同位置重複圖表
    }
  }

  var builder = target ? target.modify().clearRanges() : sheet.newChart();
  builder = builder
    .setChartType(Charts.ChartType.COMBO)
    .addRange(range)
    .setNumHeaders(1)
    .setPosition(anchorRow, anchorCol, 0, 0);
  for (var k in options) {
    if (options.hasOwnProperty(k)) builder = builder.setOption(k, options[k]);
  }

  if (target) sheet.updateChart(builder.build());
  else sheet.insertChart(builder.build());
}

/**
 * 移除指定錨點位置的圖表 (無資料時使用)
 */
function removeChartAt_(sheet, anchorRow, anchorCol) {
  var charts = sheet.getCharts();
  for (var i = 0; i < charts.length; i++) {
    var info = charts[i].getContainerInfo();
    if (info.getAnchorRow() === anchorRow && info.getAnchorColumn() === anchorCol) sheet.removeChart(charts[i]);
  }
}

// ==========================================
// 1. 自選股監控清單 (list 分頁)
// ==========================================
/**
 * 手動更新 list 內個股資料專用函式（無視開盤時間限制，隨點隨更新）
 * 可直接指派給試算表上的按鈕
 * (內部已同步更新大盤與個股大圖)
 */
function manualUpdateStockWatchlist() {
  updateStockWatchlist(true);
}

/**
 * 手動更新全部（個股清單 + 大盤）
 * updateStockWatchlist 內已包含大盤更新，不再重複呼叫
 */
function updateAllManual() {
  updateStockWatchlist(true);
}

/**
 * 【一鍵設定排程】盤中每分鐘自動更新 (函式內會自行判斷交易日與 09:00~13:50)
 */
function setupMinuteUpdateTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "updateStockWatchlist") ScriptApp.deleteTrigger(triggers[i]);
  }
  ScriptApp.newTrigger("updateStockWatchlist").timeBased().everyMinutes(1).create();
  Logger.log("✅ 已建立每分鐘自動更新觸發器");
}

/**
 * 外層包一層重試：Google 偶爾會丟出暫時性的伺服器/儲存體錯誤
 * (例如 "We're sorry, a server error occurred while reading from storage. Error code: INTERNAL.")，
 * 這跟我們的程式邏輯無關，純粹是 Google 那邊短暫的基礎設施問題，官方說明也只建議「稍等重試」。
 * 因為是每分鐘觸發一次，單次失敗其實下一分鐘就會自動恢復，不retry也不會真的卡住；
 * 但加上這層重試可以減少「剛好那一分鐘沒資料」的空檔，讓資料更連續。
 */
function updateStockWatchlist(isManual) {
  var MAX_ATTEMPTS = 3;
  for (var attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return updateStockWatchlist_(isManual);
    } catch (e) {
      var msg = (e && e.message) || String(e);
      var looksTransient = /server error|INTERNAL|internal error|timeout|unavailable|try again/i.test(msg);
      Logger.log("updateStockWatchlist 第 " + attempt + "/" + MAX_ATTEMPTS + " 次嘗試失敗：" + msg +
                 (looksTransient ? "（判斷為 Google 暫時性錯誤，將重試）" : "（非典型暫時性錯誤，不重試）"));
      if (!looksTransient || attempt === MAX_ATTEMPTS) {
        if (isManual === true) throw e; // 手動執行時把完整錯誤丟回去，方便你在編輯器看到
        return; // 自動觸發時安靜結束，下一分鐘的觸發會自然重試整個流程
      }
      Utilities.sleep(2000 * attempt); // 漸進等待 2s → 4s 再重試
    }
  }
}

/**
 * s32 §2 純函式：判斷 list 分頁各列是否皆已為今日收盤資料（不依賴 Apps Script 全域）
 * - 輸入：
 *   - rows: [[代號, 資料時間, 交易狀態], ...]，原始 getValues() 值
 *   - todayKey: 台北日期 "yyyy/MM/dd"
 *   - formatDateFnOpt: 選填，格式化 Date 物件之函式 (date, tz, fmt) -> string；未傳入時使用內建 UTC+8 台北時區換算
 * - 回傳：{ complete: boolean, total: number, done: number, pending: number }（只有計數，不回傳代號清單）
 */
function isListCloseDataComplete_(rows, todayKey, formatDateFnOpt) {
  var list = Array.isArray(rows) ? rows : [];
  var mToday = String(todayKey === null || todayKey === undefined ? "" : todayKey)
    .trim()
    .match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  var normTodayYmd = "";
  var normTodayMd = "";
  if (mToday) {
    var ty = mToday[1];
    var tm = ("0" + parseInt(mToday[2], 10)).slice(-2);
    var td = ("0" + parseInt(mToday[3], 10)).slice(-2);
    normTodayYmd = ty + "/" + tm + "/" + td;
    normTodayMd = tm + "/" + td;
  }

  var formatTaipeiDateObj = function(dt) {
    if (typeof formatDateFnOpt === "function") {
      var ymdStr = String(formatDateFnOpt(dt, "Asia/Taipei", "yyyy/MM/dd") || "").trim();
      var hhmmStr = String(formatDateFnOpt(dt, "Asia/Taipei", "HHmm") || "").trim();
      return { ymd: ymdStr, hhmm: parseInt(hhmmStr, 10) };
    }
    var ms = dt.getTime();
    if (!isFinite(ms)) return { ymd: "", hhmm: NaN };
    // 台北時區固定為 UTC+8（無日光節約時間），以純 JS 計算避免依賴 Apps Script 全域
    var tpe = new Date(ms + 8 * 3600000);
    var y = tpe.getUTCFullYear();
    var m = ("0" + (tpe.getUTCMonth() + 1)).slice(-2);
    var d = ("0" + tpe.getUTCDate()).slice(-2);
    var hh = tpe.getUTCHours();
    var mm = tpe.getUTCMinutes();
    return {
      ymd: y + "/" + m + "/" + d,
      hhmm: hh * 100 + mm
    };
  };

  var total = 0;
  var done = 0;
  var pending = 0;

  for (var i = 0; i < list.length; i++) {
    var r = list[i];
    if (!Array.isArray(r)) continue;
    var rawCode = r[0];
    var code = (rawCode !== null && rawCode !== undefined)
      ? String(rawCode).replace(/^'+/, "").trim()
      : "";
    if (!code) continue; // 代號空白的列略過，不計入

    total++;
    if (!normTodayYmd) {
      pending++;
      continue;
    }

    var rawTime = r[1];
    var rawStatus = r[2];
    var status = (rawStatus !== null && rawStatus !== undefined)
      ? String(rawStatus).replace(/^'+/, "").trim()
      : "";
    if (status !== "收盤") {
      pending++;
      continue;
    }

    var isRowDone = false;
    var isDateObj = (rawTime instanceof Date) ||
      (rawTime && Object.prototype.toString.call(rawTime) === "[object Date]" && typeof rawTime.getTime === "function");

    if (isDateObj) {
      var dtInfo = formatTaipeiDateObj(rawTime);
      if (dtInfo.ymd && /^\d{4}\/\d{2}\/\d{2}$/.test(dtInfo.ymd) && isFinite(dtInfo.hhmm)) {
        if (dtInfo.ymd === normTodayYmd && dtInfo.hhmm >= 1330) {
          isRowDone = true;
        } else if (dtInfo.ymd < normTodayYmd) {
          // 交易狀態 === "收盤" 且資料時間的日期早於今天（停牌或當日無成交）
          isRowDone = true;
        }
      }
    } else if (typeof rawTime === "string") {
      var timeStr = rawTime.replace(/^'+/, "").trim();
      var mTime = timeStr.match(/^(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
      if (mTime) {
        var mon = parseInt(mTime[1], 10);
        var day = parseInt(mTime[2], 10);
        var hr = parseInt(mTime[3], 10);
        var min = parseInt(mTime[4], 10);
        var sec = mTime[5] !== undefined ? parseInt(mTime[5], 10) : 0;
        var maxDayInMonth = (mon === 2)
          ? 29
          : ((mon === 4 || mon === 6 || mon === 9 || mon === 11) ? 30 : 31);
        if (mon >= 1 && mon <= 12 && day >= 1 && day <= maxDayInMonth && hr >= 0 && hr <= 23 && min >= 0 && min <= 59 && sec >= 0 && sec <= 59) {
          var rowMd = ("0" + mon).slice(-2) + "/" + ("0" + day).slice(-2);
          var rowHhmm = hr * 100 + min;
          if (rowMd === normTodayMd) {
            if (rowHhmm >= 1330) {
              isRowDone = true;
            }
          } else {
            // s32b §2：字串沒有年份且資料時間不可能晚於今天，月日不等於今天時一律視為「早於今天」，狀態「收盤」就算完成
            isRowDone = true;
          }
        }
      }
    }

    if (isRowDone) {
      done++;
    } else {
      pending++;
    }
  }

  return {
    complete: total > 0 ? (pending === 0) : true,
    total: total,
    done: done,
    pending: pending
  };
}

function updateStockWatchlist_(isManual) {
  // D-T3：由每分鐘觸發器在檢查交易時段之前呼叫唯一處理者 processTelegramQueue_（佇列為空時僅讀屬性 TG_QUEUE_PENDING，不開工作表）
  if (typeof processTelegramQueue_ === "function") {
    try { processTelegramQueue_(); } catch (eTq) {}
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(CONFIG.LIST_SHEET_NAME);
  if (!sheet) return;

  var DATA_HEADERS = [
    "更新時間", "即時走勢圖", "資料時間", "市場", "現價",
    "漲跌", "漲跌幅", "開盤價", "最高價", "最低價",
    "昨收價", "成交均價", "當日振幅", "總成交量(張)", "總成交金額(億)",
    "外盤量(張)", "內盤量(張)", "外盤比率", "漲停價", "跌停價",
    "委買前五檔", "委賣前五檔", "買賣掛單差(張)", "買賣掛單比", "交易狀態",
    "走勢數據"
  ];

  var now = new Date();

  // 1. 開盤時段檢查 (交易日 09:00 ~ 13:50，排除手動強制執行)
  //    註：時間觸發器會傳入事件物件，故以 === true 判斷手動
  //    註2：收盤截止點原本是 13:35，但臺指選擇權波動率指數(VIX)在 13:30 收盤前後幾分鐘
  //    本身官方報價還會劇烈跳動/修正 (TAIFEX 官方歷史檔特地用「收盤前1分鐘平均指數」取代瞬時報價
  //    就是為了避開這段雜訊)。截止點太早(13:35)會剛好卡在 VIX 修正前抓到一個舊的瞬時值，
  //    之後就不會再更新，導致網頁上顯示的 VIX 跟 TAIFEX 官網最終收盤值對不起來。
  //    延後到 13:50，讓最後幾輪自動更新有機會抓到已經穩定下來的收盤值。
  var isForcedManual = (isManual === true);
  var preloadedLColCodes = null;
  if (!isForcedManual) {
    var timeNum = parseInt(Utilities.formatDate(now, "Asia/Taipei", "HHmm"), 10);
    // 註：這裡只用「行事曆」判斷 (isTradingDay_ = 非週末且不在手動列出的休市日)，
    // 不再用 isMarketOpenToday_() 的即時 API 偵測來擋下更新。
    // 原因：isMarketOpenToday_() 是為了抓「颱風假」這類臨時休市而做的額外偵測，
    // 但如果開盤當下外部報價 API 剛好回應延遲/異常，會誤判成休市並整天卡住(已實際發生)。
    // 誤判「休市」擋下所有更新的代價(整天沒資料) > 誤判「開盤」多打幾次 API 的代價，
    // 所以改成預設相信行事曆、放行更新；真正的颱風假只會讓報價長時間不變動，無傷大雅。
    if (timeNum < 900 || timeNum > 1459 || !isTradingDay_(now)) {
      Logger.log("非盤中時段或非交易日，跳過自動更新");
      return;
    }
    // s32 §1：收盤後報價補抓視窗（交易日 13:51 ~ 14:59）
    // 節流：只在分鐘數是 5 的倍數時檢查（13:55、14:00、…、14:55，每天最多 13 次）；其他分鐘直接 return，不讀工作表
    if (timeNum >= 1351) {
      if ((timeNum % 100) % 5 !== 0) {
        return;
      }
      var catchupLastRow = sheet.getLastRow();
      if (catchupLastRow < 2) {
        return;
      }
      var catchupRowCount = catchupLastRow - 1;
      preloadedLColCodes = sheet.getRange(2, 12, catchupRowCount, 1).getValues();
      var qColTimes = sheet.getRange(2, 17, catchupRowCount, 1).getValues();
      var amColStatuses = sheet.getRange(2, 39, catchupRowCount, 1).getValues();
      var checkRows = new Array(catchupRowCount);
      for (var ci = 0; ci < catchupRowCount; ci++) {
        checkRows[ci] = [
          preloadedLColCodes[ci] ? preloadedLColCodes[ci][0] : "",
          qColTimes[ci] ? qColTimes[ci][0] : "",
          amColStatuses[ci] ? amColStatuses[ci][0] : ""
        ];
      }
      var todayKey = Utilities.formatDate(now, "Asia/Taipei", "yyyy/MM/dd");
      var closeCheck = isListCloseDataComplete_(checkRows, todayKey);
      if (closeCheck.complete) {
        Logger.log("✅ 收盤後報價檢查：list 分頁已全部為今日收盤資料（共 " + closeCheck.total + " 檔），略過補抓");
        return;
      }
      Logger.log("🔄 收盤後報價補抓：list 分頁尚有 " + closeCheck.pending + "/" + closeCheck.total + " 檔未達今日收盤狀態，執行完整更新");
    }
  }

  sheet.getRange(1, 11).setValue("股號");
  sheet.getRange(1, 15, 1, DATA_HEADERS.length).setValues([DATA_HEADERS]);

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  var rowCount = lastRow - 1;
  var lColCodes = (preloadedLColCodes && preloadedLColCodes.length === rowCount)
    ? preloadedLColCodes
    : sheet.getRange(2, 12, rowCount, 1).getValues();

  // 讀取這次更新「之前」O 欄與 Q~AN 欄的舊值，供個股報價 API 單次抽風(逾時/非200)時 fallback 用：
  // 寧可這一分鐘沿用上一分鐘的舊報價，也不要整列被蓋成 "-"，
  // 否則「今日損益」日內曲線會在那一分鐘突然少算這檔股票、出現假的凹陷，下一分鐘 API 恢復又彈回去。
  var prevOCol = sheet.getRange(2, 15, rowCount, 1).getValues();
  var prevQANCols = sheet.getRange(2, 17, rowCount, DATA_HEADERS.length - 2).getValues();

  var kCol = new Array(rowCount);
  var dataCols = new Array(rowCount);
  var pFormulas = new Array(rowCount);
  var codeToRowIndices = {};
  var uniqueCodes = [];
  var fetchOk = new Array(rowCount).fill(false);

  // 2. 嚴格依據 L 欄決定股號，若 L 欄為空則清除該列資料
  for (var i = 0; i < rowCount; i++) {
    var rawL = lColCodes[i][0];
    var code = (rawL !== null && rawL !== undefined) ? String(rawL).trim().toUpperCase() : "";

    if (code && /^[0-9A-Z]+$/.test(code) && /\d/.test(code)) {
      if (!codeToRowIndices[code]) {
        codeToRowIndices[code] = [];
        uniqueCodes.push(code);
      }
      codeToRowIndices[code].push(i);
      kCol[i] = [code];
      dataCols[i] = new Array(DATA_HEADERS.length).fill("-");

      // 產生對稱置中且自帶防呆清洗的 SPARKLINE 公式 (參照昨收 Y 欄、最高 W 欄、最低 X 欄、漲跌 T 欄)
      var rNum = i + 2;
      pFormulas[i] = [
        '=IF(AN' + rNum + '="","",IFERROR(SPARKLINE(SPLIT(AN' + rNum + ',","),{"charttype","line";"color",IF(T' + rNum + '>0,"#D32F2F",IF(T' + rNum + '<0,"#388E3C","#757575"));"linewidth",1.5;"ymin",Y' + rNum + '-MAX(ABS(W' + rNum + '-Y' + rNum + '),ABS(X' + rNum + '-Y' + rNum + '),Y' + rNum + '*0.005);"ymax",Y' + rNum + '+MAX(ABS(W' + rNum + '-Y' + rNum + '),ABS(X' + rNum + '-Y' + rNum + '),Y' + rNum + '*0.005)}),IFERROR(SPARKLINE(SPLIT(AN' + rNum + ',","),{"charttype","line";"color",IF(T' + rNum + '>0,"#D32F2F",IF(T' + rNum + '<0,"#388E3C","#757575"));"linewidth",1.5}),"-")))'
      ];
    } else {
      kCol[i] = [""];
      dataCols[i] = new Array(DATA_HEADERS.length).fill("");
      pFormulas[i] = [""];
    }
  }

  // 3. 發送平行 HTTP 請求抓取個股最新數據
  var requests = uniqueCodes.map(function(c) {
    return {
      url: "https://wantrich.chinatimes.com/api/stock_rt/" + encodeURIComponent(c),
      method: "get",
      muteHttpExceptions: true
    };
  });

  var responses = [];
  try {
    responses = UrlFetchApp.fetchAll(requests);
  } catch (err) {
    Logger.log("UrlFetchApp.fetchAll 失敗: " + err.message);
    return;
  }

  var updateTime = Utilities.formatDate(now, "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
  var parsedStockDataMap = {};

  for (var j = 0; j < responses.length; j++) {
    var sCode = uniqueCodes[j];
    var res = responses[j];
    var indices = codeToRowIndices[sCode];

    if (res.getResponseCode() === 200) {
      try {
        var d = JSON.parse(res.getContentText());
        parsedStockDataMap[sCode] = d;

        var curPrice = (d.Price !== undefined && d.Price !== null) ? d.Price : null;
        var diff = (d.HighLow !== undefined && d.HighLow !== null) ? d.HighLow : null;
        var rateDecimal = (d.HighLowRate !== undefined && d.HighLowRate !== null && !isNaN(d.HighLowRate))
          ? Number((parseFloat(d.HighLowRate) / 100).toFixed(4))
          : "";
        var refPrice = (d.RefPrice !== undefined && d.RefPrice !== null) ? d.RefPrice : curPrice;
        var totalValYi = d.TotalValue ? Number((d.TotalValue / 100000000).toFixed(2)) : "";

        // 解析分時走勢點位 (純數值陣列，開頭不加任何單引號)
        var trendPoints = [];
        if (d.DataPrice && Array.isArray(d.DataPrice)) {
          for (var p = 0; p < d.DataPrice.length; p++) {
            var pt = d.DataPrice[p];
            if (pt && pt.length >= 2) {
              var pNum = parseFloat(String(pt[1]).replace(/,/g, ""));
              if (!isNaN(pNum) && pNum > 0) {
                trendPoints.push(pNum);
              }
            }
          }
        }
        if (trendPoints.length === 1) trendPoints.push(trendPoints[0]);
        var trendStr = trendPoints.join(","); // 以逗號連接純數字字串

        // 外盤比率 = 外盤量 / (外盤量 + 內盤量)
        var askVol = parseFloat(d.tradeVolumeAtAsk) || 0;
        var bidVol = parseFloat(d.tradeVolumeAtBid) || 0;
        var outerRatio = (askVol + bidVol) > 0 ? ((askVol / (askVol + bidVol)) * 100).toFixed(1) + "%" : "-";

        var formatOrders = function(arr) {
          if (!arr || !Array.isArray(arr) || arr.length === 0) return "-";
          return arr.slice(0, 5).map(function(item) {
            return (item.Price || item.price || item[0] || "-") + "/" + (item.Volume || item.volume || item[1] || "-");
          }).join(" | ");
        };

        // 解析資料時間 (API 欄位為 NowDate，例如 "2026-10-16T09:07:11.333+08:00")，統一寫為 MM/dd HH:mm
        var dataTime = "-";
        if (d.NowDate) {
          try {
            dataTime = Utilities.formatDate(new Date(d.NowDate), "Asia/Taipei", "MM/dd HH:mm");
          } catch (eTime) {
            var mTime = String(d.NowDate).match(/\d{4}-(\d{2})-(\d{2})T(\d{2}:\d{2})/);
            dataTime = mTime ? (mTime[1] + "/" + mTime[2] + " " + mTime[3]) : String(d.NowDate);
          }
        } else if (d.Time) {
          dataTime = d.Time;
        } else if (d.DataPrice && d.DataPrice.length > 0 && d.DataPrice[d.DataPrice.length - 1][0]) {
          var lastPtRaw = d.DataPrice[d.DataPrice.length - 1][0];
          var lastPtDt = new Date(lastPtRaw);
          if (!isNaN(lastPtDt.getTime())) {
            dataTime = Utilities.formatDate(lastPtDt, "Asia/Taipei", "MM/dd HH:mm");
          } else {
            var mPtTime = String(lastPtRaw).match(/T?(\d{2}:\d{2})/);
            dataTime = mPtTime ? mPtTime[1] : String(lastPtRaw);
          }
        }

        var rowData = [
          updateTime,
          "", // P 欄走勢圖由 pFormulas 寫入
          dataTime,
          d.Mode || "上市",
          curPrice !== null ? curPrice : "-",
          diff !== null ? diff : "-",
          rateDecimal !== "" ? rateDecimal : "-",
          d.OpenPrice || "-",
          d.HighPrice || "-",
          d.LowPrice || "-",
          refPrice !== null ? refPrice : "-",
          d.AvgPrice || "-",
          d.Amplitude ? (d.Amplitude + "%") : "-",
          d.TotalVolume ? (d.TotalVolume / 1000).toFixed(0) : "-",
          totalValYi,
          d.tradeVolumeAtAsk ? (d.tradeVolumeAtAsk / 1000).toFixed(0) : "-",
          d.tradeVolumeAtBid ? (d.tradeVolumeAtBid / 1000).toFixed(0) : "-",
          outerRatio,
          d.HighPriceLimit || "-",
          d.LowPriceLimit || "-",
          formatOrders(d.BestBids),
          formatOrders(d.BestAsks),
          d.BidsAsksDiff || "-",
          d.BidsAsksRatio || "-",
          d.isClose ? "收盤" : (d.isOpen ? "開盤" : "盤前"),
          trendStr
        ];

        for (var k = 0; k < indices.length; k++) {
          dataCols[indices[k]] = rowData;
          fetchOk[indices[k]] = true;
        }
      } catch (parseErr) {
        Logger.log("解析個股 " + sCode + " 失敗: " + parseErr.message);
      }
    }
  }

  // 3.5 這次抓取失敗/逾時的股票列 (fetchOk 仍是 false)：用上一分鐘的舊報價 fallback 回填，
  //     不要讓它被預設的 "-" 蓋掉，避免單一分鐘的 API 抖動造成「今日損益」曲線假性驟降又彈回。
  //     (只在「有舊值可用」時才回填；第一次抓取、舊值本來就是空的股票維持原本的 "-")
  for (var fi = 0; fi < rowCount; fi++) {
    if (kCol[fi] && kCol[fi][0] !== "" && !fetchOk[fi]) {
      var prevO = prevOCol[fi] ? prevOCol[fi][0] : "";
      if (prevO !== "" && prevO !== undefined && prevO !== null) {
        dataCols[fi] = [prevO, ""].concat(prevQANCols[fi]);
      }
    }
  }

  // 4. 整批寫入 K 欄股號
  var kRange = sheet.getRange(2, 11, rowCount, 1);
  kRange.setNumberFormat("@");
  kRange.setValues(kCol);

  // 5. 寫入 O 欄與 Q~AN 欄數據
  var leftPart = dataCols.map(function(r) { return [r[0]]; });
  var rightPart = dataCols.map(function(r) { return r.slice(2); });
  sheet.getRange(2, 15, rowCount, 1).setValues(leftPart);
  sheet.getRange(2, 17, rowCount, DATA_HEADERS.length - 2).setValues(rightPart);

  // 6. 強制整批更新 P 欄 SPARKLINE 公式 (徹底刷新舊版損毀公式)
  sheet.getRange(2, 16, rowCount, 1).setFormulas(pFormulas);

  // 6.5 把各錢袋「持股」分頁 I 欄 (原本放走勢圖) 改寫成每一檔的「當日損益」
  //     (list 報價共用一份，但每個錢袋的持股/股數不同，所以逐一處理)
  Object.keys(POCKETS).forEach(function (pk) {
    try {
      updateHoldingsTodayPnlColumn_(ss, pk);
    } catch (errTodayCol) {
      Logger.log("持股 I 欄今日損益寫入失敗 (" + POCKETS[pk].label + "): " + errTodayCol.message);
    }
  });

  // 7. 同步更新大盤分頁與個股走勢大圖表
  try {
    updateMarketIndexSheet();
  } catch (errMarket) {
    Logger.log("大盤更新失敗: " + errMarket.message);
  }

  try {
    updateSelectedStockChart(parsedStockDataMap);
  } catch (errChart) {
    Logger.log("個股大圖表更新失敗: " + errChart.message);
  }

  // 8. 記錄各錢袋「今日損益」日內快照 (供網頁/小工具畫出當天的損益變化曲線)
  Object.keys(POCKETS).forEach(function (pk) {
    try {
      recordIntradaySnapshot_(false, pk);
    } catch (errSnap) {
      Logger.log("今日損益快照失敗 (" + POCKETS[pk].label + "): " + errSnap.message);
    }
  });

  Logger.log("✅ 清單數據、P欄走勢圖與個股大圖表已成功同步刷新 (" + updateTime + ")");
}

/**
 * 【今日損益計算核心】找出某個錢袋「今天買進、目前仍持有」的股數與均價 (依股號彙總)。
 * 用途：今天才買進的股數，今日損益要用「現價 － 今天買進均價」算，不能跟之前就持有的股數
 * 一樣用「現價 － 昨收」算 ─ 否則會把「買進之前、股價早就發生的漲跌」也誤算成你今天的損益
 * (例如大跌後才低價買進，用「現價-昨收」會顯示一買就大賠，但其實是賺的)。
 * 回傳：{ 股號: { shares: 今天買進且尚未賣出的股數, cost: 對應的總成本(含買手續費) } }
 */
function getTodayBuysByCode_(pocketKey, todayKeyStr, preloadedLots) {
  var map = {};
  try {
    var lots = Array.isArray(preloadedLots) ? preloadedLots : readTradeLots_(pocketKey);
    lots.forEach(function (l) {
      if (l.buy === todayKeyStr && !l.sell && l.shares > 0) {
        if (!map[l.code]) map[l.code] = { shares: 0, cost: 0 };
        map[l.code].shares += l.shares;
        map[l.code].cost += l.cost;
      }
    });
  } catch (e) {}
  return map;
}

/**
 * 純函式 (s19 §3)：依入出清單批次計算每檔股票「尚未賣出（無賣日且股數 > 0）」之最晚買進日 (yyyy/MM/dd)
 */
function computeLastBuyDateByCode_(lots) {
  var map = {};
  if (!Array.isArray(lots)) return map;
  for (var i = 0; i < lots.length; i++) {
    var l = lots[i];
    if (!l || l.sell) continue;
    if (!(typeof l.shares === "number" && l.shares > 0)) continue;
    var code = normalizeCode_(l.code || "");
    var buy = equityDateKey_(l.buy);
    if (!code || !/^\d{4}\/\d{2}\/\d{2}$/.test(buy)) continue;
    if (!map[code] || buy > map[code]) {
      map[code] = buy;
    }
  }
  return map;
}

/**
 * 計算單一檔股票的今日損益：目前庫存股數拆成「今天買進」與「之前就持有」兩部分分別計算，
 * 今天買進的部分用「現價－今天買進均價」，之前持有的部分用「現價－昨收 (hlNum)」。
 * boughtToday 是 getTodayBuysByCode_() 回傳物件裡對應這檔股票的值，沒有今天買進紀錄就傳 null/undefined。
 */
function computeTodayPnlForStock_(sharesNum, hlNum, priceNum, boughtToday) {
  if (boughtToday && boughtToday.shares > 0) {
    var sharesToday = Math.min(boughtToday.shares, sharesNum); // 防呆：避免跟持股分頁的庫存對不上時超出
    var sharesCarry = sharesNum - sharesToday;
    var avgBuyToday = boughtToday.cost / boughtToday.shares;
    if (priceNum) {
      return sharesCarry * CONFIG.SHARES_UNIT * hlNum + sharesToday * CONFIG.SHARES_UNIT * (priceNum - avgBuyToday);
    }
  }
  return sharesNum * CONFIG.SHARES_UNIT * hlNum;
}

/**
 * 把「持股」分頁 I 欄 (原本放走勢圖 SPARKLINE) 改成寫入每一檔的「當日損益」。
 * 算法跟網頁/小工具上個股卡片顯示的今日損益完全一樣 (見 computeTodayPnlForStock_)。
 * - 正值紅字、負值綠字 (跟全專案的漲跌配色一致：紅漲綠跌)
 * - 找不到報價或股數為 0 的列留空，不寫 0，避免跟「今天真的賺賠 0 元」混淆
 */
function updateHoldingsTodayPnlColumn_(ss, pocketKey) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  var pk = pocketCfg_(pocketKey);
  var listSheet = ss.getSheetByName(CONFIG.LIST_SHEET_NAME);
  var chiguSheet = ss.getSheetByName(pk.holdingsSheet);
  if (!listSheet || !chiguSheet || chiguSheet.getLastRow() < 3) return;

  // 1. list 分頁：K 欄股號 ~ T 欄今日漲跌 (K 為第 11 欄，T 為第 20 欄，共 10 欄；S 欄現價、T 欄漲跌)
  var listLastRow = listSheet.getLastRow();
  if (listLastRow < 2) return;
  var listVals = listSheet.getRange(2, 11, listLastRow - 1, 10).getValues();
  var hlMap = {}, priceMap = {};
  listVals.forEach(function (row) {
    var code = normalizeCode_(row[0]); // K 欄：股號
    var price = parseFloat(String(row[8]).replace(/,/g, "")); // S 欄：現價 (K 起算第 9 欄)
    var hl = parseFloat(String(row[9]).replace(/,/g, "")); // T 欄：漲跌 (K 起算第 10 欄)
    if (code && !isNaN(hl)) hlMap[code] = hl;
    if (code && !isNaN(price)) priceMap[code] = price;
  });

  var todayKeyForPnl = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
  var todayBuysByCode = getTodayBuysByCode_(pocketKey, todayKeyForPnl);

  // 2. 持股分頁：A 股號、D 股數，逐列算出今日損益
  var cLastRow = chiguSheet.getLastRow();
  var cData = chiguSheet.getRange(3, 1, cLastRow - 2, 4).getValues(); // A~D
  var out = [], colors = [];
  cData.forEach(function (row) {
    var code = normalizeCode_(row[0]);
    var shares = parseFloat(String(row[3]).replace(/,/g, "")) || 0;
    var hl = hlMap[code];
    if (!code || !shares || hl === undefined) {
      out.push([""]);
      colors.push(["#000000"]);
      return;
    }
    var pnl = computeTodayPnlForStock_(shares, hl, priceMap[code], todayBuysByCode[code]);
    out.push([Math.round(pnl)]);
    colors.push([pnl > 0 ? "#D32F2F" : (pnl < 0 ? "#388E3C" : "#757575")]);
  });

  var rng = chiguSheet.getRange(3, 9, out.length, 1); // I 欄
  rng.setNumberFormat('+#,##0;-#,##0;');
  rng.setValues(out);
  rng.setFontColors(colors);
}

/**
 * 選單手動測試用：立即依目前 list 分頁的報價，重算「持股」I 欄當日損益
 */
function updateHoldingsTodayPnlColumnManual() {
  updateHoldingsTodayPnlColumn_(null, "1");
  SpreadsheetApp.getActiveSpreadsheet().toast("已更新「持股」I 欄當日損益", "完成", 3);
}
function updateHoldingsTodayPnlColumnManual2() {
  updateHoldingsTodayPnlColumn_(null, "2");
  SpreadsheetApp.getActiveSpreadsheet().toast("已更新「持股2」I 欄當日損益", "完成", 3);
}

// ==========================================
// 1.5 今日損益日內曲線 (每分鐘快照，當日 09:00~13:30 走勢)
// ==========================================
var INTRADAY_SHEET_NAME = "日內損益";
var INTRADAY_HEADERS = ["日期", "時間", "今日損益", "今日報酬率"];
var INTRADAY_MAX_ROWS = 400; // 安全上限，一般交易日約 270~280 筆

/**
 * 正規化「日期」儲存格讀回的值為 yyyy/MM/dd。
 * 寫入時雖已將欄位格式設為純文字，但保險起見讀取時仍做防呆轉換
 * (若儲存格曾被 Google Sheets 自動判讀成日期物件，直接用字串比對會永遠對不上)。
 */
function intradayDateKey_(val) {
  if (!val) return "";
  if (val instanceof Date) return Utilities.formatDate(val, "Asia/Taipei", "yyyy/MM/dd");
  var m = String(val).trim().match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
  if (!m) return String(val).trim();
  return m[1] + "/" + ("0" + m[2]).slice(-2) + "/" + ("0" + m[3]).slice(-2);
}

/**
 * 正規化「時間」儲存格讀回的值為 HH:mm。
 */
function intradayTimeKey_(val) {
  if (!val && val !== 0) return "";
  if (val instanceof Date) return Utilities.formatDate(val, "Asia/Taipei", "HH:mm");
  var m = String(val).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return String(val).trim();
  return ("0" + m[1]).slice(-2) + ":" + m[2];
}

/**
 * 只計算「今日損益」總額與報酬率 (不組裝完整 stocks/companies 等資料)，
 * 供日內快照使用，邏輯與 getMobileWatchlistData 的步驟 2~3 保持一致。
 */
function computeTodayPnlOnly_(ss, pocketKey) {
  var pk = pocketCfg_(pocketKey);
  var listSheet = ss.getSheetByName(CONFIG.LIST_SHEET_NAME);
  var rtQuotes = {};
  if (listSheet && listSheet.getLastRow() >= 2) {
    var lRows = listSheet.getLastRow() - 1;
    var lData = listSheet.getRange(2, 11, lRows, 11).getValues(); // K ~ U 欄
    for (var li = 0; li < lData.length; li++) {
      var rawK = lData[li][0];
      var rawL = lData[li][1];
      var codeKey = normalizeCode_(rawK || rawL || "");
      if (!codeKey) continue;
      var hlVal = parseFloat(String(lData[li][9]).replace(/,/g, "")); // T 欄漲跌
      var pxVal = parseFloat(String(lData[li][8]).replace(/,/g, "")); // S 欄現價
      rtQuotes[codeKey] = { hlNum: !isNaN(hlVal) ? hlVal : null, priceNum: !isNaN(pxVal) ? pxVal : null };
    }
  }

  var todayKeyForPnl = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
  var todayBuysByCode = getTodayBuysByCode_(pocketKey, todayKeyForPnl);

  var chiguSheet = ss.getSheetByName(pk.holdingsSheet);
  var totalCostSum = 0, totalUnrealizedSum = 0, totalTodayPnl = 0, todayQuoteMissing = 0;
  if (chiguSheet && chiguSheet.getLastRow() >= 3) {
    var cData = chiguSheet.getRange(3, 1, chiguSheet.getLastRow() - 2, 12).getValues();
    for (var ci = 0; ci < cData.length; ci++) {
      var cRow = cData[ci];
      var sCode = normalizeCode_(cRow[0] || "");
      var sName = String(cRow[1] || "").trim();
      if (!sCode && !sName) continue;

      var costNum = parseFloat(String(cRow[2]).replace(/,/g, "")) || 0;
      var sharesNum = parseFloat(String(cRow[3]).replace(/,/g, "")) || 0;
      var pnlNum = parseFloat(String(cRow[6]).replace(/,/g, "")) || 0;

      totalCostSum += costNum;
      totalUnrealizedSum += pnlNum;

      var quote = rtQuotes[sCode] || {};
      if (quote.hlNum !== null && quote.hlNum !== undefined && sharesNum > 0) {
        totalTodayPnl += computeTodayPnlForStock_(sharesNum, quote.hlNum, quote.priceNum, todayBuysByCode[sCode]);
      } else if (sharesNum > 0) {
        todayQuoteMissing++;
      }
    }
  }

  var totalValueSum = totalCostSum + totalUnrealizedSum;
  var prevValue = totalValueSum - totalTodayPnl;
  var todayRateTotal = prevValue > 0 ? totalTodayPnl / prevValue * 100 : 0;

  return {
    totalTodayPnl: totalTodayPnl,
    totalValueSum: totalValueSum,
    todayRateTotal: todayRateTotal,
    todayQuoteMissing: todayQuoteMissing
  };
}

/**
 * 寫入一筆「今日損益」日內快照 (每分鐘觸發器會自動呼叫)。
 * 換日時會自動清空前一天的資料列，讓曲線只呈現「今天」。
 * forceIgnoreTimeWindow: true 時忽略 08:58~14:00 時間窗限制，供選單手動測試用。
 */
function recordIntradaySnapshot_(forceIgnoreTimeWindow, pocketKey) {
  var pk = pocketCfg_(pocketKey);
  var now = new Date();
  if (!forceIgnoreTimeWindow) {
    var timeNum = parseInt(Utilities.formatDate(now, "Asia/Taipei", "HHmm"), 10);
    if (timeNum < 858 || timeNum > 1400) return; // 非盤中附近時段，不記錄，避免曲線混入雜訊
  }
  // 同樣改用行事曆判斷 (見 updateStockWatchlist 內的說明)，不再被即時 API 誤判的「休市」擋住
  if (!isTradingDay_(now)) return;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  // 該錢袋的「持股」分頁還沒建立，視為這個錢袋尚未啟用，不自動建立日內損益分頁造成分頁雜亂
  if (!ss.getSheetByName(pk.holdingsSheet)) return;
  var sheet = ss.getSheetByName(pk.intradaySheet);
  if (!sheet) {
    sheet = ss.insertSheet(pk.intradaySheet);
    sheet.getRange(1, 1, 1, INTRADAY_HEADERS.length).setValues([INTRADAY_HEADERS])
      .setFontWeight("bold").setBackground("#EFEFEF");
    sheet.setFrozenRows(1);
    // A、B 欄 (日期、時間) 預先設為純文字格式，避免 Google Sheets 自動把
    // "2026/11/3"、"09:05" 這類字串判讀成日期/時間物件，導致下次字串比對永遠對不上
    // (進而誤判「換日」把整張表清空，表現起來就像每次只剩一筆資料)。
    sheet.getRange(1, 1, 500, 2).setNumberFormat("@");
  }

  var todayKey = Utilities.formatDate(now, "Asia/Taipei", "yyyy/MM/dd");
  var timeKey = Utilities.formatDate(now, "Asia/Taipei", "HH:mm");

  var lastRow = sheet.getLastRow();
  // 換日：清空舊資料列 (只留表頭)，讓曲線只顯示「今天」
  if (lastRow >= 2) {
    var firstDataDate = intradayDateKey_(sheet.getRange(2, 1).getValue());
    if (firstDataDate !== todayKey) {
      sheet.getRange(2, 1, lastRow - 1, INTRADAY_HEADERS.length).clearContent();
      lastRow = 1;
    }
  }

  var snap = computeTodayPnlOnly_(ss, pocketKey);
  var pnlVal = Math.round(snap.totalTodayPnl);
  var rateVal = Number(snap.todayRateTotal.toFixed(3));

  // 同一分鐘內重複觸發 (例如手動更新剛好撞上每分鐘排程) 時覆寫最後一列，避免重複點
  if (lastRow >= 2) {
    var lastRowVals = sheet.getRange(lastRow, 1, 1, 2).getValues()[0];
    if (intradayDateKey_(lastRowVals[0]) === todayKey && intradayTimeKey_(lastRowVals[1]) === timeKey) {
      sheet.getRange(lastRow, 3, 1, 2).setValues([[pnlVal, rateVal]]);
      return;
    }
  }

  var writeRow = Math.max(lastRow + 1, 2);
  sheet.getRange(writeRow, 1, 1, 2).setNumberFormat("@"); // 新列同樣強制純文字
  sheet.getRange(writeRow, 1, 1, 4).setValues([[todayKey, timeKey, pnlVal, rateVal]]);

  // 安全上限：避免極端情況下無止盡增長
  if (writeRow - 1 > INTRADAY_MAX_ROWS) {
    sheet.deleteRow(2);
  }
}

/**
 * 選單手動測試用：忽略時間窗限制，立即寫入一筆快照
 */
function recordIntradaySnapshotManual() {
  recordIntradaySnapshot_(true, "1");
  SpreadsheetApp.getActiveSpreadsheet().toast("已記錄一筆今日損益快照", "完成", 3);
}
function recordIntradaySnapshotManual2() {
  recordIntradaySnapshot_(true, "2");
  SpreadsheetApp.getActiveSpreadsheet().toast("已記錄一筆錢袋2今日損益快照", "完成", 3);
}

/**
 * 讀取「今天」的日內損益快照陣列，供網頁/小工具畫出當天變化曲線
 */
function readIntradayPnl_(ss, pocketKey) {
  var pk = pocketCfg_(pocketKey);
  var sheet = ss.getSheetByName(pk.intradaySheet);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var todayKey = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
  var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    if (intradayDateKey_(vals[i][0]) !== todayKey) continue;
    var pnl = Number(vals[i][2]);
    var rate = Number(vals[i][3]);
    out.push({ t: intradayTimeKey_(vals[i][1]), pnl: isNaN(pnl) ? 0 : pnl, rate: isNaN(rate) ? 0 : rate });
  }
  // 防呆：一律依時間排序後回傳，避免分頁內萬一出現順序錯亂的殘留列時，曲線跟著畫歪
  out.sort(function(a, b) { return a.t < b.t ? -1 : (a.t > b.t ? 1 : 0); });
  return out;
}

/**
 * 繪製「個股走勢」專屬分頁大圖表入口 (委派給 renderStockDetailChart)
 */
function updateSelectedStockChart(cachedMap) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var chartSheet = ss.getSheetByName(CONFIG.CHART_SHEET_NAME);
  if (!chartSheet) return;

  var b1Val = chartSheet.getRange("B1").getValue();
  if (!b1Val) return;

  var m = String(b1Val).match(/[0-9A-Z]{4,6}/i);
  var code = m ? m[0].toUpperCase() : String(b1Val).trim().toUpperCase();
  var cached = (cachedMap && cachedMap[code]) ? cachedMap[code] : null;
  renderStockDetailChart(b1Val, cached);
}

// ==========================================
// 2. 互動式個股大圖表 (個股走勢 分頁)
// ==========================================
function setupStockChartSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var chartSheet = ss.getSheetByName(CONFIG.CHART_SHEET_NAME);
  if (!chartSheet) {
    chartSheet = ss.insertSheet(CONFIG.CHART_SHEET_NAME);
  }

  // 1. 設定 A1 / B1 (選擇股號)
  chartSheet.getRange("A1").setValue("選擇股號：").setFontWeight("bold");
  var b1Cell = chartSheet.getRange("B1");
  b1Cell.setNumberFormat("@");

  // 2. 設定 A2 / B2 (點擊立即更新按鈕)
  chartSheet.getRange("A2").setValue("手動更新：").setFontWeight("bold");
  var b2Cell = chartSheet.getRange("B2");
  b2Cell.setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  b2Cell.setValue(false);

  // 3. 讀取 list 產生「股名(股號)」下拉選單
  var listSheet = ss.getSheetByName(CONFIG.LIST_SHEET_NAME);
  var displayOptions = [];
  var defaultSelected = "2330";

  if (listSheet) {
    var lastRow = Math.max(listSheet.getLastRow(), 2);
    var codes = listSheet.getRange("L2:L" + lastRow).getValues();
    var names = listSheet.getRange(CONFIG.STOCK_NAME_COL + "2:" + CONFIG.STOCK_NAME_COL + lastRow).getValues();

    for (var i = 0; i < codes.length; i++) {
      var c = String(codes[i][0]).trim().toUpperCase();
      if (!c || !(/^[0-9A-Z]+$/.test(c) && /\d/.test(c))) continue;

      var n = names[i] ? String(names[i][0]).trim() : "";
      if (!n) {
        var kVal = String(listSheet.getRange(i + 2, 11).getValue()).trim();
        var aVal = String(listSheet.getRange(i + 2, 1).getValue()).trim();
        if (/[\u4e00-\u9fa5]/.test(kVal)) n = kVal;
        else if (/[\u4e00-\u9fa5]/.test(aVal)) n = aVal;
      }

      var label = n ? (n + "(" + c + ")") : c;
      if (displayOptions.indexOf(label) === -1) displayOptions.push(label);
    }
  }

  if (displayOptions.length > 0) {
    defaultSelected = displayOptions[0];
    b1Cell.clearDataValidations();
    var rule = SpreadsheetApp.newDataValidation()
      .requireValueInList(displayOptions, true)
      .setAllowInvalid(true)
      .build();
    b1Cell.setDataValidation(rule);
  }

  b1Cell.setValue(defaultSelected).setFontWeight("bold").setBackground("#FFF2CC");

  // 4. 表頭設定
  var tableHeaders = ["時間", "成交價", "平盤參考線", "成交張數"];
  chartSheet.getRange(4, 1, 1, 4).setValues([tableHeaders]).setFontWeight("bold").setBackground("#EFEFEF");

  // 5. 註冊觸發器並首次渲染
  createEditTrigger();
  renderStockDetailChart(defaultSelected);
  Logger.log("個股走勢分頁建置完成！");
}
/**
 * 繪製個股大圖表 (支援 cachedData 快取複用，實現 0 額外 Request)
 * @param {string} stockSelection - 股名(股號) 字串，例如 "台積電(2330)" 或 "2330"
 * @param {Object} [cachedData] - 可選。若排程已抓取過該股 JSON，直接傳入複用，免發 Request
 */
function renderStockDetailChart(stockSelection, cachedData) {
  if (!stockSelection) return;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var chartSheet = ss.getSheetByName(CONFIG.CHART_SHEET_NAME);
  if (!chartSheet) return;

  var rawStr = String(stockSelection).trim();
  var match = rawStr.match(/[0-9A-Z]{4,6}/i);
  var code = match ? match[0].toUpperCase() : rawStr.toUpperCase();

  var d = cachedData;

  // 1. 若未傳入快取資料 (例如手動切換選單或點擊 B2)，發出 1 次 Request 抓取即時 API
  if (!d) {
    var url = "https://wantrich.chinatimes.com/api/stock_rt/" + encodeURIComponent(code);
    var response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (response.getResponseCode() !== 200) return;
    try {
      d = JSON.parse(response.getContentText());
    } catch (e) {
      Logger.log("JSON 解析失敗: " + e.message);
      return;
    }
  }

  if (!d) return;

  var refPrice = parseFloat(String(d.RefPrice || d.Price || 0).replace(/,/g, "")) || 0;
  var highLow = parseFloat(String(d.HighLow || 0).replace(/,/g, "")) || 0;
  var isUp = highLow > 0;
  var themeColor = isUp ? "#D32F2F" : (highLow < 0 ? "#388E3C" : "#757575");

  // 2. 更新 C1:J1 頂部行情摘要
  var summary = [
    [
      "現價: " + (d.Price || "-"),
      "漲跌: " + (d.HighLow || "-"),
      "幅度: " + (d.HighLowRate ? d.HighLowRate + "%" : "-"),
      "開盤: " + (d.OpenPrice || "-"),
      "最高: " + (d.HighPrice || "-"),
      "最低: " + (d.LowPrice || "-"),
      "昨收: " + refPrice,
      "成交量: " + (d.TotalVolume ? Math.round(d.TotalVolume / 1000).toLocaleString() : "-") + " 張"
    ]
  ];
  chartSheet.getRange("C1:J1").setValues(summary).setFontWeight("bold");

  // 3. 解析 DataPrice 展開為每分鐘明細 (時間、成交價、昨收平盤、成交量)
  var rows = [];
  var allPrices = [];
  var allVols = [];

  if (d.DataPrice && Array.isArray(d.DataPrice)) {
    for (var i = 0; i < d.DataPrice.length; i++) {
      var pt = d.DataPrice[i];
      if (!pt || pt.length < 2) continue;

      var rawPrice = parseFloat(String(pt[1]).replace(/,/g, ""));
      var vol = pt.length > 2 ? parseFloat(String(pt[2]).replace(/,/g, "")) : 0;
      if (isNaN(rawPrice) || rawPrice <= 0) continue;

      var timeStr = "";
      try {
        var dt = new Date(pt[0]);
        timeStr = Utilities.formatDate(dt, "Asia/Taipei", "HH:mm");
      } catch (e) {
        timeStr = String(pt[0]);
      }

      // 略過開盤前 0 量試撮點
      if (i === 0 && vol === 0 && d.DataPrice.length > 1) continue;

      rows.push([timeStr, rawPrice, refPrice, vol]);
      allPrices.push(rawPrice);
      allVols.push(vol);
    }
  }

  // 清空舊數據並寫入新明細 (A5:D)
  var maxClearRow = Math.max(chartSheet.getLastRow(), 5);
  chartSheet.getRange("A5:D" + maxClearRow).clearContent();

  if (rows.length > 0) {
    chartSheet.getRange(5, 1, rows.length, 4).setValues(rows);

    // 4. 計算平盤對稱 Y 軸邊界
    var highPrice = parseFloat(String(d.HighPrice || 0).replace(/,/g, "")) || Math.max.apply(null, allPrices);
    var lowPrice = parseFloat(String(d.LowPrice || 0).replace(/,/g, "")) || Math.min.apply(null, allPrices);
    var maxDiff = Math.max(Math.abs(highPrice - refPrice), Math.abs(lowPrice - refPrice));
    var buffer = Math.max(maxDiff * 1.15, refPrice * 0.008);
    var chartMin = Number((refPrice - buffer).toFixed(2));
    var chartMax = Number((refPrice + buffer).toFixed(2));

    // 成交量次 Y 軸高度比例控制
    var maxVol = Math.max.apply(null, allVols);
    if (!maxVol || maxVol <= 0) maxVol = 10;
    var volAxisMax = Math.ceil(maxVol * 3.5);

    // 更新 (或首次建立) 雙軸量價大圖表，位置固定於 F4
    var chartRange = chartSheet.getRange(4, 1, rows.length + 1, 4);
    upsertComboChart_(chartSheet, chartRange, 4, 6, {
      title: rawStr + " 當日盤中即時走勢與每分鐘成交量圖",
      width: 860,
      height: 460,
      useFirstColumnAsDomain: true,
      legend: { position: "top" },
      hAxis: { title: "時間", showTextEvery: 30 },
      vAxes: {
        0: { title: "價格 (元)", viewWindow: { min: chartMin, max: chartMax } },
        1: { title: "成交張數", viewWindow: { min: 0, max: volAxisMax }, gridlines: { count: 0 } }
      },
      series: {
        0: { type: "line", targetAxisIndex: 0, color: themeColor, lineWidth: 2, labelInLegend: "成交價" },
        1: { type: "line", targetAxisIndex: 0, color: "#9E9E9E", lineWidth: 1.2, lineDashStyle: [4, 4], labelInLegend: "昨收平盤線" },
        2: { type: "bars", targetAxisIndex: 1, color: "#90CAF9", labelInLegend: "成交張數(分)" }
      }
    });
  } else {
    removeChartAt_(chartSheet, 4, 6);
  }
}

// ==========================================
// 3. 上市與上櫃大盤走勢 (大盤走勢 分頁)
// ==========================================
function setupMarketIndexSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(CONFIG.MARKET_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.MARKET_SHEET_NAME);
  } else {
    sheet.clearContents();
    var charts = sheet.getCharts();
    for (var c = 0; c < charts.length; c++) sheet.removeChart(charts[c]);
  }

  // 1. 頂部右上角控制鈕
  sheet.getRange("K1").setValue("更新時間：").setFontWeight("bold");
  sheet.getRange("M1").setValue("🔄 點擊刷新：").setFontWeight("bold");
  var btn = sheet.getRange("N1");
  btn.setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  btn.setValue(false);

  // 2. 上市加權指數 (A~D 欄)
  sheet.getRange("A1:D1").merge().setValue("【加權指數 (上市 IX0001)】")
    .setFontSize(12).setFontWeight("bold").setBackground("#D9E1F2").setHorizontalAlignment("center");
  sheet.getRange("A4:D4").setValues([["時間", "加權點數", "昨收平盤", "單分量能"]])
    .setFontWeight("bold").setBackground("#F2F2F2");

  // 3. 上櫃櫃買指數 (F~I 欄)
  sheet.getRange("F1:I1").merge().setValue("【櫃買指數 (上櫃 IX0043)】")
    .setFontSize(12).setFontWeight("bold").setBackground("#E2EFDA").setHorizontalAlignment("center");
  sheet.getRange("F4:I4").setValues([["時間", "櫃買點數", "昨收平盤", "單分量能"]])
    .setFontWeight("bold").setBackground("#F2F2F2");

  updateMarketIndexSheet();
  Logger.log("大盤走勢分頁建置完成！");
}

/**
 * 盤中同步更新大盤走勢 (上市加權 IX0001 & 上櫃櫃買 IX0043)
 */
function updateMarketIndexSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(CONFIG.MARKET_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.MARKET_SHEET_NAME);
  }

  var now = new Date();
  var timeStr = Utilities.formatDate(now, "Asia/Taipei", "MM/dd HH:mm:ss");
  sheet.getRange("K1").setValue("更新時間：").setFontWeight("bold");
  sheet.getRange("L1").setValue(timeStr).setFontWeight("bold");

  // 1. 同步平行抓取上市 (IX0001)、上櫃 (IX0043) 最新即時走勢，以及臺指選擇權波動率指數 (VIX)
  var requests = [
    {
      url: "https://wantrich.chinatimes.com/api/stock_rt/IX0001",
      method: "get",
      muteHttpExceptions: true
    },
    {
      url: "https://wantrich.chinatimes.com/api/stock_rt/IX0043",
      method: "get",
      muteHttpExceptions: true
    },
    {
      url: "https://mis.taifex.com.tw/futures/api/getQuoteListVIX",
      method: "post",
      contentType: "application/json",
      payload: "{}",
      muteHttpExceptions: true
    }
  ];

  var twseData = null;
  var tpexData = null;
  var vixData = null;

  try {
    var responses = UrlFetchApp.fetchAll(requests);
    if (responses[0] && responses[0].getResponseCode() === 200) {
      twseData = JSON.parse(responses[0].getContentText());
    }
    if (responses[1] && responses[1].getResponseCode() === 200) {
      tpexData = JSON.parse(responses[1].getContentText());
    }
    if (responses[2] && responses[2].getResponseCode() === 200) {
      var vixJson = JSON.parse(responses[2].getContentText());
      var vq = vixJson && vixJson.RtData && vixJson.RtData.QuoteList && vixJson.RtData.QuoteList[0];
      if (vq && vq.CLastPrice) vixData = vq;
    }
  } catch (e) {
    Logger.log("大盤/VIX API 抓取異常: " + e.message);
  }

  // 2. 圖表改由 renderIndexBlock 以 modify() 原地更新，不再整批刪除重建

  // 3. 渲染上市加權指數 (A~D 欄，圖表位於 K4)
  if (twseData && twseData.Price) {
    renderIndexBlock(sheet, twseData, "加權指數 (上市 IX0001)", { start: "A", end: "D" }, "A2:D3", { row: 4, col: 11 });
  }

  // 4. 渲染上櫃櫃買指數 (F~I 欄，圖表位於 K23)
  if (tpexData && tpexData.Price) {
    renderIndexBlock(sheet, tpexData, "櫃買指數 (上櫃 IX0043)", { start: "F", end: "I" }, "F2:I3", { row: 23, col: 11 });
  }

  // 5. 渲染臺指選擇權波動率指數 (K~N 欄，第 2~3 列；K4 以下已被加權指數走勢圖覆蓋，故只放在圖表上方)
  if (vixData) {
    renderVixBlock_(sheet, vixData);
  }
}

/**
 * 臺指選擇權波動率指數 (TAIWAN VIX) 區塊：只佔 K2:N3 兩列 (K4 開始已是加權指數走勢圖的浮動圖表範圍)
 */
function renderVixBlock_(sheet, q) {
  var last = parseFloat(q.CLastPrice) || 0;
  var ref = parseFloat(q.CRefPrice) || 0;
  var diff = parseFloat(q.CDiff);
  if (isNaN(diff)) diff = last - ref;
  var diffRateNum = parseFloat(q.CDiffRate); // API 回傳為小數 (0.0448 = 4.48%)
  var diffRateText = !isNaN(diffRateNum) ? (diffRateNum > 0 ? "+" : "") + (diffRateNum * 100).toFixed(2) + "%" : "-";

  sheet.getRange("K2:N2").merge().setValue("【臺指選擇權波動率指數 (VIX)】")
    .setFontSize(12).setFontWeight("bold").setBackground("#FCE4D6").setHorizontalAlignment("center");
  sheet.getRange("K3:N3").setValues([[
    "現值: " + (q.CLastPrice || "-"),
    "漲跌: " + (diff > 0 ? "+" : "") + diff.toFixed(2),
    "幅度: " + diffRateText,
    "昨收: " + (q.CRefPrice || "-")
  ]]).setFontWeight("bold");
}

/**
 * 獨立大盤區塊渲染器 (專屬直欄寫入，不互相覆蓋)
 */
function renderIndexBlock(sheet, d, title, colConfig, summaryRangeA1, chartPos) {
  var refPrice = parseFloat(String(d.RefPrice || d.Price || 0).replace(/,/g, "")) || 0;
  var highLow = parseFloat(String(d.HighLow || 0).replace(/,/g, "")) || 0;
  var isUp = highLow > 0;
  var themeColor = isUp ? "#D32F2F" : (highLow < 0 ? "#388E3C" : "#757575");
  var totalValYi = d.TotalValue ? (d.TotalValue / 100000000).toFixed(2) : "-";

  // 寫入 2 列行情摘要 (供手機 Web App 與試算表格直接讀取)
  var summaryRows = [
    ["現點: " + (d.Price || "-"), "漲跌: " + (d.HighLow || "-"), "幅度: " + (d.HighLowRate ? d.HighLowRate + "%" : "-"), "金額: " + totalValYi + "億"],
    ["昨收: " + refPrice, "開盤: " + (d.OpenPrice || "-"), "最高: " + (d.HighPrice || "-"), "最低: " + (d.LowPrice || "-")]
  ];
  sheet.getRange(summaryRangeA1).setValues(summaryRows).setFontWeight("bold");

  // 解析每分鐘點位數據
  var rows = [];
  var allPrices = [];
  var allVols = [];

  if (d.DataPrice && Array.isArray(d.DataPrice)) {
    for (var i = 0; i < d.DataPrice.length; i++) {
      var pt = d.DataPrice[i];
      if (!pt || pt.length < 2) continue;

      var pPrice = parseFloat(String(pt[1]).replace(/,/g, ""));
      var pVol = pt.length > 2 ? parseFloat(String(pt[2]).replace(/,/g, "")) : 0;
      if (isNaN(pPrice) || pPrice <= 0) continue;

      var tStr = "";
      try {
        var dt = new Date(pt[0]);
        tStr = Utilities.formatDate(dt, "Asia/Taipei", "HH:mm");
      } catch(e) {
        tStr = String(pt[0]);
      }

      if (i === 0 && pVol === 0 && d.DataPrice.length > 1) continue;

      rows.push([tStr, pPrice, refPrice, pVol]);
      allPrices.push(pPrice);
      allVols.push(pVol);
    }
  }

  // 清除舊明細數據
  var cStart = colConfig.start;
  var cEnd = colConfig.end;
  sheet.getRange(cStart + "5:" + cEnd + "350").clearContent();

  if (rows.length > 0) {
    sheet.getRange(cStart + "5:" + cEnd + (4 + rows.length)).setValues(rows);

    // 計算價格軸上下限
    var highPrice = parseFloat(String(d.HighPrice || 0).replace(/,/g, "")) || Math.max.apply(null, allPrices);
    var lowPrice = parseFloat(String(d.LowPrice || 0).replace(/,/g, "")) || Math.min.apply(null, allPrices);
    var maxDiff = Math.max(Math.abs(highPrice - refPrice), Math.abs(lowPrice - refPrice));
    var buffer = Math.max(maxDiff * 1.15, refPrice * 0.003);
    var chartMin = Number((refPrice - buffer).toFixed(2));
    var chartMax = Number((refPrice + buffer).toFixed(2));

    var maxVol = Math.max.apply(null, allVols);
    if (!maxVol || maxVol <= 0) maxVol = 10;
    var volAxisMax = Math.ceil(maxVol * 3.5);

    // 更新 (或首次建立) 走勢圖與分時量能 COMBO 圖表
    var chartRange = sheet.getRange(cStart + "4:" + cEnd + (4 + rows.length));
    upsertComboChart_(sheet, chartRange, chartPos.row, chartPos.col, {
      title: title + " 即時走勢與分時量能",
      width: 840,
      height: 390,
      useFirstColumnAsDomain: true,
      legend: { position: "top" },
      hAxis: { title: "時間", showTextEvery: 30 },
      vAxes: {
        0: { title: "指數點位", viewWindow: { min: chartMin, max: chartMax } },
        1: { title: "單分量能", viewWindow: { min: 0, max: volAxisMax }, gridlines: { count: 0 } }
      },
      series: {
        0: { type: "line", targetAxisIndex: 0, color: themeColor, lineWidth: 2, labelInLegend: "指數點位" },
        1: { type: "line", targetAxisIndex: 0, color: "#9E9E9E", lineWidth: 1.2, lineDashStyle: [4, 4], labelInLegend: "昨收平盤線" },
        2: { type: "bars", targetAxisIndex: 1, color: "#90CAF9", labelInLegend: "單分量能" }
      }
    });
  } else {
    removeChartAt_(sheet, chartPos.row, chartPos.col);
  }
}


// ==========================================
// 4. 事件觸發與選單中心
// ==========================================
function createEditTrigger() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "handleStockSelectionChange") {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }

  ScriptApp.newTrigger("handleStockSelectionChange")
    .forSpreadsheet(ss)
    .onEdit()
    .create();
}

function handleStockSelectionChange(e) {
  if (!e || !e.range) return;
  var sheet = e.range.getSheet();
  var a1 = e.range.getA1Notation();
  var sheetName = sheet.getName();

  // 個股走勢分頁事件
  if (sheetName === CONFIG.CHART_SHEET_NAME) {
    if (a1 === "B1") {
      renderStockDetailChart(e.range.getValue());
    } else if (a1 === "B2") {
      renderStockDetailChart(sheet.getRange("B1").getValue());
      sheet.getRange("B2").setValue(false);
    }
  }
  // 大盤走勢分頁事件
  else if (sheetName === CONFIG.MARKET_SHEET_NAME) {
    if (a1 === "N1") {
      updateMarketIndexSheet();
      sheet.getRange("N1").setValue(false);
    }
  }
}

// 建立試算表頂部快捷選單
function onOpen() {
  var ui = SpreadsheetApp.getUi();

  var snapshotMenu = ui.createMenu("📈 資產快照")
    .addItem("錢袋1：記錄今日資產快照", "recordEquitySnapshot")
    .addItem("錢袋2：記錄今日資產快照", "recordEquitySnapshot2");

  var maintMenu = ui.createMenu("🔧 歷史資料維護")
    .addItem("【錢袋1】匯入「記錄」歷史到資產曲線", "importEquityFromRecord")
    .addItem("【錢袋1】檢查並修正「記錄」分頁", "fixRecordSheet")
    .addItem("【錢袋1】回推缺漏交易日（僅驗證）", "rebuildMissingRecordsDryRun")
    .addItem("【錢袋1】回推缺漏交易日（寫入記錄）", "rebuildMissingRecordsApply")
    .addItem("【錢袋1】全部重建到「記錄(重建)」", "rebuildAllRecords")
    .addItem("【錢袋1】用「記錄(重建)」覆蓋資產曲線", "importEquityFromRebuild")
    .addItem("【錢袋1】補上資產曲線的櫃買指數", "fillEquityTpex")
    .addItem("【錢袋2】匯入「記錄2」歷史到資產曲線", "importEquityFromRecord2")
    .addItem("【錢袋2】檢查並修正「記錄2」分頁", "fixRecordSheet2")
    .addItem("【錢袋2】回推缺漏交易日（僅驗證）", "rebuildMissingRecordsDryRun2")
    .addItem("【錢袋2】回推缺漏交易日（寫入記錄）", "rebuildMissingRecordsApply2")
    .addItem("【錢袋2】全部重建到「記錄2(重建)」", "rebuildAllRecords2")
    .addItem("【錢袋2】用「記錄2(重建)」覆蓋資產曲線", "importEquityFromRebuild2")
    .addItem("【錢袋2】補上資產曲線的櫃買指數", "fillEquityTpex2");

  var intelMenu = ui.createMenu("📰 情報與籌碼")
    .addItem("檢查每日情報權杖設定", "checkIntelSetup")
    .addItem("更新籌碼財報 (FinMind 三大法人+月營收)", "collectFinMindIntel")
    .addItem("建立籌碼財報每日觸發器", "setupFinMindTriggers")
    .addItem("檢查 FinMind Token 設定", "checkFinMindSetup")
    .addSeparator()
    .addItem("初始化「題材對照」工作表並同步官方產業別", "syncOfficialIndustryToThemeSheet")
    .addItem("立即擷取重大訊息與新聞至「消息原始」", "collectRawNewsManual")
    .addItem("建立每日 06 點 / 19 點消息擷取觸發器", "setupRawNewsTriggers");

  var alertMenu = ui.createMenu("🚨 注意/處置提示")
    .addItem("立即更新注意處置資料", "collectAttentionDisposition")
    .addItem("重新計算風險等級", "recomputeAlertStatus")
    .addItem("測試資料來源 (不寫入)", "testAttentionFetch")
    .addItem("測試歷史回補端點 (不寫入)", "testAttentionBackfill")
    .addItem("回補近 45 天歷史 (可重複執行)", "backfillAttentionDisposition")
    .addItem("建立每日自動更新 (19:00/21:00)", "setupAlertTriggers");

  var diagMenu = ui.createMenu("🩺 技術體檢与回測")
    .addItem("立即執行每日技術體檢 (三立三破)", "runDailyTechnicalDiagnosisManual")
    .addItem("執行三立三破訊號回測 (寫入訊號回測表)", "runSignalBacktestToSheet")
    .addItem("初始化「觀察清單」空白工作表", "setupWatchlistSheet")
    .addItem("建立每日技術體檢觸發器 (15 點)", "setupDiagnosisTriggers")
    .addItem("建立每分鐘報價觸發器", "setupMinuteUpdateTrigger");

  var debugMenu = ui.createMenu("🧪 測試/除錯")
    .addItem("錢袋1：立即記錄今日損益快照", "recordIntradaySnapshotManual")
    .addItem("錢袋2：立即記錄今日損益快照", "recordIntradaySnapshotManual2")
    .addItem("錢袋1：立即更新「持股」I 欄當日損益", "updateHoldingsTodayPnlColumnManual")
    .addItem("錢袋2：立即更新「持股2」I 欄當日損益", "updateHoldingsTodayPnlColumnManual2")
    .addItem("♻️ 清除「今日開盤判斷」快取(修正誤判休市)", "resetMarketOpenStatus");

  ui.createMenu("📈 股票看盤工具")
    .addItem("🔄 立即手動更新 list 個股", "manualUpdateStockWatchlist")
    .addItem("🔄 立即更新全部 (個股清單 + 大盤)", "updateAllManual")
    .addItem("📊 更新大盤走勢 (上市/上櫃)", "updateMarketIndexSheet")
    .addItem("建立每分鐘報價觸發器", "setupMinuteUpdateTrigger")
    .addSeparator()
    .addSubMenu(snapshotMenu)
    .addSubMenu(maintMenu)
    .addSubMenu(intelMenu)
    .addSubMenu(alertMenu)
    .addSubMenu(diagMenu)
    .addSubMenu(debugMenu)
    .addSeparator()
    .addItem("⚙️ 一鍵初始化所有分頁", "setupAllSheets")
    .addToUi();
}

/**
 * 一鍵初始化三個分頁的所有設定與圖表
 * (setupMarketIndexSheet 已更新大盤；個股清單強制更新，不受盤中時段限制)
 */
function setupAllSheets() {
  setupStockChartSheet();
  setupMarketIndexSheet();
  updateStockWatchlist(true);
  Logger.log("🎉 所有分頁與功能已全部初始化完成！");
}

// ==========================================
// 5. 手機專屬 Web App (極速秒開與記憶體快取版)
// ==========================================
/**
 * 網頁應用程式入口 (支援極速快取)
 */
function doGet(e) {
  var givenToken = String((e && e.parameter && e.parameter.token) || "").trim();
  // 每日情報流程專用：只回傳持股代號與名稱，允許 INTEL_TOKEN 或 WEBAPP_TOKEN（不允許 AI_SUMMARY_TOKEN）
  if (e && e.parameter && e.parameter.api === "codes") {
    return (checkIntelToken_(givenToken) || checkWebappToken_(givenToken))
      ? jsonOut_(getIntelCodeList_())
      : jsonOut_({ ok: false, error: "unauthorized" });
  }
  // 階段 3 排程專用唯讀介面：只回傳消息原始、題材對照、持股/觀察代號清單與三立三破檢視，不含任何個人持股金額，允許 AI_SUMMARY_TOKEN / INTEL_TOKEN / WEBAPP_TOKEN
  if (e && e.parameter && e.parameter.api === "stage3_context") {
    return (checkAiSummaryToken_(givenToken) || checkIntelToken_(givenToken) || checkWebappToken_(givenToken))
      ? jsonOut_(getStage3AiContext_(
          parseInt(e.parameter.days, 10) || 3,
          e.parameter.withFollowup === "1",
          e.parameter.statusOnly === "1"
        ))
      : jsonOut_({ ok: false, error: "unauthorized" });
  }
  var isMcpSheet = Boolean(e && e.parameter && (e.parameter.format === "json" || e.parameter.sheet));
  var isApi = Boolean((e && e.parameter && e.parameter.api === "json") || isMcpSheet);
  // R1-7 Fail-closed：WEBAPP_TOKEN 未設定、長度不足 16 或不符時一律拒絕存取
  if (!checkWebappToken_(givenToken)) {
    if (isApi) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: "unauthorized" }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    return HtmlService.createHtmlOutput("<h3 style='font-family:sans-serif'>未授權存取</h3>").setTitle("未授權");
  }

  // 0. google-sheets MCP 介面：?format=json 或 ?sheet=<分頁名稱> (需通過 WEBAPP_TOKEN 驗證)
  if (isMcpSheet) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (e.parameter.sheet) {
      var targetSheet = ss.getSheetByName(e.parameter.sheet);
      if (!targetSheet) return jsonOut_({ ok: false, error: "Sheet not found: " + e.parameter.sheet });
      return jsonOut_({ ok: true, sheet: e.parameter.sheet, data: targetSheet.getDataRange().getDisplayValues() });
    }
    var sheetNames = ss.getSheets().map(function(s) { return s.getName(); });
    return jsonOut_({ ok: true, title: ss.getName(), url: ss.getUrl(), sheets: sheetNames });
  }

  var isForce = e && e.parameter && e.parameter.refresh === "1";
  var pocketParam = (e && e.parameter && e.parameter.pocket) ? String(e.parameter.pocket) : DEFAULT_POCKET_KEY;
  // 1. 若為純 JSON 請求
  if (isApi) {
    var data = getMobileWatchlistData(isForce, e.parameter.scope === "holdings" ? "holdings" : "", pocketParam);
    return ContentService.createTextOutput(JSON.stringify(data))
      .setMimeType(ContentService.MimeType.JSON);
  }
  // 2. 預設回傳極速網頁 (直接命中 Google 記憶體快取，秒開)
  var initialData = getMobileWatchlistData(false, "", pocketParam);
  var html = buildMobileAppHtml(initialData);

  return HtmlService.createHtmlOutput(html)
    .setTitle("即時持股看盤")
    .addMetaTag("viewport", "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * 每日晚上 11 點執行：
 * 1. 抓取「記錄」分頁第一列 (A:K 欄) 當前的計算結果數值
 * 2. 尋找 A 欄日期為當日的列，將第一列數值寫入凍結（保留當日歷史數據）
 * 3. 在下方新增下一列，完整引用/複製第一列的內容（含公式與格式）
 */
function recordDailySnapshot(pocketKey) {
  // 由時間觸發器呼叫時不帶參數：逐一處理每個錢袋，個別失敗不影響其他錢袋
  // 注意：這個「一次處理全部錢袋」的路徑只保留給手動從選單執行用。
  // 真正的每日自動排程改用下面各錢袋「各自獨立」的觸發器 (見 recordDailySnapshotPocket1_/2_ +
  // setupDailyRecordTrigger)，避免錢袋1處理較慢/卡住時，連帶讓錢袋2整個排程一起被跳過或中斷。
  if (pocketKey === undefined) {
    Object.keys(POCKETS).forEach(function (pk2) {
      try { recordDailySnapshot_(pk2); } catch (e) { Logger.log("recordDailySnapshot(" + pk2 + ") 失敗：" + ((e && e.message) || e)); }
    });
    return;
  }
  return recordDailySnapshot_(pocketKey);
}

/**
 * 各錢袋獨立的每日排程進入點：分開成不同的觸發器執行，彼此有各自完整的執行時間額度，
 * 也不會共用同一次外部行情 API 請求節奏，避免其中一個錢袋處理太久/被限流時拖累另一個。
 */
function recordDailySnapshotPocket1_() {
  try { recordDailySnapshot_("1"); } catch (e) { Logger.log("recordDailySnapshotPocket1_ 失敗：" + ((e && e.message) || e)); }
}
function recordDailySnapshotPocket2_() {
  try { recordDailySnapshot_("2"); } catch (e) { Logger.log("recordDailySnapshotPocket2_ 失敗：" + ((e && e.message) || e)); }
}

function recordDailySnapshot_(pocketKey) {
  var pk = pocketCfg_(pocketKey);
  // 今日休市 (週末、國定假日、颱風假) 就不寫入任何快照
  if (!isMarketOpenToday_()) {
    Logger.log("今日休市，不寫入快照。");
    return;
  }

  // 0. 先寫入「資產曲線」每日快照 (與記錄頁互不影響)
  try { recordEquitySnapshot(pocketKey); } catch (eEq) { Logger.log("資產快照失敗 (" + pk.label + "): " + eEq.message); }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(pk.recordSheet) || ss.getSheetByName(pk.recordSheetAlt);
  if (!sheet) {
    // 「記錄」是使用者手動建立、帶即時公式的分頁；新錢袋沒有這份也沒關係，
    // 「資產曲線」(上面那步) 已經是獨立運作、不依賴這份分頁的正式資料來源。
    Logger.log("找不到「" + pk.recordSheet + "」工作表分頁，略過 (資產曲線已於上一步寫入，不受影響)。");
    return;
  }

  // 1. 取得當日台北時間日期 (格式為 yyyy/M/d，例如 2026/10/6)
  var now = new Date();
  var todayKey = Utilities.formatDate(now, "Asia/Taipei", "yyyy/M/d");
  var weekdayNum = parseInt(Utilities.formatDate(now, "Asia/Taipei", "u"), 10); // 1~7 (1:週一, 5:週五, 6:週六, 7:週日)

  // 2. 讀取第一列 A1:K1 的「當前數值」與「範圍」
  var row1Range = sheet.getRange(1, 1, 1, 11);
  var row1Values = row1Range.getValues()[0]; // 包含 A~K 欄各格數值

  // 確保 A 欄記錄的日期為當天
  if (!row1Values[0] || String(row1Values[0]).indexOf("日期") !== -1) {
    row1Values[0] = todayKey;
  }
  // 若 B 欄為星期，自動帶入當日星期數字
  if (!row1Values[1] || isNaN(row1Values[1])) {
    row1Values[1] = weekdayNum;
  }

  // 輔助函式：統一轉換日期格式進行比對
  var parseToDateKey = function(val) {
    if (!val) return "";
    if (val instanceof Date) {
      return Utilities.formatDate(val, "Asia/Taipei", "yyyy/M/d");
    }
    var s = String(val).trim();
    var num = parseFloat(s);
    if (!isNaN(num) && num > 30000 && num < 60000) {
      var d = new Date((num - 25569) * 86400 * 1000);
      return Utilities.formatDate(d, "Asia/Taipei", "yyyy/M/d");
    }
    var m = s.match(/^(\d{4})[./-]0?(\d{1,2})[./-]0?(\d{1,2})/);
    if (m) {
      return m[1] + "/" + m[2] + "/" + m[3];
    }
    return s;
  };

  // 3. 掃描下方歷史資料（從第 2 列開始），比對當日日期
  var lastRow = sheet.getLastRow();
  var targetRow = -1;

  if (lastRow >= 2) {
    var dateColumnVals = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var r = 0; r < dateColumnVals.length; r++) {
      var cellDateKey = parseToDateKey(dateColumnVals[r][0]);
      if (cellDateKey === todayKey) {
        targetRow = r + 2; // 找到當日的列數
        break;
      }
    }
  }

  // 若下方尚未有當日的列，則將寫入列設為最後一列的下一列
  if (targetRow === -1) {
    targetRow = Math.max(lastRow + 1, 2);
  }

  // 4. 將第一列 A~K 欄的「純數值」填入當日列（凍結歷史記錄，不被後續波動影響）
  sheet.getRange(targetRow, 1, 1, 11).setValues([row1Values]);
  Logger.log("已成功將第一列資料寫入第 " + targetRow + " 列 (日期: " + todayKey + ")。");

  // 5. 新增下一列，並將第 1 列的公式與格式完整複製過去供後續引用
  var nextRow = targetRow + 1;
  var nextRowRange = sheet.getRange(nextRow, 1, 1, 11);
  row1Range.copyTo(nextRowRange); // 完整複製第一列的公式與儲存格樣式

  Logger.log("已新增第 " + nextRow + " 列並引用第一列內容。");
}

// ==========================================
// 6. 資產曲線 (每日快照 + 我的報酬 vs 大盤)
// ==========================================
var EQUITY_HEADERS = ["日期", "總成本", "總市值", "未實現損益", "已實現損益", "總累計損益", "今日損益", "加權指數", "櫃買指數", "VIX波動率"];

/**
 * 寫入當日資產快照到「資產曲線」分頁 (同日重複執行會覆寫當日那一列)
 * 由 recordDailySnapshot 於每晚 23:00 自動呼叫，也可從選單手動執行
 */
function recordEquitySnapshot2() { recordEquitySnapshot("2"); }

function recordEquitySnapshot(pocketKey) {
  var pk = pocketCfg_(pocketKey);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(pk.equitySheet);
  if (!sheet) {
    sheet = ss.insertSheet(pk.equitySheet);
    sheet.getRange(1, 1, 1, EQUITY_HEADERS.length).setValues([EQUITY_HEADERS])
      .setFontWeight("bold").setBackground("#EFEFEF");
    sheet.setFrozenRows(1);
  } else {
    // 既有分頁若還沒有 VIX 欄 (J)，補上標題即可，不影響既有歷史列 (舊資料該欄自然留空)
    try {
      if (String(sheet.getRange(1, 10).getValue() || "") !== EQUITY_HEADERS[9]) {
        sheet.getRange(1, 10).setValue(EQUITY_HEADERS[9]).setFontWeight("bold").setBackground("#EFEFEF");
      }
    } catch (eHdr) {}
  }

  // 今日未開市 (週末、國定假日、颱風假)：不寫入，並移除今天可能誤寫入的列
  var todayKeyChk = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
  if (!isMarketOpenToday_()) {
    var lrChk = sheet.getLastRow();
    if (lrChk >= 2) {
      var dChk = sheet.getRange(2, 1, lrChk - 1, 1).getValues();
      for (var x = dChk.length - 1; x >= 0; x--) {
        if (equityDateKey_(dChk[x][0]) === todayKeyChk) sheet.deleteRow(x + 2);
      }
    }
    clearMobileCache_();
    Logger.log("今日 (" + todayKeyChk + ") 未開市，不寫入資產快照。");
    try { SpreadsheetApp.getActiveSpreadsheet().toast("今日未開市，不寫入資產快照", "資產曲線", 5); } catch (eT) {}
    return;
  }

  // 取得最新數據 (解除強制刷新節流鎖，確保拿到當下值)
  CacheService.getScriptCache().remove("MOBILE_DASHBOARD_FORCE_LOCK_" + pk.key);
  var data = getMobileWatchlistData(true, "", pocketKey);
  var n = (data.portfolio && data.portfolio.nums) || null;
  if (!n || !(n.totalCost > 0)) {
    Logger.log("持股資料為空，不寫入資產快照。");
    return;
  }

  var todayKey = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
  var twse = data.market && data.market.twse ? data.market.twse.priceNum : "";
  var tpex = data.market && data.market.tpex ? data.market.tpex.priceNum : "";
  var vixClose = data.market && data.market.vix ? data.market.vix.priceNum : "";

  // 找當日列 (有就覆寫，沒有就新增在最後)，同時找出前一筆的累計損益
  var lastRow = sheet.getLastRow();
  var targetRow = lastRow + 1;
  var prevCum = null;
  if (lastRow >= 2) {
    var hist = sheet.getRange(2, 1, lastRow - 1, 6).getValues();
    for (var i = hist.length - 1; i >= 0; i--) {
      var hk = equityDateKey_(hist[i][0]);
      if (hk === todayKey) { targetRow = i + 2; continue; }
      if (hk && hk < todayKey) {
        var pc = parseFloat(String(hist[i][5]).replace(/[$,\s]/g, ""));
        if (!isNaN(pc)) { prevCum = pc; break; }
      }
    }
  }

  // 當日損益 = 今日累計損益 − 前一筆累計損益 (含當天賣出的實現損益、不受加減碼影響、休市日自然為 0)
  // 第一筆沒有前值時，退回「庫存 × 今日漲跌」
  var todayPnl = prevCum !== null ? n.combined - prevCum : n.today;

  var row = [todayKey, Math.round(n.totalCost), Math.round(n.totalValue), Math.round(n.unrealized),
             Math.round(n.realized), Math.round(n.combined), Math.round(todayPnl), twse || "", tpex || "", vixClose || ""];
  sheet.getRange(targetRow, 1).setNumberFormat("@");
  sheet.getRange(targetRow, 1, 1, row.length).setValues([row]);
  sheet.getRange(targetRow, 2, 1, 6).setNumberFormat("#,##0");
  clearMobileCache_(); // 讓手機頁立即看到新的一筆
  Logger.log("✅ 資產快照已寫入第 " + targetRow + " 列 (" + todayKey + ")");
}

/**
 * 日期正規化為 yyyy/MM/dd
 */
function equityDateKey_(val) {
  if (!val) return "";
  if (val instanceof Date) return Utilities.formatDate(val, "Asia/Taipei", "yyyy/MM/dd");
  var m = String(val).trim().match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
  if (!m) return String(val).trim();
  return m[1] + "/" + ("0" + m[2]).slice(-2) + "/" + ("0" + m[3]).slice(-2);
}

/**
 * 讀取資產曲線歷史 (最多最近 750 個交易日，約 3 年)
 * 回傳 [{d, cost, value, cum, today, ix}]
 */
function readEquityHistory_(ss, pocketKey) {
  var pk = pocketCfg_(pocketKey);
  var sheet = ss.getSheetByName(pk.equitySheet);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var lastRow = sheet.getLastRow();
  var start = Math.max(2, lastRow - 749);
  var vals = sheet.getRange(start, 1, lastRow - start + 1, EQUITY_HEADERS.length).getValues();
  var num = function(v) { var x = parseFloat(String(v).replace(/,/g, "")); return isNaN(x) ? null : x; };
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    var d = equityDateKey_(vals[i][0]);
    var value = num(vals[i][2]);
    if (!d || value === null) continue;
    out.push({ d: d, cost: num(vals[i][1]), value: value, cum: num(vals[i][5]), today: num(vals[i][6]), ix: num(vals[i][7]), ox: num(vals[i][8]), vix: num(vals[i][9]) });
  }
  return out;
}

/**
 * 【一次性匯入】把「記錄」分頁的歷史列轉入「資產曲線」
 * 記錄分頁欄位：A 日期｜B 星期｜C 持股成本｜D 持股市值｜E 未實現損益｜F 未實現%｜
 *               G 已出場成本｜H 已出場金額｜I 已實現損益｜J 已實現%｜K (預設不計入)
 * - 累計損益 = E + I (若 CONFIG.IMPORT_INCLUDE_K 為 true 再加 K)
 * - 當日損益 = 今日累計損益 − 前一筆累計損益 (加減碼不影響，僅反映價格與實現損益變動)
 * - 加權指數收盤價自動向證交所按月補抓
 * - 「資產曲線」已存在的日期不會被覆寫，可重複執行
 */
function importEquityFromRecord2() { importEquityFromRecord(undefined, undefined, "2"); }

function importEquityFromRecord(sourceName, overwrite, pocketKey) {
  var pk = pocketCfg_(pocketKey);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var rec = sourceName ? ss.getSheetByName(sourceName) : (ss.getSheetByName(pk.recordSheet) || ss.getSheetByName(pk.recordSheetAlt));
  if (!rec || rec.getLastRow() < 2) { Logger.log("找不到「" + (sourceName || pk.recordSheet) + "」分頁或沒有歷史資料"); return; }

  var money = function(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") return v;
    var s = String(v).replace(/[$,\s]/g, "");
    var x = parseFloat(s);
    return isNaN(x) ? null : x;
  };

  // 1. 讀取第 2 列以後 (第 1 列是即時公式列，不匯入)
  var vals = rec.getRange(2, 1, rec.getLastRow() - 1, 11).getValues();
  var byDate = {};
  for (var i = 0; i < vals.length; i++) {
    var d = equityDateKey_(vals[i][0]);
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(d)) continue;
    var cost = money(vals[i][2]), value = money(vals[i][3]), unreal = money(vals[i][4]), realized = money(vals[i][8]);
    if (value === null || cost === null) continue;
    if (unreal === null) unreal = value - cost;
    if (realized === null) realized = 0;
    if (CONFIG.IMPORT_INCLUDE_K) realized += (money(vals[i][10]) || 0);
    byDate[d] = { d: d, cost: cost, value: value, unreal: unreal, realized: realized, cum: unreal + realized };
  }
  var dates = Object.keys(byDate).sort();
  if (dates.length === 0) { Logger.log("記錄分頁沒有可匯入的列"); return; }

  // 2. 補抓加權指數歷史收盤 (同時用來判斷哪些日期有開市)
  var eqSheetForDates = ss.getSheetByName(pk.equitySheet);
  var allDatesForIx = dates.slice();
  if (eqSheetForDates && eqSheetForDates.getLastRow() >= 2) {
    eqSheetForDates.getRange(2, 1, eqSheetForDates.getLastRow() - 1, 1).getValues().forEach(function(r0) {
      var k0 = equityDateKey_(r0[0]);
      if (k0) allDatesForIx.push(k0);
    });
  }
  var ixRes = fetchTwseIndexHistory_(allDatesForIx);
  var ixMap = ixRes.map;
  var todayKeyImp = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
  // isTradingDateKey_ 可能回傳 true/false/null (無法確認)。這裡保守處理：
  // 只有「確認未開市」(false) 才排除；無法確認 (null) 時保留既有記錄資料，但另外記錄下來供人工確認。
  var isOpenDate = function(d) { return isTradingDateKey_(d, ixRes, todayKeyImp) !== false; };
  var isUncertainDate = function(d) { return isTradingDateKey_(d, ixRes, todayKeyImp) === null; };

  // 3. 排除未開市日期，再計算當日損益 = 累計損益差額
  var skipped = dates.filter(function(d) { return !isOpenDate(d); });
  var uncertainDates = dates.filter(isUncertainDate);
  dates = dates.filter(isOpenDate);
  for (var j = 0; j < dates.length; j++) {
    var r = byDate[dates[j]];
    r.today = j === 0 ? 0 : r.cum - byDate[dates[j - 1]].cum;
  }

  // 4. 合併：資產曲線既有日期優先保留
  var eq = ss.getSheetByName(pk.equitySheet);
  if (!eq) {
    eq = ss.insertSheet(pk.equitySheet);
    eq.setFrozenRows(1);
  }
  var existing = {};
  if (eq.getLastRow() >= 2) {
    var ev = eq.getRange(2, 1, eq.getLastRow() - 1, EQUITY_HEADERS.length).getValues();
    for (var e = 0; e < ev.length; e++) {
      var ek = equityDateKey_(ev[e][0]);
      if (ek) { ev[e][0] = ek; existing[ek] = ev[e]; }
    }
  }
  var added = 0;
  dates.forEach(function(d) {
    if (existing[d] && !overwrite) {
      if (existing[d][7] === "" && ixMap[d]) existing[d][7] = ixMap[d]; // 既有列缺指數就補上
      return;
    }
    var r = byDate[d];
    existing[d] = [d, Math.round(r.cost), Math.round(r.value), Math.round(r.unreal), Math.round(r.realized),
                   Math.round(r.cum), Math.round(r.today), ixMap[d] || "", "", ""];
    added++;
  });

  // 既有列若缺加權指數 / 櫃買指數，一併補上
  var tpexMap = fetchTpexIndexHistory_(Object.keys(existing)).map;
  Object.keys(existing).forEach(function(k) {
    if ((existing[k][7] === "" || existing[k][7] === null) && ixMap[k]) existing[k][7] = ixMap[k];
    if ((existing[k][8] === "" || existing[k][8] === null || existing[k][8] === undefined) && tpexMap[k]) existing[k][8] = tpexMap[k];
  });

  // 5. 依日期排序後整批寫回 (既有列中的未開市日期也一併清除)
  var removedExisting = 0;
  Object.keys(existing).forEach(function(k) {
    if (!isOpenDate(k)) { delete existing[k]; removedExisting++; }
  });
  var allKeys = Object.keys(existing).sort();
  var out = allKeys.map(function(k) { return existing[k]; });
  eq.clearContents();
  eq.getRange(1, 1, 1, EQUITY_HEADERS.length).setValues([EQUITY_HEADERS]).setFontWeight("bold").setBackground("#EFEFEF");
  if (out.length > 0) {
    eq.getRange(2, 1, out.length, 1).setNumberFormat("@");
    eq.getRange(2, 1, out.length, EQUITY_HEADERS.length).setValues(out);
    eq.getRange(2, 2, out.length, 6).setNumberFormat("#,##0");
  }
  clearMobileCache_();

  var ixMissing = dates.filter(function(d) { return !ixMap[d]; }).length;
  if (skipped.length) Logger.log("已排除記錄頁中未開市的日期：" + skipped.join(", "));
  if (removedExisting) Logger.log("已從資產曲線移除 " + removedExisting + " 筆未開市日期的資料");
  if (uncertainDates.length) Logger.log("⚠️ 有 " + uncertainDates.length + " 天無法確認是否開市 (交易日曆驗證失敗，已保留)：" + uncertainDates.join(", "));
  Logger.log("✅ 匯入完成：新增 " + added + " 筆，資產曲線共 " + out.length + " 筆" +
             (ixMissing ? "；有 " + ixMissing + " 天抓不到加權指數 (可能為非交易日或證交所連線失敗)" : ""));
}

/**
 * 【檢查並修正「記錄」分頁】
 * 1. A 欄日期空白：依前一列日期 + B 欄星期往後推算補上
 * 2. A 欄日期格式不一致 (日期值 / 文字混用)：統一轉成 "yyyy/M/d" 文字
 * 3. 未開市日期 (週末、國定假日、颱風假)：整列標灰並加註記，不刪除 (績效計算本來就會自動排除)
 * 4. 檢查 E = D − C、I = H − G 是否一致，並列出缺漏的交易日
 * 結果寫在「執行紀錄」，並以右下角通知顯示摘要
 */
function fixRecordSheet2() { fixRecordSheet("2"); }

function fixRecordSheet(pocketKey) {
  var pkCfg = pocketCfg_(pocketKey);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(pkCfg.recordSheet) || ss.getSheetByName(pkCfg.recordSheetAlt);
  if (!sh || sh.getLastRow() < 2) { Logger.log("找不到「" + pkCfg.recordSheet + "」分頁"); return; }

  var WD = ["日", "一", "二", "三", "四", "五", "六"];
  var n = sh.getLastRow() - 1;
  var range = sh.getRange(2, 1, n, 11);
  var vals = range.getValues();
  var money = function(v) {
    if (typeof v === "number") return v;
    var x = parseFloat(String(v).replace(/[$,\s]/g, ""));
    return isNaN(x) ? null : x;
  };
  var toKey = function(d) { return d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate(); };
  var parseDate = function(v) {
    if (v instanceof Date && !isNaN(v.getTime())) {
      var t = Utilities.formatDate(v, "Asia/Taipei", "yyyy/M/d").split("/");
      return new Date(+t[0], +t[1] - 1, +t[2]);
    }
    var m = String(v || "").trim().match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  };

  // 0. 先用「有明確日期」的列抓一份交易日曆，供底下日期推算時交叉比對 (避免長假期間誤判週別)
  var explicitKeys = [];
  for (var i0 = 0; i0 < n; i0++) {
    if (money(vals[i0][3]) === null) continue;
    var d0 = parseDate(vals[i0][0]);
    if (d0) explicitKeys.push(d0.getFullYear() + "/" + ("0" + (d0.getMonth() + 1)).slice(-2) + "/" + ("0" + d0.getDate()).slice(-2));
  }
  var calRes = explicitKeys.length ? fetchTwseIndexHistory_(explicitKeys) : { map: {}, okMonths: {} };

  // 1~2. 推算 / 統一日期
  var dates = [], filled = [], uncertainFill = [], prev = null, lastDataIdx = -1;
  for (var i = 0; i < n; i++) {
    var hasData = money(vals[i][3]) !== null; // D 欄市值有值才算資料列
    if (!hasData) { dates.push(null); continue; }
    lastDataIdx = i;
    var d = parseDate(vals[i][0]);
    var wdText = String(vals[i][1] || "").trim();
    var wdChar = wdText.charAt(wdText.length - 1);
    if (!d && prev && WD.indexOf(wdChar) !== -1) {
      // 往後找符合星期幾的日期：若有交易日曆資料，優先採用「確認開市」的那一天，
      // 避免遇到長假或連續假期時，誤選到第一個同星期但實際休市的日期
      var MAX_STEP = 21; // 最多往後找 3 週
      var cand = new Date(prev.getTime());
      var confirmedOpen = null, firstMatch = null, verified = false;
      for (var step = 0; step < MAX_STEP; step++) {
        cand.setDate(cand.getDate() + 1);
        if (WD[cand.getDay()] !== wdChar) continue;
        var ck = cand.getFullYear() + "/" + ("0" + (cand.getMonth() + 1)).slice(-2) + "/" + ("0" + cand.getDate()).slice(-2);
        if (!firstMatch) firstMatch = new Date(cand.getTime());
        if (calRes.okMonths[ck.slice(0, 4) + ck.slice(5, 7)]) {
          verified = true;
          if (calRes.map[ck]) { confirmedOpen = new Date(cand.getTime()); break; }
          // 該候選日已驗證為休市，跳過，繼續找下一個同星期的日期
        }
      }
      d = confirmedOpen || firstMatch;
      if (d) {
        filled.push("第 " + (i + 2) + " 列 → " + toKey(d));
        if (!confirmedOpen) uncertainFill.push("第 " + (i + 2) + " 列 → " + toKey(d) + (verified ? "（找不到確認開市的日期，採用第一個同星期候選，請人工確認）" : "（交易日曆未涵蓋此區間，未經驗證，請人工確認）"));
      }
    }
    dates.push(d);
    if (d) prev = d;
  }

  var colA = [];
  for (var a = 0; a < n; a++) colA.push([dates[a] ? toKey(dates[a]) : vals[a][0]]);
  var aRange = sh.getRange(2, 1, n, 1);
  aRange.setNumberFormat("@");
  aRange.setValues(colA);

  // 3. 以證交所資料判斷開市日
  var keys = [];
  dates.forEach(function(d) {
    if (d) keys.push(d.getFullYear() + "/" + ("0" + (d.getMonth() + 1)).slice(-2) + "/" + ("0" + d.getDate()).slice(-2));
  });
  var ixRes = fetchTwseIndexHistory_(keys);
  var todayKey = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
  var closed = [], badCalc = [], present = {}, uncertain = [];
  for (var r = 0; r <= lastDataIdx; r++) {
    var dd = dates[r];
    if (!dd) continue;
    var k = dd.getFullYear() + "/" + ("0" + (dd.getMonth() + 1)).slice(-2) + "/" + ("0" + dd.getDate()).slice(-2);
    present[k] = true;
    var rowRange = sh.getRange(r + 2, 1, 1, 11);
    var wdCell = sh.getRange(r + 2, 2);
    var expectWd = " 週" + WD[dd.getDay()];
    if (String(vals[r][1]).replace(/\s/g, "") !== expectWd.replace(/\s/g, "")) wdCell.setValue(expectWd);

    var isOpen = isTradingDateKey_(k, ixRes, todayKey);
    if (isOpen === false) {
      rowRange.setBackground("#EEEEEE").setFontColor("#9E9E9E");
      sh.getRange(r + 2, 1).setNote("未開市（不納入績效計算）");
      closed.push(toKey(dd));
    } else if (isOpen === null) {
      // 交易日曆驗證失敗 (或資料來源落後)，無法確認是否開市 → 另以淺黃色標示，不當成「已確認開市」靜默略過
      rowRange.setBackground("#FFF8E1");
      sh.getRange(r + 2, 1).setNote("⚠️ 無法確認是否開市（交易日曆驗證失敗），請人工確認");
      uncertain.push(toKey(dd));
    }
    // 4. 公式一致性
    var C = money(vals[r][2]), D = money(vals[r][3]), E = money(vals[r][4]);
    var G = money(vals[r][6]), H = money(vals[r][7]), I = money(vals[r][8]);
    if (C !== null && D !== null && E !== null && Math.abs(D - C - E) > 1) badCalc.push(toKey(dd) + " E≠D−C");
    if (G !== null && H !== null && I !== null && Math.abs(H - G - I) > 1) badCalc.push(toKey(dd) + " I≠H−G");
  }

  // 缺漏的交易日
  var missing = Object.keys(ixRes.map).filter(function(k) {
    return keys.length && k >= keys[0] && k <= keys[keys.length - 1] && !present[k];
  }).sort();

  Logger.log("補上日期 " + filled.length + " 筆：" + (filled.join("、") || "無"));
  if (uncertainFill.length) Logger.log("⚠️ 其中 " + uncertainFill.length + " 筆日期推算無法以交易日曆驗證：" + uncertainFill.join("；"));
  Logger.log("未開市列 " + closed.length + " 筆 (已標灰)：" + (closed.join("、") || "無"));
  if (uncertain.length) Logger.log("⚠️ 無法確認是否開市 " + uncertain.length + " 筆 (已標淺黃，請人工確認)：" + uncertain.join("、"));
  Logger.log("計算不一致 " + badCalc.length + " 筆：" + (badCalc.join("、") || "無"));
  Logger.log("缺漏交易日 " + missing.length + " 天：" + (missing.join("、") || "無"));
  try {
    ss.toast("補日期 " + filled.length + "、未開市 " + closed.length +
             (uncertain.length ? "、無法確認 " + uncertain.length : "") + "、計算不一致 " + badCalc.length +
             "、缺漏交易日 " + missing.length + "（詳見執行紀錄）", "記錄分頁檢查完成", 10);
  } catch (eT) {}
}

// ==========================================
// 7. 用「入出清單」+ 個股日K 回推缺漏的「記錄」
// ==========================================
/**
 * 讀取「入出清單」每一筆買進批次
 * 欄位：A 股號｜C 買日｜D 持股數｜H 成本(含買手續費)｜L 賣日｜M 結算成本｜R 應收付｜S 損益
 */
function readTradeLots_(pocketKey) {
  var pk = pocketCfg_(pocketKey);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(pk.tradeSheet) || ss.getSheetByName(pk.tradeSheetAlt);
  if (!sh || sh.getLastRow() < 2) return [];
  var v = sh.getRange(2, 1, sh.getLastRow() - 1, 19).getValues();
  var num = function(x) {
    if (typeof x === "number") return x;
    var n = parseFloat(String(x).replace(/[$,\s]/g, ""));
    return isNaN(n) ? null : n;
  };
  var lots = [];
  for (var i = 0; i < v.length; i++) {
    var code = normalizeCode_(v[i][0]);
    var buy = equityDateKey_(v[i][2]);
    var shares = num(v[i][3]);
    if (!code || !/^\d{4}\/\d{2}\/\d{2}$/.test(buy) || !shares) continue; // 跳過合計列等非交易列
    var sell = equityDateKey_(v[i][11]);
    lots.push({
      code: code, buy: buy, shares: shares, cost: num(v[i][7]) || 0,
      sell: /^\d{4}\/\d{2}\/\d{2}$/.test(sell) ? sell : "",
      settleCost: num(v[i][12]) || 0, proceeds: num(v[i][17]) || 0, pnl: num(v[i][18]) || 0
    });
  }
  return lots;
}

/**
 * 取得多檔股票的日K收盤價
 * - 一般股票 (上市/上櫃)：/api/stock/stk_tw/{代號}/k1
 * - ETF (00 開頭)：/api/stock/etf_tw/{代號}/ek1
 * 先用依代號判斷的網址抓，失敗的再改用另一種網址重試一次
 * @return {Object} { closes: {代號: {"yyyy/MM/dd": 收盤}}, failed: ["代號(原因)"] }
 */
function klineUrl_(code, asEtf) {
  return asEtf
    ? "https://wantrich.chinatimes.com/api/stock/etf_tw/" + encodeURIComponent(code) + "/ek1"
    : "https://wantrich.chinatimes.com/api/stock/stk_tw/" + encodeURIComponent(code) + "/k1";
}

function fetchClosesFor_(codeList) {
  var closes = {}, reasons = {};
  var attempt = function(codes, etfFlags) {
    if (!codes.length) return [];
    var resps = UrlFetchApp.fetchAll(codes.map(function(c, i) {
      return { url: klineUrl_(c, etfFlags[i]), muteHttpExceptions: true };
    }));
    var bad = [];
    resps.forEach(function(res, i) {
      var c = codes[i];
      try {
        if (res.getResponseCode() !== 200) throw new Error("HTTP " + res.getResponseCode());
        var m = parseKline_(JSON.parse(res.getContentText()));
        if (!Object.keys(m).length) throw new Error("解析不到收盤價");
        closes[c] = m;
        delete reasons[c];
      } catch (e) {
        reasons[c] = e.message;
        bad.push(c);
      }
    });
    return bad;
  };
  var isEtf = function(c) { return /^00/.test(c); };
  var bad1 = attempt(codeList, codeList.map(isEtf));
  attempt(bad1, bad1.map(function(c) { return !isEtf(c); })); // 換另一種網址重試
  var failed = [];
  codeList.forEach(function(c) {
    if (!closes[c]) { closes[c] = {}; failed.push(c + "(" + (reasons[c] || "未知") + ")"); }
  });
  return { closes: closes, failed: failed };
}

/**
 * 解析旺得富日K API (容錯：陣列 / 物件陣列 / 欄位陣列 三種常見格式)
 * @return {Object} { "yyyy/MM/dd": 收盤價 }
 */
function parseKline_(json) {
  var map = {};
  var toKey = function(t) {
    if (t === null || t === undefined || t === "") return "";
    if (typeof t === "number") {
      if (t > 19000000 && t < 21000000) { var s8 = String(t); return s8.slice(0, 4) + "/" + s8.slice(4, 6) + "/" + s8.slice(6, 8); }
      if (t > 1e11) return Utilities.formatDate(new Date(t), "Asia/Taipei", "yyyy/MM/dd");
      if (t > 1e8) return Utilities.formatDate(new Date(t * 1000), "Asia/Taipei", "yyyy/MM/dd");
      return "";
    }
    var str = String(t);
    var m = str.match(/^(\d{4})[-\/.]?(\d{1,2})[-\/.]?(\d{1,2})/);
    if (m) return m[1] + "/" + ("0" + m[2]).slice(-2) + "/" + ("0" + m[3]).slice(-2);
    var roc = str.match(/^(\d{2,3})\/(\d{1,2})\/(\d{1,2})/);
    if (roc) return (+roc[1] + 1911) + "/" + ("0" + roc[2]).slice(-2) + "/" + ("0" + roc[3]).slice(-2);
    return "";
  };
  var num = function(x) { var n = parseFloat(String(x).replace(/,/g, "")); return isNaN(n) ? null : n; };
  var pick = function(o, names) {
    for (var k in o) if (o.hasOwnProperty(k) && names.indexOf(String(k).toLowerCase()) !== -1) return o[k];
    return undefined;
  };
  var DATE_KEYS = ["date", "time", "t", "d", "tradedate", "datetime", "ymd"];
  var CLOSE_KEYS = ["close", "c", "closeprice", "price", "endprice", "z"];

  // 找出真正的資料陣列
  var arr = json;

  // 旺得富 k1 格式：chart.data = [日線, 週線, 月線]，每個元素的 DataPrice = [[秒級時間戳, 開, 高, 低, 收, 量, 漲跌, 漲跌%], ...]
  if (json && json.chart && Array.isArray(json.chart.data) && json.chart.data.length) {
    var dailyIdx = 0;
    try {
      var lyr = json.chart.data_layer && json.chart.data_layer[0] && json.chart.data_layer[0].layer;
      if (lyr && Array.isArray(lyr[0])) {
        var pos = lyr[0].indexOf("日線");
        if (pos !== -1 && Array.isArray(lyr[1]) && typeof lyr[1][pos] === "number") dailyIdx = lyr[1][pos];
      }
    } catch (eL) {}
    var series = json.chart.data[dailyIdx] || json.chart.data[0];
    var closeIdx = 4;
    if (series && Array.isArray(series._ItemName)) {
      var ci = series._ItemName.indexOf("收");
      if (ci !== -1) closeIdx = ci;
    }
    if (series && Array.isArray(series.DataPrice)) {
      series.DataPrice.forEach(function(row) {
        if (!Array.isArray(row)) return;
        var kk = toKey(row[0]), cc = num(row[closeIdx]);
        if (kk && cc !== null && cc > 0) map[kk] = cc;
      });
      return map;
    }
  }

  if (!Array.isArray(arr) && arr && typeof arr === "object") {
    var cand = pick(arr, ["data", "items", "list", "result", "k", "kline", "dataprice", "rows"]);
    if (Array.isArray(cand)) arr = cand;
  }

  if (Array.isArray(arr)) {
    arr.forEach(function(it) {
      var key = "", close = null;
      if (Array.isArray(it)) {
        key = toKey(it[0]);
        close = num(it.length >= 5 ? it[4] : it[1]); // [日期, 開, 高, 低, 收, 量] 或 [日期, 收]
      } else if (it && typeof it === "object") {
        key = toKey(pick(it, DATE_KEYS));
        close = num(pick(it, CLOSE_KEYS));
      }
      if (key && close !== null && close > 0) map[key] = close;
    });
  } else if (json && typeof json === "object") {
    // 欄位陣列格式：{ t:[...], c:[...] } 或 { Date:[...], Close:[...] }
    var ds = pick(json, DATE_KEYS), cs = pick(json, CLOSE_KEYS);
    if (Array.isArray(ds) && Array.isArray(cs)) {
      for (var i = 0; i < ds.length; i++) {
        var k2 = toKey(ds[i]), c2 = num(cs[i]);
        if (k2 && c2 !== null && c2 > 0) map[k2] = c2;
      }
    }
  }
  return map;
}

/**
 * 【除錯用】看日K API 原始回應的開頭，回推失敗時請把執行紀錄貼給我
 */
function debugKline() {
  var r = fetchClosesFor_(["2330", "0056"]);
  Object.keys(r.closes).forEach(function(c) { Logger.log(c + "：解析到 " + Object.keys(r.closes[c]).length + " 天收盤價"); });
  if (r.failed.length) Logger.log("失敗：" + r.failed.join("、"));
}

/**
 * 回推某一天收盤時的帳戶狀態
 * @param {boolean} deductSellCost - 市值是否扣除預估賣出手續費與證交稅 (與「持股」未結損益算法一致)
 */
function rebuildDay_(dateKey, lots, closes, deductSellCost, priceKey) {
  priceKey = priceKey || dateKey; // 計價日 (預設與持倉日相同；用來檢測市值是否落後一天)
  var cost = 0, value = 0, missingPx = [];
  var closedCost = 0, closedProceeds = 0, realized = 0, dayTrade = 0;
  lots.forEach(function(l) {
    if (l.sell && l.sell <= dateKey) { // 已出場 (賣日當天收盤時已不在庫存)
      if (l.sell === l.buy) { dayTrade += l.pnl; return; } // 當沖另計 (記錄 K 欄)，不算入已實現
      closedCost += l.settleCost; closedProceeds += l.proceeds; realized += l.pnl;
      return;
    }
    if (l.buy > dateKey) return; // 尚未買進
    var px = closes[l.code] ? closes[l.code][priceKey] : null;
    if (!px) { missingPx.push(l.code); return; }
    var mv = px * l.shares;
    if (deductSellCost) {
      var fee = Math.max(20, Math.floor(mv * 0.001425));
      var taxRate = /^00/.test(l.code) ? 0.001 : 0.003; // ETF 0.1%、股票 0.3%
      mv -= fee + Math.floor(mv * taxRate);
    }
    cost += l.cost; value += mv;
  });
  return { cost: cost, value: value, unreal: value - cost, closedCost: closedCost, closedProceeds: closedProceeds,
           realized: realized, dayTrade: dayTrade, missingPx: missingPx };
}

/**
 * 【回推補齊「記錄」缺漏的交易日】
 * 步驟：
 * 1. 先用「記錄」已有的日期驗證回推準確度 (會比較市值是否扣除賣出成本兩種算法，自動選較準的)
 * 2. 誤差可接受時，才把缺漏的交易日插入「記錄」，並以淺藍底 + 註記標示為回推資料
 * 參數 dryRun = true 時只驗證、不寫入 (預設從選單執行為只驗證)
 */
function rebuildMissingRecordsDryRun() { rebuildMissingRecords(true, "1"); }
function rebuildMissingRecordsApply() { rebuildMissingRecords(false, "1"); }
function rebuildMissingRecordsDryRun2() { rebuildMissingRecords(true, "2"); }
function rebuildMissingRecordsApply2() { rebuildMissingRecords(false, "2"); }

function rebuildMissingRecords(dryRun, pocketKey) {
  var pkCfg = pocketCfg_(pocketKey);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var rec = ss.getSheetByName(pkCfg.recordSheet) || ss.getSheetByName(pkCfg.recordSheetAlt);
  if (!rec || rec.getLastRow() < 3) { Logger.log("找不到「" + pkCfg.recordSheet + "」分頁"); return; }
  var lots = readTradeLots_(pocketKey);
  if (lots.length === 0) { Logger.log("「入出清單」讀不到交易資料"); return; }

  var money = function(x) {
    if (typeof x === "number") return x;
    var n = parseFloat(String(x).replace(/[$,\s]/g, ""));
    return isNaN(n) ? null : n;
  };

  // 1. 讀取記錄 (第 2 列以後)
  var n = rec.getLastRow() - 1;
  var vals = rec.getRange(2, 1, n, 11).getValues();
  var recRows = [], blank = 0;
  for (var i = 0; i < n; i++) {
    if (money(vals[i][3]) === null) continue;
    var k = equityDateKey_(vals[i][0]);
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(k)) { blank++; continue; }
    recRows.push({ row: i + 2, d: k, C: money(vals[i][2]), D: money(vals[i][3]), I: money(vals[i][8]), K: vals[i][10] });
  }
  if (blank > 0) { Logger.log("有 " + blank + " 列日期空白，請先執行「🧹 檢查並修正『記錄』分頁」"); return; }
  recRows.sort(function(a, b) { return a.d < b.d ? -1 : 1; });
  var first = recRows[0].d, last = recRows[recRows.length - 1].d;

  // 2. 找缺漏交易日
  var allKeys = recRows.map(function(r) { return r.d; });
  var ixRes = fetchTwseIndexHistory_(allKeys);
  var present = {};
  allKeys.forEach(function(k) { present[k] = true; });
  var missing = Object.keys(ixRes.map).filter(function(k) { return k > first && k < last && !present[k]; }).sort();
  Logger.log("缺漏交易日 " + missing.length + " 天：" + missing.join("、"));
  if (missing.length === 0) return;

  // 3. 抓所有相關個股的日K (只抓驗證期間與缺漏日有持有的股票)
  var codes = {};
  lots.forEach(function(l) { if (l.buy <= last && (!l.sell || l.sell > first)) codes[l.code] = true; });
  var codeList = Object.keys(codes);
  var fc = fetchClosesFor_(codeList);
  var closes = fc.closes, failed = fc.failed;
  if (failed.length) Logger.log("日K 取得失敗 " + failed.length + " 檔：" + failed.join("、") + "  → 可執行 debugKline 查看原始格式");

  // 4. 用已有記錄驗證準確度，並選擇較準的市值算法與計價日 (當天收盤 / 前一交易日收盤)
  var tradingDays = Object.keys(ixRes.map).sort();
  var prevTradingDay = function(d) {
    var idx = tradingDays.indexOf(d);
    return idx > 0 ? tradingDays[idx - 1] : null;
  };
  var evalMode = function(deduct, lag) {
    var errs = [], costErrs = [], realErrs = [];
    recRows.forEach(function(rr) {
      if (!ixRes.map[rr.d]) return; // 未開市的複製列不納入驗證
      var pk = lag ? prevTradingDay(rr.d) : rr.d;
      if (!pk) return;
      var b = rebuildDay_(rr.d, lots, closes, deduct, pk);
      if (b.missingPx.length) return;
      errs.push(Math.abs(b.value - rr.D) / rr.D);
      costErrs.push(Math.abs(b.cost - rr.C));
      realErrs.push(Math.abs(b.realized - rr.I));
    });
    var avg = function(a) { return a.length ? a.reduce(function(x, y) { return x + y; }, 0) / a.length : null; };
    return { n: errs.length, valErr: avg(errs), costErr: avg(costErrs), realErr: avg(realErrs), maxValErr: errs.length ? Math.max.apply(null, errs) : null };
  };
  var combos = [
    { deduct: true, lag: false, name: "扣賣出成本・當天收盤" },
    { deduct: false, lag: false, name: "不扣賣出成本・當天收盤" },
    { deduct: true, lag: true, name: "扣賣出成本・前一交易日收盤" },
    { deduct: false, lag: true, name: "不扣賣出成本・前一交易日收盤" }
  ];
  var pct = function(x) { return x === null ? "-" : (x * 100).toFixed(2) + "%"; };
  var best = null;
  combos.forEach(function(cb) {
    cb.r = evalMode(cb.deduct, cb.lag);
    Logger.log("  算法［" + cb.name + "］市值平均誤差 " + pct(cb.r.valErr) + "（" + cb.r.n + " 天）");
    if (cb.r.valErr !== null && (!best || cb.r.valErr < best.r.valErr)) best = cb;
  });
  if (!best) { Logger.log("無法驗證：所有日期都缺收盤價"); return; }
  var useDeduct = best.deduct, useLag = best.lag;
  if (useLag) Logger.log("⚠️ 記錄的市值與「前一交易日收盤價」較吻合：記錄當時的現價可能落後一天，回推會採用相同口徑以保持一致");
  best = best.r;
  Logger.log("驗證 (" + best.n + " 天)：市值平均誤差 " + pct(best.valErr) + "、最大 " + pct(best.maxValErr) +
             "；成本平均差 " + Math.round(best.costErr || 0) + " 元；已實現平均差 " + Math.round(best.realErr || 0) + " 元" +
             "；採用：" + (useDeduct ? "扣除預估賣出成本" : "不扣賣出成本") + "・" + (useLag ? "前一交易日收盤" : "當天收盤"));

  // 5. 計算缺漏日
  var WD = ["日", "一", "二", "三", "四", "五", "六"];
  var newRows = [];
  missing.forEach(function(d) {
    var b = rebuildDay_(d, lots, closes, useDeduct, useLag ? prevTradingDay(d) : d);
    if (b.missingPx.length) { Logger.log(d + " 缺少收盤價：" + b.missingPx.join("、") + "，略過"); return; }
    var dt = new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    // K 欄沿用前一筆記錄 (此欄未參與計算)
    var prevK = "";
    recRows.forEach(function(rr) { if (rr.d < d) prevK = rr.K; });
    newRows.push({ d: d, values: [
      dt.getFullYear() + "/" + (dt.getMonth() + 1) + "/" + dt.getDate(), " 週" + WD[dt.getDay()],
      Math.round(b.cost), Math.round(b.value), Math.round(b.unreal), b.cost ? b.unreal / b.cost : 0,
      Math.round(b.closedCost), Math.round(b.closedProceeds), Math.round(b.realized),
      b.closedCost ? b.realized / b.closedCost : 0, prevK
    ]});
    Logger.log(d + "：成本 " + Math.round(b.cost) + "、市值 " + Math.round(b.value) + "、已實現 " + Math.round(b.realized));
  });

  if (dryRun) {
    Logger.log("【僅驗證】可回推 " + newRows.length + " 天。誤差可接受的話，請執行 rebuildMissingRecordsApply 寫入。");
    try { ss.toast("可回推 " + newRows.length + " 天，市值平均誤差 " + pct(best.valErr) + "（詳見執行紀錄）", "回推驗證完成", 10); } catch (e1) {}
    return;
  }

  // 6. 依日期由早到晚插入 (每插一列就把後面記錄的列號 +1)
  newRows.sort(function(a, b) { return a.d < b.d ? -1 : 1; });
  newRows.forEach(function(nr) {
    var before = null;
    for (var q = 0; q < recRows.length; q++) { if (recRows[q].d > nr.d) { before = recRows[q].row; break; } }
    if (!before) return;
    rec.insertRowBefore(before);
    var rg = rec.getRange(before, 1, 1, 11);
    rg.setValues([nr.values]);
    rec.getRange(before, 1).setNumberFormat("@").setValue(nr.values[0]).setNote("由入出清單 + 日K 回推");
    rec.getRange(before, 3, 1, 3).setNumberFormat("$#,##0");
    rec.getRange(before, 6).setNumberFormat("0.00%");
    rec.getRange(before, 7, 1, 3).setNumberFormat("$#,##0");
    rec.getRange(before, 10).setNumberFormat("0.00%");
    rg.setBackground("#E3F2FD");
    recRows.forEach(function(rr) { if (rr.row >= before) rr.row++; }); // 後面的列號往下移
  });
  Logger.log("✅ 已插入 " + newRows.length + " 天回推資料 (淺藍底)。接著請執行「📥 匯入『記錄』歷史到資產曲線」");
  try { ss.toast("已插入 " + newRows.length + " 天回推資料", "回推完成", 10); } catch (e2) {}
}

/**
 * 【全部重建】用「入出清單」+ 個股日K，逐日重新計算每個交易日收盤時的帳戶狀態
 * - 交易依實際買賣日、市值依當天收盤價，同一列的成本與市值一定是同一天
 * - 寫到新分頁「記錄(重建)」，不會動到原本的「記錄」，方便對照
 * - 市值是否扣除預估賣出成本：用原「記錄」比對後自動選較接近的算法
 */
function rebuildAllRecords2() { rebuildAllRecords("2"); }

function rebuildAllRecords(pocketKey) {
  var pkCfg = pocketCfg_(pocketKey);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var rec = ss.getSheetByName(pkCfg.recordSheet) || ss.getSheetByName(pkCfg.recordSheetAlt);
  var lots = readTradeLots_(pocketKey);
  if (lots.length === 0) { Logger.log("「入出清單」讀不到交易資料"); return; }
  var money = function(x) {
    if (typeof x === "number") return x;
    var n = parseFloat(String(x).replace(/[$,\s]/g, ""));
    return isNaN(n) ? null : n;
  };

  // 1. 期間：記錄第一筆日期 (或 CONFIG.REBUILD_START) ～ 今天
  // REBUILD_START 可以是單一字串 (套用到所有錢袋)，也可以是 { "1": "...", "2": "..." } 針對個別錢袋設定
  var rebuildStartCfg = CONFIG.REBUILD_START;
  if (rebuildStartCfg && typeof rebuildStartCfg === "object") rebuildStartCfg = rebuildStartCfg[pkCfg.key];
  var recRows = [];
  if (rec && rec.getLastRow() >= 2) {
    rec.getRange(2, 1, rec.getLastRow() - 1, 11).getValues().forEach(function(v) {
      var k = equityDateKey_(v[0]);
      if (/^\d{4}\/\d{2}\/\d{2}$/.test(k) && money(v[3]) !== null) recRows.push({ d: k, D: money(v[3]) });
    });
  }
  recRows.sort(function(a, b) { return a.d < b.d ? -1 : 1; });
  var start = "";
  if (rebuildStartCfg === "FIRST_SELL") {
    lots.forEach(function(l) { if (l.sell && (!start || l.sell < start)) start = l.sell; });
    if (start) {
      Logger.log("起始日 = 入出清單最早賣日 " + start);
    } else {
      // 這個錢袋可能全部都是尚未賣出的部位 (例如剛從其他錢袋搬來的未平倉庫存)，
      // 找不到賣日就改用最早買日，確保仍能重建完整的未實現損益歷史
      lots.forEach(function(l) { if (!start || l.buy < start) start = l.buy; });
      if (start) Logger.log("「" + pkCfg.tradeSheet + "」沒有賣出紀錄，起始日改用最早買日 " + start);
    }
  } else if (rebuildStartCfg) {
    start = equityDateKey_(rebuildStartCfg);
  } else if (recRows.length) {
    start = recRows[0].d;
  }
  if (!/^\d{4}\/\d{2}\/\d{2}$/.test(start)) { Logger.log("請在 CONFIG.REBUILD_START 設定起始日 (yyyy/MM/dd)，或確認「" + pkCfg.tradeSheet + "」有買進日期"); return; }
  var todayKey = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");

  // 2. 交易日 (證交所)
  var monthKeys = [];
  var cur = new Date(+start.slice(0, 4), +start.slice(5, 7) - 1, 1);
  var endD = new Date(+todayKey.slice(0, 4), +todayKey.slice(5, 7) - 1, 1);
  while (cur <= endD) {
    monthKeys.push(cur.getFullYear() + "/" + ("0" + (cur.getMonth() + 1)).slice(-2) + "/01");
    cur.setMonth(cur.getMonth() + 1);
  }
  var ixRes = fetchTwseIndexHistory_(monthKeys);
  var days = Object.keys(ixRes.map).filter(function(k) { return k >= start && k <= todayKey; }).sort();
  if (days.length === 0) { Logger.log("取得不到證交所交易日"); return; }

  // 3. 抓期間內有持有的個股日K
  var first = days[0], last = days[days.length - 1];
  var codes = {};
  lots.forEach(function(l) { if (l.buy <= last && (!l.sell || l.sell > first) && l.buy !== l.sell) codes[l.code] = true; });
  var codeList = Object.keys(codes);
  var fc = fetchClosesFor_(codeList);
  var closes = fc.closes, failed = fc.failed;
  if (failed.length) Logger.log("日K 取得失敗 " + failed.length + " 檔：" + failed.join("、"));

  // 4. 選擇市值算法 (與原記錄比對)
  var errOf = function(deduct) {
    var es = [];
    recRows.forEach(function(rr) {
      if (!ixRes.map[rr.d]) return;
      var b = rebuildDay_(rr.d, lots, closes, deduct);
      if (!b.missingPx.length && rr.D) es.push(Math.abs(b.value - rr.D) / rr.D);
    });
    return es.length ? es.reduce(function(a, c) { return a + c; }, 0) / es.length : null;
  };
  var eA = errOf(true), eB = errOf(false);
  var deduct = (CONFIG.REBUILD_DEDUCT_SELL_COST === true || CONFIG.REBUILD_DEDUCT_SELL_COST === false)
    ? CONFIG.REBUILD_DEDUCT_SELL_COST
    : (eA !== null && (eB === null || eA <= eB));
  Logger.log("市值算法：" + (deduct ? "扣除預估賣出成本" : "不扣賣出成本") +
             (CONFIG.REBUILD_DEDUCT_SELL_COST === null ? "（自動判斷）" : "（CONFIG 指定）") +
             "（與原記錄平均差 扣:" + (eA === null ? "-" : (eA * 100).toFixed(2) + "%") +
             " / 不扣:" + (eB === null ? "-" : (eB * 100).toFixed(2) + "%") + "）");

  // 5. 逐日計算
  var WD = ["日", "一", "二", "三", "四", "五", "六"];
  var out = [], notes = [], incomplete = 0;
  days.forEach(function(d) {
    var b = rebuildDay_(d, lots, closes, deduct);
    var dt = new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    out.push([dt.getFullYear() + "/" + (dt.getMonth() + 1) + "/" + dt.getDate(), " 週" + WD[dt.getDay()],
              Math.round(b.cost), Math.round(b.value), Math.round(b.unreal), b.cost ? b.unreal / b.cost : 0,
              Math.round(b.closedCost), Math.round(b.closedProceeds), Math.round(b.realized),
              b.closedCost ? b.realized / b.closedCost : 0, Math.round(b.dayTrade)]);
    var uniq = b.missingPx.filter(function(c, i, a) { return a.indexOf(c) === i; });
    notes.push([uniq.length ? "缺收盤價：" + uniq.join("、") : ""]);
    if (uniq.length) incomplete++;
  });

  // 6. 寫入「記錄(重建)」
  var name = pkCfg.rebuildSheet;
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clear();
  sh.getRange(1, 1, 1, 12).setValues([["日期", "星期", "未實現成本", "未實現價值", "未實現損益", "未實現損益率",
    "已實現成本", "已實現價值", "已實現損益", "已實現損益率", "當沖損益", "備註"]]).setFontWeight("bold").setBackground("#EFEFEF");
  sh.setFrozenRows(1);
  sh.getRange(2, 1, out.length, 1).setNumberFormat("@");
  sh.getRange(2, 1, out.length, 11).setValues(out);
  sh.getRange(2, 12, out.length, 1).setValues(notes);
  sh.getRange(2, 3, out.length, 3).setNumberFormat("$#,##0");
  sh.getRange(2, 6, out.length, 1).setNumberFormat("0.00%");
  sh.getRange(2, 7, out.length, 3).setNumberFormat("$#,##0");
  sh.getRange(2, 10, out.length, 1).setNumberFormat("0.00%");
  sh.getRange(2, 11, out.length, 1).setNumberFormat("$#,##0");

  Logger.log("✅ 已重建 " + out.length + " 個交易日 (" + first + " ～ " + last + ") 到「" + name + "」" +
             (incomplete ? "；其中 " + incomplete + " 天缺部分收盤價 (見 L 欄)" : ""));
  try { ss.toast("已重建 " + out.length + " 個交易日" + (incomplete ? "，" + incomplete + " 天缺價" : ""), "記錄(重建)", 10); } catch (e2) {}
}

/**
 * 用「記錄(重建)」覆蓋資產曲線 (重建期間內的日期以重建資料為準，之後每晚的快照照常接續)
 */
function importEquityFromRebuild(pocketKey) {
  var pk = pocketCfg_(pocketKey);
  importEquityFromRecord(pk.rebuildSheet, true, pocketKey);
}
function importEquityFromRebuild2() { importEquityFromRebuild("2"); }

/**
 * 解析「民國日期 + 數值」的表格 JSON (櫃買中心新舊版網站共用)
 * 自動找資料列 (tables[].data / aaData / data) 與收盤欄 (欄名含「收」(收盤/收市) 優先，其次「指數」，都沒有則用第 2 欄)
 */
function parseRocIndexTable_(json) {
  var map = {};
  if (!json) return map;
  var blocks = [];
  if (Array.isArray(json.tables)) json.tables.forEach(function(t) { if (t && Array.isArray(t.data)) blocks.push({ rows: t.data, fields: t.fields }); });
  if (Array.isArray(json.aaData)) blocks.push({ rows: json.aaData, fields: json.fields });
  if (Array.isArray(json.data)) blocks.push({ rows: json.data, fields: json.fields });
  blocks.forEach(function(b) {
    var col = 1;
    if (Array.isArray(b.fields)) {
      var f1 = -1, f2 = -1;
      b.fields.forEach(function(f, i) {
        var t = String(f);
        if (f1 === -1 && t.indexOf("收") !== -1) f1 = i; // 收盤 / 收市
        if (f2 === -1 && t.indexOf("指數") !== -1 && t.indexOf("報酬") === -1) f2 = i;
      });
      col = f1 !== -1 ? f1 : (f2 !== -1 ? f2 : 1);
    }
    b.rows.forEach(function(row) {
      if (!Array.isArray(row)) return;
      var m = String(row[0]).replace(/<[^>]*>/g, "").match(/(\d{2,4})\/(\d{1,2})\/(\d{1,2})/);
      if (!m) return;
      var y = +m[1]; if (y < 1911) y += 1911;
      var v = parseFloat(String(row[col]).replace(/[,\s]/g, ""));
      if (!isNaN(v) && v > 0) map[y + "/" + ("0" + m[2]).slice(-2) + "/" + ("0" + m[3]).slice(-2)] = v;
    });
  });
  return map;
}

/**
 * 取得櫃買指數 (上櫃 IX0043) 歷史收盤
 * 依序嘗試：旺得富日K (OTC000) → 櫃買中心新版網站 → 櫃買中心舊版網站
 * @return {Object} { map: {"yyyy/MM/dd": 指數}, source: "來源" }
 */
function fetchTpexIndexHistory_(dateKeys, verbose) {
  var log = function(t) { if (verbose) Logger.log(t); };
  // 1. 旺得富櫃買指數日K (OTC000，一次取得約兩年)
  try {
    var r1 = UrlFetchApp.fetch("https://wantrich.chinatimes.com/api/stock/stk_tw/OTC000/k1",
      { muteHttpExceptions: true });
    if (r1.getResponseCode() === 200) {
      var m1 = parseKline_(JSON.parse(r1.getContentText()));
      log("旺得富 OTC000：" + Object.keys(m1).length + " 天");
      if (Object.keys(m1).length > 20) return { map: m1, source: "旺得富" };
    } else { log("旺得富 OTC000：HTTP " + r1.getResponseCode()); }
  } catch (e1) { log("旺得富 OTC000 失敗：" + e1.message); }

  // 2~3. 櫃買中心 (按月)
  var months = {};
  (dateKeys || []).forEach(function(d) { months[d.slice(0, 4) + "/" + d.slice(5, 7)] = true; });
  var map = {}, source = "";
  Object.keys(months).sort().forEach(function(ym) {
    var y = +ym.slice(0, 4), mo = ym.slice(5, 7);
    var got = {};
    try {
      var r2 = UrlFetchApp.fetch("https://www.tpex.org.tw/www/zh-tw/indexInfo/inx", {
        method: "post", muteHttpExceptions: true, payload: { date: y + "/" + mo + "/01", response: "json" } });
      if (r2.getResponseCode() === 200) got = parseRocIndexTable_(JSON.parse(r2.getContentText()));
      log("櫃買新版 " + ym + "：" + Object.keys(got).length + " 天");
      if (Object.keys(got).length) source = "櫃買中心";
    } catch (e2) { log("櫃買新版 " + ym + " 失敗：" + e2.message); }
    if (!Object.keys(got).length) {
      try {
        var r3 = UrlFetchApp.fetch("https://www.tpex.org.tw/web/stock/iNdex_info/inxh/Inx_result.php?l=zh-tw&o=json&d=" + (y - 1911) + "/" + mo,
          { muteHttpExceptions: true });
        if (r3.getResponseCode() === 200) got = parseRocIndexTable_(JSON.parse(r3.getContentText()));
        log("櫃買舊版 " + ym + "：" + Object.keys(got).length + " 天");
        if (Object.keys(got).length) source = "櫃買中心(舊版)";
      } catch (e3) { log("櫃買舊版 " + ym + " 失敗：" + e3.message); }
    }
    Object.keys(got).forEach(function(k) { map[k] = got[k]; });
    Utilities.sleep(300);
  });
  return { map: map, source: source };
}

/**
 * 【除錯用】測試櫃買指數歷史來源
 */
function debugTpexIndex() {
  var today = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
  var r = fetchTpexIndexHistory_([today], true);
  var keys = Object.keys(r.map).sort();
  Logger.log("來源：" + (r.source || "無") + "，共 " + keys.length + " 天" +
             (keys.length ? "，最新 " + keys[keys.length - 1] + " = " + r.map[keys[keys.length - 1]] : ""));
}

/**
 * 【補上資產曲線的櫃買指數】I 欄空白的列，向資料來源補抓當天櫃買指數收盤
 */
function fillEquityTpex2() { fillEquityTpex("2"); }

function fillEquityTpex(pocketKey) {
  var pk = pocketCfg_(pocketKey);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(pk.equitySheet);
  if (!sh || sh.getLastRow() < 2) { Logger.log("資產曲線沒有資料"); return; }
  var n = sh.getLastRow() - 1;
  var vals = sh.getRange(2, 1, n, EQUITY_HEADERS.length).getValues();
  var need = [];
  vals.forEach(function(r) { var k = equityDateKey_(r[0]); if (k && (r[8] === "" || r[8] === null)) need.push(k); });
  if (!need.length) { Logger.log("櫃買指數已完整，不需補抓"); return; }
  var res = fetchTpexIndexHistory_(need);
  var col = vals.map(function(r) {
    var k = equityDateKey_(r[0]);
    return [(r[8] === "" || r[8] === null) && res.map[k] ? res.map[k] : r[8]];
  });
  sh.getRange(2, 9, n, 1).setValues(col);
  clearMobileCache_();
  var filled = need.filter(function(k) { return res.map[k]; }).length;
  Logger.log("✅ 已補上 " + filled + " / " + need.length + " 天櫃買指數 (來源：" + (res.source || "無") + ")");
  try { ss.toast("已補上 " + filled + " / " + need.length + " 天櫃買指數", "資產曲線", 8); } catch (e) {}
}

/**
 * 取得加權指數歷史收盤 (並作為交易日曆)
 * 優先用旺得富 TSE000 日K，涵蓋不到的期間改向證交所 (FMTQIK 每日市場成交資訊) 按月抓取
 * @param {string[]} dates - yyyy/MM/dd 陣列
 * @return {Object} { map: {"yyyy/MM/dd": 指數}, okMonths: {"yyyyMM": true} }
 *   okMonths 記錄成功取得資料的月份，該月份中查不到指數的日期即為未開市
 */
function fetchTwseIndexHistory_(dates) {
  // 1. 旺得富加權指數日K (TSE000)：一次取得約兩年，同時作為交易日曆
  try {
    var rk = UrlFetchApp.fetch("https://wantrich.chinatimes.com/api/stock/stk_tw/TSE000/k1",
      { muteHttpExceptions: true });
    if (rk.getResponseCode() === 200) {
      var km = parseKline_(JSON.parse(rk.getContentText()));
      var kKeys = Object.keys(km).sort();
      var needMonths = {};
      (dates || []).forEach(function(d) { needMonths[d.slice(0, 4) + d.slice(5, 7)] = true; });
      // 所需月份都在日K涵蓋範圍內才採用 (避免早於兩年前的日期被誤判為未開市)
      var firstYm = kKeys.length ? kKeys[0].slice(0, 4) + kKeys[0].slice(5, 7) : "";
      var lastKey = kKeys.length ? kKeys[kKeys.length - 1] : "";
      // 下界 (firstYm) 與上界 (lastKey) 都要涵蓋，避免資料來源落後導致最近日期被誤判為未開市
      var covered = kKeys.length > 20 && Object.keys(needMonths).every(function(ym) {
        return ym >= firstYm && ym <= lastKey.slice(0, 4) + lastKey.slice(5, 7);
      });
      if (covered) {
        var okM = {};
        kKeys.forEach(function(k) { okM[k.slice(0, 4) + k.slice(5, 7)] = true; });
        return { map: km, okMonths: okM, lastKey: lastKey };
      }
    }
  } catch (eK) { Logger.log("旺得富 TSE000 失敗，改用證交所：" + eK.message); }

  // 2. 證交所 FMTQIK (按月)
  var months = {};
  dates.forEach(function(d) { months[d.slice(0, 4) + d.slice(5, 7)] = true; });
  var map = {};
  var okMonths = {};
  Object.keys(months).sort().forEach(function(ym) {
    var urls = [
      "https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date=" + ym + "01&response=json",
      "https://www.twse.com.tw/exchangeReport/FMTQIK?response=json&date=" + ym + "01"
    ];
    for (var u = 0; u < urls.length; u++) {
      try {
        var res = UrlFetchApp.fetch(urls[u], { muteHttpExceptions: true });
        if (res.getResponseCode() !== 200) continue;
        var j = JSON.parse(res.getContentText());
        if (!j || !j.data || !j.data.length) continue;
        var idxCol = 4;
        if (j.fields) {
          for (var f = 0; f < j.fields.length; f++) if (String(j.fields[f]).indexOf("加權") !== -1) idxCol = f;
        }
        j.data.forEach(function(row) {
          var m = String(row[0]).match(/(\d{2,3})\/(\d{1,2})\/(\d{1,2})/); // 民國年 115/06/01
          if (!m) return;
          var key = (parseInt(m[1], 10) + 1911) + "/" + ("0" + m[2]).slice(-2) + "/" + ("0" + m[3]).slice(-2);
          var v = parseFloat(String(row[idxCol]).replace(/,/g, ""));
          if (!isNaN(v)) map[key] = v;
        });
        okMonths[ym] = true;
        break;
      } catch (err) {
        Logger.log("證交所 " + ym + " 抓取失敗: " + err.message);
      }
    }
    Utilities.sleep(400); // 避免請求過快被證交所暫時封鎖
  });
  var mapKeys = Object.keys(map).sort();
  return { map: map, okMonths: okMonths, lastKey: mapKeys.length ? mapKeys[mapKeys.length - 1] : "" };
}

/**
 * 判斷某日期 (yyyy/MM/dd) 是否為有開市的交易日
 * 回傳 true (確認開市) / false (確認未開市) / null (無法確認，呼叫端請勿當成「已確認開市」處理)
 * 1. 週末、CONFIG.HOLIDAYS → false (未開市)
 * 2. 今天 → 以 isMarketOpenToday_() 即時判斷 (證交所當日資料收盤後才會出現)
 * 3. 證交所該月資料有取得「且」日期未超過資料來源的最新涵蓋日 → 有指數才算開市 (可排除國定假日、颱風假)
 * 4. 該月資料取得失敗，或日期超過資料來源最新涵蓋日 (資料來源落後) → null，無法確認
 */
function isTradingDateKey_(dateKey, ixRes, todayKey) {
  var m = String(dateKey).match(/^(\d{4})\/(\d{2})\/(\d{2})$/);
  if (!m) return false;
  var dow = new Date(+m[1], +m[2] - 1, +m[3]).getDay();
  if (dow === 0 || dow === 6) return false;
  var loose = (+m[1]) + "/" + (+m[2]) + "/" + (+m[3]);
  if (CONFIG.HOLIDAYS.indexOf(loose) !== -1 || CONFIG.HOLIDAYS.indexOf(dateKey) !== -1) return false;
  if (dateKey === todayKey) return isMarketOpenToday_();
  if (ixRes && ixRes.okMonths[m[1] + m[2]]) {
    if (ixRes.lastKey && dateKey > ixRes.lastKey) return null; // 資料來源尚未涵蓋到此日 (落後)，無法確認
    return !!ixRes.map[dateKey];
  }
  return null; // 該月資料驗證失敗，無法確認是否開市 (不再預設視為開市)
}

/**
 * 【一鍵設定排程】執行此函式可自動設定「每天晚上」定時執行每日快照。
 * 錢袋1、錢袋2 分別用獨立的觸發器 (23:00 / 23:10)，兩者互不影響，
 * 避免其中一個錢袋處理較久或被行情 API 限流時，另一個錢袋的「資產曲線」整天漏記錄
 * (之前錢袋2 的績效曲線曾經連續好幾個交易日沒有資料，就是因為兩個錢袋擠在同一次執行裡)。
 */
function setupDailyRecordTrigger() {
  // 先清除舊有的相同觸發器 (包含舊版合併在一起的 recordDailySnapshot 觸發器)，避免重複執行
  var triggers = ScriptApp.getProjectTriggers();
  var oldHandlers = { "recordDailySnapshot": 1, "recordDailySnapshotPocket1_": 1, "recordDailySnapshotPocket2_": 1 };
  for (var i = 0; i < triggers.length; i++) {
    if (oldHandlers[triggers[i].getHandlerFunction()]) {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }

  // 錢袋1：每日 23:00
  ScriptApp.newTrigger("recordDailySnapshotPocket1_")
    .timeBased()
    .atHour(23)
    .everyDays(1)
    .inTimezone("Asia/Taipei")
    .create();

  // 錢袋2：每日 23:10 (錯開 10 分鐘，各自有獨立的執行時間額度/行情請求節奏)
  ScriptApp.newTrigger("recordDailySnapshotPocket2_")
    .timeBased()
    .atHour(23)
    .nearMinute(10)
    .everyDays(1)
    .inTimezone("Asia/Taipei")
    .create();

  Logger.log("✅ 已成功建立「錢袋1 (23:00) / 錢袋2 (23:10)」各自獨立的每日自動記錄觸發器！");
}

/**
 * 通用百分比標準化工具函式：
 * 自動識別帶 % 字串 (如 "1.76%") 或 Google 試算表底層小數 (如 0.0322 轉為 +3.22%)
 */
function formatRatePercent(rawVal, withSign) {
  if (rawVal === undefined || rawVal === null || rawVal === "" || rawVal === "-") return "-";
  var s = String(rawVal).trim();

  // 情況 1：原本文字已經帶有 % 符號 (例如 "3.22%", "幅度: 0.07%")
  if (s.indexOf("%") !== -1) {
    var match = s.match(/([+-]?\d+(?:\.\d+)?)\s*%/);
    if (match) {
      var n = parseFloat(match[1]);
      if (isNaN(n)) return "-";
      return (withSign && n > 0 ? "+" : "") + n.toFixed(2) + "%";
    }
  }

  // 情況 2：純數值 (Google 試算表 getValues 傳回的底層小數，如 0.0322 或 -0.2208)
  var num = parseFloat(s.replace(/,/g, ""));
  if (isNaN(num)) return "-";

  // 乘上 100 轉為真實百分比
  var pct = num * 100.0;
  return (withSign && pct > 0 ? "+" : "") + pct.toFixed(2) + "%";
}

/**
 * 純函式：標準化外盤比率 (支援 "56.2%" 字串或 Google 試算表 0.562 底層小數或 56.2 數值)
 */
function parseOuterRatio_(rawVal) {
  if (rawVal === undefined || rawVal === null || rawVal === "" || rawVal === "-") {
    return { text: "-", num: null };
  }
  var s = String(rawVal).trim();
  if (!s || s === "-") return { text: "-", num: null };
  if (s.indexOf("%") !== -1) {
    var m = s.match(/([+-]?\d+(?:\.\d+)?)\s*%/);
    if (!m) return { text: "-", num: null };
    var n = parseFloat(m[1]);
    if (isNaN(n) || n < 0) return { text: "-", num: null };
    return { text: n.toFixed(1) + "%", num: Number(n.toFixed(1)) };
  }
  var v = parseFloat(s.replace(/,/g, ""));
  if (isNaN(v) || v < 0) return { text: "-", num: null };
  var pct = v <= 1 ? v * 100.0 : v;
  return { text: pct.toFixed(1) + "%", num: Number(pct.toFixed(1)) };
}

/**
 * 純函式：估算或讀取單筆已平倉交易之交易成本 (買賣手續費 + 證交稅)
 * 優先取 lot 上已帶的明確欄位 (tradeCost / fee+tax / buyFee+sellFee+tax)，
 * 若無則由結算成本 (含買手續費) 與賣出應收付 (扣賣手續費與證交稅後淨額) 依台股公定費率反推 (未計券商手續費折扣)。
 * 證交稅率：ETF (00 開頭) 0.1%、現股當沖 (買日 = 賣日、非 ETF) 0.15%、一般個股 0.3%。
 */
function estimateLotTradeCost_(l, baseCost, proceeds, isDayTrade) {
  if (!l) return 0;
  if (typeof l.tradeCost === "number" && !isNaN(l.tradeCost)) return Math.max(0, l.tradeCost);
  if (l.buyFee !== undefined || l.sellFee !== undefined || l.fee !== undefined || l.tax !== undefined) {
    var explicitCost = (Number(l.buyFee) || 0) + (Number(l.sellFee) || 0) + (Number(l.fee) || 0) + (Number(l.tax) || 0);
    return Math.max(0, explicitCost);
  }
  var costVal = baseCost !== undefined ? baseCost : (Number(l.settleCost) || Number(l.cost) || 0);
  var procVal = proceeds !== undefined ? proceeds : (Number(l.proceeds) || 0);
  var buyFee = 0, sellFee = 0, sellTax = 0;
  if (costVal > 0) {
    var buyGross = costVal / (1 + 0.001425);
    buyFee = Math.max(20, Math.floor(buyGross * 0.001425));
  }
  if (procVal > 0) {
    var isEtf = /^00/.test(String(l.code || "").trim());
    var dayFlag = isDayTrade !== undefined
      ? Boolean(isDayTrade)
      : Boolean(l.buy && l.sell && String(l.buy).trim().replace(/-/g, "/") === String(l.sell).trim().replace(/-/g, "/"));
    var taxRate = isEtf ? 0.001 : (dayFlag ? 0.0015 : 0.003);
    var sellGross = procVal / (1 - 0.001425 - taxRate);
    sellFee = Math.max(20, Math.floor(sellGross * 0.001425));
    sellTax = Math.floor(sellGross * taxRate);
  }
  return buyFee + sellFee + sellTax;
}

/**
 * 純函式 (1-4)：統計已平倉部位之交易績效檢討指標
 * @param {Array<Object>} lots - readTradeLots_ 回傳之批次陣列
 * @param {Object} [opts] - 選填篩選條件 { startDate: "yyyy/MM/dd", endDate: "yyyy/MM/dd" }
 */
function computeTradeStats_(lots, opts) {
  opts = opts || {};
  var normDate = function(v) {
    if (!v) return "";
    var m = String(v).trim().match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
    if (!m) return "";
    return m[1] + "/" + ("0" + m[2]).slice(-2) + "/" + ("0" + m[3]).slice(-2);
  };
  var diffDays = function(a, b) {
    var pa = normDate(a).split("/"), pb = normDate(b).split("/");
    if (pa.length !== 3 || pb.length !== 3) return 0;
    var utcA = Date.UTC(+pa[0], +pa[1] - 1, +pa[2]);
    var utcB = Date.UTC(+pb[0], +pb[1] - 1, +pb[2]);
    return Math.max(0, Math.round((utcB - utcA) / 86400000));
  };

  var startKey = normDate(opts.startDate);
  var endKey = normDate(opts.endDate);
  var closed = [];

  (Array.isArray(lots) ? lots : []).forEach(function(l) {
    if (!l) return;
    var sellKey = normDate(l.sell);
    if (!sellKey) return; // 未平倉部位不計入
    if (startKey && sellKey < startKey) return;
    if (endKey && sellKey > endKey) return;
    var buyKey = normDate(l.buy);
    var pnl = Number(l.pnl) || 0;
    var baseCost = Number(l.settleCost) || Number(l.cost) || 0;
    var proceeds = (l.proceeds !== undefined && l.proceeds !== null && Number(l.proceeds) > 0)
      ? Number(l.proceeds)
      : (baseCost > 0 ? baseCost + pnl : 0);
    var pnlPct = baseCost > 0 ? (pnl / baseCost * 100) : 0;
    var isDayTrade = Boolean(buyKey && sellKey && buyKey === sellKey);
    var holdDays = (buyKey && sellKey) ? diffDays(buyKey, sellKey) : 0;
    var tCost = estimateLotTradeCost_(l, baseCost, proceeds, isDayTrade);
    closed.push({
      code: String(l.code || ""),
      buy: buyKey,
      sell: sellKey,
      shares: Number(l.shares) || 0,
      baseCost: baseCost,
      proceeds: proceeds,
      pnl: pnl,
      pnlPct: pnlPct,
      holdDays: holdDays,
      isDayTrade: isDayTrade,
      tradeCost: tCost
    });
  });

  var count = closed.length;
  var winLots = closed.filter(function(x) { return x.pnl > 0; });
  var lossLots = closed.filter(function(x) { return x.pnl < 0; });
  var evenLots = closed.filter(function(x) { return x.pnl === 0; });

  var winCount = winLots.length;
  var lossCount = lossLots.length;
  var evenCount = evenLots.length;
  var decidedCount = winCount + lossCount; // 平手 (= 0) 另計、不計入勝率分母

  var winRateRatio = decidedCount > 0 ? (winCount / decidedCount) : null;
  var lossRateRatio = decidedCount > 0 ? (lossCount / decidedCount) : null;
  var winRate = winRateRatio !== null ? (winRateRatio * 100) : null;
  var lossRate = lossRateRatio !== null ? (lossRateRatio * 100) : null;

  var totalGrossProfit = winLots.reduce(function(s, x) { return s + x.pnl; }, 0);
  var totalGrossLoss = lossLots.reduce(function(s, x) { return s + x.pnl; }, 0); // 負值或 0
  var totalPnl = closed.reduce(function(s, x) { return s + x.pnl; }, 0);

  var avgWin = winCount > 0 ? (totalGrossProfit / winCount) : null;
  var avgWinPct = winCount > 0 ? (winLots.reduce(function(s, x) { return s + x.pnlPct; }, 0) / winCount) : null;
  var avgLoss = lossCount > 0 ? (totalGrossLoss / lossCount) : null;
  var avgLossPct = lossCount > 0 ? (lossLots.reduce(function(s, x) { return s + x.pnlPct; }, 0) / lossCount) : null;

  var payoffRatio = (avgWin !== null && avgLoss !== null && Math.abs(avgLoss) > 0)
    ? (avgWin / Math.abs(avgLoss))
    : null;
  var payoffRatioPct = (avgWinPct !== null && avgLossPct !== null && Math.abs(avgLossPct) > 0)
    ? (avgWinPct / Math.abs(avgLossPct))
    : null;

  var expectancy = decidedCount > 0
    ? (winRateRatio * (avgWin || 0) - lossRateRatio * Math.abs(avgLoss || 0))
    : null;
  var expectancyPct = decidedCount > 0
    ? (winRateRatio * (avgWinPct || 0) - lossRateRatio * Math.abs(avgLossPct || 0))
    : null;

  // 持有天數 (日曆日)：當沖 (買日 = 賣日) 獨立小計，非當沖分成波段 (<= 180 日) 與長期 (> 180 日) 分別統計平均與中位數
  var calcAvgHold = function(arr) {
    return arr && arr.length > 0
      ? (arr.reduce(function(s, x) { return s + x.holdDays; }, 0) / arr.length)
      : null;
  };
  var calcMedianHold = function(arr) {
    if (!arr || !arr.length) return null;
    var sorted = arr.map(function(x) { return x.holdDays; }).sort(function(a, b) { return a - b; });
    var mid = Math.floor(sorted.length / 2);
    return (sorted.length % 2 === 1) ? sorted[mid] : ((sorted[mid - 1] + sorted[mid]) / 2);
  };
  var buildHoldBucket = function(bucketLots) {
    var bWins = bucketLots.filter(function(x) { return x.pnl > 0; });
    var bLosses = bucketLots.filter(function(x) { return x.pnl < 0; });
    var bEvens = bucketLots.filter(function(x) { return x.pnl === 0; });
    var bDecided = bWins.length + bLosses.length;
    return {
      count: bucketLots.length,
      winCount: bWins.length,
      lossCount: bLosses.length,
      evenCount: bEvens.length,
      winRate: bDecided > 0 ? (bWins.length / bDecided * 100) : null,
      totalPnl: bucketLots.reduce(function(s, x) { return s + x.pnl; }, 0),
      avgHoldDays: calcAvgHold(bucketLots),
      medianHoldDays: calcMedianHold(bucketLots),
      avgWinHoldDays: calcAvgHold(bWins),
      medianWinHoldDays: calcMedianHold(bWins),
      avgLossHoldDays: calcAvgHold(bLosses),
      medianLossHoldDays: calcMedianHold(bLosses)
    };
  };

  var nonDtWins = winLots.filter(function(x) { return !x.isDayTrade; });
  var nonDtLosses = lossLots.filter(function(x) { return !x.isDayTrade; });
  var avgWinHoldDays = nonDtWins.length > 0 ? calcAvgHold(nonDtWins) : (winLots.length > 0 ? 0 : null);
  var avgLossHoldDays = nonDtLosses.length > 0 ? calcAvgHold(nonDtLosses) : (lossLots.length > 0 ? 0 : null);
  var medianWinHoldDays = nonDtWins.length > 0 ? calcMedianHold(nonDtWins) : (winLots.length > 0 ? 0 : null);
  var medianLossHoldDays = nonDtLosses.length > 0 ? calcMedianHold(nonDtLosses) : (lossLots.length > 0 ? 0 : null);

  var swingLots = closed.filter(function(x) { return !x.isDayTrade && x.holdDays <= 180; });
  var longTermLots = closed.filter(function(x) { return !x.isDayTrade && x.holdDays > 180; });
  var swing = buildHoldBucket(swingLots);
  var longTerm = buildHoldBucket(longTermLots);

  // 當沖 (買日 = 賣日) 獨立小計
  var dtLots = closed.filter(function(x) { return x.isDayTrade; });
  var dtWins = dtLots.filter(function(x) { return x.pnl > 0; }).length;
  var dtLosses = dtLots.filter(function(x) { return x.pnl < 0; }).length;
  var dtEvens = dtLots.filter(function(x) { return x.pnl === 0; }).length;
  var dtDecided = dtWins + dtLosses;
  var dayTrade = {
    count: dtLots.length,
    winCount: dtWins,
    lossCount: dtLosses,
    evenCount: dtEvens,
    winRate: dtDecided > 0 ? (dtWins / dtDecided * 100) : null,
    totalPnl: dtLots.reduce(function(s, x) { return s + x.pnl; }, 0),
    tradeCost: dtLots.reduce(function(s, x) { return s + x.tradeCost; }, 0)
  };

  var tradeCost = closed.reduce(function(s, x) { return s + x.tradeCost; }, 0);
  var costToProfitPct = totalGrossProfit > 0 ? (tradeCost / totalGrossProfit * 100) : null;
  var costToNetPnlPct = totalPnl > 0 ? (tradeCost / totalPnl * 100) : null;

  return {
    count: count,
    winCount: winCount,
    lossCount: lossCount,
    evenCount: evenCount,
    decidedCount: decidedCount,
    winRate: winRate,
    lossRate: lossRate,
    avgWin: avgWin,
    avgWinPct: avgWinPct,
    avgLoss: avgLoss,
    avgLossPct: avgLossPct,
    payoffRatio: payoffRatio,
    payoffRatioPct: payoffRatioPct,
    expectancy: expectancy,
    expectancyPct: expectancyPct,
    avgWinHoldDays: avgWinHoldDays,
    avgLossHoldDays: avgLossHoldDays,
    medianWinHoldDays: medianWinHoldDays,
    medianLossHoldDays: medianLossHoldDays,
    swing: swing,
    longTerm: longTerm,
    dayTrade: dayTrade,
    tradeCost: tradeCost,
    totalGrossProfit: totalGrossProfit,
    totalGrossLoss: totalGrossLoss,
    totalPnl: totalPnl,
    costToProfitPct: costToProfitPct,
    costToNetPnlPct: costToNetPnlPct
  };
}

/**
 * 純函式 (1-5)：最大回撤口徑修正
 * - mine 為時間加權累計報酬%，淨值 NAV = 1 + mine / 100
 * - 回撤 = NAV_t / NAV_peak - 1
 * - 另算回撤持續交易日數 (peak -> trough) 與恢復交易日數 (trough -> recovery；未恢復標「尚未恢復」)
 */
function computeMaxDrawdown_(series, dates) {
  var arr = Array.isArray(series) ? series : [];
  var n = arr.length;
  if (n < 2) {
    return {
      maxDd: 0, maxDdPct: 0, maxDdRatio: 0,
      peakIdx: 0, troughIdx: 0, recoveryIdx: null,
      ddStartI: 0, ddEndI: 0,
      recovered: true, durationDays: 0, recoveryDays: 0,
      recoveryText: "無回撤", maxDdText: "0.0%"
    };
  }

  var navs = new Array(n);
  var ds = new Array(n);
  for (var i = 0; i < n; i++) {
    var item = arr[i];
    var m = (item !== null && typeof item === "object") ? item.mine : item;
    var d = (item !== null && typeof item === "object" && item.d !== undefined) ? item.d : (Array.isArray(dates) ? dates[i] : null);
    var mNum = (m === null || m === undefined || isNaN(m)) ? null : Number(m);
    navs[i] = mNum === null ? null : (1 + mNum / 100);
    ds[i] = d || null;
  }

  var peakNav = -Infinity, curPeakIdx = 0;
  var maxDdRatio = 0, ddStartI = 0, ddEndI = 0;

  for (var j = 0; j < n; j++) {
    var nav = navs[j];
    if (nav === null || nav <= 0) continue;
    if (nav > peakNav) {
      peakNav = nav;
      curPeakIdx = j;
    }
    if (peakNav > 0) {
      var ddRatio = (nav / peakNav) - 1;
      if (ddRatio < maxDdRatio - 1e-12) {
        maxDdRatio = ddRatio;
        ddStartI = curPeakIdx;
        ddEndI = j;
      }
    }
  }

  if (maxDdRatio >= -1e-9 || ddEndI <= ddStartI) {
    return {
      maxDd: 0, maxDdPct: 0, maxDdRatio: 0,
      peakIdx: 0, troughIdx: 0, recoveryIdx: null,
      ddStartI: 0, ddEndI: 0,
      recovered: true, durationDays: 0, recoveryDays: 0,
      recoveryText: "無回撤", maxDdText: "0.0%"
    };
  }

  var targetNav = navs[ddStartI];
  var recoveryIdx = null;
  for (var k = ddEndI + 1; k < n; k++) {
    if (navs[k] !== null && navs[k] >= targetNav - 1e-9) {
      recoveryIdx = k;
      break;
    }
  }

  var maxDdPct = maxDdRatio * 100;
  var durationDays = ddEndI - ddStartI;
  var recovered = recoveryIdx !== null;
  var recoveryDays = recovered ? (recoveryIdx - ddEndI) : null;
  var recoveryText = recovered ? ("恢復 " + recoveryDays + " 日") : "尚未恢復";
  var maxDdText = maxDdPct.toFixed(1) + "%（回撤 " + durationDays + " 日・" + recoveryText + "）";

  return {
    maxDd: maxDdPct,
    maxDdPct: maxDdPct,
    maxDdRatio: maxDdRatio,
    peakIdx: ddStartI,
    troughIdx: ddEndI,
    recoveryIdx: recoveryIdx,
    ddStartI: ddStartI,
    ddEndI: ddEndI,
    peakDate: ds[ddStartI] || null,
    troughDate: ds[ddEndI] || null,
    recoveryDate: recovered ? (ds[recoveryIdx] || null) : null,
    recovered: recovered,
    durationDays: durationDays,
    recoveryDays: recoveryDays,
    recoveryText: recoveryText,
    maxDdText: maxDdText
  };
}

/**
 * 取得手機端儀表板數據 (V8 版本：全面修正所有百分比與大盤走勢解析)
 */
/* =====================================================================
 * ★ 每日情報 (外部研究流程寫入 → 網頁「情報」頁籤顯示) ★
 * 權杖：指令碼屬性 INTEL_TOKEN (與 WEBAPP_TOKEN 分開；只能寫情報、讀代號清單，不會拿到任何金額)
 * ===================================================================== */
var INTEL_SHEET_NAME = "每日情報";
var INTEL_HEADERS = ["日期", "時段", "分類", "代號", "名稱", "標題", "摘要", "數值", "來源網址", "來源名稱", "來源等級", "時間碼", "需查證", "寫入時間", "部分", "原標題"];
var INTEL_KEEP_DAYS = 30;
var INTEL_MAX_ITEMS = 300;
var INTEL_CATS = ["摘要", "大盤", "個股", "題材", "三大法人", "月營收", "美股", "ADR", "股癌", "交叉比對", "待查證"];
// 七個獨立更新的部分：各自只保留「最新一次」的資料，互不覆蓋
// 「台股」保留給外部研究流程；階段 3 AI 個股摘要寫入「消息摘要」、題材摘要寫入「題材消息」、異常與參數建議寫入「通知」
var INTEL_PARTS = ["台股", "美股", "podcast", "籌碼財報", "題材消息", "消息摘要", "通知"];
var AI_SUMMARY_ALLOWED_PARTS = ["消息摘要", "題材消息", "通知"];

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function getAllAuthTokens_() {
  var props = PropertiesService.getScriptProperties();
  return {
    webapp: String((props && props.getProperty("WEBAPP_TOKEN")) || "").trim(),
    intel: String((props && props.getProperty("INTEL_TOKEN")) || "").trim(),
    aiSummary: String((props && props.getProperty("AI_SUMMARY_TOKEN")) || "").trim()
  };
}

/**
 * F1：唯讀診斷指令碼屬性中的權杖設定狀態（僅回傳布林值與長度是否達標，絕不回傳任何權杖值、片段或雜湊）
 */
function diagnoseTokenConfig() {
  var t = getAllAuthTokens_();
  return {
    webappSet: Boolean(t.webapp.length > 0),
    webappLen16: Boolean(t.webapp.length >= 16),
    intelSet: Boolean(t.intel.length > 0),
    intelLen16: Boolean(t.intel.length >= 16),
    aiSet: Boolean(t.aiSummary.length > 0),
    aiLen16: Boolean(t.aiSummary.length >= 16),
    webappEqIntel: Boolean(t.webapp.length > 0 && t.webapp === t.intel),
    aiEqWebapp: Boolean(t.aiSummary.length > 0 && t.aiSummary === t.webapp),
    aiEqIntel: Boolean(t.aiSummary.length > 0 && t.aiSummary === t.intel)
  };
}

function checkWebappToken_(given) {
  var g = String(given || "").trim();
  var t = getAllAuthTokens_();
  return t.webapp.length >= 16 && g === t.webapp;
}

function checkIntelToken_(given) {
  var g = String(given || "").trim();
  var t = getAllAuthTokens_();
  return t.intel.length >= 16 && g === t.intel;
}

function checkAiSummaryToken_(given) {
  var g = String(given || "").trim();
  var t = getAllAuthTokens_();
  if (t.aiSummary.length < 16 || g !== t.aiSummary) return false;
  // F1：只有 AI_SUMMARY_TOKEN 與 WEBAPP_TOKEN 或 INTEL_TOKEN 同值時回傳 false（停用 AI 角色，不影響既有功能）
  if (t.aiSummary === t.webapp || t.aiSummary === t.intel) return false;
  return true;
}

function intelStr_(v, maxLen) {
  var s = (v === undefined || v === null) ? "" : String(v);
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim();
  if (/^[=+\-@]/.test(s)) s = "'" + s;          // 防止被試算表當成公式
  return s.length > maxLen ? s.substring(0, maxLen) : s;
}

function sanitizeMcpSheetCell_(v) {
  if (v === null) return "";
  if (typeof v !== "string") return v;
  var cleaned = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  if (/^[\s\uFEFF\u00A0]*[=+\-@]/.test(cleaned)) return "'" + cleaned;
  return cleaned;
}

function isValidMcpCellValue_(v) {
  return (
    v === null ||
    typeof v === "string" ||
    (typeof v === "number" && isFinite(v)) ||
    typeof v === "boolean"
  );
}

/**
 * C9：驗證並消毒 replace / append 的二維陣列（必須為非空矩形二維陣列、儲存格僅限字串/有限數字/布林/null、總儲存格數 <= 50,000）
 */
function validateAndSanitizeMcpRows_(rawRows) {
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    return { ok: false, error: "invalid_rows: must be a non-empty 2D array" };
  }
  if (!Array.isArray(rawRows[0]) || rawRows[0].length === 0) {
    return { ok: false, error: "invalid_rows: first row must be a non-empty array" };
  }
  var colCount = rawRows[0].length;
  var totalCells = rawRows.length * colCount;
  if (totalCells > 50000) {
    return { ok: false, error: "too_many_cells: exceeds 50000 limit" };
  }
  var sanitized = new Array(rawRows.length);
  for (var i = 0; i < rawRows.length; i++) {
    var row = rawRows[i];
    if (!Array.isArray(row) || row.length !== colCount) {
      return { ok: false, error: "invalid_rows: row " + i + " length mismatch" };
    }
    var outRow = new Array(colCount);
    for (var j = 0; j < colCount; j++) {
      var cell = row[j];
      if (!isValidMcpCellValue_(cell)) {
        return { ok: false, error: "invalid_cell_type at [" + i + "," + j + "]" };
      }
      outRow[j] = sanitizeMcpSheetCell_(cell);
    }
    sanitized[i] = outRow;
  }
  return { ok: true, rows: sanitized, colCount: colCount };
}

/** GET ?api=codes&token=INTEL_TOKEN → 持股代號與名稱 (不含任何金額) */
function getIntelCodeList_() {
  var data = getMobileWatchlistData(false, "holdings");
  var codes = ((data && data.stocks) || []).map(function(s) { return { code: s.code, name: s.name }; });
  var props = PropertiesService.getScriptProperties();
  return {
    ok: true,
    codes: codes,
    lastPodcastEp: props.getProperty("INTEL_LAST_PODCAST_EP") || "",
    today: Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd")
  };
}

/**
 * R1-2 & C1：後端獨立驗證並正規化 AI 摘要與題材寫入項目（消息摘要、題材消息、通知）
 * - 先把每筆資料正規化成不可變的「已驗證物件」：所有文字欄位必須為字串（或未提供）並 trim；
 *   cat 與 level 必須完全符合白名單（含前後空白視為違規）；長度超過上限即違規，不截斷；
 *   url 必須為正規化後的結果；verify 必須為布林值。
 * - 若有任一筆違規，回傳 { ok: false, error, violations } 拒絕整批寫入，不做靜默降級或部分寫入。
 * - C6：violations 僅回傳結構化違規類型（冒號前代碼），不夾帶外部網址或外部文字。
 */
var INTEL_SUMMARY_MAX_LEN = 1500;

function validateBackendAiIntelItems_(part, items, opts) {
  opts = opts || {};
  var violations = [];
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: "no_items", violations: ["empty_items"], normalizedItems: [] };
  }
  if (items.length > 60) {
    return { ok: false, error: "too_many_items", violations: ["exceeded_ai_batch_limit"], normalizedItems: [] };
  }

  var ss = opts.ss || null;
  try { if (!ss && typeof SpreadsheetApp !== "undefined") ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (eS) {}

  var rawUrlMap = opts.rawUrlMap || null;
  if (part === "消息摘要" || part === "題材消息") {
    if (!rawUrlMap && ss) {
      var rawRows = [];
      try { rawRows = readRawNews_(ss, 30); } catch (eR) { rawRows = []; }
      rawUrlMap = {};
      rawRows.forEach(function(r) {
        var normU = typeof validateAndNormalizeHttpsUrl_ === "function" ? validateAndNormalizeHttpsUrl_(r.url) : String(r.url || "").trim();
        if (normU) {
          rawUrlMap[normU] = {
            level: r.level === "官方" ? "官方" : "第三方",
            src: String(r.src || "").trim(),
            title: String(r.title || "").trim()
          };
        }
      });
    }
    // F2：寫入「消息摘要」或「題材消息」時，若讀不到原始新聞或來源集合為空，一律 fail-closed 整批拒絕
    if (!rawUrlMap || Object.keys(rawUrlMap).length === 0) {
      return { ok: false, error: "raw_news_unavailable", violations: ["raw_news_unavailable"], normalizedItems: [] };
    }
  }

  var confirmedSet = opts.confirmedThemesSet || null;
  if (part === "題材消息") {
    if (!confirmedSet && ss) {
      confirmedSet = {};
      try {
        var thParsed = readThemeMapping_(ss);
        ((thParsed && thParsed.confirmedThemes) || []).forEach(function(th) {
          confirmedSet[th] = true;
        });
      } catch (eT) {}
    }
    // F2：寫入「題材消息」時，若沒有任何已確認題材，一律 fail-closed 整批拒絕
    if (!confirmedSet || Object.keys(confirmedSet).length === 0) {
      return { ok: false, error: "no_confirmed_themes", violations: ["no_confirmed_themes"], normalizedItems: [] };
    }
  }

  var allowedItemKeys = {
    cat: 1, code: 1, name: 1, theme: 1, title: 1, origTitle: 1, summary: 1, value: 1,
    url: 1, src: 1, level: 1, tc: 1, verify: 1
  };
  var stringFields = ["cat", "code", "name", "theme", "title", "origTitle", "summary", "value", "url", "src", "level", "tc"];
  var ctrlRe = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;
  var inferenceRe = /傳聞|市場傳|外傳|據傳|據悉|預估|推論|可能|疑似|恐將|傳將/;
  var escFormulaStrict = function(s) {
    return /^[=+\-@]/.test(s) ? "'" + s : s;
  };

  var normalizedItems = [];

  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    if (!it || typeof it !== "object" || Array.isArray(it)) {
      violations.push("item[" + i + "]: not_object");
      continue;
    }
    var keys = Object.keys(it);
    for (var k = 0; k < keys.length; k++) {
      if (!allowedItemKeys[keys[k]]) {
        violations.push("item[" + i + "]: unexpected_field");
      }
    }

    // C1：嚴格檢查型別（verify 必須為 boolean；其餘欄位若提供必須為 string，不得為陣列/數字/物件）
    if (typeof it.verify !== "boolean") {
      violations.push("item[" + i + "]: verify_must_be_boolean");
    }
    for (var sf = 0; sf < stringFields.length; sf++) {
      var fName = stringFields[sf];
      var fVal = it[fName];
      if (fVal !== undefined && fVal !== null && typeof fVal !== "string") {
        violations.push("item[" + i + "]: non_string_field_" + fName);
      } else if (typeof fVal === "string" && ctrlRe.test(fVal)) {
        violations.push("item[" + i + "]: control_chars_in_" + fName);
      }
    }

    // C1：cat 與 level 不得含前後空白，且必須完全符合白名單
    var rawCat = typeof it.cat === "string" ? it.cat : "";
    var rawLevel = typeof it.level === "string" ? it.level : "";
    if (rawCat !== rawCat.trim()) {
      violations.push("item[" + i + "]: cat_whitespace_not_allowed");
    }
    if (rawLevel !== rawLevel.trim()) {
      violations.push("item[" + i + "]: level_whitespace_not_allowed");
    }

    var cat = rawCat.trim();
    var levelVal = rawLevel.trim();
    var title = (typeof it.title === "string" ? it.title : "").trim();
    var origTitle = (typeof it.origTitle === "string" ? it.origTitle : "").trim();
    var summary = (typeof it.summary === "string" ? it.summary : "").trim();
    var value = (typeof it.value === "string" ? it.value : "").trim();
    var rawCode = (typeof it.code === "string" ? it.code : "").trim();
    var rawName = (typeof it.name === "string" ? it.name : "").trim();
    var rawTheme = (typeof it.theme === "string" ? it.theme : "").trim();
    var itemName = rawName || rawTheme || "";
    var rawUrl = (typeof it.url === "string" ? it.url : "").trim();
    var src = (typeof it.src === "string" ? it.src : "").trim();
    var tc = (typeof it.tc === "string" ? it.tc : "").trim();

    if (INTEL_CATS.indexOf(cat) < 0) {
      violations.push("item[" + i + "]: invalid_cat");
    }
    if (levelVal !== "官方" && levelVal !== "第三方") {
      violations.push("item[" + i + "]: invalid_level");
    }

    // C1 & s17 U6：嚴格檢查各欄位長度上限（AI 消息摘要與題材消息之 title 為 24 字以內結論句，超過即違規，絕不截斷）
    var escTitle = escFormulaStrict(title);
    var escOrigTitle = escFormulaStrict(origTitle);
    var escSummary = escFormulaStrict(summary);
    var escValue = escFormulaStrict(value);
    var escName = escFormulaStrict(itemName);
    var escSrc = escFormulaStrict(src);
    var escTc = escFormulaStrict(tc);
    var normCode = normalizeCode_(rawCode);

    var titleMaxLen = part === "通知" ? 200 : 24;
    var summaryMaxLen = part === "通知" ? INTEL_SUMMARY_MAX_LEN : 600;
    if (!title || title.length > titleMaxLen || escTitle.length > (titleMaxLen + 1)) violations.push("item[" + i + "]: bad_title_length");
    if (origTitle.length > 300 || escOrigTitle.length > 301) violations.push("item[" + i + "]: orig_title_too_long");
    if (!summary || summary.length > summaryMaxLen || escSummary.length > summaryMaxLen) violations.push("item[" + i + "]: summary_too_long");
    if (value.length > 200 || escValue.length > 200) violations.push("item[" + i + "]: value_too_long");
    if (rawCode.length > 12 || normCode.length > 12 || (rawCode && !normCode)) violations.push("item[" + i + "]: bad_code_length");
    if (itemName.length > 40 || escName.length > 40) violations.push("item[" + i + "]: name_too_long");
    if (src.length > 80 || escSrc.length > 80) violations.push("item[" + i + "]: src_too_long");
    if (tc.length > 60 || escTc.length > 60) violations.push("item[" + i + "]: tc_too_long");

    var normUrl = "";
    if (part === "通知") {
      if (cat !== "待查證") violations.push("item[" + i + "]: notice_cat_must_be_待查證");
      if (title.indexOf("【通知】") !== 0) violations.push("item[" + i + "]: notice_title_must_start_with_【通知】");
      if (it.verify !== true) violations.push("item[" + i + "]: verify_must_be_true_for_non_official_or_inference");
      if (rawUrl) {
        normUrl = typeof validateAndNormalizeHttpsUrl_ === "function" ? validateAndNormalizeHttpsUrl_(rawUrl) : "";
        if (!normUrl || normUrl.length > 500) violations.push("item[" + i + "]: bad_notice_url");
      }
    } else {
      if (part === "題材消息") {
        if (cat !== "題材") violations.push("item[" + i + "]: theme_part_cat_must_be_題材");
        if (!itemName) {
          violations.push("item[" + i + "]: missing_theme_name");
        } else if (confirmedSet && Object.keys(confirmedSet).length > 0 && !confirmedSet[itemName]) {
          violations.push("item[" + i + "]: unconfirmed_theme");
        }
      } else if (part === "消息摘要") {
        if (cat !== "個股" && cat !== "待查證") {
          violations.push("item[" + i + "]: stock_summary_invalid_cat");
        }
      }

      if (!origTitle) {
        violations.push("item[" + i + "]: missing_orig_title");
      }

      normUrl = typeof validateAndNormalizeHttpsUrl_ === "function"
        ? validateAndNormalizeHttpsUrl_(rawUrl)
        : (/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(rawUrl) ? rawUrl : "");
      if (!normUrl || normUrl.length > 500) {
        violations.push("item[" + i + "]: invalid_or_missing_https_url");
      } else if (rawUrlMap && Object.keys(rawUrlMap).length > 0) {
        var ref = rawUrlMap[normUrl];
        if (!ref) {
          violations.push("item[" + i + "]: url_not_in_raw_news");
        } else {
          if (levelVal !== ref.level) {
            violations.push("item[" + i + "]: level_mismatch");
          }
          if (ref.src && src !== ref.src) {
            violations.push("item[" + i + "]: src_mismatch");
          }
          // s17 U6：驗證 origTitle 必須完全等於「消息原始」中同一個 url 的標題，否則整批拒絕
          var expectedOrigTitle = String(ref.title || "").trim();
          if (!origTitle || origTitle !== expectedOrigTitle) {
            violations.push("item[" + i + "]: orig_title_mismatch");
          }
        }
      }

      var needsVerify = levelVal !== "官方" || cat === "待查證" || inferenceRe.test(title) || inferenceRe.test(summary);
      if (needsVerify && it.verify !== true) {
        violations.push("item[" + i + "]: verify_must_be_true_for_non_official_or_inference");
      }
    }

    var formattedCode = normCode;
    if (/^\d+$/.test(formattedCode)) formattedCode = "'" + formattedCode;
    normalizedItems.push(Object.freeze({
      cat: cat,
      code: formattedCode,
      name: escName,
      title: escTitle,
      origTitle: escOrigTitle,
      summary: escSummary,
      value: escValue,
      url: normUrl ? escFormulaStrict(normUrl) : "",
      src: escSrc,
      level: levelVal,
      tc: escTc,
      verify: it.verify === true ? "是" : ""
    }));
  }

  if (violations.length > 0) {
    return { ok: false, error: "ai_validation_failed", violations: violations, normalizedItems: [] };
  }
  return { ok: true, violations: [], normalizedItems: normalizedItems };
}

/**
 * 寫入某一「部分」的情報資料 (共用邏輯：HTTP doPost 與伺服器端自動抓取 [如 collectFinMindIntel] 都呼叫這個函式)。
 * part 必須是 INTEL_PARTS 之一；date 為 "yyyy/MM/dd"；items 格式同 doPost 的 items。
 * 只會取代「同一部分」的舊資料，其他部分維持原狀繼續顯示；超過 30 天的資料一律清除 (不分部分)。
 */
function writeIntelPart_(part, date, session, items, podcastEp, opts) {
  if (INTEL_PARTS.indexOf(part) < 0) return { ok: false, error: "bad_part", allowed: INTEL_PARTS };
  if (!/^\d{4}\/\d{2}\/\d{2}$/.test(String(date))) return { ok: false, error: "bad_date" };
  session = session === "早盤" ? "早盤" : "盤後";
  items = Array.isArray(items) ? items : [];
  if (items.length === 0) return { ok: false, error: "no_items" };
  if (items.length > INTEL_MAX_ITEMS) return { ok: false, error: "too_many_items" };

  var now = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
  var rows = [], rejected = 0;

  // R1-2, C1 & C2：寫入 AI 相關 part（消息摘要、題材消息、通知）一律強制執行後端驗證（已移除 skipBackendAiValidation），
  // 並只寫入正規化後的不可變已驗證物件；只要有任一筆違規或被拒即整批拒絕，舊資料保持不變。
  if (AI_SUMMARY_ALLOWED_PARTS.indexOf(part) >= 0) {
    var aiCheck = validateBackendAiIntelItems_(part, items, opts);
    if (!aiCheck.ok) {
      return { ok: false, error: aiCheck.error, violations: aiCheck.violations };
    }
    if (!Array.isArray(aiCheck.normalizedItems) || aiCheck.normalizedItems.length !== items.length) {
      return { ok: false, error: "ai_validation_failed", violations: ["normalized_count_mismatch"] };
    }
    aiCheck.normalizedItems.forEach(function(nit) {
      rows.push([
        date, session, nit.cat, nit.code, nit.name, nit.title,
        nit.summary, nit.value, nit.url, nit.src, nit.level, nit.tc, nit.verify, now, part, nit.origTitle || ""
      ]);
    });
  } else {
    var buildNonAiRow = function(it) {
      if (!it || typeof it !== "object") return null;
      var cat = INTEL_CATS.indexOf(String(it.cat)) >= 0 ? String(it.cat) : "";
      var title = intelStr_(it.title, 200);
      if (!cat || !title) return null;
      var rawUrlStr = String(it.url || "").trim();
      var normU = "";
      if (rawUrlStr) {
        normU = typeof validateAndNormalizeHttpsUrl_ === "function"
          ? validateAndNormalizeHttpsUrl_(rawUrlStr)
          : (/^https:\/\//i.test(rawUrlStr) ? intelStr_(rawUrlStr, 500) : "");
      }
      var url = normU ? intelStr_(normU, 500) : "";
      var level = it.level === "官方" ? "官方" : (it.level === "第三方" ? "第三方" : "");
      var tc = intelStr_(it.tc, 60) || (cat === "股癌" ? "無時間碼" : "");
      var verify = (it.verify === true || level === "第三方" || cat === "待查證") ? "是" : "";
      var code = normalizeCode_(intelStr_(it.code, 12));
      if (/^\d+$/.test(code)) code = "'" + code;          // 強制存成文字，保留 00881 的前導 0
      var itemName = intelStr_(it.name || it.theme || "", 40);
      var origTitle = intelStr_(it.origTitle || "", 300);
      return [date, session, cat, code, itemName, title,
        intelStr_(it.summary, INTEL_SUMMARY_MAX_LEN), intelStr_(it.value, 200), url, intelStr_(it.src, 80), level, tc, verify, now, part, origTitle];
    };
    items.forEach(function(it) {
      var built = buildNonAiRow(it);
      if (!built) { rejected++; return; }
      rows.push(built);
    });
    if (rows.length === 0) return { ok: false, error: "all_items_rejected", rejected: rejected };
    if (opts && Array.isArray(opts.telegramItems)) {
      var customTgRows = [];
      opts.telegramItems.forEach(function(tgIt) {
        var bRow = buildNonAiRow(tgIt);
        if (bRow) customTgRows.push(bRow);
      });
      opts._builtTelegramRows = customTgRows;
    }
  }

  var writeResult = null;
  var actualNewRowsForTelegram = [];
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: "busy" };
  try {
    var ss = null;
    var sh = null;
    var last = 0;
    var existingRawVals = [];
    try {
      ss = SpreadsheetApp.getActiveSpreadsheet();
      sh = ss.getSheetByName(INTEL_SHEET_NAME);
      if (sh) {
        last = sh.getLastRow();
        if (last >= 2) {
          var readColsW = Math.min(INTEL_HEADERS.length, Math.max(1, typeof sh.getLastColumn === "function" ? sh.getLastColumn() : INTEL_HEADERS.length));
          existingRawVals = sh.getRange(2, 1, last - 1, readColsW).getValues();
          if (!Array.isArray(existingRawVals)) throw new Error("invalid_existing_rows");
        }
      }
    } catch (eRead) {
      Logger.log("⚠️ 每日情報讀取既有列失敗，中止寫入");
      return { ok: false, error: "read_existing_failed" };
    }
    if (!sh) {
      sh = ss.insertSheet(INTEL_SHEET_NAME);
      sh.getRange(1, 1, 1, INTEL_HEADERS.length).setValues([INTEL_HEADERS]).setFontWeight("bold");
      sh.setFrozenRows(1);
    } else if (last < 1 || (typeof sh.getLastColumn === "function" && sh.getLastColumn() < INTEL_HEADERS.length)) {
      ensureSheetHeaders_(sh, INTEL_HEADERS);
    }
    sh.getRange("A:P").setNumberFormat("@");   // 全部存成文字，避免 00881 變成 881、時間被轉成日期
    var cutoff = Utilities.formatDate(new Date(Date.now() - INTEL_KEEP_DAYS * 86400000), "Asia/Taipei", "yyyy/MM/dd");
    var unqCell = function(v) {
      var s = String(v === undefined || v === null ? "" : v);
      return s.charAt(0) === "'" ? s.substring(1) : s;
    };
    var padRowCols = function(r) {
      var copy = Array.isArray(r) ? r.slice(0, INTEL_HEADERS.length) : [];
      while (copy.length < INTEL_HEADERS.length) copy.push("");
      return copy;
    };
    var hasCarryOver = Boolean(opts && opts.carryOver && typeof opts.carryOver === "object" && part !== "通知");
    var carryTargetSet = {};
    var carryCatSet = {};
    if (hasCarryOver) {
      (Array.isArray(opts.carryOver.targetCodes) ? opts.carryOver.targetCodes : []).forEach(function(tc) {
        var normTc = normalizeCode_(tc);
        if (normTc) carryTargetSet[normTc] = true;
      });
      (Array.isArray(opts.carryOver.cats) ? opts.carryOver.cats : []).forEach(function(cc) {
        var normCc = String(cc || "").trim();
        if (normCc) carryCatSet[normCc] = true;
      });
    }
    var extractRowCodeCatKey = function(r) {
      var rCat = unqCell(r[2]).trim();
      var cd = unqCell(r[3]);
      if (typeof r[3] === "number" && cd.length < 4) cd = ("0000" + cd).slice(-4);
      var rCode = normalizeCode_(cd);
      return {
        code: rCode,
        cat: rCat,
        key: (rCode && rCat) ? (rCode + "|" + rCat) : ""
      };
    };
    var newRowKeySet = {};
    if (hasCarryOver) {
      rows.forEach(function(nr) {
        var nkInfo = extractRowCodeCatKey(nr);
        if (nkInfo.key) newRowKeySet[nkInfo.key] = true;
      });
    }
    var kept = [], sameDayNotices = [], seenNoticeKeys = {}, carriedRows = [], carriedKeyIdx = {}, removed = 0;
    if (last >= 2) {
      existingRawVals.forEach(function(rawR) {
        var r = padRowCols(rawR);
        var d = r[0] instanceof Date ? Utilities.formatDate(r[0], "Asia/Taipei", "yyyy/MM/dd") : unqCell(r[0]);
        var rPart = String(r[14] || "");
        if (d < cutoff) { removed++; return; }
        if (rPart === part) {
          // F3：「通知」part 同一天的既有列保留，新列加進來（以標題 + 摘要去重，每日最多 50 筆）；其他 part 整批取代
          if (part === "通知" && d === date) {
            r[0] = d;
            var nk = unqCell(r[5]) + "|" + unqCell(r[6]);
            if (!seenNoticeKeys[nk] && sameDayNotices.length < 50) {
              seenNoticeKeys[nk] = true;
              sameDayNotices.push(r);
            }
            return;
          }
          // s28d：若呼叫端提供 opts.carryOver（僅 collectFinMindIntel），在持鎖範圍內保留本次未抓到但仍在對象名單中的舊列
          if (hasCarryOver) {
            var cInfo = extractRowCodeCatKey(r);
            if (cInfo.key && !newRowKeySet[cInfo.key] && carryTargetSet[cInfo.code] && carryCatSet[cInfo.cat]) {
              r[0] = date;
              if (/^\d+$/.test(cInfo.code)) r[3] = "'" + cInfo.code;
              else r[3] = cInfo.code;
              if (Object.prototype.hasOwnProperty.call(carriedKeyIdx, cInfo.key)) {
                carriedRows[carriedKeyIdx[cInfo.key]] = r;
                removed++;
              } else {
                carriedKeyIdx[cInfo.key] = carriedRows.length;
                carriedRows.push(r);
              }
              return;
            }
          }
          removed++;
          return;
        }
        r[0] = d;
        kept.push(r);
      });
      sh.getRange(2, 1, last - 1, INTEL_HEADERS.length).clearContent();
    }
    var partRowsToWrite = rows.concat(carriedRows);
    var addedCount = rows.length;
    var duplicateCount = 0;
    var droppedByCapCount = 0;
    if (part === "通知") {
      var newlyAdded = 0;
      var newlyAddedRows = [];
      var replaceOldestOnCap = Boolean(opts && opts.replaceOldestOnCap === true);
      var normNoticeWt = function(r) {
        if (!r) return "";
        var rawWt = r[13];
        if (rawWt instanceof Date) {
          return isNaN(rawWt.getTime()) ? "" : Utilities.formatDate(rawWt, "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
        }
        return unqCell(rawWt).trim();
      };
      var findOldestNoticeIndex = function(list) {
        if (!list || !list.length) return -1;
        var indexed = list.map(function(rowObj, idx) {
          return { row: rowObj, idx: idx, wt: normNoticeWt(rowObj) };
        });
        indexed.sort(function(a, b) {
          // 缺時間的排在最前面；都有時間則由舊到新；相同時間依列順序
          if (!a.wt && b.wt) return -1;
          if (a.wt && !b.wt) return 1;
          if (a.wt !== b.wt) return a.wt < b.wt ? -1 : 1;
          return a.idx - b.idx;
        });
        return indexed[0].idx;
      };
      rows.forEach(function(nr) {
        var nk = unqCell(nr[5]) + "|" + unqCell(nr[6]);
        if (seenNoticeKeys[nk]) {
          duplicateCount++;
          return;
        }
        if (sameDayNotices.length >= 50) {
          // s17 / s17b #4：當每日上限滿且指定 replaceOldestOnCap（如「【通知】今日通知已達上限，部分 Telegram 異常未列出」），
          // 依 writtenAt 由舊到新排序後取最舊的一則取代（缺時間排最前，同時間依列順序；若已存在同標題上限通知則原地更新）
          if (replaceOldestOnCap && sameDayNotices.length > 0) {
            var nrTitle = unqCell(nr[5]);
            var existingIdx = -1;
            for (var ei = 0; ei < sameDayNotices.length; ei++) {
              if (unqCell(sameDayNotices[ei][5]) === nrTitle) {
                existingIdx = ei;
                break;
              }
            }
            if (existingIdx >= 0) {
              var oldSameTitle = sameDayNotices.splice(existingIdx, 1)[0];
              if (oldSameTitle) {
                delete seenNoticeKeys[unqCell(oldSameTitle[5]) + "|" + unqCell(oldSameTitle[6])];
              }
            } else {
              var oldestIdx = findOldestNoticeIndex(sameDayNotices);
              var evicted = oldestIdx >= 0 ? sameDayNotices.splice(oldestIdx, 1)[0] : sameDayNotices.shift();
              if (evicted) {
                delete seenNoticeKeys[unqCell(evicted[5]) + "|" + unqCell(evicted[6])];
              }
            }
            seenNoticeKeys[nk] = true;
            sameDayNotices.push(nr);
            newlyAddedRows.push(nr);
            newlyAdded++;
            return;
          }
          droppedByCapCount++;
          return;
        }
        seenNoticeKeys[nk] = true;
        sameDayNotices.push(nr);
        newlyAddedRows.push(nr);
        newlyAdded++;
      });
      partRowsToWrite = sameDayNotices;
      addedCount = newlyAdded;
      actualNewRowsForTelegram = newlyAddedRows;
    } else if (opts && Array.isArray(opts._builtTelegramRows)) {
      actualNewRowsForTelegram = opts._builtTelegramRows.slice();
    } else {
      actualNewRowsForTelegram = rows.slice();
    }
    var all = kept.concat(partRowsToWrite);
    if (all.length) sh.getRange(2, 1, all.length, INTEL_HEADERS.length).setValues(all);
    if (podcastEp) PropertiesService.getScriptProperties().setProperty("INTEL_LAST_PODCAST_EP", intelStr_(podcastEp, 20));
    clearMobileCache_();
    writeResult = {
      ok: true,
      part: part,
      date: date,
      session: session,
      written: addedCount,
      carried: carriedRows.length,
      duplicates: duplicateCount,
      droppedByCap: droppedByCapCount,
      totalPartRows: partRowsToWrite.length,
      rejected: rejected,
      replacedOrPurged: removed
    };
  } finally {
    lock.releaseLock();
  }

  // 階段 T 共用掛鉤 (D-T1)：在釋放 script lock 之後將訊息放進 TG佇列，不直接同步呼叫 Telegram（除非 opts.skipTelegramEnqueue === true）
  var skipTgEnqueue = Boolean(opts && opts.skipTelegramEnqueue === true);
  if (!skipTgEnqueue && writeResult && writeResult.ok && actualNewRowsForTelegram.length > 0 && typeof dispatchTelegramIntelHook_ === "function") {
    try {
      dispatchTelegramIntelHook_(part, date, session, actualNewRowsForTelegram);
    } catch (eTgHook) {
      var safeHookErr = typeof redactTelegramSecrets_ === "function"
        ? redactTelegramSecrets_(String((eTgHook && eTgHook.message) || eTgHook))
        : "telegram_hook_failed";
      Logger.log("⚠️ Telegram 情報入列掛鉤執行失敗（不影響情報寫入）: " + safeHookErr);
    }
  }
  return writeResult;
}

function handleMcpPost_(body) {
  var debugMode = Boolean(body && body.debug === true);
  try {
    var action = String(body.action || "");
    if (action === "run") {
      var fnName = String(body.fn || "").trim();
      var fnArgs = Array.isArray(body.args) ? body.args : [];
      var globalScope = (function() { return this; })() || this;
      var fn = globalScope[fnName];
      if (typeof fn !== "function") {
        return jsonOut_({ ok: false, error: "Function not found: " + fnName });
      }
      var ret = fn.apply(globalScope, fnArgs);
      var safeRet = (ret === undefined) ? null : (typeof redactSensitiveObject_ === "function" ? redactSensitiveObject_(ret) : ret);
      var runOut = { ok: true, fn: fnName, result: safeRet };
      if (debugMode) {
        var rawLog = Logger.getLog();
        runOut.logs = typeof redactTelegramSecrets_ === "function" ? redactTelegramSecrets_(rawLog) : rawLog;
      }
      return jsonOut_(runOut);
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheetName = String(body.sheet || "").trim();
    if (!sheetName) return jsonOut_({ ok: false, error: "Missing sheet name" });
    // R1-7 (s4 #2)：注意處置紀錄禁止透過 replace / append / update_cell 直接寫入（run 依使用者決定維持可執行任意函式）
    if (sheetName === "注意處置紀錄") {
      return jsonOut_({ ok: false, error: "forbidden_sheet: 注意處置紀錄禁止透過外部寫入動作修改" });
    }
    if (action !== "replace" && action !== "append" && action !== "update_cell") {
      return jsonOut_({ ok: false, error: "unknown_action: " + action });
    }

    // C9：寫入前先驗證資料形狀、儲存格型別與 50,000 格上限；驗證通過才取得鎖與修改工作表
    var rawInputRows = body.rows !== undefined ? body.rows : body.values;
    var rowCheck = null;
    if (action === "replace" || action === "append") {
      rowCheck = validateAndSanitizeMcpRows_(rawInputRows);
      if (!rowCheck.ok) {
        return jsonOut_({ ok: false, error: rowCheck.error });
      }
    } else if (action === "update_cell") {
      if (!isValidMcpCellValue_(body.value)) {
        return jsonOut_({ ok: false, error: "invalid_cell_type" });
      }
    }

    var lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) return jsonOut_({ ok: false, error: "busy" });
    try {
      var sheet = ss.getSheetByName(sheetName);
      if (!sheet) {
        if (action === "update_cell") return jsonOut_({ ok: false, error: "Sheet not found: " + sheetName });
        sheet = ss.insertSheet(sheetName);
      }

      if (action === "replace") {
        sheet.clearContents();
        sheet.getRange(1, 1, rowCheck.rows.length, rowCheck.colCount).setValues(rowCheck.rows);
        clearMobileCache_();
        return jsonOut_({ ok: true, sheet: sheetName, updatedRows: rowCheck.rows.length, url: ss.getUrl() });
      }
      if (action === "append") {
        var startRow = sheet.getLastRow() + 1;
        sheet.getRange(startRow, 1, rowCheck.rows.length, rowCheck.colCount).setValues(rowCheck.rows);
        clearMobileCache_();
        return jsonOut_({ ok: true, sheet: sheetName, updatedRows: rowCheck.rows.length, url: ss.getUrl() });
      }
      if (action === "update_cell") {
        var target = sheet.getRange(String(body.range || "A1"));
        target.setValue(sanitizeMcpSheetCell_(body.value));
        clearMobileCache_();
        return jsonOut_({ ok: true, sheet: sheetName, range: body.range, url: ss.getUrl() });
      }
      return jsonOut_({ ok: false, error: "unknown_action: " + action });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    var rawErrMsg = debugMode ? String((err && err.stack) || err) : String((err && err.message) || err);
    var errOut = {
      ok: false,
      error: typeof redactTelegramSecrets_ === "function" ? redactTelegramSecrets_(rawErrMsg) : rawErrMsg
    };
    if (debugMode) {
      var rawErrLog = Logger.getLog();
      errOut.logs = typeof redactTelegramSecrets_ === "function" ? redactTelegramSecrets_(rawErrLog) : rawErrLog;
    }
    return jsonOut_(errOut);
  }
}

function doPost(e) {
  var body;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || "{}"); }
  catch (err) { return jsonOut_({ ok: false, error: "bad_json" }); }
  var givenToken = String(body.token || (e && e.parameter && e.parameter.token) || "").trim();

  // google-sheets MCP 讀寫與 Apps Script 函式執行 (僅限 WEBAPP_TOKEN)
  if (body.action === "replace" || body.action === "append" || body.action === "update_cell" || body.action === "run") {
    if (!checkWebappToken_(givenToken)) return jsonOut_({ ok: false, error: "unauthorized" });
    return handleMcpPost_(body);
  }

  var isWebapp = checkWebappToken_(givenToken);
  var isIntel = checkIntelToken_(givenToken);
  var isAiSummary = checkAiSummaryToken_(givenToken);
  if (!isWebapp && !isIntel && !isAiSummary) {
    return jsonOut_({ ok: false, error: "unauthorized" });
  }

  if (body.action === "suggest_themes") {
    return jsonOut_(suggestConceptThemes(body.proposals || []));
  }
  if (body.action && body.action !== "intel") return jsonOut_({ ok: false, error: "unknown_action" });

  var part = INTEL_PARTS.indexOf(String(body.part)) >= 0 ? String(body.part) : "";
  if (!part) return jsonOut_({ ok: false, error: "bad_part", allowed: INTEL_PARTS });

  // D1：AI_SUMMARY_TOKEN 僅允許寫入 AI_SUMMARY_ALLOWED_PARTS (消息摘要、題材消息、通知)
  if (isAiSummary && !isIntel && !isWebapp) {
    if (AI_SUMMARY_ALLOWED_PARTS.indexOf(part) < 0) {
      return jsonOut_({ ok: false, error: "forbidden_part_for_ai_token", allowed: AI_SUMMARY_ALLOWED_PARTS });
    }
  }

  var date = String(body.date || "").replace(/-/g, "/");
  var result = writeIntelPart_(part, date, body.session, body.items, body.podcastEp);
  return jsonOut_(result);
}

/** 讀情報 (網頁 full scope 用)：台股／美股／podcast 三個部分各自取「自己最新一次」的資料，互不影響 */
function readLatestIntel_(ss) {
  var sh = ss.getSheetByName(INTEL_SHEET_NAME);
  if (!sh || sh.getLastRow() < 2) return null;
  var lastCol = typeof sh.getLastColumn === "function" ? sh.getLastColumn() : INTEL_HEADERS.length;
  var readCols = Math.min(INTEL_HEADERS.length, Math.max(1, lastCol || INTEL_HEADERS.length));
  var rawVals = sh.getRange(2, 1, sh.getLastRow() - 1, readCols).getValues();
  var vals = rawVals.map(function(row) {
    var copy = Array.isArray(row) ? row.slice(0, INTEL_HEADERS.length) : [];
    while (copy.length < INTEL_HEADERS.length) copy.push("");
    return copy;
  });
  var dk = function(v) { return v instanceof Date ? Utilities.formatDate(v, "Asia/Taipei", "yyyy/MM/dd") : String(v); };
  var unq = function(s) { s = String(s); return s.charAt(0) === "'" ? s.substring(1) : s; };

  // 先找出每個部分各自的最新日期 (部分欄位為空字串的舊資料一律忽略，等 30 天後自然清除)
  var latestByPart = {};
  vals.forEach(function(r) {
    var part = String(r[14] || "");
    if (INTEL_PARTS.indexOf(part) < 0) return;
    var d = dk(r[0]);
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(d)) return;
    if (!latestByPart[part] || d > latestByPart[part]) latestByPart[part] = d;
  });
  if (Object.keys(latestByPart).length === 0) return null;

  var items = [], parts = {}, overallWritten = "";
  INTEL_PARTS.forEach(function(part) {
    if (!latestByPart[part]) return;
    parts[part] = { date: latestByPart[part], sessions: {}, writtenAt: "" };
  });
  vals.forEach(function(r) {
    var part = String(r[14] || "");
    if (!latestByPart[part] || dk(r[0]) !== latestByPart[part]) return;
    var pInfo = parts[part];
    pInfo.sessions[r[1]] = true;
    var wt = r[13] instanceof Date ? Utilities.formatDate(r[13], "Asia/Taipei", "yyyy/MM/dd HH:mm:ss") : String(r[13]);
    if (wt > pInfo.writtenAt) pInfo.writtenAt = wt;
    if (wt > overallWritten) overallWritten = wt;
    var cd = unq(r[3]);
    if (typeof r[3] === "number" && cd.length < 4) cd = ("0000" + cd).slice(-4);
    var origTitleVal = r.length > 15 ? unq(r[15] || "") : "";
    items.push({ part: part, date: dk(r[0]), session: String(r[1]), cat: String(r[2]), code: cd, name: String(r[4]), title: unq(r[5]),
      origTitle: origTitleVal, summary: unq(r[6]), value: unq(r[7]), url: String(r[8]), src: String(r[9]), level: String(r[10]),
      tc: String(r[11]), verify: String(r[12]) === "是", writtenAt: wt });
  });
  var partsOut = {}, latestDate = "";
  Object.keys(parts).forEach(function(part) {
    var p = parts[part];
    partsOut[part] = { date: p.date, sessions: Object.keys(p.sessions), writtenAt: p.writtenAt };
    if (p.date > latestDate) latestDate = p.date;
  });
  return { date: latestDate, writtenAt: overallWritten, parts: partsOut, items: items };
}

/** 手動測試：檢查 INTEL_TOKEN 是否已設定 (不印出內容) */
function checkIntelSetup() {
  var t = String(PropertiesService.getScriptProperties().getProperty("INTEL_TOKEN") || "").trim();
  var msg = t.length >= 16 ? "INTEL_TOKEN 已設定 (" + t.length + " 字元)" : "尚未設定 INTEL_TOKEN，或長度不足 16 字元";
  Logger.log(msg);
  try { SpreadsheetApp.getActiveSpreadsheet().toast(msg, "每日情報", 6); } catch (e) {}
}

/* =====================================================================
 * ★ FinMind 自動抓取：三大法人買賣超 + 月營收 → 寫入每日情報的「籌碼財報」部分 ★
 * 文件：https://finmind.github.io/ ；底層為 https://api.finmindtrade.com/api/v4/data
 * 未登入每小時 300 次請求 (依來源 IP 計算，與其他使用者共用時可能更快用完)，
 * 註冊驗證後可到 600 次／小時 (選填 FINMIND_TOKEN 指令碼屬性，額度改以帳號計算較穩定)。
 * 已加上快取：三大法人每檔每天只打一次 API，月營收每檔每 FINMIND_REV_CACHE_DAYS 天只打一次，
 * 大幅降低重複執行時的請求量；一旦偵測到額度已滿 (HTTP 402) 會立即停止後續請求，不浪費額度。
 * ===================================================================== */

var FINMIND_REV_CACHE_DAYS = 5; // 月營收通常一個月才更新一次，快取天數內重跑不會重複打 API
var FINMIND_REV_CACHE_PROP = "FINMIND_REV_CACHE"; // 舊版單一 key (已棄用，改用每檔獨立 key 避免超過 PropertiesService 9KB 上限)
var FINMIND_REV_CACHE_PREFIX = "FM_REV_"; // 每檔獨立 property key 前綴：FM_REV_<代號>

/** 選填：指令碼屬性 FINMIND_TOKEN (未設定也能用，只是額度較低、且與其他來源共用同一組 IP 額度) */
function finMindToken_() {
  return String(PropertiesService.getScriptProperties().getProperty("FINMIND_TOKEN") || "").trim();
}

/** 手動測試：檢查 FINMIND_TOKEN 是否已設定 */
function checkFinMindSetup() {
  var t = finMindToken_();
  var msg = t
    ? ("FINMIND_TOKEN 已設定 (" + t.length + " 字元，額度 600 次/小時)")
    : "尚未設定 FINMIND_TOKEN（仍可使用，額度 300 次/小時，且是以來源 IP 計算，容易被其他流量一起用完）";
  Logger.log(msg);
  try { SpreadsheetApp.getActiveSpreadsheet().toast(msg, "FinMind 設定", 8); } catch (e) {}
}

/**
 * s28c 純函式：清理 FinMind 例外與錯誤訊息，確保絕不外洩 token 或請求網址
 * - token 原值與 encodeURIComponent 後的值皆換成 "***"
 * - 移除所有 https?:// 開頭的網址片段
 * - 最多 120 字
 */
function finMindSafeMsg_(text, token) {
  if (text === undefined || text === null) return "";
  var s = String(text);
  if (!s) return "";
  var tk = "";
  if (token !== undefined && token !== null) {
    tk = String(token).trim();
  } else if (typeof finMindToken_ === "function") {
    try { tk = finMindToken_(); } catch (eTk) { tk = ""; }
  }
  if (tk) {
    s = s.split(tk).join("***");
    try {
      var encTk = encodeURIComponent(tk);
      if (encTk && encTk !== tk) {
        s = s.split(encTk).join("***");
      }
    } catch (eEnc) {}
  }
  s = s.replace(/https?:\/\/[^\s"'<>)\]]+/gi, "");
  s = s.replace(/([?&]token=)[^&\s"'<>)\]]+/gi, "$1***");
  s = s.replace(/\s+/g, " ").trim();
  if (s.length > 120) {
    s = s.slice(0, 120);
  }
  return s;
}

/**
 * 呼叫 FinMind /api/v4/data。
 * 回傳 { ok, limited, data }：
 *   ok=true  → data 為該資料集的陣列 (可能是空陣列，代表該檔確實沒有資料，例如 ETF 沒有月營收)
 *   limited=true → 已達流量上限 (HTTP 402)，呼叫端應立即停止對其餘股票繼續請求，避免徒勞浪費額度
 *   ok=false 且 limited=false → 其他失敗 (網路錯誤、格式異常等)，已記錄原因，呼叫端可當成「這檔抓不到」略過
 */
function finMindFetch_(dataset, dataId, startDate, endDate) {
  var token = finMindToken_();
  var url = "https://api.finmindtrade.com/api/v4/data?dataset=" + encodeURIComponent(dataset) +
    "&data_id=" + encodeURIComponent(dataId) +
    "&start_date=" + startDate + "&end_date=" + endDate +
    (token ? "&token=" + encodeURIComponent(token) : "");
  try {
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    var code = res.getResponseCode();
    var j = null;
    try { j = JSON.parse(res.getContentText()); } catch (eParse) {}
    if (code === 402 || (j && j.status === 402)) {
      Logger.log("FinMind " + dataset + " " + dataId + " 已達流量上限：" + finMindSafeMsg_(j && j.msg, token));
      return { ok: false, limited: true, data: [] };
    }
    if (code !== 200 || !j || j.status !== 200 || !Array.isArray(j.data)) {
      Logger.log("FinMind " + dataset + " " + dataId + " 失敗 (HTTP " + code + ")：" + finMindSafeMsg_(j && j.msg, token));
      return { ok: false, limited: false, data: [] };
    }
    return { ok: true, limited: false, data: j.data };
  } catch (e) {
    Logger.log("FinMind " + dataset + " " + dataId + " 例外：" + finMindSafeMsg_((e && e.message) || e, token));
    return { ok: false, limited: false, data: [] };
  }
}

/**
 * 純函式：由 FinMind TaiwanStockInstitutionalInvestorsBuySell 原始列計算三大法人統計
 * - 計算外資、投信、自營商之：最新日買賣超(張)、5日累計(張)、連買/連賣天數(遇 0 中斷，連買為正、連賣為負)
 * - 標籤：「投信連買 ≥ 3 日」、「土洋同買」(外資與投信同日皆買超)、「土洋同賣」(外資與投信同日皆賣超)
 */
function computeInstitutionalStats_(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  var byDate = {};
  rows.forEach(function(row) {
    if (!row || !row.date) return;
    var d = String(row.date).trim();
    if (!d) return;
    if (!byDate[d]) byDate[d] = {};
    var name = String(row.name || "");
    var net = (Number(row.buy) || 0) - (Number(row.sell) || 0);
    byDate[d][name] = (byDate[d][name] || 0) + net;
  });
  var dates = Object.keys(byDate).sort();
  if (!dates.length) return null;

  var lots = function(v) {
    var n = Math.round((v || 0) / 1000);
    return (n === 0 || Object.is(n, -0)) ? 0 : n;
  };
  var fmtLots = function(n) {
    var z = (n === 0 || Object.is(n, -0)) ? 0 : n;
    return (z > 0 ? "+" : "") + z.toLocaleString() + " 張";
  };
  var fmtStreak = function(s, capped) {
    var prefix = capped ? "≥" : "";
    if (s > 0) return "連買 " + prefix + s + " 日";
    if (s < 0) return "連賣 " + prefix + Math.abs(s) + " 日";
    return "持平";
  };

  var daily = dates.map(function(d) {
    var by = byDate[d];
    var f = by["Foreign_Investor"] || 0;
    var t = by["Investment_Trust"] || 0;
    var dl = (by["Dealer"] || 0) + (by["Dealer_self"] || 0) + (by["Dealer_Hedging"] || 0);
    var fd = by["Foreign_Dealer_Self"] || 0;
    var tot = Object.keys(by).reduce(function(s, k) { return s + by[k]; }, 0);
    return { date: d, foreign: f, trust: t, dealer: dl, foreignDealer: fd, total: tot };
  });

  var calcCat = function(key) {
    var n = daily.length;
    var latestRaw = daily[n - 1][key];
    var latestLots = lots(latestRaw);
    var last5 = daily.slice(-5);
    var sum5dRaw = last5.reduce(function(s, r) { return s + r[key]; }, 0);
    var sum5dLots = lots(sum5dRaw);
    var streak = 0;
    if (latestRaw > 0) {
      for (var i = n - 1; i >= 0; i--) {
        if (daily[i][key] > 0) streak++;
        else break;
      }
    } else if (latestRaw < 0) {
      for (var j = n - 1; j >= 0; j--) {
        if (daily[j][key] < 0) streak--;
        else break;
      }
    }
    var streakCapped = n > 0 && Math.abs(streak) === n;
    return {
      latest: latestLots,
      latestRaw: latestRaw,
      sum5d: sum5dLots,
      sum5dRaw: sum5dRaw,
      streak: streak,
      streakCapped: streakCapped,
      streakText: fmtStreak(streak, streakCapped)
    };
  };

  var foreign = calcCat("foreign");
  var trust = calcCat("trust");
  var dealer = calcCat("dealer");
  var foreignDealer = calcCat("foreignDealer");
  var total = calcCat("total");
  var latestDate = dates[dates.length - 1];

  var tags = [];
  if (trust.streak >= 3) tags.push("投信連買 ≥ 3 日");
  if (foreign.latestRaw > 0 && trust.latestRaw > 0) tags.push("土洋同買");
  else if (foreign.latestRaw < 0 && trust.latestRaw < 0) tags.push("土洋同賣");

  var fmtCatPart = function(label, c) {
    return label + " " + fmtLots(c.latest) + "（5日 " + fmtLots(c.sum5d) + "｜" + c.streakText + "）";
  };
  var parts = [
    fmtCatPart("外資", foreign),
    fmtCatPart("投信", trust),
    fmtCatPart("自營商", dealer)
  ];
  if (foreignDealer.latest !== 0) {
    parts.push("外資自營商 " + fmtLots(foreignDealer.latest));
  }
  var summary = parts.join("　") + "　合計 " + fmtLots(total.latest) + "（5日 " + fmtLots(total.sum5d) + "）";
  if (tags.length) summary += "　【" + tags.join("、") + "】";
  var value = fmtLots(total.latest) + (tags.length ? "（" + tags.join("、") + "）" : "");

  return {
    latestDate: latestDate,
    foreign: foreign,
    trust: trust,
    dealer: dealer,
    foreignDealer: foreignDealer,
    total: total,
    tags: tags,
    summary: summary,
    value: value
  };
}

/** 三大法人買賣超 (抓最近約 20 天，取最新交易日 + 5日累計 + 連買連賣天數) → 每檔一筆 cat="三大法人" 的情報 item
 *  同一天內重跑會直接用快取 (CacheService，6 小時到期)，不會重複打 API。
 *  回傳 { items, failed, limited }：limited=true 代表中途已打到流量上限，剩餘股票全部略過。
 */
function fetchFinMindInstitutionalItems_(codes) {
  var items = [], failed = [], limited = false;
  var today = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd");
  var start = Utilities.formatDate(new Date(Date.now() - 20 * 86400000), "Asia/Taipei", "yyyy-MM-dd");
  var todayCacheKey = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd");
  var cache = CacheService.getScriptCache();

  for (var ci = 0; ci < codes.length; ci++) {
    var c = codes[ci];
    var id = normalizeCode_(c.code);
    if (!id) continue;

    var cacheKey = "FM_INST_" + id + "_" + todayCacheKey;
    var cachedStr = null;
    try { cachedStr = cache.get(cacheKey); } catch (eG) {}
    if (cachedStr !== null && cachedStr !== undefined) {
      if (cachedStr !== "NODATA") { try { items.push(JSON.parse(cachedStr)); } catch (eJ) {} }
      continue; // 快取命中 (含「確認沒有資料」的負向快取)，不重複打 API
    }

    var r = finMindFetch_("TaiwanStockInstitutionalInvestorsBuySell", id, start, today);
    if (r.limited) { limited = true; break; }           // 已達流量上限，後面的檔位全部略過，避免徒勞浪費額度
    if (!r.ok) { failed.push(id); continue; }            // 暫時性錯誤：不快取，下次照常重試
    if (!r.data.length) {
      failed.push(id);
      try { cache.put(cacheKey, "NODATA", 3600); } catch (eP0) {} // s28b：NODATA 負向快取 1 小時
      continue;
    }

    var stats = computeInstitutionalStats_(r.data);
    if (!stats) {
      failed.push(id);
      continue;
    }
    var item = {
      cat: "三大法人", code: id, name: c.name,
      title: stats.latestDate.replace(/-/g, "/") + " 三大法人買賣超",
      summary: stats.summary, value: stats.value, url: "", src: "FinMind", level: "官方", tc: "", verify: false
    };
    items.push(item);
    var latestIso = String(stats.latestDate || "").replace(/\//g, "-").trim();
    var instTtlSec = (latestIso === today) ? (6 * 3600) : 3600; // s28b：只有最新資料日等於今天時快取 6 小時，否則只快取 1 小時
    try { cache.put(cacheKey, JSON.stringify(item), instTtlSec); } catch (eP) {}
    Utilities.sleep(250); // 放慢請求節奏，避免短時間內過於密集
  }
  return { items: items, failed: failed, limited: limited };
}

/** 讀取 / 寫入月營收快取 (PropertiesService，每檔獨立 key `FM_REV_<代號>`，單筆僅約 350B，徹底避免多檔合計超過 9KB 單一值上限) */
function finMindRevCacheGet_(code) {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(FINMIND_REV_CACHE_PREFIX + code);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}
function finMindRevCachePut_(code, entry) {
  try {
    PropertiesService.getScriptProperties().setProperty(FINMIND_REV_CACHE_PREFIX + code, JSON.stringify(entry));
  } catch (e) {}
}
function daysBetweenDateKeys_(a, b) {
  var pa = String(a).split("/"), pb = String(b).split("/");
  if (pa.length !== 3 || pb.length !== 3) return 999;
  var da = new Date(+pa[0], +pa[1] - 1, +pa[2]), db = new Date(+pb[0], +pb[1] - 1, +pb[2]);
  return Math.round((db - da) / 86400000);
}

/**
 * 純函式：由 FinMind TaiwanStockMonthRevenue 原始列計算月營收統計
 * - 計算單月 YoY、MoM、今年累計 YoY (需 1..M 月完整同期資料，否則為 null)、是否為近 12 個月新高、連續 YoY > 0 的月數
 */
function computeRevenueStats_(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  var valid = rows.filter(function(r) {
    return r && typeof r.revenue_year === "number" && typeof r.revenue_month === "number" && Number(r.revenue) > 0;
  }).slice();
  if (!valid.length) return null;

  valid.sort(function(a, b) {
    return (a.revenue_year * 100 + a.revenue_month) - (b.revenue_year * 100 + b.revenue_month);
  });
  var byYm = {};
  valid.forEach(function(r) {
    byYm[r.revenue_year * 100 + r.revenue_month] = r;
  });
  var sorted = Object.keys(byYm).map(function(k) { return Number(k); }).sort(function(a, b) { return a - b; }).map(function(k) { return byYm[k]; });
  var latest = sorted[sorted.length - 1];
  if (!latest || !(latest.revenue > 0)) return null;

  var prevYm = latest.revenue_month === 1
    ? ((latest.revenue_year - 1) * 100 + 12)
    : (latest.revenue_year * 100 + (latest.revenue_month - 1));
  var prevMonth = byYm[prevYm] || (sorted.length >= 2 ? sorted[sorted.length - 2] : null);
  var sameMonthLastYear = byYm[(latest.revenue_year - 1) * 100 + latest.revenue_month] || null;

  var yoy = (sameMonthLastYear && sameMonthLastYear.revenue > 0)
    ? ((latest.revenue / sameMonthLastYear.revenue - 1) * 100)
    : (typeof latest.yoy === "number" ? latest.yoy : null);
  var mom = (prevMonth && prevMonth.revenue > 0 && prevMonth !== latest)
    ? ((latest.revenue / prevMonth.revenue - 1) * 100)
    : (typeof latest.mom === "number" ? latest.mom : null);

  // 今年累計 YoY：必須 1..M 月「每一個月」在今年與去年皆有資料 (matchedMonths === latest.revenue_month) 才計算，不可用部分月份冒充
  var curYtdSum = 0, prevYtdSum = 0, matchedMonths = 0;
  for (var m = 1; m <= latest.revenue_month; m++) {
    var cRow = byYm[latest.revenue_year * 100 + m];
    var pRow = byYm[(latest.revenue_year - 1) * 100 + m];
    if (cRow && cRow.revenue > 0 && pRow && pRow.revenue > 0) {
      curYtdSum += Number(cRow.revenue);
      prevYtdSum += Number(pRow.revenue);
      matchedMonths++;
    }
  }
  var cumYoy = (matchedMonths === latest.revenue_month && matchedMonths > 0 && prevYtdSum > 0)
    ? ((curYtdSum / prevYtdSum - 1) * 100)
    : null;

  // 是否為近 12 個月新高 (取包含當月在內最近最多 12 筆月營收)
  var last12 = sorted.slice(-12);
  var max12 = last12.reduce(function(mx, r) { return r.revenue > mx ? r.revenue : mx; }, -Infinity);
  var is12mHigh = last12.length >= 2 && latest.revenue >= max12;

  // 連續 YoY > 0 的月數 (從最新月往回逐月檢查，遇 YoY <= 0 或缺同期資料即中斷)
  var yoyStreak = 0;
  var curYear = latest.revenue_year;
  var curMonth = latest.revenue_month;
  for (var step = 0; step < sorted.length; step++) {
    var rowNow = byYm[curYear * 100 + curMonth];
    if (!rowNow || !(rowNow.revenue > 0)) break;
    var rowPrevY = byYm[(curYear - 1) * 100 + curMonth];
    var rowYoy = (rowPrevY && rowPrevY.revenue > 0)
      ? ((rowNow.revenue / rowPrevY.revenue - 1) * 100)
      : (typeof rowNow.yoy === "number" ? rowNow.yoy : null);
    if (rowYoy !== null && rowYoy > 0) {
      yoyStreak++;
      if (curMonth === 1) { curYear--; curMonth = 12; }
      else { curMonth--; }
    } else {
      break;
    }
  }

  var pct = function(v) { return v === null || v === undefined || isNaN(v) ? "-" : (v >= 0 ? "+" : "") + v.toFixed(1) + "%"; };
  var yi = (latest.revenue / 1e8).toFixed(2);
  var monthKey = latest.revenue_year + "/" + ("0" + latest.revenue_month).slice(-2);
  var summary = monthKey + " 營收 " + yi + " 億元　年增 " + pct(yoy) + "　月增 " + pct(mom) + "　累計年增 " + pct(cumYoy);
  var extraTags = [];
  if (is12mHigh) extraTags.push("近12月新高");
  if (yoyStreak > 0) extraTags.push("連 " + yoyStreak + " 月年增");
  if (extraTags.length) summary += "　【" + extraTags.join("、") + "】";
  var value = pct(yoy) + (is12mHigh ? "（近12月新高）" : "");

  return {
    monthKey: monthKey,
    revenue: latest.revenue,
    revenueYi: Number(yi),
    yoy: yoy,
    mom: mom,
    cumYoy: cumYoy,
    matchedYtdMonths: matchedMonths,
    is12mHigh: is12mHigh,
    yoyStreak: yoyStreak,
    summary: summary,
    value: value
  };
}

/** 月營收 (查詢起點為 (今年-2)-01-01，確保涵蓋完整去年與前年 1..12 月同期資料) → 每檔一筆 cat="月營收" 的情報 item
 *  每檔以獨立屬性 `FM_REV_<代號>` 快取 FINMIND_REV_CACHE_DAYS 天，不會重複打 API，也不會超過 PropertiesService 9KB 上限。
 *  回傳 { items, failed, limited }：limited=true 代表中途已打到流量上限，剩餘股票全部略過。
 */
function fetchFinMindRevenueItems_(codes) {
  var items = [], failed = [], limited = false;
  var now = new Date();
  var today = Utilities.formatDate(now, "Asia/Taipei", "yyyy-MM-dd");
  var curY = parseInt(today.slice(0, 4), 10) || now.getFullYear();
  var start = (curY - 2) + "-01-01";
  var todayKeyDate = Utilities.formatDate(now, "Asia/Taipei", "yyyy/MM/dd");

  // 清除舊版單一 key 快取 (同時使舊版部分月份誤算之快取失效)
  try { PropertiesService.getScriptProperties().deleteProperty(FINMIND_REV_CACHE_PROP); } catch (eDel) {}

  for (var ci = 0; ci < codes.length; ci++) {
    var c = codes[ci];
    var id = normalizeCode_(c.code);
    if (!id) continue;

    var cached = finMindRevCacheGet_(id);
    if (cached && cached.fetchedAt) {
      // item 為 null 代表「確認沒有月營收資料」(例如 ETF)，用較長的天數快取，避免每次都重打
      var cacheDays = cached.item === null ? (FINMIND_REV_CACHE_DAYS * 6) : FINMIND_REV_CACHE_DAYS;
      if (daysBetweenDateKeys_(cached.fetchedAt, todayKeyDate) < cacheDays) {
        if (cached.item) items.push(cached.item);
        continue; // 快取仍新鮮 (含「確認沒有資料」的負向快取)，略過這次請求
      }
    }

    var r = finMindFetch_("TaiwanStockMonthRevenue", id, start, today);
    if (r.limited) { limited = true; break; }
    if (!r.ok) { failed.push(id); continue; }             // 暫時性錯誤：不快取，下次照常重試
    if (!r.data.length) {
      failed.push(id);
      finMindRevCachePut_(id, { fetchedAt: todayKeyDate, item: null }); // 確認沒有月營收資料 (多為 ETF)，長期快取避免白跑
      continue;
    }

    var revStats = computeRevenueStats_(r.data);
    if (!revStats) {
      failed.push(id);
      finMindRevCachePut_(id, { fetchedAt: todayKeyDate, item: null });
      continue;
    }
    var item = {
      cat: "月營收", code: id, name: c.name,
      title: revStats.monthKey + " 月營收",
      summary: revStats.summary, value: revStats.value, url: "", src: "FinMind", level: "官方", tc: "", verify: false
    };
    items.push(item);
    finMindRevCachePut_(id, { fetchedAt: todayKeyDate, item: item });
    Utilities.sleep(250);
  }
  return { items: items, failed: failed, limited: limited };
}

/**
 * 【一鍵更新】從 FinMind 抓取目前持股與觀察股的「三大法人買賣超」與「月營收」，寫入每日情報的「籌碼財報」部分
 * (與人工研究的「台股」部分各自獨立，不會互相覆蓋)。可從試算表選單手動執行，或自行設定時間驅動觸發器排程執行。
 * 已內建快取與流量上限偵測：一旦 FinMind 回報額度已滿會立即停止，不會對每檔持股重試浪費額度；未抓到的項目自動在持鎖範圍內沿用既有舊列。
 */
function collectFinMindIntel() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var targets = collectStage2TargetCodes_(ss);
  var codes = (targets || []).map(function(t) { return { code: t.code, name: t.name }; });
  if (!codes.length) { Logger.log("沒有持股或觀察股資料，略過 FinMind 更新"); return; }

  var instRes = { items: [], failed: [], limited: false };
  var revRes = { items: [], failed: [], limited: false };
  try { instRes = fetchFinMindInstitutionalItems_(codes); } catch (e1) { Logger.log("三大法人抓取失敗：" + finMindSafeMsg_((e1 && e1.message) || e1)); }
  try { revRes = fetchFinMindRevenueItems_(codes); } catch (e2) { Logger.log("月營收抓取失敗：" + finMindSafeMsg_((e2 && e2.message) || e2)); }

  var newItems = instRes.items.concat(revRes.items);
  var limited = instRes.limited || revRes.limited;
  var failedCount = instRes.failed.length + revRes.failed.length;

  if (!newItems.length) {
    var emptyMsg = limited
      ? "FinMind 已達流量上限，請稍後再試，或設定 FINMIND_TOKEN 指令碼屬性以提高額度 (300→600 次/小時)"
      : "FinMind 沒有抓到任何資料 (請檢查持股代號)";
    Logger.log(emptyMsg);
    try { SpreadsheetApp.getActiveSpreadsheet().toast(emptyMsg, "籌碼財報更新", 10); } catch (eT) {}
    return;
  }

  var today = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
  var targetCodeList = codes.map(function(c) { return c.code; });
  var result = writeIntelPart_("籌碼財報", today, "盤後", newItems, null, {
    carryOver: {
      targetCodes: targetCodeList,
      cats: ["三大法人", "月營收"]
    },
    telegramItems: newItems
  });
  var carriedCount = (result && typeof result.carried === "number") ? result.carried : 0;
  var summary = result.ok
    ? ("已寫入 " + result.written + " 筆（三大法人 + 月營收，沿用舊資料 " + carriedCount + " 筆）")
    : ("失敗：" + finMindSafeMsg_(result.error));
  if (limited) summary += "；⚠️ 已達 FinMind 流量上限，部分持股可能未更新到，建議設定 FINMIND_TOKEN 或稍後再執行一次";
  else if (failedCount) summary += "；有 " + failedCount + " 檔沒抓到資料 (ETF 通常沒有月營收，或該檔近期無法人買賣超資料，屬正常現象)";
  Logger.log("FinMind 籌碼財報更新結果：" + JSON.stringify(result) + "；新抓=" + newItems.length + "、沿用舊資料 " + carriedCount + " 筆、limited=" + limited + "、failed=" + failedCount);
  try { SpreadsheetApp.getActiveSpreadsheet().toast(summary, "籌碼財報更新", 10); } catch (eT) {}
}

/**
 * s28b：每日籌碼財報排程觸發器入口（休市日直接略過並記一行日誌，交易日呼叫 collectFinMindIntel）
 */
function collectFinMindIntelTrigger() {
  if (!isTradingDay_(new Date())) {
    Logger.log("⏭️ 今日非交易日，略過 FinMind 籌碼財報自動更新");
    return { skipped: true, reason: "holiday_or_weekend" };
  }
  return collectFinMindIntel();
}

/**
 * s28b：建立每交易日 21 點籌碼財報觸發器（屬上線閘門動作，未獲同意前不執行）
 */
function setupFinMindTriggers() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    var hFn = t.getHandlerFunction();
    if (hFn === "collectFinMindIntelTrigger") {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger("collectFinMindIntelTrigger")
    .timeBased()
    .atHour(21)
    .everyDays(1)
    .inTimezone("Asia/Taipei")
    .create();
  Logger.log("✅ 已設定每日 21 點那一小時內自動執行 FinMind 籌碼財報更新");
}

var MOBILE_CACHE_KEY = "MOBILE_DASHBOARD_DATA_V10"; // 升級 Cache Key 確保立即載入最新數據

/**
 * 清掉所有錢袋 × 所有 scope 組合的手機頁快取。
 * 任何會影響資料的寫入動作 (補資料、重建、匯入…) 都呼叫這個，
 * 不用自己猜是哪個錢袋、哪個 scope，一律全部清乾淨，簡單且不會漏清。
 */
function clearMobileCache_() {
  var keys = [];
  Object.keys(POCKETS).concat(["combined"]).forEach(function (pk) {
    keys.push(MOBILE_CACHE_KEY + "_" + pk, MOBILE_CACHE_KEY + "_" + pk + "_H");
  });
  try { CacheService.getScriptCache().removeAll(keys); } catch (e) {}
}

/**
 * @param {boolean} forceRefresh - 是否略過快取
 * @param {string} [scope] - "holdings" 只回傳我的持股頁所需資料 (大盤、帳戶總覽、持股)，略過財訊與績效以加快速度
 * @param {string} [pocketKey] - "1"/"2" 指定錢袋；"combined" 回傳兩個錢袋合計總覽；留空預設錢袋1
 * @param {Array} [sharedTargetsOpt] - 內部預載的 collectStage2TargetCodes_ 結果，避免同次請求重複呼叫
 */
function getMobileWatchlistData(forceRefresh, scope, pocketKey, sharedTargetsOpt) {
  if (pocketKey === "combined") return getMobileWatchlistDataCombined_(forceRefresh, scope);
  var pk = pocketCfg_(pocketKey);
  var holdingsOnly = (scope === "holdings");
  var cache = CacheService.getScriptCache();
  var CACHE_KEY = MOBILE_CACHE_KEY + "_" + pk.key + (holdingsOnly ? "_H" : "");
  var FORCE_LOCK_KEY = "MOBILE_DASHBOARD_FORCE_LOCK_" + pk.key; // 各錢袋獨立節流鎖，避免互相卡住對方的強制刷新

  // 強制刷新節流：距上次強制刷新不足 FORCE_REFRESH_MIN_SEC 秒時，改用快取
  if (forceRefresh) {
    if (cache.get(FORCE_LOCK_KEY)) {
      forceRefresh = false;
    } else {
      try { cache.put(FORCE_LOCK_KEY, "1", CONFIG.FORCE_REFRESH_MIN_SEC); } catch (eLock) {}
    }
  }

  if (!forceRefresh) {
    var cached = cache.get(CACHE_KEY);
    if (cached) {
      try { return JSON.parse(cached); } catch (e) {}
    }
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var result = {
    updateTime: Utilities.formatDate(new Date(), "Asia/Taipei", "HH:mm:ss"),
    portfolio: {},
    market: { twse: null, tpex: null, vix: null },
    stocks: [],
    companies: [],
    news: []
  };

  // 1. 精準抓取大盤走勢 (加權指數 & 櫃買指數)
  var marketSheet = ss.getSheetByName(CONFIG.MARKET_SHEET_NAME);
  if (marketSheet && marketSheet.getLastRow() >= 3) {
    // 讀到第 350 列 (與 renderIndexBlock 清除範圍一致)，完整涵蓋 09:00~13:30 約 270 個分鐘點
    var mRaw = marketSheet.getRange(1, 1, Math.min(marketSheet.getLastRow(), 350), 14).getValues();

    var parseMetric = function(val) {
      if (!val) return 0;
      var m = String(val).replace(/,/g, "").match(/([+-]?\d+(?:\.\d+)?)/);
      return m ? parseFloat(m[1]) : 0;
    };

    // (1) 加權指數 (TWSE: A~D 欄)
    var twsePrice = parseMetric(mRaw[1][0]); // A2: "現點: 48388.36"
    var twseHl = parseMetric(mRaw[1][1]);    // B2: "漲跌: 34.87"
    var twseRate = formatRatePercent(mRaw[1][2], true); // C2: "幅度: 0.07%"
    var twseRef = parseMetric(mRaw[2][0]);   // A3: "昨收: 48353.49"
    if (twseRef === 0 && twsePrice > 0) twseRef = twsePrice - twseHl;

    var twseTrend = [];
    for (var tr = 4; tr < mRaw.length; tr++) {
      var tp = parseFloat(mRaw[tr][1]); // B 欄點位
      if (!isNaN(tp) && tp > 0) twseTrend.push(tp);
    }

    result.market.twse = {
      name: "加權指數",
      price: twsePrice > 0 ? twsePrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "-",
      highLow: (twseHl > 0 ? "+" : "") + twseHl.toFixed(2),
      rate: twseRate,
      isUp: twseHl > 0,
      isDown: twseHl < 0,
      refPrice: twseRef,
      priceNum: twsePrice,
      trend: twseTrend
    };

    // (2) 櫃買指數 (TPEx: F~I 欄)
    var tpexPrice = parseMetric(mRaw[1][5]); // F2: "現點: 426.19"
    var tpexHl = parseMetric(mRaw[1][6]);    // G2: "漲跌: 7.37"
    var tpexRate = formatRatePercent(mRaw[1][7], true); // H2: "幅度: 1.76%"
    var tpexRef = parseMetric(mRaw[2][5]);   // F3: "昨收: 418.82"
    if (tpexRef === 0 && tpexPrice > 0) tpexRef = tpexPrice - tpexHl;

    var tpexTrend = [];
    for (var tr2 = 4; tr2 < mRaw.length; tr2++) {
      var tp2 = parseFloat(mRaw[tr2][6]); // G 欄點位
      if (!isNaN(tp2) && tp2 > 0) tpexTrend.push(tp2);
    }

    result.market.tpex = {
      name: "櫃買指數",
      price: tpexPrice > 0 ? tpexPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "-",
      highLow: (tpexHl > 0 ? "+" : "") + tpexHl.toFixed(2),
      rate: tpexRate,
      isUp: tpexHl > 0,
      isDown: tpexHl < 0,
      refPrice: tpexRef,
      priceNum: tpexPrice,
      trend: tpexTrend
    };

    // (3) 臺指選擇權波動率指數 (VIX: K~N 欄第 3 列，只有單一快照、沒有分時走勢)
    if (mRaw.length > 2) {
      var vixLast = parseMetric(mRaw[2][10]);  // K3: "現值: 51.77"
      var vixDiff = parseMetric(mRaw[2][11]);  // L3: "漲跌: +2.22"
      var vixRate = formatRatePercent(mRaw[2][12], true); // M3: "幅度: +4.48%"
      var vixRef = parseMetric(mRaw[2][13]);   // N3: "昨收: 49.55"
      if (vixRef === 0 && vixLast > 0) vixRef = vixLast - vixDiff;
      if (vixLast > 0) {
        result.market.vix = {
          name: "VIX波動率指數",
          price: vixLast.toFixed(2),
          highLow: (vixDiff > 0 ? "+" : "") + vixDiff.toFixed(2),
          rate: vixRate,
          isUp: vixDiff > 0,
          isDown: vixDiff < 0,
          refPrice: vixRef,
          priceNum: vixLast,
          trend: []
        };
      }
    }
  }

  // 2. 抓取即時行情快照 (修正 U 欄漲跌幅百分比)
  var listSheet = ss.getSheetByName(CONFIG.LIST_SHEET_NAME);
  var rtQuotes = {};
  if (listSheet && listSheet.getLastRow() >= 2) {
    var lRows = listSheet.getLastRow() - 1;
    var lData = listSheet.getRange(2, 11, lRows, 30).getValues(); // K ~ AN 欄 (多讀到 AN「走勢數據」供個股 sparkline 使用)
    for (var li = 0; li < lData.length; li++) {
      var rawK = lData[li][0]; // K 欄股號
      var rawL = lData[li][1]; // L 欄股號
      var codeKey = normalizeCode_(rawK || rawL || "");
      if (!codeKey) continue;

      var pVal = parseFloat(String(lData[li][8]).replace(/,/g, "")); // S 欄現價
      var hlVal = parseFloat(String(lData[li][9]).replace(/,/g, "")); // T 欄漲跌
      var rawRate = lData[li][10]; // U 欄漲跌幅 (原始小數 0.0322 或帶 % 字串)
      var rateFormatted = formatRatePercent(rawRate, true); // 正確轉為 "+3.22%"
      var openVal = parseFloat(String(lData[li][11]).replace(/,/g, "")); // V 欄開盤價
      var highVal = parseFloat(String(lData[li][12]).replace(/,/g, "")); // W 欄最高價
      var lowVal = parseFloat(String(lData[li][13]).replace(/,/g, "")); // X 欄最低價
      var refVal = parseFloat(String(lData[li][14]).replace(/,/g, "")); // Y 欄昨收價
      var vwapVal = parseFloat(String(lData[li][15]).replace(/,/g, "")); // Z 欄成交均價 (VWAP)
      var volVal = parseFloat(String(lData[li][17]).replace(/,/g, "")); // AB 欄總成交量(張)
      var outerParsed = parseOuterRatio_(lData[li][21]); // AF 欄外盤比率
      var limitUpVal = parseFloat(String(lData[li][22]).replace(/,/g, "")); // AG 欄漲停價
      var limitDownVal = parseFloat(String(lData[li][23]).replace(/,/g, "")); // AH 欄跌停價
      var hasPriceAndVwap = !isNaN(pVal) && pVal > 0 && !isNaN(vwapVal) && vwapVal > 0;
      var vwapRel = hasPriceAndVwap ? (pVal > vwapVal ? "上" : (pVal < vwapVal ? "下" : "平")) : null;

      // AN 欄「走勢數據」：updateStockWatchlist_ 每分鐘寫入當天的分時走勢點位 (逗號分隔)，直接拿來畫個股 sparkline
      var trendArr = [];
      var trendRaw = lData[li][29];
      if (trendRaw) {
        String(trendRaw).split(",").forEach(function(s) {
          var tp = parseFloat(s);
          if (!isNaN(tp) && tp > 0) trendArr.push(tp);
        });
      }

      // 漲停/跌停判定：現價與漲跌停價差在 0.01 元內視為漲停/跌停 (浮點數比較容許誤差)
      var isLimitUp = !isNaN(pVal) && !isNaN(limitUpVal) && limitUpVal > 0 && Math.abs(pVal - limitUpVal) < 0.01;
      var isLimitDown = !isNaN(pVal) && !isNaN(limitDownVal) && limitDownVal > 0 && Math.abs(pVal - limitDownVal) < 0.01;

      rtQuotes[codeKey] = {
        price: !isNaN(pVal) && pVal > 0 ? pVal.toLocaleString() : "-",
        highLow: !isNaN(hlVal) ? hlVal : 0,
        highLowText: !isNaN(hlVal) ? (hlVal > 0 ? "+" + hlVal : String(hlVal)) : "-",
        rateText: rateFormatted,
        priceNum: !isNaN(pVal) ? pVal : null,
        hlNum: !isNaN(hlVal) ? hlVal : null,
        isUp: hlVal > 0,
        isDown: hlVal < 0,
        refPrice: !isNaN(refVal) && refVal > 0 ? refVal : null,
        openPrice: !isNaN(openVal) && openVal > 0 ? openVal : null,
        highPrice: !isNaN(highVal) && highVal > 0 ? highVal : null,
        lowPrice: !isNaN(lowVal) && lowVal > 0 ? lowVal : null,
        vwap: !isNaN(vwapVal) && vwapVal > 0 ? vwapVal : null,
        volume: !isNaN(volVal) && volVal >= 0 ? volVal : null,
        outerRatio: outerParsed.text,
        outerRatioNum: outerParsed.num,
        vwapRelation: vwapRel,
        aboveVwap: hasPriceAndVwap ? (pVal >= vwapVal) : null,
        trend: trendArr,
        isLimitUp: isLimitUp,
        isLimitDown: isLimitDown
      };
    }
  }

  // 3. 抓取持股明細 (修正 H 欄損益率百分比)
  var chiguSheet = ss.getSheetByName(pk.holdingsSheet);
  var totalCostSum = 0;
  var totalUnrealizedSum = 0;
  var totalTodayPnl = 0;     // 今日損益合計 (見 computeTodayPnlForStock_：今天買進的部分用「現價-買進價」，其餘用「現價-昨收」)
  var todayQuoteMissing = 0; // 缺即時報價、無法計算今日損益的檔數
  var todayKeyForPnl = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
  var pocketTradeLots = [];
  try { pocketTradeLots = readTradeLots_(pocketKey); } catch (eTl) { pocketTradeLots = []; }
  var todayBuysByCode = getTodayBuysByCode_(pocketKey, todayKeyForPnl, pocketTradeLots);
  var lastBuyDateByCode = computeLastBuyDateByCode_(pocketTradeLots);

  if (chiguSheet && chiguSheet.getLastRow() >= 3) {
    var cLastRow = chiguSheet.getLastRow();
    var cData = chiguSheet.getRange(3, 1, cLastRow - 2, 12).getValues();

    for (var ci = 0; ci < cData.length; ci++) {
      var cRow = cData[ci];
      var sCode = normalizeCode_(cRow[0] || "");
      var sName = String(cRow[1] || "").trim();
      if (!sCode && !sName) continue;

      var costRaw = cRow[2];
      var sharesRaw = cRow[3];
      var avgPriceRaw = cRow[4];
      var pnlRaw = cRow[6];
      var pnlRateRaw = cRow[7]; // H 欄 (底層小數 -0.0191 或 -0.2208)

      var costNum = parseFloat(String(costRaw).replace(/,/g, "")) || 0;
      var sharesNum = parseFloat(String(sharesRaw).replace(/,/g, "")) || 0;
      var avgPriceNum = parseFloat(String(avgPriceRaw).replace(/,/g, "")) || 0;
      var pnlNum = parseFloat(String(pnlRaw).replace(/,/g, "")) || 0;
      var pnlRateFormatted = formatRatePercent(pnlRateRaw, true); // 正確轉為 "-1.91%"、"-22.09%"

      totalCostSum += costNum;
      totalUnrealizedSum += pnlNum;

      var quote = rtQuotes[sCode] || {};

      // 今日損益：今天買進、目前仍持有的股數用「現價-今天買進均價」，其餘（之前就持有的）用「現價-昨收」
      var todayPnl = null, todayRateNum = null;
      if (quote.hlNum !== null && quote.hlNum !== undefined && sharesNum > 0) {
        todayPnl = computeTodayPnlForStock_(sharesNum, quote.hlNum, quote.priceNum, todayBuysByCode[sCode]);
        totalTodayPnl += todayPnl;
        var prevClose = (quote.priceNum || 0) - quote.hlNum;
        if (prevClose > 0) todayRateNum = quote.hlNum / prevClose * 100;
      } else if (sharesNum > 0) {
        todayQuoteMissing++;
      }

      var pnlRateNum = parseFloat(String(pnlRateFormatted).replace(/[%+,]/g, ""));
      result.stocks.push({
        code: sCode,
        name: sName,
        price: quote.price || (avgPriceNum > 0 ? avgPriceNum.toFixed(2) : "-"),
        highLowText: quote.highLowText || "-",
        rateText: quote.rateText || "-",
        isUp: !!quote.isUp,
        isDown: !!quote.isDown,
        shares: sharesNum > 0 ? sharesNum.toLocaleString() : (sharesRaw || "-"),
        cost: costNum > 0 ? costNum.toLocaleString() : (costRaw || "-"),
        avgPrice: avgPriceNum > 0 ? avgPriceNum.toFixed(2) : (avgPriceRaw || "-"),
        pnlFormatted: (pnlNum > 0 ? "+" : "") + Math.round(pnlNum).toLocaleString(),
        pnlRate: pnlRateFormatted,
        isProfit: pnlNum > 0,
        isLoss: pnlNum < 0,
        // 今日損益與排序用數值欄位
        todayPnlText: todayPnl === null ? "-" : (todayPnl > 0 ? "+" : "") + Math.round(todayPnl).toLocaleString(),
        isTodayUp: todayPnl !== null && todayPnl > 0,
        isTodayDown: todayPnl !== null && todayPnl < 0,
        costNum: costNum,
        marketValueNum: costNum + pnlNum,
        todayPnlNum: todayPnl,
        todayRateNum: todayRateNum,
        pnlRateNum: isNaN(pnlRateNum) ? null : pnlRateNum,
        sharesNum: sharesNum, // 供「合計」頁「混合排序」模式合併同一檔股票的股數用
        weightNum: 0,
        weightText: "-",
        pocket: pk.key,
        pocketLabel: pk.label,
        trend: quote.trend || [],
        refPrice: quote.refPrice || null,
        priceNum: quote.priceNum !== undefined ? quote.priceNum : null,
        openPrice: quote.openPrice !== undefined ? quote.openPrice : null,
        highPrice: quote.highPrice !== undefined ? quote.highPrice : null,
        lowPrice: quote.lowPrice !== undefined ? quote.lowPrice : null,
        vwap: quote.vwap !== undefined ? quote.vwap : null,
        volume: quote.volume !== undefined ? quote.volume : null,
        outerRatio: quote.outerRatio || "-",
        outerRatioNum: quote.outerRatioNum !== undefined ? quote.outerRatioNum : null,
        vwapRelation: quote.vwapRelation || null,
        aboveVwap: quote.aboveVwap !== undefined ? quote.aboveVwap : null,
        isLimitUp: !!quote.isLimitUp,
        isLimitDown: !!quote.isLimitDown,
        lastBuyDate: lastBuyDateByCode[sCode] || ""
      });
    }
  }

  // 4. 抓取已實現損益（記錄頁 / 入出清單）
  var finalRealizedPnl = 0;
  var realizedFound = false;

  // (a) 優先使用 CONFIG.REALIZED_PNL_CELL 指定的儲存格 (這是寫死指向錢袋1「記錄」的儲存格，只適用於錢袋1)
  if (CONFIG.REALIZED_PNL_CELL && pk.key === "1") {
    try {
      // 支援數值或 "$322,026" / "-$85,078" 這類文字格式
      var cfgVal = parseFloat(String(ss.getRange(CONFIG.REALIZED_PNL_CELL).getValue()).replace(/[$,\s]/g, ""));
      if (!isNaN(cfgVal)) { finalRealizedPnl = cfgVal; realizedFound = true; }
    } catch (eCfg) {
      Logger.log("REALIZED_PNL_CELL 設定無效: " + eCfg.message);
    }
  }

  // (b) 自動搜尋「記錄」頁中引用「持有天數」與「損益」的公式
  var recordSheet = ss.getSheetByName(pk.recordSheet) || ss.getSheetByName(pk.recordSheetAlt);
  if (!realizedFound && recordSheet) {
    var rRange = recordSheet.getDataRange();
    var rVals = rRange.getValues();
    var rForms = rRange.getFormulas();

    for (var ri = 0; ri < rForms.length; ri++) {
      for (var rj = 0; rj < rForms[ri].length; rj++) {
        var fStr = String(rForms[ri][rj]);
        if (fStr.indexOf("持有天數") !== -1 && fStr.indexOf("損益") !== -1) {
          var calcVal = parseFloat(String(rVals[ri][rj]).replace(/,/g, ""));
          if (!isNaN(calcVal)) { finalRealizedPnl = calcVal; realizedFound = true; break; }
        }
      }
      if (realizedFound) break;
    }
  }

  // (c) 備援：加總「入出清單」中已出場 (持有天數 > 0) 的損益
  if (!realizedFound) {
    var tradeSheet = ss.getSheetByName(pk.tradeSheet) || ss.getSheetByName(pk.tradeSheetAlt);
    if (tradeSheet && tradeSheet.getLastRow() >= 2) {
      var tData = tradeSheet.getDataRange().getValues();
      // 依表頭名稱找欄位，找不到才使用預設 U 欄 / W 欄
      var daysCol = 20, pnlCol = 22;
      var tHeader = tData[0].map(function(h) { return String(h).trim(); });
      for (var hc = 0; hc < tHeader.length; hc++) {
        if (tHeader[hc].indexOf("持有天數") !== -1) daysCol = hc;
      }
      for (var hc2 = 0; hc2 < tHeader.length; hc2++) {
        if (tHeader[hc2] === "損益" || (tHeader[hc2].indexOf("損益") !== -1 && tHeader[hc2].indexOf("率") === -1 && tHeader[hc2].indexOf("%") === -1)) {
          pnlCol = hc2;
          break;
        }
      }
      for (var ti = 1; ti < tData.length; ti++) {
        var dayNum = parseFloat(String(tData[ti][daysCol]).replace(/,/g, "")) || 0;
        var tradePnl = parseFloat(String(tData[ti][pnlCol]).replace(/,/g, "")) || 0;
        if (dayNum > 0) finalRealizedPnl += tradePnl;
      }
    }
  }

  var combinedPnl = totalUnrealizedSum + finalRealizedPnl;
  var totalValueSum = totalCostSum + totalUnrealizedSum;

  // 持股權重 (以市值 = 成本 + 未實現損益 計算)
  for (var wi = 0; wi < result.stocks.length; wi++) {
    var st = result.stocks[wi];
    if (totalValueSum > 0 && st.marketValueNum > 0) {
      st.weightNum = st.marketValueNum / totalValueSum * 100;
      st.weightText = st.weightNum.toFixed(1) + "%";
    }
  }

  // 今日報酬率 = 今日損益 / 昨日市值
  var prevValue = totalValueSum - totalTodayPnl;
  var todayRateTotal = prevValue > 0 ? totalTodayPnl / prevValue * 100 : 0;
  var totalRate = totalCostSum > 0 ? ((totalUnrealizedSum / totalCostSum) * 100).toFixed(2) + "%" : "0.00%";

  result.portfolio = {
    totalCost: totalCostSum.toLocaleString(),
    totalValue: (totalCostSum + totalUnrealizedSum).toLocaleString(),
    unrealizedPnl: (totalUnrealizedSum > 0 ? "+" : "") + Math.round(totalUnrealizedSum).toLocaleString(),
    unrealizedRate: (totalUnrealizedSum > 0 ? "+" : "") + totalRate,
    realizedPnl: (finalRealizedPnl > 0 ? "+" : (finalRealizedPnl < 0 ? "-" : "")) + Math.abs(Math.round(finalRealizedPnl)).toLocaleString(),
    totalCombinedPnl: (combinedPnl > 0 ? "+" : (combinedPnl < 0 ? "-" : "")) + Math.abs(Math.round(combinedPnl)).toLocaleString(),
    isProfit: totalUnrealizedSum > 0,
    isLoss: totalUnrealizedSum < 0,
    isCombinedProfit: combinedPnl > 0,
    isCombinedLoss: combinedPnl < 0,
    todayPnl: (totalTodayPnl > 0 ? "+" : (totalTodayPnl < 0 ? "-" : "")) + Math.abs(Math.round(totalTodayPnl)).toLocaleString(),
    todayRate: (todayRateTotal > 0 ? "+" : "") + todayRateTotal.toFixed(2) + "%",
    isTodayProfit: totalTodayPnl > 0,
    isTodayLoss: totalTodayPnl < 0,
    todayQuoteMissing: todayQuoteMissing,
    // 純數值 (供每日資產快照使用)
    nums: {
      totalCost: totalCostSum,
      totalValue: totalValueSum,
      unrealized: totalUnrealizedSum,
      realized: finalRealizedPnl,
      combined: combinedPnl,
      today: totalTodayPnl
    }
  };

  // 今日是否已確定休市 (只讀已保存的判斷結果，不額外發 Request)，供網頁決定是否自動刷新
  // 註：報價/今日損益/日內快照已改用行事曆判斷 (不再呼叫 isMarketOpenToday_)，
  // 所以 MARKET_OPEN_STATUS 平常不會再被設定；這裡額外用 isTradingDay_() (純行事曆、無網路請求)
  // 兜底，確保週末/手動列的休市日在畫面上也會正確顯示「今日休市」，不會一直停在舊的殘值。
  var mStatus = PropertiesService.getScriptProperties().getProperty("MARKET_OPEN_STATUS") || "";
  var todayKeyM = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
  result.marketClosedToday = (mStatus === todayKeyM + ":0") || !isTradingDay_(new Date());
  result.scope = holdingsOnly ? "holdings" : "all";
  result.pocket = pk.key;

  // 今日損益日內曲線 (輕量，兩種 scope 都回傳，讓今日損益大數字旁的曲線能即時更新)
  try { result.intraday = readIntradayPnl_(ss, pk.key); } catch (eIntraday) { result.intraday = []; }

  // 注意/處置風險提示 (兩種 scope 都回傳，讓頂部警告能即時更新；功能尚未啟用時為 null)
  try { result.alerts = readAlertStatus_(ss, result.stocks); } catch (eAlert) { result.alerts = null; }

  // 階段 2 & 3：觀察清單、技術體檢與題材對照 (兩種 scope 皆回傳)
  // s30f §1：一次請求只呼叫一次 collectStage2TargetCodes_(ss)，共用產生 holdingCodes 與 themes
  var stage2Targets = [];
  try {
    stage2Targets = Array.isArray(sharedTargetsOpt) ? sharedTargetsOpt : collectStage2TargetCodes_(ss);
  } catch (eSt2) {
    stage2Targets = [];
  }
  var holdingCodes = [];
  var seenHoldCode = {};
  stage2Targets.forEach(function(t) {
    if (!t || !t.isHolding) return;
    var hc = normalizeCode_(t.code);
    if (hc && !seenHoldCode[hc]) {
      seenHoldCode[hc] = true;
      holdingCodes.push(hc);
    }
  });
  result.holdingCodes = holdingCodes;
  try { result.watchlist = readWatchlist_(ss, true); } catch (eWl) { result.watchlist = []; }
  try { result.diagnosis = readDiagnosisForApi_(ss, result.stocks, result.watchlist); } catch (eDg) { result.diagnosis = { updatedAt: "", holdings: {}, watchlist: {} }; }
  try { result.themes = buildThemesForApi_(ss, result.stocks, result.watchlist, stage2Targets); } catch (eTh) { result.themes = { items: [], confirmedThemes: [], themeStocks: {}, codeThemes: {} }; }

  if (holdingsOnly) {
    try { cache.put(CACHE_KEY, JSON.stringify(result), 60); } catch (eH) {}
    return result;
  }

  // 績效曲線資料 (資產曲線分頁)
  result.equity = readEquityHistory_(ss, pk.key);

  // 已平倉交易績效檢討資料 (入出清單分頁)
  try {
    var allLots = Array.isArray(pocketTradeLots) ? pocketTradeLots : readTradeLots_(pk.key);
    result.tradeLots = allLots.filter(function(l) { return Boolean(l && l.sell); });
    result.tradeReview = computeTradeStats_(result.tradeLots);
  } catch (eTr) {
    result.tradeLots = [];
    result.tradeReview = computeTradeStats_([]);
  }

  // 每日情報 (最近一天)
  try { result.intel = readLatestIntel_(ss); } catch (eI) { result.intel = null; }

  // 5. 抓取「財訊」分頁（公司手風琴式摺疊）
  var newsSheet = ss.getSheetByName("財訊") || ss.getSheetByName("財訊頁") || ss.getSheetByName("即時財訊") || ss.getSheetByName("新聞");
  if (newsSheet && newsSheet.getLastRow() >= 2) {
    var nLastRow = newsSheet.getLastRow();
    var nLastCol = Math.max(newsSheet.getLastColumn(), 20);
    var nStartRow = 2;
    var nNumRows = nLastRow - 1;

    if (nNumRows > 0) {
      var nData = newsSheet.getRange(nStartRow, 1, nNumRows, nLastCol).getValues();
      var rawRecords = [];

      var parseCellDate = function(val) {
        if (!val) return "";
        if (val instanceof Date) {
          return Utilities.formatDate(val, "Asia/Taipei", "yyyy.MM.dd");
        }
        return String(val).trim();
      };

      for (var ni = 0; ni < nData.length; ni++) {
        var rowItem = nData[ni];
        // 左側表格 (A~H 欄)
        var compL = String(rowItem[0] || "").trim();
        var codeL = String(rowItem[1] || "").replace(/\.0$/, "").trim();
        if (compL || codeL) {
          rawRecords.push({
            company: compL,
            code: codeL,
            date: parseCellDate(rowItem[2]),
            action: String(rowItem[3] || "").trim(),
            position: String(rowItem[4] || "").trim(),
            target: String(rowItem[5] || "").trim(),
            summary: String(rowItem[6] || "").trim(),
            price: String(rowItem[7] || "").trim()
          });
        }
        // 右側表格 (M~T 欄)
        if (rowItem.length >= 14) {
          var compR = String(rowItem[12] || "").trim();
          var codeR = String(rowItem[13] || "").replace(/\.0$/, "").trim();
          if (compR || codeR) {
            rawRecords.push({
              company: compR,
              code: codeR,
              date: parseCellDate(rowItem[14]),
              action: String(rowItem[15] || "").trim(),
              position: String(rowItem[16] || "").trim(),
              target: String(rowItem[17] || "").trim(),
              summary: String(rowItem[18] || "").trim(),
              price: String(rowItem[19] || "").trim()
            });
          }
        }
      }

      var companyMap = {};
      for (var rk = 0; rk < rawRecords.length; rk++) {
        var rec = rawRecords[rk];
        var grpKey = rec.code ? rec.code : rec.company;
        if (!grpKey) continue;

        if (!companyMap[grpKey]) {
          companyMap[grpKey] = {
            code: rec.code || "",
            name: rec.company || "",
            reports: []
          };
        }
        if (!companyMap[grpKey].name && rec.company) companyMap[grpKey].name = rec.company;
        if (!companyMap[grpKey].code && rec.code) companyMap[grpKey].code = rec.code;
        companyMap[grpKey].reports.push(rec);
      }

      var cKeys = Object.keys(companyMap);
      for (var ck = 0; ck < cKeys.length; ck++) {
        var cObj = companyMap[cKeys[ck]];
        cObj.reports.sort(function(a, b) {
          return String(b.date).localeCompare(String(a.date));
        });

        var latestRep = cObj.reports[0] || {};
        cObj.latestDate = latestRep.date || "-";
        cObj.latestAction = latestRep.action || "-";
        cObj.latestTarget = latestRep.target || "-";
        cObj.count = cObj.reports.length;

        var cCode = normalizeCode_(cObj.code);
        if (cCode && rtQuotes[cCode]) {
          var q = rtQuotes[cCode];
          cObj.rtPrice = q.price;
          cObj.rtRate = q.rateText; // 正確帶入百分比
          cObj.isUp = q.isUp;
          cObj.isDown = q.isDown;
        } else {
          cObj.rtPrice = "";
          cObj.rtRate = "";
          cObj.isUp = false;
          cObj.isDown = false;
        }
        result.companies.push(cObj);
      }

      result.companies.sort(function(a, b) {
        var dateCmp = String(b.latestDate).localeCompare(String(a.latestDate));
        if (dateCmp !== 0) return dateCmp;
        return b.count - a.count;
      });
    }
  }

  try { cache.put(CACHE_KEY, JSON.stringify(result), 90); } catch (e) {}
  return result;
}

/**
 * 「兩個錢袋合計」總覽：分別取得每個錢袋的完整資料，把金額類數字加總、
 * 持股/公司清單合併 (每筆都帶 pocket 標籤方便網頁分組顯示)，
 * 大盤/財訊等與錢袋無關的資料沿用錢袋1的結果即可 (兩邊抓到的內容理論上一樣)。
 * 注意：目前「合計」只做金額加總，不會把兩個錢袋的資產曲線畫成單一條融合曲線
 * (兩邊歷史起始日、進出場時間點都不同，直接相加沒有意義)；
 * 網頁上合計頁籤顯示的是「兩條曲線疊在一起看」，不是一條合併曲線。
 */
function getMobileWatchlistDataCombined_(forceRefresh, scope) {
  var holdingsOnly = (scope === "holdings");
  var ssCombined = null;
  try { ssCombined = SpreadsheetApp.getActiveSpreadsheet(); } catch (eSsC) { ssCombined = null; }
  var sharedTargets = [];
  try { sharedTargets = ssCombined ? collectStage2TargetCodes_(ssCombined) : []; } catch (eStC) { sharedTargets = []; }

  var parts = Object.keys(POCKETS).map(function (k) {
    try { return getMobileWatchlistData(forceRefresh, scope, k, sharedTargets); } catch (e) { return null; }
  }).filter(function (d) { return d; });

  if (!parts.length) return { error: "no_pockets" };
  var base = parts[0];

  var sumNums = { totalCost: 0, totalValue: 0, unrealized: 0, realized: 0, combined: 0, today: 0 };
  var todayQuoteMissing = 0;
  parts.forEach(function (d) {
    var n = (d.portfolio && d.portfolio.nums) || {};
    sumNums.totalCost += n.totalCost || 0;
    sumNums.totalValue += n.totalValue || 0;
    sumNums.unrealized += n.unrealized || 0;
    sumNums.realized += n.realized || 0;
    sumNums.combined += n.combined || 0;
    sumNums.today += n.today || 0;
    todayQuoteMissing += (d.portfolio && d.portfolio.todayQuoteMissing) || 0;
  });
  var prevValue = sumNums.totalValue - sumNums.today;
  var todayRateTotal = prevValue > 0 ? sumNums.today / prevValue * 100 : 0;
  var totalRate = sumNums.totalCost > 0 ? ((sumNums.unrealized / sumNums.totalCost) * 100).toFixed(2) + "%" : "0.00%";
  var plus = function (v) { return v > 0 ? "+" : ""; };
  var plusMinus = function (v) { return v > 0 ? "+" : (v < 0 ? "-" : ""); };

  var result = {
    updateTime: base.updateTime,
    market: base.market,
    stocks: [],
    companies: [],
    news: base.news || [],
    marketClosedToday: base.marketClosedToday,
    scope: holdingsOnly ? "holdings" : "all",
    pocket: "combined",
    intraday: [],
    portfolio: {
      totalCost: sumNums.totalCost.toLocaleString(),
      totalValue: sumNums.totalValue.toLocaleString(),
      unrealizedPnl: plus(sumNums.unrealized) + Math.round(sumNums.unrealized).toLocaleString(),
      unrealizedRate: plus(sumNums.unrealized) + totalRate,
      realizedPnl: plusMinus(sumNums.realized) + Math.abs(Math.round(sumNums.realized)).toLocaleString(),
      totalCombinedPnl: plusMinus(sumNums.combined) + Math.abs(Math.round(sumNums.combined)).toLocaleString(),
      isProfit: sumNums.unrealized > 0,
      isLoss: sumNums.unrealized < 0,
      isCombinedProfit: sumNums.combined > 0,
      isCombinedLoss: sumNums.combined < 0,
      todayPnl: plusMinus(sumNums.today) + Math.abs(Math.round(sumNums.today)).toLocaleString(),
      todayRate: plus(todayRateTotal) + todayRateTotal.toFixed(2) + "%",
      isTodayProfit: sumNums.today > 0,
      isTodayLoss: sumNums.today < 0,
      todayQuoteMissing: todayQuoteMissing,
      nums: sumNums
    }
  };

  // 持股/公司清單：直接合併 (每筆都已經帶 pocket/pocketLabel 標籤)
  parts.forEach(function (d) {
    (d.stocks || []).forEach(function (s) { result.stocks.push(s); });
    (d.companies || []).forEach(function (c) { result.companies.push(c); });
  });

  // 今日損益走勢：依時間點加總兩個錢袋的損益 (某個時間點只有一邊有資料時，另一邊視為 0)
  // rate 是用「目前」合計市值概算的粗略報酬率，只供圖表提示參考，不是嚴謹的逐分鐘報酬率
  var intradayMap = {};
  parts.forEach(function (d) {
    (d.intraday || []).forEach(function (p) {
      if (!intradayMap[p.t]) intradayMap[p.t] = 0;
      intradayMap[p.t] += p.pnl || 0;
    });
  });
  var baseForRate = sumNums.totalValue - sumNums.today;
  result.intraday = Object.keys(intradayMap).sort().map(function (t) {
    var pnl = intradayMap[t];
    return { t: t, pnl: pnl, rate: baseForRate > 0 ? Number((pnl / baseForRate * 100).toFixed(3)) : 0 };
  });

  // 階段 2 & 3：合併觀察清單、技術體檢與題材對照
  var holdingCodesCombined = [];
  var seenHoldCombined = {};
  sharedTargets.forEach(function(t) {
    if (!t || !t.isHolding) return;
    var hc = normalizeCode_(t.code);
    if (hc && !seenHoldCombined[hc]) {
      seenHoldCombined[hc] = true;
      holdingCodesCombined.push(hc);
    }
  });
  result.holdingCodes = holdingCodesCombined;
  result.watchlist = base.watchlist || [];
  try {
    result.diagnosis = readDiagnosisForApi_(ssCombined || SpreadsheetApp.getActiveSpreadsheet(), result.stocks, result.watchlist);
  } catch (eDgC) {
    result.diagnosis = base.diagnosis || { updatedAt: "", holdings: {}, watchlist: {} };
  }
  try {
    result.themes = buildThemesForApi_(ssCombined || SpreadsheetApp.getActiveSpreadsheet(), result.stocks, result.watchlist, sharedTargets);
  } catch (eThC) {
    result.themes = base.themes || { items: [], confirmedThemes: [], themeStocks: {}, codeThemes: {} };
  }

  if (holdingsOnly) return result;

  // 績效：各錢袋各自一條曲線 (equityByPocket)，網頁可選擇疊加顯示，不做金額合併的單一曲線
  // N1：合計模式只傳 tradeLotsByPocket，前端自行合併，不重複傳送 tradeLots 陣列
  result.equityByPocket = {};
  result.tradeLotsByPocket = {};
  result.tradeReviewByPocket = {};
  var combinedLots = [];
  parts.forEach(function (d, i) {
    var key = Object.keys(POCKETS)[i];
    result.equityByPocket[key] = { label: POCKETS[key].label, equity: d.equity || [] };
    var pLots = (d && d.tradeLots) || [];
    result.tradeLotsByPocket[key] = pLots;
    result.tradeReviewByPocket[key] = (d && d.tradeReview) || computeTradeStats_(pLots);
    pLots.forEach(function(l) { combinedLots.push(l); });
  });
  result.tradeReview = computeTradeStats_(combinedLots);
  result.equity = base.equity; // 相容舊版網頁：預設仍給錢袋1的曲線
  result.intel = base.intel || null;
  try { result.alerts = readAlertStatus_(SpreadsheetApp.getActiveSpreadsheet(), result.stocks); } catch (eAlertC) { result.alerts = null; }

  return result;
}

/**
 * 組合 HTML5 手機端介面 (持股依成本由高到低降序排列)
 */
/**
 * 產生「獨立網頁版」HTML (放在 GitHub Pages 等任何靜態網站，畫面上方不會出現 Apps Script 橫幅)
 * 執行後到「執行紀錄」看不到完整內容，請改用：檔案會建立在雲端硬碟根目錄「即時持股看盤.html」
 */
function exportStandaloneHtml() {
  var html = buildMobileAppHtml(null, true);
  var file = DriveApp.createFile("即時持股看盤.html", html, MimeType.HTML);
  Logger.log("✅ 已產生獨立網頁檔：" + file.getUrl());
}

/**
 * U6 輔助純函式：取得台北今日日期字串 yyyy/MM/dd（支援測試傳入 todayOverride）
 */
function getTaipeiTodayDateKey_(todayOverride) {
  if (todayOverride !== undefined && todayOverride !== null && String(todayOverride).trim() !== "") {
    var ov = String(todayOverride).replace(/^'/, "").trim();
    var mOv = ov.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})/);
    if (mOv) {
      return mOv[1] + "/" + ("0" + mOv[2]).slice(-2) + "/" + ("0" + mOv[3]).slice(-2);
    }
    return ov;
  }
  try {
    if (typeof Utilities !== "undefined" && Utilities && typeof Utilities.formatDate === "function") {
      return Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
    }
  } catch (eU) {}
  var now = new Date();
  var tp = new Date(now.getTime() + 8 * 3600000);
  var y = tp.getUTCFullYear();
  var m = ("0" + (tp.getUTCMonth() + 1)).slice(-2);
  var d = ("0" + tp.getUTCDate()).slice(-2);
  return y + "/" + m + "/" + d;
}

/**
 * U6-2 & s28b 純函式：將「三大法人」情報項目解析為收合單行（日期、合計買賣超/持平、5日累計、尚未更新提示、標籤）與展開明細表格資料；
 * 解析失敗時 parsedOk = false，前端退回顯示原文。
 */
function parseIntelInstLine_(item, diagDataDate) {
  if (!item || typeof item !== "object") return null;
  var summary = String(item.summary || "").trim();
  var val = String(item.value || "").trim();
  var title = String(item.title || "").trim();

  var totalLotsText = "";
  var mValLots = val.match(/^([+-]?[\d,]+\s*張)/);
  if (mValLots) {
    totalLotsText = mValLots[1].replace(/\s+/g, " ");
  } else {
    var mSumLots = summary.match(/合計\s*([+-]?[\d,]+\s*張)/);
    if (mSumLots) totalLotsText = mSumLots[1].replace(/\s+/g, " ");
  }
  var hasRecognizedTotalLots = Boolean(totalLotsText);
  var totalLots = 0;
  if (hasRecognizedTotalLots) {
    var numMatch = totalLotsText.replace(/,/g, "").match(/([+-]?\d+(?:\.\d+)?)/);
    totalLots = numMatch ? parseFloat(numMatch[1]) : 0;
    if (isNaN(totalLots)) totalLots = 0;
  }
  var breakdownText = summary.replace(/\s*【[^】]+】\s*$/, "").trim();
  if (!totalLotsText) totalLotsText = val || breakdownText || summary || title || "-";

  var tags = [];
  var addTag = function(t) {
    var s = String(t || "").trim();
    if (s && tags.indexOf(s) === -1) tags.push(s);
  };
  var mBracket = summary.match(/【([^】]+)】/);
  if (mBracket && mBracket[1]) {
    mBracket[1].split(/[、,，]/).forEach(addTag);
  }
  var mValParen = val.match(/（([^）]+)）/);
  if (mValParen && mValParen[1]) {
    mValParen[1].split(/[、,，]/).forEach(addTag);
  }
  var mDate = title.match(/^(\d{4}[\/\-]\d{2}[\/\-]\d{2})/);
  var rawDateText = mDate ? mDate[1] : String(item.date || "").trim();
  var normDateKey = function(s) {
    var m = String(s || "").trim().match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
    if (!m) return "";
    return m[1] + "/" + ("0" + parseInt(m[2], 10)).slice(-2) + "/" + ("0" + parseInt(m[3], 10)).slice(-2);
  };
  var dateText = normDateKey(rawDateText) || rawDateText;
  var shortDateText = dateText.length >= 10 ? dateText.slice(5) : dateText;

  // s28b：法人資料日早於 diagnosis.dataDate 時標示「尚未更新」；無 diagnosis.dataDate 時不判斷
  var normInstDate = normDateKey(dateText);
  var normDiagDate = normDateKey(diagDataDate !== undefined ? diagDataDate : item.diagDataDate);
  var isStale = Boolean(normInstDate && normDiagDate && normInstDate < normDiagDate);

  var parseIntSafe = function(s) {
    var n = parseInt(String(s || "").replace(/,/g, "").trim(), 10);
    return isNaN(n) ? null : ((n === 0 || Object.is(n, -0)) ? 0 : n);
  };
  var fmtBuySell = function(n, prefixWord) {
    var pfx = prefixWord || "";
    if (n > 0) return pfx + "買超 " + Math.abs(n).toLocaleString() + " 張";
    if (n < 0) return pfx + "賣超 " + Math.abs(n).toLocaleString() + " 張";
    return pfx ? (pfx + "持平") : "持平";
  };
  var fmt5dSigned = function(n) {
    var z = (n === 0 || Object.is(n, -0)) ? 0 : n;
    return (z > 0 ? "+" : "") + z.toLocaleString();
  };
  var parseStreak = function(rawSt) {
    var s = String(rawSt || "").trim();
    if (s === "持平") {
      return { text: "持平", dir: 0, days: 0, capped: false, isBold: false };
    }
    var m = s.match(/^連(買|賣)\s*(≥?)\s*(\d+)\s*日$/);
    if (!m) return null;
    var dir = m[1] === "買" ? 1 : -1;
    var capped = m[2] === "≥";
    var days = parseInt(m[3], 10);
    if (isNaN(days) || days < 1) return null;
    return {
      text: "連" + m[1] + " " + (capped ? "≥" : "") + days + " 日",
      dir: dir,
      days: days,
      capped: capped,
      isBold: days >= 3
    };
  };

  var parseMainCat = function(catName) {
    var re = new RegExp("(?:^|[\\s　])" + catName + "\\s+([+-]?[\\d,]+)\\s*張（5日\\s*([+-]?[\\d,]+)\\s*張｜([^）]+)）");
    var m = breakdownText.match(re);
    if (!m) return null;
    var latest = parseIntSafe(m[1]);
    var sum5d = parseIntSafe(m[2]);
    var st = parseStreak(m[3]);
    if (latest === null || sum5d === null || !st) return null;
    return {
      label: catName,
      latest: latest,
      latestText: fmtBuySell(latest, ""),
      isUp: latest > 0,
      isDown: latest < 0,
      sum5d: sum5d,
      sum5dSignedText: fmt5dSigned(sum5d),
      sum5dText: "5日 " + fmt5dSigned(sum5d),
      sum5dUp: sum5d > 0,
      sum5dDown: sum5d < 0,
      streakText: st.text,
      streakDir: st.dir,
      streakDays: st.days,
      streakCapped: st.capped,
      streakBold: st.isBold
    };
  };

  var rForeign = parseMainCat("外資");
  var rTrust = parseMainCat("投信");
  var rDealer = parseMainCat("自營商");

  var mTotal = breakdownText.match(/(?:^|[\s　])合計\s+([+-]?[\d,]+)\s*張（5日\s*([+-]?[\d,]+)\s*張）/);
  var rTotal = null;
  if (mTotal) {
    var tLatest = parseIntSafe(mTotal[1]);
    var tSum5d = parseIntSafe(mTotal[2]);
    if (tLatest !== null && tSum5d !== null) {
      rTotal = {
        label: "合計",
        latest: tLatest,
        latestText: fmtBuySell(tLatest, ""),
        isUp: tLatest > 0,
        isDown: tLatest < 0,
        sum5d: tSum5d,
        sum5dSignedText: fmt5dSigned(tSum5d),
        sum5dText: "5日 " + fmt5dSigned(tSum5d),
        sum5dUp: tSum5d > 0,
        sum5dDown: tSum5d < 0,
        streakText: "",
        streakDir: 0,
        streakDays: 0,
        streakCapped: false,
        streakBold: false
      };
    }
  }

  var mFd = breakdownText.match(/(?:^|[\s　])外資自營商\s+([+-]?[\d,]+)\s*張/);
  var rForeignDealer = null;
  if (mFd) {
    var fdLatest = parseIntSafe(mFd[1]);
    if (fdLatest !== null && fdLatest !== 0) {
      rForeignDealer = {
        label: "外資自營商",
        latest: fdLatest,
        latestText: fmtBuySell(fdLatest, ""),
        isUp: fdLatest > 0,
        isDown: fdLatest < 0,
        sum5d: null,
        sum5dSignedText: "",
        sum5dText: "",
        sum5dUp: false,
        sum5dDown: false,
        streakText: "",
        streakDir: 0,
        streakDays: 0,
        streakCapped: false,
        streakBold: false
      };
    }
  }

  var parsedOk = Boolean(rForeign && rTrust && rDealer && rTotal);
  var rows = [];
  var collapsedTotalText = "";
  var totalSum5d = null;
  var totalSum5dSignedText = "";
  var totalSum5dText = "";
  var collapsedLineText = "";

  if (parsedOk) {
    totalLots = rTotal.latest;
    totalSum5d = rTotal.sum5d;
    totalSum5dSignedText = rTotal.sum5dSignedText;
    totalSum5dText = rTotal.sum5dText;
    collapsedTotalText = rTotal.latest === 0 ? "合計持平" : fmtBuySell(rTotal.latest, "合計");
    collapsedLineText = "三大法人" + (shortDateText ? (" " + shortDateText) : "") +
      "　" + collapsedTotalText +
      "　" + totalSum5dText;
    rows.push(rForeign, rTrust, rDealer);
    if (rForeignDealer) rows.push(rForeignDealer);
    rows.push(rTotal);
  }

  return {
    parsedOk: parsedOk,
    dateText: dateText,
    shortDateText: shortDateText,
    isStale: isStale,
    staleLabel: isStale ? "尚未更新" : "",
    totalLots: totalLots,
    totalLotsText: totalLotsText,
    collapsedTotalText: collapsedTotalText,
    totalSum5d: totalSum5d,
    totalSum5dSignedText: totalSum5dSignedText,
    totalSum5dText: totalSum5dText,
    collapsedLineText: collapsedLineText,
    isUp: (parsedOk || hasRecognizedTotalLots) && totalLots > 0,
    isDown: (parsedOk || hasRecognizedTotalLots) && totalLots < 0,
    tags: tags,
    rows: rows,
    breakdownText: breakdownText,
    rawSummary: summary,
    rawValue: val,
    rawTitle: title
  };
}

/**
 * U6-2 純函式：將「月營收」情報項目解析為單行摘要（月份、年增率 %、新高/連增標籤、資料日期）與可展開明細
 */
function parseIntelRevLine_(item) {
  if (!item || typeof item !== "object") return null;
  var summary = String(item.summary || "").trim();
  var val = String(item.value || "").trim();
  var title = String(item.title || "").trim();

  var mMonth = (title + " " + summary).match(/(\d{4}\/\d{2})/);
  var monthKey = mMonth ? mMonth[1] : "";
  var dateText = String(item.date || "").trim();
  var shortDateText = dateText.length >= 10 ? dateText.slice(5) : dateText;

  var yoyText = "";
  var mYoySum = summary.match(/年增\s*([+-]?\d+(?:\.\d+)?%|-)/);
  if (mYoySum) {
    yoyText = mYoySum[1];
  } else {
    var mYoyVal = val.match(/^([+-]?\d+(?:\.\d+)?%|-)/);
    if (mYoyVal) yoyText = mYoyVal[1];
  }
  if (!yoyText) yoyText = "-";

  var yoyNum = null;
  var mNum = yoyText.match(/([+-]?\d+(?:\.\d+)?)/);
  if (mNum) {
    var parsed = parseFloat(mNum[1]);
    if (!isNaN(parsed)) yoyNum = parsed;
  }

  var tags = [];
  var addTag = function(t) {
    var s = String(t || "").trim();
    if (s && tags.indexOf(s) === -1) tags.push(s);
  };
  var mBracket = summary.match(/【([^】]+)】/);
  if (mBracket && mBracket[1]) {
    mBracket[1].split(/[、,，]/).forEach(addTag);
  }
  var mValParen = val.match(/（([^）]+)）/);
  if (mValParen && mValParen[1]) {
    mValParen[1].split(/[、,，]/).forEach(addTag);
  }

  var detailText = summary.replace(/\s*【[^】]+】\s*$/, "").trim();

  return {
    monthKey: monthKey,
    dateText: dateText,
    shortDateText: shortDateText,
    yoyText: yoyText,
    yoyNum: yoyNum,
    isUp: yoyNum !== null && yoyNum > 0,
    isDown: yoyNum !== null && yoyNum < 0,
    tags: tags,
    detailText: detailText
  };
}

/**
 * U6-4 純函式：新聞摘要預設限兩行，點擊展開全文
 */
function formatIntelSummaryTwoLines_(summary, isExpanded, maxChars) {
  var limit = (typeof maxChars === "number" && maxChars > 10) ? maxChars : 76;
  var full = String(summary === undefined || summary === null ? "" : summary).trim();
  if (!full) {
    return { fullText: "", displayText: "", isClamped: false, needsClamp: false };
  }
  var lines = full.split(/\r?\n/);
  var needsClamp = full.length > limit || lines.length > 2;
  if (!needsClamp || isExpanded) {
    return { fullText: full, displayText: full, isClamped: false, needsClamp: Boolean(needsClamp) };
  }
  var base = lines.length > 2 ? lines.slice(0, 2).join(" ") : full;
  if (base.length > limit) {
    base = base.slice(0, limit);
  }
  return {
    fullText: full,
    displayText: base + "…",
    isClamped: true,
    needsClamp: true
  };
}

/**
 * s30 §5 純函式：判斷新聞原標題是否為英文
 * - 沒有中日韓字元，而且英文字母占非空白字元的比例 >= 60% -> 真
 */
function isEnglishNewsTitle_(origTitle) {
  var s = String(origTitle === undefined || origTitle === null ? "" : origTitle);
  var nonWs = s.replace(/\s+/g, "");
  if (!nonWs.length) return false;
  if (/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f\uac00-\ud7af]/.test(nonWs)) {
    return false;
  }
  var letters = (nonWs.match(/[A-Za-z]/g) || []).length;
  return (letters / nonWs.length) >= 0.6;
}

/**
 * U6-6 & s17b #1 純函式：判斷【通知】排程失敗是否已由同一天、同時段更晚寫入的「消息摘要」補跑成功
 * - 只有標題符合 ^【通知】AI 情報排程執行失敗（(早盤|盤後|週報) 的 AI 排程失敗通知，才參與「已補跑成功」判斷
 * - 時段一律從標題取得，絕不退回使用 it.session
 * - Telegram、體檢、上限提醒等其他通知一律不自動收合
 */
function evaluateIntelNoticesResolution_(allItems) {
  var list = Array.isArray(allItems) ? allItems : [];
  var summaryWrites = [];
  list.forEach(function(it) {
    if (!it || typeof it !== "object") return;
    var t = String(it.title || "").trim();
    if (t.indexOf("【通知】") === 0 || it.part === "通知") return;
    var isMsgSummary = it.part === "消息摘要" || (!it.part && it.cat === "個股");
    var isThemeSummary = it.part === "題材消息" || (!it.part && it.cat === "題材");
    if ((isMsgSummary || isThemeSummary) && it.writtenAt) {
      summaryWrites.push({
        date: String(it.date || "").trim(),
        session: String(it.session || "").trim(),
        writtenAt: String(it.writtenAt || "").trim(),
        isMsgSummary: isMsgSummary,
        isThemeSummary: isThemeSummary
      });
    }
  });

  var aiFailTitleRe = /^【通知】AI 情報排程執行失敗（(早盤|盤後|週報)/;
  var notices = [];
  list.forEach(function(it, idx) {
    if (!it || typeof it !== "object") return;
    var title = String(it.title || "").trim();
    if (title.indexOf("【通知】") !== 0 && it.part !== "通知") return;

    var mFail = title.match(aiFailTitleRe);
    var isScheduleFailure = Boolean(mFail);
    var targetSession = mFail ? mFail[1] : "";

    var noticeDate = String(it.date || "").trim();
    var noticeWrittenAt = String(it.writtenAt || "").trim();
    var resolvedBy = "";

    if (isScheduleFailure && targetSession && noticeWrittenAt) {
      for (var i = 0; i < summaryWrites.length; i++) {
        var sw = summaryWrites[i];
        var sameDay = (noticeDate && sw.date) ? (noticeDate === sw.date) : (!noticeDate && !sw.date);
        if (!sameDay || !(sw.writtenAt > noticeWrittenAt)) continue;
        var sessionMatch = false;
        if (targetSession === "早盤" || targetSession === "盤後") {
          sessionMatch = sw.isMsgSummary && sw.session === targetSession;
        } else if (targetSession === "週報") {
          sessionMatch = (sw.isThemeSummary || sw.isMsgSummary) && (sw.session === "週報" || sw.session === "盤後");
        }
        if (sessionMatch) {
          if (!resolvedBy || sw.writtenAt > resolvedBy) {
            resolvedBy = sw.writtenAt;
          }
        }
      }
    }

    var isResolved = Boolean(resolvedBy);
    notices.push({
      id: "notice_" + idx,
      item: it,
      title: title,
      summary: String(it.summary || "").trim(),
      value: String(it.value || "").trim(),
      date: noticeDate,
      session: String(it.session || "").trim(),
      targetSession: targetSession,
      writtenAt: noticeWrittenAt,
      isScheduleFailure: isScheduleFailure,
      resolved: isResolved,
      collapsed: isResolved,
      badgeText: isResolved ? "✓ 已補跑成功" : "",
      resolvedByWrittenAt: resolvedBy
    });
  });

  return notices;
}

/**
 * U6-1 ~ U6-4 & s17b #2 純函式：將持股、觀察清單、題材對照與每日情報（三大法人、月營收、個股新聞）組合成每檔一張的個股卡資料
 * - 今日重點與排序中的「有官方重訊」「風險新聞」只採用日期等於台北今天（todayKey）的項目
 * - 舊日期的新聞照常放進卡片，但標記 isToday = false 與 shortDate（如「12/01」），不算進今日重點
 */
function buildIntelStockCards_(data, todayOverride) {
  var d = data || {};
  var todayKey = getTaipeiTodayDateKey_(todayOverride !== undefined ? todayOverride : d.today);
  var stocks = Array.isArray(d.stocks) ? d.stocks : [];
  var watchlist = Array.isArray(d.watchlist) ? d.watchlist : [];
  var themeObj = d.themes || {};
  var themeItems = Array.isArray(themeObj.items) ? themeObj.items : [];
  var codeConfirmedMap = themeObj.codeThemes || {};
  var rawIntelItems = (d.intel && Array.isArray(d.intel.items)) ? d.intel.items : [];
  var partsMap = (d.intel && d.intel.parts) || {};

  var byCode = {};
  var order = [];
  var normCode = function(c) {
    return String(c === undefined || c === null ? "" : c).replace(/^'/, "").trim().toUpperCase();
  };

  var ensureCard = function(code, name, role) {
    var c = normCode(code);
    if (!c) return null;
    var normRole = (role === "持股" || role === "觀察") ? role : "其他";
    if (!byCode[c]) {
      byCode[c] = {
        code: c,
        name: String(name || "").trim(),
        isHolding: normRole === "持股",
        isWatchlist: normRole === "觀察",
        role: normRole,
        themes: [],
        instItem: null,
        instLine: null,
        revItem: null,
        revLine: null,
        newsItems: [],
        podItems: [],
        hasOfficialNews: false,
        hasTodayNews: false,
        hasInstTags: false,
        hasRevTags: false,
        hasChipTag: false,
        hasVerifyNews: false,
        hasRiskKeyword: false,
        todayKey: todayKey,
        originalIndex: order.length
      };
      order.push(c);
    } else {
      if (name && !byCode[c].name) byCode[c].name = String(name).trim();
      if (normRole === "持股") {
        byCode[c].isHolding = true;
        byCode[c].role = "持股";
      } else if (normRole === "觀察") {
        byCode[c].isWatchlist = true;
        if (!byCode[c].isHolding) byCode[c].role = "觀察";
      }
    }
    return byCode[c];
  };

  // s30g §1：data.holdingCodes 為陣列時，持股集合只用它（僅從 stocks 補顯示名稱）；無 holdingCodes 時（舊版回應）才退回 data.stocks
  var stockNameByCode = {};
  stocks.forEach(function(s) {
    if (!s || !s.code) return;
    var sc = normCode(s.code);
    if (sc && s.name && !stockNameByCode[sc]) stockNameByCode[sc] = String(s.name).trim();
  });
  if (Array.isArray(d.holdingCodes)) {
    d.holdingCodes.forEach(function(hc) {
      var c = normCode(hc);
      if (c) ensureCard(c, stockNameByCode[c] || "", "持股");
    });
  } else {
    stocks.forEach(function(s) {
      if (!s || !s.code) return;
      if (s.sharesNum !== undefined && s.sharesNum !== null && Number(s.sharesNum) <= 0) return;
      ensureCard(s.code, s.name, "持股");
    });
  }

  watchlist.forEach(function(w) {
    if (!w || !w.code) return;
    if (w.enabled === false || String(w.enabled || "").trim().toUpperCase() === "N") return;
    ensureCard(w.code, w.name, "觀察");
  });

  // 掛載個股題材（已確認：實線邊框；AI 建議待確認：虛線邊框 + ?）
  var themeRowByCode = {};
  themeItems.forEach(function(tr) {
    var c = normCode(tr && tr.code);
    if (c) themeRowByCode[c] = tr;
  });

  rawIntelItems.forEach(function(it) {
    if (!it || typeof it !== "object") return;
    var c = normCode(it.code);
    if (!c) return;
    var title = String(it.title || "").trim();
    if (title.indexOf("【通知】") === 0 || it.part === "通知") return;
    if (it.cat === "個股" || it.cat === "三大法人" || it.cat === "月營收" || it.cat === "待查證" || it.cat === "股癌" || it.cat === "交叉比對") {
      ensureCard(c, it.name, "其他");
    }
  });

  order.forEach(function(c) {
    var card = byCode[c];
    if (card.role === "其他") return;
    var seenTheme = {};
    var addCardTheme = function(thName, isConfirmed) {
      var tn = String(thName || "").trim();
      if (!tn || seenTheme[tn]) return;
      seenTheme[tn] = true;
      card.themes.push({
        name: tn,
        isConfirmed: Boolean(isConfirmed),
        status: isConfirmed ? "已確認" : "待確認",
        displayText: isConfirmed ? tn : (tn + " ?"),
        borderStyle: isConfirmed ? "solid" : "dashed"
      });
    };

    var tr = themeRowByCode[c];
    if (tr && Array.isArray(tr.themes) && tr.themes.length) {
      var isConf = tr.status === "已確認" || tr.isConfirmed === true;
      tr.themes.forEach(function(th) { addCardTheme(th, isConf); });
    }
    if (Array.isArray(codeConfirmedMap[c])) {
      codeConfirmedMap[c].forEach(function(th) { addCardTheme(th, true); });
    }
  });

  // 將三大法人、月營收與個股新聞歸入對應個股卡
  var diagDataDate = String((d.diagnosis && d.diagnosis.dataDate) || "").trim();
  var riskRe = /處置|注意|停牌/;
  rawIntelItems.forEach(function(it, idx) {
    if (!it || typeof it !== "object") return;
    var c = normCode(it.code);
    if (!c || !byCode[c]) return;
    var card = byCode[c];
    var title = String(it.title || "").trim();
    if (title.indexOf("【通知】") === 0 || it.part === "通知") return;

    if (it.cat === "三大法人") {
      card.instItem = it;
      card.instLine = parseIntelInstLine_(it, diagDataDate);
    } else if (it.cat === "月營收") {
      card.revItem = it;
      card.revLine = parseIntelRevLine_(it);
    } else if (it.cat === "個股" || it.cat === "待查證") {
      var origTitle = String(it.origTitle || "").trim();
      var summary = String(it.summary || "").trim();
      var value = String(it.value || "").trim();
      var rawUrl = String(it.url || "").trim();
      var safeUrl = /^https:\/\//i.test(rawUrl) ? rawUrl : "";
      var level = it.level === "官方" ? "官方" : "第三方";
      var verify = Boolean(it.verify);
      var badgeType = (level === "官方" && !verify) ? "official" : (verify ? "verify" : "third");
      var badgeLabel = (level === "官方" && !verify) ? "官方" : (verify ? "需查證" : "第三方");
      var hasRisk = riskRe.test(title + " " + origTitle + " " + summary);
      var itemDate = String(it.date || (it.part && partsMap[it.part] && partsMap[it.part].date) || "").trim();
      var isToday = Boolean(itemDate && itemDate === todayKey);
      var shortDate = itemDate ? (itemDate.length >= 10 ? itemDate.slice(5) : itemDate) : "日期未知";

      card.newsItems.push({
        id: c + "_news_" + idx,
        cat: String(it.cat || "個股"),
        code: c,
        name: card.name || String(it.name || ""),
        date: itemDate,
        shortDate: shortDate,
        isToday: isToday,
        title: title,
        origTitle: origTitle,
        summary: summary,
        value: value,
        url: safeUrl,
        src: String(it.src || "").trim(),
        level: level,
        verify: verify,
        badgeType: badgeType,
        badgeLabel: badgeLabel,
        hasRiskKeyword: hasRisk,
        writtenAt: String(it.writtenAt || "").trim()
      });
    } else if (it.cat === "股癌" || it.cat === "交叉比對") {
      card.podItems.push(it);
    }
  });

  return order.map(function(c) {
    var card = byCode[c];
    // s17b #2 & s17c：排序與今日重點中的「有官方重訊」「風險新聞」只採用日期等於台北今天的項目（無日期視為 isToday=false、標示「日期未知」）
    card.hasOfficialNews = card.newsItems.some(function(n) { return n.isToday === true && n.level === "官方"; });
    card.hasTodayNews = card.newsItems.some(function(n) { return n.isToday === true; });
    card.hasInstTags = Boolean(card.instLine && Array.isArray(card.instLine.tags) && card.instLine.tags.length > 0);
    card.hasRevTags = Boolean(card.revLine && Array.isArray(card.revLine.tags) && card.revLine.tags.length > 0);
    card.hasChipTag = card.hasInstTags;
    card.hasVerifyNews = card.newsItems.some(function(n) { return n.verify === true; });
    card.hasRiskKeyword = card.newsItems.some(function(n) { return n.isToday === true && n.hasRiskKeyword === true; });
    return card;
  });
}

/**
 * U6-5 & s17b #2 純函式：個股卡依「今日有官方重訊 → 有法人標籤 → 只有今日一般新聞（或營收標籤）→ 僅有舊日期新聞」排序；
 * 完全沒有新聞也沒有標籤的股票收進底部「其他 N 檔」摺疊區
 */
function sortAndPartitionIntelCards_(cards, todayOverride) {
  var list = Array.isArray(cards) ? cards : [];
  var explicitToday = (todayOverride !== undefined && todayOverride !== null && String(todayOverride).trim() !== "")
    ? getTaipeiTodayDateKey_(todayOverride)
    : "";
  var activeCards = [];
  var otherCards = [];

  list.forEach(function(c, i) {
    if (!c || typeof c !== "object") return;
    var news = Array.isArray(c.newsItems) ? c.newsItems : [];
    var hasAnyNews = news.length > 0;
    var isNewsToday = function(n) {
      if (!n) return false;
      if (explicitToday) return Boolean(n.date && n.date === explicitToday);
      return n.isToday === true;
    };
    var hasTodayOfficial = explicitToday
      ? news.some(function(n) { return isNewsToday(n) && n.level === "官方"; })
      : Boolean(c.hasOfficialNews !== undefined ? c.hasOfficialNews : news.some(function(n) { return isNewsToday(n) && n.level === "官方"; }));
    var hasTodayNews = explicitToday
      ? news.some(isNewsToday)
      : Boolean(c.hasTodayNews !== undefined ? c.hasTodayNews : news.some(isNewsToday));
    var hasInstTag = Boolean(c.hasInstTags || (c.instLine && Array.isArray(c.instLine.tags) && c.instLine.tags.length > 0));
    var hasRevTag = Boolean(c.hasRevTags || (c.revLine && Array.isArray(c.revLine.tags) && c.revLine.tags.length > 0));

    if (!hasTodayOfficial && !hasInstTag && !hasTodayNews && !hasRevTag && !hasAnyNews) {
      otherCards.push(c);
    } else {
      var rank = hasTodayOfficial ? 1 : (hasInstTag ? 2 : ((hasTodayNews || hasRevTag) ? 3 : 4));
      activeCards.push({ card: c, rank: rank, idx: typeof c.originalIndex === "number" ? c.originalIndex : i });
    }
  });

  activeCards.sort(function(a, b) {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.idx - b.idx;
  });

  return {
    activeCards: activeCards.map(function(x) { return x.card; }),
    otherCards: otherCards
  };
}

/**
 * U6-5 純函式：頂部篩選列過濾（全部 / 有重訊 / 籌碼標籤 / 需查證）
 */
function filterIntelStockCards_(cards, filterKey) {
  var list = Array.isArray(cards) ? cards : [];
  var fk = String(filterKey || "ALL").trim().toUpperCase();
  if (!fk || fk === "ALL" || fk === "全部") return list.slice();

  return list.filter(function(c) {
    if (!c || typeof c !== "object") return false;
    var news = Array.isArray(c.newsItems) ? c.newsItems : [];
    if (fk === "OFFICIAL" || fk === "有重訊") {
      return Boolean(c.hasOfficialNews !== undefined ? c.hasOfficialNews : news.some(function(n) { return n.isToday === true && n.level === "官方"; }));
    }
    if (fk === "CHIP_TAG" || fk === "籌碼標籤") {
      return Boolean(c.hasInstTags || c.hasChipTag || (c.instLine && Array.isArray(c.instLine.tags) && c.instLine.tags.length > 0));
    }
    if (fk === "VERIFY" || fk === "需查證") {
      return Boolean(c.hasVerifyNews || news.some(function(n) { return n.verify === true; }));
    }
    return true;
  });
}

/**
 * U6-5 & s17b #2 純函式：產生頁面最上方「今日焦點」（最多 3 條：今日官方重訊、今日含處置/注意/停牌的新聞、投信連買 ≥ 3 日、土洋同買/同賣）
 * - 官方重訊與風險新聞只採用日期等於台北今天的項目；舊日期與無日期新聞絕不列入今日焦點
 */
function buildIntelHighlights_(cards, todayOverride) {
  var list = Array.isArray(cards) ? cards : [];
  var explicitToday = (todayOverride !== undefined && todayOverride !== null && String(todayOverride).trim() !== "")
    ? getTaipeiTodayDateKey_(todayOverride)
    : "";
  var candidates = [];
  var seen = {};
  var riskRe = /處置|注意|停牌/;

  list.forEach(function(c, cIdx) {
    if (!c || typeof c !== "object") return;
    var code = String(c.code || "").trim();
    var name = String(c.name || code).trim();
    var news = Array.isArray(c.newsItems) ? c.newsItems : [];

    // 1. 今日官方重訊與今日含「處置／注意／停牌」風險新聞（s17b #2 & s17c：舊日期與無日期新聞不計入今日焦點）
    news.forEach(function(n) {
      if (!n) return;
      var isItemToday = explicitToday ? Boolean(n.date && n.date === explicitToday) : (n.isToday === true);
      if (!isItemToday) return;
      var title = String(n.title || "").trim();
      var origTitle = String(n.origTitle || "").trim();
      var summary = String(n.summary || "").trim();
      var isOff = n.level === "官方";
      var isRisk = Boolean(n.hasRiskKeyword || riskRe.test(title + " " + origTitle + " " + summary));
      if (isOff) {
        var keyOff = code + "|off|" + title;
        if (!seen[keyOff]) {
          seen[keyOff] = true;
          candidates.push({
            type: "official",
            priority: isRisk ? 1 : 2,
            order: cIdx,
            code: code,
            name: name,
            badge: "重訊",
            text: name + "(" + code + ")：" + title
          });
        }
      } else if (isRisk) {
        var keyRisk = code + "|risk|" + title;
        if (!seen[keyRisk]) {
          seen[keyRisk] = true;
          candidates.push({
            type: "risk",
            priority: 1,
            order: cIdx,
            code: code,
            name: name,
            badge: "風險",
            text: name + "(" + code + ")：" + title
          });
        }
      }
    });

    // 2. 法人標籤（投信連買 ≥ 3 日、土洋同買／同賣）
    var instTags = (c.instLine && Array.isArray(c.instLine.tags)) ? c.instLine.tags : [];
    var matchedTags = instTags.filter(function(t) {
      var s = String(t || "");
      return s.indexOf("投信連買") !== -1 || s.indexOf("土洋同買") !== -1 || s.indexOf("土洋同賣") !== -1;
    });
    if (matchedTags.length > 0) {
      var tagStr = matchedTags.join("、");
      var lotsStr = (c.instLine && c.instLine.totalLotsText) ? ("（法人合計 " + c.instLine.totalLotsText + "）") : "";
      var keyChip = code + "|chip|" + tagStr;
      if (!seen[keyChip]) {
        seen[keyChip] = true;
        candidates.push({
          type: "chip_tag",
          priority: 3,
          order: cIdx,
          code: code,
          name: name,
          badge: "籌碼",
          text: name + "(" + code + ")：" + tagStr + lotsStr
        });
      }
    }
  });

  candidates.sort(function(a, b) {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.order - b.order;
  });

  return candidates.slice(0, 3);
}

/**
 * 純函式 (s19 §1 & s19c §2)：解析版本號字串（如 "2026.12.03-1" 或 "v2026.12.3-2"），含日曆驗證（如 2026.02.31 不合法、閏年 2028.02.29 合法）
 * @return {Object|null} { year, month, day, seq, datePart, normalized } 或格式/日曆不符回傳 null
 */
function parseAppVersion_(verStr) {
  if (typeof verStr !== "string") return null;
  var m = verStr.trim().match(/^v?(\d{4})\.(\d{1,2})\.(\d{1,2})-(\d+)$/i);
  if (!m) return null;
  var year = parseInt(m[1], 10);
  var month = parseInt(m[2], 10);
  var day = parseInt(m[3], 10);
  var seq = parseInt(m[4], 10);
  if (isNaN(year) || isNaN(month) || isNaN(day) || isNaN(seq)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31 || seq < 1) return null;
  var dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) {
    return null;
  }
  var datePart = year + "." + ("0" + month).slice(-2) + "." + ("0" + day).slice(-2);
  return {
    year: year,
    month: month,
    day: day,
    seq: seq,
    datePart: datePart,
    normalized: datePart + "-" + seq
  };
}

/**
 * 純函式 (s19 §1)：依日期與序號數值比較兩個版本號
 * @return {number|null} a > b 回傳 1，a < b 回傳 -1，相同回傳 0；任一格式不符回傳 null
 */
function compareAppVersions_(a, b) {
  var pa = parseAppVersion_(a);
  var pb = parseAppVersion_(b);
  if (!pa || !pb) return null;
  if (pa.year !== pb.year) return pa.year > pb.year ? 1 : -1;
  if (pa.month !== pb.month) return pa.month > pb.month ? 1 : -1;
  if (pa.day !== pb.day) return pa.day > pb.day ? 1 : -1;
  if (pa.seq !== pb.seq) return pa.seq > pb.seq ? 1 : -1;
  return 0;
}

/**
 * 純函式 (s19b)：組裝新版重新整理導向網址（同路徑 + URLSearchParams 保留既有參數並設定/覆寫 v=<normalized>，保留 hash）
 * - 遠端版號必須是 parseAppVersion_ 驗證過的 normalized 值；若格式不合法回傳空字串 ""（不導向）
 */
function buildVersionReloadUrl_(pathname, search, hash, remoteVersion) {
  var parsed = parseAppVersion_(remoteVersion);
  if (!parsed || !parsed.normalized) return "";
  var pathStr = String(pathname || "/");
  var rawSearch = String(search || "");
  var hashStr = String(hash || "");
  var params = new URLSearchParams(rawSearch.charAt(0) === "?" ? rawSearch.slice(1) : rawSearch);
  params.set("v", parsed.normalized);
  return pathStr + "?" + params.toString() + hashStr;
}

/**
 * 純函式 (s19 §3)：將買進日期字串轉為排序用數值（如 "2026/12/01" -> 20261201），空或無效回傳 null
 */
function parseBuyDateSortNum_(dStr) {
  if (!dStr || typeof dStr !== "string") return null;
  var m = dStr.trim().match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
  if (!m) return null;
  var y = parseInt(m[1], 10);
  var mo = parseInt(m[2], 10);
  var d = parseInt(m[3], 10);
  if (isNaN(y) || isNaN(mo) || isNaN(d) || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return y * 10000 + mo * 100 + d;
}

/**
 * 純函式 (s19 §3)：格式化持股卡「最近買進」顯示文字（同年顯示 MM/dd，跨年顯示 yyyy/MM/dd，空日期回傳空字串）
 */
function formatLastBuyDateLabel_(lastBuyDate, todayDateKey) {
  if (!lastBuyDate || typeof lastBuyDate !== "string") return "";
  var m = lastBuyDate.trim().match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
  if (!m) return "";
  var yyyy = m[1];
  var mm = ("0" + parseInt(m[2], 10)).slice(-2);
  var dd = ("0" + parseInt(m[3], 10)).slice(-2);
  var refToday = String(todayDateKey || getTaipeiTodayDateKey_()).trim();
  var curYear = refToday.slice(0, 4);
  if (curYear && yyyy === curYear) {
    return "最近買進 " + mm + "/" + dd;
  }
  return "最近買進 " + yyyy + "/" + mm + "/" + dd;
}

/**
 * 純函式 (s28)：現價／收盤價旁顯示出場價或入場價距離標籤
 * @param {"exit"|"entry"} kind - "exit"（我的持股出場價）或 "entry"（觀察清單入場價）
 * @param {number|string} price - 現價或收盤價（可含千分位逗號）
 * @param {number|string|Object} level - 出場價或入場價數值，或 nearestExit / nearestEntry 物件
 * @param {number|string|Object} atr - ATR(14) 數值，或 atrRange 物件（含 atr14）
 * @param {Object} [opts] - 選填：{ available, dataDate, date, diagnosisDataDate, today, now, isTradingHours, hasVolCondition, requiresMomentumVol, requiresVol, volRequired, isClosePrice, useClose, priceSource }
 * @return {string} HTML 字串（不顯示時回傳 ""）
 */
function priceLevelChip_(kind, price, level, atr, opts) {
  opts = opts || {};
  if (kind !== "exit" && kind !== "entry") return "";
  if (opts.available === false) return "";
  if (opts.nextDay !== undefined && !opts.nextDay) return "";
  if (level === null || level === undefined || typeof level === "boolean") return "";

  var escHtml = function(v) {
    if (v === undefined || v === null) return "";
    return String(v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  };
  var parsePosNum = function(v) {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
    if (typeof v === "number") return (isFinite(v) && v > 0) ? v : null;
    if (typeof v === "string") {
      var s = v.replace(/,/g, "").trim();
      if (!s || s === "-") return null;
      var n = Number(s);
      return (isFinite(n) && n > 0) ? n : null;
    }
    return null;
  };
  var parseDateUtcMs = function(dVal) {
    if (!dVal) return null;
    if (dVal instanceof Date) {
      if (isNaN(dVal.getTime())) return null;
      var twD = new Date(dVal.getTime() + 8 * 3600 * 1000);
      return Date.UTC(twD.getUTCFullYear(), twD.getUTCMonth(), twD.getUTCDate());
    }
    var s = String(dVal).trim();
    var m = s.match(/^(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})/);
    if (!m) return null;
    var y = parseInt(m[1], 10);
    var mo = parseInt(m[2], 10);
    var d = parseInt(m[3], 10);
    var dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) return null;
    return dt.getTime();
  };
  var parseTaipeiNowMs = function(nowVal) {
    if (nowVal === undefined || nowVal === null || nowVal === "") return Date.now();
    if (nowVal instanceof Date) return isNaN(nowVal.getTime()) ? Date.now() : nowVal.getTime();
    if (typeof nowVal === "number" && isFinite(nowVal)) return nowVal;
    var s = String(nowVal).trim();
    if (!s) return Date.now();
    var norm = s.replace(/\//g, "-").replace(/^(\d{4}-\d{1,2}-\d{1,2})\s+/, "$1T");
    norm = norm.replace(/^(\d{4})-(\d)-/, "$1-0$2-").replace(/^(\d{4}-\d{2})-(\d)(T|$)/, "$1-0$2$3");
    if (/^\d{4}-\d{2}-\d{2}$/.test(norm)) {
      norm += "T00:00:00+08:00";
    } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(norm)) {
      norm += ":00+08:00";
    } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(norm)) {
      norm += "+08:00";
    }
    var ms = Date.parse(norm);
    return isNaN(ms) ? Date.now() : ms;
  };

  var rawLevel = level;
  var levelObj = null;
  if (level && typeof level === "object") {
    levelObj = level;
    if (!level.available) return "";
    rawLevel = level.price;
  }

  var priceNum = parsePosNum(price);
  var levelNum = parsePosNum(rawLevel);
  if (priceNum === null || levelNum === null) return "";

  // 資料日檢查：比今天早超過 4 個日曆日時不顯示標籤
  var rawDataDate = opts.dataDate !== undefined && opts.dataDate !== null && opts.dataDate !== ""
    ? opts.dataDate
    : (opts.date !== undefined && opts.date !== null && opts.date !== ""
      ? opts.date
      : (opts.diagnosisDataDate !== undefined && opts.diagnosisDataDate !== null && opts.diagnosisDataDate !== ""
        ? opts.diagnosisDataDate
        : (levelObj && (levelObj.dataDate || levelObj.date) ? (levelObj.dataDate || levelObj.date) : "")));
  if (rawDataDate !== "" && rawDataDate !== null && rawDataDate !== undefined) {
    var dataUtc = parseDateUtcMs(rawDataDate);
    if (dataUtc === null) return "";
    var todayUtc = null;
    if (opts.today !== undefined && opts.today !== null && String(opts.today).trim() !== "") {
      todayUtc = parseDateUtcMs(opts.today);
    } else if (opts.now !== undefined && opts.now !== null && String(opts.now).trim() !== "") {
      todayUtc = parseDateUtcMs(new Date(parseTaipeiNowMs(opts.now)));
    } else if (typeof getTaipeiTodayDateKey_ === "function") {
      todayUtc = parseDateUtcMs(getTaipeiTodayDateKey_());
    } else {
      todayUtc = parseDateUtcMs(new Date());
    }
    if (todayUtc !== null) {
      var diffDays = Math.floor((todayUtc - dataUtc) / 86400000);
      if (diffDays > 4) return "";
    }
  }

  // 台北時間平日 09:00–13:30 判斷
  var isTradingHours = false;
  if (typeof opts.isTradingHours === "boolean") {
    isTradingHours = opts.isTradingHours;
  } else {
    var nowMs = parseTaipeiNowMs(opts.now !== undefined ? opts.now : (opts.nowMs !== undefined ? opts.nowMs : opts.time));
    var twNow = new Date(nowMs + 8 * 3600 * 1000);
    var dow = twNow.getUTCDay();
    var mins = twNow.getUTCHours() * 60 + twNow.getUTCMinutes();
    isTradingHours = (dow >= 1 && dow <= 5 && mins >= 540 && mins <= 810);
  }

  var rawAtr = (atr && typeof atr === "object") ? atr.atr14 : atr;
  var atrNum = parsePosNum(rawAtr);

  var cRound = Math.round(levelNum * 100);
  var levelTxt = (cRound % 100 === 0)
    ? String(Math.round(levelNum))
    : ((cRound % 10 === 0) ? levelNum.toFixed(1) : levelNum.toFixed(2));
  if (typeof price === "string") {
    var mDec = price.replace(/,/g, "").trim().match(/\.(\d+)$/);
    if (mDec && mDec[1].length === 2 && cRound % 100 !== 0) {
      levelTxt = levelNum.toFixed(2);
    }
  }

  if (kind === "exit") {
    var exitDiff = priceNum - levelNum;
    if (exitDiff <= 1e-9) {
      var exitReachedTxt = "⚠ 已達出場 " + levelTxt + (isTradingHours ? "・看收盤" : "");
      return '<span class="pl-chip pl-exit-reached">' + escHtml(exitReachedTxt) + '</span>';
    }
    var exitDistPct = ((exitDiff / priceNum) * 100).toFixed(1);
    if (atrNum !== null && exitDiff <= 0.5 * atrNum + 1e-9) {
      return '<span class="pl-chip pl-near">' + escHtml("距出場 " + exitDistPct + "%") + '</span>';
    }
    return '<span class="pl-chip pl-far">' + escHtml("出場 " + levelTxt + "・距" + exitDistPct + "%") + '</span>';
  }

  var isClosePrice = Boolean(opts.isClosePrice === true || opts.useClose === true || opts.priceSource === "close");
  var isRealtimePrice = Boolean(opts.isClosePrice === false || opts.isRealtimePrice === true || opts.useRealtime === true || opts.priceSource === "realtime");
  var closeSuffix = isClosePrice ? "（收盤）" : (isRealtimePrice ? "（現價）" : "");
  var hasVolCondition = false;
  if (typeof opts.hasVolCondition === "boolean") {
    hasVolCondition = opts.hasVolCondition;
  } else if (typeof opts.requiresMomentumVol === "boolean") {
    hasVolCondition = opts.requiresMomentumVol;
  } else if (typeof opts.requiresVol === "boolean") {
    hasVolCondition = opts.requiresVol;
  } else if (levelObj && typeof levelObj.requiresMomentumVol === "boolean") {
    hasVolCondition = levelObj.requiresMomentumVol;
  } else if (opts.volRequired !== undefined && opts.volRequired !== null) {
    hasVolCondition = Number(opts.volRequired) > 0;
  } else if (levelObj && levelObj.volRequired !== undefined && levelObj.volRequired !== null) {
    hasVolCondition = Number(levelObj.volRequired) > 0;
  }

  var entryDiff = levelNum - priceNum;
  if (entryDiff <= 1e-9) {
    var entryReachedTxt = "⚑ 已達入場 " + levelTxt +
      (hasVolCondition ? "・看量" : "") +
      (!isClosePrice && isTradingHours ? "・看收盤" : "") +
      closeSuffix;
    return '<span class="pl-chip pl-entry-reached">' + escHtml(entryReachedTxt) + '</span>';
  }
  var entryDistPct = ((entryDiff / priceNum) * 100).toFixed(1);
  if (atrNum !== null && entryDiff <= 0.5 * atrNum + 1e-9) {
    return '<span class="pl-chip pl-near">' + escHtml("距入場 " + entryDistPct + "%" + closeSuffix) + '</span>';
  }
  return '<span class="pl-chip pl-far">' + escHtml("入場 " + levelTxt + "・距" + entryDistPct + "%" + closeSuffix) + '</span>';
}

function buildMobileAppHtml(data, standalone) {
  // 嵌入 <script> 前跳脫 < > & 與行分隔字元，避免內容含 "</script>" 時破壞頁面或被注入
  var rawAppVer = typeof APP_VERSION === "string" && APP_VERSION ? APP_VERSION.replace(/^v/i, "") : "2026.12.03-1";
  var appVersionHtml = String(rawAppVer)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
  var appVersionJson = JSON.stringify(rawAppVer).replace(/</g, "\\u003c");
  var fixedApiUrlJson = JSON.stringify(standalone ? (CONFIG.STANDALONE_API_URL || "") : "").replace(/</g, "\\u003c");
  var dataJson = JSON.stringify(standalone ? null : (data || {}))
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>即時持股看盤</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background: #0b0e14; color: #e2e8f0;
      padding: 10px 10px 60px 10px;
    }
    .header-bar {
      display: flex; justify-content: space-between; align-items: center;
      margin-bottom: 10px; padding: 0 4px; gap: 6px;
    }
    .app-title-wrap {
      display: flex; flex-wrap: wrap; align-items: baseline; gap: 1px 6px; min-width: 0;
    }
    .app-title { font-size: 19px; font-weight: 800; color: #ffffff; letter-spacing: -0.3px; white-space: nowrap; }
    .app-version {
      font-size: 11px; font-weight: 500; color: #94a3b8;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap;
    }
    .version-update-banner {
      background: rgba(37, 99, 235, 0.18); border: 1px solid rgba(96, 165, 250, 0.45);
      color: #93c5fd; font-size: 12px; font-weight: 700; text-align: center;
      padding: 6px 10px; border-radius: 8px; margin-bottom: 10px; cursor: pointer;
    }
    .btn-refresh {
      background: #1e2433; border: 1px solid #2e384d; color: #93c5fd;
      font-size: 12px; font-weight: 600; padding: 5px 10px; border-radius: 16px;
      cursor: pointer; display: flex; align-items: center; gap: 4px; flex-shrink: 0; white-space: nowrap;
    }
    .btn-refresh:active { background: #283248; }

    /* 頁籤切換 */
    .nav-tabs {
      display: flex; background: #141721; padding: 3px; border-radius: 10px;
      margin-bottom: 10px; border: 1px solid #1e2433;
    }
    .tab-btn {
      flex: 1; text-align: center; padding: 8px 0; font-size: 13px; font-weight: 700;
      color: #718096; border-radius: 8px; cursor: pointer; transition: all 0.2s;
      display: flex; align-items: center; justify-content: center; gap: 4px; white-space: nowrap;
    }
    .tab-btn.active { background: #2563eb; color: #ffffff; box-shadow: 0 2px 6px rgba(37,99,235,0.4); }
    .tab-badge { font-size: 10px; padding: 1px 6px; border-radius: 10px; background: rgba(255,255,255,0.2); }
    .tab-content { display: none; }
    .tab-content.active { display: block; }

    /* 大盤頂部區塊 */
    .market-banner { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; margin-bottom: 10px; }
    .market-card {
      background: #141721; border: 1px solid #1e2433; border-radius: 10px; padding: 8px 10px;
      display: flex; justify-content: space-between; align-items: center;
    }
    .market-title { font-size: 11px; color: #8e94a5; margin-bottom: 2px; }
    .market-value { font-size: 15px; font-weight: 800; letter-spacing: -0.3px; }
    .market-change { font-size: 11px; font-weight: 700; margin-top: 1px; }
    .market-sparkline { width: 52px; height: 30px; }
    .market-sparkline svg { width: 100%; height: 100%; overflow: visible; }

    /* 帳戶總覽卡片 */
    .port-card {
      background: linear-gradient(135deg, #182032 0%, #10141f 100%);
      border: 1px solid #232c42; border-radius: 12px; padding: 12px; margin-bottom: 10px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.3);
    }
    .port-header { display: flex; justify-content: space-between; font-size: 11px; color: #94a3b8; margin-bottom: 2px; }
    .port-pnl { font-size: 26px; font-weight: 800; letter-spacing: -0.5px; margin-bottom: 8px; }
    .pnl-duo-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px; }
    .duo-item { background: rgba(0,0,0,0.25); padding: 5px 8px; border-radius: 6px; }
    .duo-label { font-size: 10px; color: #8e94a5; display: block; margin-bottom: 1px; }
    .duo-val { font-size: 14px; font-weight: 800; }
    .port-sub-grid { display: flex; justify-content: space-between; font-size: 11px; color: #8e94a5; border-top: 1px solid #1e2433; padding-top: 6px; }
    .port-sub-grid b { color: #cbd5e1; margin-left: 3px; }

    /* ★ 密集型持股卡片 ★ */
    .dense-stock-card {
      background: #141722; border: 1px solid #1e2536;
      border-radius: 9px; padding: 8px 11px; margin-bottom: 5px;
      display: flex; flex-direction: column; gap: 4px;
      transition: background 0.15s ease;
    }
    .dense-stock-card:active { background: #1a2030; }
    .d-row-main { display: flex; justify-content: space-between; align-items: center; }
    /* 名稱 + 代號 + 風險/錢袋標籤放不下時，標籤換到下一行，名稱與標籤文字不再被擠成直排 */
    .d-info-left { display: flex; flex-wrap: wrap; align-items: baseline; gap: 3px 7px; flex: 1 1 auto; min-width: 0; }
    .d-stock-name { font-size: 16px; font-weight: 800; color: #ffffff; letter-spacing: -0.2px; white-space: nowrap; }
    .d-stock-code {
      font-size: 11px; font-weight: 600; color: #64748b; background: #0d1017;
      padding: 1px 5px; border-radius: 4px; white-space: nowrap;
    }
    .d-pnl-right { display: flex; align-items: center; gap: 7px; flex-shrink: 0; margin-left: 6px; }
    .d-pnl-amount { font-size: 16px; font-weight: 800; letter-spacing: -0.3px; }
    .d-pnl-badge {
      font-size: 13px; font-weight: 800; padding: 2px 7px; border-radius: 6px;
      min-width: 66px; text-align: right; letter-spacing: -0.2px; display: inline-block;
    }
    .d-row-sub {
      display: flex; align-items: center; flex-wrap: wrap; row-gap: 2px; column-gap: 5px;
      font-size: 11px; color: #718096;
    }
    .d-sub-left {
      display: flex; align-items: center; flex-wrap: wrap; row-gap: 2px; column-gap: 5px;
      flex-shrink: 1; min-width: 0;
    }
    .d-sub-group { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
    .d-sub-item { white-space: nowrap; }
    .d-sub-item b { color: #cbd5e1; font-weight: 600; }
    .d-dot { color: #334155; font-size: 9px; }
    .d-sub-rt {
      display: flex; align-items: center; flex-wrap: wrap; justify-content: flex-end;
      gap: 3px 4px; font-size: 11px; color: #64748b;
      margin-left: auto; flex-shrink: 0; white-space: nowrap; max-width: 100%;
    }
    .d-rt-price { color: #94a3b8; font-weight: 600; }
    /* 漲停/跌停：跟損益率徽章一樣用框 (邊框+淡底色) 標示，不再佔用漲跌率的顯示位置 */
    .limit-up-price {
      color: #f87171; font-weight: 800; background: rgba(239,68,68,0.18);
      border: 1px solid rgba(239,68,68,0.55); border-radius: 6px; padding: 0 6px;
    }
    .limit-down-price {
      color: #4ade80; font-weight: 800; background: rgba(34,197,94,0.16);
      border: 1px solid rgba(34,197,94,0.55); border-radius: 6px; padding: 0 6px;
    }
    .mini-spark { display: inline-flex; width: 48px; height: 20px; margin-left: 4px; flex-shrink: 0; }
    .mini-spark svg { width: 100%; height: 100%; display: block; }
    .rt-text-up { color: #f87171; font-weight: 500; }
    .rt-text-down { color: #4ade80; font-weight: 500; }
    .rt-text-flat { color: #64748b; font-weight: 500; }

    /* ★ 收益四段階梯色階 ★ */
    /* 1. 15% 以上：深紅 */
    .pnl-badge-deep-up {
      background: #991b1b; color: #ffffff; border: 1px solid #ef4444;
      box-shadow: 0 0 8px rgba(220, 38, 38, 0.45);
    }
    .text-deep-up { color: #ff4d4f; font-weight: 800; }

    /* 2. 0% ~ 15%：淺紅 */
    .pnl-badge-light-up {
      background: rgba(239, 68, 68, 0.18); color: #f87171;
      border: 1px solid rgba(239, 68, 68, 0.45);
    }
    .text-light-up { color: #f87171; font-weight: 700; }

    /* 3. 0% ~ -15%：淺綠 */
    .pnl-badge-light-down {
      background: rgba(34, 197, 94, 0.16); color: #4ade80;
      border: 1px solid rgba(34, 197, 94, 0.45);
    }
    .text-light-down { color: #4ade80; font-weight: 700; }

    /* 4. -15% 以下：深綠 */
    .pnl-badge-deep-down {
      background: #14532d; color: #ffffff; border: 1px solid #22c55e;
      box-shadow: 0 0 8px rgba(22, 163, 74, 0.35);
    }
    .text-deep-down { color: #52c41a; font-weight: 800; }

    /* 0. 平盤 0% */
    .pnl-badge-flat {
      background: rgba(148, 163, 184, 0.12); color: #94a3b8;
      border: 1px solid rgba(148, 163, 184, 0.3);
    }
    .text-flat { color: #94a3b8; }
    .text-up { color: #ff5252; }
    .text-down { color: #4caf50; }

    /* 公司卡片與摺疊 */
    .search-box {
      margin-bottom: 8px; position: relative;
    }
    .search-input {
      width: 100%; background: #141721; border: 1px solid #1e2433; border-radius: 8px;
      padding: 8px 30px 8px 12px; color: #fff; font-size: 13px;
    }
    .search-input:focus { outline: none; border-color: #2563eb; }
    .search-clear {
      position: absolute; right: 10px; top: 50%; transform: translateY(-50%);
      color: #718096; font-size: 14px; cursor: pointer; display: none;
    }
    .accordion-controls {
      display: flex; justify-content: space-between; align-items: center;
      margin-bottom: 8px; padding: 0 2px;
    }
    .stats-hint { font-size: 11px; color: #718096; }
    .ctrl-btns { display: flex; gap: 6px; }
    .ctrl-btn {
      font-size: 11px; background: #141721; border: 1px solid #1e2433; color: #93c5fd;
      padding: 3px 8px; border-radius: 6px; cursor: pointer;
    }
    .comp-card {
      background: #141721; border: 1px solid #1e2433;
      border-radius: 10px; margin-bottom: 7px; overflow: hidden;
      transition: border-color 0.2s;
    }
    .comp-card.expanded { border-color: #2e384d; }
    .comp-header {
      padding: 10px 12px; display: flex; justify-content: space-between; align-items: center;
      cursor: pointer; background: #141721; user-select: none;
    }
    .comp-header:active { background: #181d2a; }
    .comp-left { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .comp-name { font-size: 15px; font-weight: 800; color: #ffffff; }
    .comp-code { font-size: 11px; color: #64748b; background: #0f121a; padding: 1px 5px; border-radius: 4px; }
    .badge-action { font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; }
    .act-buy { background: rgba(239,68,68,0.2); color: #f87171; border: 1px solid rgba(239,68,68,0.3); }
    .act-sell { background: rgba(34,197,94,0.2); color: #4ade80; border: 1px solid rgba(34,197,94,0.3); }
    .act-hold { background: rgba(59,130,246,0.2); color: #93c5fd; border: 1px solid rgba(59,130,246,0.3); }
    .act-default { background: rgba(148,163,184,0.15); color: #cbd5e1; }
    .comp-count { font-size: 10px; color: #64748b; background: #1a202c; padding: 1px 5px; border-radius: 10px; }
    .comp-right { display: flex; align-items: center; gap: 8px; }
    .comp-rt { display: flex; flex-direction: column; align-items: flex-end; }
    .comp-price { font-size: 12px; font-weight: 800; color: #fff; }
    .comp-rate { font-size: 10px; font-weight: 700; }
    .comp-date { font-size: 11px; color: #64748b; font-family: monospace; }
    .comp-arrow {
      font-size: 11px; color: #64748b; transition: transform 0.25s ease;
      display: inline-block; margin-left: 2px;
    }
    .comp-card.expanded .comp-arrow { transform: rotate(180deg); color: #93c5fd; }
    .comp-body {
      display: none; padding: 10px 12px 12px 12px; border-top: 1px solid #1a202c;
      background: #0f121a;
    }
    .comp-card.expanded .comp-body { display: block; }
    .report-timeline { position: relative; padding-left: 14px; }
    .report-timeline::before {
      content: ""; position: absolute; left: 4px; top: 6px; bottom: 6px;
      width: 2px; background: #222938;
    }
    .report-node { position: relative; margin-bottom: 12px; }
    .report-node:last-child { margin-bottom: 0; }
    .node-dot {
      position: absolute; left: -14px; top: 4px; width: 6px; height: 6px;
      border-radius: 50%; background: #3b82f6; border: 2px solid #0f121a;
    }
    .report-card { background: #161b26; border-radius: 8px; padding: 8px 10px; border: 1px solid #1e2638; }
    .rep-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px; flex-wrap: wrap; gap: 4px; }
    .rep-date-action { display: flex; align-items: center; gap: 6px; }
    .rep-date { font-size: 11px; font-weight: 700; color: #cbd5e1; }
    .rep-targets { display: flex; gap: 5px; font-size: 10px; flex-wrap: wrap; }
    .rep-target-val { color: #f59e0b; background: rgba(245,158,11,0.12); padding: 1px 5px; border-radius: 4px; font-weight: 700; }
    .rep-pos-val { color: #60a5fa; background: rgba(96,165,250,0.12); padding: 1px 5px; border-radius: 4px; }
    .rep-price-val { color: #94a3b8; background: rgba(148,163,184,0.12); padding: 1px 5px; border-radius: 4px; }
    .rep-summary { font-size: 12px; color: #94a3b8; line-height: 1.45; }
    .empty-box { text-align: center; padding: 40px 10px; color: #64748b; font-size: 13px; }

    /* ★ 自動更新狀態 ★ */
    .status-col { display: flex; flex-direction: column; align-items: flex-end; line-height: 1.25; }
    .auto-badge { font-size: 10px; font-weight: 700; color: #64748b; white-space: nowrap; }
    .time-label { font-size: 10px; color: #94a3b8; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .app-title { white-space: nowrap; font-size: 17px !important; }
    .btn-refresh { white-space: nowrap; }
    .auto-badge.on { color: #4ade80; }

    /* ★ 自訂起始日 ★ */
    .custom-date-row { display: none; align-items: center; gap: 6px; margin-bottom: 8px; font-size: 12px; color: #94a3b8; }
    .custom-date-row.show { display: flex; }
    .custom-date-row input {
      flex: 1; background: #141721; border: 1px solid #1e2433; border-radius: 8px; color: #fff;
      padding: 6px 8px; font-size: 13px; color-scheme: dark;
    }
    .perf-period { font-size: 11px; color: #64748b; margin: -2px 2px 8px 2px; }

    /* ★ 今日損益列 ★ */
    .today-row {
      display: flex; align-items: baseline; justify-content: space-between;
      background: rgba(0,0,0,0.25); padding: 6px 8px; border-radius: 6px; margin-bottom: 8px;
    }
    .today-label { font-size: 11px; color: #8e94a5; }
    .today-val { font-size: 18px; font-weight: 800; letter-spacing: -0.3px; }
    .today-rate { font-size: 12px; font-weight: 700; margin-left: 6px; }
    .today-note { font-size: 10px; color: #64748b; margin-top: -4px; margin-bottom: 8px; padding: 0 2px; }
    .today-chart-card { padding: 8px 6px 4px 6px; }
    .today-chart-label { font-size: 11px; color: #8e94a5; font-weight: 700; margin: 0 2px 4px 2px; }

    /* ★ 持股卡片第三列：今日損益 + 盤中VWAP/外盤 + 權重 ★ */
    .d-row-today { display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: #718096; gap: 8px; flex-wrap: wrap; }
    .d-today b { font-weight: 700; }
    .d-weight { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }
    .d-weight-bar { width: 44px; height: 4px; background: #1e2433; border-radius: 2px; overflow: hidden; }
    .d-weight-fill { height: 100%; background: #3b82f6; border-radius: 2px; }
    .d-weight b { color: #cbd5e1; font-weight: 600; min-width: 38px; text-align: right; display: inline-block; }

    /* ★ 排序切換列 ★ */
    .sort-bar { display: flex; gap: 5px; margin-bottom: 7px; overflow-x: auto; padding-bottom: 2px; }
    .sort-bar::-webkit-scrollbar { display: none; }
    .sort-chip {
      flex-shrink: 0; font-size: 11px; font-weight: 600; color: #94a3b8; background: #141721;
      border: 1px solid #1e2433; padding: 4px 9px; border-radius: 14px; cursor: pointer; white-space: nowrap;
    }
    .sort-chip.active { color: #ffffff; background: #1e3a8a; border-color: #2563eb; }

    /* ★ 績效頁籤 ★ */
    .range-bar { display: flex; gap: 5px; margin-bottom: 8px; }
    .range-chip {
      flex: 1; text-align: center; font-size: 12px; font-weight: 700; color: #94a3b8; background: #141721;
      border: 1px solid #1e2433; padding: 5px 0; border-radius: 8px; cursor: pointer;
    }
    .range-chip.active { color: #ffffff; background: #2563eb; border-color: #2563eb; }
    .perf-tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 8px; }
    .perf-tile-sub { font-size: 10px; color: #8e94a5; margin-top: 1px; }
    .swatch-dash { display: inline-block; width: 12px; height: 0; border-top: 2px dashed; }
    .perf-tile { background: #141721; border: 1px solid #1e2433; border-radius: 9px; padding: 7px 8px; }
    .perf-tile-label { font-size: 10px; color: #8e94a5; display: flex; align-items: center; gap: 4px; }
    .perf-tile-val { font-size: 17px; font-weight: 800; letter-spacing: -0.3px; margin-top: 2px; }
    .swatch { display: inline-block; width: 10px; height: 3px; border-radius: 2px; }
    .perf-chart-card { background: #141721; border: 1px solid #1e2433; border-radius: 10px; padding: 8px 6px 4px 6px; margin-bottom: 8px; position: relative; }
    .perf-chart-card svg { display: block; width: 100%; touch-action: pan-y; }
    .perf-legend { display: flex; gap: 12px; font-size: 11px; color: #94a3b8; padding: 0 4px 6px 4px; }
    .perf-legend span { display: flex; align-items: center; gap: 5px; }
    .perf-tip {
      position: absolute; pointer-events: none; background: #0b0e14; border: 1px solid #2e384d; border-radius: 6px;
      padding: 5px 7px; font-size: 11px; color: #e2e8f0; display: none; white-space: nowrap; z-index: 2;
    }
    .perf-tip .tip-date { color: #94a3b8; margin-bottom: 2px; }
    .perf-table { width: 100%; border-collapse: collapse; font-size: 11px; background: #141721; border-radius: 10px; overflow: hidden; }
    #perf-table { max-height: 460px; overflow-y: auto; border-radius: 10px; }
    #perf-table .perf-table { overflow: visible; }
    #perf-table .perf-table th { position: sticky; top: 0; background: #141721; z-index: 1; }
    body.theme-paper #perf-table .perf-table th { background: #fffdf7; }
    .perf-table th { text-align: right; color: #8e94a5; font-weight: 600; padding: 6px 8px; border-bottom: 1px solid #1e2433; }
    .perf-table td { text-align: right; padding: 5px 8px; color: #cbd5e1; border-bottom: 1px solid #161b26; font-variant-numeric: tabular-nums; }
    .perf-table th:first-child, .perf-table td:first-child { text-align: left; }
    .perf-section-title { font-size: 12px; color: #94a3b8; font-weight: 700; margin: 10px 2px 6px 2px; }
    /* ★ 每日情報 ★ */
    .intel-head { font-size: 11px; color: #94a3b8; margin: 0 2px 8px 2px; display: flex; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
    .intel-sec { margin-bottom: 10px; }
    .intel-sec-title { font-size: 13px; color: #e2e8f0; font-weight: 800; margin: 4px 2px 6px 2px; display: flex; align-items: center; gap: 6px; }
    .intel-sec-note { font-size: 10px; color: #8e94a5; font-weight: 500; }
    .intel-card { background: #141721; border: 1px solid #1e2433; border-radius: 9px; padding: 7px 9px; margin-bottom: 5px; }
    .intel-card.third { border-left: 3px solid #d97706; background: #17150f; }
    .intel-card.official { border-left: 3px solid #16a34a; }
    .intel-title { font-size: 13px; font-weight: 700; color: #f1f5f9; line-height: 1.35; }
    .intel-title .ic-code { font-size: 11px; color: #93c5fd; font-weight: 600; margin-right: 4px; }
    .ic-codes { font-size: 11px; color: #93c5fd; font-weight: 600; margin-top: 2px; }
    .intel-value { font-size: 12px; color: #cbd5e1; margin-top: 2px; font-variant-numeric: tabular-nums; }
    .intel-sum { font-size: 12px; color: #a0aec0; margin-top: 3px; line-height: 1.45; }
    .intel-meta { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 5px; align-items: center; font-size: 10px; }
    .chip { padding: 1px 6px; border-radius: 8px; border: 1px solid #2e384d; color: #94a3b8; }
    .chip-off { color: #4ade80; border-color: #166534; }
    .chip-third { color: #fbbf24; border-color: #92400e; }
    .chip-verify { color: #fca5a5; border-color: #7f1d1d; }
    .chip-tc { color: #c4b5fd; border-color: #4c1d95; }
    .chip-notc { color: #718096; border-style: dashed; }
    /* ★ U6 情報頁改版樣式 ★ */
    .u6-highlights-card { background: linear-gradient(135deg, #1b2234 0%, #141721 100%); border: 1px solid #2e384d; border-radius: 10px; padding: 8px 10px; margin-bottom: 8px; }
    .u6-highlights-title { font-size: 12px; font-weight: 800; color: #fbbf24; margin-bottom: 5px; display: flex; align-items: center; gap: 5px; }
    .u6-hl-row { font-size: 12px; color: #f1f5f9; padding: 3px 0; line-height: 1.4; display: flex; align-items: baseline; gap: 6px; }
    .u6-hl-badge { font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 6px; flex-shrink: 0; }
    .u6-hl-badge.official { color: #4ade80; border: 1px solid #166534; background: rgba(22,101,52,0.2); }
    .u6-hl-badge.risk { color: #fca5a5; border: 1px solid #991b1b; background: rgba(153,27,27,0.25); }
    .u6-hl-badge.chip_tag { color: #93c5fd; border: 1px solid #1e40af; background: rgba(30,64,175,0.2); }
    .u6-filter-bar { display: flex; gap: 5px; margin: 6px 0 8px; overflow-x: auto; padding-bottom: 2px; }
    .u6-stock-card { background: #141721; border: 1px solid #1e2433; border-radius: 10px; padding: 9px 11px; margin-bottom: 7px; }
    .u6-stock-head { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 7px; margin-bottom: 6px; }
    .u6-stock-name { font-size: 15px; font-weight: 800; color: #ffffff; }
    .u6-stock-code { font-size: 11px; font-weight: 600; color: #64748b; background: #0d1017; padding: 1px 5px; border-radius: 4px; }
    .u6-role-chip { font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 6px; }
    .u6-role-hold { color: #93c5fd; background: rgba(37,99,235,0.18); border: 1px solid rgba(59,130,246,0.4); }
    .u6-role-watch { color: #fcd34d; background: rgba(217,119,6,0.16); border: 1px solid rgba(245,158,11,0.4); }
    .u6-role-other { color: #94a3b8; background: rgba(71,85,105,0.22); border: 1px solid #475569; }
    .u6-theme-chip { font-size: 10px; padding: 1px 6px; border-radius: 8px; color: #cbd5e1; border: 1px solid #334155; background: rgba(30,41,59,0.5); }
    .u6-theme-chip.pending { border-style: dashed; color: #94a3b8; border-color: #475569; }
    .u6-metric-line { font-size: 12px; color: #cbd5e1; padding: 3px 0; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; cursor: pointer; user-select: none; }
    .u6-metric-label { font-size: 11px; color: #8e94a5; font-weight: 600; min-width: 52px; }
    .u6-metric-detail { font-size: 11px; color: #94a3b8; background: rgba(15,23,42,0.55); border-radius: 6px; padding: 5px 8px; margin: 2px 0 4px; line-height: 1.45; }
    .u6-inst-stale {
      font-size: 10px; font-weight: 600; color: #fbbf24;
      background: rgba(245, 158, 11, 0.14); border: 1px solid rgba(245, 158, 11, 0.4);
      padding: 0 5px; border-radius: 5px; white-space: nowrap;
    }
    .u6-inst-5d { font-size: 12px; color: #94a3b8; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .u6-inst-table { width: 100%; border-collapse: collapse; font-size: 11.5px; font-variant-numeric: tabular-nums; }
    .u6-inst-table td { padding: 2px 4px; white-space: nowrap; }
    .u6-inst-table .u6-it-name { color: #cbd5e1; text-align: left; padding-left: 0; }
    .u6-inst-table .u6-it-net,
    .u6-inst-table .u6-it-5d,
    .u6-inst-table .u6-it-streak { text-align: right; }
    .u6-inst-table .u6-it-total td { border-top: 1px dashed rgba(148, 163, 184, 0.22); padding-top: 4px; font-weight: 700; }
    .u6-news-list { margin-top: 5px; border-top: 1px dashed #1e293b; padding-top: 5px; display: flex; flex-direction: column; gap: 6px; }
    .u6-news-item { padding: 4px 6px; border-radius: 6px; background: rgba(15,23,42,0.35); }
    .u6-news-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 5px; line-height: 1.35; }
    .u6-news-title { font-size: 13px; font-weight: 700; color: #f1f5f9; }
    .u6-news-val { font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 6px; background: rgba(59,130,246,0.16); color: #93c5fd; border: 1px solid rgba(59,130,246,0.35); }
    .u6-news-orig { font-size: 11px; color: #64748b; margin-top: 2px; line-height: 1.3; }
    .u6-news-sum { font-size: 12px; color: #a0aec0; margin-top: 3px; line-height: 1.45; cursor: pointer; }
    .u6-news-sum.clamped { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .u6-badge-off { font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 6px; color: #4ade80; border: 1px solid #166534; background: rgba(22,101,52,0.18); }
    .u6-badge-verify { font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 6px; color: #fbbf24; border: 1px solid #92400e; background: rgba(146,64,14,0.2); }
    .u6-badge-en { font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 6px; color: #94a3b8; border: 1px solid #475569; background: rgba(71,85,105,0.22); }
    .u6-notice-resolved { background: #11151f; border: 1px dashed #2e384d; border-radius: 8px; padding: 6px 9px; margin-bottom: 5px; font-size: 12px; color: #94a3b8; cursor: pointer; }
    .u6-notice-unresolved { background: rgba(127,29,29,0.22); border: 1px solid rgba(239,68,68,0.45); border-left: 3px solid #ef4444; border-radius: 8px; padding: 7px 9px; margin-bottom: 6px; }
    .u6-other-box { background: #141721; border: 1px dashed #2e384d; border-radius: 9px; padding: 7px 10px; margin-bottom: 10px; }
    .u6-other-head { display: flex; justify-content: space-between; align-items: center; cursor: pointer; font-size: 12px; font-weight: 700; color: #94a3b8; }
    .u6-metric-toggle { font-size: 10px; color: #64748b; margin-left: auto; }
    .u6-inst-empty { color: #64748b; font-size: 11px; }
    .u6-sum-toggle { color: #60a5fa; font-size: 11px; }
    .u6-notice-ok-badge { color: #4ade80; font-weight: 700; margin-right: 6px; }
    .u6-notice-toggle { float: right; font-size: 11px; color: #64748b; }
    .intel-theme-peers { font-size: 11px; color: #93c5fd; margin-top: 4px; }
    .u6-card-flash { box-shadow: 0 0 0 2px #60a5fa, 0 0 12px rgba(96,165,250,0.45); transition: box-shadow 0.3s ease; }
    .rk-chip { display: inline-block; margin-left: 5px; padding: 1px 6px; border-radius: 8px; font-size: 10px; font-weight: 700; border: 1px solid; white-space: nowrap; vertical-align: middle; }
    .rk-c-disposed { background: #c2410c; border-color: #fb923c; color: #fff; }
    .rk-c-high { background: rgba(217,119,6,0.18); border-color: #d97706; color: #fbbf24; }
    .rk-c-watch { border-color: #475569; border-style: dashed; color: #94a3b8; }
    .rk-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; font-weight: 700; color: #f1f5f9; }
    .rk-toggle { cursor: pointer; -webkit-tap-highlight-color: transparent; user-select: none; }
    .rk-caret { display: inline-block; width: 12px; color: #8e94a5; font-size: 11px; }
    .rk-chips { display: inline-flex; flex-wrap: wrap; justify-content: flex-end; gap: 2px; }
    .rk-chips .rk-chip { margin-left: 0; }
    .rk-sub { font-size: 10px; color: #8e94a5; font-weight: 500; }
    .rk-item { border-left: 3px solid #475569; padding: 5px 8px; margin-top: 6px; background: #141721; border-radius: 6px; }
    .rk-min { font-size: 11px; color: #fbbf24; margin-top: 4px; font-weight: 600; }
    .rk-bar { display: flex; align-items: center; gap: 6px; margin-top: 3px; font-size: 10px; color: #94a3b8; }
    .rk-bl { width: 86px; flex: none; }
    .rk-bt { flex: 1; height: 6px; border-radius: 3px; background: #232a3a; overflow: hidden; }
    .rk-bf { display: block; height: 100%; background: #64748b; }
    .rk-bf.hot { background: #d97706; }
    .rk-bf.full { background: #ef4444; }
    .rk-bn { width: 30px; text-align: right; font-variant-numeric: tabular-nums; }
    .rk-strip { display: flex; gap: 2px; margin-top: 8px; }
    .rk-cell { flex: 1; min-width: 0; height: 16px; border-radius: 3px; background: #232a3a; cursor: pointer; display: inline-block; box-sizing: border-box; }
    .rk-legend .rk-cell { flex: none; width: 10px; height: 10px; cursor: default; vertical-align: middle; margin: 0 2px 0 6px; }
    .rk-cell.s1 { background: #ef4444; }
    .rk-cell.s2 { background: #d97706; }
    .rk-cell.sx { background: transparent; border: 1px dashed #d97706; }
    .rk-cell.su { background: #64748b; }
    .rk-cell.inx { box-shadow: inset 0 -3px 0 #fb923c; }
    .rk-cell.sel { outline: 2px solid #e2e8f0; }
    .rk-axis { display: flex; justify-content: space-between; font-size: 9px; color: #8e94a5; margin-top: 2px; }
    .rk-legend { font-size: 9px; color: #8e94a5; margin-top: 4px; }
    .rk-detail { margin-top: 6px; padding: 5px 7px; border-radius: 6px; background: #1a1f2e; font-size: 11px; color: #cbd5e1; }
    .rk-raw { margin-top: 4px; font-size: 10px; color: #94a3b8; word-break: break-all; }
    .rk-detail summary { cursor: pointer; font-size: 10px; color: #93c5fd; margin-top: 3px; }
    .rk-i-disposed { border-left-color: #fb923c; }
    .rk-i-high { border-left-color: #d97706; }
    .rk-reasons { font-size: 11px; color: #a0aec0; margin-top: 3px; line-height: 1.5; }
    .rk-note { font-size: 10px; color: #8e94a5; margin-top: 6px; line-height: 1.4; }
    .rk-ok { font-size: 12px; color: #8e94a5; }
    .intel-meta a { color: #60a5fa; text-decoration: none; }
    .intel-empty { color: #718096; font-size: 12px; text-align: center; padding: 30px 0; }
    .d-intel-badge { font-size: 10px; padding: 0 5px; border-radius: 8px; background: #1e293b; color: #93c5fd; margin-left: 4px; cursor: pointer; border: 1px solid #2e384d; }
    .d-intel-badge.pod { color: #c4b5fd; }
    .d-intel-list { margin-top: 5px; border-top: 1px dashed #2e384d; padding-top: 4px; }
    .d-intel-extra-list, .d-intel-pod-list { margin-top: 4px; border-top: 1px dashed #1e293b; padding-top: 4px; }
    .d-intel-jump { margin-top: 5px; padding-top: 4px; border-top: 1px dashed rgba(148,163,184,0.16); font-size: 11px; font-weight: 700; color: #60a5fa; text-align: right; cursor: pointer; user-select: none; }
    .d-intel-item { font-size: 11px; color: #cbd5e1; padding: 2px 0; line-height: 1.4; }
    .d-intel-item a { color: #60a5fa; text-decoration: none; }
    .watch-reason { font-size: 11px; color: #cbd5e1; margin-top: 3px; }
    .watch-extra-meta { font-size: 11px; color: #94a3b8; margin-top: 3px; }
    .d-diag-row {
      margin-top: 4px; padding-top: 4px; border-top: 1px dashed rgba(148,163,184,0.16);
      font-size: 11px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center;
    }
    .diag-detail-btn {
      background: rgba(59,130,246,0.12); border: 1px solid rgba(96,165,250,0.4);
      border-radius: 6px; color: #60a5fa; font-size: 11px; font-weight: 600;
      cursor: pointer; padding: 1px 6px; line-height: 1.35; white-space: nowrap;
    }
    .dd-body { font-size: 12.5px; color: #cbd5e1; line-height: 1.55; }
    .dd-body > div { padding: 3px 0; border-bottom: 1px solid rgba(148,163,184,0.12); }
    .dd-body > div:last-child { border-bottom: none; }
    .dd-sec-head { margin-top: 4px; color: #f1f5f9; font-weight: 700; }
    /* ★ s28：現價／收盤價旁出場與入場距離標籤 ★ */
    .pl-chip {
      display: inline-block; padding: 1px 5px; border-radius: 5px;
      font-size: 10px; font-weight: 700; line-height: 1.3; white-space: nowrap;
      border: 1px solid transparent;
    }
    .pl-exit-reached {
      color: #4ade80; background: rgba(34, 197, 94, 0.18);
      border-color: rgba(34, 197, 94, 0.55); font-weight: 800;
    }
    .pl-entry-reached {
      color: #f87171; background: rgba(239, 68, 68, 0.18);
      border-color: rgba(239, 68, 68, 0.55); font-weight: 800;
    }
    .pl-near {
      color: #fbbf24; background: rgba(245, 158, 11, 0.16);
      border-color: rgba(245, 158, 11, 0.5); font-weight: 700;
    }
    .pl-far {
      color: #64748b; background: rgba(148, 163, 184, 0.08);
      border-color: rgba(148, 163, 184, 0.22); font-size: 10px; font-weight: 500;
    }
    #watch-list .d-row-main { flex-wrap: wrap; row-gap: 3px; }
    #watch-list .d-pnl-right {
      flex-wrap: wrap; justify-content: flex-end; gap: 4px 6px;
      margin-left: auto; min-width: 0; max-width: 100%;
    }
    #watch-list .d-pnl-right > span { white-space: nowrap; }

    /* ★ s27：我的持股卡片字體放大 1px（只限 #stock-list，不改股名 16px、損益金額 16px、損益率徽章 13px） ★ */
    #stock-list .d-stock-code { font-size: 12px; }
    #stock-list .rk-chip { font-size: 11px; }
    #stock-list .d-intel-badge { font-size: 11px; }
    #stock-list .d-row-sub, #stock-list .d-sub-rt { font-size: 12px; }
    #stock-list .d-dot { font-size: 10px; }
    #stock-list .d-row-today { font-size: 12px; }
    #stock-list .d-diag-row, #stock-list .d-diag-row .diag-detail-btn { font-size: 12px; }
    #stock-list .d-intel-list, #stock-list .d-intel-item { font-size: 12px; }
    #stock-list .pl-exit-reached, #stock-list .pl-entry-reached, #stock-list .pl-near { font-size: 11px; }
    #stock-list .pl-far { font-size: 10.5px; }

    /* ★ 彈窗共用樣式 (價格警示設定視窗等) ★ */
    .modal-box { background: #0f121a; border: 1px solid #2e384d; border-radius: 12px; }
    .modal-close { color: #8e94a5; }
    .modal-hint { color: #64748b; }
    .modal-input { background: #141721; color: #e2e8f0; border: 1px solid #2e384d; border-radius: 6px; padding: 6px; }
    /* ★ 錢袋標籤徽章 (合計頁籤的持股列表上，標示這檔股票屬於哪個錢袋) ★ */
    .d-pocket-chip { background: #20304a; color: #93c5fd; }
    /* ★ 主要動作按鈕 (例如連線設定裡的「儲存並連線」) ★ */
    .btn-primary-action { color: #fff; background: #2563eb; border-color: #2563eb; }
    /* ★ 價格警示清單單列 ★ */
    .alert-row { border-bottom: 1px solid #1e2433; }
    .alert-row-name { color: #e2e8f0; }
    .alert-row-code { color: #64748b; }
    .alert-row-detail { color: #8e94a5; }
    /* ★ 資產配置圖：預設撐滿剩餘可視高度 (實際高度由 renderTreemap_ 用 JS 依裝置視窗計算)
       底圖先試試米白色，讓方格之間露出的縫隙是米白色而不是卡片本身的深色/紙感底色 ★ */
    #alloc-treemap { min-height: 360px; background: #f3ead9; border-radius: 10px; }
    #alloc-treemap svg { display: block; }
    /* ★ 資產配置圖點擊方格彈出的個股明細視窗 ★ */
    .td-row { display: flex; justify-content: space-between; padding: 5px 0; border-bottom: 1px solid #1e2433; font-size: 13px; }
    .td-row-label { color: #8e94a5; }
    .td-row-value { font-weight: 700; }
    .td-row-value-default { color: #e2e8f0; }

    /* ================================================================
       ★ 風格切換：暖調紙感 (Warm Editorial) ★
       套用方式：<body class="theme-paper">，由 toggleTheme() 控制、存在裝置本機 (不影響試算表)
       ================================================================ */
    body.theme-paper { background: #f7f1e3; color: #3a3328; }
    body.theme-paper .app-title {
      color: #2b2418;
      font-family: "Songti TC", "PMingLiU", "Noto Serif TC", Georgia, serif;
    }
    body.theme-paper .btn-refresh { background: #fffaf0; border-color: #d9cdb0; color: #7a5230; }
    body.theme-paper .btn-primary-action { color: #fffaf0; background: #7a5230; border-color: #7a5230; }
    body.theme-paper .d-pocket-chip { background: #e3d8b8; color: #6b5a38; }
    body.theme-paper .modal-box { background: #fffdf7; border-color: #e6dabd; }
    body.theme-paper .modal-close, body.theme-paper .modal-hint { color: #75684a; }
    body.theme-paper .modal-input { background: #fffaf0; color: #3a3328; border-color: #ddd0b0; }
    body.theme-paper .alert-row { border-color: #e6dabd; }
    body.theme-paper .alert-row-name { color: #2b2418; }
    body.theme-paper .alert-row-code, body.theme-paper .alert-row-detail { color: #75684a; }
    body.theme-paper .td-row { border-color: #e6dabd; }
    body.theme-paper .td-row-label { color: #75684a; }
    body.theme-paper .td-row-value-default { color: #2b2418; }
    body.theme-paper .duo-item { background: rgba(122,82,48,0.08); }
    body.theme-paper .port-sub-grid { color: #75684a; border-color: #e6dabd; }
    body.theme-paper .port-sub-grid b { color: #2b2418; }
    body.theme-paper .nav-tabs { background: #efe6d1; border-color: #ddd0b0; }
    body.theme-paper .tab-btn { color: #75684a; }
    body.theme-paper .tab-btn.active { background: #2b2418; color: #f7f1e3; box-shadow: 0 2px 6px rgba(43,36,24,0.25); }
    body.theme-paper .market-card,
    body.theme-paper .dense-stock-card,
    body.theme-paper .perf-chart-card, body.theme-paper .perf-tile,
    body.theme-paper .comp-card, body.theme-paper .comp-header,
    body.theme-paper .intel-card, body.theme-paper #alert-settings-box > div,
    body.theme-paper #alloc-treemap-card, body.theme-paper #alert-card,
    body.theme-paper .perf-table,
    body.theme-paper .u6-highlights-card,
    body.theme-paper .u6-stock-card,
    body.theme-paper .u6-other-box {
      background: #fffdf7; border-color: #e6dabd; box-shadow: 0 1px 2px rgba(90,70,30,0.05);
    }
    body.theme-paper .market-title, body.theme-paper .port-header, body.theme-paper .perf-tile-label,
    body.theme-paper .d-sub-item, body.theme-paper .sort-chip, body.theme-paper .range-chip,
    body.theme-paper .stats-hint, body.theme-paper .comp-count, body.theme-paper .today-label,
    body.theme-paper .perf-section-title, body.theme-paper .intel-sec-note, body.theme-paper .d-weight b,
    body.theme-paper .auto-badge, body.theme-paper .time-label, body.theme-paper .perf-table th {
      color: #75684a;
    }
    body.theme-paper .comp-count { background: #f6efdc; }
    body.theme-paper .comp-price { color: #2b2418; }
    body.theme-paper .comp-date { color: #75684a; }
    body.theme-paper .comp-card.expanded { border-color: #d9cdb0; }
    body.theme-paper .node-dot { background: #2f5d8a; border-color: #f1e8d2; }
    body.theme-paper .port-card {
      background: linear-gradient(135deg, #fffaf0 0%, #f1e6cc 100%);
      border-color: #ddd0b0; box-shadow: 0 3px 10px rgba(90,70,30,0.08);
    }
    body.theme-paper .d-stock-name, body.theme-paper .comp-name,
    body.theme-paper .today-chart-label, body.theme-paper .intel-sec-title,
    body.theme-paper .u6-stock-name {
      color: #2b2418;
      font-family: "Songti TC", "PMingLiU", "Noto Serif TC", Georgia, serif;
    }
    body.theme-paper .d-stock-code, body.theme-paper .comp-code, body.theme-paper .u6-stock-code { background: #f1e6cc; color: #75684a; }
    body.theme-paper .sort-chip, body.theme-paper .range-chip, body.theme-paper .search-input,
    body.theme-paper .ctrl-btn, body.theme-paper .custom-date-row input,
    body.theme-paper .u6-filter-bar button {
      background: #fffaf0; border-color: #ddd0b0; color: #75684a;
    }
    body.theme-paper .custom-date-row input { color-scheme: light; }
    body.theme-paper .sort-chip.active, body.theme-paper .range-chip.active,
    body.theme-paper .u6-filter-bar button.active {
      background: #2b2418; color: #f7f1e3; border-color: #2b2418;
    }
    body.theme-paper .perf-table th, body.theme-paper .perf-table td { border-color: #e6dabd; color: #2b2418; }
    body.theme-paper .perf-table th { color: #75684a; }
    body.theme-paper .comp-body { background: #f1e8d2; border-top-color: #e6dabd; }
    body.theme-paper .d-weight-bar { background: #e6dabd; }
    body.theme-paper .d-weight-fill { background: #7a5230; }
    body.theme-paper .today-row { background: #f1e6cc; }
    body.theme-paper .rt-text-up, body.theme-paper .text-up,
    body.theme-paper .text-deep-up, body.theme-paper .text-light-up { color: #a1402f; }
    body.theme-paper .rt-text-down, body.theme-paper .text-down,
    body.theme-paper .text-deep-down, body.theme-paper .text-light-down { color: #3f6b4a; }
    body.theme-paper .pnl-badge-deep-up { background: #a1402f; color: #fffaf0; border-color: #a1402f; box-shadow: none; }
    body.theme-paper .pnl-badge-light-up { background: rgba(161,64,47,0.10); color: #a1402f; border-color: rgba(161,64,47,0.4); }
    body.theme-paper .pnl-badge-deep-down { background: #3f6b4a; color: #fffaf0; border-color: #3f6b4a; box-shadow: none; }
    body.theme-paper .pnl-badge-light-down { background: rgba(63,107,74,0.10); color: #3f6b4a; border-color: rgba(63,107,74,0.4); }
    body.theme-paper .pnl-badge-flat { background: rgba(138,124,92,0.12); color: #75684a; border-color: rgba(138,124,92,0.3); }
    body.theme-paper .limit-up-price { background: rgba(161,64,47,0.10); color: #a1402f; border-color: rgba(161,64,47,0.4); }
    body.theme-paper .limit-down-price { background: rgba(63,107,74,0.10); color: #3f6b4a; border-color: rgba(63,107,74,0.4); }

    /* ---- 淺色風格補強：文字對比不足、仍為深色底的區塊 (持股列、財報動態、績效提示、每日情報、注意/處置風險) ---- */
    body.theme-paper .duo-label, body.theme-paper .perf-tile-sub, body.theme-paper .intel-head,
    body.theme-paper .perf-legend, body.theme-paper .custom-date-row, body.theme-paper .intel-sec-note,
    body.theme-paper .text-flat, body.theme-paper .comp-arrow { color: #75684a; }
    body.theme-paper .comp-card.expanded .comp-arrow { color: #7a5230; }
    body.theme-paper .d-row-sub, body.theme-paper .d-sub-rt { color: #75684a; }
    body.theme-paper .d-dot { color: #b8ab88; }
    body.theme-paper .d-sub-item b { color: #2b2418; }
    body.theme-paper .d-rt-price { color: #5a4a2c; }
    body.theme-paper .auto-badge.on { color: #3f6b4a; }
    body.theme-paper .act-buy { background: rgba(161,64,47,0.10); color: #a1402f; border-color: rgba(161,64,47,0.35); }
    body.theme-paper .act-sell { background: rgba(63,107,74,0.10); color: #3f6b4a; border-color: rgba(63,107,74,0.35); }
    body.theme-paper .act-hold { background: rgba(47,93,138,0.10); color: #2f5d8a; border-color: rgba(47,93,138,0.35); }
    body.theme-paper .act-default { background: rgba(138,124,92,0.14); color: #5a4a2c; }
    body.theme-paper .report-timeline::before { background: #ddd0b0; }
    body.theme-paper .report-card { background: #fffaf0; border-color: #e6dabd; }
    body.theme-paper .rep-date { color: #3a3328; }
    body.theme-paper .rep-summary { color: #5a4a2c; }
    body.theme-paper .rep-target-val { color: #8a5a00; background: rgba(217,119,6,0.14); }
    body.theme-paper .rep-pos-val { color: #2f5d8a; background: rgba(47,93,138,0.10); }
    body.theme-paper .rep-price-val { color: #5a4a2c; background: rgba(138,124,92,0.14); }
    body.theme-paper .perf-tip { background: #fffdf7; border-color: #ddd0b0; color: #3a3328; box-shadow: 0 2px 8px rgba(90,70,30,0.15); }
    body.theme-paper .perf-tip .tip-date { color: #75684a; }
    body.theme-paper .intel-card.third { background: #fff4de; border-left-color: #d97706; }
    body.theme-paper .intel-card.official { border-left-color: #3f6b4a; }
    body.theme-paper .intel-value, body.theme-paper .intel-sum, body.theme-paper .d-intel-item { color: #2b2418; }
    body.theme-paper .intel-title .ic-code, body.theme-paper .ic-codes, body.theme-paper .intel-meta a,
    body.theme-paper .d-intel-item a, body.theme-paper .intel-theme-peers,
    body.theme-paper .u6-sum-toggle, body.theme-paper .d-intel-jump { color: #2f5d8a; }
    body.theme-paper .chip { border-color: #e6dabd; color: #75684a; }
    body.theme-paper .chip-off { color: #3f6b4a; border-color: #9fbfa8; }
    body.theme-paper .chip-third { color: #8a4b00; border-color: #d9b36a; }
    body.theme-paper .chip-verify { color: #a1402f; border-color: #d9a398; }
    body.theme-paper .chip-tc { color: #5b3fa0; border-color: #bfb0e0; }
    body.theme-paper .d-intel-badge { background: #efe6d1; color: #2f5d8a; border-color: #ddd0b0; }
    body.theme-paper .d-intel-badge.pod { color: #5b3fa0; }
    body.theme-paper .d-intel-list, body.theme-paper .d-intel-extra-list, body.theme-paper .d-intel-pod-list, body.theme-paper .d-intel-jump { border-top-color: #e6dabd; }
    body.theme-paper .btn-refresh:active { background: #efe6d1; }
    body.theme-paper .dense-stock-card:active, body.theme-paper .comp-header:active { background: #f6efdc; }
    /* ★ s29：淺色主題補齊情報頁 U6 樣式與觀察股附註 ★ */
    body.theme-paper .u6-highlights-title { color: #8a4b00; }
    body.theme-paper .u6-hl-row, body.theme-paper .u6-metric-line,
    body.theme-paper .u6-news-title, body.theme-paper .u6-news-sum,
    body.theme-paper .watch-reason { color: #2b2418; }
    body.theme-paper .u6-hl-badge.official, body.theme-paper .u6-badge-off {
      color: #3f6b4a; border-color: #9fbfa8; background: rgba(63, 107, 74, 0.10);
    }
    body.theme-paper .u6-hl-badge.risk {
      color: #a1402f; border-color: rgba(161, 64, 47, 0.4); background: rgba(161, 64, 47, 0.10);
    }
    body.theme-paper .u6-hl-badge.chip_tag, body.theme-paper .u6-role-hold, body.theme-paper .u6-news-val {
      color: #2f5d8a; border-color: rgba(47, 93, 138, 0.35); background: rgba(47, 93, 138, 0.10);
    }
    body.theme-paper .u6-role-watch, body.theme-paper .u6-badge-verify {
      color: #8a4b00; border-color: rgba(217, 119, 6, 0.4); background: rgba(217, 119, 6, 0.12);
    }
    body.theme-paper .u6-badge-en {
      color: #75684a; border-color: #d9cdb0; background: rgba(138, 124, 92, 0.12);
    }
    body.theme-paper .u6-role-other {
      color: #75684a; border-color: #d9cdb0; background: rgba(138, 124, 92, 0.12);
    }
    body.theme-paper .u6-theme-chip { color: #2b2418; border-color: #e6dabd; background: #f6efdc; }
    body.theme-paper .u6-theme-chip.pending { color: #75684a; border-color: #d9cdb0; background: rgba(122, 82, 48, 0.06); }
    body.theme-paper .u6-metric-label, body.theme-paper .u6-news-orig,
    body.theme-paper .u6-metric-toggle, body.theme-paper .u6-inst-empty,
    body.theme-paper .u6-other-head, body.theme-paper .u6-notice-toggle,
    body.theme-paper .watch-extra-meta { color: #75684a; }
    body.theme-paper .u6-metric-detail { color: #2b2418; background: #f6efdc; }
    body.theme-paper .u6-inst-table { color: #2b2418; }
    body.theme-paper .u6-inst-table .u6-it-name { color: #2b2418; }
    body.theme-paper .u6-inst-table .u6-it-total td { border-top-color: #e6dabd; }
    body.theme-paper .u6-news-list { border-top-color: #e6dabd; }
    body.theme-paper .u6-news-item { background: rgba(122, 82, 48, 0.06); }
    body.theme-paper .u6-notice-resolved { background: #f6efdc; border-color: #e6dabd; color: #75684a; }
    body.theme-paper .u6-notice-unresolved { background: rgba(161, 64, 47, 0.08); border-color: rgba(161, 64, 47, 0.35); border-left-color: #a1402f; }
    body.theme-paper .u6-notice-ok-badge { color: #3f6b4a; }
    body.theme-paper .u6-card-flash { box-shadow: 0 0 0 2px #7a5230, 0 0 12px rgba(122, 82, 48, 0.35); }
    /* 注意/處置風險 */
    body.theme-paper .rk-head, body.theme-paper .intel-title { color: #2b2418; }
    body.theme-paper .d-stock-code.d-pocket-chip { background: #e3d8b8; color: #5a4a2c; }
    body.theme-paper .rk-caret, body.theme-paper .rk-sub, body.theme-paper .rk-note, body.theme-paper .rk-ok { color: #75684a; }
    body.theme-paper .rk-item { background: #fffaf0; border-color: #ece1c4; border-left-color: #b8ab88; }
    body.theme-paper .rk-i-disposed { border-left-color: #c2410c; }
    body.theme-paper .rk-i-high { border-left-color: #d97706; }
    body.theme-paper .rk-item b { color: #2b2418; }
    body.theme-paper .rk-reasons { color: #5a4a2c; }
    body.theme-paper .rk-c-high { background: rgba(217,119,6,0.12); border-color: #d97706; color: #8a4b00; }
    body.theme-paper .rk-c-watch { border-color: #a89a78; color: #5a4a2c; }
    body.theme-paper .rk-bt, body.theme-paper .rk-cell { background: #e8dec4; }
    body.theme-paper .rk-bf { background: #a89a78; }
    body.theme-paper .rk-bf.hot { background: #d97706; }
    body.theme-paper .rk-bf.full { background: #dc2626; }
    body.theme-paper .rk-cell.s1 { background: #dc2626; }
    body.theme-paper .rk-cell.s2 { background: #d97706; }
    body.theme-paper .rk-cell.sx { background: transparent; }
    body.theme-paper .rk-cell.su { background: #a89a78; }
    body.theme-paper .rk-cell.sel { outline-color: #2b2418; }
    body.theme-paper .rk-min { color: #8a4b00; }
    body.theme-paper .rk-bar, body.theme-paper .rk-axis, body.theme-paper .rk-legend, body.theme-paper .rk-raw { color: #75684a; }
    body.theme-paper .rk-detail { background: #f6efdc; color: #3b2f17; }
    body.theme-paper .rk-detail summary { color: #2f5d8a; }
    body.theme-paper .app-version, body.theme-paper .watch-no-diag { color: #75684a !important; }
    body.theme-paper .d-diag-row { border-top-color: #e6dabd; }
    body.theme-paper .diag-detail-btn { background: rgba(47,93,138,0.08); border-color: rgba(47,93,138,0.35); color: #2f5d8a; }
    body.theme-paper .dd-body { color: #3a3328; }
    body.theme-paper .dd-body > div { border-bottom-color: #e6dabd; }
    body.theme-paper .dd-sec-head { color: #2b2418; }
    body.theme-paper .pl-exit-reached { color: #3f6b4a; background: rgba(63, 107, 74, 0.12); border-color: rgba(63, 107, 74, 0.45); }
    body.theme-paper .pl-entry-reached { color: #a1402f; background: rgba(161, 64, 47, 0.12); border-color: rgba(161, 64, 47, 0.45); }
    body.theme-paper .pl-near { color: #8a4b00; background: rgba(217, 119, 6, 0.12); border-color: rgba(217, 119, 6, 0.45); }
    body.theme-paper .pl-far { color: #75684a; background: rgba(138, 124, 92, 0.10); border-color: #ddd0b0; }
    body.theme-paper .u6-inst-stale { color: #8a4b00; background: rgba(217, 119, 6, 0.12); border-color: rgba(217, 119, 6, 0.4); }
    body.theme-paper .u6-inst-5d { color: #75684a; }
    body.theme-paper .version-update-banner {
      background: rgba(47, 93, 138, 0.12); border-color: rgba(47, 93, 138, 0.4); color: #2f5d8a;
    }
  </style>
</head>
<body>

  <div class="header-bar">
    <div class="app-title-wrap">
      <div class="app-title">📊 即時持股看盤</div>
      <span id="app-version-label" class="app-version">v${appVersionHtml}</span>
    </div>
    <div style="display:flex;gap:6px;align-items:center;flex-shrink:0">
      <div class="status-col">
        <span id="auto-badge" class="auto-badge" title="盤中每 30 秒自動更新「我的持股」">● 非盤中</span>
        <span id="time-label" class="time-label">讀取中</span>
      </div>
      <button id="btn-refresh" class="btn-refresh" onclick="fetchLatestData(true)" title="全部更新：持股、觀察清單、大盤、財報動態、績效">
        <span id="btn-icon">🔄</span><span>全部更新</span>
      </button>
      <button id="btn-theme-toggle" class="btn-refresh" onclick="toggleTheme()" aria-label="切換風格" title="切換深色／暖調紙感風格">🎨</button>
      <button id="btn-settings" class="btn-refresh" style="display:none" onclick="openSettings()" aria-label="連線設定">⚙️</button>
    </div>
  </div>
  <div id="version-update-banner" class="version-update-banner" style="display:none" onclick="reloadToLatestVersion_()"></div>

  <!-- 獨立網頁版：連線設定 -->
  <div id="settings-box" class="port-card" style="display:none">
    <div class="port-header" style="margin-bottom:8px"><span>連線設定 (只會存在這台裝置)</span></div>
    <input id="cfg-url" class="search-input" style="margin-bottom:6px" placeholder="Web App 網址 (https://script.google.com/macros/s/.../exec)">
    <input id="cfg-token" class="search-input" style="margin-bottom:8px" placeholder="存取權杖 WEBAPP_TOKEN">
    <div style="display:flex;gap:6px;justify-content:flex-end">
      <button class="ctrl-btn" onclick="closeSettings()">取消</button>
      <button class="ctrl-btn btn-primary-action" onclick="saveSettings()">儲存並連線</button>
    </div>
    <div id="cfg-msg" class="today-note" style="margin-top:6px"></div>
  </div>

  <div id="pocket-switch" class="nav-tabs" style="margin-bottom:6px">
    <div id="btn-pocket-combined" class="tab-btn active" onclick="switchPocket('combined')">合計</div>
    <div id="btn-pocket-1" class="tab-btn" onclick="switchPocket('1')">錢袋1</div>
    <div id="btn-pocket-2" class="tab-btn" onclick="switchPocket('2')">錢袋2</div>
  </div>

  <!-- 大盤/VIX 總覽：固定置頂，不隨頁籤切換而隱藏 -->
  <div id="market-banner" class="market-banner"></div>

  <div class="nav-tabs">
    <div id="btn-tab-holdings" class="tab-btn active" onclick="switchTab('holdings')">我的持股</div>
    <div id="btn-tab-watch" class="tab-btn" onclick="switchTab('watch')">
      <span>觀察清單</span> <span id="watch-badge" class="tab-badge" style="display:none">0</span>
    </div>
    <div id="btn-tab-intel" class="tab-btn" onclick="switchTab('intel')">
      <span>情報</span> <span id="intel-badge" class="tab-badge" style="display:none">0</span>
    </div>
    <div id="btn-tab-perf" class="tab-btn" onclick="switchTab('perf')">績效</div>
    <div id="btn-tab-news" class="tab-btn" onclick="switchTab('news')">
      <span>財報動態</span> <span id="news-badge" class="tab-badge">0</span>
    </div>
  </div>

  <!-- 持股頁籤 (極致密集、凸顯收益、可切換排序) -->
  <div id="tab-holdings" class="tab-content active">
    <div id="alloc-treemap-card" class="perf-chart-card" style="margin-bottom:10px;display:none">
      <div class="today-chart-label">🗺️ 資產配置圖（面積＝成本，色階＝累積報酬率・對成本；點方格看明細）</div>
      <div id="alloc-treemap"></div>
    </div>
    <div id="treemap-detail-box" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:50;" onclick="closeTreemapDetail()">
      <div class="modal-box" style="max-width:340px;margin:70px auto;padding:14px;" onclick="event.stopPropagation()">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <b id="td-title" style="font-size:14px"></b>
          <span class="modal-close" style="cursor:pointer" onclick="closeTreemapDetail()">✕</span>
        </div>
        <div id="td-body"></div>
      </div>
    </div>
    <div id="alert-card" class="perf-chart-card" style="margin-bottom:10px;display:none">
      <div class="today-chart-label" style="display:flex;justify-content:space-between;align-items:center">
        <span>🔔 價格警示</span>
        <span id="alert-manage-btn" style="font-size:11px;color:#60a5fa;cursor:pointer" onclick="openAlertSettings()">設定</span>
      </div>
      <div id="alert-list"></div>
    </div>
    <div id="port-summary" class="port-card"></div>
    <div id="risk-card" class="perf-chart-card" style="margin-bottom:10px;display:none"></div>
    <div id="sort-bar" class="sort-bar"></div>
    <div id="group-toggle" style="display:none;gap:6px;margin:0 0 8px;">
      <button id="gt-mixed" class="range-chip" onclick="setGroupMode('mixed')" style="flex:1">混合排序</button>
      <button id="gt-grouped" class="range-chip" onclick="setGroupMode('grouped')" style="flex:1">分錢袋顯示</button>
    </div>
    <div id="stock-list"></div>

    <!-- 價格警示設定視窗 -->
    <div id="alert-settings-box" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:50;">
      <div class="modal-box" style="max-width:380px;margin:60px auto;padding:14px;max-height:75vh;overflow:auto;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <b style="font-size:14px">價格警示設定</b>
          <span class="modal-close" style="cursor:pointer" onclick="closeAlertSettings()">✕</span>
        </div>
        <div id="alert-rule-list"></div>
        <div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap">
          <select id="ar-code" class="modal-input" style="flex:1;min-width:90px;"></select>
          <select id="ar-type" class="modal-input">
            <option value="price_below">跌破價格</option>
            <option value="price_above">漲破價格</option>
            <option value="rate_below">虧損率低於(%)</option>
            <option value="rate_above">報酬率高於(%)</option>
          </select>
          <input id="ar-value" type="number" step="0.01" placeholder="數值" class="modal-input" style="width:80px;">
          <button class="range-chip active" style="flex:0 0 auto" onclick="addAlertRule()">新增</button>
        </div>
        <div class="modal-hint" style="font-size:11px;margin-top:8px">規則儲存在這台裝置的瀏覽器裡 (不會同步到試算表)，觸發時會顯示在持股頁上方的警示區塊。</div>
      </div>
    </div>
  </div>

  <!-- 觀察清單頁籤 (階段 2) -->
  <div id="tab-watch" class="tab-content">
    <div id="watch-head" class="intel-head"></div>
    <div id="watch-list"></div>
  </div>

  <!-- 每日情報頁籤 -->
  <div id="tab-intel" class="tab-content">
    <div id="intel-head" class="intel-head"></div>
    <div id="intel-list"></div>
  </div>

  <!-- 績效頁籤 (我的報酬 vs 大盤) -->
  <div id="tab-perf" class="tab-content">
    <div id="range-bar" class="range-bar"></div>
    <div id="custom-date-row" class="custom-date-row">
      <span>起始日</span>
      <input type="date" id="custom-start" onchange="setCustomStart(this.value)">
    </div>
    <div id="perf-period" class="perf-period"></div>
    <div id="perf-tiles" class="perf-tiles"></div>
    <div class="perf-chart-card">
      <div class="perf-legend">
        <span><i class="swatch" style="background:#3b82f6"></i>我的報酬</span>
        <span><i class="swatch" style="background:#d97706"></i>加權指數</span>
        <span><i class="swatch-dash" style="border-color:#0d9488"></i>櫃買指數</span>
      </div>
      <div id="perf-chart"></div>
      <div id="perf-tip" class="perf-tip"></div>
    </div>
    <div class="perf-section-title">最近交易日</div>
    <div id="perf-table"></div>
    <div id="perf-trade-review"></div>
  </div>

  <!-- 財報動態頁籤 (記住展開收合狀態) -->
  <div id="tab-news" class="tab-content">
    <div class="search-box">
      <input type="text" id="comp-search" class="search-input" placeholder="🔍 搜尋代號、公司名、操作評等..." oninput="onSearchCompany(this.value)">
      <span id="search-clear" class="search-clear" onclick="clearSearch()">✕</span>
    </div>
    <div class="accordion-controls">
      <span id="news-stats" class="stats-hint">載入中...</span>
      <div class="ctrl-btns">
        <button class="ctrl-btn" onclick="toggleAllCompanies(true)">全部展開</button>
        <button class="ctrl-btn" onclick="toggleAllCompanies(false)">全部收合</button>
      </div>
    </div>
    <div id="news-list"></div>
  </div>

  <!-- 體檢與明日關鍵價細項彈出視窗 -->
  <div id="diag-detail-box" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:50;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;" onclick="closeDiagDetail()">
    <div class="modal-box" style="max-width:340px;margin:70px auto 24px;padding:14px;" onclick="event.stopPropagation()">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <b id="dd-title" style="font-size:14px"></b>
        <span class="modal-close" style="cursor:pointer" onclick="closeDiagDetail()">✕</span>
      </div>
      <div id="dd-body" class="dd-body"></div>
    </div>
  </div>

  <script>
    var currentData = ${dataJson};
    var PAGE_APP_VERSION = ${appVersionJson};
    var FIXED_API_URL = ${fixedApiUrlJson}; /* 獨立網頁版固定連線網址 */
    ${parseAppVersion_.toString()}
    ${compareAppVersions_.toString()}
    ${buildVersionReloadUrl_.toString()}
    ${parseBuyDateSortNum_.toString()}
    ${formatLastBuyDateLabel_.toString()}
    ${priceLevelChip_.toString()}
    ${estimateLotTradeCost_.toString()}
    ${computeTradeStats_.toString()}
    ${computeMaxDrawdown_.toString()}
    ${getTaipeiTodayDateKey_.toString()}
    ${parseIntelInstLine_.toString()}
    ${parseIntelRevLine_.toString()}
    ${formatIntelSummaryTwoLines_.toString()}
    ${isEnglishNewsTitle_.toString()}
    ${evaluateIntelNoticesResolution_.toString()}
    ${buildIntelStockCards_.toString()}
    ${sortAndPartitionIntelCards_.toString()}
    ${filterIntelStockCards_.toString()}
    ${buildIntelHighlights_.toString()}

    /* HTML 跳脫：所有來自試算表的文字插入 innerHTML 前都經過此函式 */
    function esc(v) {
      if (v === undefined || v === null) return "";
      return String(v)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    /* ★ 狀態持久化：記住公司展開收合狀態；清理舊版 APP_EXPANDED_DIAG ★ */
    var expandedCompanyKeys = {};
    try {
      var savedExp = localStorage.getItem("APP_EXPANDED_COMPANIES");
      if (savedExp) expandedCompanyKeys = JSON.parse(savedExp);
    } catch (e) {}
    try {
      localStorage.removeItem("APP_EXPANDED_DIAG");
    } catch (e) {}

    function lsGet(k, def) { try { var v = localStorage.getItem(k); return v === null ? def : v; } catch (e) { return def; } }
    function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

    var diagDetailsList_ = [];
    var diagDetailsMap_ = {};
    var diagKeyToIdx_ = {};
    function showDiagDetail(keyOrIdx) {
      var item = (typeof keyOrIdx === "number" && diagDetailsList_[keyOrIdx])
        ? diagDetailsList_[keyOrIdx]
        : diagDetailsMap_[String(keyOrIdx)];
      if (!item) return;
      var tEl = document.getElementById("dd-title");
      var bEl = document.getElementById("dd-body");
      var boxEl = document.getElementById("diag-detail-box");
      if (tEl) tEl.textContent = item.title || "";
      if (bEl) bEl.innerHTML = item.html || "";
      if (boxEl) {
        boxEl.style.display = "block";
        boxEl.scrollTop = 0;
      }
    }
    function closeDiagDetail() {
      var boxEl = document.getElementById("diag-detail-box");
      if (boxEl) boxEl.style.display = "none";
    }

    /* ★ 風格切換：深色 (預設) / 暖調紙感，存在這台裝置的瀏覽器裡，不影響試算表 ★ */
    var themeMode = lsGet("APP_THEME", "dark");
    function applyTheme() {
      document.body.classList.toggle("theme-paper", themeMode === "paper");
      var btn = document.getElementById("btn-theme-toggle");
      if (btn) btn.title = themeMode === "paper" ? "切換回深色風格" : "切換成暖調紙感風格";
    }
    function toggleTheme() {
      themeMode = themeMode === "paper" ? "dark" : "paper";
      lsSet("APP_THEME", themeMode);
      applyTheme();
    }
    applyTheme();

    /* ★ 錢袋切換 (錢袋1 / 錢袋2 / 合計)，記住上次選擇 ★
       dataByPocket 是本機端的「每個錢袋最後一次成功資料」快取：切換錢袋時，
       有快取就直接秒切畫面 (不等網路)，背景再偷偷打一次更新把畫面換成最新的 ★ */
    var currentPocket = lsGet("APP_POCKET", "combined");
    var dataByPocket = {};
    function cachePocketData(d) { if (d && d.pocket) dataByPocket[d.pocket] = d; }
    function renderPocketSwitch() {
      ["1", "2", "combined"].forEach(function(p) {
        var el = document.getElementById("btn-pocket-" + p);
        if (el) el.className = p === currentPocket ? "tab-btn active" : "tab-btn";
      });
    }
    function switchPocket(p) {
      if (p === currentPocket) return;
      currentPocket = p;
      lsSet("APP_POCKET", p);
      renderPocketSwitch();
      if (dataByPocket[p]) {
        // 已有這個錢袋的快取：立刻顯示，不等網路
        currentData = dataByPocket[p];
        renderUI(currentData);
        requestData(false, "", p, function(d) {
          cachePocketData(d);
          if (currentPocket === p) { currentData = d; renderUI(d); }
        }, function() {});
      } else {
        // 第一次切到這個錢袋，還沒有快取可用，只能先等一次
        fetchLatestData(false);
      }
    }
    /* 背景預先抓好所有錢袋的資料，之後切換就能秒切 (不影響目前畫面，失敗也不提示) */
    function prefetchOtherPockets() {
      ["1", "2", "combined"].forEach(function(p) {
        if (p === currentPocket) return;
        requestData(false, "", p, cachePocketData, function() {});
      });
    }

    var VALID_TABS = ["holdings", "watch", "intel", "perf", "news"];
    function normalizeTabName_(raw) {
      var s = String(raw === undefined || raw === null ? "" : raw).trim();
      if (VALID_TABS.indexOf(s) !== -1) return s;
      var LEGACY_INDEX_MAP = { "0": "holdings", "1": "watch", "2": "news", "3": "perf", "4": "intel" };
      if (LEGACY_INDEX_MAP[s]) return LEGACY_INDEX_MAP[s];
      return "holdings";
    }
    var currentTab = normalizeTabName_(lsGet("APP_ACTIVE_TAB", "holdings"));
    function applyActiveTabDom_(tabName) {
      VALID_TABS.forEach(function(t) {
        var bEl = document.getElementById("btn-tab-" + t);
        var tEl = document.getElementById("tab-" + t);
        if (bEl) bEl.className = tabName === t ? "tab-btn active" : "tab-btn";
        if (tEl) tEl.className = tabName === t ? "tab-content active" : "tab-content";
      });
    }
    function switchTab(name) {
      var validName = normalizeTabName_(name);
      currentTab = validName;
      lsSet("APP_ACTIVE_TAB", validName);
      applyActiveTabDom_(validName);
      if (validName === "perf") renderPerf(currentData);
      if (validName === "watch") renderWatchlist(currentData);
      if (validName === "intel") renderIntel(currentData);
      if (validName === "holdings") renderTreemap_(currentData); // 切回持股頁籤時重新量測高度 (剛才隱藏時量不到)
    }
    applyActiveTabDom_(currentTab);

    /* ★ 每日情報 (U6 情報頁改版：今日焦點、個股卡化、法人/營收一行化、結論句+原標題、兩行摘要展開、通知補跑自動摺疊) ★ */
    /* 外部研究與主題區塊（排在個股卡之後） */
    var INTEL_SECTIONS = [
      { cat: "摘要",     title: "今日重點" },
      { cat: "題材",     title: "題材消息", note: "依已確認題材聚合；旁列同題材持股與觀察股" },
      { cat: "大盤",     title: "大盤" },
      { cat: "美股",     title: "美股" },
      { cat: "ADR",      title: "ADR 與溢價", note: "溢價＝ADR 換算台幣 ÷ 台股收盤 − 1" },
      { cat: "股癌",     title: "股癌重點", note: "第三方筆記皆需查證；時間碼只顯示來源原文" },
      { cat: "交叉比對", title: "股癌 × 我的持股" },
      { cat: "待查證",   title: "待查證" }
    ];
    var openIntelCodes = {};
    var selectedIntelTheme = "ALL";
    var selectedIntelU6Filter = lsGet("APP_INTEL_U6_FILTER", "ALL");
    var expandedIntelInstCodes = {};
    var expandedIntelRevCodes = {};
    var expandedIntelNewsIds = {};
    var expandedIntelNoticeIds = {};
    var intelOtherStocksOpen = false;

    function setIntelThemeFilter(th) {
      selectedIntelTheme = th || "ALL";
      renderIntel(currentData);
    }
    function setIntelU6Filter(fk) {
      selectedIntelU6Filter = fk || "ALL";
      lsSet("APP_INTEL_U6_FILTER", selectedIntelU6Filter);
      renderIntel(currentData);
    }
    function toggleIntelInstDetail(code) {
      if (!code) return;
      expandedIntelInstCodes[code] = !expandedIntelInstCodes[code];
      renderIntel(currentData);
    }
    function toggleIntelRevDetail(code) {
      if (!code) return;
      expandedIntelRevCodes[code] = !expandedIntelRevCodes[code];
      renderIntel(currentData);
    }
    function toggleIntelNewsSummary(newsId) {
      if (!newsId) return;
      expandedIntelNewsIds[newsId] = !expandedIntelNewsIds[newsId];
      renderIntel(currentData);
    }
    function toggleIntelNoticeDetail(noticeId) {
      if (!noticeId) return;
      expandedIntelNoticeIds[noticeId] = !expandedIntelNoticeIds[noticeId];
      renderIntel(currentData);
    }
    function toggleIntelOtherStocks() {
      intelOtherStocksOpen = !intelOtherStocksOpen;
      renderIntel(currentData);
    }

    function intelItems(data) { return (data && data.intel && data.intel.items) || []; }
    function intelByCode(data) {
      var m = {};
      intelItems(data).forEach(function(it) {
        if (!it.code) return;
        if (!m[it.code]) m[it.code] = { news: 0, pod: 0, items: [] };
        if (it.cat === "股癌" || it.cat === "交叉比對") m[it.code].pod++; else m[it.code].news++;
        m[it.code].items.push(it);
      });
      return m;
    }
    function rerenderHoldingsKeepScroll_() {
      var sy = (typeof window !== "undefined" && typeof window.pageYOffset === "number")
        ? window.pageYOffset
        : (typeof window !== "undefined" && typeof window.scrollY === "number" ? window.scrollY : 0);
      renderStocks(currentData);
      if (typeof window !== "undefined" && typeof window.scrollTo === "function" && sy > 0) {
        window.scrollTo(0, sy);
      }
    }
    function toggleIntelCode(code) {
      openIntelCodes[code] = !openIntelCodes[code];
      rerenderHoldingsKeepScroll_();
    }
    function toggleHoldIntelInstDetail(code) {
      if (!code) return;
      expandedIntelInstCodes[code] = !expandedIntelInstCodes[code];
      rerenderHoldingsKeepScroll_();
    }
    function toggleHoldIntelRevDetail(code) {
      if (!code) return;
      expandedIntelRevCodes[code] = !expandedIntelRevCodes[code];
      rerenderHoldingsKeepScroll_();
    }
    var intelHighlightTimer_ = null;
    var intelHighlightCardEl_ = null;
    function clearIntelCardFlash_() {
      if (intelHighlightCardEl_ && intelHighlightCardEl_.classList && typeof intelHighlightCardEl_.classList.remove === "function") {
        intelHighlightCardEl_.classList.remove("u6-card-flash");
      }
      if (typeof document !== "undefined" && document && typeof document.querySelectorAll === "function") {
        var flashed = document.querySelectorAll(".u6-card-flash");
        for (var fi = 0; fi < flashed.length; fi++) {
          if (flashed[fi] && flashed[fi].classList && typeof flashed[fi].classList.remove === "function") {
            flashed[fi].classList.remove("u6-card-flash");
          }
        }
      }
      intelHighlightCardEl_ = null;
      if (intelHighlightTimer_) {
        clearTimeout(intelHighlightTimer_);
        intelHighlightTimer_ = null;
      }
    }
    function jumpToIntelStockCard(code) {
      var targetCode = String(code === undefined || code === null ? "" : code).replace(/^'/, "").trim().toUpperCase();
      clearIntelCardFlash_();
      if (selectedIntelU6Filter !== "ALL") {
        selectedIntelU6Filter = "ALL";
        lsSet("APP_INTEL_U6_FILTER", "ALL");
      }
      if (selectedIntelTheme !== "ALL") {
        selectedIntelTheme = "ALL";
      }
      if (targetCode && currentData && typeof buildIntelStockCards_ === "function" && typeof sortAndPartitionIntelCards_ === "function") {
        var rToday = getTaipeiTodayDateKey_(currentData && currentData.today);
        var cards = buildIntelStockCards_(currentData, rToday);
        var part = sortAndPartitionIntelCards_(cards, rToday);
        if ((part.otherCards || []).some(function(oc) { return oc && oc.code === targetCode; })) {
          intelOtherStocksOpen = true;
        }
      }
      switchTab("intel");
      if (!targetCode) return;
      var findCardEl = function() {
        if (typeof document === "undefined" || !document) return null;
        if (typeof document.querySelectorAll === "function") {
          var list = document.querySelectorAll("#intel-list .u6-stock-card, .u6-stock-card");
          for (var i = 0; i < list.length; i++) {
            var el = list[i];
            var dc = (el && typeof el.getAttribute === "function") ? el.getAttribute("data-code") : (el && el.dataset ? el.dataset.code : "");
            if (String(dc || "").toUpperCase() === targetCode) return el;
          }
        }
        if (typeof document.querySelector === "function") {
          try {
            return document.querySelector('.u6-stock-card[data-code="' + targetCode.replace(/"/g, '\\"') + '"]');
          } catch (eQ) {}
        }
        return null;
      };
      var cardEl = findCardEl();
      if (!cardEl && !intelOtherStocksOpen) {
        intelOtherStocksOpen = true;
        renderIntel(currentData);
        cardEl = findCardEl();
      }
      if (!cardEl) return;
      if (typeof cardEl.scrollIntoView === "function") {
        try { cardEl.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (eS) { try { cardEl.scrollIntoView(); } catch (eS2) {} }
      }
      if (cardEl.classList && typeof cardEl.classList.add === "function") {
        clearIntelCardFlash_();
        intelHighlightCardEl_ = cardEl;
        cardEl.classList.add("u6-card-flash");
        intelHighlightTimer_ = setTimeout(function() {
          if (cardEl && cardEl.classList && typeof cardEl.classList.remove === "function") {
            cardEl.classList.remove("u6-card-flash");
          }
          if (intelHighlightCardEl_ === cardEl) intelHighlightCardEl_ = null;
          intelHighlightTimer_ = null;
        }, 1500);
      }
    }
    function intelMetaHtml(it) {
      var h = "";
      if (it.level === "官方") h += '<span class="chip chip-off">官方</span>';
      else if (it.level === "第三方") h += '<span class="chip chip-third">第三方</span>';
      if (it.verify) h += '<span class="chip chip-verify">需查證</span>';
      if (it.tc) h += '<span class="chip ' + (it.tc === "無時間碼" ? "chip-notc" : "chip-tc") + '">' + (it.tc === "無時間碼" ? "無時間碼" : "⏱ " + esc(it.tc)) + '</span>';
      if (it.url && String(it.url).toLowerCase().indexOf("https://") === 0) h += '<a href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">' + esc(it.src || "來源") + ' ↗</a>';
      else if (it.src) h += '<span class="chip">' + esc(it.src) + '</span>';
      return h;
    }

    function renderIntelInstSectionHtml_(code, il, instExp, toggleFnName) {
      var fnName = toggleFnName || "toggleIntelInstDetail";
      var codeArg = esc(JSON.stringify(String(code)));
      if (!il) {
        return '<div class="u6-metric-line" style="cursor:default"><span class="u6-metric-label">三大法人</span><span class="u6-inst-empty">尚無法人資料</span></div>';
      }
      var lotsCls = colorClass(il.isUp, il.isDown);
      var instDateLabel = il.shortDateText ? (' ' + esc(il.shortDateText)) : '';
      var staleHtml = il.isStale ? '<span class="u6-inst-stale">尚未更新</span>' : '';
      var instTagsHtml = (il.tags || []).map(function(t) {
        return '<span class="chip chip-off" style="font-size:10px">' + esc(t) + '</span>';
      }).join("");
      if (il.parsedOk && Array.isArray(il.rows) && il.rows.length > 0) {
        var sum5dCls = colorClass(il.totalSum5d > 0, il.totalSum5d < 0);
        var detailTableHtml = '<div class="u6-metric-detail"><table class="u6-inst-table"><tbody>' +
          il.rows.map(function(r) {
            var netCls = colorClass(r.isUp, r.isDown);
            var s5Cls = colorClass(r.sum5dUp, r.sum5dDown);
            var stCls = colorClass(r.streakDir > 0, r.streakDir < 0);
            var stCell = r.streakText
              ? (r.streakBold ? ('<b>' + esc(r.streakText) + '</b>') : esc(r.streakText))
              : '';
            var trCls = r.label === "合計" ? ' class="u6-it-total"' : '';
            return '<tr' + trCls + '>' +
              '<td class="u6-it-name">' + esc(r.label) + '</td>' +
              '<td class="u6-it-net ' + netCls + '">' + esc(r.latestText) + '</td>' +
              '<td class="u6-it-5d ' + s5Cls + '">' + (r.sum5dText ? ('5日 ' + esc(r.sum5dSignedText)) : '') + '</td>' +
              '<td class="u6-it-streak ' + stCls + '">' + stCell + '</td>' +
            '</tr>';
          }).join("") +
        '</tbody></table></div>';
        return '<div class="u6-metric-line" onclick="' + fnName + '(' + codeArg + ')">' +
          '<span class="u6-metric-label">三大法人' + instDateLabel + '</span>' +
          staleHtml +
          '<b class="' + lotsCls + '">' + esc(il.collapsedTotalText) + '</b>' +
          '<span class="u6-inst-5d">5日 <b class="' + sum5dCls + '">' + esc(il.totalSum5dSignedText) + '</b></span>' +
          instTagsHtml +
          '<span class="u6-metric-toggle">' + (instExp ? '▾ 收合明細' : '▸ 展開明細') + '</span>' +
        '</div>' + (instExp ? detailTableHtml : '');
      }
      var fallbackTxt = il.breakdownText || il.rawSummary || il.rawValue || il.rawTitle || il.totalLotsText || "-";
      return '<div class="u6-metric-line" onclick="' + fnName + '(' + codeArg + ')">' +
        '<span class="u6-metric-label">三大法人' + instDateLabel + '</span>' +
        staleHtml +
        '<b class="' + lotsCls + '">' + esc(il.totalLotsText) + '</b>' +
        instTagsHtml +
        '<span class="u6-metric-toggle">' + (instExp ? '▾ 收合明細' : '▸ 展開明細') + '</span>' +
      '</div>' +
      (instExp && fallbackTxt ? '<div class="u6-metric-detail">' + esc(fallbackTxt) + '</div>' : '');
    }

    function renderIntelRevSectionHtml_(code, rl, revExp, toggleFnName) {
      if (!rl) return "";
      var fnName = toggleFnName || "toggleIntelRevDetail";
      var codeArg = esc(JSON.stringify(String(code)));
      var yoyCls = colorClass(rl.isUp, rl.isDown);
      var revTagsHtml = (rl.tags || []).map(function(t) {
        return '<span class="chip chip-third" style="font-size:10px">' + esc(t) + '</span>';
      }).join("");
      return '<div class="u6-metric-line" onclick="' + fnName + '(' + codeArg + ')">' +
        '<span class="u6-metric-label">' + esc(rl.monthKey ? (rl.monthKey + " 營收") : "月營收") + '</span>' +
        '<span>年增 <b class="' + yoyCls + '">' + esc(rl.yoyText) + '</b></span>' +
        revTagsHtml +
        '<span class="u6-metric-toggle">' + (revExp ? '▾ 收合' : '▸ 明細') + '</span>' +
      '</div>' +
      (revExp && rl.detailText ? '<div class="u6-metric-detail">' + esc(rl.detailText) + '</div>' : '');
    }

    function renderIntelNewsItemHtml_(n, opts) {
      if (!n || typeof n !== "object") return "";
      opts = opts || {};
      var showSummary = opts.showSummary !== false;
      var bType = n.badgeType || ((n.level === "官方" && !n.verify) ? "official" : (n.verify ? "verify" : "third"));
      var bLabel = n.badgeLabel || ((n.level === "官方" && !n.verify) ? "官方" : (n.verify ? "需查證" : "第三方"));
      var badgeHtml = bType === "official"
        ? '<span class="u6-badge-off">官方</span>'
        : '<span class="u6-badge-verify">' + esc(bLabel) + '</span>';
      var enBadge = isEnglishNewsTitle_(n.origTitle)
        ? '<span class="u6-badge-en">英文</span>'
        : '';
      var sDate = n.shortDate || (n.date ? (String(n.date).length >= 10 ? String(n.date).slice(5) : String(n.date)) : "");
      var oldDateBadge = (n.isToday === false && sDate)
        ? '<span class="chip" style="font-size:10px">' + esc(sDate) + '</span>'
        : '';
      var valBadge = n.value ? '<span class="u6-news-val">' + esc(n.value) + '</span>' : '';
      var origHtml = n.origTitle ? '<div class="u6-news-orig">原題：' + esc(n.origTitle) + '</div>' : '';
      var sumHtml = "";
      if (showSummary) {
        var nIdArg = esc(JSON.stringify(String(n.id || "")));
        var isExp = Boolean(n.id && expandedIntelNewsIds[n.id]);
        var sumFmt = formatIntelSummaryTwoLines_(n.summary, isExp, 76);
        if (sumFmt.displayText) {
          sumHtml = '<div class="u6-news-sum' + (sumFmt.isClamped ? ' clamped' : '') + '" onclick="toggleIntelNewsSummary(' + nIdArg + ')">' +
            esc(sumFmt.displayText) +
            (sumFmt.needsClamp ? ' <span class="u6-sum-toggle">' + (isExp ? '收合' : '展開') + '</span>' : '') +
          '</div>';
        }
      }
      var linkHtml = (n.url && String(n.url).toLowerCase().indexOf("https://") === 0)
        ? '<div class="intel-meta"><a href="' + esc(n.url) + '" target="_blank" rel="noopener noreferrer">' + esc(n.src || "來源") + ' ↗</a></div>'
        : (n.src ? '<div class="intel-meta"><span class="chip">' + esc(n.src) + '</span></div>' : '');
      return '<div class="u6-news-item">' +
        '<div class="u6-news-head">' + oldDateBadge + badgeHtml + enBadge + '<span class="u6-news-title">' + esc(n.title) + '</span>' + valBadge + '</div>' +
        origHtml + sumHtml + linkHtml +
      '</div>';
    }

    function renderHoldingIntelDetailHtml_(c, extraItems) {
      if (!c) return "";
      var instExp = Boolean(expandedIntelInstCodes[c.code]);
      var revExp = Boolean(expandedIntelRevCodes[c.code]);
      var instHtml = renderIntelInstSectionHtml_(c.code, c.instLine, instExp, "toggleHoldIntelInstDetail");
      var revHtml = renderIntelRevSectionHtml_(c.code, c.revLine, revExp, "toggleHoldIntelRevDetail");
      var newsHtml = "";
      if (c.newsItems && c.newsItems.length > 0) {
        newsHtml = '<div class="u6-news-list">' + c.newsItems.map(function(n) {
          return renderIntelNewsItemHtml_(n, { showSummary: false });
        }).join("") + '</div>';
      }
      var extraHtml = "";
      if (Array.isArray(extraItems) && extraItems.length > 0) {
        extraHtml = '<div class="d-intel-extra-list">' + extraItems.map(function(it) {
          var safeItUrl = (it.url && String(it.url).toLowerCase().indexOf("https://") === 0) ? String(it.url) : "";
          return '<div class="d-intel-item">📰 ' + esc(it.title) +
            (it.verify ? ' <span class="chip chip-verify">需查證</span>' : '') +
            (safeItUrl ? ' <a href="' + esc(safeItUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(it.src || "來源") + ' ↗</a>' : '') +
          '</div>';
        }).join("") + '</div>';
      }
      var podHtml = "";
      if (c.podItems && c.podItems.length > 0) {
        podHtml = '<div class="d-intel-pod-list">' + c.podItems.map(function(it) {
          var tcHtml = it.tc
            ? ' <span class="chip ' + (it.tc === "無時間碼" ? "chip-notc" : "chip-tc") + '">' + (it.tc === "無時間碼" ? "無時間碼" : "⏱ " + esc(it.tc)) + '</span>'
            : '';
          var verifyHtml = it.verify ? ' <span class="chip chip-verify">需查證</span>' : '';
          var urlHtml = (it.url && String(it.url).toLowerCase().indexOf("https://") === 0)
            ? ' <a href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">' + esc(it.src || "來源") + ' ↗</a>'
            : (it.src ? ' <span class="chip">' + esc(it.src) + '</span>' : '');
          return '<div class="d-intel-item">🎙 ' + esc(it.title) + tcHtml + verifyHtml + urlHtml + '</div>';
        }).join("") + '</div>';
      }
      var codeArg = esc(JSON.stringify(String(c.code)));
      var jumpHtml = '<div class="d-intel-jump" onclick="jumpToIntelStockCard(' + codeArg + ')">在情報頁查看 ›</div>';
      return '<div class="d-intel-list">' + instHtml + revHtml + newsHtml + extraHtml + podHtml + jumpHtml + '</div>';
    }

    function renderIntelStockCardHtml_(c) {
      var roleCls = c.role === "持股" ? "u6-role-hold" : (c.role === "觀察" ? "u6-role-watch" : "u6-role-other");
      var roleLabel = c.role === "持股" ? "持股" : (c.role === "觀察" ? "觀察" : "非持股");
      var themeChipsHtml = (c.themes || []).map(function(th) {
        var pCls = th.isConfirmed ? "" : " pending";
        return '<span class="u6-theme-chip' + pCls + '">🏷 ' + esc(th.displayText) + '</span>';
      }).join("");

      // 第一行：三大法人（與持股卡共用 renderIntelInstSectionHtml_）
      var instHtml = renderIntelInstSectionHtml_(c.code, c.instLine, Boolean(expandedIntelInstCodes[c.code]), "toggleIntelInstDetail");

      // 第二行：月營收（與持股卡共用 renderIntelRevSectionHtml_）
      var revHtml = renderIntelRevSectionHtml_(c.code, c.revLine, Boolean(expandedIntelRevCodes[c.code]), "toggleIntelRevDetail");

      // 下方：這檔股票的新聞列表（與持股卡共用 renderIntelNewsItemHtml_；情報頁顯示摘要 showSummary: true）
      var newsListHtml = "";
      if (c.newsItems && c.newsItems.length > 0) {
        newsListHtml = '<div class="u6-news-list">' + c.newsItems.map(function(n) {
          return renderIntelNewsItemHtml_(n, { showSummary: true });
        }).join("") + '</div>';
      }

      return '<div class="u6-stock-card" data-code="' + esc(c.code) + '">' +
        '<div class="u6-stock-head">' +
          '<span class="u6-stock-name">' + esc(c.name || c.code) + '</span>' +
          '<span class="u6-stock-code">' + esc(c.code) + '</span>' +
          '<span class="u6-role-chip ' + roleCls + '">' + esc(roleLabel) + '</span>' +
          themeChipsHtml +
        '</div>' +
        instHtml +
        revHtml +
        newsListHtml +
      '</div>';
    }

    function renderIntel(data) {
      var box = document.getElementById("intel-list");
      var head = document.getElementById("intel-head");
      var badge = document.getElementById("intel-badge");
      var allItems = intelItems(data);
      badge.innerText = allItems.length;
      badge.style.display = allItems.length ? "" : "none";
      if (!allItems.length) {
        head.innerHTML = "";
        box.innerHTML = '<div class="intel-empty">尚無情報資料</div>';
        return;
      }
      var parts = data.intel.parts || {};
      var partLine = ["台股", "消息摘要", "題材消息", "通知", "美股", "podcast", "籌碼財報"].filter(function(p) { return parts[p]; }).map(function(p) {
        return esc(p) + " " + esc(parts[p].date) + "（" + esc((parts[p].sessions || []).join("、")) + "）";
      }).join("　｜　");
      head.innerHTML = '<span>' + partLine + '</span><span>寫入 ' + esc(data.intel.writtenAt || "") + '</span>';

      // 3-3 & s30e §2：題材篩選器與同題材持股/觀察股對應（篩選清單只用 themes.confirmedThemes，不把歷史題材情報加回篩選按鈕）
      var themeObj = (data && data.themes) || {};
      var themeStocksMap = themeObj.themeStocks || {};
      var codeThemesMap = themeObj.codeThemes || {};
      var themeList = (themeObj.confirmedThemes || []).slice();
      if (selectedIntelTheme !== "ALL" && themeList.indexOf(selectedIntelTheme) === -1) {
        selectedIntelTheme = "ALL";
      }

      // U6-5 頂部篩選列：全部、有重訊、籌碼標籤、需查證（寫入 localStorage）
      var U6_FILTERS = [
        { key: "ALL",      label: "全部" },
        { key: "OFFICIAL", label: "有重訊" },
        { key: "CHIP_TAG", label: "籌碼標籤" },
        { key: "VERIFY",   label: "需查證" }
      ];
      var u6FilterBarHtml = '<div id="intel-u6-filter" class="u6-filter-bar">' +
        U6_FILTERS.map(function(f) {
          var active = selectedIntelU6Filter === f.key;
          return '<div class="sort-chip' + (active ? ' active' : '') + '" onclick="setIntelU6Filter(' + esc(JSON.stringify(f.key)) + ')">' + esc(f.label) + '</div>';
        }).join("") +
      '</div>';

      var themeFilterBarHtml = "";
      if (themeList.length > 0) {
        themeFilterBarHtml = '<div id="intel-theme-filter" style="display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 8px;">' +
          '<div class="range-chip' + (selectedIntelTheme === "ALL" ? ' active' : '') + '" onclick="setIntelThemeFilter(&quot;ALL&quot;)">全部題材</div>' +
          themeList.map(function(th) {
            var active = selectedIntelTheme === th;
            return '<div class="range-chip' + (active ? ' active' : '') + '" onclick="setIntelThemeFilter(' + esc(JSON.stringify(th)) + ')">🏷 ' + esc(th) + '</div>';
          }).join("") +
        '</div>';
      }

      var buildSameThemePeersHtml = function(themeName) {
        if (!themeName) return "";
        var peers = themeStocksMap[themeName] || [];
        if (!peers.length) return "";
        var holdArr = [], watchArr = [];
        peers.forEach(function(p) {
          if (!p || !p.code) return;
          var lbl = p.code + (p.name ? " " + p.name : "");
          if (p.role === "持股") holdArr.push(lbl);
          else if (p.role === "觀察") watchArr.push(lbl);
        });
        if (!holdArr.length && !watchArr.length) return "";
        var segs = [];
        if (holdArr.length) segs.push("持股：" + holdArr.join("、"));
        if (watchArr.length) segs.push("觀察：" + watchArr.join("、"));
        return '<div class="intel-theme-peers">🏷 同題材（' + esc(themeName) + '）｜' + esc(segs.join("　")) + '</div>';
      };

      // U6-6：評估【通知】項目是否已由同日同時段更晚寫入的消息摘要補跑解決
      var noticesList = evaluateIntelNoticesResolution_(allItems);
      var noticesHtml = "";
      if (noticesList.length > 0) {
        noticesHtml = '<div class="intel-sec">' + noticesList.map(function(nt) {
          var ntIdArg = esc(JSON.stringify(String(nt.id)));
          var userOpen = Boolean(expandedIntelNoticeIds[nt.id]);
          if (nt.resolved && !userOpen) {
            return '<div class="u6-notice-resolved" onclick="toggleIntelNoticeDetail(' + ntIdArg + ')">' +
              '<span class="u6-notice-ok-badge">' + esc(nt.badgeText) + '</span>' +
              '<span>' + esc(nt.title) + '</span>' +
              '<span class="u6-notice-toggle">▸ 展開</span>' +
            '</div>';
          }
          var clsName = nt.resolved ? "u6-notice-resolved" : "u6-notice-unresolved";
          return '<div class="' + clsName + '"' + (nt.resolved ? (' onclick="toggleIntelNoticeDetail(' + ntIdArg + ')"') : '') + '>' +
            '<div class="intel-title">' +
              (nt.resolved ? '<span class="u6-notice-ok-badge">' + esc(nt.badgeText) + '</span>' : '<span class="u6-badge-verify" style="margin-right:5px">系統通知</span>') +
              esc(nt.title) +
              (nt.resolved ? '<span class="u6-notice-toggle">▾ 收合</span>' : '') +
            '</div>' +
            (nt.value ? '<div class="intel-value">' + esc(nt.value) + '</div>' : '') +
            (nt.summary ? '<div class="intel-sum">' + esc(nt.summary) + '</div>' : '') +
          '</div>';
        }).join("") + '</div>';
      }

      // U6-1 ~ U6-5 & s17b #2：建立個股卡、產生今日焦點（只看台北今天）、套用題材與頂部篩選並排序分組
      var renderTodayKey = getTaipeiTodayDateKey_(data && data.today);
      var allStockCards = buildIntelStockCards_(data, renderTodayKey);
      var highlights = buildIntelHighlights_(allStockCards, renderTodayKey);
      var highlightsHtml = "";
      if (highlights.length > 0) {
        highlightsHtml = '<div class="u6-highlights-card">' +
          '<div class="u6-highlights-title">⚡ 今日焦點（最多 3 則）</div>' +
          highlights.map(function(hl) {
            return '<div class="u6-hl-row">' +
              '<span class="u6-hl-badge ' + esc(hl.type) + '">' + esc(hl.badge) + '</span>' +
              '<span>' + esc(hl.text) + '</span>' +
            '</div>';
          }).join("") +
        '</div>';
      }

      var themeFilteredCards = allStockCards.filter(function(c) {
        if (!selectedIntelTheme || selectedIntelTheme === "ALL") return true;
        if (Array.isArray(codeThemesMap[c.code]) && codeThemesMap[c.code].indexOf(selectedIntelTheme) !== -1) return true;
        return (c.themes || []).some(function(th) { return th.isConfirmed && th.name === selectedIntelTheme; });
      });
      var u6FilteredCards = filterIntelStockCards_(themeFilteredCards, selectedIntelU6Filter);
      var partitioned = sortAndPartitionIntelCards_(u6FilteredCards, renderTodayKey);

      var stockSecHtml = "";
      if (partitioned.activeCards.length > 0 || partitioned.otherCards.length > 0) {
        stockSecHtml += '<div class="intel-sec"><div class="intel-sec-title">個股情報卡<span class="intel-sec-note">合併三大法人、月營收與個股消息</span></div>';
        partitioned.activeCards.forEach(function(c) {
          stockSecHtml += renderIntelStockCardHtml_(c);
        });
        if (partitioned.otherCards.length > 0 && (selectedIntelU6Filter === "ALL" || !selectedIntelU6Filter)) {
          stockSecHtml += '<div class="u6-other-box">' +
            '<div class="u6-other-head" onclick="toggleIntelOtherStocks()">' +
              '<span>📁 其他 ' + partitioned.otherCards.length + ' 檔（今日無新聞與標籤）</span>' +
              '<span>' + (intelOtherStocksOpen ? '▾ 收合' : '▸ 展開') + '</span>' +
            '</div>' +
            (intelOtherStocksOpen
              ? '<div style="margin-top:8px">' + partitioned.otherCards.map(renderIntelStockCardHtml_).join("") + '</div>'
              : '') +
          '</div>';
        }
        stockSecHtml += '</div>';
      }

      // 外部研究與主題區塊（排在個股卡之後；s17b #2：「今日重點」只採用日期等於台北今天的項目，舊日期卡片標上日期）
      var matchItemTheme = function(it, targetTheme) {
        if (!targetTheme || targetTheme === "ALL") return true;
        if (it.cat === "題材" && String(it.name || it.theme || "").trim() === targetTheme) return true;
        if (it.code && Array.isArray(codeThemesMap[it.code]) && codeThemesMap[it.code].indexOf(targetTheme) !== -1) return true;
        return false;
      };
      var items = allItems.filter(function(it) { return matchItemTheme(it, selectedIntelTheme); });

      var extSecHtml = "";
      INTEL_SECTIONS.forEach(function(sec) {
        var list = [], seen = {};
        items.forEach(function(it) {
          if (it.cat !== sec.cat) return;
          var itDate = String(it.date || (it.part && parts[it.part] && parts[it.part].date) || "").trim();
          // s17b #2 & s17c：「今日重點」（摘要）只採用日期等於台北今天的項目（無日期或舊日期皆不採用）
          if (sec.cat === "摘要" && itDate !== renderTodayKey) return;
          var tStr = String(it.title || "").trim();
          // 【通知】與已有代號之待查證個股新聞已在上方顯示，不重複列入底部待查證區塊
          if (sec.cat === "待查證" && (tStr.indexOf("【通知】") === 0 || it.part === "通知" || it.code)) return;
          var k = it.title + "|" + it.summary + "|" + it.url;
          if (it.code && seen[k]) { seen[k].codes.push(it.code + " " + it.name); return; }
          var c = { it: it, codes: it.code ? [it.code + (it.name && it.cat !== "題材" ? " " + it.name : "")] : [] };
          if (it.code) seen[k] = c;
          list.push(c);
        });
        if (!list.length) return;
        extSecHtml += '<div class="intel-sec"><div class="intel-sec-title">' + esc(sec.title) + (sec.note ? '<span class="intel-sec-note">' + esc(sec.note) + '</span>' : '') + '</div>';
        list.forEach(function(c, idx) {
          var it = c.it;
          var itDate = String(it.date || (it.part && parts[it.part] && parts[it.part].date) || "").trim();
          var extDateLabel = itDate ? (itDate.length >= 10 ? itDate.slice(5) : itDate) : "日期未知";
          var oldExtDateBadge = (itDate !== renderTodayKey)
            ? '<span class="chip" style="font-size:10px;margin-right:4px">' + esc(extDateLabel) + '</span>'
            : '';
          var cls = it.level === "第三方" ? " third" : (it.level === "官方" ? " official" : "");
          var themeTag = it.cat === "題材" ? String(it.name || it.theme || "").trim() : "";
          var peersHtml = themeTag ? buildSameThemePeersHtml(themeTag) : "";
          var origHtml = it.origTitle ? '<div class="u6-news-orig">原題：' + esc(it.origTitle) + '</div>' : '';
          var extId = "ext_" + sec.cat + "_" + idx;
          var extIdArg = esc(JSON.stringify(extId));
          var isExp = Boolean(expandedIntelNewsIds[extId]);
          var sumFmt = formatIntelSummaryTwoLines_(it.summary || "", isExp, 76);
          extSecHtml += '<div class="intel-card' + cls + '">' +
            '<div class="intel-title">' +
              oldExtDateBadge +
              (themeTag ? '<span class="ic-code">🏷 ' + esc(themeTag) + '</span>' : '') +
              (c.codes.length === 1 ? '<span class="ic-code">' + esc(c.codes[0]) + '</span>' : '') +
              esc(it.title) +
              (c.codes.length > 1 ? '<div class="ic-codes">' + esc(c.codes.join("、")) + '</div>' : '') +
            '</div>' +
            origHtml +
            peersHtml +
            (it.value ? '<div class="intel-value">' + esc(it.value) + '</div>' : '') +
            (sumFmt.displayText ? '<div class="u6-news-sum' + (sumFmt.isClamped ? ' clamped' : '') + '" onclick="toggleIntelNewsSummary(' + extIdArg + ')">' + esc(sumFmt.displayText) + (sumFmt.needsClamp ? ' <span class="u6-sum-toggle">' + (isExp ? '收合' : '展開') + '</span>' : '') + '</div>' : '') +
            '<div class="intel-meta">' + intelMetaHtml(it) + '</div>' +
          '</div>';
        });
        extSecHtml += '</div>';
      });

      var topControlsHtml = highlightsHtml + u6FilterBarHtml + themeFilterBarHtml + noticesHtml;
      var bodyContentHtml = stockSecHtml + extSecHtml;
      box.innerHTML = topControlsHtml + (bodyContentHtml || '<div class="intel-empty">目前篩選條件下尚無情報資料</div>');
    }

    /* ★ 持股排序 (記住上次選擇) ★ */
    var SORT_OPTIONS = [
      { key: "cost",      label: "成本" },
      { key: "todayRate", label: "今日漲跌" },
      { key: "todayPnl",  label: "今日損益" },
      { key: "pnlRate",   label: "損益率" },
      { key: "weight",    label: "權重" },
      { key: "buyDate",   label: "購入日" }
    ];
    var sortKey = lsGet("APP_SORT_KEY", "cost");
    var sortDesc = lsGet("APP_SORT_DESC", "1") === "1";

    function setSort(key) {
      if (key === sortKey) sortDesc = !sortDesc;   // 再點一次切換升降冪
      else { sortKey = key; sortDesc = true; }
      lsSet("APP_SORT_KEY", sortKey);
      lsSet("APP_SORT_DESC", sortDesc ? "1" : "0");
      renderStocks(currentData);
    }

    function sortValue(s, key) {
      switch (key) {
        case "todayRate": return s.todayRateNum;
        case "todayPnl":  return s.todayPnlNum;
        case "pnlRate":   return s.pnlRateNum;
        case "weight":    return s.weightNum;
        case "buyDate":   return parseBuyDateSortNum_(s && s.lastBuyDate);
        default:          return typeof s.costNum === "number" ? s.costNum : (parseFloat(String(s.cost).replace(/[^0-9.-]/g, "")) || 0);
      }
    }

    function renderSortBar() {
      var html = "";
      SORT_OPTIONS.forEach(function(o) {
        var active = o.key === sortKey;
        html += '<div class="sort-chip' + (active ? " active" : "") + '" onclick="setSort(&quot;' + esc(o.key) + '&quot;)">' +
          esc(o.label) + (active ? (sortDesc ? " ↓" : " ↑") : "") + '</div>';
      });
      document.getElementById("sort-bar").innerHTML = html;
    }

    function colorClass(isUp, isDown) { return isUp ? "text-up" : (isDown ? "text-down" : "text-flat"); }

    /* ★ 合計頁「混合排序」：同一檔股票如果錢袋1、錢袋2都有持股，合併成一列計算 (股數/成本/
       市值/損益直接加總，均價、報酬率、今日損益率、權重則用合併後的數字重新算一次)，
       而不是像之前一樣同一檔股票在清單裡出現兩次。「分錢袋顯示」模式則維持原本各錢袋分開，
       不套用這個合併，所以這個函式只在 renderStocks 判斷為「合計 + 混合排序」時才會被呼叫。★ */
    function mergeStocksByCode_(stocks) {
      var groups = {}, order = [];
      stocks.forEach(function(s) {
        var key = s.code || s.name;
        if (!groups[key]) { groups[key] = []; order.push(key); }
        groups[key].push(s);
      });
      var merged = order.map(function(key) {
        var group = groups[key];
        if (group.length === 1) return group[0];
        var first = group[0];
        var sharesNum = 0, costNum = 0, marketValueNum = 0;
        var todayPnlNum = null, hasTodayPnl = false;
        var labels = [];
        var latestBuyDate = "";
        var latestBuyNum = null;
        group.forEach(function(s) {
          sharesNum += s.sharesNum || 0;
          costNum += s.costNum || 0;
          marketValueNum += (s.marketValueNum !== undefined && s.marketValueNum !== null) ? s.marketValueNum : s.costNum;
          if (s.todayPnlNum !== null && s.todayPnlNum !== undefined) { todayPnlNum = (todayPnlNum || 0) + s.todayPnlNum; hasTodayPnl = true; }
          if (s.pocketLabel && labels.indexOf(s.pocketLabel) === -1) labels.push(s.pocketLabel);
          var bNum = parseBuyDateSortNum_(s && s.lastBuyDate);
          if (bNum !== null && (latestBuyNum === null || bNum > latestBuyNum)) {
            latestBuyNum = bNum;
            latestBuyDate = String(s.lastBuyDate).trim();
          }
        });
        var pnlNum = marketValueNum - costNum;
        var pnlRateNum = costNum > 0 ? (pnlNum / costNum * 100) : null;
        var avgPriceNum = sharesNum > 0 ? (costNum / sharesNum) : 0;
        return Object.assign({}, first, {
          shares: sharesNum > 0 ? sharesNum.toLocaleString() : "-",
          sharesNum: sharesNum,
          cost: costNum > 0 ? costNum.toLocaleString() : "-",
          costNum: costNum,
          avgPrice: avgPriceNum > 0 ? avgPriceNum.toFixed(2) : "-",
          marketValueNum: marketValueNum,
          pnlFormatted: (pnlNum > 0 ? "+" : "") + Math.round(pnlNum).toLocaleString(),
          pnlRate: pnlRateNum === null ? "-" : ((pnlRateNum > 0 ? "+" : "") + pnlRateNum.toFixed(2) + "%"),
          pnlRateNum: pnlRateNum,
          isProfit: pnlNum > 0,
          isLoss: pnlNum < 0,
          todayPnlText: hasTodayPnl ? ((todayPnlNum > 0 ? "+" : "") + Math.round(todayPnlNum).toLocaleString()) : "-",
          todayPnlNum: hasTodayPnl ? todayPnlNum : null,
          isTodayUp: hasTodayPnl && todayPnlNum > 0,
          isTodayDown: hasTodayPnl && todayPnlNum < 0,
          lastBuyDate: latestBuyDate,
          pocket: "combined",
          pocketLabel: labels.join("+") // 例如「錢袋1+錢袋2」，提示這一列是合併後的數字
        });
      });
      // 權重改用「合併後清單」的市值總和重新計算，不能再沿用各錢袋自己的權重 (分母不一樣)
      var totalValue = merged.reduce(function(s, x) { return s + (x.marketValueNum || 0); }, 0);
      merged.forEach(function(s) {
        s.weightNum = totalValue > 0 ? (s.marketValueNum / totalValue * 100) : 0;
        s.weightText = s.weightNum.toFixed(1) + "%";
      });
      return merged;
    }

    function renderStocks(data) {
      renderSortBar();
      var sl = document.getElementById("stock-list");
      var sHtml = "";
      var isMixedCombined = data && data.pocket === "combined" && groupMode === "mixed";
      var baseStocks = isMixedCombined ? mergeStocksByCode_(data.stocks || []) : ((data && data.stocks) || []);
      var sortedStocks = baseStocks.slice().sort(function(a, b) {
        var va = sortValue(a, sortKey), vb = sortValue(b, sortKey);
        var na = (va === null || va === undefined || isNaN(va)), nb = (vb === null || vb === undefined || isNaN(vb));
        if (na && nb) return 0;
        if (na) return 1;   // 無資料一律排最後
        if (nb) return -1;
        return sortDesc ? vb - va : va - vb;
      });
      var intelMap = intelByCode(data);
      var maxWeight = 0;
      sortedStocks.forEach(function(s) { if (s.weightNum > maxWeight) maxWeight = s.weightNum; });

      var diagRoot = (data && data.diagnosis) || null;
      if (diagRoot && diagRoot.lastRunOk === false) {
        var failReasonTxt = diagRoot.lastRunReason || "體檢未完成";
        var shownDateTxt = diagRoot.dataDate || "先前";
        sHtml += '<div class="diag-run-fail-banner" style="margin-bottom:8px;padding:8px 10px;border-radius:8px;background:rgba(245,158,11,0.15);border:1px solid rgba(245,158,11,0.45);color:#fbbf24;font-size:12px;font-weight:600">⚠️ 今日體檢未完成（' + esc(failReasonTxt) + '），顯示的是 ' + esc(shownDateTxt) + ' 的資料</div>';
      }
      var holdingsTodayKey = getTaipeiTodayDateKey_(data && data.today);
      var intelCardMap = {};
      if (typeof buildIntelStockCards_ === "function" && data && data.intel && Array.isArray(data.intel.items) && data.intel.items.length > 0) {
        var builtCards = buildIntelStockCards_(data, holdingsTodayKey);
        if (Array.isArray(builtCards)) {
          builtCards.forEach(function(ic) {
            if (ic && ic.code) intelCardMap[ic.code] = ic;
          });
        }
      }

      sortedStocks.forEach(function(s) {
        var pnlTier = getPnlTier(s.pnlRate);
        var rtTxtClass = s.isUp ? "rt-text-up" : (s.isDown ? "rt-text-down" : "rt-text-flat");
        var tClass = colorClass(s.isTodayUp, s.isTodayDown);
        var wPct = maxWeight > 0 ? Math.max(2, s.weightNum / maxWeight * 100) : 0;
        var buyDateLabel = formatLastBuyDateLabel_(s.lastBuyDate, holdingsTodayKey);
        var buyDateHtml = buyDateLabel
          ? '<span class="d-sub-group"><span class="d-dot">•</span><span class="d-sub-item d-buy-date">' + esc(buyDateLabel) + '</span></span>'
          : '';
        var normSCode = String(s.code === undefined || s.code === null ? "" : s.code).replace(/^'/, "").trim().toUpperCase();
        var ic = intelCardMap[normSCode] || intelCardMap[s.code] || null;
        var im = intelMap[s.code] || intelMap[normSCode] || null;
        var iBadge = "", iList = "";
        var codeArg = esc(JSON.stringify(String(s.code)));
        if (ic) {
          var CARD_COVERED_CATS = { "三大法人": 1, "月營收": 1, "個股": 1, "待查證": 1, "股癌": 1, "交叉比對": 1 };
          var extraItems = [];
          if (im && Array.isArray(im.items)) {
            im.items.forEach(function(it) {
              if (!it || typeof it !== "object") return;
              var tStr = String(it.title || "").trim();
              if (tStr.indexOf("【通知】") === 0 || it.part === "通知") return;
              var catStr = String(it.cat || "").trim();
              if (CARD_COVERED_CATS[catStr]) return;
              extraItems.push(it);
            });
          }
          var icNewsCount = (Array.isArray(ic.newsItems) ? ic.newsItems.length : 0) + extraItems.length;
          var icPodCount = Array.isArray(ic.podItems) ? ic.podItems.length : 0;
          var icHasChip = Boolean(ic.instLine || ic.revLine || ic.instItem || ic.revItem);
          if (icNewsCount > 0) {
            iBadge += '<span class="d-intel-badge" onclick="toggleIntelCode(' + codeArg + ')">📰 ' + icNewsCount + '</span>';
          } else if (icHasChip) {
            iBadge += '<span class="d-intel-badge" onclick="toggleIntelCode(' + codeArg + ')">📊 籌碼</span>';
          }
          if (icPodCount > 0) {
            iBadge += '<span class="d-intel-badge pod" onclick="toggleIntelCode(' + codeArg + ')">🎙 ' + icPodCount + '</span>';
          }
          if ((icNewsCount > 0 || icHasChip || icPodCount > 0) && openIntelCodes[s.code]) {
            iList = renderHoldingIntelDetailHtml_(ic, extraItems);
          }
        } else if (im) {
          var fallbackItems = (im.items || []).filter(function(it) {
            if (!it || typeof it !== "object") return false;
            var tStr = String(it.title || "").trim();
            return tStr.indexOf("【通知】") !== 0 && it.part !== "通知";
          });
          var fbNews = 0, fbPod = 0;
          fallbackItems.forEach(function(it) {
            if (it.cat === "股癌" || it.cat === "交叉比對") fbPod++;
            else fbNews++;
          });
          if (fbNews) iBadge += '<span class="d-intel-badge" onclick="toggleIntelCode(' + codeArg + ')">📰 ' + fbNews + '</span>';
          if (fbPod) iBadge += '<span class="d-intel-badge pod" onclick="toggleIntelCode(' + codeArg + ')">🎙 ' + fbPod + '</span>';
          if ((fbNews || fbPod) && openIntelCodes[s.code]) {
            iList = '<div class="d-intel-list">' + fallbackItems.map(function(it) {
              var safeItUrl = (it.url && String(it.url).toLowerCase().indexOf("https://") === 0) ? String(it.url) : "";
              return '<div class="d-intel-item">' + (it.cat === "股癌" || it.cat === "交叉比對" ? "🎙 " : "📰 ") + esc(it.title) +
                (it.verify ? ' <span class="chip chip-verify">需查證</span>' : '') +
                (safeItUrl ? ' <a href="' + esc(safeItUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(it.src || "來源") + ' ↗</a>' : '') + '</div>';
            }).join("") + '</div>';
          }
        }
        var vwapRel = s.vwapRelation || ((s.priceNum > 0 && s.vwap > 0) ? (s.priceNum > s.vwap ? "上" : (s.priceNum < s.vwap ? "下" : "平")) : null);
        var vwapCls = vwapRel === "上" ? "text-up" : (vwapRel === "下" ? "text-down" : "text-flat");
        var outerCls = (s.outerRatioNum !== null && s.outerRatioNum !== undefined)
          ? (s.outerRatioNum >= 55 ? "text-up" : (s.outerRatioNum <= 45 ? "text-down" : "text-flat"))
          : "text-flat";
        var intradayParts = [];
        if (vwapRel) {
          intradayParts.push('<span class="d-sub-item">VWAP <b class="' + vwapCls + '">' + esc(s.vwap ? s.vwap.toFixed(2) + "(" + vwapRel + ")" : vwapRel) + '</b></span>');
        }
        if (s.outerRatio && s.outerRatio !== "-") {
          intradayParts.push('<span class="d-sub-item">外盤 <b class="' + outerCls + '">' + esc(s.outerRatio) + '</b></span>');
        }
        var intradayHtml = intradayParts.length
          ? '<span class="d-intraday-meta" style="display:inline-flex;align-items:center;gap:5px">' + intradayParts.join('<span class="d-dot">•</span>') + '</span>'
          : '';
        var diagMap = (data && data.diagnosis && data.diagnosis.holdings) || {};
        var dg = diagMap[s.code] || null;
        var diagKey = "hold_" + (s.pocket || (data && data.pocket) || "1") + "_" + s.code;
        var diagHtml = buildHoldingDiagHtml_(dg, diagKey, {
          name: s.name || s.code,
          code: s.code,
          pocketLabel: (data && data.pocket === "combined" && s.pocketLabel) ? s.pocketLabel : ""
        });
        var ndHold = (dg && dg.nextDay) || null;
        var exitObj = (ndHold && ndHold.nearestExit) || null;
        var holdAtrVal = (ndHold && ndHold.atrRange && ndHold.atrRange.atr14 !== undefined && ndHold.atrRange.atr14 !== null)
          ? ndHold.atrRange.atr14
          : (dg && dg.atr14 !== undefined ? dg.atr14 : null);
        var holdDataDate = (dg && (dg.date || dg.dataDate)) || (data && data.diagnosis && data.diagnosis.dataDate) || "";
        var exitChipHtml = (dg && exitObj)
          ? priceLevelChip_("exit", s.price !== undefined && s.price !== null && s.price !== "-" ? s.price : s.priceNum, exitObj, holdAtrVal, {
              dataDate: holdDataDate,
              today: data && data.today,
              now: data && data.now,
              isTradingHours: data && data.isTradingHours
            })
          : "";
        sHtml += '<div class="dense-stock-card">' +
          '<div class="d-row-main">' +
            '<div class="d-info-left">' +
              '<span class="d-stock-name">' + esc(s.name) + '</span>' +
              '<span class="d-stock-code">' + esc(s.code) + '</span>' + riskChip_(data, s.code) +
              (data && data.pocket === "combined" && s.pocketLabel ? '<span class="d-stock-code d-pocket-chip">' + esc(s.pocketLabel) + '</span>' : '') + iBadge +
            '</div>' +
            '<div class="d-pnl-right">' +
              '<span class="d-pnl-amount ' + pnlTier.textClass + '">' + esc(s.pnlFormatted) + '</span>' +
              '<span class="d-pnl-badge ' + pnlTier.badgeClass + '">' + esc(s.pnlRate) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="d-row-sub">' +
            '<div class="d-sub-left">' +
              '<span class="d-sub-item">庫存 <b>' + esc(s.shares) + '</b></span>' +
              '<span class="d-sub-group"><span class="d-dot">•</span><span class="d-sub-item">均價 <b>' + esc(s.avgPrice) + '</b></span></span>' +
              '<span class="d-sub-group"><span class="d-dot">•</span><span class="d-sub-item">成本 <b>' + esc(s.cost) + '</b></span></span>' +
              buyDateHtml +
            '</div>' +
            '<div class="d-sub-rt">' +
              '<span>現價 <span class="d-rt-price' + (s.isLimitUp ? ' limit-up-price' : (s.isLimitDown ? ' limit-down-price' : '')) + '">' + esc(s.price) + '</span></span>' +
              '<span class="d-rt-rate ' + rtTxtClass + '">(' + esc(s.rateText) + ')</span>' +
              exitChipHtml +
              (s.trend && s.trend.length > 1 ? '<span class="mini-spark">' + renderSparkline(s.trend, s.refPrice, s.isUp, s.isDown) + '</span>' : '') +
            '</div>' +
          '</div>' +
          '<div class="d-row-today">' +
            '<span class="d-today">今日損益 <b class="' + tClass + '">' + esc(s.todayPnlText || "-") + '</b></span>' +
            intradayHtml +
            '<span class="d-weight">權重 <span class="d-weight-bar"><span class="d-weight-fill" style="display:block;width:' + wPct.toFixed(0) + '%"></span></span><b>' + esc(s.weightText || "-") + '</b></span>' +
          '</div>' + diagHtml + iList +
        '</div>';
      });
      sl.innerHTML = sHtml || '<div class="empty-box">試算表「持股」目前沒有資料</div>';
      applyGrouping_(data);
      renderTreemap_(data);
      renderAlerts_(data);
      renderRisk_(data);
    }

    /* ★ 階段 2 & 2-7 & 階段 U (U1~U3) & s27：持股卡體檢摘要、明日關鍵價彈窗與觀察清單頁籤渲染 ★ */
    function buildHoldingDiagHtml_(dg, scopeKey, meta) {
      if (!dg) return "";
      var dKey = String(scopeKey || ("dg_" + (dg.scopeType || "hold") + "_" + (dg.code || "")));
      var mName = (meta && meta.name) || dg.name || dg.code || "";
      var mCode = (meta && meta.code) || dg.code || "";
      var mPocket = (meta && meta.pocketLabel) || "";
      var modalTitle = (mName || mCode) + (mCode ? ("（" + mCode + "）") : "") + (mPocket ? ("・" + mPocket) : "");

      var badges = [];
      // U1：立（正向）用 🔴 紅、破（負向）用 🟢 綠；文字色維持紅立綠破
      if (dg.standStatus && dg.standStatus !== "無") {
        badges.push('<span class="chip chip-off" style="color:#ef4444;border-color:rgba(239,68,68,0.4)">🔴 ' + esc(dg.standStatus) + '</span>');
      }
      if (dg.breakStatus && dg.breakStatus !== "無") {
        badges.push('<span class="chip chip-verify" style="color:#22c55e;border-color:rgba(34,197,94,0.4)">🟢 ' + esc(dg.breakStatus) + '</span>');
      }
      if (!badges.length) {
        badges.push('<span class="chip">⚪ 無立破訊號</span>');
      }
      // U3：「★ 強於大盤」精簡標籤與立破燈號同一排；RS 5日/20日數字移到細項彈窗
      if (dg.rsText && dg.rsText.indexOf("★") !== -1) {
        badges.push('<span class="chip text-up" style="color:#ef4444;border-color:rgba(239,68,68,0.4)">★ 強於大盤</span>');
      }
      var isStaleRow = dg.barSource === "資料未更新" || dg.barSource === "資料過期" || (dg.updatedAt && String(dg.updatedAt).indexOf("資料過期") !== -1);
      var divDetailLines = [];
      if (!isStaleRow && Array.isArray(dg.divergenceActive) && dg.divergenceActive.length > 0) {
        dg.divergenceActive.forEach(function(dv) {
          if (!dv || typeof dv !== "object" || (dv.side !== "底" && dv.side !== "頂")) return;
          if (!Array.isArray(dv.reasons) || !dv.reasons.length) return;
          var rParts = [];
          for (var ri = 0; ri < dv.reasons.length; ri++) {
            var rItem = dv.reasons[ri];
            if (rItem !== "KD" && rItem !== "OSC") return;
            if (rParts.indexOf(rItem) === -1) rParts.push(rItem);
          }
          if (!rParts.length) return;
          var orderedR = [];
          if (rParts.indexOf("KD") !== -1) orderedR.push("KD");
          if (rParts.indexOf("OSC") !== -1) orderedR.push("OSC");
          var pPriceN = Number(dv.pivotPrice);
          var ageN = Number(dv.ageDays);
          var atrDistN = Number(dv.atrDist);
          if (!isFinite(pPriceN) || pPriceN <= 0 || !isFinite(ageN) || ageN < 0 || !isFinite(atrDistN) || atrDistN < 0) return;
          var isDbl = Boolean(dv.double) || (orderedR.indexOf("KD") !== -1 && orderedR.indexOf("OSC") !== -1);
          var divTypeLabel = dv.side + "背離 " + (isDbl ? "KD+OSC 雙重" : orderedR.join("+"));
          badges.push('<span class="chip" style="color:#94a3b8;border-color:rgba(148,163,184,0.35)">' + esc("參考｜" + divTypeLabel) + '</span>');
          var rawPDate = String(dv.pivotDate || "");
          var mPDate = rawPDate.match(/^\\d{4}[\\/\\-](\\d{2})[\\/\\-](\\d{2})$/);
          var shortPDate = mPDate ? (mPDate[1] + "/" + mPDate[2]) : rawPDate;
          var pivotLabel = dv.side === "底" ? "波段低" : "波段高";
          var detailStr = divTypeLabel + "｜" + pivotLabel + " " + shortPDate + " " + pPriceN.toFixed(2) + "｜確認後第 " + Math.round(ageN) + " 日｜距波段點 " + atrDistN.toFixed(2) + " ATR";
          divDetailLines.push('<div>📐 背離（參考）：' + esc(detailStr) + '</div>');
        });
        if (divDetailLines.length > 0) {
          divDetailLines.push('<div>回測期間看不出穩定預測力，不列入立破分級</div>');
        }
      }
      if (dg.defensePriceText && dg.defensePriceText !== "-") {
        badges.push('<span class="d-sub-item">防守 <b>' + esc(dg.defensePriceText) + '</b>（距 <b>' + esc(dg.defenseDistText || "-") + '</b>）</span>');
      }
      // s28：卡片燈號列不再輸出「明日 出場／入場」（改由現價／收盤價旁標籤顯示，完整內容留在細項視窗）
      var nd = dg.nextDay || null;
      if (dg.barSource === "盤中報價補值" && !isStaleRow) {
        badges.push('<span class="d-sub-item" style="color:#60a5fa">📌 盤中報價補值</span>');
      } else if (isStaleRow) {
        badges.push('<span class="d-sub-item" style="color:#f59e0b">⚠️ 資料未更新</span>');
      }

      // s27：成立原因、RS 5日/20日完整數字、有效背離參考細項、明日關鍵價細項皆放進彈出視窗
      var rsDetailTxt = (dg.rsText && dg.rsText !== "-") ? dg.rsText : "不可用";
      var detailLines = [];
      detailLines.push('<div>📌 成立原因：' + esc(dg.signalReasons || "無特殊訊號") + '</div>');
      detailLines.push('<div>📊 相對強弱 RS：' + esc(rsDetailTxt) + '</div>');
      if (divDetailLines.length > 0) {
        divDetailLines.forEach(function(dl) { detailLines.push(dl); });
      }
      if (nd) {
        detailLines.push('<div class="dd-sec-head">🎯 明日關鍵價（' + esc(nd.conditionNote || "條件價格，假設明日收盤之觸發條件，非預測") + '）</div>');
        if (nd.nearestExit && nd.nearestExit.text) {
          detailLines.push('<div>・最近出場價：' + esc(nd.nearestExit.text) + '</div>');
        }
        if (nd.nearestEntry && nd.nearestEntry.text) {
          detailLines.push('<div>・最近入場價：' + esc(nd.nearestEntry.text) + '</div>');
        }
        if (dg.defensePriceText && dg.defensePriceText !== "-") {
          detailLines.push('<div>・防守價：' + esc(dg.defensePriceText) + '（距 ' + esc(dg.defenseDistText || "-") + '）</div>');
        }
        if (nd.breakMa && nd.breakMa.text) detailLines.push('<div>・破線價：' + esc(nd.breakMa.text) + '</div>');
        if (nd.standMa && nd.standMa.text) detailLines.push('<div>・立線價：' + esc(nd.standMa.text) + '</div>');
        if (nd.breakVolLow && nd.breakVolLow.text) detailLines.push('<div>・破量低價：' + esc(nd.breakVolLow.text) + '</div>');
        if (nd.breakPivotLow && nd.breakPivotLow.text) detailLines.push('<div>・破前低價：' + esc(nd.breakPivotLow.text) + '</div>');
        if (nd.standMomentum && nd.standMomentum.text) detailLines.push('<div>・立勢價：' + esc(nd.standMomentum.text) + '</div>');
        if (nd.standVolText) detailLines.push('<div>・立勢需要的量：' + esc(nd.standVolText) + '（僅適用立勢條件）</div>');
        if (nd.atrRange && nd.atrRange.text) detailLines.push('<div>・震盪區間：' + esc(nd.atrRange.text) + '</div>');
      }

      var entryObj = { key: dKey, title: modalTitle, html: detailLines.join("") };
      var diagIdx;
      if (Object.prototype.hasOwnProperty.call(diagKeyToIdx_, dKey)) {
        diagIdx = diagKeyToIdx_[dKey];
        diagDetailsList_[diagIdx] = entryObj;
      } else {
        diagIdx = diagDetailsList_.length;
        diagKeyToIdx_[dKey] = diagIdx;
        diagDetailsList_.push(entryObj);
      }
      diagDetailsMap_[dKey] = entryObj;

      badges.push(
        '<button type="button" class="diag-detail-btn" data-diag-key="' + esc(dKey) + '" onclick="showDiagDetail(' + diagIdx + ')">細項</button>'
      );

      return '<div class="d-diag-row">' + badges.join("") + '</div>';
    }

    function renderWatchlist(data) {
      var box = document.getElementById("watch-list");
      var head = document.getElementById("watch-head");
      var badge = document.getElementById("watch-badge");
      if (!box) return;
      var list = (data && data.watchlist) || [];
      var diagMap = (data && data.diagnosis && data.diagnosis.watchlist) || {};
      var updatedAt = (data && data.diagnosis && data.diagnosis.updatedAt) || "";
      var syncTime = String((data && data.updateTime) || "").trim();
      var syncPart = syncTime ? ("清單同步 " + esc(syncTime)) : "";
      var diagPart = updatedAt ? ("體檢更新 " + esc(updatedAt)) : "尚無體檢快取";
      var rightMeta = syncPart ? (syncPart + "｜" + diagPart) : diagPart;
      if (badge) {
        badge.innerText = list.length;
        badge.style.display = list.length ? "" : "none";
      }
      if (head) {
        head.innerHTML = list.length
          ? '<span>啟用觀察股共 ' + list.length + ' 檔</span><span>' + rightMeta + '</span>'
          : (syncPart ? '<span>' + rightMeta + '</span>' : '');
      }
      if (!list.length) {
        box.innerHTML = '<div class="empty-box">👀 試算表「觀察清單」目前尚無啟用（Y）的觀察股</div>';
        return;
      }
      var holdPriceByCode = {};
      if (data && Array.isArray(data.stocks)) {
        data.stocks.forEach(function(hs) {
          if (!hs || !hs.code || Object.prototype.hasOwnProperty.call(holdPriceByCode, hs.code)) return;
          var hpRaw = (hs.price !== undefined && hs.price !== null && hs.price !== "-") ? hs.price : hs.priceNum;
          var hpNum = parseFloat(String(hpRaw === undefined || hpRaw === null ? "" : hpRaw).replace(/,/g, ""));
          if (!isNaN(hpNum) && hpNum > 0) {
            holdPriceByCode[hs.code] = hpRaw;
          }
        });
      }
      var html = "";
      list.forEach(function(w) {
        var dg = diagMap[w.code] || null;
        var closeNum = (dg && typeof dg.close === "number" && dg.close > 0) ? dg.close : parseFloat(String((dg && dg.close) || "").replace(/,/g, ""));
        var closeTxt = (!isNaN(closeNum) && closeNum > 0) ? dg.close : "-";
        var chgTxt = dg && dg.chgPct ? dg.chgPct : "-";
        var hasHoldRealtime = Object.prototype.hasOwnProperty.call(holdPriceByCode, w.code);
        var watchPriceForLevel = hasHoldRealtime ? holdPriceByCode[w.code] : (dg ? dg.close : null);
        var ndWatch = (dg && dg.nextDay) || null;
        var entryObj = (ndWatch && ndWatch.nearestEntry) || null;
        var watchAtrVal = (ndWatch && ndWatch.atrRange && ndWatch.atrRange.atr14 !== undefined && ndWatch.atrRange.atr14 !== null)
          ? ndWatch.atrRange.atr14
          : (dg && dg.atr14 !== undefined ? dg.atr14 : null);
        var watchDataDate = (dg && (dg.date || dg.dataDate)) || (data && data.diagnosis && data.diagnosis.dataDate) || "";
        var hasVolCond = Boolean(
          entryObj && (
            entryObj.requiresMomentumVol === true ||
            (entryObj.requiresMomentumVol === undefined && (
              (entryObj.volRequired !== undefined && entryObj.volRequired !== null && Number(entryObj.volRequired) > 0) ||
              (entryObj.reason && String(entryObj.reason).indexOf("立勢") !== -1) ||
              (entryObj.volNote && String(entryObj.volNote).indexOf("需量") !== -1)
            ))
          )
        );
        var entryChipHtml = (dg && entryObj)
          ? priceLevelChip_("entry", watchPriceForLevel, entryObj, watchAtrVal, {
              hasVolCondition: hasVolCond,
              isClosePrice: !hasHoldRealtime,
              dataDate: watchDataDate,
              today: data && data.today,
              now: data && data.now,
              isTradingHours: data && data.isTradingHours
            })
          : "";
        var priceColHtml = dg
          ? '<span style="font-size:12px;font-weight:700">收盤 ' + esc(closeTxt) + ' (' + esc(chgTxt) + ')</span>' + entryChipHtml
          : '<span class="watch-no-diag" style="font-size:11px;color:#94a3b8;font-weight:500">尚未體檢（15 點後更新）</span>';
        var entryNum = (w.entryPrice !== null && w.entryPrice !== undefined && w.entryPrice !== "") ? parseFloat(String(w.entryPrice).replace(/,/g, "")) : NaN;
        var entryTxt = (!isNaN(entryNum) && entryNum > 0) ? w.entryPrice : "-";
        var entryDiffHtml = "";
        if (!isNaN(entryNum) && entryNum > 0 && !isNaN(closeNum) && closeNum > 0) {
          var eDiff = closeNum - entryNum;
          var eDiffPct = (eDiff / entryNum) * 100;
          var eDiffTxt = (eDiff > 0 ? "+" : "") + eDiff.toFixed(2) + " (" + (eDiffPct > 0 ? "+" : "") + eDiffPct.toFixed(2) + "%)";
          entryDiffHtml = '<span class="d-sub-group"><span class="d-dot">•</span><span class="d-sub-item">距預計進場價 <b class="' + colorClass(eDiff > 0, eDiff < 0) + '">' + esc(eDiffTxt) + '</b></span></span>';
        } else {
          entryDiffHtml = '<span class="d-sub-group"><span class="d-dot">•</span><span class="d-sub-item">距預計進場價 <b>不可用</b></span></span>';
        }
        var diagSummary = buildHoldingDiagHtml_(dg, "watch_" + w.code, {
          name: w.name || w.code,
          code: w.code
        });
        var extraMeta = [];
        if (dg && dg.maAlignment) extraMeta.push("均線 " + dg.maAlignment);
        if (dg && dg.pvPatterns && dg.pvPatterns !== "-") extraMeta.push("型態 " + dg.pvPatterns);
        if (dg && dg.divergence && String(dg.divergence).indexOf("KD高檔鈍化") !== -1) extraMeta.push("KD高檔鈍化(強勢)");
        html += '<div class="dense-stock-card">' +
          '<div class="d-row-main">' +
            '<div class="d-info-left">' +
              '<span class="d-stock-name">' + esc(w.name || w.code) + '</span>' +
              '<span class="d-stock-code">' + esc(w.code) + '</span>' +
              (w.theme ? '<span class="chip">' + esc(w.theme) + '</span>' : '') +
            '</div>' +
            '<div class="d-pnl-right">' +
              priceColHtml +
            '</div>' +
          '</div>' +
          '<div class="d-row-sub">' +
            '<div class="d-sub-left">' +
              '<span class="d-sub-item">預計進場價 <b>' + esc(entryTxt) + '</b></span>' +
              entryDiffHtml +
              (w.addedDate ? '<span class="d-sub-group"><span class="d-dot">•</span><span class="d-sub-item">加入 ' + esc(w.addedDate) + '</span></span>' : '') +
            '</div>' +
          '</div>' +
          (w.reason ? '<div class="watch-reason">📌 理由：' + esc(w.reason) + (w.note ? '（' + esc(w.note) + '）' : '') + '</div>' : '') +
          (extraMeta.length ? '<div class="watch-extra-meta">' + esc(extraMeta.join(" ｜ ")) + '</div>' : '') +
          diagSummary +
        '</div>';
      });
      box.innerHTML = html;
    }

    /* ★ 注意/處置風險提示：後端 (注意處置狀態) 已算好，網頁只負責顯示。data.alerts 為 null 代表功能尚未啟用，什麼都不顯示 ★ */
    function riskInfo_(data, code) {
      var a = data && data.alerts;
      return (a && a.items && a.items[String(code)]) || null;
    }
    function shortAlertMd_(dStr) {
      var s = String(dStr || "").trim();
      var m = s.match(/^(?:\\d{4}[\\/\\-])?(\\d{2})[\\/\\-](\\d{2})$/);
      return m ? (m[1] + "/" + m[2]) : "";
    }
    function riskChip_(data, code) {
      var r = riskInfo_(data, code);
      if (!r) return "";
      var icon = r.level === "disposed" ? "⛔ " : (r.level === "high" ? "⚠️ " : "");
      var labelTxt = r.label || "";
      if (r.level === "high") {
        var minNeed = null;
        var p = r.tl && r.tl.p;
        if (p) {
          ["c1", "c5", "w10", "w30"].forEach(function(k) {
            var v = p[k];
            if (!v || !(Number(v[0]) > 0) || !(Number(v[1]) > 0)) return;
            var need = Number(v[1]) - Number(v[0]);
            if (minNeed === null || need < minNeed) minNeed = need;
          });
        }
        if (minNeed !== null) {
          labelTxt = minNeed >= 1 ? ("高風險・再" + minNeed + "天") : "已達處置門檻";
        } else {
          labelTxt = r.label || "高風險";
        }
      } else if (r.level === "disposed") {
        if (r.label === "即將處置") {
          var stMd = shortAlertMd_(r.start);
          labelTxt = "即將處置" + (stMd ? (" " + stMd + "起") : "");
        } else if (r.label === "處置中") {
          var edMd = shortAlertMd_(r.end);
          labelTxt = "處置中" + (edMd ? (" 至" + edMd) : "");
        }
      }
      return '<span class="rk-chip rk-c-' + esc(r.level) + '">' + icon + esc(labelTxt) + '</span>';
    }
    var riskOpen_ = false;   /* 預設摺疊；使用者展開後，自動更新重繪時維持展開 */
    function toggleRisk_() {
      riskOpen_ = !riskOpen_;
      renderRisk_(typeof currentData !== "undefined" ? currentData : null);
    }
    var riskPick_ = {};   /* code -> 目前點選的日期 (yyyy/MM/dd)，重繪時保留 */
    function riskPickDay_(code, day) {
      riskPick_[code] = (riskPick_[code] === day) ? "" : day;
      renderRisk_(typeof currentData !== "undefined" ? currentData : null);
    }
    function riskBars_(tl) {
      var defs = [["c1", "連續3日(第1款)"], ["c5", "連續5日"], ["w10", "10日內"], ["w30", "30日內"]];
      var out = '', min = null;
      defs.forEach(function(d) {
        var v = tl.p && tl.p[d[0]]; if (!v || !v[1]) return;
        var need = Math.max(v[1] - v[0], 0);
        if (min === null || need < min) min = need;
        var pct = Math.min(100, Math.round(v[0] * 100 / v[1]));
        out += '<div class="rk-bar"><span class="rk-bl">' + d[1] + '</span>' +
          '<span class="rk-bt"><span class="rk-bf' + (pct >= 100 ? ' full' : (pct >= 66 ? ' hot' : '')) + '" style="width:' + pct + '%"></span></span>' +
          '<span class="rk-bn">' + esc(v[0]) + '/' + esc(v[1]) + '</span></div>';
      });
      if (min !== null) out = '<div class="rk-min">' + (min === 0 ? '已達處置門檻' : '距處置最少再 ' + min + ' 次') +
        (tl.r ? '　·　' + esc(tl.r) + ' 公布處置後重新累計' : '') + '</div>' + out;
      return out;
    }
    function riskStrip_(code, tl) {
      var days = tl.d || [], ev = tl.e || {}, x = tl.x || [], sel = riskPick_[code] || "";
      var cells = '';
      days.forEach(function(d) {
        var e = ev[d], cls = 'rk-cell';
        if (e) cls += ' s' + e.s;
        var inX = x.some(function(r) { return d >= r[0] && d <= r[1]; });
        if (inX) cls += ' inx';
        if (d === sel) cls += ' sel';
        cells += '<span class="' + cls + '" title="' + esc(d.slice(5)) + '" data-c="' + esc(code) + '" data-d="' + esc(d) + '" onclick="riskPickDay_(this.dataset.c,this.dataset.d)"></span>';
      });
      var legend = '<div class="rk-legend"><i class="rk-cell s1"></i>第1款 <i class="rk-cell s2"></i>第2~8款 <i class="rk-cell sx"></i>第9款後 <i class="rk-cell su"></i>已處置歸零 <i class="rk-cell inx"></i>處置期間</div>';
      var detail = '';
      if (sel && ev[sel]) {
        var e2 = ev[sel];
        var st = { "1": "計入", "2": "計入", "x": "不計入(第9款以後)", "u": "不計入(處置前已歸零)" }[e2.s] || "";
        detail = '<div class="rk-detail"><b>' + esc(sel.slice(5)) + '</b>　' + esc(e2.t) + '　<span class="rk-sub">' + st + '</span>' +
          '<details><summary>看原文</summary><div class="rk-raw">' + esc(e2.n || "") + '</div></details></div>';
      } else if (sel) {
        detail = '<div class="rk-detail"><b>' + esc(sel.slice(5)) + '</b>　當天未被注意</div>';
      }
      return '<div class="rk-strip">' + cells + '</div><div class="rk-axis"><span>' + esc((days[0] || "").slice(5)) + '</span><span>' + esc((days[days.length - 1] || "").slice(5)) + '</span></div>' + legend + detail;
    }
    function renderRisk_(data) {
      var card = document.getElementById("risk-card");
      if (!card) return;
      var a = data && data.alerts;
      if (!a) { card.style.display = "none"; card.innerHTML = ""; return; }
      var order = { disposed: 0, high: 1, watch: 2 };
      var codes = Object.keys(a.items || {}).sort(function(x, y) { return order[a.items[x].level] - order[a.items[y].level]; });
      var sum = a.summary || {};
      var h;
      if (!codes.length) {
        h = '<div class="rk-head"><span>🚨 注意 / 處置風險</span><span class="rk-ok">✅ 持股目前沒有被注意或處置</span></div>' +
            '<div class="rk-note">資料日期 ' + esc(a.asOf || "") + '</div>';
        card.innerHTML = h;
        card.style.display = "block";
        return;
      }
      var chips = '';
      if (sum.disposed) chips += '<span class="rk-chip rk-c-disposed">⛔ 處置 ' + esc(sum.disposed) + '</span>';
      if (sum.high) chips += '<span class="rk-chip rk-c-high">⚠️ 高風險 ' + esc(sum.high) + '</span>';
      if (sum.watch) chips += '<span class="rk-chip rk-c-watch">近期被注意 ' + esc(sum.watch) + '</span>';
      h = '<div class="rk-head rk-toggle" onclick="toggleRisk_()" role="button" aria-expanded="' + (riskOpen_ ? 'true' : 'false') + '">' +
            '<span><span class="rk-caret">' + (riskOpen_ ? '▾' : '▸') + '</span>🚨 注意 / 處置風險</span>' +
            '<span class="rk-chips">' + chips + '</span>' +
          '</div>';
      if (riskOpen_) {
        h += '<div class="rk-sub" style="margin-top:4px">資料日期 ' + esc(a.asOf || "") + '</div>';
        codes.forEach(function(c) {
          var r = a.items[c];
          h += '<div class="rk-item rk-i-' + esc(r.level) + '">' +
            '<div><b>' + esc(r.name || c) + '</b> <span class="d-stock-code">' + esc(c) + '</span>' + riskChip_(data, c) + '</div>' +
            (r.tl ? riskBars_(r.tl) + riskStrip_(c, r.tl) : '') +
            ((r.reasons && r.reasons.length) ? '<div class="rk-reasons">' + r.reasons.map(esc).join("<br>") + '</div>' : '') +
          '</div>';
        });
        if (a.partial) h += '<div class="rk-note">※ 注意紀錄仍在累積中，連續/近10日/近30日天數可能偏低，請以官方預警與處置公告為準。</div>';
        h += '<div class="rk-note">風險等級為依官方公告推估的提示，非官方判定，也不是投資建議。</div>';
      }
      card.innerHTML = h;
      card.style.display = "block";
    }

    /* ★ 提案1：資產配置圖 (Treemap)，面積＝成本，色階＝累積報酬率(對成本) ★
       色階規則：分級門檻 10% / 20% / 30% / 40% / 50%，每跨一級顏色深一階；20%(含)以上額外加外框標示極端值。
       點擊方格會彈出該檔個股的損益明細 (showTreemapDetail)。 */
    var treemapTiles_ = []; // 目前畫面上的 tiles，index 對應 onclick 傳入的編號
    var TREEMAP_TIERS_ = [10, 20, 30, 40, 50]; // 門檻 (%)，共分 6 級
    var TREEMAP_DEPTHS_ = [0.20, 0.35, 0.50, 0.65, 0.80, 0.95]; // 對應每一級的深淺
    function treemapColorFor_(rate, hasData) {
      if (!hasData) return { fill: "rgba(148,163,184,0.22)", strong: false };
      var abs = Math.abs(rate);
      var tierIdx = TREEMAP_TIERS_.length; // 預設落在最後一級 (>= 最大門檻)
      for (var i = 0; i < TREEMAP_TIERS_.length; i++) {
        if (abs < TREEMAP_TIERS_[i]) { tierIdx = i; break; }
      }
      var depth = TREEMAP_DEPTHS_[tierIdx];
      var fill = rate >= 0 ? "rgba(255,82,82," + depth.toFixed(2) + ")" : "rgba(48,164,108," + depth.toFixed(2) + ")";
      return { fill: fill, strong: abs >= 20 };
    }
    function buildTreemapSvg_(stocks, W, H) {
      // W/H 用容器「實際」寬高 (由 renderTreemap_ 量測後傳入)。
      // 排版改用標準的「Squarified Treemap」演算法 (Bruls/Huizing/van Wijk)：
      // 每次從剩下的格子裡，沿著容器目前較短的那一邊切一整排/列出來，排的時候動態決定
      // 這一排要放幾檔，讓這一排裡每一格的寬高比盡量逼近 1:1 (正方形)，排完再對剩下的
      // 容器範圍重複同樣的程序。這樣不管是大檔(台積電)還是小檔，格子都會盡量呈現正方形，
      // 而不是像之前那樣整排共用同一個「固定列高」。
      W = W || 360; H = H || 420;
      var sorted = stocks.filter(function(s) { return s.costNum > 0; }).slice().sort(function(a, b) { return b.costNum - a.costNum; });
      treemapTiles_ = sorted;
      if (!sorted.length) return "";
      var total = sorted.reduce(function(s, x) { return s + x.costNum; }, 0);
      if (total <= 0) return "";

      // 一排裡「最差寬高比」：越接近 1 代表這一排的格子越接近正方形。
      function worstRatio(row, sideLen) {
        var sum = 0, max = -Infinity, min = Infinity;
        row.forEach(function(v) { sum += v; if (v > max) max = v; if (v < min) min = v; });
        var s2 = sum * sum, l2 = sideLen * sideLen;
        return Math.max((l2 * max) / s2, s2 / (l2 * min));
      }
      // 把一整排 (沿容器較短邊切出來) 的格子，在那個方向上依面積比例切成一條條矩形。
      function layoutRow(row, x, y, w, h, vertical) {
        var rowSum = row.reduce(function(a, b) { return a + b; }, 0);
        var placements = [], rect;
        if (vertical) {
          var colW = rowSum / h, yy = y;
          row.forEach(function(v) { var rh = v / colW; placements.push({ x: x, y: yy, w: colW, h: rh }); yy += rh; });
          rect = { x: x + colW, y: y, w: w - colW, h: h };
        } else {
          var rowH = rowSum / w, xx = x;
          row.forEach(function(v) { var rw = v / rowH; placements.push({ x: xx, y: y, w: rw, h: rowH }); xx += rw; });
          rect = { x: x, y: y + rowH, w: w, h: h - rowH };
        }
        return { placements: placements, rect: rect };
      }

      // 把每檔的成本換算成「面積」，總和等於容器面積 (W*H)，面積＝成本的比例才會成立。
      var scale = (W * H) / total;
      var areas = sorted.map(function(s) { return Math.max(0.01, s.costNum * scale); });
      var allPlacements = new Array(sorted.length);
      var x = 0, y = 0, w = W, h = H;
      var remVals = areas.slice(), remIdx = areas.map(function(_, i) { return i; });
      while (remVals.length && w > 0.5 && h > 0.5) {
        var vertical = w >= h; // 容器較寬就切一條直的「欄」(沿高度排滿)，較高就切一條橫的「列」(沿寬度排滿)
        var sideLen = vertical ? h : w;
        var row = [remVals[0]], rowIdx = [remIdx[0]];
        var restV = remVals.slice(1), restI = remIdx.slice(1);
        while (restV.length) {
          var testRow = row.concat([restV[0]]);
          if (worstRatio(testRow, sideLen) <= worstRatio(row, sideLen)) {
            row = testRow; rowIdx.push(restI[0]); restV = restV.slice(1); restI = restI.slice(1);
          } else break;
        }
        var laid = layoutRow(row, x, y, w, h, vertical);
        laid.placements.forEach(function(p, i) { allPlacements[rowIdx[i]] = p; });
        x = laid.rect.x; y = laid.rect.y; w = laid.rect.w; h = laid.rect.h;
        remVals = restV; remIdx = restI;
      }

      // 格子間用「真的留一點縫」露出底色當作分隔，而不是每格都畫一條顏色跟底色很接近的外框，
      // 看起來比較乾淨；只有漲跌幅極端 (≥20%) 的格子才額外畫一圈顯眼的外框標示出來。
      var isPaper = (typeof themeMode !== "undefined" && themeMode === "paper");
      var strongStroke = isPaper ? "#b45309" : "#fbbf24";
      var gap = 2.5;
      var svg = "";
      sorted.forEach(function(s, myIdx) {
        var p = allPlacements[myIdx];
        if (!p) return;
        var x0 = p.x, y0 = p.y, w0 = p.w, rh = p.h;
        var hasData = s.pnlRateNum !== null && s.pnlRateNum !== undefined;
        var rateN = hasData ? s.pnlRateNum : 0;
        var tier = treemapColorFor_(rateN, hasData);
        var tw = Math.max(0, w0 - gap), th = Math.max(0, rh - gap);
        var rx0 = x0 + gap / 2, ry0 = y0 + gap / 2;
        var strokeAttr = tier.strong ? (' stroke="' + strongStroke + '" stroke-width="2"') : "";
        svg += '<g onclick="showTreemapDetail(' + myIdx + ')" style="cursor:pointer">' +
          '<rect x="' + rx0.toFixed(1) + '" y="' + ry0.toFixed(1) + '" width="' + tw.toFixed(1) + '" height="' + th.toFixed(1) + '" fill="' + tier.fill + '"' + strokeAttr + ' rx="3"/>' +
          (w0 > 36 && rh > 24 ?
            '<text x="' + (rx0 + 6) + '" y="' + (ry0 + 16) + '" fill="#fff" stroke="#000" stroke-width="2.6" stroke-linejoin="round" paint-order="stroke" font-size="11" font-weight="700">' + esc(String(s.name || s.code).length > 6 ? String(s.name || s.code).slice(0, 6) + "…" : (s.name || s.code)) + '</text>' +
            '<text x="' + (rx0 + 6) + '" y="' + (ry0 + th - 7) + '" fill="#fff" stroke="#000" stroke-width="2.6" stroke-linejoin="round" paint-order="stroke" font-size="11" font-weight="700">' + (hasData ? ((rateN > 0 ? "+" : "") + rateN.toFixed(1) + "%") : "—") + '</text>'
            : "") + "</g>";
      });
      return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="100%">' + svg + "</svg>";
    }
    function renderTreemap_(data) {
      var card = document.getElementById("alloc-treemap-card");
      var el = document.getElementById("alloc-treemap");
      // 合計頁一律合併同股票跨錢袋的持股 (不受下方「混合排序／分錢袋顯示」切換影響)，
      // 避免同一檔股票在方格圖裡被拆成兩格。
      var stocks = (data && data.pocket === "combined") ? mergeStocksByCode_(data.stocks || []) : ((data && data.stocks) || []);
      if (!stocks.some(function(s) { return s.costNum > 0; })) { card.style.display = "none"; return; }
      card.style.display = "";
      // 先量測/設定容器高度 (撐滿進頁當下剩餘的可視高度，手機跟電腦都不用額外展開)，
      // 再用「量到的實際寬高」去排版，Squarified 演算法本身就會依照這個寬高比盡量排出正方形。
      var measuredW = el.clientWidth, measuredH = el.clientHeight;
      if (el.offsetParent !== null) {
        var top = el.getBoundingClientRect().top;
        var avail = window.innerHeight - top - 14;
        avail = Math.max(360, Math.min(avail, 900));
        el.style.height = avail + "px";
        measuredW = el.clientWidth || measuredW;
        measuredH = avail;
      }
      var svg = buildTreemapSvg_(stocks, measuredW, measuredH);
      if (!svg) { card.style.display = "none"; return; }
      el.innerHTML = svg;
    }
    function showTreemapDetail(idx) {
      var s = treemapTiles_[idx];
      if (!s) return;
      var hasData = s.todayPnlNum !== null && s.todayPnlNum !== undefined;
      var costRate = hasData ? (s.todayPnlNum / s.costNum * 100) : null;
      var isCombinedView = currentData && currentData.pocket === "combined";
      document.getElementById("td-title").textContent = (s.name || s.code) + "（" + s.code + "）" + (isCombinedView && s.pocketLabel ? "・" + s.pocketLabel : "");
      // 顏色規則跟下方個股清單一致：今日損益用漲跌色 (text-up/text-down)，
      // 累計損益/累計損益率用跟清單同一個四階色階 (getPnlTier)，不是自己另外一套顏色。
      var todayCls = "td-row-value-default";
      if (hasData) {
        todayCls = s.todayPnlNum > 0 ? "text-up" : (s.todayPnlNum < 0 ? "text-down" : "text-flat");
      }
      var pnlTier = getPnlTier(s.pnlRate);
      var rows = [
        ["現價", s.price, "td-row-value-default"],
        ["今日損益", hasData ? ((s.todayPnlNum > 0 ? "+" : "") + Math.round(s.todayPnlNum).toLocaleString()) : "—", todayCls],
        ["今日報酬率(對成本)", costRate === null ? "—" : ((costRate > 0 ? "+" : "") + costRate.toFixed(2) + "%"), todayCls],
        ["累計損益", s.pnlFormatted, pnlTier.textClass],
        ["累計損益率", s.pnlRate, pnlTier.textClass],
        ["成本", s.cost, "td-row-value-default"],
        ["股數", s.shares, "td-row-value-default"],
        ["市值", Math.round(s.marketValueNum).toLocaleString(), "td-row-value-default"]
      ];
      document.getElementById("td-body").innerHTML = rows.map(function(r) {
        return '<div class="td-row"><span class="td-row-label">' + esc(r[0]) + '</span><span class="td-row-value ' + r[2] + '">' + esc(String(r[1])) + '</span></div>';
      }).join("");
      document.getElementById("treemap-detail-box").style.display = "block";
    }
    function closeTreemapDetail() {
      document.getElementById("treemap-detail-box").style.display = "none";
    }

    /* ★ 提案4：合計頁籤可切換「混合排序」或「分錢袋顯示」★ */
    var groupMode = lsGet("APP_GROUP_MODE", "mixed");
    function setGroupMode(mode) {
      groupMode = mode;
      lsSet("APP_GROUP_MODE", mode);
      renderStocks(currentData);
    }
    function applyGrouping_(data) {
      var gt = document.getElementById("group-toggle");
      var isCombined = data && data.pocket === "combined";
      gt.style.display = isCombined ? "flex" : "none";
      document.getElementById("gt-mixed").className = "range-chip" + (groupMode === "mixed" ? " active" : "");
      document.getElementById("gt-grouped").className = "range-chip" + (groupMode === "grouped" ? " active" : "");
      if (!isCombined || groupMode !== "grouped") return;
      var sl = document.getElementById("stock-list");
      var cards = Array.prototype.slice.call(sl.querySelectorAll(".dense-stock-card"));
      var groups = {}, order = [];
      cards.forEach(function(c) {
        var badges = c.querySelectorAll(".d-stock-code");
        var label = badges.length > 1 ? badges[1].textContent : "其他";
        if (!groups[label]) { groups[label] = []; order.push(label); }
        groups[label].push(c);
      });
      var frag = document.createDocumentFragment();
      order.forEach(function(g) {
        var hdr = document.createElement("div");
        hdr.style.cssText = "font-size:11px;font-weight:700;color:#93c5fd;margin:10px 2px 4px;";
        hdr.textContent = "📁 " + g + "（" + groups[g].length + " 檔）";
        frag.appendChild(hdr);
        groups[g].forEach(function(c) { frag.appendChild(c); });
      });
      sl.innerHTML = "";
      sl.appendChild(frag);
    }

    /* ★ 提案2：價格警示 (規則存在瀏覽器 localStorage，不寫回試算表) ★ */
    function getAlertRules_() {
      try { return JSON.parse(lsGet("APP_ALERT_RULES", "[]")) || []; } catch (e) { return []; }
    }
    function saveAlertRules_(rules) { lsSet("APP_ALERT_RULES", JSON.stringify(rules)); }
    var ALERT_TYPE_LABEL = { price_below: "跌破", price_above: "漲破", rate_below: "虧損率低於", rate_above: "報酬率高於" };
    function openAlertSettings() {
      var sel = document.getElementById("ar-code");
      var stocks = (currentData && currentData.stocks) || [];
      var seen = {};
      sel.innerHTML = stocks.filter(function(s) { if (seen[s.code]) return false; seen[s.code] = true; return true; })
        .map(function(s) { return '<option value="' + esc(s.code) + '">' + esc(s.code) + " " + esc(s.name) + '</option>'; }).join("");
      renderAlertRuleList_();
      document.getElementById("alert-settings-box").style.display = "block";
    }
    function closeAlertSettings() { document.getElementById("alert-settings-box").style.display = "none"; }
    function renderAlertRuleList_() {
      var rules = getAlertRules_();
      var box = document.getElementById("alert-rule-list");
      if (!rules.length) { box.innerHTML = '<div style="font-size:12px;color:#64748b;padding:6px 0">尚未設定任何警示規則</div>'; return; }
      box.innerHTML = rules.map(function(r, i) {
        return '<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid #1e2433;font-size:12px">' +
          '<span>' + esc(r.code) + ' ' + ALERT_TYPE_LABEL[r.type] + ' ' + esc(r.value) + (r.type.indexOf("rate") === 0 ? "%" : "") + '</span>' +
          '<span style="color:#ef4444;cursor:pointer" onclick="removeAlertRule(' + i + ')">刪除</span></div>';
      }).join("");
    }
    function addAlertRule() {
      var code = document.getElementById("ar-code").value;
      var type = document.getElementById("ar-type").value;
      var value = parseFloat(document.getElementById("ar-value").value);
      if (!code || isNaN(value)) { return; }
      var rules = getAlertRules_();
      rules.push({ code: code, type: type, value: value });
      saveAlertRules_(rules);
      document.getElementById("ar-value").value = "";
      renderAlertRuleList_();
      renderAlerts_(currentData);
    }
    function removeAlertRule(i) {
      var rules = getAlertRules_();
      rules.splice(i, 1);
      saveAlertRules_(rules);
      renderAlertRuleList_();
      renderAlerts_(currentData);
    }
    function renderAlerts_(data) {
      var card = document.getElementById("alert-card");
      var rules = getAlertRules_();
      if (!rules.length) { card.style.display = "none"; return; }
      var stocks = (data && data.stocks) || [];
      var byCode = {};
      stocks.forEach(function(s) { if (!byCode[s.code]) byCode[s.code] = s; });
      var rows = rules.map(function(r) {
        var s = byCode[r.code];
        if (!s) return { r: r, ok: false, triggered: false, reason: "找不到此股票" };
        var priceNum = parseFloat(String(s.price).replace(/,/g, ""));
        var rateNum = parseFloat(String(s.pnlRate).replace(/[%+]/g, ""));
        var triggered = false, detail = "";
        if (r.type === "price_below") { triggered = priceNum <= r.value; detail = "現價 " + s.price + " " + (triggered ? "已跌破" : "尚未跌破") + " 設定價 " + r.value; }
        else if (r.type === "price_above") { triggered = priceNum >= r.value; detail = "現價 " + s.price + " " + (triggered ? "已漲破" : "尚未漲破") + " 設定價 " + r.value; }
        else if (r.type === "rate_below") { triggered = rateNum <= r.value; detail = "報酬率 " + s.pnlRate + " " + (triggered ? "已低於" : "尚未低於") + " " + r.value + "%"; }
        else if (r.type === "rate_above") { triggered = rateNum >= r.value; detail = "報酬率 " + s.pnlRate + " " + (triggered ? "已達" : "尚未達") + " " + r.value + "%"; }
        return { r: r, s: s, ok: true, triggered: triggered, detail: detail };
      });
      var triggeredCount = rows.filter(function(x) { return x.triggered; }).length;
      document.querySelector("#alert-card .today-chart-label span").innerText = "🔔 價格警示（" + triggeredCount + "/" + rows.length + " 筆觸發中）";
      var html = rows.map(function(x) {
        var icon = !x.ok ? "⚪" : (x.triggered ? (x.r.type.indexOf("above") > -1 ? "🔴" : "🟢") : "⚪");
        var cls = x.triggered ? (x.r.type.indexOf("above") > -1 ? "text-up" : "text-down") : "text-flat";
        var name = x.s ? x.s.name : x.r.code;
        return '<div class="alert-row" style="display:flex;align-items:center;gap:8px;padding:6px 0;">' +
          '<span style="font-size:13px">' + icon + '</span><div style="flex:1;min-width:0"><div class="alert-row-name" style="font-size:12px;font-weight:700;">' + esc(name) + ' <span class="alert-row-code" style="font-weight:400">' + esc(x.r.code) + '</span></div>' +
          '<div class="alert-row-detail ' + cls + '" style="font-size:11px;margin-top:2px">' + esc(x.detail || x.reason || "") + '</div></div></div>';
      }).join("");
      document.getElementById("alert-list").innerHTML = html;
      card.style.display = "";
    }

    /* ★ 績效：我的報酬 vs 加權指數 ★ */
    var RANGE_OPTIONS = [
      { key: "1M", label: "1月", days: 31 },
      { key: "3M", label: "3月", days: 92 },
      { key: "6M", label: "6月", days: 183 },
      { key: "1Y", label: "1年", days: 366 },
      { key: "ALL", label: "全部", days: 0 },
      { key: "CUSTOM", label: "自訂", days: -1 }
    ];
    var perfRange = lsGet("APP_PERF_RANGE", "3M");
    var customStart = lsGet("APP_PERF_CUSTOM_START", ""); // yyyy-mm-dd

    function setCustomStart(v) {
      customStart = v || "";
      lsSet("APP_PERF_CUSTOM_START", customStart);
      renderPerf(currentData);
    }

    function setPerfRange(key) {
      perfRange = key;
      lsSet("APP_PERF_RANGE", key);
      renderPerf(currentData);
    }

    function parseYmd(s) {
      var m = String(s || "").match(/(\\d{4})\\D(\\d{1,2})\\D(\\d{1,2})/);
      return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
    }

    function fmtPct(v) {
      if (v === null || v === undefined || isNaN(v)) return "-";
      return (v > 0 ? "+" : "") + v.toFixed(2) + "%";
    }
    function fmtMoney(v) {
      if (v === null || v === undefined || isNaN(v)) return "-";
      return (v > 0 ? "+" : (v < 0 ? "-" : "")) + Math.abs(Math.round(v)).toLocaleString();
    }

    /* 以「今日損益 / 前日市值」逐日串接 (時間加權報酬，不受加減碼資金進出影響)；大盤以區間首日收盤為基準 */
    function computePerfSeries(rows) {
      var out = [];
      if (!rows || rows.length === 0) return out;
      var growth = 1, ix0 = null, ox0 = null;
      for (var z = 0; z < rows.length; z++) { if (rows[z].ix) { ix0 = rows[z].ix; break; } }
      for (var z2 = 0; z2 < rows.length; z2++) { if (rows[z2].ox) { ox0 = rows[z2].ox; break; } }
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        var dayPct = null;   // 當日增減% (與下方累計報酬曲線使用同一個分母)
        if (i > 0 && r.today !== null && r.value !== null) {
          // 計算基準 (分母)：前一日市值，加上當日「淨買進」投入的資金
          //   淨資金流 = (今日市值 − 今日損益) − 前一日市值；正值=買進，負值=賣出
          //   買進：視為開盤就投入 → 加進分母
          //   賣出：視為收盤才取出 → 分母維持前一日市值 (避免只用剩餘部位當分母而把報酬放大)
          var prevV = rows[i - 1].value;
          var base = r.value - r.today;
          if (prevV !== null && prevV > 0) {
            var flow = base - prevV;
            base = prevV + Math.max(0, flow);
          }
          if (base > 0) { dayPct = r.today / base * 100; growth *= (1 + r.today / base); }
        }
        out.push({
          d: r.d,
          mine: (growth - 1) * 100,
          ix: (ix0 && r.ix) ? (r.ix / ix0 - 1) * 100 : null,
          ox: (ox0 && r.ox) ? (r.ox / ox0 - 1) * 100 : null,
          value: r.value, today: r.today, dayPct: dayPct, cum: r.cum, vix: (r.vix !== undefined ? r.vix : null)
        });
      }
      return out;
    }

    var perfPoints = [];
    function renderPerf(data) {
      var rb = "";
      RANGE_OPTIONS.forEach(function(o) {
        rb += '<div class="range-chip' + (o.key === perfRange ? " active" : "") + '" onclick="setPerfRange(&quot;' + o.key + '&quot;)">' + o.label + '</div>';
      });
      document.getElementById("range-bar").innerHTML = rb;
      var cdr = document.getElementById("custom-date-row");
      cdr.className = "custom-date-row" + (perfRange === "CUSTOM" ? " show" : "");

      if (data && data.pocket === "combined" && data.equityByPocket) { renderPerfCombined(data); return; }

      var all = (data && data.equity) || [];
      var chartEl = document.getElementById("perf-chart");
      var tilesEl = document.getElementById("perf-tiles");
      var tableEl = document.getElementById("perf-table");
      if (all.length < 2) {
        document.getElementById("perf-period").innerText = "";
        tilesEl.innerHTML = "";
        chartEl.innerHTML = '<div class="empty-box">每個交易日 23:00 會自動記錄一筆資產快照，<br>累積 2 天以上就會顯示績效曲線。<br>(也可從試算表選單「記錄今日資產快照」手動記錄)</div>';
        tableEl.innerHTML = "";
        renderTradeReview_(data, "", "");
        return;
      }

      // 依區間篩選
      var opt = RANGE_OPTIONS.filter(function(o) { return o.key === perfRange; })[0] || RANGE_OPTIONS[1];
      var rows = all;
      var cutoff = null;
      if (opt.key === "CUSTOM") {
        // 自訂起始日：日期選擇器限制在資料範圍內，預設為一個月前
        var inp = document.getElementById("custom-start");
        var firstD = String(all[0].d).split("/").join("-"), lastD = String(all[all.length - 1].d).split("/").join("-");
        inp.min = firstD; inp.max = lastD;
        if (!customStart) {
          var dflt = new Date(parseYmd(all[all.length - 1].d).getTime() - 31 * 86400000);
          customStart = dflt.getFullYear() + "-" + ("0" + (dflt.getMonth() + 1)).slice(-2) + "-" + ("0" + dflt.getDate()).slice(-2);
        }
        if (customStart < firstD) customStart = firstD;
        if (customStart > lastD) customStart = lastD;
        inp.value = customStart;
        cutoff = parseYmd(customStart);
      } else if (opt.days > 0) {
        var lastDate = parseYmd(all[all.length - 1].d);
        cutoff = new Date(lastDate.getTime() - opt.days * 86400000);
      }
      if (cutoff) {
        var startIdx = all.length - 1;
        for (var i = 0; i < all.length; i++) { var dt = parseYmd(all[i].d); if (dt && dt >= cutoff) { startIdx = i; break; } }
        rows = all.slice(Math.max(0, startIdx - 1)); // 多取前一個交易日作為基準
      }
      if (rows.length < 2) rows = all.slice(-2);
      // 顯示實際計算期間與基準日
      document.getElementById("perf-period").innerText =
        "期間 " + rows[1].d + " ～ " + rows[rows.length - 1].d + "（以 " + rows[0].d + " 收盤為基準，共 " + (rows.length - 1) + " 個交易日）";
      perfPoints = computePerfSeries(rows);
      var last = perfPoints[perfPoints.length - 1];
      var excess = (last.ix === null) ? null : last.mine - last.ix;
      var excessO = (last.ox === null) ? null : last.mine - last.ox;
      var subTxt = function(v) { return '<span class="' + colorClass(v > 0, v < 0) + '">' + fmtPct(v) + '</span>'; };

      tilesEl.innerHTML =
        '<div class="perf-tile"><div class="perf-tile-label"><i class="swatch" style="background:#3b82f6"></i>我的報酬</div><div class="perf-tile-val ' + colorClass(last.mine > 0, last.mine < 0) + '">' + fmtPct(last.mine) + '</div></div>' +
        '<div class="perf-tile"><div class="perf-tile-label">超額報酬（vs 加權）</div><div class="perf-tile-val ' + colorClass(excess > 0, excess < 0) + '">' + fmtPct(excess) + '</div>' +
          '<div class="perf-tile-sub">vs 櫃買 ' + subTxt(excessO) + '</div></div>' +
        '<div class="perf-tile"><div class="perf-tile-label"><i class="swatch" style="background:#d97706"></i>加權指數</div><div class="perf-tile-val ' + colorClass(last.ix > 0, last.ix < 0) + '">' + fmtPct(last.ix) + '</div></div>' +
        '<div class="perf-tile"><div class="perf-tile-label"><i class="swatch-dash" style="border-color:#0d9488"></i>櫃買指數</div><div class="perf-tile-val ' + colorClass(last.ox > 0, last.ox < 0) + '">' + fmtPct(last.ox) + '</div></div>';

      var staticLegendS = document.querySelector(".perf-legend"); if (staticLegendS) staticLegendS.style.display = "";
      drawPerfChart(chartEl, perfPoints);

      // 表格檢視 (期間內全部交易日)
      var recent = perfPoints.slice(1).reverse();   // 與上方「共 N 個交易日」一致 (略過基準日)
      var tHtml = '<table class="perf-table"><thead><tr><th>日期</th><th>總市值</th><th>當日損益</th><th>當日%</th><th>累計損益</th></tr></thead><tbody>';
      recent.forEach(function(p) {
        tHtml += '<tr><td>' + esc(String(p.d).slice(5)) + '</td><td>' + (p.value !== null ? Math.round(p.value).toLocaleString() : "-") + '</td>' +
          '<td class="' + colorClass(p.today > 0, p.today < 0) + '">' + fmtMoney(p.today) + '</td>' +
          '<td class="' + colorClass(p.dayPct > 0, p.dayPct < 0) + '">' + fmtPct(p.dayPct) + '</td>' +
          '<td class="' + colorClass(p.cum > 0, p.cum < 0) + '">' + fmtMoney(p.cum) + '</td></tr>';
      });
      tableEl.innerHTML = tHtml + '</tbody></table>';
      var oldHist = document.getElementById("perf-hist-card"); if (oldHist) oldHist.remove();
      var histHtml = renderDailyHistogram_(perfPoints, "");
      if (histHtml) tableEl.insertAdjacentHTML("afterend", histHtml.replace('class="perf-chart-card"', 'id="perf-hist-card" class="perf-chart-card"'));
      renderTradeReview_(data, opt.key === "ALL" ? "" : rows[1].d, opt.key === "ALL" ? "" : rows[rows.length - 1].d);
    }

    /* ★ 1-4 & U4 交易績效檢討卡片 (隨上方期間選擇連動，支援錢袋1 / 錢袋2 / 合計；U4 完全排除當沖) ★ */
    function filterOutDayTradeLots_(lots) {
      var norm = function(v) {
        if (!v) return "";
        var m = String(v).trim().match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
        return m ? (m[1] + "/" + ("0" + m[2]).slice(-2) + "/" + ("0" + m[3]).slice(-2)) : String(v).trim();
      };
      return (Array.isArray(lots) ? lots : []).filter(function(l) {
        if (!l) return false;
        var b = norm(l.buy);
        var s = norm(l.sell);
        if (b && s && b === s) return false;
        return true;
      });
    }

    function renderTradeReview_(data, startDateKey, endDateKey) {
      var box = document.getElementById("perf-trade-review");
      if (!box) return;
      var rawLots = (data && data.tradeLots) ? data.tradeLots.slice() : [];
      if (!rawLots.length && data && data.tradeLotsByPocket) {
        Object.keys(data.tradeLotsByPocket).forEach(function(k) {
          (data.tradeLotsByPocket[k] || []).forEach(function(l) { rawLots.push(l); });
        });
      }
      var lots = filterOutDayTradeLots_(rawLots);
      var opts = { startDate: startDateKey || "", endDate: endDateKey || "" };
      var st = computeTradeStats_(lots, opts);
      var periodLabel = (startDateKey && endDateKey) ? (startDateKey + " ～ " + endDateKey) : "全部期間";
      if (!st || st.count === 0) {
        box.innerHTML = '<div class="perf-chart-card" style="margin-top:10px">' +
          '<div class="today-chart-label">📋 交易績效檢討（不含當沖・' + esc(periodLabel) + '）</div>' +
          '<div style="font-size:12px;color:#64748b;padding:8px 2px">所選期間內尚無非當沖已平倉交易紀錄</div></div>';
        return;
      }
      var fRate = function(v) { return v === null || v === undefined || isNaN(v) ? "-" : v.toFixed(1) + "%"; };
      var fRatio = function(v) { return v === null || v === undefined || isNaN(v) ? "-" : v.toFixed(2); };
      var fDays = function(v) { return v === null || v === undefined || isNaN(v) ? "-" : v.toFixed(1) + " 日"; };
      var sw = st.swing || { count: 0, avgWinHoldDays: null, medianWinHoldDays: null, avgLossHoldDays: null, medianLossHoldDays: null };
      var lt = st.longTerm || { count: 0, avgWinHoldDays: null, medianWinHoldDays: null, avgLossHoldDays: null, medianLossHoldDays: null };

      var pocketCmpHtml = "";
      if (data && data.pocket === "combined" && data.tradeLotsByPocket) {
        var s1 = computeTradeStats_(filterOutDayTradeLots_(data.tradeLotsByPocket["1"] || []), opts);
        var s2 = computeTradeStats_(filterOutDayTradeLots_(data.tradeLotsByPocket["2"] || []), opts);
        var rowTr = function(lbl, x) {
          return '<tr><td>' + esc(lbl) + '</td><td>' + x.count + '</td><td>' + fRate(x.winRate) + '</td>' +
            '<td>' + fRatio(x.payoffRatio) + '</td><td class="' + colorClass(x.expectancy > 0, x.expectancy < 0) + '">' + fmtMoney(x.expectancy) + '</td>' +
            '<td class="' + colorClass(x.totalPnl > 0, x.totalPnl < 0) + '">' + fmtMoney(x.totalPnl) + '</td></tr>';
        };
        pocketCmpHtml = '<table class="perf-table" style="margin-top:8px"><thead><tr><th>錢袋</th><th>筆數</th><th>勝率</th><th>盈虧比</th><th>期望值</th><th>已實現損益</th></tr></thead><tbody>' +
          rowTr("錢袋1", s1) + rowTr("錢袋2", s2) + rowTr("合計", st) + '</tbody></table>';
      }

      box.innerHTML =
        '<div class="perf-chart-card" style="margin-top:10px">' +
          '<div class="today-chart-label">📋 交易績效檢討（已平倉・不含當沖・' + esc(periodLabel) + '）</div>' +
          '<div class="perf-tiles" style="margin-top:6px">' +
            '<div class="perf-tile"><div class="perf-tile-label">已平倉筆數 / 勝率</div>' +
              '<div class="perf-tile-val">' + st.count + ' 筆 · ' + fRate(st.winRate) + '</div>' +
              '<div class="perf-tile-sub">勝 ' + st.winCount + ' / 敗 ' + st.lossCount + (st.evenCount ? ' / 平 ' + st.evenCount : '') + '</div></div>' +
            '<div class="perf-tile"><div class="perf-tile-label">盈虧比 / 期望值</div>' +
              '<div class="perf-tile-val ' + colorClass(st.expectancy > 0, st.expectancy < 0) + '">' + fRatio(st.payoffRatio) + ' · ' + fmtMoney(st.expectancy) + '</div>' +
              '<div class="perf-tile-sub">期望報酬率 ' + fmtPct(st.expectancyPct) + '</div></div>' +
            '<div class="perf-tile"><div class="perf-tile-label">平均獲利 / 平均虧損</div>' +
              '<div class="perf-tile-val"><span class="text-up">' + fmtMoney(st.avgWin) + '</span> / <span class="text-down">' + fmtMoney(st.avgLoss) + '</span></div>' +
              '<div class="perf-tile-sub">報酬率 ' + fmtPct(st.avgWinPct) + ' / ' + fmtPct(st.avgLossPct) + '</div></div>' +
            '<div class="perf-tile"><div class="perf-tile-label">持有天數（均 / 中位數）</div>' +
              '<div class="perf-tile-val">勝 ' + fDays(st.avgWinHoldDays) + '（中位 ' + fDays(st.medianWinHoldDays) + '） / 敗 ' + fDays(st.avgLossHoldDays) + '（中位 ' + fDays(st.medianLossHoldDays) + '）</div>' +
              '<div class="perf-tile-sub">波段(≤180日) ' + sw.count + ' 筆：勝 ' + fDays(sw.avgWinHoldDays) + '(中位 ' + fDays(sw.medianWinHoldDays) + ') / 敗 ' + fDays(sw.avgLossHoldDays) + '(中位 ' + fDays(sw.medianLossHoldDays) + ')</div>' +
              '<div class="perf-tile-sub">長期(>180日) ' + lt.count + ' 筆：勝 ' + fDays(lt.avgWinHoldDays) + '(中位 ' + fDays(lt.medianWinHoldDays) + ') / 敗 ' + fDays(lt.avgLossHoldDays) + '(中位 ' + fDays(lt.medianLossHoldDays) + ')</div></div>' +
            '<div class="perf-tile"><div class="perf-tile-label">交易成本（估算，未計手續費折扣）</div>' +
              '<div class="perf-tile-val">' + Math.round(st.tradeCost).toLocaleString() + ' 元</div>' +
              '<div class="perf-tile-sub">占總獲利比例 ' + fRate(st.costToProfitPct) + '</div></div>' +
          '</div>' +
          pocketCmpHtml +
        '</div>';
    }

    /* ★ 績效圖共用疊圖：MA20 均線 / 最大回撤區間 / VIX 波動度底色 ★
       (x/y 為該圖表自己的座標轉換函式；series 為要算 MA20/回撤的主線數值陣列，通常是「我的報酬」)
       回傳 { bg: 要插在最底層的 SVG 片段 (VIX 底色), fg: 疊在線條之上的 SVG 片段 (MA20 線 + 回撤標註), legendExtra: 圖例補充文字, maxDdText } */
    function buildPerfOverlay_(pts, series, x, y, padT, padB, H) {
      var n = series.length;
      var bg = "", fg = "", legendExtra = "", maxDdText = "";

      // VIX 波動度底色：用二次方透明度，波動越大顏色越深，缺資料的區間自動不畫
      var vixVals = pts.map(function(p) { return (p.vix === null || p.vix === undefined || isNaN(p.vix)) ? null : p.vix; });
      var vixPresent = vixVals.filter(function(v) { return v !== null; });
      if (vixPresent.length >= 2) {
        var vMin = Math.min.apply(null, vixPresent), vMax = Math.max.apply(null, vixPresent);
        var vSpan = (vMax - vMin) || 1;
        for (var i = 0; i < n - 1; i++) {
          if (vixVals[i] === null) continue;
          var t = (vixVals[i] - vMin) / vSpan;
          var op = (0.03 + t * t * 0.42).toFixed(3);
          bg += '<rect x="' + x(i).toFixed(1) + '" y="' + padT + '" width="' + (x(i + 1) - x(i) + 0.5).toFixed(1) + '" height="' + (H - padT - padB) + '" fill="#ef4444" opacity="' + op + '"/>';
        }
        legendExtra += '<span class="ov-legend" style="margin-left:10px"><i class="swatch" style="background:#ef4444;opacity:0.5"></i> VIX 波動底色</span>';
      }

      // MA20：20 個交易日移動平均
      if (n >= 3) {
        var w = Math.min(20, n), ma = [];
        for (var i2 = 0; i2 < n; i2++) {
          var s0 = Math.max(0, i2 - w + 1), slice = series.slice(s0, i2 + 1);
          ma.push(slice.reduce(function(a, b) { return a + b; }, 0) / slice.length);
        }
        var maPath = ma.map(function(v, i3) { return (i3 === 0 ? "M" : "L") + x(i3).toFixed(1) + "," + y(v).toFixed(1); }).join(" ");
        fg += '<path d="' + maPath + '" fill="none" stroke="#a855f7" stroke-width="1.3" stroke-dasharray="2,3" opacity="0.85"/>';
        legendExtra += '<span class="ov-legend" style="margin-left:10px"><i class="swatch-dash" style="border-color:#a855f7"></i> MA' + w + '</span>';
      }

      // 最大回撤區間：淨值 NAV = 1 + mine / 100，回撤 = NAV_t / NAV_peak - 1
      var ddInfo = computeMaxDrawdown_(series, pts.map(function(p) { return p && p.d; }));
      if (n >= 2 && ddInfo.maxDdPct < -0.05 && ddInfo.ddEndI > ddInfo.ddStartI) {
        var ddStartI = ddInfo.ddStartI, ddEndI = ddInfo.ddEndI;
        fg += '<rect x="' + x(ddStartI).toFixed(1) + '" y="' + padT + '" width="' + Math.max(1, x(ddEndI) - x(ddStartI)).toFixed(1) + '" height="' + (H - padT - padB) + '" fill="#f59e0b" opacity="0.10"/>' +
          '<circle cx="' + x(ddStartI).toFixed(1) + '" cy="' + y(series[ddStartI]).toFixed(1) + '" r="3" fill="#f59e0b" stroke="#141721" stroke-width="1.5"/>' +
          '<circle cx="' + x(ddEndI).toFixed(1) + '" cy="' + y(series[ddEndI]).toFixed(1) + '" r="3" fill="#f59e0b" stroke="#141721" stroke-width="1.5"/>';
        maxDdText = ddInfo.maxDdText;
        legendExtra += '<span class="ov-legend" style="margin-left:10px"><i class="swatch" style="background:#f59e0b;opacity:0.5"></i> 最大回撤 ' + esc(maxDdText) + '</span>';
      }
      return { bg: bg, fg: fg, legendExtra: legendExtra, maxDdText: maxDdText, maxDd: ddInfo };
    }

    /* ★ 每日損益直方圖：插在績效表格下方，近 N 個交易日漲跌一眼看 ★ */
    function renderDailyHistogram_(rows, labelPrefix) {
      var histRows = rows.slice(-24).filter(function(r) { return r.today !== null && r.today !== undefined; });
      if (histRows.length < 2) return "";
      var maxAbs = Math.max.apply(null, histRows.map(function(r) { return Math.abs(r.today); })) || 1;
      var W = 376, barW = W / histRows.length;
      var bars = histRows.map(function(r, i) {
        var h = Math.abs(r.today) / maxAbs * 50;
        var color = r.today >= 0 ? "#ff5252" : "#30a46c";
        return '<rect x="' + (i * barW + 1).toFixed(1) + '" y="' + (r.today >= 0 ? (55 - h) : 55).toFixed(1) + '" width="' + Math.max(1, barW - 2).toFixed(1) + '" height="' + Math.max(1, h).toFixed(1) + '" fill="' + color + '" rx="1"/>';
      }).join("");
      return '<div class="perf-chart-card" style="margin-top:10px"><div class="today-chart-label">📊 ' + (labelPrefix || "") + '每日損益分布（近 ' + histRows.length + ' 個交易日）</div>' +
        '<svg viewBox="0 0 ' + W + ' 64" width="100%" height="64"><line x1="0" y1="55" x2="' + W + '" y2="55" stroke="#1e2433"/>' + bars + '</svg></div>';
    }

    function drawPerfChart(el, pts) {
      var W = Math.max(280, el.clientWidth || 340), H = 200;
      var padL = 40, padR = 10, padT = 10, padB = 22;
      var vals = [];
      pts.forEach(function(p) { vals.push(p.mine); if (p.ix !== null) vals.push(p.ix); if (p.ox !== null) vals.push(p.ox); });
      var yMin = Math.min.apply(null, vals.concat([0])), yMax = Math.max.apply(null, vals.concat([0]));
      var span = (yMax - yMin) || 1;
      yMin -= span * 0.08; yMax += span * 0.08;
      var n = pts.length;
      var x = function(i) { return padL + (n === 1 ? 0 : i / (n - 1)) * (W - padL - padR); };
      var y = function(v) { return padT + (1 - (v - yMin) / (yMax - yMin)) * (H - padT - padB); };

      // 格線與 Y 軸刻度 (4 條)
      var g = "";
      for (var k = 0; k <= 3; k++) {
        var v = yMin + (yMax - yMin) * k / 3;
        g += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" stroke="#1e2433" stroke-width="1"/>' +
             '<text x="' + (padL - 5) + '" y="' + (y(v) + 3).toFixed(1) + '" fill="#64748b" font-size="10" text-anchor="end">' + v.toFixed(1) + '%</text>';
      }
      // 0% 基準線
      g += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" stroke="#475569" stroke-width="1" stroke-dasharray="3,3"/>';
      // X 軸起訖日期
      g += '<text x="' + padL + '" y="' + (H - 6) + '" fill="#64748b" font-size="10">' + esc(pts[0].d) + '</text>' +
           '<text x="' + (W - padR) + '" y="' + (H - 6) + '" fill="#64748b" font-size="10" text-anchor="end">' + esc(pts[n - 1].d) + '</text>';

      var lineOf = function(key) {
        var d = "", pen = false;
        pts.forEach(function(p, i) {
          var v = p[key];
          if (v === null || v === undefined || isNaN(v)) { pen = false; return; }
          d += (pen ? "L" : "M") + x(i).toFixed(1) + "," + y(v).toFixed(1);
          pen = true;
        });
        return d;
      };
      var ixPath = '<path d="' + lineOf("ix") + '" fill="none" stroke="#d97706" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
      var oxPath = '<path d="' + lineOf("ox") + '" fill="none" stroke="#0d9488" stroke-width="2" stroke-dasharray="5,4" stroke-linejoin="round" stroke-linecap="round"/>';
      var myPath = '<path d="' + lineOf("mine") + '" fill="none" stroke="#3b82f6" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
      var cross = '<g id="perf-cross" style="display:none"><line id="pc-line" y1="' + padT + '" y2="' + (H - padB) + '" stroke="#64748b" stroke-width="1"/>' +
        '<circle id="pc-a" r="4" fill="#3b82f6" stroke="#141721" stroke-width="2"/><circle id="pc-b" r="4" fill="#d97706" stroke="#141721" stroke-width="2"/><circle id="pc-c" r="4" fill="#0d9488" stroke="#141721" stroke-width="2"/></g>';
      var overlay = buildPerfOverlay_(pts, pts.map(function(p) { return p.mine; }), x, y, padT, padB, H);

      el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" height="' + H + '" role="img" aria-label="我的報酬與加權指數、櫃買指數報酬比較">' + overlay.bg + g + ixPath + oxPath + myPath + overlay.fg + cross +
        '<rect id="perf-hit" x="' + padL + '" y="0" width="' + (W - padL - padR) + '" height="' + H + '" fill="transparent"/></svg>';
      var legendEl = document.querySelector(".perf-legend");
      if (legendEl) {
        var oldOv = legendEl.querySelectorAll(".ov-legend"); oldOv.forEach(function(e) { e.remove(); });
        if (overlay.legendExtra) legendEl.insertAdjacentHTML("beforeend", overlay.legendExtra);
      }

      // 十字線 + 提示框
      var svg = el.querySelector("svg"), hit = el.querySelector("#perf-hit"), tip = document.getElementById("perf-tip");
      var crossG = el.querySelector("#perf-cross");
      var move = function(evt) {
        var rect = svg.getBoundingClientRect();
        var cx = (evt.touches ? evt.touches[0].clientX : evt.clientX) - rect.left;
        var sx = cx * (W / rect.width);
        var i = Math.round((sx - padL) / (W - padL - padR) * (n - 1));
        i = Math.max(0, Math.min(n - 1, i));
        var p = pts[i];
        crossG.style.display = "";
        el.querySelector("#pc-line").setAttribute("x1", x(i)); el.querySelector("#pc-line").setAttribute("x2", x(i));
        el.querySelector("#pc-a").setAttribute("cx", x(i)); el.querySelector("#pc-a").setAttribute("cy", y(p.mine));
        var b = el.querySelector("#pc-b");
        if (p.ix !== null) { b.style.display = ""; b.setAttribute("cx", x(i)); b.setAttribute("cy", y(p.ix)); } else { b.style.display = "none"; }
        var c3 = el.querySelector("#pc-c");
        if (p.ox !== null) { c3.style.display = ""; c3.setAttribute("cx", x(i)); c3.setAttribute("cy", y(p.ox)); } else { c3.style.display = "none"; }
        tip.innerHTML = '<div class="tip-date">' + esc(p.d) + '</div>' +
          '<div><i class="swatch" style="background:#3b82f6"></i> 我的 ' + fmtPct(p.mine) + '</div>' +
          '<div><i class="swatch" style="background:#d97706"></i> 加權 ' + fmtPct(p.ix) + '</div>' +
          '<div><i class="swatch-dash" style="border-color:#0d9488"></i> 櫃買 ' + fmtPct(p.ox) + '</div>' +
          '<div style="color:#94a3b8">當日損益 ' + fmtMoney(p.today) + '</div>';
        tip.style.display = "block";
        var px = x(i) * (rect.width / W);
        var tw = tip.offsetWidth;
        tip.style.left = Math.max(4, Math.min(rect.width - tw - 4, px + 12)) + "px";
        tip.style.top = "30px";
      };
      var leave = function() { crossG.style.display = "none"; tip.style.display = "none"; };
      hit.addEventListener("mousemove", move);
      hit.addEventListener("touchstart", move, { passive: true });
      hit.addEventListener("touchmove", move, { passive: true });
      hit.addEventListener("mouseleave", leave);
      hit.addEventListener("touchend", function() { setTimeout(leave, 1500); });
    }

    /* ★ 績效：合計頁籤 — 兩個錢袋各自一條「我的報酬」曲線疊在一起看，不做金額合併的單一曲線 ★ */
    /* 把各錢袋的「資產曲線」依日期加總成單一合計序列 (value/today/cum 逐日相加；缺資料的錢袋當天不計入) */
    function mergeEquityAcrossPockets_(ep, keys) {
      var byDate = {};
      keys.forEach(function(k) {
        (ep[k].equity || []).forEach(function(r) {
          if (!byDate[r.d]) byDate[r.d] = { d: r.d, value: 0, today: 0, cum: 0, hasValue: false, hasToday: false, hasCum: false, ix: null, ox: null, vix: null };
          var row = byDate[r.d];
          if (r.value !== null && r.value !== undefined) { row.value += r.value; row.hasValue = true; }
          if (r.today !== null && r.today !== undefined) { row.today += r.today; row.hasToday = true; }
          if (r.cum !== null && r.cum !== undefined) { row.cum += r.cum; row.hasCum = true; }
          if (r.ix !== null && r.ix !== undefined) row.ix = r.ix;
          if (r.ox !== null && r.ox !== undefined) row.ox = r.ox;
          if (r.vix !== null && r.vix !== undefined && row.vix === null) row.vix = r.vix;
        });
      });
      return Object.keys(byDate).sort().map(function(d) {
        var row = byDate[d];
        return { d: d, value: row.hasValue ? row.value : null, today: row.hasToday ? row.today : null, cum: row.hasCum ? row.cum : null, ix: row.ix, ox: row.ox, vix: row.vix };
      });
    }

    /* ★ 績效：合計頁籤 — 把兩個錢袋的市值/當日損益逐日加總後，算出「單一」的合計我的報酬曲線 (跟單一錢袋頁籤同一套邏輯/畫法) ★ */
    function renderPerfCombined(data) {
      var ep = data.equityByPocket || {};
      var keys = Object.keys(ep).filter(function(k) { return ep[k] && ep[k].equity && ep[k].equity.length; });
      var chartEl = document.getElementById("perf-chart");
      var tilesEl = document.getElementById("perf-tiles");
      var tableEl = document.getElementById("perf-table");
      var emptyState = function() {
        document.getElementById("perf-period").innerText = "";
        tilesEl.innerHTML = "";
        chartEl.innerHTML = '<div class="empty-box">每個交易日 23:00 會自動記錄一筆資產快照，<br>累積 2 天以上就會顯示績效曲線。<br>(也可從試算表選單「記錄今日資產快照」手動記錄)</div>';
        tableEl.innerHTML = "";
        renderTradeReview_(data, "", "");
      };
      if (!keys.length) { emptyState(); return; }

      var all = mergeEquityAcrossPockets_(ep, keys).filter(function(r) { return r.value !== null; });
      if (all.length < 2) { emptyState(); return; }

      var staticLegendC = document.querySelector(".perf-legend"); if (staticLegendC) staticLegendC.style.display = "";

      var opt = RANGE_OPTIONS.filter(function(o) { return o.key === perfRange; })[0] || RANGE_OPTIONS[1];
      var rows = all;
      var cutoff = null;
      if (opt.key === "CUSTOM") {
        var inp = document.getElementById("custom-start");
        var firstD = String(all[0].d).split("/").join("-"), lastD = String(all[all.length - 1].d).split("/").join("-");
        inp.min = firstD; inp.max = lastD;
        if (!customStart) {
          var dflt = new Date(parseYmd(all[all.length - 1].d).getTime() - 31 * 86400000);
          customStart = dflt.getFullYear() + "-" + ("0" + (dflt.getMonth() + 1)).slice(-2) + "-" + ("0" + dflt.getDate()).slice(-2);
        }
        if (customStart < firstD) customStart = firstD;
        if (customStart > lastD) customStart = lastD;
        inp.value = customStart;
        cutoff = parseYmd(customStart);
      } else if (opt.days > 0) {
        var lastDate = parseYmd(all[all.length - 1].d);
        cutoff = new Date(lastDate.getTime() - opt.days * 86400000);
      }
      if (cutoff) {
        var startIdx = all.length - 1;
        for (var i = 0; i < all.length; i++) { var dt = parseYmd(all[i].d); if (dt && dt >= cutoff) { startIdx = i; break; } }
        rows = all.slice(Math.max(0, startIdx - 1));
      }
      if (rows.length < 2) rows = all.slice(-2);

      document.getElementById("perf-period").innerText =
        "期間 " + rows[1].d + " ～ " + rows[rows.length - 1].d + "（以 " + rows[0].d + " 收盤為基準，共 " + (rows.length - 1) + " 個交易日；兩個錢袋市值/損益逐日加總後的合計報酬）";
      perfPoints = computePerfSeries(rows);
      var last = perfPoints[perfPoints.length - 1];
      var excess = (last.ix === null) ? null : last.mine - last.ix;
      var excessO = (last.ox === null) ? null : last.mine - last.ox;
      var subTxt = function(v) { return '<span class="' + colorClass(v > 0, v < 0) + '">' + fmtPct(v) + '</span>'; };

      tilesEl.innerHTML =
        '<div class="perf-tile"><div class="perf-tile-label"><i class="swatch" style="background:#3b82f6"></i>我的報酬（合計）</div><div class="perf-tile-val ' + colorClass(last.mine > 0, last.mine < 0) + '">' + fmtPct(last.mine) + '</div></div>' +
        '<div class="perf-tile"><div class="perf-tile-label">超額報酬（vs 加權）</div><div class="perf-tile-val ' + colorClass(excess > 0, excess < 0) + '">' + fmtPct(excess) + '</div>' +
          '<div class="perf-tile-sub">vs 櫃買 ' + subTxt(excessO) + '</div></div>' +
        '<div class="perf-tile"><div class="perf-tile-label"><i class="swatch" style="background:#d97706"></i>加權指數</div><div class="perf-tile-val ' + colorClass(last.ix > 0, last.ix < 0) + '">' + fmtPct(last.ix) + '</div></div>' +
        '<div class="perf-tile"><div class="perf-tile-label"><i class="swatch-dash" style="border-color:#0d9488"></i>櫃買指數</div><div class="perf-tile-val ' + colorClass(last.ox > 0, last.ox < 0) + '">' + fmtPct(last.ox) + '</div></div>';

      drawPerfChart(chartEl, perfPoints);

      var recent = perfPoints.slice(1).reverse();   // 與上方「共 N 個交易日」一致 (略過基準日)
      var tHtml = '<table class="perf-table"><thead><tr><th>日期</th><th>總市值</th><th>當日損益</th><th>當日%</th><th>累計損益</th></tr></thead><tbody>';
      recent.forEach(function(p) {
        tHtml += '<tr><td>' + esc(String(p.d).slice(5)) + '</td><td>' + (p.value !== null ? Math.round(p.value).toLocaleString() : "-") + '</td>' +
          '<td class="' + colorClass(p.today > 0, p.today < 0) + '">' + fmtMoney(p.today) + '</td>' +
          '<td class="' + colorClass(p.dayPct > 0, p.dayPct < 0) + '">' + fmtPct(p.dayPct) + '</td>' +
          '<td class="' + colorClass(p.cum > 0, p.cum < 0) + '">' + fmtMoney(p.cum) + '</td></tr>';
      });
      tableEl.innerHTML = tHtml + '</tbody></table>';
      var oldHistC = document.getElementById("perf-hist-card"); if (oldHistC) oldHistC.remove();
      var histHtmlC = renderDailyHistogram_(perfPoints, "合計");
      if (histHtmlC) tableEl.insertAdjacentHTML("afterend", histHtmlC.replace('class="perf-chart-card"', 'id="perf-hist-card" class="perf-chart-card"'));
      renderTradeReview_(data, opt.key === "ALL" ? "" : rows[1].d, opt.key === "ALL" ? "" : rows[rows.length - 1].d);
    }

    function drawPerfChartMulti(el, rows, lines, overlayKey) {
      var W = Math.max(280, el.clientWidth || 340), H = 200;
      var padL = 40, padR = 10, padT = 10, padB = 22;
      var vals = [];
      rows.forEach(function(r) { lines.forEach(function(ln) { var v = r[ln.key]; if (v !== null && v !== undefined && !isNaN(v)) vals.push(v); }); });
      var yMin = Math.min.apply(null, vals.concat([0])), yMax = Math.max.apply(null, vals.concat([0]));
      var span = (yMax - yMin) || 1;
      yMin -= span * 0.08; yMax += span * 0.08;
      var n = rows.length;
      var x = function(i) { return padL + (n === 1 ? 0 : i / (n - 1)) * (W - padL - padR); };
      var y = function(v) { return padT + (1 - (v - yMin) / (yMax - yMin)) * (H - padT - padB); };

      var g = "";
      for (var k = 0; k <= 3; k++) {
        var v = yMin + (yMax - yMin) * k / 3;
        g += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" stroke="#1e2433" stroke-width="1"/>' +
             '<text x="' + (padL - 5) + '" y="' + (y(v) + 3).toFixed(1) + '" fill="#64748b" font-size="10" text-anchor="end">' + v.toFixed(1) + '%</text>';
      }
      g += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" stroke="#475569" stroke-width="1" stroke-dasharray="3,3"/>';
      g += '<text x="' + padL + '" y="' + (H - 6) + '" fill="#64748b" font-size="10">' + esc(rows[0].d) + '</text>' +
           '<text x="' + (W - padR) + '" y="' + (H - 6) + '" fill="#64748b" font-size="10" text-anchor="end">' + esc(rows[n - 1].d) + '</text>';

      var lineOf = function(key) {
        var d = "", pen = false;
        rows.forEach(function(r, i) {
          var v = r[key];
          if (v === null || v === undefined || isNaN(v)) { pen = false; return; }
          d += (pen ? "L" : "M") + x(i).toFixed(1) + "," + y(v).toFixed(1);
          pen = true;
        });
        return d;
      };

      var legendHtml = "", pathsHtml = "", dotsHtml = "";
      lines.forEach(function(ln, li) {
        pathsHtml += '<path d="' + lineOf(ln.key) + '" fill="none" stroke="' + ln.color + '" stroke-width="2"' + (ln.dash ? ' stroke-dasharray="' + ln.dash + '"' : '') + ' stroke-linejoin="round" stroke-linecap="round"/>';
        dotsHtml += '<circle id="pcm-' + li + '" r="4" fill="' + ln.color + '" stroke="#141721" stroke-width="2" style="display:none"/>';
        legendHtml += '<span style="display:inline-flex;align-items:center;gap:4px;margin-right:10px;font-size:11px;color:#94a3b8"><i style="width:9px;height:9px;border-radius:50%;background:' + ln.color + ';display:inline-block"></i>' + esc(ln.label) + '</span>';
      });
      var cross = '<g id="pcm-cross" style="display:none"><line id="pcm-line" y1="' + padT + '" y2="' + (H - padB) + '" stroke="#64748b" stroke-width="1"/>' + dotsHtml + '</g>';
      var overlayKeyFull = overlayKey ? ("mine_" + overlayKey) : null;
      var overlay = overlayKeyFull ? buildPerfOverlay_(rows, rows.map(function(r) { return r[overlayKeyFull]; }), x, y, padT, padB, H) : { bg: "", fg: "", legendExtra: "" };
      if (overlay.legendExtra) legendHtml += overlay.legendExtra;

      el.innerHTML = '<div class="perf-legend-multi" style="display:flex;flex-wrap:wrap;margin-bottom:4px">' + legendHtml + '</div><svg viewBox="0 0 ' + W + ' ' + H + '" height="' + H + '" role="img" aria-label="多錢袋績效比較">' + overlay.bg + g + pathsHtml + overlay.fg + cross +
        '<rect id="pcm-hit" x="' + padL + '" y="0" width="' + (W - padL - padR) + '" height="' + H + '" fill="transparent"/></svg>';

      var svg = el.querySelector("svg"), hit = el.querySelector("#pcm-hit"), tip = document.getElementById("perf-tip");
      var crossG = el.querySelector("#pcm-cross");
      var move = function(evt) {
        var rect = svg.getBoundingClientRect();
        var cx = (evt.touches ? evt.touches[0].clientX : evt.clientX) - rect.left;
        var sx = cx * (W / rect.width);
        var i = Math.round((sx - padL) / (W - padL - padR) * (n - 1));
        i = Math.max(0, Math.min(n - 1, i));
        var r = rows[i];
        crossG.style.display = "";
        el.querySelector("#pcm-line").setAttribute("x1", x(i)); el.querySelector("#pcm-line").setAttribute("x2", x(i));
        var tipHtml = '<div class="tip-date">' + esc(r.d) + '</div>';
        lines.forEach(function(ln, li) {
          var v = r[ln.key];
          var dot = el.querySelector("#pcm-" + li);
          if (v === null || v === undefined || isNaN(v)) { dot.style.display = "none"; return; }
          dot.style.display = ""; dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(v));
          tipHtml += '<div><i class="swatch" style="background:' + ln.color + '"></i> ' + esc(ln.label) + ' ' + fmtPct(v) + '</div>';
        });
        tip.innerHTML = tipHtml;
        tip.style.display = "block";
        var px = x(i) * (rect.width / W);
        var tw = tip.offsetWidth;
        tip.style.left = Math.max(4, Math.min(rect.width - tw - 4, px + 12)) + "px";
        tip.style.top = "30px";
      };
      var leave = function() { crossG.style.display = "none"; tip.style.display = "none"; };
      hit.addEventListener("mousemove", move);
      hit.addEventListener("touchstart", move, { passive: true });
      hit.addEventListener("touchmove", move, { passive: true });
      hit.addEventListener("mouseleave", leave);
      hit.addEventListener("touchend", function() { setTimeout(leave, 1500); });
    }

    /* ★ 今日損益日內走勢圖 (固定 09:00~13:30 每分鐘一格時間軸，沒資料的分鐘留空) ★ */
    function fmtMoneyShort_(v) {
      var sign = v < 0 ? "-" : "";
      var av = Math.abs(v);
      if (av >= 10000) return sign + (av / 10000).toFixed(1) + "萬";
      return sign + Math.round(av);
    }

    /* 把實際抓到的資料點對應到 09:00~13:30 每分鐘一格的固定時間軸上，沒資料的分鐘 pnl/rate 為 null */
    function buildFullDayIntradaySlots_(rawPts) {
      var map = {};
      (rawPts || []).forEach(function(p) { map[p.t] = p; });
      var slots = [];
      for (var h = 9; h <= 13; h++) {
        var mEnd = (h === 13) ? 30 : 59;
        for (var m = 0; m <= mEnd; m++) {
          var t = (h < 10 ? "0" + h : "" + h) + ":" + (m < 10 ? "0" + m : "" + m);
          var hit = map[t];
          slots.push({ t: t, pnl: hit ? hit.pnl : null, rate: hit ? hit.rate : null });
        }
      }
      return slots;
    }

    function renderTodayPnlChart(data) {
      var el = document.getElementById("today-pnl-chart");
      if (!el) return;
      var pts = (data && data.intraday) || [];
      drawTodayPnlChart(el, pts);
    }

    function drawTodayPnlChart(el, rawPts) {
      if (!rawPts || rawPts.length < 1) {
        el.innerHTML = '<div class="empty-box" style="padding:18px 10px;">📉 今日尚無走勢資料（開盤後每分鐘自動記錄一筆）</div>';
        return;
      }
      var pts = buildFullDayIntradaySlots_(rawPts); // 固定時間軸，長度恆為 271 (09:00~13:30)
      var n = pts.length;
      var W = Math.max(280, el.clientWidth || 340), H = 150;
      var padL = 46, padR = 10, padT = 10, padB = 20;
      var presentVals = [];
      pts.forEach(function(p) { if (p.pnl !== null) presentVals.push(p.pnl); });
      var vals = presentVals.concat([0]);
      var yMin = Math.min.apply(null, vals), yMax = Math.max.apply(null, vals);
      var span = (yMax - yMin) || 1;
      yMin -= span * 0.1; yMax += span * 0.1;
      var x = function(i) { return padL + i / (n - 1) * (W - padL - padR); };
      var y = function(v) { return padT + (1 - (v - yMin) / (yMax - yMin)) * (H - padT - padB); };

      var lastPresent = null;
      for (var li = n - 1; li >= 0; li--) { if (pts[li].pnl !== null) { lastPresent = pts[li]; break; } }
      var lineColor = lastPresent && lastPresent.pnl > 0 ? "#e5484d" : (lastPresent && lastPresent.pnl < 0 ? "#30a46c" : "#94a3b8"); // 紅漲綠跌
      var fillColor = lastPresent && lastPresent.pnl > 0 ? "rgba(229,72,77,0.14)" : (lastPresent && lastPresent.pnl < 0 ? "rgba(48,164,108,0.14)" : "rgba(148,163,184,0.1)");

      var g = "";
      for (var k = 0; k <= 3; k++) {
        var v = yMin + (yMax - yMin) * k / 3;
        g += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" stroke="#1e2433" stroke-width="1"/>' +
             '<text x="' + (padL - 5) + '" y="' + (y(v) + 3).toFixed(1) + '" fill="#64748b" font-size="10" text-anchor="end">' + fmtMoneyShort_(v) + '</text>';
      }
      g += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" stroke="#475569" stroke-width="1" stroke-dasharray="3,3"/>';
      // X 軸固定顯示開盤/收盤時間，不隨實際資料的起訖點變動
      g += '<text x="' + padL + '" y="' + (H - 5) + '" fill="#64748b" font-size="10">09:00</text>' +
           '<text x="' + (W - padR) + '" y="' + (H - 5) + '" fill="#64748b" font-size="10" text-anchor="end">13:30</text>';

      // 依「連續有資料」的區段分別畫線與面積，中間沒資料的分鐘自然留白斷開
      var segments = [], cur = null;
      for (var i = 0; i < n; i++) {
        if (pts[i].pnl !== null) {
          if (!cur) { cur = []; segments.push(cur); }
          cur.push(i);
        } else {
          cur = null;
        }
      }
      var lineD = "", areaD = "";
      segments.forEach(function(seg) {
        var segLine = "";
        seg.forEach(function(i, k2) {
          segLine += (k2 === 0 ? "M" : "L") + x(i).toFixed(1) + "," + y(pts[i].pnl).toFixed(1);
        });
        lineD += segLine;
        var x0 = x(seg[0]).toFixed(1), x1 = x(seg[seg.length - 1]).toFixed(1), yBase = y(yMin).toFixed(1);
        areaD += segLine + " L" + x1 + "," + yBase + " L" + x0 + "," + yBase + " Z";
      });

      var path = (areaD ? '<path d="' + areaD + '" fill="' + fillColor + '" stroke="none"/>' : "") +
                 (lineD ? '<path d="' + lineD + '" fill="none" stroke="' + lineColor + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' : "");
      var cross = '<g id="tpc-cross" style="display:none"><line id="tpc-line" y1="' + padT + '" y2="' + (H - padB) + '" stroke="#64748b" stroke-width="1"/>' +
        '<circle id="tpc-dot" r="4" fill="' + lineColor + '" stroke="#141721" stroke-width="2"/></g>';

      el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" height="' + H + '" role="img" aria-label="今日損益走勢圖">' + g + path + cross +
        '<rect id="tpc-hit" x="' + padL + '" y="0" width="' + (W - padL - padR) + '" height="' + H + '" fill="transparent"/></svg>';

      var svg = el.querySelector("svg"), hit = el.querySelector("#tpc-hit"), tip = document.getElementById("today-pnl-tip");
      var crossG = el.querySelector("#tpc-cross"), dot = el.querySelector("#tpc-dot");
      var move = function(evt) {
        var rect = svg.getBoundingClientRect();
        var cx = (evt.touches ? evt.touches[0].clientX : evt.clientX) - rect.left;
        var sx = cx * (W / rect.width);
        var i = Math.round((sx - padL) / (W - padL - padR) * (n - 1));
        i = Math.max(0, Math.min(n - 1, i));
        var p = pts[i];
        crossG.style.display = "";
        el.querySelector("#tpc-line").setAttribute("x1", x(i)); el.querySelector("#tpc-line").setAttribute("x2", x(i));
        if (p.pnl === null) {
          dot.style.display = "none";
        } else {
          dot.style.display = "";
          dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(p.pnl));
        }
        if (!tip) return;
        tip.innerHTML = '<div class="tip-date">' + esc(p.t) + '</div>' +
          (p.pnl === null
            ? '<div style="color:#64748b">尚無資料</div>'
            : '<div style="color:' + (p.pnl > 0 ? "#e5484d" : p.pnl < 0 ? "#30a46c" : "#94a3b8") + '">' + fmtMoney(p.pnl) + ' (' + fmtPct(p.rate) + ')</div>');
        tip.style.display = "block";
        var px = x(i) * (rect.width / W);
        var tw = tip.offsetWidth;
        tip.style.left = Math.max(4, Math.min(rect.width - tw - 4, px + 12)) + "px";
        tip.style.top = "6px";
      };
      var leave = function() { crossG.style.display = "none"; if (tip) tip.style.display = "none"; };
      hit.addEventListener("mousemove", move);
      hit.addEventListener("touchstart", move, { passive: true });
      hit.addEventListener("touchmove", move, { passive: true });
      hit.addEventListener("mouseleave", leave);
      hit.addEventListener("touchend", function() { setTimeout(leave, 1500); });
    }

    window.addEventListener("resize", function() {
      if (currentTab === "perf") renderPerf(currentData);
      if (currentData) renderTodayPnlChart(currentData);
    });

    function renderSparkline(trend, refPrice, isUp, isDown) {
      if (!trend || trend.length < 2) return "";
      var prices = trend.map(function(p){ return parseFloat(p); }).filter(function(p){ return !isNaN(p) && p > 0; });
      if (prices.length < 2) return "";
      var ref = parseFloat(refPrice) || prices[0];
      var maxP = Math.max.apply(null, prices);
      var minP = Math.min.apply(null, prices);
      var diff = Math.max(Math.abs(maxP - ref), Math.abs(minP - ref));
      if (diff === 0) diff = ref * 0.005;
      var yMin = ref - diff, yMax = ref + diff;
      var w = 100, h = 36;
      var isPaper = (typeof themeMode !== "undefined" && themeMode === "paper");
      var strokeColor = isUp ? (isPaper ? "#a1402f" : "#ff5252") : (isDown ? (isPaper ? "#3f6b4a" : "#4caf50") : "#94a3b8");
      var refLineColor = isPaper ? "#c9b98f" : "#374151";
      var refY = h - ((ref - yMin) / (yMax - yMin) * h);
      var pts = [];
      for (var i = 0; i < prices.length; i++) {
        var x = (i / (prices.length - 1)) * w;
        var y = h - ((prices[i] - yMin) / (yMax - yMin) * h);
        pts.push(x.toFixed(1) + "," + y.toFixed(1));
      }
      return '<svg viewBox="0 0 ' + w + ' ' + h + '"><line x1="0" y1="' + refY.toFixed(1) + '" x2="' + w + '" y2="' + refY.toFixed(1) + '" stroke="' + refLineColor + '" stroke-dasharray="2,2" stroke-width="1"/><polyline fill="none" stroke="' + strokeColor + '" stroke-width="2" points="' + pts.join(" ") + '"/></svg>';
    }

    /* ★ 收益四段階梯色階判定 ★ */
    function getPnlTier(pnlRateStr) {
      if (!pnlRateStr || pnlRateStr === "-") {
        return { badgeClass: "pnl-badge-flat", textClass: "text-flat" };
      }
      var s = String(pnlRateStr).replace(/[%+,\\s]/g, "");
      var num = parseFloat(s);
      if (isNaN(num) || num === 0) {
        return { badgeClass: "pnl-badge-flat", textClass: "text-flat" };
      }
      if (num >= 15.0) {
        return { badgeClass: "pnl-badge-deep-up", textClass: "text-deep-up" };
      } else if (num > 0) {
        return { badgeClass: "pnl-badge-light-up", textClass: "text-light-up" };
      } else if (num > -15.0) {
        return { badgeClass: "pnl-badge-light-down", textClass: "text-light-down" };
      } else {
        return { badgeClass: "pnl-badge-deep-down", textClass: "text-deep-down" };
      }
    }

    function getActionClass(action) {
      if (!action) return "act-default";
      if (action.indexOf("買") !== -1 || action.indexOf("加碼") !== -1) return "act-buy";
      if (action.indexOf("續抱") !== -1) return "act-hold";
      if (action.indexOf("賣") !== -1 || action.indexOf("減碼") !== -1) return "act-sell";
      return "act-default";
    }

    /* ★ 展開/收合卡片 (支援傳入元素 this) ★ */
    function toggleCompany(el) {
      var card = (el && el.closest) ? el.closest(".comp-card") : (document.getElementById("comp-card-" + el) || el);
      if (!card) return;
      var key = card.getAttribute("data-comp-key") || card.id.replace("comp-card-", "");
      if (card.classList.contains("expanded")) {
        card.classList.remove("expanded");
        if (key) delete expandedCompanyKeys[key];
      } else {
        card.classList.add("expanded");
        if (key) expandedCompanyKeys[key] = true;
      }
      try {
        localStorage.setItem("APP_EXPANDED_COMPANIES", JSON.stringify(expandedCompanyKeys));
      } catch (e) {}
    }

    function toggleAllCompanies(expand) {
      var cards = document.querySelectorAll(".comp-card");
      cards.forEach(function(card) {
        var k = card.getAttribute("data-comp-key");
        if (expand) {
          card.classList.add("expanded");
          if (k) expandedCompanyKeys[k] = true;
        } else {
          card.classList.remove("expanded");
          if (k) delete expandedCompanyKeys[k];
        }
      });
      try {
        localStorage.setItem("APP_EXPANDED_COMPANIES", JSON.stringify(expandedCompanyKeys));
      } catch (e) {}
    }

    function onSearchCompany(query) {
      var q = (query || "").trim().toLowerCase();
      var clearBtn = document.getElementById("search-clear");
      if (clearBtn) clearBtn.style.display = q ? "block" : "none";
      var cards = document.querySelectorAll(".comp-card");
      var visibleCount = 0;
      cards.forEach(function(card) {
        var kw = card.getAttribute("data-keywords") || "";
        if (!q || kw.indexOf(q) !== -1) {
          card.style.display = "block";
          visibleCount++;
        } else {
          card.style.display = "none";
        }
      });
      var nStats = document.getElementById("news-stats");
      if (nStats) {
        nStats.innerText = q ? ("搜尋「" + q + "」找到 " + visibleCount + " 家公司") : ("共 " + cards.length + " 家公司");
      }
    }

    function clearSearch() {
      var input = document.getElementById("comp-search");
      if (input) { input.value = ""; onSearchCompany(""); }
    }

    function renderUI(data, holdingsOnly) {
      if (!data) return;
      document.getElementById("btn-icon").innerText = "🔄";
      document.getElementById("time-label").innerText = data.updateTime || "";
      updateAutoBadge();

      var p = data.portfolio || {};
      var uPnlClass = p.isProfit ? "text-up" : (p.isLoss ? "text-down" : "text-flat");
      var cPnlClass = p.isCombinedProfit ? "text-up" : (p.isCombinedLoss ? "text-down" : "text-flat");
      var rNum = parseFloat(String(p.realizedPnl || 0).replace(/,/g,"")) || 0;
      var rPnlClass = rNum > 0 ? "text-up" : (rNum < 0 ? "text-down" : "text-flat");

      document.getElementById("port-summary").innerHTML =
        '<div class="port-header"><span>持股未結損益 (未實現)</span><span>' + esc(p.unrealizedRate || "0%") + '</span></div>' +
        '<div class="port-pnl ' + uPnlClass + '">' + esc(p.unrealizedPnl || "0") + '</div>' +
        '<div class="today-row"><span class="today-label">今日損益</span><span><span class="today-val ' + colorClass(p.isTodayProfit, p.isTodayLoss) + '">$' + esc(p.todayPnl || "0") + '</span>' +
          '<span class="today-rate ' + colorClass(p.isTodayProfit, p.isTodayLoss) + '">' + esc(p.todayRate || "") + '</span></span></div>' +
        (p.todayQuoteMissing > 0 ? '<div class="today-note">※ ' + p.todayQuoteMissing + ' 檔不在 list 清單，未計入今日損益</div>' : '') +
        '<div class="perf-chart-card today-chart-card">' +
          '<div class="today-chart-label">📉 今日損益走勢</div>' +
          '<div id="today-pnl-chart"></div>' +
          '<div id="today-pnl-tip" class="perf-tip"></div>' +
        '</div>' +
        '<div class="pnl-duo-grid">' +
          '<div class="duo-item"><span class="duo-label">已實現損益</span><span class="duo-val ' + rPnlClass + '">$' + esc(p.realizedPnl || "0") + '</span></div>' +
          '<div class="duo-item"><span class="duo-label">總累計損益(未結+已實現)</span><span class="duo-val ' + cPnlClass + '">$' + esc(p.totalCombinedPnl || "0") + '</span></div>' +
        '</div>' +
        '<div class="port-sub-grid"><span>總成本:<b>$' + esc(p.totalCost || "0") + '</b></span><span>總現值:<b>$' + esc(p.totalValue || "0") + '</b></span></div>';

      renderTodayPnlChart(data);

      var mb = document.getElementById("market-banner");
      var mHtml = "";
      if (data.market && data.market.twse) {
        var m1 = data.market.twse;
        var c1 = m1.isUp ? "text-up" : (m1.isDown ? "text-down" : "text-flat");
        mHtml += '<div class="market-card"><div><div class="market-title">加權指數</div><div class="market-value ' + c1 + '">' + esc(m1.price) + '</div><div class="market-change ' + c1 + '">' + esc(m1.highLow) + ' (' + esc(m1.rate) + ')</div></div><div class="market-sparkline">' + renderSparkline(m1.trend, m1.refPrice, m1.isUp, m1.isDown) + '</div></div>';
      }
      if (data.market && data.market.tpex) {
        var m2 = data.market.tpex;
        var c2 = m2.isUp ? "text-up" : (m2.isDown ? "text-down" : "text-flat");
        mHtml += '<div class="market-card"><div><div class="market-title">櫃買指數</div><div class="market-value ' + c2 + '">' + esc(m2.price) + '</div><div class="market-change ' + c2 + '">' + esc(m2.highLow) + ' (' + esc(m2.rate) + ')</div></div><div class="market-sparkline">' + renderSparkline(m2.trend, m2.refPrice, m2.isUp, m2.isDown) + '</div></div>';
      }
      if (data.market && data.market.vix) {
        var m3 = data.market.vix;
        var c3 = m3.isUp ? "text-up" : (m3.isDown ? "text-down" : "text-flat");
        mHtml += '<div class="market-card"><div><div class="market-title">VIX波動率</div><div class="market-value ' + c3 + '">' + esc(m3.price) + '</div><div class="market-change ' + c3 + '">' + esc(m3.highLow) + ' (' + esc(m3.rate) + ')</div></div></div>';
      }
      mb.innerHTML = mHtml;

      /* ★ 持股清單 (可切換排序) ★ */
      renderStocks(data);
      renderWatchlist(data);
      if (holdingsOnly) return; // 自動更新只刷新「我的持股」，不動財報動態與績效 (保留搜尋與展開狀態)
      if (currentTab === "perf") renderPerf(data);
      renderIntel(data);

      /* ★ 渲染公司手風琴清單（保持展開收合狀態）★ */
      var nl = document.getElementById("news-list");
      var nBadge = document.getElementById("news-badge");
      var nStats = document.getElementById("news-stats");
      var comps = data.companies || [];
      if (comps.length > 0) {
        nBadge.innerText = comps.length + "家";
        var totalReps = 0;
        var cHtml = "";
        var hasSavedState = Object.keys(expandedCompanyKeys).length > 0;
        comps.forEach(function(c, idx) {
          totalReps += c.count || 0;
          var compKey = String(c.code || c.name || idx).replace(/[^0-9A-Za-z\u4e00-\u9fa5_-]/g, "");
          var isExpanded = hasSavedState ? !!expandedCompanyKeys[compKey] : (idx === 0);
          if (!hasSavedState && idx === 0) {
            expandedCompanyKeys[compKey] = true;
          }
          var expClass = isExpanded ? " expanded" : "";
          var actClass = getActionClass(c.latestAction);
          var rtBlock = "";
          if (c.rtPrice) {
            var rClass = c.isUp ? "text-up" : (c.isDown ? "text-down" : "text-flat");
            rtBlock = '<div class="comp-rt"><span class="comp-price">$' + esc(c.rtPrice) + '</span><span class="comp-rate ' + rClass + '">' + esc(c.rtRate || "") + '</span></div>';
          }
          var timelineHtml = "";
          (c.reports || []).forEach(function(rep) {
            var rActClass = getActionClass(rep.action);
            var targetSpan = (rep.target && rep.target !== "－") ? '<span class="rep-target-val">🎯 目標: ' + esc(rep.target) + '</span>' : "";
            var posSpan = (rep.position && rep.position !== "－") ? '<span class="rep-pos-val">💼 建議: ' + esc(rep.position) + '</span>' : "";
            var priceSpan = (rep.price && rep.price !== "－") ? '<span class="rep-price-val">🏷️ 市價: ' + esc(rep.price) + '</span>' : "";
            var summaryBox = rep.summary ? '<div class="rep-summary">' + esc(rep.summary) + '</div>' : "";
            timelineHtml += '<div class="report-node"><div class="node-dot"></div><div class="report-card"><div class="rep-header"><div class="rep-date-action"><span class="rep-date">' + esc(rep.date || "") + '</span>' + (rep.action ? '<span class="badge-action ' + rActClass + '">' + esc(rep.action) + '</span>' : "") + '</div><div class="rep-targets">' + targetSpan + posSpan + priceSpan + '</div></div>' + summaryBox + '</div></div>';
          });
          var kw = (c.code + " " + c.name + " " + c.latestAction + " " + (c.reports ? c.reports.map(function(r){ return r.summary; }).join(" ") : "")).toLowerCase();
          cHtml += '<div class="comp-card' + expClass + '" id="comp-card-' + compKey + '" data-comp-key="' + compKey + '" data-keywords="' + esc(kw) + '"><div class="comp-header" onclick="toggleCompany(this)"><div class="comp-left">' + (c.code ? '<span class="comp-code">' + esc(c.code) + '</span>' : "") + '<span class="comp-name">' + esc(c.name) + '</span>' + (c.latestAction && c.latestAction !== "-" ? '<span class="badge-action ' + actClass + '">' + esc(c.latestAction) + '</span>' : "") + '<span class="comp-count">' + esc(c.count) + '則</span></div><div class="comp-right">' + rtBlock + '<span class="comp-date">' + esc(c.latestDate ? c.latestDate.replace(/^\\d{4}\\./, "") : "") + '</span><span class="comp-arrow">▼</span></div></div><div class="comp-body"><div class="report-timeline">' + timelineHtml + '</div></div></div>';
        });
        nl.innerHTML = cHtml;
        if (nStats) nStats.innerText = "共 " + comps.length + " 家追蹤公司，累計 " + totalReps + " 則動態";
      } else {
        nBadge.innerText = "0";
        nl.innerHTML = '<div class="empty-box">📰 試算表「財訊」目前尚無內容資料</div>';
        if (nStats) nStats.innerText = "";
      }
    }

    /* ★ 讀取資料：scope = "holdings" 只抓我的持股頁所需資料；其他 = 全部 ★ */
    /* pocket 省略時預設用目前畫面的 currentPocket，「全部更新」會明確指定 "1"/"2" 各抓一次 */
    function requestData(force, scope, pocket, onOk, onFail) {
      var pk = pocket || currentPocket;
      if (IS_GAS) {
        google.script.run
          .withSuccessHandler(function(d) { if (d) onOk(d); else onFail("empty"); })
          .withFailureHandler(function() { onFail("network"); })
          .getMobileWatchlistData(force === true, scope || "", pk);
      } else if (apiCfg.url && apiCfg.token) {
        var u = apiCfg.url + (apiCfg.url.indexOf("?") === -1 ? "?" : "&") + "api=json" +
          "&token=" + encodeURIComponent(apiCfg.token || "") + (force === true ? "&refresh=1" : "") +
          (scope ? "&scope=" + scope : "") + "&pocket=" + encodeURIComponent(pk || "1") + "&_=" + Date.now();
        fetch(u, { cache: "no-store" })
          .then(function(r) { return r.json(); })
          .then(function(d) { if (d && d.error) onFail("auth"); else onOk(d); })
          .catch(function() { onFail("network"); });
      } else {
        onFail("config");
      }
    }

    /* ★ s19 §1 & s19b：獨立網頁版檢查同網站 version.json 是否存在更新版號（IS_GAS 為 true 時不檢查；點擊時以 URLSearchParams 設 v=<遠端版號> 並保留既有參數與 hash）★ */
    var latestRemoteVersion_ = "";
    function reloadToLatestVersion_(verOverride) {
      var targetVer = verOverride !== undefined ? verOverride : latestRemoteVersion_;
      var nextUrl = buildVersionReloadUrl_(
        location && location.pathname,
        location && location.search,
        location && location.hash,
        targetVer
      );
      if (!nextUrl) return false;
      if (location && typeof location.replace === "function") {
        location.replace(nextUrl);
      }
      return true;
    }

    function checkRemoteVersion_() {
      if (IS_GAS) return;
      if (typeof fetch !== "function") return;
      var banner = document.getElementById("version-update-banner");
      var clearBanner = function() {
        latestRemoteVersion_ = "";
        if (banner) {
          banner.style.display = "none";
          banner.innerHTML = "";
        }
      };
      try {
        Promise.resolve(fetch("version.json?_=" + Date.now(), { cache: "no-store" }))
          .then(function(r) {
            if (!r || !r.ok) {
              clearBanner();
              return null;
            }
            return typeof r.json === "function" ? r.json() : null;
          })
          .then(function(d) {
            if (!d || typeof d.version !== "string") {
              clearBanner();
              return;
            }
            var parsedRemote = parseAppVersion_(d.version);
            if (!parsedRemote) {
              clearBanner();
              return;
            }
            var cmp = compareAppVersions_(parsedRemote.normalized, PAGE_APP_VERSION);
            if (cmp !== null && cmp > 0) {
              latestRemoteVersion_ = parsedRemote.normalized;
              if (banner) {
                banner.innerHTML = "🔄 有新版 v" + esc(parsedRemote.normalized) + "，請重新整理";
                banner.style.display = "block";
              }
            } else {
              clearBanner();
            }
          })
          .catch(function() {
            clearBanner();
          });
      } catch (e) {
        clearBanner();
      }
    }

    /* ★ 全部更新 (按鈕、首次載入)：持股、觀察清單、大盤、財報動態、績效全部重抓 ★
       強制刷新時，不管目前在看哪個錢袋，錢袋1、錢袋2 都會一起強制重新計算，
       這樣更新完之後不管切去哪個錢袋畫面都是最新的，不用各自再按一次 ★ */
    function fetchLatestData(force) {
      checkRemoteVersion_();
      var btn = document.getElementById("btn-refresh");
      var icon = document.getElementById("btn-icon");
      var label = document.getElementById("time-label");
      icon.innerText = "⏳";
      label.innerText = "更新中...";
      btn.style.opacity = "0.7";

      function showResult(d) {
        btn.style.opacity = "1";
        currentData = d;
        cachePocketData(d);
        renderUI(d);
      }
      function showFail(reason) {
        btn.style.opacity = "1";
        if (reason === "config") { icon.innerText = "⚙️"; label.innerText = "尚未設定"; openSettings(); return; }
        icon.innerText = "❌";
        if (reason === "auth") { label.innerText = "權杖錯誤"; openSettings("權杖不正確，請重新輸入"); return; }
        label.innerText = "連線失敗";
      }

      if (force === true) {
        var results = {};
        var remaining = 2;
        var failReason = null;
        function done(pk, err, d) {
          if (!err) { results[pk] = d; cachePocketData(d); } else failReason = failReason || err;
          remaining--;
          if (remaining > 0) return;
          if (currentPocket === "1" || currentPocket === "2") {
            if (results[currentPocket]) showResult(results[currentPocket]);
            else showFail(failReason || "network");
            // 順便把「合計」也重新組合好放進快取，之後切過去才能秒切
            requestData(false, "", "combined", cachePocketData, function() {});
          } else {
            // 合計畫面：底層兩個錢袋的快取都剛被強制刷新過，這裡不用再強制，直接組合最新結果即可
            requestData(false, "", "combined", showResult, showFail);
          }
        }
        requestData(true, "", "1", function(d) { done("1", null, d); }, function(r) { done("1", r, null); });
        requestData(true, "", "2", function(d) { done("2", null, d); }, function(r) { done("2", r, null); });
      } else {
        requestData(force, "", currentPocket, showResult, showFail);
      }
    }

    /* ★ 盤中自動更新：只更新「我的持股」(大盤、帳戶總覽、持股清單) ★ */
    var autoBusy = false;
    function refreshHoldings() {
      if (autoBusy) return;
      autoBusy = true;
      requestData(false, "holdings", currentPocket, function(d) {
        autoBusy = false;
        if (!currentData) currentData = {};
        ["updateTime", "portfolio", "market", "stocks", "marketClosedToday", "intraday"].forEach(function(k) {
          if (d[k] !== undefined) currentData[k] = d[k];
        });
        cachePocketData(currentData);
        renderUI(currentData, true);
      }, function() { autoBusy = false; });
    }

    /* 台北時間是否在盤中 (週一~五 09:00~13:50)；今日確定休市則不更新。
       13:50 (而非 13:30/13:35) 是配合後端同步截止點延後的理由：VIX 在收盤前後官方報價
       本身會有一段修正，太早停止自動刷新會讓網頁卡在修正前的舊數字。 */
    function taipeiNow() {
      var n = new Date();
      return new Date(n.getTime() + n.getTimezoneOffset() * 60000 + 8 * 3600000);
    }
    // 註：這裡只看「行事曆」(週一~五 09:00~13:35)，故意不檢查 marketClosedToday。
    // 原因：如果拿 currentData.marketClosedToday 當作「要不要繼續自動刷新」的條件，
    // 一旦某次讀到的資料裡這個欄位剛好是 true (例如頁面一開始載入時剛好卡到舊狀態)，
    // 之後就再也不會呼叫 refreshHoldings() 去要新資料──而這個欄位本身只有重新要資料
    // 才會更新，等於整個自動刷新永遠卡死，必須手動重新整理網頁才能恢復。
    // 把「是否自動刷新」跟「是否顯示休市」分開，才不會互相卡住。
    function isMarketHours() {
      var t = taipeiNow();
      var dow = t.getDay(), hm = t.getHours() * 100 + t.getMinutes();
      if (dow === 0 || dow === 6) return false;
      if (hm < 900 || hm > 1350) return false;
      return true;
    }
    function updateAutoBadge() {
      var b = document.getElementById("auto-badge");
      if (!b) return;
      if (!isMarketHours()) { b.className = "auto-badge"; b.innerText = "● 非盤中"; }
      else if (currentData && currentData.marketClosedToday) { b.className = "auto-badge"; b.innerText = "● 今日休市"; }
      else { b.className = "auto-badge on"; b.innerText = "● 盤中自動"; }
    }

    /* ★ 獨立網頁版連線設定：支援網址 #api=...&token=... 一次帶入 ★ */
    var IS_GAS = (typeof google !== "undefined" && google.script && google.script.run);
    var apiCfg = { url: FIXED_API_URL || lsGet("APP_API_URL", ""), token: lsGet("APP_API_TOKEN", "") };
    function readHashConfig() {
      if (!location.hash || location.hash.length < 2) return false;
      var params = {};
      location.hash.slice(1).split("&").forEach(function(kv) {
        var i = kv.indexOf("=");
        if (i > 0) params[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
      });
      if (params.api && !FIXED_API_URL) { apiCfg.url = params.api; lsSet("APP_API_URL", params.api); }
      if (params.token) { apiCfg.token = params.token; lsSet("APP_API_TOKEN", params.token); }
      try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
      return !!(params.api || params.token);
    }
    readHashConfig();
    window.addEventListener("hashchange", function() {
      if (readHashConfig()) { closeSettings(); fetchLatestData(false); }
    });

    function openSettings(msg) {
      document.getElementById("settings-box").style.display = "block";
      document.getElementById("cfg-url").value = apiCfg.url || "";
      document.getElementById("cfg-url").style.display = FIXED_API_URL ? "none" : "";
      document.getElementById("cfg-token").value = apiCfg.token || "";
      document.getElementById("cfg-msg").innerText = msg || "";
    }
    function closeSettings() { document.getElementById("settings-box").style.display = "none"; }
    function saveSettings() {
      apiCfg.url = FIXED_API_URL || document.getElementById("cfg-url").value.trim();
      apiCfg.token = document.getElementById("cfg-token").value.trim();
      lsSet("APP_API_URL", apiCfg.url);
      lsSet("APP_API_TOKEN", apiCfg.token);
      closeSettings();
      fetchLatestData(false);
    }

    if (!IS_GAS) document.getElementById("btn-settings").style.display = "";

    renderPocketSwitch();
    if (currentData && currentData.pocket === currentPocket) {
      checkRemoteVersion_();
      cachePocketData(currentData);
      renderUI(currentData);
    }
    else fetchLatestData(false);
    // 背景偷偷把其他錢袋的資料也先抓好，之後切換就能秒切畫面不用等
    setTimeout(prefetchOtherPockets, 1500);
    /* 自動刷新讀取伺服器快取 (試算表約每分鐘才更新一次)；手動按鈕才強制刷新 */
    /* 每 30 秒檢查一次：盤中、頁面在前景、已設定連線時，才自動更新「我的持股」 */
    function canAutoRefresh() {
      var settingsOpen = document.getElementById("settings-box").style.display === "block";
      return isMarketHours() && document.visibilityState !== "hidden" && !settingsOpen &&
        (IS_GAS || (apiCfg.url && apiCfg.token));
    }
    setInterval(function() {
      updateAutoBadge();
      if (canAutoRefresh()) refreshHoldings();
    }, 30000);
    document.addEventListener("visibilitychange", function() {
      if (document.visibilityState === "visible" && canAutoRefresh()) refreshHoldings();
    });
  </script>
</body>
</html>`;
}

// ============================================================================
// 注意 / 處置 風險提示 (資料來源：證交所、櫃買中心官方公開資料)
// 流程：collectAttentionDisposition() 每日盤後抓取 → 寫入「注意處置紀錄」→ 依「注意處置設定」的參數
//       算出每檔風險等級 → 寫入「注意處置狀態」→ getMobileWatchlistData 以 result.alerts 回傳給網頁與小工具。
// 上市(證交所)端點已用官方 swagger 與實際回應確認；上櫃(櫃買)端點尚未驗證，
// 請先執行 testAttentionFetch()，到「執行紀錄」確認各來源是否抓得到資料。
// ============================================================================
var ALERT_LOG_SHEET = "注意處置紀錄";
var ALERT_CFG_SHEET = "注意處置設定";
var ALERT_STATUS_SHEET = "注意處置狀態";
var ALERT_LOG_HEADERS = ["日期", "市場", "類型", "代號", "名稱", "說明", "處置起", "處置迄", "寫入時間"];
var ALERT_STATUS_HEADERS = ["代號", "名稱", "市場", "等級", "標籤", "原因", "連續", "近10日", "近30日", "處置起", "處置迄", "基準日", "注意日明細", "計算窗口", "圖表資料"];
var ALERT_DETAIL_SHEET = "注意日明細";
var ALERT_DETAIL_HEADERS = ["代號", "名稱", "日期", "類型", "款別", "計入處置", "近10日內", "日期檢查", "說明摘要"];
var ALERT_KEEP_DAYS = 120;
var ALERT_TWSE_BASE = "https://openapi.twse.com.tw/v1/announcement";
// 櫃買端點 (未驗證)：依序嘗試，第一個抓得到資料的就採用。{s}/{e} 會換成 yyyy/MM/dd 的起訖日。
var ALERT_TPEX_URLS = {
  notice: [
    "https://www.tpex.org.tw/openapi/v1/tpex_trading_warning_information",
    "https://www.tpex.org.tw/www/zh-tw/bulletin/warning?startDate={s}&endDate={e}&response=json"
  ],
  warn: [
    "https://www.tpex.org.tw/openapi/v1/tpex_trading_warning_note"
  ],
  disposal: [
    "https://www.tpex.org.tw/www/zh-tw/bulletin/disposal?startDate={s}&endDate={e}&response=json",
    "https://www.tpex.org.tw/openapi/v1/tpex_disposal_information"
  ]
};
// 規則參數 (可在「注意處置設定」分頁直接改；官方處置門檻：連續 3 天 / 近 10 日 6 天 / 近 30 日 12 天)
var ALERT_CFG_DEFAULTS = [
  ["連續被注意天數_高風險", 2, "連續被公布注意的天數達此值，視為高風險 (這是自訂警戒線，非官方標準)"],
  ["近10個營業日被注意天數_高風險", 4, "自訂警戒線"],
  ["近30個營業日被注意天數_高風險", 9, "自訂警戒線"],
  ["連續被注意天數_處置門檻", 3, "官方標準(只計第1款)，只用來顯示『還差幾天』；官方調整規則時請同步修改"],
  ["連續被注意天數_處置門檻_第1至8款", 5, "官方標準：連續5個營業日(第1~8款)"],
  ["計入處置的最大款別", 8, "官方標準：連續5日/10日內6日/30日內12日只計第1款到第8款"],
  ["處置公布後重新累計", 1, "1=處置公布日(含)以前的注意日不再計入下一次處置 (以 3167 對照其他網站推得，官方條文未明寫)；0=不歸零"],
  ["近10個營業日被注意天數_處置門檻", 6, "官方標準"],
  ["近30個營業日被注意天數_處置門檻", 12, "官方標準"]
];

function alertPad_(n) { return ("0" + n).slice(-2); }
function alertTodayKey_(optNow) {
  var d = (optNow && typeof optNow.getTime === "function" && !isNaN(optNow.getTime())) ? optNow : new Date();
  return Utilities.formatDate(d, "Asia/Taipei", "yyyy/MM/dd");
}

/** 各種日期寫法統一成 yyyy/MM/dd：民國 1151124、115/11/24、西元 2026/11/24、20261124。看不懂回傳空字串。 */
function alertDate_(raw) {
  var s = String(raw === null || raw === undefined ? "" : raw).trim();
  if (!s) return "";
  var m = s.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})/);
  if (m) return m[1] + "/" + alertPad_(m[2]) + "/" + alertPad_(m[3]);
  m = s.match(/^(\d{2,3})[\/.-](\d{1,2})[\/.-](\d{1,2})/);
  if (m) return (parseInt(m[1], 10) + 1911) + "/" + alertPad_(m[2]) + "/" + alertPad_(m[3]);
  m = s.match(/^(\d{3})(\d{2})(\d{2})$/);
  if (m) return (parseInt(m[1], 10) + 1911) + "/" + m[2] + "/" + m[3];
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return m[1] + "/" + m[2] + "/" + m[3];
  return "";
}

/** yyyy/MM/dd 字串 → 以台北正午為準的 Date (避免跨時區日期偏移) */
function alertKeyToDate_(key) {
  var m = String(key).match(/^(\d{4})\/(\d{2})\/(\d{2})$/);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 4, 0, 0));
}
function alertDateKey_(d) { return Utilities.formatDate(d, "Asia/Taipei", "yyyy/MM/dd"); }
function alertShiftDays_(key, days) {
  var d = alertKeyToDate_(key);
  return d ? alertDateKey_(new Date(d.getTime() + days * 86400000)) : key;
}

/** 以 anchor 為最後一天，往回列出 n 個營業日 (由新到舊)。只用行事曆 (isTradingDay_)，無網路請求。 */
function alertTradingDays_(anchor, n) {
  var out = [], d = alertKeyToDate_(anchor), guard = 0;
  if (!d) return out;
  while (out.length < n && guard < n * 3 + 30) {
    if (isTradingDay_(d)) out.push(alertDateKey_(d));
    d = new Date(d.getTime() - 86400000);
    guard++;
  }
  return out;
}

function alertFetch_(url, options) {
  var opt = { muteHttpExceptions: true, headers: { "Accept": "application/json" } };
  if (options) Object.keys(options).forEach(function (k) { opt[k] = options[k]; });
  var res = UrlFetchApp.fetch(url, opt);
  var status = res.getResponseCode();
  if (status !== 200) {
    var loc = "";
    if (status >= 300 && status < 400 && options && options.followRedirects === false) {
      try {
        var h = res.getAllHeaders ? res.getAllHeaders() : {};
        loc = String((h && (h.Location || h.location)) || "").slice(0, 120);
      } catch (eH) {}
    }
    return { ok: false, status: status, json: null, location: loc };
  }
  try { return { ok: true, status: status, json: JSON.parse(res.getContentText()) }; }
  catch (e) { return { ok: false, status: status, json: null, error: "not_json" }; }
}

/** 兩種常見格式都轉成「物件陣列」：[{...}] 或 {tables:[{fields:[..],data:[[..]]}]} */
function alertRowsFromJson_(json) {
  if (!json) return [];
  if (Array.isArray(json)) return json.filter(function (r) { return r && typeof r === "object" && !Array.isArray(r); });
  var tables = json.tables || ((json.fields && json.data) ? [json] : null);
  var rows = [];
  (tables || []).forEach(function (t) {
    var fields = t && t.fields, data = t && t.data;
    if (!Array.isArray(fields) || !Array.isArray(data)) return;
    data.forEach(function (arr) {
      if (!Array.isArray(arr)) return;
      var o = {};
      fields.forEach(function (f, i) { o[String(f)] = arr[i]; });
      rows.push(o);
    });
  });
  return rows;
}

function alertPick_(obj, re) {
  var keys = Object.keys(obj);
  for (var i = 0; i < keys.length; i++) {
    if (re.test(keys[i])) {
      var v = obj[keys[i]];
      if (v !== undefined && v !== null && String(v).trim() !== "") return String(v).trim();
    }
  }
  return "";
}

function alertSplitPeriod_(s) {
  var p = String(s || "").split(/[～~]/);
  return { start: alertDate_(p[0]), end: alertDate_(p[1]) };
}

// ---- 解析器 (純函式，方便離線測試) ----
function alertParseTwseNotice_(json, today) {
  return alertRowsFromJson_(json).map(function (r) {
    var code = normalizeCode_(r.Code);
    if (!code) return null;   // 證交所在沒有資料時會回傳一筆全空的占位資料
    return { date: alertDate_(r.Date) || today, market: "上市", type: "注意", code: code,
             name: String(r.Name || "").trim(), note: String(r.TradingInfoForAttention || "").trim(), start: "", end: "" };
  }).filter(Boolean);
}
function alertParseTwseWarn_(json, today) {
  return alertRowsFromJson_(json).map(function (r) {
    var code = normalizeCode_(r.Code);
    if (!code) return null;
    return { date: today, market: "上市", type: "預警", code: code,
             name: String(r.Name || "").trim(), note: String(r.RecentlyMetAttentionSecuritiesCriteria || "").trim(), start: "", end: "" };
  }).filter(Boolean);
}
function alertParseTwsePunish_(json, today) {
  return alertRowsFromJson_(json).map(function (r) {
    var code = normalizeCode_(r.Code);
    if (!code) return null;
    var per = alertSplitPeriod_(r.DispositionPeriod);
    return { date: alertDate_(r.Date) || today, market: "上市", type: "處置", code: code,
             name: String(r.Name || "").trim(),
             note: [r.ReasonsOfDisposition, r.DispositionMeasures].filter(function (x) { return x; }).join("；"),
             start: per.start, end: per.end };
  }).filter(Boolean);
}
/** 櫃買的名稱欄位有時會夾帶網頁連結碎片 (例如「鑫創(../../mainboard/...」)，只留名稱本身 */
function alertCleanName_(raw) {
  return String(raw === null || raw === undefined ? "" : raw)
    .replace(/<[^>]*>/g, "")
    .replace(/\s*\((?:\.\.\/|https?:|\/).*$/, "")
    .replace(/^\[|\]$/g, "")
    .trim().slice(0, 40);
}
function alertParseTpex_(json, type, today) {
  return alertRowsFromJson_(json).map(function (r) {
    var code = normalizeCode_(alertPick_(r, /代號|Code/i));
    if (!code) return null;
    var per = type === "處置" ? alertSplitPeriod_(alertPick_(r, /起訖|Period/i)) : { start: "", end: "" };
    var note = alertPick_(r, /條件|資訊|Info|原因|Reason|情形/i);
    if (!note) {   // 欄位名稱對不上時 (例如預警名單)，退而求其次：把其餘欄位的內容串起來，至少留下原始資訊
      note = Object.keys(r).filter(function (k) { return !/代號|Code|名稱|Name|日期|Date/i.test(k); })
        .map(function (k) { return String(r[k] === null || r[k] === undefined ? "" : r[k]).trim(); })
        .filter(function (v) { return v; }).join("；");
    }
    return { date: alertDate_(alertPick_(r, /日期|Date/i)) || today, market: "上櫃", type: type, code: code,
             name: alertCleanName_(alertPick_(r, /名稱|Name/i)),
             note: alertCleanNote_(note),
             start: per.start, end: per.end };
  }).filter(Boolean);
}

/**
 * s26 §1 & §2 & s26b §1：以白名單驗證證交所 RWD 日期區間端點回應格式是否合法
 * 只在下列情況回傳 true：
 * 1. stat 完全等於 "OK"，且 fields 為陣列並包含該類型必要欄位（注意：證券代號、證券名稱、注意交易資訊、日期；處置：公布日期、證券代號、證券名稱、處置起迄時間），且 data 為陣列（空陣列代表合法的「查無資料」）。
 * 2. 或 stat 完全等於白名單中的查無資料訊息（"很抱歉，沒有符合條件的資料!" 或 "查無資料"）。
 */
var ALERT_TWSE_NO_DATA_STATS_ = [
  "很抱歉，沒有符合條件的資料!",
  "查無資料"
];

function alertIsValidTwseWebJson_(json, kind) {
  if (!json || typeof json !== "object" || Array.isArray(json)) return false;
  if (typeof json.stat !== "string") return false;
  var stat = json.stat.trim();
  if (ALERT_TWSE_NO_DATA_STATS_.indexOf(stat) >= 0) {
    if (json.data !== undefined && !Array.isArray(json.data)) return false;
    return true;
  }
  if (stat !== "OK") return false;
  if (!Array.isArray(json.fields) || !Array.isArray(json.data)) return false;
  var fieldSet = {};
  for (var i = 0; i < json.fields.length; i++) {
    fieldSet[String(json.fields[i]).trim()] = true;
  }
  var requiredFields = (kind === "punish" || kind === "處置")
    ? ["公布日期", "證券代號", "證券名稱", "處置起迄時間"]
    : ["證券代號", "證券名稱", "注意交易資訊", "日期"];
  for (var j = 0; j < requiredFields.length; j++) {
    if (!fieldSet[requiredFields[j]]) return false;
  }
  return true;
}

/**
 * s26c §2：驗證 yyyy/MM/dd 字串是否為真實存在的日曆日期
 * - 年份在 2000–2100 之間
 * - 月份 1–12
 * - 日期不超過該月天數（考慮閏年）
 */
function alertIsRealDateKey_(key) {
  var m = String(key === null || key === undefined ? "" : key).match(/^(\d{4})\/(\d{2})\/(\d{2})$/);
  if (!m) return false;
  var y = parseInt(m[1], 10);
  var mo = parseInt(m[2], 10);
  var d = parseInt(m[3], 10);
  if (y < 2000 || y > 2100) return false;
  if (mo < 1 || mo > 12) return false;
  if (d < 1) return false;
  var daysInMonths = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  var isLeap = (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
  var maxDay = (mo === 2 && isLeap) ? 29 : daysInMonths[mo - 1];
  return d <= maxDay;
}

/**
 * s26c §2：每日主要來源逐列嚴格檢查（通過 alertIsValidTwseWebJson_ 之後、解析之前執行）
 * - 任何一列不合格即整份視為 invalid_rows 走備援，只回傳第一個不合格的原因代碼（不含原文）
 */
function alertValidateTwseWebRows_(json, kind, fromKey, toKey) {
  if (!json || !Array.isArray(json.data) || json.data.length === 0) {
    return { ok: true, reason: "" };
  }
  if (!Array.isArray(json.fields)) {
    return { ok: false, reason: "missing_fields" };
  }
  var isPunish = (kind === "punish" || kind === "處置");
  var fields = json.fields.map(function (f) { return String(f === null || f === undefined ? "" : f).trim(); });
  var codeIdx = fields.indexOf("證券代號");
  var dateIdx = isPunish ? fields.indexOf("公布日期") : fields.indexOf("日期");
  var periodIdx = isPunish ? fields.indexOf("處置起迄時間") : -1;
  if (codeIdx < 0 || dateIdx < 0 || (isPunish && periodIdx < 0)) {
    return { ok: false, reason: "missing_required_field_index" };
  }

  for (var i = 0; i < json.data.length; i++) {
    var row = json.data[i];
    if (!Array.isArray(row)) {
      return { ok: false, reason: "row_not_array" };
    }
    var code = normalizeCode_(row[codeIdx]);
    if (!code) {
      return { ok: false, reason: "empty_code" };
    }
    var dateKey = alertDate_(row[dateIdx]);
    if (!alertIsRealDateKey_(dateKey)) {
      return { ok: false, reason: "invalid_date" };
    }
    if (isPunish) {
      if (toKey && dateKey > toKey) {
        return { ok: false, reason: "date_out_of_range" };
      }
      var per = alertSplitPeriod_(row[periodIdx]);
      if (!alertIsRealDateKey_(per.start) || !alertIsRealDateKey_(per.end) || per.start > per.end) {
        return { ok: false, reason: "invalid_disposition_period" };
      }
      if (fromKey && dateKey < fromKey && per.end < fromKey) {
        return { ok: false, reason: "date_out_of_range" };
      }
    } else {
      if ((fromKey && dateKey < fromKey) || (toKey && dateKey > toKey)) {
        return { ok: false, reason: "date_out_of_range" };
      }
    }
  }
  return { ok: true, reason: "" };
}

/**
 * s26 §1 & §2、s26b §1–§2、s26c §2：上市注意與上市處置主要來源改用證交所 RWD 日期區間端點，主要來源失敗時備援 OpenAPI
 * - 主要來源傳入 { followRedirects: false }，不自動跟隨 3xx 轉址
 * - 通過結構白名單後逐列檢查代號、真實日曆日期（且在查詢區間內）與處置起迄真實日期；任何一列不合格即整份視為 invalid_rows 走備援
 */
function alertFetchTwseWithFallback_(kind, today) {
  var isPunish = kind === "punish";
  var type = isPunish ? "處置" : "注意";
  var daysBack = isPunish ? -40 : -6;
  var fromKey = alertShiftDays_(today, daysBack);
  var startDate = fromKey.replace(/\//g, "");
  var endDate = today.replace(/\//g, "");
  var rwdPath = isPunish ? "punish" : "notice";
  var rwdUrl = "https://www.twse.com.tw/rwd/zh/announcement/" + rwdPath + "?startDate=" + startDate + "&endDate=" + endDate + "&response=json";

  var f = alertFetchRetry_(rwdUrl, 3, { followRedirects: false });
  var rwdRowFailReason = "";
  if (f && f.ok && alertIsValidTwseWebJson_(f.json, rwdPath)) {
    var rowCheck = alertValidateTwseWebRows_(f.json, rwdPath, fromKey, today);
    if (rowCheck.ok) {
      return {
        rows: alertParseTwseWeb_(f.json, type, today),
        url: rwdUrl,
        source: "rwd_range",
        ok: true
      };
    }
    rwdRowFailReason = rowCheck.reason || "invalid_rows";
    Logger.log("alertFetchTwseWithFallback_ 主要來源資料列驗證未通過 (" + rwdPath + "): reason=" + rwdRowFailReason);
  }

  var rwdFailReason = !f
    ? "no_response"
    : (!f.ok ? ("HTTP_" + f.status) : (rwdRowFailReason ? "invalid_rows" : "invalid_format"));
  var openApiUrl = ALERT_TWSE_BASE + "/" + rwdPath;
  var fb = alertFetch_(openApiUrl);
  if (!fb.ok) {
    throw new Error("主要來源(" + rwdFailReason + ")與備援OpenAPI(HTTP " + fb.status + ")皆失敗");
  }
  var openApiParser = isPunish ? alertParseTwsePunish_ : alertParseTwseNotice_;
  var fbRows = openApiParser(fb.json, today);
  if (!isPunish && fbRows.length === 0) {
    return {
      rows: [],
      url: openApiUrl,
      source: "openapi_placeholder_empty",
      ok: false,
      fallbackNote: "備援OpenAPI僅回占位或空資料(主要來源:" + rwdFailReason + ")"
    };
  }
  return {
    rows: fbRows,
    url: openApiUrl,
    source: "openapi_fallback",
    ok: true,
    fallbackNote: "備援OpenAPI(主要來源:" + rwdFailReason + ")"
  };
}

function alertFetchTwse_(path, parser, today) {
  var f = alertFetch_(ALERT_TWSE_BASE + "/" + path);
  if (!f.ok) throw new Error("HTTP " + f.status);
  return { rows: parser(f.json, today), url: ALERT_TWSE_BASE + "/" + path, source: "openapi", ok: true };
}
function alertFetchTpex_(kind, type, today) {
  var s = type === "處置" ? alertShiftDays_(today, -40) : today;
  var tried = [];
  var cands = ALERT_TPEX_URLS[kind] || [];
  for (var i = 0; i < cands.length; i++) {
    var url = cands[i].replace("{s}", s).replace("{e}", today);
    try {
      var f = alertFetch_(url);
      tried.push(url + " → " + (f.ok ? "OK" : ("HTTP " + f.status)));
      if (!f.ok) continue;
      var rows = alertParseTpex_(f.json, type, today);
      if (rows.length || alertRowsFromJson_(f.json).length === 0) return { rows: rows, url: url, tried: tried };
    } catch (e) { tried.push(url + " → 例外：" + ((e && e.message) || e)); }
  }
  throw new Error("全部候選網址都失敗：" + tried.join(" | "));
}

// ---- 設定與分頁 ----
/** 試算表服務偶爾會逾時 (「存取文件時發生逾時情形」)，短暫等待後重試；多次仍失敗才丟出例外 */
function alertRetry_(fn, tries) {
  var err = null;
  for (var i = 0; i < (tries || 3); i++) {
    if (i > 0) Utilities.sleep(2000 * i);
    try { return fn(); } catch (e) { err = e; }
  }
  throw err;
}
/**
 * s13b #1：可重入補齊既有工作表尾端缺少的標題與必要欄數（絕不移動或覆寫既有欄位與資料列）
 */
function ensureSheetHeaders_(sh, headers) {
  if (!sh || !Array.isArray(headers) || !headers.length) return sh;
  var targetCols = headers.length;
  if (typeof sh.getMaxColumns === "function" && typeof sh.insertColumnsAfter === "function") {
    var maxCols = sh.getMaxColumns();
    if (typeof maxCols === "number" && maxCols > 0 && maxCols < targetCols) {
      sh.insertColumnsAfter(maxCols, targetCols - maxCols);
    }
  }
  if (sh.getLastRow() === 0 || String(sh.getRange(1, 1).getValue() || "").trim() === "") {
    sh.getRange(1, 1, 1, targetCols).setValues([headers]).setFontWeight("bold");
    sh.setFrozenRows(1);
    return sh;
  }
  var existingRow = sh.getRange(1, 1, 1, targetCols).getValues()[0] || [];
  var i = 0;
  while (i < targetCols) {
    var cellVal = String(existingRow[i] === undefined || existingRow[i] === null ? "" : existingRow[i]).trim();
    if (cellVal === "") {
      var startIdx = i;
      var missingSlice = [];
      while (i < targetCols && String(existingRow[i] === undefined || existingRow[i] === null ? "" : existingRow[i]).trim() === "") {
        missingSlice.push(headers[i]);
        i++;
      }
      sh.getRange(1, startIdx + 1, 1, missingSlice.length).setValues([missingSlice]).setFontWeight("bold");
    } else {
      i++;
    }
  }
  return sh;
}

function alertGetSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    ensureSheetHeaders_(sh, headers);
  } else {
    ensureSheetHeaders_(sh, headers);
  }
  return sh;
}

function alertReadCfg_(ss) {
  var sh = ss.getSheetByName(ALERT_CFG_SHEET);
  if (!sh) {
    sh = ss.insertSheet(ALERT_CFG_SHEET);
    sh.getRange(1, 1, 1, 3).setValues([["參數", "數值", "說明"]]).setFontWeight("bold");
    sh.getRange(2, 1, ALERT_CFG_DEFAULTS.length, 3).setValues(ALERT_CFG_DEFAULTS);
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 260); sh.setColumnWidth(3, 520);
  }
  var map = {};
  ALERT_CFG_DEFAULTS.forEach(function (r) { map[r[0]] = r[1]; });
  var last = sh.getLastRow();
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, 2).getValues().forEach(function (r) {
      var v = parseInt(r[1], 10);
      var key = String(r[0]).trim();
      if (key && isFinite(v) && (v > 0 || key === "處置公布後重新累計")) map[key] = v;
    });
  }
  return {
    consecHigh: map["連續被注意天數_高風險"], w10High: map["近10個營業日被注意天數_高風險"], w30High: map["近30個營業日被注意天數_高風險"],
    consecDispose: map["連續被注意天數_處置門檻"], consecDispose5: map["連續被注意天數_處置門檻_第1至8款"], kuanMax: map["計入處置的最大款別"], resetAfterDispose: map["處置公布後重新累計"], w10Dispose: map["近10個營業日被注意天數_處置門檻"], w30Dispose: map["近30個營業日被注意天數_處置門檻"]
  };
}

// ---- 風險計算 (純函式：rows 是紀錄分頁每列的物件，方便離線測試) ----
// 官方處置條件(證交所作業要點)：連續3個營業日只計第1款；連續5日、10日內6日、30日內12日計第1~8款。
var ALERT_KUAN_NUM_ = { "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9 };
/** 從注意說明取出款別數字陣列 (第一款 → 1、第十三款 → 13)；沒有款別資訊回傳 [] */
function alertParseKuan_(note) {
  var out = [], m, re = /第\s*([一二三四五六七八九十]+)\s*款/g;
  while ((m = re.exec(String(note || "")))) {
    var t = m[1], n;
    if (t === "十") n = 10;
    else if (t.charAt(0) === "十") n = 10 + (ALERT_KUAN_NUM_[t.charAt(1)] || 0);
    else if (t.length === 2 && t.charAt(1) === "十") n = (ALERT_KUAN_NUM_[t.charAt(0)] || 0) * 10;
    else if (t.length === 3 && t.charAt(1) === "十") n = (ALERT_KUAN_NUM_[t.charAt(0)] || 0) * 10 + (ALERT_KUAN_NUM_[t.charAt(2)] || 0);
    else n = ALERT_KUAN_NUM_[t] || 0;
    if (n && out.indexOf(n) < 0) out.push(n);
  }
  return out;
}

// 第四條第一項各款簡稱 (給時間軸明細顯示用)
var ALERT_KUAN_NAMES_ = { 1: "漲跌幅異常", 2: "起迄漲跌幅異常", 3: "漲跌異常且量增", 4: "漲跌異常且週轉高", 5: "漲跌異常且券商占比高", 6: "本益比/淨值比異常",
  7: "漲跌異常且券資比增", 8: "存託憑證溢折價", 9: "成交量放大", 10: "累積週轉率高", 11: "價差異常", 12: "借券賣出占比高", 13: "當沖占比高" };

/** 說明裡提到的第一個「M月D日」換成 yyyy/MM/dd (年份依公布日推算，跨年時往前一年)；沒有則回傳空字串 */
function alertNoteDate_(note, rowDate) {
  var m = /(\d{1,2})月(\d{1,2})日/.exec(String(note || ""));
  var d = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(String(rowDate || ""));
  if (!m || !d) return "";
  var y = +d[1], mo = +m[1];
  if (mo > +d[2] + 6) y -= 1;
  return y + "/" + alertPad_(mo) + "/" + alertPad_(+m[2]);
}

/** 單一代號每日的注意分類：{date: {any, k1, k18, unknown}}；無款別資訊者保守視為計入(unknown) */
function alertDayFlags_(noticeRows, kuanMax) {
  var days = {};
  noticeRows.forEach(function (r) {
    var f = days[r.date] || (days[r.date] = { any: true, k1: false, k18: false, unknown: false });
    var ks = alertParseKuan_(r.note);
    if (!ks.length) { f.k1 = true; f.k18 = true; f.unknown = true; return; }
    ks.forEach(function (k) { if (k === 1) f.k1 = true; if (k >= 1 && k <= kuanMax) f.k18 = true; });
  });
  return days;
}

function alertComputeStatus_(rows, cfg, anchor, today, first) {
  var kuanMax = cfg.kuanMax || 8;
  var tdays30 = alertTradingDays_(anchor, 30);
  var tdays10 = tdays30.slice(0, 10);
  var idx10 = {}, idx30 = {};
  tdays10.forEach(function (d) { idx10[d] = true; });
  tdays30.forEach(function (d) { idx30[d] = true; });
  var oldest = tdays30.length ? tdays30[tdays30.length - 1] : anchor;
  var windowText = oldest + "~" + anchor;
  var detailRows = [];
  var partial = !!(first && oldest < first);

  var byCode = {};
  rows.forEach(function (r) {
    var c = r.code;
    if (!c) return;
    var e = byCode[c] || (byCode[c] = { code: c, name: r.name, market: r.market, noticeRows: [], warnDates: [], disposals: [] });
    if (r.name) e.name = r.name;
    if (r.type === "注意") e.noticeRows.push(r);
    else if (r.type === "預警") e.warnDates.push(r.date);
    else if (r.type === "處置") e.disposals.push(r);
  });

  var last3 = tdays30.slice(0, 3);
  var out = [];
  Object.keys(byCode).forEach(function (code) {
    var e = byCode[code];
    // 處置公布日(含)以前的注意日，已用在那一次處置上，不再計入下一次
    var resetDate = "";
    if (cfg.resetAfterDispose !== 0) e.disposals.forEach(function (d) { if (d.date && d.date > resetDate) resetDate = d.date; });
    var flags = alertDayFlags_(resetDate ? e.noticeRows.filter(function (r) { return r.date > resetDate; }) : e.noticeRows, kuanMax);
    var consec1 = 0, consec = 0, w10 = 0, w30 = 0, any10 = 0, unk = 0;
    for (var i = 0; i < tdays30.length; i++) { if (flags[tdays30[i]] && flags[tdays30[i]].k1) consec1++; else break; }
    for (var j = 0; j < tdays30.length; j++) { if (flags[tdays30[j]] && flags[tdays30[j]].k18) consec++; else break; }
    tdays30.forEach(function (d) {
      var f = flags[d];
      if (!f) return;
      if (idx10[d]) any10++;
      if (f.unknown) unk++;
      if (f.k18) { w30++; if (idx10[d]) w10++; }
    });

    var disp = null, recentDisposed = false;
    e.disposals.forEach(function (d) {
      if (d.date && d.date >= oldest) recentDisposed = true;
      if (d.end && d.end >= today && (!disp || d.end > disp.end)) disp = d;
    });
    var warn = e.warnDates.some(function (d) { return last3.indexOf(d) >= 0; });

    // 注意日明細：視窗內每一筆注意 (含款別、是否計入)；同時檢查日期是否早於說明內提到的日期 (排序錯位的徵兆)
    var dayInfo = {}, suspect = 0, myDetail = [];
    e.noticeRows.forEach(function (r) {
      if (!idx30[r.date]) return;
      var ks = alertParseKuan_(r.note);
      var used = !!(resetDate && r.date <= resetDate);
      var counted = !used && (!ks.length || ks.some(function (k) { return k >= 1 && k <= kuanMax; }));
      var nd = alertNoteDate_(r.note, r.date);
      var bad = !!(nd && nd > r.date);
      if (bad) suspect++;
      var di = dayInfo[r.date] || (dayInfo[r.date] = { ks: [], counted: false, bad: false });
      ks.forEach(function (k) { if (di.ks.indexOf(k) < 0) di.ks.push(k); });
      if (counted) di.counted = true;
      if (used) di.used = true;
      if (bad) di.bad = true;
      myDetail.push([code, intelStr_(e.name, 40), r.date, "注意", ks.length ? ks.join(",") : "無款別資訊", counted ? "是" : (used ? "否(已用於 " + resetDate + " 公布的處置)" : "否(第" + (kuanMax + 1) + "款以後)"), idx10[r.date] ? "是" : "否", bad ? "⚠ 日期早於說明內的日期" : "", intelStr_(String(r.note || "").slice(0, 80), 80)]);
    });
    e.disposals.forEach(function (d) {
      myDetail.push([code, intelStr_(e.name, 40), d.date, "處置", (d.start || "?") + "~" + (d.end || "?"), "", "", "", intelStr_(String(d.note || "").slice(0, 80), 80)]);
    });
    var detailText = Object.keys(dayInfo).sort().reverse().map(function (d) {
      var di = dayInfo[d];
      return d.slice(5) + "(" + (di.ks.join(",") || "?") + ")" + (di.counted ? "✓" : (di.used ? "↺" : "✗")) + (di.bad ? "⚠" : "");
    }).join(" ");

    // 時間軸資料 (網頁/小工具畫圖用)：d=窗口營業日(舊→新)、e=每天的注意(款別/狀態/說明)、x=處置期間、p=進度、r=歸零日
    var tlEv = {};
    e.noticeRows.forEach(function (r) {
      if (!idx30[r.date]) return;
      var ks = alertParseKuan_(r.note);
      var ev = tlEv[r.date] || (tlEv[r.date] = { k: [], n: "" });
      ks.forEach(function (k) { if (ev.k.indexOf(k) < 0) ev.k.push(k); });
      if (!ev.n) ev.n = String(r.note || "").slice(0, 120);
    });
    Object.keys(tlEv).forEach(function (d) {
      var ev = tlEv[d], used = !!(resetDate && d <= resetDate);
      var cnt = !ev.k.length || ev.k.some(function (k) { return k >= 1 && k <= kuanMax; });
      ev.k.sort(function (a, b) { return a - b; });
      ev.s = used ? "u" : (!cnt ? "x" : (!ev.k.length || ev.k.indexOf(1) >= 0 ? "1" : "2"));
      ev.t = ev.k.map(function (k) { return "第" + k + "款" + (ALERT_KUAN_NAMES_[k] ? "(" + ALERT_KUAN_NAMES_[k] + ")" : ""); }).join("、") || "無款別資訊";
    });
    var tlX = [];
    e.disposals.forEach(function (d) { if (d.start && d.end && d.end >= oldest) tlX.push([d.start, d.end]); });
    var timeline = { d: tdays30.slice().reverse(), e: tlEv, x: tlX, r: resetDate,
      p: { c1: [consec1, cfg.consecDispose], c5: [consec, cfg.consecDispose5], w10: [w10, cfg.w10Dispose], w30: [w30, cfg.w30Dispose] } };

    var level = "", label = "", reasons = [];
    if (disp) {
      level = "disposed";
      label = (disp.start && disp.start > today) ? "即將處置" : "處置中";
      reasons.push("處置期間 " + (disp.start || "?") + " ~ " + (disp.end || "?"));
    } else if (warn || consec >= cfg.consecHigh || w10 >= cfg.w10High || w30 >= cfg.w30High || (recentDisposed && w10 >= 1)) {
      level = "high"; label = "高風險";
    } else if (any10 >= 1) {
      level = "watch"; label = "近期被注意";
    } else {
      return;   // 不在任何觀察範圍
    }
    if (level !== "disposed") {
      if (warn) reasons.push("官方預警：注意累計次數可能達處置標準");
      if (consec1 > 0) reasons.push("連續被注意(第1款) " + consec1 + " 天 (門檻 " + cfg.consecDispose + ")");
      if (consec > 0) reasons.push("連續被注意(第1~" + kuanMax + "款) " + consec + " 天 (門檻 " + cfg.consecDispose5 + ")");
      if (w10 > 0) reasons.push("近10個營業日被注意 " + w10 + " 天 (門檻 " + cfg.w10Dispose + ")");
      if (w30 > 0) reasons.push("近30個營業日被注意 " + w30 + " 天 (門檻 " + cfg.w30Dispose + ")");
      if (any10 > w10) reasons.push("另有 " + (any10 - w10) + " 天為第" + (kuanMax + 1) + "款以後的注意，不計入處置門檻");
      if (resetDate) reasons.push(resetDate + " 已公布處置，之前的注意日(↺)不再計入");
      if (unk > 0) reasons.push("有 " + unk + " 天無款別資訊，已保守計入(可能高估)");
      if (recentDisposed) reasons.push("近30個營業日內曾被處置");
      if (suspect > 0) reasons.push("有 " + suspect + " 筆紀錄的日期早於說明內的日期(疑似紀錄被排序錯位)，結果可能不準，請清除注意處置紀錄後重新回補");
      var left = [];
      if (consec1 > 0) left.push(cfg.consecDispose - consec1);
      if (consec > 0) left.push(cfg.consecDispose5 - consec);
      if (w10 > 0) left.push(cfg.w10Dispose - w10);
      if (w30 > 0) left.push(cfg.w30Dispose - w30);
      if (left.length) {
        var m = Math.min.apply(null, left);
        reasons.push(m <= 0 ? "已達處置條件（依注意款別推算），等待公告" : "最快再被注意 " + m + " 天即達處置條件");
      }
    }
    out.push({ code: code, name: e.name, market: e.market, level: level, label: label, reasons: reasons,
               consec: consec, w10: w10, w30: w30, start: disp ? disp.start : "", end: disp ? disp.end : "", anchor: anchor,
               detail: detailText, window: windowText, suspect: suspect, timeline: timeline });
    myDetail.sort(function (a, b) { return a[2] < b[2] ? 1 : a[2] > b[2] ? -1 : 0; });
    myDetail.forEach(function (x) { detailRows.push(x); });
  });
  var rank = { disposed: 0, high: 1, watch: 2 };
  out.sort(function (a, b) { return rank[a.level] - rank[b.level] || b.consec - a.consec || b.w10 - a.w10; });
  return { items: out, partial: partial, detailRows: detailRows };
}

/** 除錯：列出某代號近30個營業日每天的注意款別與計算結果，用來對照其他網站的數字 */
function debugAlertCode(code) {
  code = normalizeCode_(code || "3167");
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = PropertiesService.getScriptProperties();
  var anchor = props.getProperty("ALERT_LAST_FETCH_DATE") || "";
  var cfg = alertReadCfg_(ss);
  var rows = alertReadLogRows_(ss).filter(function (r) { return r.code === code && r.type === "注意"; });
  var flags = alertDayFlags_(rows, cfg.kuanMax);
  var tdays = alertTradingDays_(anchor, 30);
  var lines = tdays.map(function (d) {
    var ks = [];
    rows.filter(function (r) { return r.date === d; }).forEach(function (r) { alertParseKuan_(r.note).forEach(function (k) { if (ks.indexOf(k) < 0) ks.push(k); }); });
    var f = flags[d];
    return d + "  " + (f ? ("注意 款別=[" + (ks.join(",") || "無款別資訊") + "] 第1款=" + (f.k1 ? 1 : 0) + " 計入1~" + cfg.kuanMax + "=" + (f.k18 ? 1 : 0)) : "—");
  });
  var res = alertComputeStatus_(alertReadLogRows_(ss).filter(function (r) { return r.code === code; }), cfg, anchor, alertTodayKey_(), props.getProperty("ALERT_FIRST_DATE") || "");
  var it = res.items[0];
  Logger.log("代號 " + code + "，基準日 " + anchor + "\n" + lines.join("\n") + "\n結果：" + (it ? ("連續(1~" + cfg.kuanMax + "款)=" + it.consec + " 10日=" + it.w10 + " 30日=" + it.w30 + " 日期疑似錯位=" + it.suspect + "筆 窗口=" + it.window + "\n明細：" + it.detail + "\n原因：" + it.reasons.join(" | ")) : "不在觀察範圍") +
    "\n原始注意說明：\n" + rows.map(function (r) { return r.date + " " + r.note; }).join("\n"));
}

function alertReadLogRows_(ss) {
  var sh = ss.getSheetByName(ALERT_LOG_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, ALERT_LOG_HEADERS.length).getValues().map(function (r) {
    return { date: String(r[0]), market: String(r[1]), type: String(r[2]), code: normalizeCode_(r[3]), name: String(r[4]), note: String(r[5]), start: String(r[6]), end: String(r[7]) };
  });
}

/** 重新計算所有代號的風險等級，寫入「注意處置狀態」 */
function alertRecomputeStatus_(ss, optTodayKey) {
  var props = PropertiesService.getScriptProperties();
  var anchor = props.getProperty("ALERT_LAST_FETCH_DATE") || "";
  if (!anchor) return { ok: false, error: "no_anchor" };
  var todayKey = optTodayKey || alertTodayKey_();
  var res = alertComputeStatus_(alertReadLogRows_(ss), alertReadCfg_(ss), anchor, todayKey, props.getProperty("ALERT_FIRST_DATE") || "");
  var sh = alertGetSheet_(ss, ALERT_STATUS_SHEET, ALERT_STATUS_HEADERS);
  sh.getRange("A:O").setNumberFormat("@");
  var last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, ALERT_STATUS_HEADERS.length).clearContent();
  if (res.items.length) {
    var vals = res.items.map(function (x) {
      return [
        x.code,
        intelStr_(x.name, 40),
        intelStr_(x.market, 10),
        intelStr_(x.level, 20),
        intelStr_(x.label, 20),
        intelStr_(x.reasons.join(" | "), 1000),
        x.consec,
        x.w10,
        x.w30,
        intelStr_(x.start, 20),
        intelStr_(x.end, 20),
        intelStr_(x.anchor, 20),
        intelStr_(x.detail, 500),
        intelStr_(x.window, 50),
        intelStr_(JSON.stringify(x.timeline), 5000)
      ];
    });
    sh.getRange(2, 1, vals.length, ALERT_STATUS_HEADERS.length).setValues(vals);
  }
  sh.getRange(1, 1, 1, ALERT_STATUS_HEADERS.length).setValues([ALERT_STATUS_HEADERS]).setFontWeight("bold");
  var dsh = alertGetSheet_(ss, ALERT_DETAIL_SHEET, ALERT_DETAIL_HEADERS);
  dsh.getRange("A:I").setNumberFormat("@");
  var dlast = dsh.getLastRow();
  if (dlast >= 2) dsh.getRange(2, 1, dlast - 1, ALERT_DETAIL_HEADERS.length).clearContent();
  if (res.detailRows && res.detailRows.length) {
    var safeDetailRows = res.detailRows.map(function (dr) {
      return dr.map(function (cell) { return typeof cell === "string" ? intelStr_(cell, 500) : cell; });
    });
    dsh.getRange(2, 1, safeDetailRows.length, ALERT_DETAIL_HEADERS.length).setValues(safeDetailRows);
  }
  props.setProperty("ALERT_PARTIAL", res.partial ? "1" : "0");
  return { ok: true, count: res.items.length, partial: res.partial };
}

function recomputeAlertStatus() {
  var r = alertRetry_(function () { return alertRecomputeStatus_(SpreadsheetApp.getActiveSpreadsheet()); }, 3);
  Logger.log("重新計算注意處置狀態：" + JSON.stringify(r));
  try { SpreadsheetApp.getActiveSpreadsheet().toast(r.ok ? ("完成，共 " + r.count + " 檔在觀察範圍") : "尚未抓取過資料，請先執行「立即更新注意處置資料」", "注意處置", 6); } catch (e) {}
}

/**
 * 讀取給網頁/小工具用的狀態：只回傳「持股」中有風險的代號 (讀小分頁，成本低)。
 * 回傳 null 代表功能尚未啟用 (沒抓過資料)，前端不顯示任何東西。
 */
function readAlertStatus_(ss, stocks) {
  var props = PropertiesService.getScriptProperties();
  var anchor = props.getProperty("ALERT_LAST_FETCH_DATE") || "";
  var sh = ss.getSheetByName(ALERT_STATUS_SHEET);
  if (!anchor || !sh) return null;
  // 狀態表只在每日 19:00/21:00 抓完公告後才重算；隔天開盤時，處置期間已結束的股票會還掛著「處置中」。
  // 日期一換，第一次讀取就用既有紀錄重算一次 (不連外抓資料，只讀寫試算表)，一天一次；失敗就沿用舊狀態。
  try {
    var dayKey = alertTodayKey_();
    if (props.getProperty("ALERT_STATUS_DAY") !== dayKey) {
      var dayLock = LockService.getScriptLock();
      if (dayLock.tryLock(5000)) {
        try {
          if (props.getProperty("ALERT_STATUS_DAY") !== dayKey) {
            var dayRes = alertRecomputeStatus_(ss);
            if (dayRes && dayRes.ok) props.setProperty("ALERT_STATUS_DAY", dayKey);
          }
        } finally { dayLock.releaseLock(); }
      }
    }
  } catch (eDay) {}
  var held = {};
  (stocks || []).forEach(function (s) { if (s && s.code) held[normalizeCode_(s.code)] = true; });
  var out = { asOf: anchor, partial: props.getProperty("ALERT_PARTIAL") === "1", items: {}, summary: { disposed: 0, high: 0, watch: 0 } };
  var last = sh.getLastRow();
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, ALERT_STATUS_HEADERS.length).getValues().forEach(function (r) {
      var code = normalizeCode_(r[0]);
      if (!held[code]) return;
      var level = String(r[3]);
      if (!out.summary.hasOwnProperty(level)) return;
      out.summary[level]++;
      out.items[code] = { name: String(r[1]), market: String(r[2]), level: level, label: String(r[4]),
        reasons: String(r[5]) ? String(r[5]).split(" | ") : [], consec: Number(r[6]) || 0, w10: Number(r[7]) || 0, w30: Number(r[8]) || 0,
        start: String(r[9]), end: String(r[10]) };
      try { if (r[14]) out.items[code].tl = JSON.parse(String(r[14])); } catch (eTl) {}
    });
  }
  return out;
}

// ---- 每日抓取 ----
function collectAttentionDisposition(nowOverride) {
  var now = (nowOverride && typeof nowOverride.getTime === "function" && !isNaN(nowOverride.getTime())) ? nowOverride : new Date();
  var today = alertTodayKey_(now);
  var hhmm = parseInt(Utilities.formatDate(now, "Asia/Taipei", "HHmm"), 10);
  var report = [], all = [], twseNoticeOk = false, twseNoticeSource = "failed";

  function run(label, fn) {
    try {
      var r = fn();
      (r.rows || []).forEach(function (x) { all.push(x); });
      var srcTag = r.source ? ("來源=" + r.source + (r.fallbackNote ? "(" + r.fallbackNote + ")" : "")) : "";
      var urlTag = r.url ? (" [" + r.url + (srcTag ? " | " + srcTag : "") + "]") : (srcTag ? " [" + srcTag + "]" : "");
      if (label === "上市注意" && r.source) twseNoticeSource = r.source;
      if (r.ok === false) {
        report.push(label + "：0 筆（占位/無有效資料）" + urlTag);
        return false;
      }
      report.push(label + "：" + (r.rows || []).length + " 筆" + urlTag);
      return true;
    } catch (e) {
      report.push(label + " 失敗：" + ((e && e.message) || e));
      return false;
    }
  }
  twseNoticeOk = run("上市注意", function () { return alertFetchTwseWithFallback_("notice", today); });
  run("上市預警", function () { return alertFetchTwse_("notetrans", alertParseTwseWarn_, today); });
  run("上市處置", function () { return alertFetchTwseWithFallback_("punish", today); });
  run("上櫃注意", function () { return alertFetchTpex_("notice", "注意", today); });
  run("上櫃預警", function () { return alertFetchTpex_("warn", "預警", today); });
  run("上櫃處置", function () { return alertFetchTpex_("disposal", "處置", today); });

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) { Logger.log("注意處置：系統忙碌，稍後再試"); return { ok: false, error: "busy" }; }
  var added = 0, pruned = 0;
  var pendingAlertNotices = [];
  try {
    var sh = alertGetSheet_(ss, ALERT_LOG_SHEET, ALERT_LOG_HEADERS);
    sh.getRange("A:I").setNumberFormat("@");
    var seen = {};
    var last = sh.getLastRow();
    var keep = [];
    var cutoff = alertShiftDays_(today, -ALERT_KEEP_DAYS);
    if (last >= 2) {
      sh.getRange(2, 1, last - 1, ALERT_LOG_HEADERS.length).getValues().forEach(function (r) {
        var d = String(r[0]);
        if (d && d < cutoff) { pruned++; return; }
        keep.push(r.map(String));
        seen[[d, r[1], r[2], normalizeCode_(r[3]), r[6]].join("|")] = true;
      });
    }
    var stamp = Utilities.formatDate(now, "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
    var fresh = [];
    all.forEach(function (x) {
      var k = [x.date, x.market, x.type, x.code, x.start].join("|");
      if (seen[k]) return;
      seen[k] = true;
      var code = /^\d+$/.test(x.code) ? "'" + x.code : intelStr_(x.code, 20);   // 強制存成文字，保留 00881 的前導 0
      fresh.push([x.date, intelStr_(x.market, 10), intelStr_(x.type, 10), code, intelStr_(x.name, 40), intelStr_(x.note, 500), intelStr_(x.start, 20), intelStr_(x.end, 20), stamp]);
      added++;
    });
    if (pruned > 0) {
      sh.getRange(2, 1, Math.max(last - 1, 1), ALERT_LOG_HEADERS.length).clearContent();
      if (keep.length) sh.getRange(2, 1, keep.length, ALERT_LOG_HEADERS.length).setValues(keep);
    }
    if (fresh.length) sh.getRange(sh.getLastRow() + 1, 1, fresh.length, ALERT_LOG_HEADERS.length).setValues(fresh);

    // 基準日：交易日 18:30 之後、上市注意端點有回應，才視為「今天的公告已完整收錄」。
    // (避免盤中執行時，把『還沒公告』誤當成『今天沒有任何股票被注意』)
    var props = PropertiesService.getScriptProperties();
    if (twseNoticeOk && isTradingDay_(now) && hhmm >= 1830) {
      props.setProperty("ALERT_LAST_FETCH_DATE", today);
      if (!props.getProperty("ALERT_FIRST_DATE")) props.setProperty("ALERT_FIRST_DATE", today);
    }
    var st;
    try { st = alertRetry_(function () { return alertRecomputeStatus_(ss, today); }, 3); }
    catch (eSt) { st = { ok: false, error: String((eSt && eSt.message) || eSt) }; }   // 資料已寫入，狀態可稍後用 recomputeAlertStatus() 重算
    report.push("新增 " + added + " 筆、清除過期 " + pruned + " 筆；狀態重算：" + JSON.stringify(st));

    // s26 §3：只在交易日且為當天最後一次執行（hhmm >= 2030，即 21:00 那次）時檢查來源異常
    if (isTradingDay_(now) && hhmm >= 2030) {
      var safeNoticeSrc = String(twseNoticeSource || "failed").replace(/[^0-9A-Za-z_-]/g, "_").slice(0, 40);
      if (!twseNoticeOk) {
        pendingAlertNotices.push({
          cat: "待查證",
          code: "",
          name: "",
          title: "【通知】注意處置：上市注意資料抓取失敗（" + today + "）",
          summary: "日期 " + today + " 上市注意資料抓取失敗（source=" + safeNoticeSrc + ", count=0），基準日未推進，請確認證交所資料來源。",
          value: "來源異常",
          url: "",
          src: "注意處置監控",
          level: "官方",
          tc: "",
          verify: true
        });
      }
      var recent2Days = alertTradingDays_(today, 2);
      if (recent2Days.length >= 2) {
        var countDay0 = 0, countDay1 = 0;
        var allLogRows = keep.concat(fresh);
        for (var li = 0; li < allLogRows.length; li++) {
          var lr = allLogRows[li];
          if (String(lr[1]) === "上市" && String(lr[2]) === "注意") {
            var rowDate = String(lr[0]);
            if (rowDate === recent2Days[0]) countDay0++;
            else if (rowDate === recent2Days[1]) countDay1++;
          }
        }
        if (countDay0 === 0 && countDay1 === 0) {
          pendingAlertNotices.push({
            cat: "待查證",
            code: "",
            name: "",
            title: "【通知】注意處置：上市注意連續 2 個交易日 0 筆，請確認資料來源",
            summary: "最近 2 個交易日（" + recent2Days[1] + "、" + recent2Days[0] + "）於注意處置紀錄中之上市注意皆為 0 筆（source=" + safeNoticeSrc + ", " + recent2Days[1] + "=0, " + recent2Days[0] + "=0），請確認資料來源。",
            value: "連續0筆異常",
            url: "",
            src: "注意處置監控",
            level: "官方",
            tc: "",
            verify: true
          });
        }
      }
    }
  } finally {
    lock.releaseLock();
  }

  // s26 §3：全域鎖放開之後，再用一般方式呼叫 writeIntelPart_ 寫入【通知】（不附 url，失敗只記日誌）
  if (pendingAlertNotices.length > 0) {
    try {
      var alertNoticeRes = writeIntelPart_("通知", today, "盤後", pendingAlertNotices);
      if (!alertNoticeRes || alertNoticeRes.ok !== true) {
        var safeAlertNoticeErr = String((alertNoticeRes && alertNoticeRes.error) || "unknown").replace(/[^0-9A-Za-z_:-]/g, "_").slice(0, 60);
        Logger.log("⚠️ 注意處置寫入【通知】未成功: error=" + safeAlertNoticeErr);
      }
    } catch (eAlertNotice) {
      Logger.log("⚠️ 注意處置寫入【通知】失敗: " + String((eAlertNotice && eAlertNotice.message) || eAlertNotice));
    }
  }

  Logger.log("注意/處置資料更新\n" + report.join("\n"));
  try { ss.toast("新增 " + added + " 筆，細節請看「執行紀錄」", "注意處置", 6); } catch (e) {}
  return { ok: true, added: added, twseNoticeOk: twseNoticeOk, twseNoticeSource: twseNoticeSource, report: report };
}

/** 只測試各來源抓不抓得到、格式對不對，不寫入任何資料。第一次使用請先跑這個，看「執行紀錄」。 */
function testAttentionFetch() {
  var today = alertTodayKey_();
  var lines = [];
  function t(label, fn) {
    try {
      var r = fn();
      lines.push("✅ " + label + "：" + r.rows.length + " 筆；來源 " + (r.url || "") + (r.source ? " (" + r.source + ")" : ""));
      if (r.rows.length) lines.push("   範例：" + JSON.stringify(r.rows[0]));
      if (r.tried) lines.push("   嘗試過：" + r.tried.join(" | "));
    } catch (e) { lines.push("❌ " + label + "：" + ((e && e.message) || e)); }
  }
  t("上市注意", function () { return alertFetchTwseWithFallback_("notice", today); });
  t("上市預警", function () { return alertFetchTwse_("notetrans", alertParseTwseWarn_, today); });
  t("上市處置", function () { return alertFetchTwseWithFallback_("punish", today); });
  t("上櫃注意", function () { return alertFetchTpex_("notice", "注意", today); });
  t("上櫃預警", function () { return alertFetchTpex_("warn", "預警", today); });
  t("上櫃處置", function () { return alertFetchTpex_("disposal", "處置", today); });
  Logger.log("注意/處置資料來源測試 (" + today + ")\n" + lines.join("\n"));
  try { SpreadsheetApp.getActiveSpreadsheet().toast("測試完成，請到「執行紀錄」查看結果", "注意處置", 6); } catch (e) {}
}

/** 每日 19:00 與 21:00 各抓一次 (公告時間不固定；寫入有去重，重複執行無副作用) */
function setupAlertTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "collectAttentionDisposition") ScriptApp.deleteTrigger(t);
  });
  [19, 21].forEach(function (h) {
    ScriptApp.newTrigger("collectAttentionDisposition").timeBased().atHour(h).everyDays(1).inTimezone("Asia/Taipei").create();
  });
  Logger.log("✅ 已建立注意/處置資料每日 19:00、21:00 觸發器");
}

/**
 * 歷史回補端點測試 (唯讀：只發請求並寫入執行紀錄，不寫任何工作表)。
 * 測試證交所 / 櫃買中心「日期區間」查詢是否能從 Apps Script 連線，並印出筆數、欄位與範例。
 */
function testAttentionBackfill() {
  var today = alertTodayKey_();
  var from = alertShiftDays_(today, -45);
  var ymd = function (k) { return k.replace(/\//g, ""); };
  var lines = [];
  function probe(label, url) {
    try {
      var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { "Accept": "application/json" } });
      var status = res.getResponseCode(), body = res.getContentText() || "";
      var head = "【" + label + "】HTTP " + status + "，長度 " + body.length + "\n   " + url;
      var json = null;
      try { json = JSON.parse(body); } catch (e) {}
      if (!json) { lines.push(head + "\n   非 JSON，開頭：" + body.replace(/\s+/g, " ").slice(0, 160)); return; }
      var rows = alertRowsFromJson_(json);
      var keys = Array.isArray(json) ? "(陣列)" : Object.keys(json).join(",");
      var out = head + "\n   頂層欄位：" + keys + "；解析出 " + rows.length + " 筆";
      if (json.stat) out += "；stat=" + json.stat;
      if (rows.length) {
        out += "\n   第一筆：" + JSON.stringify(rows[0]).slice(0, 300);
        out += "\n   最後一筆：" + JSON.stringify(rows[rows.length - 1]).slice(0, 300);
      }
      lines.push(out);
    } catch (e) { lines.push("【" + label + "】❌ " + ((e && e.message) || e)); }
  }
  var tw = "https://www.twse.com.tw";
  var tpS = from.replace(/\//g, "/"), tpE = today;
  probe("上市注意 rwd", tw + "/rwd/zh/announcement/notice?startDate=" + ymd(from) + "&endDate=" + ymd(today) + "&response=json");
  probe("上市注意 舊式", tw + "/announcement/notice?response=json&startDate=" + ymd(from) + "&endDate=" + ymd(today));
  probe("上市處置 rwd", tw + "/rwd/zh/announcement/punish?startDate=" + ymd(from) + "&endDate=" + ymd(today) + "&response=json");
  probe("上市處置 舊式", tw + "/announcement/punish?response=json&startDate=" + ymd(from) + "&endDate=" + ymd(today));
  probe("上市預警 rwd", tw + "/rwd/zh/announcement/notetrans?startDate=" + ymd(from) + "&endDate=" + ymd(today) + "&response=json");
  var tp = "https://www.tpex.org.tw/www/zh-tw/bulletin/";
  probe("上櫃處置 (已驗證)", tp + "disposal?startDate=" + tpS + "&endDate=" + tpE + "&response=json");
  probe("上櫃注意 warning", tp + "warning?startDate=" + tpS + "&endDate=" + tpE + "&response=json");
  probe("上櫃注意 attention", tp + "attention?startDate=" + tpS + "&endDate=" + tpE + "&response=json");
  probe("上櫃注意 tradingWarning", tp + "tradingWarning?startDate=" + tpS + "&endDate=" + tpE + "&response=json");
  probe("上櫃預警 warningNote", tp + "warningNote?startDate=" + tpS + "&endDate=" + tpE + "&response=json");
  Logger.log("注意/處置歷史回補端點測試 (區間 " + from + " ~ " + today + ")\n\n" + lines.join("\n\n"));
  try { SpreadsheetApp.getActiveSpreadsheet().toast("測試完成，請到「執行紀錄」查看結果", "注意處置", 6); } catch (e) {}
}

// ---- 歷史回補 (證交所 / 櫃買中心網頁版「日期區間」查詢，欄位為中文) ----
function alertCleanNote_(raw) {
  return String(raw === null || raw === undefined ? "" : raw)
    .replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, 200);
}

/** 證交所網頁版 JSON (欄位：證券代號、證券名稱、日期/公布日期、注意交易資訊、處置起迄時間…) → 統一格式。type: 注意 | 處置 */
function alertParseTwseWeb_(json, type, today) {
  return alertRowsFromJson_(json).map(function (r) {
    var code = normalizeCode_(alertPick_(r, /代號/));
    if (!code) return null;
    var date = alertDate_(alertPick_(r, /日期/)) || today;
    var name = alertCleanName_(alertPick_(r, /名稱/));
    if (type === "處置") {
      var per = alertSplitPeriod_(alertPick_(r, /起[迄訖]/));
      var note = [alertPick_(r, /處置條件/), alertPick_(r, /處置措施/)].filter(function (x) { return x; }).join("；");
      return { date: date, market: "上市", type: "處置", code: code, name: name, note: alertCleanNote_(note), start: per.start, end: per.end };
    }
    return { date: date, market: "上市", type: "注意", code: code, name: name, note: alertCleanNote_(alertPick_(r, /注意交易資訊/)), start: "", end: "" };
  }).filter(Boolean);
}

/** 把日期區間切成每段最多 span 天，避免單次查詢過大。回傳 [{s:"yyyy/MM/dd", e:"yyyy/MM/dd"}] */
function alertChunks_(from, to, span) {
  var out = [], s = from;
  while (s <= to) {
    var e = alertShiftDays_(s, span - 1);
    if (e > to) e = to;
    out.push({ s: s, e: e });
    s = alertShiftDays_(e, 1);
  }
  return out;
}

/** 帶重試的查詢：證交所偶爾回 307/429/5xx (防爬或暫時性)，等一下再試。回傳 alertFetch_ 同格式 */
function alertFetchRetry_(url, tries, options) {
  var last = null;
  for (var i = 0; i < (tries || 3); i++) {
    if (i > 0) Utilities.sleep(1500 * i);
    try { last = alertFetch_(url, options); } catch (e) { last = { ok: false, status: 0, json: null, error: String((e && e.message) || e) }; }
    if (last.ok) return last;
    if (last.status === 404 || last.status === 400) break;   // 網址本身有問題，重試沒有用
  }
  if (last && last.status >= 300 && last.status < 400) {      // 把轉址目的地記下來，方便判斷是不是被導到驗證頁
    if (options && options.followRedirects === false) {
      if (last.location) {
        Logger.log("alertFetchRetry_ 轉址診斷 (" + last.status + "): redirect→" + String(last.location).slice(0, 120));
      }
    } else {
      try {
        var r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: false });
        var h = r.getAllHeaders ? r.getAllHeaders() : {};
        last.error = "redirect→" + String(h.Location || h.location || "").slice(0, 120);
      } catch (e2) {}
    }
  }
  return last;
}

/**
 * 回補近 days 天 (預設 45，約 30 個營業日；最多 120) 的注意/處置歷史，寫入「注意處置紀錄」(與每日更新共用去重，可重複執行)。
 * 區間終點：若今天是交易日且尚未過 18:30，只補到昨天 (今天的公告還不完整，交給每日更新)。
 * 基準日：只要「最新一段」的上市+上櫃注意都查成功就設定；資料起始日：從最新一段往回，連續成功的最舊起點。
 */
function backfillAttentionDisposition(days) {
  var now = new Date();
  var today = alertTodayKey_();
  var hhmm = parseInt(Utilities.formatDate(now, "Asia/Taipei", "HHmm"), 10);
  var n = Math.max(1, Math.min(ALERT_KEEP_DAYS, parseInt(days, 10) || 45));
  var to = (isTradingDay_(now) && hhmm < 1830) ? alertShiftDays_(today, -1) : today;
  var from = alertShiftDays_(to, -(n - 1));
  var ymd = function (k) { return k.replace(/\//g, ""); };
  var report = [], all = [];

  function run(label, url, parse) {
    try {
      var f = alertFetchRetry_(url, 3);
      if (!f.ok) throw new Error("HTTP " + f.status + (f.error ? " " + f.error : ""));
      var rows = parse(f.json);
      rows.forEach(function (x) { all.push(x); });
      report.push(label + "：" + rows.length + " 筆");
      return true;
    } catch (e) {
      report.push(label + " 失敗：" + ((e && e.message) || e));
      return false;
    }
  }
  var chunks = alertChunks_(from, to, 31);
  chunks.forEach(function (c, i) {
    var tag = " (" + c.s + "~" + c.e + ")";
    if (i > 0) Utilities.sleep(800);
    c.okNotice = run("上市注意" + tag, "https://www.twse.com.tw/rwd/zh/announcement/notice?startDate=" + ymd(c.s) + "&endDate=" + ymd(c.e) + "&response=json",
        function (j) { return alertParseTwseWeb_(j, "注意", today); });
    run("上市處置" + tag, "https://www.twse.com.tw/rwd/zh/announcement/punish?startDate=" + ymd(c.s) + "&endDate=" + ymd(c.e) + "&response=json",
        function (j) { return alertParseTwseWeb_(j, "處置", today); });
    var tpOk = run("上櫃注意" + tag, "https://www.tpex.org.tw/www/zh-tw/bulletin/attention?startDate=" + c.s + "&endDate=" + c.e + "&response=json",
        function (j) { return alertParseTpex_(j, "注意", today); });
    c.okNotice = c.okNotice && tpOk;
    run("上櫃處置" + tag, "https://www.tpex.org.tw/www/zh-tw/bulletin/disposal?startDate=" + c.s + "&endDate=" + c.e + "&response=json",
        function (j) { return alertParseTpex_(j, "處置", today); });
  });
  // 從最新一段往回數，連續成功的最舊起點
  var coveredFrom = "";
  for (var ci = chunks.length - 1; ci >= 0; ci--) { if (!chunks[ci].okNotice) break; coveredFrom = chunks[ci].s; }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) { Logger.log("注意處置回補：系統忙碌，稍後再試"); return { ok: false, error: "busy" }; }
  var added = 0, skipped = 0, st = null;
  try {
    var sh = alertGetSheet_(ss, ALERT_LOG_SHEET, ALERT_LOG_HEADERS);
    sh.getRange("A:I").setNumberFormat("@");
    var seen = {}, last = sh.getLastRow();
    if (last >= 2) {
      sh.getRange(2, 1, last - 1, ALERT_LOG_HEADERS.length).getValues().forEach(function (r) {
        seen[[String(r[0]), r[1], r[2], normalizeCode_(r[3]), String(r[6])].join("|")] = true;
      });
    }
    var cutoff = alertShiftDays_(today, -ALERT_KEEP_DAYS);
    var stamp = Utilities.formatDate(now, "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
    var fresh = [];
    all.forEach(function (x) {
      var k = [x.date, x.market, x.type, x.code, x.start].join("|");
      if (seen[k] || x.date < cutoff) { skipped++; return; }
      seen[k] = true;
      var code = /^\d+$/.test(x.code) ? "'" + x.code : intelStr_(x.code, 20);
      fresh.push([x.date, intelStr_(x.market, 10), intelStr_(x.type, 10), code, intelStr_(x.name, 40), intelStr_(x.note, 500), intelStr_(x.start, 20), intelStr_(x.end, 20), stamp]);
      added++;
    });
    if (fresh.length) sh.getRange(sh.getLastRow() + 1, 1, fresh.length, ALERT_LOG_HEADERS.length).setValues(fresh);

    var props = PropertiesService.getScriptProperties();
    if (coveredFrom) {
      var first = props.getProperty("ALERT_FIRST_DATE") || "";
      if (!first || coveredFrom < first) props.setProperty("ALERT_FIRST_DATE", coveredFrom);
      var tdays = alertTradingDays_(to, 1);
      var anchor = props.getProperty("ALERT_LAST_FETCH_DATE") || "";
      if (tdays.length && (!anchor || anchor < tdays[0])) props.setProperty("ALERT_LAST_FETCH_DATE", tdays[0]);
      if (coveredFrom > from) report.push("⚠️ 較舊的區間 (" + from + " 起) 查詢失敗，資料起始日只到 " + coveredFrom + "，重新執行一次即可補齊");
    } else {
      report.push("⚠️ 最新一段的注意資料查詢失敗，未設定基準日；請稍後重新執行");
    }
    try { st = alertRetry_(function () { return alertRecomputeStatus_(ss); }, 3); }
    catch (eSt) { st = { ok: false, error: String((eSt && eSt.message) || eSt) }; report.push("⚠️ 資料已寫入，但狀態重算逾時；請稍後執行 recomputeAlertStatus()"); }
    report.push("區間 " + from + " ~ " + to + "；新增 " + added + " 筆、略過(重複/過期) " + skipped + " 筆；狀態重算：" + JSON.stringify(st));
  } finally {
    lock.releaseLock();
  }
  Logger.log("注意/處置歷史回補\n" + report.join("\n"));
  try { ss.toast("回補新增 " + added + " 筆，細節請看「執行紀錄」", "注意處置", 6); } catch (e) {}
  return { ok: true, added: added, skipped: skipped, report: report };
}

/* =====================================================================
 * ★ 階段 2：觀察清單、日 K OHLCV、技術體檢指標、三立三破、訊號回測與每日檢視 ★
 * ===================================================================== */

var WATCHLIST_SHEET_NAME = "觀察清單";
var WATCHLIST_HEADERS = ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"];

var DIAGNOSIS_SHEET_NAME = "技術體檢";
var DIAGNOSIS_HEADERS = [
  "代號", "名稱", "對象類別", "市場", "資料日", "收盤", "漲跌%", "量(張)",
  "MA5", "MA10", "MA20", "MA60", "均線排列", "MA20扣抵(今/未3日均/方向)", "MA60扣抵(今/未3日均/方向)", "糾結度%", "BIAS20%",
  "MAV5", "MAV20", "量比(5日/20日)", "近20日最大量K(日/高/低)", "價量型態",
  "KD(K/D)", "MACD(DIF/MACD/OSC)", "ATR14", "波段高點(日/價)", "波段低點(日/價)", "背離/鈍化",
  "RS(5日/20日/強弱)", "三立狀態", "三破狀態", "立破原因", "防守價(來源)", "距防守價%(ATR倍)", "更新時間", "K棒來源",
  "明日破線價", "明日立線價", "明日破量低價", "明日破前低價", "明日立勢價", "明日立勢量(張)", "明日震盪區間(±ATR)", "明日最近出場/入場彙總", "明日關鍵價JSON",
  "有效背離(參考)"
];

var BACKTEST_SHEET_NAME = "訊號回測";

/**
 * 2-1 純函式：解析「觀察清單」資料列（只由使用者維護，程式只讀不寫回）
 * 欄位：代號、名稱、加入日、加入理由、所屬題材、預計進場價、備註、啟用(Y/N)
 */
function parseWatchlistRows_(rows, onlyEnabled) {
  if (!Array.isArray(rows) || !rows.length) return [];
  if (onlyEnabled === undefined) onlyEnabled = true;
  var out = [];
  var seen = {};
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!Array.isArray(r) || !r.length) continue;
    var rawCode = String(r[0] === undefined || r[0] === null ? "" : r[0]).trim();
    if (!rawCode || rawCode === "代號" || rawCode === "股號") continue;
    var code = normalizeCode_(rawCode);
    if (!code) continue;
    var enabledRaw = String(r[7] === undefined || r[7] === null ? "" : r[7]).trim().toUpperCase();
    var enabled = enabledRaw === "Y";
    if (onlyEnabled && !enabled) continue;
    if (seen[code]) continue;
    seen[code] = true;
    var entryNum = parseFloat(String(r[5] === undefined || r[5] === null ? "" : r[5]).replace(/[$,\s]/g, ""));
    out.push({
      code: code,
      name: String(r[1] || "").trim(),
      addedDate: equityDateKey_(r[2]),
      reason: String(r[3] || "").trim(),
      theme: String(r[4] || "").trim(),
      entryPrice: (!isNaN(entryNum) && entryNum > 0) ? entryNum : null,
      note: String(r[6] || "").trim(),
      enabled: enabled
    });
  }
  return out;
}

/**
 * 2-1 唯讀讀取「觀察清單」工作表（不建立工作表、不寫回任何儲存格）
 */
function readWatchlist_(ss, onlyEnabled) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return [];
  var sh = ss.getSheetByName(WATCHLIST_SHEET_NAME);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, WATCHLIST_HEADERS.length).getValues();
  return parseWatchlistRows_(vals, onlyEnabled);
}

/**
 * 選單輔助：若「觀察清單」工作表尚未建立，初始化表頭（絕不覆寫既有內容）
 */
function setupWatchlistSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(WATCHLIST_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(WATCHLIST_SHEET_NAME);
    sh.getRange(1, 1, 1, WATCHLIST_HEADERS.length).setValues([WATCHLIST_HEADERS]).setFontWeight("bold").setBackground("#EFEFEF");
    sh.setFrozenRows(1);
    sh.getRange("A:A").setNumberFormat("@");
  } else {
    ensureSheetHeaders_(sh, WATCHLIST_HEADERS);
  }
  return sh;
}

/**
 * 2-2 純函式：解析日K API 為完整 OHLCV 陣列（不修改 parseKline_）
 * 回傳依日期升冪排序之最近 >= 120 個交易日陣列（預設最多保留最近 180 日）：
 *   [[日期("yyyy/MM/dd"), 開, 高, 低, 收, 量(張)], ...]
 * 量的單位統一為「張」；若遇到停牌/無量日 (量=0、收>0) 仍保留該列，缺開高低時以收盤價補齊。
 */
function parseKlineOhlcv_(json, opts) {
  opts = opts || {};
  var maxBars = typeof opts.maxBars === "number" && opts.maxBars > 0 ? opts.maxBars : 180;
  var forceSharesToLots = opts.volumeUnit === "shares";

  var fmtEpochTaipeiYmd = function(ms) {
    var d = new Date(ms + 8 * 3600000);
    if (isNaN(d.getTime())) return "";
    var y = d.getUTCFullYear();
    var m = d.getUTCMonth() + 1;
    var day = d.getUTCDate();
    return y + "/" + (m < 10 ? "0" + m : m) + "/" + (day < 10 ? "0" + day : day);
  };
  var toKey = function(t) {
    if (t === null || t === undefined || t === "") return "";
    if (typeof t === "number") {
      if (t > 19000000 && t < 21000000) { var s8 = String(t); return s8.slice(0, 4) + "/" + s8.slice(4, 6) + "/" + s8.slice(6, 8); }
      if (t > 1e11) return fmtEpochTaipeiYmd(t);
      if (t > 1e8) return fmtEpochTaipeiYmd(t * 1000);
      return "";
    }
    if (t instanceof Date) {
      return fmtEpochTaipeiYmd(t.getTime());
    }
    var str = String(t).trim();
    var m = str.match(/^(\d{4})[-\/.]?(\d{1,2})[-\/.]?(\d{1,2})/);
    if (m) return m[1] + "/" + ("0" + m[2]).slice(-2) + "/" + ("0" + m[3]).slice(-2);
    var roc = str.match(/^(\d{2,3})\/(\d{1,2})\/(\d{1,2})/);
    if (roc) return (+roc[1] + 1911) + "/" + ("0" + roc[2]).slice(-2) + "/" + ("0" + roc[3]).slice(-2);
    return "";
  };
  var num = function(x) {
    if (x === null || x === undefined || x === "") return null;
    if (typeof x === "number") return isNaN(x) ? null : x;
    var n = parseFloat(String(x).replace(/,/g, ""));
    return isNaN(n) ? null : n;
  };
  var pick = function(o, names) {
    for (var k in o) if (o.hasOwnProperty(k) && names.indexOf(String(k).toLowerCase()) !== -1) return o[k];
    return undefined;
  };

  var byDate = {};
  var putBar = function(dKey, o, h, l, c, v, isShares) {
    if (!dKey || c === null || c <= 0) return;
    var open = (o !== null && o > 0) ? o : c;
    var high = (h !== null && h > 0) ? h : Math.max(open, c);
    var low = (l !== null && l > 0) ? l : Math.min(open, c);
    if (high < Math.max(open, c)) high = Math.max(open, c);
    if (low > Math.min(open, c)) low = Math.min(open, c);
    var vol = (v !== null && !isNaN(v) && v >= 0) ? v : 0;
    if (isShares || forceSharesToLots) vol = Math.round(vol / 1000);
    else vol = Math.round(vol);
    if (vol === 0 || Object.is(vol, -0)) vol = 0;
    byDate[dKey] = [dKey, open, high, low, c, vol];
  };

  // 1. 旺得富 k1 格式：chart.data = [日線, 週線, 月線]
  if (json && json.chart && Array.isArray(json.chart.data) && json.chart.data.length) {
    var dailyIdx = 0;
    try {
      var lyr = json.chart.data_layer && json.chart.data_layer[0] && json.chart.data_layer[0].layer;
      if (lyr && Array.isArray(lyr[0])) {
        var pos = lyr[0].indexOf("日線");
        if (pos !== -1 && Array.isArray(lyr[1]) && typeof lyr[1][pos] === "number") dailyIdx = lyr[1][pos];
      }
    } catch (eL) {}
    var series = json.chart.data[dailyIdx] || json.chart.data[0];
    var oIdx = 1, hIdx = 2, lIdx = 3, cIdx = 4, vIdx = 5;
    var itemVolInShares = false;
    if (series && Array.isArray(series._ItemName)) {
      series._ItemName.forEach(function(nm, idx) {
        var s = String(nm || "").trim();
        if (s === "開" || s === "開盤" || s === "開盤價") oIdx = idx;
        else if (s === "高" || s === "最高" || s === "最高價") hIdx = idx;
        else if (s === "低" || s === "最低" || s === "最低價") lIdx = idx;
        else if (s === "收" || s === "收盤" || s === "收盤價") cIdx = idx;
        else if (s.indexOf("量") !== -1) {
          vIdx = idx;
          if (s.indexOf("股") !== -1) itemVolInShares = true;
        }
      });
    }
    if (series && Array.isArray(series.DataPrice)) {
      series.DataPrice.forEach(function(row) {
        if (!Array.isArray(row)) return;
        putBar(toKey(row[0]), num(row[oIdx]), num(row[hIdx]), num(row[lIdx]), num(row[cIdx]), num(row[vIdx]), itemVolInShares);
      });
      var keys1 = Object.keys(byDate).sort();
      if (maxBars > 0 && keys1.length > maxBars) keys1 = keys1.slice(-maxBars);
      return keys1.map(function(k) { return byDate[k]; });
    }
  }

  // 2. 一般陣列或物件陣列格式
  var DATE_KEYS = ["date", "time", "t", "d", "tradedate", "datetime", "ymd"];
  var OPEN_KEYS = ["open", "o", "openprice"];
  var HIGH_KEYS = ["high", "h", "highprice", "max"];
  var LOW_KEYS = ["low", "l", "lowprice", "min"];
  var CLOSE_KEYS = ["close", "c", "closeprice", "price", "endprice", "z"];
  var VOL_KEYS = ["volume", "vol", "v", "totalvolume", "tradevolume", "lots"];
  var SHARES_VOL_KEYS = ["trading_volume", "shares", "volshares"];

  var arr = json;
  if (!Array.isArray(arr) && arr && typeof arr === "object") {
    var cand = pick(arr, ["data", "items", "list", "result", "k", "kline", "dataprice", "rows"]);
    if (Array.isArray(cand)) arr = cand;
  }

  if (Array.isArray(arr)) {
    arr.forEach(function(it) {
      if (Array.isArray(it)) {
        if (it.length >= 5) {
          putBar(toKey(it[0]), num(it[1]), num(it[2]), num(it[3]), num(it[4]), num(it[5]), false);
        } else if (it.length >= 2) {
          putBar(toKey(it[0]), null, null, null, num(it[1]), 0, false);
        }
      } else if (it && typeof it === "object") {
        var dKey = toKey(pick(it, DATE_KEYS));
        var cVal = num(pick(it, CLOSE_KEYS));
        var oVal = num(pick(it, OPEN_KEYS));
        var hVal = num(pick(it, HIGH_KEYS));
        var lVal = num(pick(it, LOW_KEYS));
        var vVal = num(pick(it, VOL_KEYS));
        var vShares = false;
        if (vVal === null) {
          vVal = num(pick(it, SHARES_VOL_KEYS));
          if (vVal !== null) vShares = true;
        }
        putBar(dKey, oVal, hVal, lVal, cVal, vVal, vShares);
      }
    });
  }

  var sortedKeys = Object.keys(byDate).sort();
  if (maxBars > 0 && sortedKeys.length > maxBars) sortedKeys = sortedKeys.slice(-maxBars);
  return sortedKeys.map(function(k) { return byDate[k]; });
}

var CACHE_GETALL_MAX_KEYS = 5; // 5 × 單值上限 100KB = 500KB
var CACHE_BATCH_MAX_KEYS = 20;
var CACHE_BATCH_MAX_BYTES = 500 * 1024; // 500KB

/**
 * 純函式：計算字串之 UTF-8 位元組數（正確處理 surrogate pair 為 4 bytes）
 */
function estimateUtf8Bytes_(str) {
  var s = String(str === undefined || str === null ? "" : str);
  var bytes = 0;
  for (var i = 0; i < s.length; i++) {
    var code = s.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < s.length) {
      var next = s.charCodeAt(i + 1);
      if (next >= 0xDC00 && next <= 0xDFFF) {
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * 純函式：將長字串依 UTF-8 位元組上限切分為多個分片，且絕不切在 surrogate pair 中間
 * - 若切點前一個字元是 high surrogate (0xD800..0xDBFF)，自動往前退一格
 */
function splitStringForCacheChunks_(strVal, maxChunkBytes) {
  var s = String(strVal === undefined || strVal === null ? "" : strVal);
  var limit = (typeof maxChunkBytes === "number" && maxChunkBytes > 0) ? maxChunkBytes : 81920;
  if (!s) return [""];
  if (estimateUtf8Bytes_(s) <= limit) return [s];

  var chunks = [];
  var pos = 0;
  var approxStep = Math.max(1, Math.floor(limit / 3));
  while (pos < s.length) {
    var end = Math.min(s.length, pos + approxStep);
    if (end < s.length && end > pos) {
      var prevCode = s.charCodeAt(end - 1);
      if (prevCode >= 0xD800 && prevCode <= 0xDBFF) {
        end--;
      }
    }
    if (end <= pos) {
      var c0 = s.charCodeAt(pos);
      if (c0 >= 0xD800 && c0 <= 0xDBFF && pos + 1 < s.length) {
        var c1 = s.charCodeAt(pos + 1);
        end = (c1 >= 0xDC00 && c1 <= 0xDFFF) ? (pos + 2) : (pos + 1);
      } else {
        end = pos + 1;
      }
    }
    while (end > pos + 1 && estimateUtf8Bytes_(s.slice(pos, end)) > limit) {
      end--;
      if (end > pos + 1) {
        var backCode = s.charCodeAt(end - 1);
        if (backCode >= 0xD800 && backCode <= 0xDBFF) {
          end--;
        }
      }
    }
    if (end <= pos) {
      var firstCode = s.charCodeAt(pos);
      end = (firstCode >= 0xD800 && firstCode <= 0xDBFF && pos + 1 < s.length) ? (pos + 2) : (pos + 1);
    }
    chunks.push(s.slice(pos, end));
    pos = end;
  }
  return chunks;
}

/**
 * CacheService 批次 getAll / putAll 輔助函式：
 * - cacheGetAllBatched_：每批最多 5 個 key（CACHE_GETALL_MAX_KEYS = 5，5 × 單值上限 100KB = 500KB）
 * - cachePutAllBatched_：每批最多 20 個 key 且每批估算的 UTF-8 總量不超過 500KB；單一 item 超過批次或單值上限時改走分片寫入
 */
function cacheGetAllBatched_(cache, keys, maxKeysPerBatch, maxBytesPerBatch) {
  if (!cache || typeof cache.getAll !== "function" || !Array.isArray(keys) || !keys.length) return null;
  var maxK = (typeof maxKeysPerBatch === "number" && maxKeysPerBatch > 0) ? maxKeysPerBatch : CACHE_GETALL_MAX_KEYS;
  var maxB = (typeof maxBytesPerBatch === "number" && maxBytesPerBatch > 0) ? maxBytesPerBatch : CACHE_BATCH_MAX_BYTES;
  var out = {};
  var batch = [];
  var batchBytes = 0;

  var flushBatch = function() {
    if (!batch.length) return;
    var res = cache.getAll(batch) || {};
    Object.keys(res).forEach(function(k) {
      out[k] = res[k];
    });
    batch = [];
    batchBytes = 0;
  };

  for (var i = 0; i < keys.length; i++) {
    var k = String(keys[i] || "");
    if (!k) continue;
    var kBytes = estimateUtf8Bytes_(k);
    if (batch.length >= maxK || (batch.length > 0 && (batchBytes + kBytes) > maxB)) {
      flushBatch();
    }
    batch.push(k);
    batchBytes += kBytes;
  }
  flushBatch();
  return out;
}

function cachePutAllBatched_(cache, kvMap, ttlSec, maxKeysPerBatch, maxBytesPerBatch, singleMaxBytes) {
  if (!cache || !kvMap || typeof kvMap !== "object") return { batches: 0, fallbackCount: 0, chunkedCount: 0 };
  ttlSec = ttlSec || 21600;
  var maxK = (typeof maxKeysPerBatch === "number" && maxKeysPerBatch > 0) ? maxKeysPerBatch : CACHE_BATCH_MAX_KEYS;
  var maxB = (typeof maxBytesPerBatch === "number" && maxBytesPerBatch > 0) ? maxBytesPerBatch : CACHE_BATCH_MAX_BYTES;
  var singleLimit = (typeof singleMaxBytes === "number" && singleMaxBytes > 0) ? singleMaxBytes : Math.min(81920, maxB);
  var allKeys = Object.keys(kvMap);
  if (!allKeys.length) return { batches: 0, fallbackCount: 0, chunkedCount: 0 };

  if (typeof cache.putAll !== "function") {
    allKeys.forEach(function(k) {
      cachePutChunked_(cache, k, kvMap[k], ttlSec, singleLimit);
    });
    return { batches: 0, fallbackCount: allKeys.length, chunkedCount: 0 };
  }

  var batches = [];
  var curMap = {};
  var curKeys = [];
  var curBytes = 0;
  var chunkedCount = 0;

  for (var i = 0; i < allKeys.length; i++) {
    var k = allKeys[i];
    var v = String(kvMap[k] === undefined || kvMap[k] === null ? "" : kvMap[k]);
    var vBytes = estimateUtf8Bytes_(v);
    var itemBytes = estimateUtf8Bytes_(k) + vBytes;
    // s16c #1：遇到單一 item 超過批次上限（或單值分片門檻）時，改走分片寫入，不要直接放進批次
    if (itemBytes > maxB || vBytes > singleLimit) {
      chunkedCount++;
      cachePutChunked_(cache, k, v, ttlSec, singleLimit);
      continue;
    }
    if (curKeys.length >= maxK || (curKeys.length > 0 && (curBytes + itemBytes) > maxB)) {
      batches.push({ map: curMap, keys: curKeys, bytes: curBytes });
      curMap = {};
      curKeys = [];
      curBytes = 0;
    }
    curMap[k] = v;
    curKeys.push(k);
    curBytes += itemBytes;
  }
  if (curKeys.length > 0) {
    batches.push({ map: curMap, keys: curKeys, bytes: curBytes });
  }

  var fallbackCount = 0;
  for (var bi = 0; bi < batches.length; bi++) {
    var b = batches[bi];
    try {
      cache.putAll(b.map, ttlSec);
    } catch (ePutBatch) {
      b.keys.forEach(function(k) {
        fallbackCount++;
        cachePutChunked_(cache, k, b.map[k], ttlSec, singleLimit);
      });
    }
  }
  return { batches: batches.length, fallbackCount: fallbackCount, chunkedCount: chunkedCount };
}

/**
 * CacheService 分片寫入與讀取輔助函式（遵守單一 key <= 100KB 限制，預設 80KB 自動分片，且不切在 surrogate pair 中間）
 */
function cachePutChunked_(cache, baseKey, strVal, ttlSec, maxChunkBytes) {
  if (!cache || !baseKey || typeof strVal !== "string") return false;
  ttlSec = ttlSec || 21600;
  maxChunkBytes = maxChunkBytes || 81920;
  try {
    var estBytes = estimateUtf8Bytes_(strVal);
    if (estBytes <= maxChunkBytes) {
      cache.put(baseKey, strVal, ttlSec);
      return true;
    }
    var chunks = splitStringForCacheChunks_(strVal, maxChunkBytes);
    for (var ci = 0; ci < chunks.length; ci++) {
      cache.put(baseKey + "__p" + ci, chunks[ci], ttlSec);
    }
    cache.put(baseKey, JSON.stringify({ __chunked: true, count: chunks.length }), ttlSec);
    return true;
  } catch (e) {
    return false;
  }
}

function cacheGetChunked_(cache, baseKey) {
  if (!cache || !baseKey) return null;
  try {
    var head = cache.get(baseKey);
    if (head === null || head === undefined) return null;
    if (head.indexOf('"__chunked":true') !== -1) {
      var meta = JSON.parse(head);
      if (!meta || !meta.__chunked || !(meta.count > 0)) return null;
      var parts = [];
      for (var i = 0; i < meta.count; i++) {
        var p = cache.get(baseKey + "__p" + i);
        if (p === null || p === undefined) return null;
        parts.push(p);
      }
      return parts.join("");
    }
    return head;
  } catch (e) {
    return null;
  }
}

/**
 * 2-2 平行取得多檔個股或大盤指數 (TSE000 / OTC000) 之日 K OHLCV
 * - 共用 klineUrl_，用 fetchAll 平行抓取，ETF 失敗自動互換；結果以 CacheService 快取到當日收盤後（需分片時分片）
 * - F-DIAG #3：交易日 13:50 之後，若 K 線最新日期不是今天，不寫入快取（讀取時亦忽略最新日期非今天的舊快取）；補值後的 K 線絕不寫入快取
 */
function fetchOhlcvFor_(codeList, opts) {
  opts = opts || {};
  var timings = { cacheReadMs: 0, fetchAllMs: 0, parseMs: 0, cacheWriteMs: 0 };
  var reqMaxBars = Math.max(Number(opts.maxBars) || 180, 120);
  var storeMaxBars = Math.max(reqMaxBars, 360);
  var ohlcv = {}, reasons = {};
  var now = (opts.now instanceof Date) ? opts.now : new Date();
  var dayKey = Utilities.formatDate(now, "Asia/Taipei", "yyyyMMdd");
  var todayKey = Utilities.formatDate(now, "Asia/Taipei", "yyyy/MM/dd");
  var hhmm = parseInt(Utilities.formatDate(now, "Asia/Taipei", "HHmm"), 10) || 0;
  var isTradingPost = isTradingDay_(now) && hhmm >= 1350;
  var sessionTag = hhmm >= 1350 ? (dayKey + "_post") : (dayKey + "_pre");
  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (eC) {}

  var sliceBars = function(bars) {
    if (!Array.isArray(bars)) return [];
    return bars.length > reqMaxBars ? bars.slice(bars.length - reqMaxBars) : bars.slice();
  };

  var unique = [];
  var seen = {};
  (Array.isArray(codeList) ? codeList : []).forEach(function(raw) {
    var c = normalizeCode_(raw);
    if (c && !seen[c]) { seen[c] = true; unique.push(c); }
  });

  var toFetch = [];
  var tCacheR0 = Date.now();
  var bulkCached = null;
  if (!opts.forceRefresh && cache && typeof cache.getAll === "function" && unique.length > 0) {
    try {
      var cacheKeys = unique.map(function(c) { return "OHLCV_" + c + "_" + sessionTag; });
      bulkCached = cacheGetAllBatched_(cache, cacheKeys, CACHE_GETALL_MAX_KEYS, CACHE_BATCH_MAX_BYTES);
    } catch (eGa) {
      bulkCached = null;
    }
  }
  unique.forEach(function(c) {
    if (!opts.forceRefresh && cache) {
      var baseKey = "OHLCV_" + c + "_" + sessionTag;
      var cachedStr = null;
      if (bulkCached && Object.prototype.hasOwnProperty.call(bulkCached, baseKey)) {
        var rawHead = bulkCached[baseKey];
        if (rawHead && rawHead.indexOf('"__chunked":true') !== -1) {
          cachedStr = cacheGetChunked_(cache, baseKey);
        } else {
          cachedStr = rawHead;
        }
      } else if (!bulkCached) {
        cachedStr = cacheGetChunked_(cache, baseKey);
      }
      if (cachedStr) {
        try {
          var parsed = JSON.parse(cachedStr);
          var cachedBars = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.bars) ? parsed.bars : null);
          var cachedCap = (parsed && !Array.isArray(parsed) && Number(parsed.cap)) ? Number(parsed.cap) : (cachedBars ? cachedBars.length : 0);
          if (cachedBars && cachedBars.length && cachedCap >= reqMaxBars) {
            var cachedLastDate = String((cachedBars[cachedBars.length - 1] && cachedBars[cachedBars.length - 1][0]) || "").trim();
            if (!isTradingPost || cachedLastDate === todayKey) {
              ohlcv[c] = sliceBars(cachedBars);
              return;
            }
          }
        } catch (eP) {}
      }
    }
    toFetch.push(c);
  });
  timings.cacheReadMs = Date.now() - tCacheR0;

  var fetchedCount = 0;
  var failTypeByCode = {};
  var parseOpts = Object.assign({}, opts, { maxBars: storeMaxBars });
  var pendingCacheBatch = {};
  var pendingCacheCount = 0;

  var attempt = function(codes, etfFlags) {
    if (!codes.length) return [];
    fetchedCount += codes.length;
    var resps = null;
    var tFetch0 = Date.now();
    try {
      resps = UrlFetchApp.fetchAll(codes.map(function(c, i) {
        return {
          url: klineUrl_(c, etfFlags[i]),
          muteHttpExceptions: true
        };
      }));
    } catch (eFetchAll) {
      timings.fetchAllMs += (Date.now() - tFetch0);
      var netMsg = String((eFetchAll && eFetchAll.message) || eFetchAll || "fetchAll_error");
      codes.forEach(function(c) {
        reasons[c] = "網路失敗: " + netMsg;
        failTypeByCode[c] = "network";
      });
      return codes.slice();
    }
    timings.fetchAllMs += (Date.now() - tFetch0);

    var bad = [];
    var tParse0 = Date.now();
    resps.forEach(function(res, i) {
      var c = codes[i];
      try {
        var codeStatus = res && typeof res.getResponseCode === "function" ? res.getResponseCode() : 0;
        if (codeStatus !== 200) {
          failTypeByCode[c] = "network";
          throw new Error("HTTP " + codeStatus);
        }
        var bars = [];
        try {
          bars = parseKlineOhlcv_(JSON.parse(res.getContentText()), parseOpts);
        } catch (eJson) {
          failTypeByCode[c] = "empty_data";
          throw new Error("解析不到 OHLCV 資料");
        }
        if (!bars.length) {
          failTypeByCode[c] = "empty_data";
          throw new Error("解析不到 OHLCV 資料");
        }
        ohlcv[c] = sliceBars(bars);
        delete reasons[c];
        delete failTypeByCode[c];
        var latestBarDate = String((bars[bars.length - 1] && bars[bars.length - 1][0]) || "").trim();
        var shouldCache = !(isTradingPost && latestBarDate !== todayKey);
        if (cache && shouldCache) {
          var cacheKey = "OHLCV_" + c + "_" + sessionTag;
          var cachePayload = JSON.stringify({ cap: storeMaxBars, bars: bars });
          var payloadBytes = estimateUtf8Bytes_(cacheKey) + estimateUtf8Bytes_(cachePayload);
          if (payloadBytes <= 81920 && typeof cache.putAll === "function") {
            pendingCacheBatch[cacheKey] = cachePayload;
            pendingCacheCount++;
          } else {
            cachePutChunked_(cache, cacheKey, cachePayload, 21600);
          }
        }
      } catch (e) {
        reasons[c] = e.message;
        if (!failTypeByCode[c]) failTypeByCode[c] = "network";
        bad.push(c);
      }
    });
    timings.parseMs += (Date.now() - tParse0);
    return bad;
  };

  var isEtf = function(c) { return /^00/.test(c); };
  if (toFetch.length) {
    var bad1 = attempt(toFetch, toFetch.map(isEtf));
    // s16b B7 #1：恢復 stk／etf 互換原本語意：任何非大盤代號只要第一次抓取失敗（任何 HTTP 狀態、空資料、解析失敗、fetchAll 拋出例外），
    // 都改用另一個端點再試一次；大盤代號（TSE000、OTC000）不互換，保留 00 開頭先試 etf_tw 的優先順序
    var retryList = bad1.filter(function(c) {
      return c !== "TSE000" && c !== "OTC000";
    });
    if (retryList.length) {
      attempt(retryList, retryList.map(function(c) { return !isEtf(c); }));
    }
  }

  if (cache && pendingCacheCount > 0) {
    var tCacheW0 = Date.now();
    cachePutAllBatched_(cache, pendingCacheBatch, 21600, CACHE_BATCH_MAX_KEYS, CACHE_BATCH_MAX_BYTES);
    timings.cacheWriteMs = Date.now() - tCacheW0;
  }

  var failed = [];
  var networkFailed = [];
  var emptyDataFailed = [];
  unique.forEach(function(c) {
    if (!ohlcv[c]) {
      ohlcv[c] = [];
      var itemDesc = c + "(" + (reasons[c] || "未知") + ")";
      failed.push(itemDesc);
      if (failTypeByCode[c] === "empty_data") emptyDataFailed.push(itemDesc);
      else networkFailed.push(itemDesc);
    }
  });
  return {
    ohlcv: ohlcv,
    failed: failed,
    networkFailed: networkFailed,
    emptyDataFailed: emptyDataFailed,
    fetchedCount: fetchedCount,
    timings: timings
  };
}

function isValidCalendarYmd_(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1) return false;
  var isLeap = (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
  var mdays = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d <= mdays[m - 1];
}

function formatEpochToTaipei_(ms) {
  if (typeof ms !== "number" || !isFinite(ms)) return null;
  var t = new Date(ms + 8 * 3600000);
  if (isNaN(t.getTime())) return null;
  var pad2 = function(n) { return ("0" + n).slice(-2); };
  var y = t.getUTCFullYear();
  var m = t.getUTCMonth() + 1;
  var d = t.getUTCDate();
  var hh = t.getUTCHours();
  var mm = t.getUTCMinutes();
  var mdStr = pad2(m) + "/" + pad2(d);
  return {
    dateStr: y + "/" + mdStr,
    mdStr: mdStr,
    hhmm: hh * 100 + mm
  };
}

/**
 * D-b 條件 1 & 3 純函式：嚴格驗證每分鐘報價寫入的「更新時間」（含完整日期）
 * - Date 物件一律以 Asia/Taipei (UTC+8) 格式化為 yyyy/MM/dd 後比對完整日期（含年份）
 * - 字串必須為含完整年份之台北時間 `^\d{4}[\/\-]\d{2}[\/\-]\d{2} \d{2}:\d{2}(?::\d{2})?$` 或具明確時區偏移之 ISO 字串
 * - 時、分、秒與曆法日期皆須在合法範圍內，且換算為台北時區後日期 === todayStr、時間 >= 13:30
 */
function parseUpdateTimeTaipei_(rawUpdateTime, todayStr) {
  if (rawUpdateTime === null || rawUpdateTime === undefined || rawUpdateTime === "" || rawUpdateTime === "-") {
    return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
  }
  var normToday = equityDateKey_(todayStr);
  if (!normToday || !/^\d{4}\/\d{2}\/\d{2}$/.test(normToday)) {
    return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
  }

  if (rawUpdateTime instanceof Date) {
    if (isNaN(rawUpdateTime.getTime())) return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
    var tpDate = formatEpochToTaipei_(rawUpdateTime.getTime());
    if (!tpDate) return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
    return {
      ok: true,
      isToday: tpDate.dateStr === normToday,
      hhmm: tpDate.hhmm,
      dateStr: tpDate.dateStr
    };
  }

  if (typeof rawUpdateTime !== "string") {
    return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
  }
  var s = rawUpdateTime;

  // 1. 台北時區完整年月日時分秒：^\d{4}[\/\-]\d{2}[\/\-]\d{2} \d{2}:\d{2}(?::\d{2})?$
  var mLocal = s.match(/^(\d{4})[\/\-](\d{2})[\/\-](\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (mLocal) {
    var y1 = parseInt(mLocal[1], 10);
    var mo1 = parseInt(mLocal[2], 10);
    var d1 = parseInt(mLocal[3], 10);
    var hh1 = parseInt(mLocal[4], 10);
    var mm1 = parseInt(mLocal[5], 10);
    var ss1 = mLocal[6] !== undefined ? parseInt(mLocal[6], 10) : 0;
    if (!isValidCalendarYmd_(y1, mo1, d1) || hh1 < 0 || hh1 > 23 || mm1 < 0 || mm1 > 59 || ss1 < 0 || ss1 > 59) {
      return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
    }
    var fullD1 = mLocal[1] + "/" + mLocal[2] + "/" + mLocal[3];
    return {
      ok: true,
      isToday: fullD1 === normToday,
      hhmm: hh1 * 100 + mm1,
      dateStr: fullD1
    };
  }

  // 2. ISO-8601 含明確時區偏移 (Z 或 ±HH:mm)，嚴格換算為台北時區 (UTC+8)
  var mIso = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):?(\d{2}))$/);
  if (mIso) {
    var y2 = parseInt(mIso[1], 10);
    var mo2 = parseInt(mIso[2], 10);
    var d2 = parseInt(mIso[3], 10);
    var hh2 = parseInt(mIso[4], 10);
    var mm2 = parseInt(mIso[5], 10);
    var ss2 = mIso[6] !== undefined ? parseInt(mIso[6], 10) : 0;
    if (!isValidCalendarYmd_(y2, mo2, d2) || hh2 < 0 || hh2 > 23 || mm2 < 0 || mm2 > 59 || ss2 < 0 || ss2 > 59) {
      return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
    }
    var offsetMin = 0;
    if (mIso[8] !== "Z") {
      var sign = mIso[9] === "-" ? -1 : 1;
      var offH = parseInt(mIso[10], 10);
      var offM = parseInt(mIso[11], 10);
      if (offH > 14 || offM > 59) return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
      offsetMin = sign * (offH * 60 + offM);
    }
    var utcMs = Date.UTC(y2, mo2 - 1, d2, hh2, mm2, ss2) - offsetMin * 60000;
    var tpIso = formatEpochToTaipei_(utcMs);
    if (!tpIso) return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
    return {
      ok: true,
      isToday: tpIso.dateStr === normToday,
      hhmm: tpIso.hhmm,
      dateStr: tpIso.dateStr
    };
  }

  return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
}

/**
 * D-b 條件 2 & 3 純函式：嚴格驗證 list 分頁之「資料時間」
 * - 字串必須完整符合 `^\d{2}/\d{2} \d{2}:\d{2}$`（不接受尾隨字元或非法時分），月日等於今天，時(00..23)、分(00..59)在合法範圍內
 * - Date 物件一律以 Asia/Taipei 格式化成 yyyy/MM/dd 後比對完整日期（含年份，去年同月日不通過）
 */
function parseQuoteDataTime_(rawTime, todayStr) {
  if (rawTime === null || rawTime === undefined || rawTime === "" || rawTime === "-") {
    return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
  }
  var normToday = equityDateKey_(todayStr);
  if (!normToday || !/^\d{4}\/\d{2}\/\d{2}$/.test(normToday)) {
    return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
  }
  var todayYear = parseInt(normToday.slice(0, 4), 10);
  var todayMd = normToday.slice(5); // "MM/dd"

  if (rawTime instanceof Date) {
    if (isNaN(rawTime.getTime())) return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
    var tp = formatEpochToTaipei_(rawTime.getTime());
    if (!tp) return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
    return {
      ok: true,
      isToday: tp.dateStr === normToday,
      hhmm: tp.hhmm,
      dateStr: tp.dateStr
    };
  }

  if (typeof rawTime !== "string") {
    return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
  }
  var mMd = rawTime.match(/^(\d{2})\/(\d{2}) (\d{2}):(\d{2})$/);
  if (!mMd) {
    return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
  }
  var mo = parseInt(mMd[1], 10);
  var da = parseInt(mMd[2], 10);
  var hh = parseInt(mMd[3], 10);
  var mm = parseInt(mMd[4], 10);
  if (!isValidCalendarYmd_(todayYear, mo, da) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return { ok: false, isToday: false, hhmm: -1, dateStr: "" };
  }
  var mdPart = mMd[1] + "/" + mMd[2];
  return {
    ok: true,
    isToday: mdPart === todayMd,
    hhmm: hh * 100 + mm,
    dateStr: normToday.slice(0, 5) + mdPart
  };
}

/**
 * F-DIAG #2 & D-a & D-b 純函式：盤中報價補當天 K 棒
 * - D-a：大盤指數 (TSE000 / OTC000) 不做盤中補值
 * - 若旺得富 K 線最新 K 棒已是 todayKey，直接回傳原 K 線（barSource: "旺得富日K"）
 * - D-b：否則必須同時滿足：
 *   1. 前一交易日 K 棒存在（lastBar[0] === prevTradingDay，不跨日補洞）
 *   2. 每分鐘報價寫入的「更新時間」(quote.updateTime，含完整日期) 以台北時區換算為今天且 >= 13:30
 *   3. 該列「資料時間」(quote.dataTime) 字串完整符合 `^\d{2}/\d{2} \d{2}:\d{2}$`（或 Date 台北完整日期等於今天），月日等於今天、時分合法且 >= 13:30
 *   4. 開高低收皆 > 0、符合「最低 <= 開、收 <= 最高」、且成交量 > 0（停牌/無量不補）
 */
function synthesizeTodayBar_(bars, quote, todayKey, opts) {
  opts = opts || {};
  var safeBars = Array.isArray(bars) ? bars.map(function(b) { return Array.isArray(b) ? b.slice() : b; }) : [];
  var todayStr = equityDateKey_(todayKey);
  if (!todayStr) {
    return { bars: safeBars, synthesized: false, hasTodayBar: false, barSource: "資料未更新", reason: "invalid_today_key" };
  }
  if (!safeBars.length) {
    return { bars: safeBars, synthesized: false, hasTodayBar: false, barSource: "資料未更新", reason: "empty_bars" };
  }

  var lastBar = safeBars[safeBars.length - 1];
  var lastDate = String((lastBar && lastBar[0]) || "").trim();
  if (lastDate === todayStr) {
    return { bars: safeBars, synthesized: false, hasTodayBar: true, barSource: "旺得富日K", reason: "already_has_today" };
  }

  // D-a：大盤指數不做盤中補值
  var codeCheck = String(opts.code || (quote && quote.code) || "").trim().toUpperCase();
  if (codeCheck === "TSE000" || codeCheck === "OTC000") {
    return { bars: safeBars, synthesized: false, hasTodayBar: false, barSource: "資料未更新", reason: "index_no_synthesis" };
  }

  var prevTradingDay = opts.prevTradingDay ? equityDateKey_(opts.prevTradingDay) : "";
  if (!prevTradingDay) {
    var prevDays = alertTradingDays_(alertShiftDays_(todayStr, -1), 1);
    prevTradingDay = prevDays.length ? prevDays[0] : "";
  }
  if (!prevTradingDay || lastDate !== prevTradingDay) {
    return {
      bars: safeBars,
      synthesized: false,
      hasTodayBar: false,
      barSource: "資料未更新",
      reason: "missing_prev_trading_day",
      expectedPrevTradingDay: prevTradingDay,
      actualLastDate: lastDate
    };
  }

  if (!quote || typeof quote !== "object") {
    return { bars: safeBars, synthesized: false, hasTodayBar: false, barSource: "資料未更新", reason: "missing_quote" };
  }

  // D-b 條件 1：每分鐘報價寫入的「更新時間」（含完整日期）以台北時區換算為今天且 >= 13:30
  var utInfo = parseUpdateTimeTaipei_(quote.updateTime, todayStr);
  if (!utInfo.ok || !utInfo.isToday) {
    return { bars: safeBars, synthesized: false, hasTodayBar: false, barSource: "資料未更新", reason: "update_time_not_today" };
  }
  if (utInfo.hhmm < 1330) {
    return { bars: safeBars, synthesized: false, hasTodayBar: false, barSource: "資料未更新", reason: "update_time_before_1330" };
  }

  // D-b 條件 2 & 3：資料時間完整符合 ^\d{2}/\d{2} \d{2}:\d{2}$（或 Date 台北完整日期），為今天且 >= 13:30
  var dtInfo = parseQuoteDataTime_(quote.dataTime !== undefined ? quote.dataTime : quote.time, todayStr);
  if (!dtInfo.ok || !dtInfo.isToday) {
    return { bars: safeBars, synthesized: false, hasTodayBar: false, barSource: "資料未更新", reason: "data_time_not_today" };
  }
  if (dtInfo.hhmm < 1330) {
    return { bars: safeBars, synthesized: false, hasTodayBar: false, barSource: "資料未更新", reason: "data_time_before_1330" };
  }

  var strictNum = function(v) {
    if (v === null || v === undefined || v === "" || v === "-" || typeof v === "boolean") return NaN;
    if (typeof v === "number") return isFinite(v) ? v : NaN;
    if (typeof v !== "string") return NaN;
    var clean = v.replace(/,/g, "").trim();
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(clean)) return NaN;
    var parsed = Number(clean);
    return isFinite(parsed) ? parsed : NaN;
  };
  var open = strictNum(quote.open);
  var high = strictNum(quote.high);
  var low = strictNum(quote.low);
  var close = strictNum(quote.close !== undefined ? quote.close : quote.price);
  var rawVol = quote.volume !== undefined ? quote.volume : quote.vol;
  var vol = strictNum(rawVol);

  if (isNaN(open) || isNaN(high) || isNaN(low) || isNaN(close) || open <= 0 || high <= 0 || low <= 0 || close <= 0) {
    return { bars: safeBars, synthesized: false, hasTodayBar: false, barSource: "資料未更新", reason: "ohlc_non_positive" };
  }
  if (!(low <= open && open <= high && low <= close && close <= high)) {
    return { bars: safeBars, synthesized: false, hasTodayBar: false, barSource: "資料未更新", reason: "ohlc_out_of_range" };
  }
  // 停牌 / 缺量 / 0 量不補
  if (isNaN(vol) || vol <= 0) {
    return { bars: safeBars, synthesized: false, hasTodayBar: false, barSource: "資料未更新", reason: "invalid_volume" };
  }

  var finalVol = Math.round(vol);
  if (finalVol <= 0) {
    return { bars: safeBars, synthesized: false, hasTodayBar: false, barSource: "資料未更新", reason: "invalid_volume" };
  }
  var newBar = [todayStr, open, high, low, close, finalVol];

  return {
    bars: safeBars.concat([newBar]),
    synthesized: true,
    hasTodayBar: true,
    barSource: "盤中報價補值",
    reason: "ok",
    bar: newBar
  };
}

/**
 * F-DIAG #2 & D-a & D-b 輔助：僅從 list 分頁讀取個股盤中報價（含 O 欄更新時間與 Q 欄資料時間；大盤不做盤中補值）
 */
function readIntradayQuotesForDiagnosis_(ss, preloadedListVals) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  var quotes = {};
  if (!ss && !Array.isArray(preloadedListVals)) return quotes;

  var vals = Array.isArray(preloadedListVals) ? preloadedListVals : null;
  if (!vals && ss) {
    var listSheet = ss.getSheetByName(CONFIG.LIST_SHEET_NAME);
    if (listSheet && listSheet.getLastRow() >= 2) {
      var lRows = listSheet.getLastRow() - 1;
      vals = listSheet.getRange(2, 11, lRows, 18).getValues(); // K~AB 欄 (0-based: 0=K, 1=L, 4=O更新時間, 6=Q資料時間, 8=S現價, 11=V開, 12=W高, 13=X低, 17=AB總量)
    }
  }
  if (vals && vals.length) {
    for (var i = 0; i < vals.length; i++) {
      var r = vals[i];
      var c = normalizeCode_(r[0] || r[1]);
      if (!c || c === "TSE000" || c === "OTC000") continue;
      quotes[c] = {
        code: c,
        updateTime: r[4],
        dataTime: r[6],
        open: r[11],
        high: r[12],
        low: r[13],
        close: r[8],
        volume: r[17]
      };
    }
  }

  return quotes;
}

/**
 * s21：屬於「報價問題」而可列入收盤後旺得富即時報價 (stock_rt) 補抓清單之原因
 * - 列入：missing_quote、update_time_not_today、update_time_before_1330、data_time_not_today、data_time_before_1330、ohlc_non_positive、ohlc_out_of_range、invalid_volume
 * - 不列入：missing_prev_trading_day、index_no_synthesis、already_has_today、invalid_today_key、empty_bars
 */
var DIAG_REALTIME_FALLBACK_REASONS = {
  missing_quote: true,
  update_time_not_today: true,
  update_time_before_1330: true,
  data_time_not_today: true,
  data_time_before_1330: true,
  ohlc_non_positive: true,
  ohlc_out_of_range: true,
  invalid_volume: true
};

function shouldFallbackToRealtimeQuote_(synResult, code) {
  var codeCheck = String(code || "").trim().toUpperCase();
  if (!codeCheck || codeCheck === "TSE000" || codeCheck === "OTC000") return false;
  if (!synResult || typeof synResult !== "object" || synResult.hasTodayBar) return false;
  return Boolean(DIAG_REALTIME_FALLBACK_REASONS[String(synResult.reason || "")]);
}

/**
 * s21 & s21b 純函式：將旺得富即時報價 (stock_rt) JSON 轉為與 list 分頁相同結構之 quote 物件
 * - updateTime：本次抓取時間（台北時區完整日期時間）
 * - dataTime：NowDate 必須完整符合 ISO 格式 ^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$ 且 new Date() 可解析，
 *   並以 Asia/Taipei 換算完整 yyyy/MM/dd 核對必須等於抓取日 (fetchedAt 的台北日期)；不符合或不同日一律視為無效 (dataTime = "-"、reason = "data_time_not_today")，通過後才轉為 MM/dd HH:mm
 * - open = OpenPrice、high = HighPrice、low = LowPrice、close = Price
 * - volume = TotalVolume / 1000（張）
 */
function buildDiagQuoteFromRealtime_(json, fetchedAt) {
  var d = json;
  if (typeof d === "string") {
    try {
      d = JSON.parse(d);
    } catch (eParse) {
      return null;
    }
  }
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;

  var updateTime = "";
  var fetchedDateStr = "";
  if (fetchedAt instanceof Date) {
    if (!isNaN(fetchedAt.getTime())) {
      var tpFetch = formatEpochToTaipei_(fetchedAt.getTime());
      if (tpFetch) {
        var fSec = ("0" + new Date(fetchedAt.getTime() + 8 * 3600000).getUTCSeconds()).slice(-2);
        var fHh = ("0" + Math.floor(tpFetch.hhmm / 100)).slice(-2);
        var fMm = ("0" + (tpFetch.hhmm % 100)).slice(-2);
        updateTime = tpFetch.dateStr + " " + fHh + ":" + fMm + ":" + fSec;
        fetchedDateStr = tpFetch.dateStr;
      }
    }
  } else if (typeof fetchedAt === "string" && fetchedAt.trim()) {
    updateTime = fetchedAt.trim();
    var mUpLocal = updateTime.match(/^(\d{4})[\/\-](\d{2})[\/\-](\d{2})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if (mUpLocal) {
      var uy = parseInt(mUpLocal[1], 10);
      var umo = parseInt(mUpLocal[2], 10);
      var uda = parseInt(mUpLocal[3], 10);
      var uhh = mUpLocal[4] !== undefined ? parseInt(mUpLocal[4], 10) : 0;
      var umm = mUpLocal[5] !== undefined ? parseInt(mUpLocal[5], 10) : 0;
      var uss = mUpLocal[6] !== undefined ? parseInt(mUpLocal[6], 10) : 0;
      if (isValidCalendarYmd_(uy, umo, uda) && uhh >= 0 && uhh <= 23 && umm >= 0 && umm <= 59 && uss >= 0 && uss <= 59) {
        fetchedDateStr = mUpLocal[1] + "/" + mUpLocal[2] + "/" + mUpLocal[3];
      }
    } else {
      var mUpIso = updateTime.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|([+-])(\d{2}):(\d{2}))$/);
      if (mUpIso) {
        var uiy = parseInt(mUpIso[1], 10);
        var uimo = parseInt(mUpIso[2], 10);
        var uida = parseInt(mUpIso[3], 10);
        var uihh = parseInt(mUpIso[4], 10);
        var uimm = parseInt(mUpIso[5], 10);
        var uiss = mUpIso[6] !== undefined ? parseInt(mUpIso[6], 10) : 0;
        var uOffOk = true;
        if (mUpIso[8] !== "Z") {
          var uOffH = parseInt(mUpIso[10], 10);
          var uOffM = parseInt(mUpIso[11], 10);
          if (uOffH > 14 || uOffM > 59) uOffOk = false;
        }
        if (uOffOk && isValidCalendarYmd_(uiy, uimo, uida) && uihh >= 0 && uihh <= 23 && uimm >= 0 && uimm <= 59 && uiss >= 0 && uiss <= 59) {
          var dtUp = new Date(updateTime);
          if (!isNaN(dtUp.getTime())) {
            var tpUp = formatEpochToTaipei_(dtUp.getTime());
            if (tpUp) fetchedDateStr = tpUp.dateStr;
          }
        }
      }
    }
  }

  var dataTime = "-";
  var dataTimeReason = "data_time_not_today";
  if (typeof d.NowDate === "string") {
    var rawNowStr = d.NowDate.trim();
    var mIso = rawNowStr.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|([+-])(\d{2}):(\d{2}))?$/);
    if (mIso) {
      var iy = parseInt(mIso[1], 10);
      var imo = parseInt(mIso[2], 10);
      var ida = parseInt(mIso[3], 10);
      var ihh = parseInt(mIso[4], 10);
      var imm = parseInt(mIso[5], 10);
      var iss = mIso[6] !== undefined ? parseInt(mIso[6], 10) : 0;
      var tzValid = true;
      if (mIso[8] && mIso[8] !== "Z") {
        var offH = parseInt(mIso[10], 10);
        var offM = parseInt(mIso[11], 10);
        if (offH > 14 || offM > 59) tzValid = false;
      }
      if (tzValid && isValidCalendarYmd_(iy, imo, ida) && ihh >= 0 && ihh <= 23 && imm >= 0 && imm <= 59 && iss >= 0 && iss <= 59) {
        var isoToParse = mIso[8] ? rawNowStr : (rawNowStr + "+08:00");
        var parsedDt = new Date(isoToParse);
        if (!isNaN(parsedDt.getTime())) {
          var nowTaipeiDate = "";
          var nowTaipeiMdHm = "";
          try {
            nowTaipeiDate = Utilities.formatDate(parsedDt, "Asia/Taipei", "yyyy/MM/dd");
            nowTaipeiMdHm = Utilities.formatDate(parsedDt, "Asia/Taipei", "MM/dd HH:mm");
          } catch (eFmt) {
            var tpFallback = formatEpochToTaipei_(parsedDt.getTime());
            if (tpFallback) {
              nowTaipeiDate = tpFallback.dateStr;
              var fbHh = ("0" + Math.floor(tpFallback.hhmm / 100)).slice(-2);
              var fbMm = ("0" + (tpFallback.hhmm % 100)).slice(-2);
              nowTaipeiMdHm = tpFallback.mdStr + " " + fbHh + ":" + fbMm;
            }
          }
          if (fetchedDateStr && nowTaipeiDate === fetchedDateStr && /^\d{2}\/\d{2} \d{2}:\d{2}$/.test(nowTaipeiMdHm)) {
            dataTime = nowTaipeiMdHm;
            dataTimeReason = "";
          }
        }
      }
    }
  }

  var parseRtVolNum_ = function(v) {
    if (v === null || v === undefined || v === "" || v === "-" || typeof v === "boolean") return NaN;
    if (typeof v === "number") return isFinite(v) ? v : NaN;
    if (typeof v !== "string") return NaN;
    var clean = v.replace(/,/g, "").trim();
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(clean)) return NaN;
    var n = Number(clean);
    return isFinite(n) ? n : NaN;
  };
  var totalVol = parseRtVolNum_(d.TotalVolume);
  var volumeInLots = isFinite(totalVol) ? (totalVol / 1000) : "-";

  var outQuote = {
    updateTime: updateTime,
    dataTime: dataTime,
    open: (d.OpenPrice !== undefined && d.OpenPrice !== null && d.OpenPrice !== "") ? d.OpenPrice : "-",
    high: (d.HighPrice !== undefined && d.HighPrice !== null && d.HighPrice !== "") ? d.HighPrice : "-",
    low: (d.LowPrice !== undefined && d.LowPrice !== null && d.LowPrice !== "") ? d.LowPrice : "-",
    close: (d.Price !== undefined && d.Price !== null && d.Price !== "") ? d.Price : "-",
    volume: volumeInLots
  };
  if (dataTimeReason) outQuote.reason = dataTimeReason;
  return outQuote;
}

/**
 * 2-3 純函式：均線指標 (MA5 / 10 / 20 / 60、排列狀態、MA20/MA60 今日扣抵價与未來3日平均扣抵價、斜率方向、糾結度、BIAS20)
 */
function computeMAIndicators_(bars) {
  if (!Array.isArray(bars) || !bars.length) return null;
  var n = bars.length;
  var closes = bars.map(function(b) { return Number(b[4]) || 0; });
  var lastClose = closes[n - 1];

  var calcMaSeries = function(period) {
    var arr = new Array(n).fill(null);
    var sum = 0;
    for (var i = 0; i < n; i++) {
      sum += closes[i];
      if (i >= period) sum -= closes[i - period];
      if (i >= period - 1) arr[i] = sum / period;
    }
    return arr;
  };

  var ma5Series = calcMaSeries(5);
  var ma10Series = calcMaSeries(10);
  var ma20Series = calcMaSeries(20);
  var ma60Series = calcMaSeries(60);

  var ma5 = ma5Series[n - 1];
  var ma10 = ma10Series[n - 1];
  var ma20 = ma20Series[n - 1];
  var ma60 = ma60Series[n - 1];

  // 糾結度 = (max - min)(MA5, MA10, MA20) / 收盤
  var tangleRatio = null, tanglePct = null;
  if (ma5 !== null && ma10 !== null && ma20 !== null && lastClose > 0) {
    var mx = Math.max(ma5, ma10, ma20);
    var mn = Math.min(ma5, ma10, ma20);
    tangleRatio = (mx - mn) / lastClose;
    tanglePct = tangleRatio * 100;
  }

  // 排列狀態：多頭 / 空頭 / 糾結 / 其他
  var alignment = "其他";
  if (ma5 !== null && ma10 !== null && ma20 !== null) {
    var isBull = ma5 > ma10 && ma10 > ma20 && (ma60 === null || ma20 > ma60);
    var isBear = ma5 < ma10 && ma10 < ma20 && (ma60 === null || ma20 < ma60);
    if (isBull) alignment = "多頭";
    else if (isBear) alignment = "空頭";
    else if (tangleRatio !== null && tangleRatio <= 0.03) alignment = "糾結";
  }

  var calcDeduct = function(period, maSeries) {
    if (n < period) {
      return { today: null, next3Avg: null, slope: "資料不足", slopeSign: 0 };
    }
    var todayDeduct = closes[n - period];
    var next3 = [];
    for (var k = 1; k <= 3; k++) {
      var idx = n - period + k;
      if (idx >= 0 && idx < n) next3.push(closes[idx]);
    }
    var next3Avg = next3.length ? (next3.reduce(function(a, b) { return a + b; }, 0) / next3.length) : null;
    var curMa = maSeries[n - 1];
    var prevMa = n >= period + 1 ? maSeries[n - 2] : null;
    var slope = "走平", slopeSign = 0;
    if (curMa !== null && prevMa !== null) {
      if (curMa > prevMa + 1e-9) { slope = "上揚"; slopeSign = 1; }
      else if (curMa < prevMa - 1e-9) { slope = "下彎"; slopeSign = -1; }
    } else if (lastClose > todayDeduct) {
      slope = "上揚"; slopeSign = 1;
    } else if (lastClose < todayDeduct) {
      slope = "下彎"; slopeSign = -1;
    }
    return { today: todayDeduct, next3Avg: next3Avg, slope: slope, slopeSign: slopeSign };
  };

  var ma20Deduct = calcDeduct(20, ma20Series);
  var ma60Deduct = calcDeduct(60, ma60Series);
  var bias20 = (ma20 !== null && ma20 > 0) ? ((lastClose - ma20) / ma20 * 100) : null;

  return {
    ma5: ma5,
    ma10: ma10,
    ma20: ma20,
    ma60: ma60,
    ma5Series: ma5Series,
    ma10Series: ma10Series,
    ma20Series: ma20Series,
    ma60Series: ma60Series,
    alignment: alignment,
    tangleRatio: tangleRatio,
    tanglePct: tanglePct,
    bias20: bias20,
    ma20Deduct: ma20Deduct,
    ma60Deduct: ma60Deduct
  };
}

/**
 * 2-3 純函式：量能指標与價量型態
 * - MAV5 / MAV20、量比 (今日量/MAV5、今日量/MAV20)
 * - 近 20 日（不含當日）最大量 K 棒之日期、高、低、量
 * - 價量型態：攻擊量、量縮回檔、凹洞量、高檔爆量長黑、量價背離
 */
function computeVolumeIndicators_(bars, maInfo, maxVolLookback) {
  if (!Array.isArray(bars) || !bars.length) return null;
  var n = bars.length;
  maxVolLookback = maxVolLookback || (CONFIG.SIGNAL && CONFIG.SIGNAL.MAX_VOL_LOOKBACK) || 20;
  var ma = maInfo || computeMAIndicators_(bars);
  var lastBar = bars[n - 1];
  var open = Number(lastBar[1]) || 0;
  var high = Number(lastBar[2]) || 0;
  var low = Number(lastBar[3]) || 0;
  var close = Number(lastBar[4]) || 0;
  var todayVol = Number(lastBar[5]) || 0;
  var prevClose = n >= 2 ? (Number(bars[n - 2][4]) || 0) : close;
  var chgPct = prevClose > 0 ? ((close - prevClose) / prevClose * 100) : 0;

  var slice5 = bars.slice(-5);
  var slice20 = bars.slice(-20);
  var mav5 = slice5.reduce(function(s, b) { return s + (Number(b[5]) || 0); }, 0) / slice5.length;
  var mav20 = slice20.reduce(function(s, b) { return s + (Number(b[5]) || 0); }, 0) / slice20.length;
  var volRatio5 = mav5 > 0 ? (todayVol / mav5) : null;
  var volRatio20 = mav20 > 0 ? (todayVol / mav20) : null;

  // 近 20 日（不含當日）最大量 K 棒
  var prevWindow = bars.slice(Math.max(0, n - 1 - maxVolLookback), n - 1);
  var maxVolBar20 = null;
  prevWindow.forEach(function(b) {
    var v = Number(b[5]) || 0;
    if (!maxVolBar20 || v > maxVolBar20.volume) {
      maxVolBar20 = {
        date: String(b[0]),
        open: Number(b[1]),
        high: Number(b[2]),
        low: Number(b[3]),
        close: Number(b[4]),
        volume: v
      };
    }
  });

  // 價量型態判讀
  var patterns = [];
  if (todayVol === 0) {
    patterns.push("停牌/無量");
  } else {
    // 1. 攻擊量：漲 > 1.5% 且量 > 1.3 * MAV5
    if (chgPct > 1.5 && mav5 > 0 && todayVol > 1.3 * mav5) {
      patterns.push("攻擊量");
    }
    // 2. 量縮回檔：跌、收 >= MA20、量 < 0.7 * MAV5
    if (n >= 2 && close < prevClose && ma && ma.ma20 !== null && close >= ma.ma20 && mav5 > 0 && todayVol < 0.7 * mav5) {
      patterns.push("量縮回檔");
    }
    // 3. 凹洞量：量為近 10 日最低
    var slice10 = bars.slice(-10);
    if (slice10.length >= 2) {
      var vols10 = slice10.map(function(b) { return Number(b[5]) || 0; });
      var min10 = Math.min.apply(null, vols10);
      var max10 = Math.max.apply(null, vols10);
      if (todayVol <= min10 && todayVol < max10) {
        patterns.push("凹洞量");
      }
    }
    // 4. 高檔爆量長黑：距 20 日高點 < 5%、量 > 2 * MAV20、收 < 開或上影線 > 振幅 50%
    var high20 = slice20.reduce(function(mx, b) { return Math.max(mx, Number(b[2]) || 0); }, 0);
    var distHigh20 = high20 > 0 ? ((high20 - Math.max(high, close)) / high20) : 1;
    var distCloseHigh20 = high20 > 0 ? ((high20 - close) / high20) : 1;
    var range = high - low;
    var upperShadowRatio = range > 0 ? ((high - Math.max(open, close)) / range) : 0;
    if ((distHigh20 < 0.05 || distCloseHigh20 < 0.05) && mav20 > 0 && todayVol > 2 * mav20 && (close < open || upperShadowRatio > 0.5)) {
      patterns.push("高檔爆量長黑");
    }
    // 5. 量價背離：收創 20 日新高但量 < MAV5
    if (slice20.length >= 2) {
      var maxClose20 = slice20.reduce(function(mx, b) { return Math.max(mx, Number(b[4]) || 0); }, 0);
      var prevMaxClose = slice20.slice(0, -1).reduce(function(mx, b) { return Math.max(mx, Number(b[4]) || 0); }, 0);
      if (close >= maxClose20 && close > prevMaxClose && mav5 > 0 && todayVol < mav5) {
        patterns.push("量價背離");
      }
    }
  }

  return {
    todayVol: todayVol,
    mav5: mav5,
    mav20: mav20,
    volRatio5: volRatio5,
    volRatio20: volRatio20,
    maxVolBar20: maxVolBar20,
    patterns: patterns
  };
}

/**
 * 2-3 純函式：KD(9,3,3)
 * - RSV = (C - L9) / (H9 - L9) * 100 (H9 = L9 時 RSV 取 50)
 * - K = 2/3 * K前 + 1/3 * RSV；D = 2/3 * D前 + 1/3 * K；K、D 初值 50
 * - KD 高檔鈍化 = K > 80 連續 >= 3 日
 */
function computeKD_(bars, period) {
  if (!Array.isArray(bars) || !bars.length) return null;
  period = period || 9;
  var n = bars.length;
  var rsvSeries = new Array(n);
  var kSeries = new Array(n);
  var dSeries = new Array(n);
  var kPrev = 50, dPrev = 50;

  for (var i = 0; i < n; i++) {
    var start = Math.max(0, i - period + 1);
    var h9 = -Infinity, l9 = Infinity;
    for (var j = start; j <= i; j++) {
      var hj = Number(bars[j][2]);
      var lj = Number(bars[j][3]);
      if (hj > h9) h9 = hj;
      if (lj < l9) l9 = lj;
    }
    var c = Number(bars[i][4]);
    var rsv = (h9 === l9 || h9 <= l9) ? 50 : ((c - l9) / (h9 - l9) * 100);
    var k = (2 * kPrev + rsv) / 3;
    var d = (2 * dPrev + k) / 3;
    rsvSeries[i] = rsv;
    kSeries[i] = k;
    dSeries[i] = d;
    kPrev = k;
    dPrev = d;
  }

  var passivationDays = 0;
  for (var p = n - 1; p >= 0; p--) {
    if (kSeries[p] > 80) passivationDays++;
    else break;
  }

  return {
    rsv: rsvSeries[n - 1],
    k: kSeries[n - 1],
    d: dSeries[n - 1],
    rsvSeries: rsvSeries,
    kSeries: kSeries,
    dSeries: dSeries,
    passivationDays: passivationDays,
    highPassivation: passivationDays >= 3
  };
}

/**
 * 2-3 純函式：MACD(12,26,9)
 * - DIF = EMA12 - EMA26；MACD = EMA9(DIF)；OSC = DIF - MACD
 */
function computeMACD_(bars, fastPeriod, slowPeriod, signalPeriod) {
  if (!Array.isArray(bars) || !bars.length) return null;
  fastPeriod = fastPeriod || 12;
  slowPeriod = slowPeriod || 26;
  signalPeriod = signalPeriod || 9;
  var n = bars.length;
  var emaFast = new Array(n);
  var emaSlow = new Array(n);
  var difSeries = new Array(n);
  var macdSeries = new Array(n);
  var oscSeries = new Array(n);

  var kFast = 2 / (fastPeriod + 1);
  var kSlow = 2 / (slowPeriod + 1);
  var kSig = 2 / (signalPeriod + 1);

  for (var i = 0; i < n; i++) {
    var c = Number(bars[i][4]) || 0;
    if (i === 0) {
      emaFast[0] = c;
      emaSlow[0] = c;
      difSeries[0] = 0;
      macdSeries[0] = 0;
      oscSeries[0] = 0;
    } else {
      emaFast[i] = emaFast[i - 1] * (1 - kFast) + c * kFast;
      emaSlow[i] = emaSlow[i - 1] * (1 - kSlow) + c * kSlow;
      difSeries[i] = emaFast[i] - emaSlow[i];
      macdSeries[i] = macdSeries[i - 1] * (1 - kSig) + difSeries[i] * kSig;
      oscSeries[i] = difSeries[i] - macdSeries[i];
    }
  }

  return {
    dif: difSeries[n - 1],
    macd: macdSeries[n - 1],
    osc: oscSeries[n - 1],
    emaFastSeries: emaFast,
    emaSlowSeries: emaSlow,
    difSeries: difSeries,
    macdSeries: macdSeries,
    oscSeries: oscSeries
  };
}

/**
 * 2-3 純函式：ATR(14) Wilder 平滑
 */
function computeATR_(bars, period) {
  if (!Array.isArray(bars) || !bars.length) return null;
  period = period || 14;
  var n = bars.length;
  var trSeries = new Array(n);
  var atrSeries = new Array(n).fill(null);

  for (var i = 0; i < n; i++) {
    var h = Number(bars[i][2]) || 0;
    var l = Number(bars[i][3]) || 0;
    if (i === 0) {
      trSeries[0] = h - l;
    } else {
      var prevC = Number(bars[i - 1][4]) || 0;
      trSeries[i] = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
    }
  }

  if (n < period) {
    var sumShort = trSeries.reduce(function(a, b) { return a + b; }, 0);
    atrSeries[n - 1] = sumShort / n;
  } else {
    var initSum = 0;
    for (var j = 0; j < period; j++) initSum += trSeries[j];
    atrSeries[period - 1] = initSum / period;
    for (var k = period; k < n; k++) {
      atrSeries[k] = (atrSeries[k - 1] * (period - 1) + trSeries[k]) / period;
    }
  }

  return {
    atr: atrSeries[n - 1],
    trSeries: trSeries,
    atrSeries: atrSeries
  };
}

/**
 * 2-3 純函式：波段高低點 (pivot)，左右各 3 根確認（最新 3 根內不判定）
 */
function findPivots_(bars, leftBars, rightBars) {
  if (!Array.isArray(bars)) return { highs: [], lows: [], lastHigh: null, prevHigh: null, lastLow: null, prevLow: null };
  var p = (CONFIG.SIGNAL && CONFIG.SIGNAL.PIVOT_BARS) || 3;
  leftBars = leftBars !== undefined ? leftBars : p;
  rightBars = rightBars !== undefined ? rightBars : p;
  var n = bars.length;
  var highs = [], lows = [];

  for (var i = leftBars; i <= n - 1 - rightBars; i++) {
    var hi = Number(bars[i][2]);
    var li = Number(bars[i][3]);
    var isHigh = true, strictlyHigherLeft = false, strictlyHigherRight = false;
    var isLow = true, strictlyLowerLeft = false, strictlyLowerRight = false;

    for (var l = i - leftBars; l < i; l++) {
      var hl = Number(bars[l][2]), ll = Number(bars[l][3]);
      if (hl >= hi) isHigh = false;
      else strictlyHigherLeft = true;
      if (ll <= li) isLow = false;
      else strictlyLowerLeft = true;
    }
    for (var r = i + 1; r <= i + rightBars; r++) {
      var hr = Number(bars[r][2]), lr = Number(bars[r][3]);
      if (hr > hi) isHigh = false;
      if (hr < hi) strictlyHigherRight = true;
      if (lr < li) isLow = false;
      if (lr > li) strictlyLowerRight = true;
    }

    if (isHigh && strictlyHigherLeft && strictlyHigherRight) {
      highs.push({ idx: i, date: String(bars[i][0]), high: hi, low: li, close: Number(bars[i][4]) });
    }
    if (isLow && strictlyLowerLeft && strictlyLowerRight) {
      lows.push({ idx: i, date: String(bars[i][0]), high: hi, low: li, close: Number(bars[i][4]) });
    }
  }

  return {
    highs: highs,
    lows: lows,
    lastHigh: highs.length >= 1 ? highs[highs.length - 1] : null,
    prevHigh: highs.length >= 2 ? highs[highs.length - 2] : null,
    lastLow: lows.length >= 1 ? lows[lows.length - 1] : null,
    prevLow: lows.length >= 2 ? lows[lows.length - 2] : null
  };
}

/**
 * 2-3 純函式：背離與 KD 高檔鈍化偵測
 * - 比較最近兩個已確認的波段高（低）點，價格創高（低）但 K 值或 OSC 未創高（低），標記頂（底）背離
 * - KD 高檔鈍化 = K > 80 連續 >= 3 日，標記為強勢而非賣訊
 */
function computeDivergence_(bars, pivots, kdInfo, macdInfo) {
  var pv = pivots || findPivots_(bars);
  var kd = kdInfo || computeKD_(bars);
  var macd = macdInfo || computeMACD_(bars);

  var topDivergence = false, topReasons = [];
  var bottomDivergence = false, bottomReasons = [];

  if (pv && pv.prevHigh && pv.lastHigh && kd && macd) {
    var h1 = pv.prevHigh, h2 = pv.lastHigh;
    if (h2.high > h1.high) {
      var k1 = kd.kSeries[h1.idx], k2 = kd.kSeries[h2.idx];
      var o1 = macd.oscSeries[h1.idx], o2 = macd.oscSeries[h2.idx];
      if (k2 < k1) {
        topDivergence = true;
        topReasons.push("KD頂背離");
      }
      if (o2 < o1) {
        topDivergence = true;
        topReasons.push("OSC頂背離");
      }
    }
  }

  if (pv && pv.prevLow && pv.lastLow && kd && macd) {
    var l1 = pv.prevLow, l2 = pv.lastLow;
    if (l2.low < l1.low) {
      var kl1 = kd.kSeries[l1.idx], kl2 = kd.kSeries[l2.idx];
      var ol1 = macd.oscSeries[l1.idx], ol2 = macd.oscSeries[l2.idx];
      if (kl2 > kl1) {
        bottomDivergence = true;
        bottomReasons.push("KD底背離");
      }
      if (ol2 > ol1) {
        bottomDivergence = true;
        bottomReasons.push("OSC底背離");
      }
    }
  }

  var highPassivation = Boolean(kd && kd.highPassivation);
  var labels = [];
  if (highPassivation) labels.push("KD高檔鈍化(強勢)");
  if (topDivergence) labels.push("頂背離(" + topReasons.join("/") + ")");
  if (bottomDivergence) labels.push("底背離(" + bottomReasons.join("/") + ")");

  return {
    topDivergence: topDivergence,
    topReasons: topReasons,
    bottomDivergence: bottomDivergence,
    bottomReasons: bottomReasons,
    highPassivation: highPassivation,
    passivationDays: kd ? kd.passivationDays : 0,
    labels: labels,
    text: labels.length ? labels.join("、") : "-"
  };
}

/**
 * s22 純函式：判斷有效背離（確認後 5 個交易日內、距波段點不到 2 倍 ATR、未跌破/漲破波段點）
 * @param {Array<Array>} bars - OHLCV 陣列
 * @param {Object} pivots - findPivots_ 輸出
 * @param {Object} div - computeDivergence_ 輸出
 * @param {Object} atrInfo - computeATR_ 輸出（含 atr 數值）
 * @param {Object} [cfg] - CONFIG.SIGNAL 設定
 */
function computeDivergenceStatus_(bars, pivots, div, atrInfo, cfg) {
  var out = { items: [], inactive: [] };
  if (!Array.isArray(bars) || !bars.length) return out;
  var mergedCfg = Object.assign({
    KEY_MA: 20,
    WARN_MA: 10,
    BREAK_MA_DAYS: 3,
    MAX_VOL_LOOKBACK: 20,
    PIVOT_BARS: 3,
    STAND_VOL_MULT: 1.3,
    DIV_MAX_AGE_DAYS: 5,
    DIV_MAX_ATR_DIST: 2
  }, CONFIG.SIGNAL || {}, cfg || {});

  var pBars = (typeof mergedCfg.PIVOT_BARS === "number" && isFinite(mergedCfg.PIVOT_BARS) && mergedCfg.PIVOT_BARS >= 0)
    ? Math.floor(mergedCfg.PIVOT_BARS)
    : 3;
  var maxAgeDays = (typeof mergedCfg.DIV_MAX_AGE_DAYS === "number" && isFinite(mergedCfg.DIV_MAX_AGE_DAYS))
    ? mergedCfg.DIV_MAX_AGE_DAYS
    : 5;
  var maxAtrDist = (typeof mergedCfg.DIV_MAX_ATR_DIST === "number" && isFinite(mergedCfg.DIV_MAX_ATR_DIST))
    ? mergedCfg.DIV_MAX_ATR_DIST
    : 2;

  var pv = pivots || findPivots_(bars, pBars, pBars);
  var dv = div || computeDivergence_(bars, pv);
  if (!dv || (!dv.bottomDivergence && !dv.topDivergence)) return out;

  var n = bars.length;
  var lastBar = bars[n - 1];
  var close = Array.isArray(lastBar) ? Number(lastBar[4]) : NaN;
  var rawAtr = (atrInfo && typeof atrInfo === "object") ? atrInfo.atr : (typeof atrInfo === "number" ? atrInfo : null);
  var atrVal = (rawAtr === null || rawAtr === undefined || rawAtr === "" || typeof rawAtr === "boolean") ? NaN : Number(rawAtr);
  var hasValidAtr = isFinite(atrVal) && atrVal > 0;

  var normalizeReasons = function(rawList) {
    var rOut = [];
    (Array.isArray(rawList) ? rawList : []).forEach(function(r) {
      var s = String(r || "").toUpperCase();
      if (s.indexOf("KD") !== -1 && rOut.indexOf("KD") === -1) rOut.push("KD");
      if (s.indexOf("OSC") !== -1 && rOut.indexOf("OSC") === -1) rOut.push("OSC");
    });
    return rOut;
  };

  var evaluateSide = function(side, pivotObj, rawReasonList) {
    if (!hasValidAtr) {
      out.inactive.push({ side: side, reason: "no_atr" });
      return;
    }
    if (!pivotObj || typeof pivotObj !== "object" || !isFinite(Number(pivotObj.idx))) {
      out.inactive.push({ side: side, reason: "stale" });
      return;
    }
    var pivotIdx = Math.floor(Number(pivotObj.idx));
    var confirmIdx = pivotIdx + pBars;
    var ageDays = (n - 1) - confirmIdx;
    if (!isFinite(ageDays) || ageDays < 0 || ageDays > maxAgeDays) {
      out.inactive.push({ side: side, reason: "stale" });
      return;
    }
    var pivotPrice = side === "底" ? Number(pivotObj.low) : Number(pivotObj.high);
    if (!isFinite(close) || !isFinite(pivotPrice) || pivotPrice <= 0) {
      out.inactive.push({ side: side, reason: "broken" });
      return;
    }
    var rawDist = side === "底"
      ? ((close - pivotPrice) / atrVal)
      : ((pivotPrice - close) / atrVal);
    if (!isFinite(rawDist) || rawDist < 0) {
      out.inactive.push({ side: side, reason: "broken" });
      return;
    }
    if (rawDist >= maxAtrDist) {
      out.inactive.push({ side: side, reason: "far" });
      return;
    }
    var flooredAtrDist = Math.floor(rawDist * 100 + 1e-6) / 100;
    if (flooredAtrDist >= maxAtrDist) {
      flooredAtrDist = Math.round((maxAtrDist - 0.01) * 100) / 100;
    }
    var reasons = normalizeReasons(rawReasonList);
    if (!reasons.length) return;
    var isDouble = reasons.indexOf("KD") !== -1 && reasons.indexOf("OSC") !== -1;
    var pivotDate = String(pivotObj.date || (bars[pivotIdx] && bars[pivotIdx][0]) || "");
    var confirmDate = (bars[confirmIdx] && bars[confirmIdx][0] !== undefined) ? String(bars[confirmIdx][0]) : "";
    out.items.push({
      side: side,
      reasons: reasons,
      double: isDouble,
      pivotDate: pivotDate,
      pivotPrice: pivotPrice,
      confirmDate: confirmDate,
      ageDays: ageDays,
      atrDist: flooredAtrDist
    });
  };

  if (dv.bottomDivergence) {
    evaluateSide("底", pv ? pv.lastLow : null, dv.bottomReasons);
  }
  if (dv.topDivergence) {
    evaluateSide("頂", pv ? pv.lastHigh : null, dv.topReasons);
  }
  return out;
}

/**
 * 2-3 & s12b #5 純函式：相對強弱 RS (5 日與 20 日報酬差百分點，依交易日期對齊起點；任一方缺少該起點日期就標示「不可用」)
 */
function computeRS_(stockBars, benchBars) {
  if (!Array.isArray(stockBars) || stockBars.length < 2) {
    return { rs5d: null, rs20d: null, strongerThanMarket: false, label: "-" };
  }
  if (!Array.isArray(benchBars) || benchBars.length < 2) {
    return { rs5d: null, rs20d: null, strongerThanMarket: false, label: "不可用" };
  }
  var sLen = stockBars.length;
  var bLen = benchBars.length;
  var sLastDate = String((stockBars[sLen - 1] && stockBars[sLen - 1][0]) || "").trim();
  var bLastDate = String((benchBars[bLen - 1] && benchBars[bLen - 1][0]) || "").trim();
  if (!sLastDate || !bLastDate || sLastDate !== bLastDate) {
    return { rs5d: null, rs20d: null, strongerThanMarket: false, label: "不可用" };
  }

  var stockByDate = {};
  for (var si = 0; si < sLen; si++) {
    var sb = stockBars[si];
    if (Array.isArray(sb) && sb[0]) {
      stockByDate[String(sb[0]).trim()] = sb;
    }
  }

  var sCur = Number(stockBars[sLen - 1][4]) || 0;
  var sOpen = Number(stockBars[sLen - 1][1]) || sCur;
  var bCur = Number(benchBars[bLen - 1][4]) || 0;
  if (sCur <= 0 || bCur <= 0) {
    return { rs5d: null, rs20d: null, strongerThanMarket: false, label: "不可用" };
  }

  // 1 日報酬亦按前一交易日期對齊
  var bPrev1Date = String((benchBars[bLen - 2] && benchBars[bLen - 2][0]) || "").trim();
  var sPrev1Bar = bPrev1Date ? stockByDate[bPrev1Date] : null;
  var sPrev1 = sPrev1Bar ? (Number(sPrev1Bar[4]) || 0) : 0;
  var bPrev1 = Number(benchBars[bLen - 2][4]) || 0;
  var sRet1 = sPrev1 > 0 ? ((sCur / sPrev1 - 1) * 100) : null;
  var bRet1 = bPrev1 > 0 ? ((bCur / bPrev1 - 1) * 100) : null;

  // 5 日與 20 日報酬以大盤第 -5、-20 個交易日期為基準起點，個股與大盤必須同時具備該日期之收盤價
  var rs5d = null, rs20d = null;
  if (bLen >= 6) {
    var d5 = String((benchBars[bLen - 6] && benchBars[bLen - 6][0]) || "").trim();
    var sBar5 = d5 ? stockByDate[d5] : null;
    var s5 = sBar5 ? (Number(sBar5[4]) || 0) : 0;
    var b5 = Number(benchBars[bLen - 6][4]) || 0;
    if (s5 > 0 && b5 > 0) {
      rs5d = ((sCur / s5 - 1) * 100) - ((bCur / b5 - 1) * 100);
    }
  }
  if (bLen >= 21) {
    var d20 = String((benchBars[bLen - 21] && benchBars[bLen - 21][0]) || "").trim();
    var sBar20 = d20 ? stockByDate[d20] : null;
    var s20 = sBar20 ? (Number(sBar20[4]) || 0) : 0;
    var b20 = Number(benchBars[bLen - 21][4]) || 0;
    if (s20 > 0 && b20 > 0) {
      rs20d = ((sCur / s20 - 1) * 100) - ((bCur / b20 - 1) * 100);
    }
  }

  // 大盤當日下跌而個股收紅 (收 > 昨收 或 收 > 開)，或 5 日 RS > +3
  var stockRed = (sRet1 !== null && sRet1 > 0) || sCur > sOpen;
  var stronger = (bRet1 !== null && bRet1 < 0 && stockRed) || (rs5d !== null && rs5d > 3);
  if (rs5d === null && rs20d === null) {
    return {
      rs5d: null,
      rs20d: null,
      stockRet1d: sRet1,
      benchRet1d: bRet1,
      strongerThanMarket: false,
      label: "不可用"
    };
  }
  var fmt = function(v) { return v === null ? "不可用" : (v > 0 ? "+" : "") + v.toFixed(1); };
  var label = "5日 " + fmt(rs5d) + " / 20日 " + fmt(rs20d) + (stronger ? " ★ 強於大盤" : "");

  return {
    rs5d: rs5d,
    rs20d: rs20d,
    stockRet1d: sRet1,
    benchRet1d: bRet1,
    strongerThanMarket: stronger,
    label: label
  };
}

/**
 * 2-4 純函式：三立三破（定義 A 結構口徑；亦支援切換定義 B K棒三日轉折供 2-6 回測對照）
 */
function computeThreeBreakStand_(bars, signalCfg, precomputed) {
  if (!Array.isArray(bars) || !bars.length) return null;
  var cfg = Object.assign({
    KEY_MA: 20,
    WARN_MA: 10,
    BREAK_MA_DAYS: 3,
    MAX_VOL_LOOKBACK: 20,
    PIVOT_BARS: 3,
    STAND_VOL_MULT: 1.3,
    DIV_MAX_AGE_DAYS: 5,
    DIV_MAX_ATR_DIST: 2,
    mode: "A" // "A" = 結構口徑 (預設), "B" = K棒三日轉折口徑
  }, CONFIG.SIGNAL || {}, signalCfg || {});

  var n = bars.length;
  var lastBar = bars[n - 1];
  var open = Number(lastBar[1]) || 0;
  var high = Number(lastBar[2]) || 0;
  var low = Number(lastBar[3]) || 0;
  var close = Number(lastBar[4]) || 0;
  var todayVol = Number(lastBar[5]) || 0;

  var maInfo = (precomputed && precomputed.ma) || computeMAIndicators_(bars);
  var volInfo = (precomputed && precomputed.vol) || computeVolumeIndicators_(bars, maInfo, cfg.MAX_VOL_LOOKBACK);
  var pivots = (precomputed && precomputed.pivots) || findPivots_(bars, cfg.PIVOT_BARS, cfg.PIVOT_BARS);
  var atrInfo = (precomputed && precomputed.atr) || computeATR_(bars, 14);

  var keyMaSeries = cfg.KEY_MA === 10 ? maInfo.ma10Series : maInfo.ma20Series;
  var keyMaLabel = "MA" + cfg.KEY_MA;
  var keyMaToday = keyMaSeries[n - 1];
  var keyMaPrev = n >= 2 ? keyMaSeries[n - 2] : null;
  var ma10Today = maInfo.ma10;

  // 計算收盤 < 關鍵均線 連續天數
  var belowMaDays = 0;
  for (var i = n - 1; i >= 0; i--) {
    var mVal = keyMaSeries[i];
    var cVal = Number(bars[i][4]);
    if (mVal !== null && cVal < mVal) belowMaDays++;
    else break;
  }

  var maxVolBar = volInfo ? volInfo.maxVolBar20 : null;
  var lastPivotLow = pivots ? pivots.lastLow : null;
  var prevPivotLow = pivots ? pivots.prevLow : null;
  var lastPivotHigh = pivots ? pivots.lastHigh : null;
  var mav5 = volInfo ? volInfo.mav5 : 0;

  var breaks = [];
  var stands = [];
  var breakReasons = [];
  var standReasons = [];
  var earlyWarnings = [];

  if (cfg.mode === "B") {
    // 定義 B（K 棒三日轉折口徑，供 2-6 回測對照）
    var prev3Bars = bars.slice(Math.max(0, n - 4), n - 1);
    var minLow3 = prev3Bars.length ? Math.min.apply(null, prev3Bars.map(function(b) { return Number(b[3]); })) : null;
    var maxHigh3 = prev3Bars.length ? Math.max.apply(null, prev3Bars.map(function(b) { return Number(b[2]); })) : null;

    var b1 = keyMaToday !== null && close < keyMaToday;
    breaks.push({ key: "breakMa", active: b1, reason: b1 ? ("破線：收盤 " + close + " < " + keyMaLabel + " " + keyMaToday.toFixed(2)) : "" });
    if (b1) breakReasons.push("破線：收盤 " + close + " < " + keyMaLabel + " " + keyMaToday.toFixed(2));

    var b2 = minLow3 !== null && close < minLow3;
    breaks.push({ key: "break3dLow", active: b2, reason: b2 ? ("破三日低：收盤 " + close + " < 前3日低點 " + minLow3) : "" });
    if (b2) breakReasons.push("破三日低：收盤 " + close + " < 前3日低點 " + minLow3);

    var b3 = maxVolBar !== null && close < maxVolBar.low;
    breaks.push({ key: "breakVolLow", active: b3, reason: b3 ? ("破量低：收盤 " + close + " < " + maxVolBar.date + " 最大量低點 " + maxVolBar.low) : "" });
    if (b3) breakReasons.push("破量低：收盤 " + close + " < " + maxVolBar.date + " 最大量低點 " + maxVolBar.low);

    var s1 = minLow3 !== null && low >= minLow3 && maxHigh3 !== null && close > maxHigh3;
    stands.push({ key: "stand3dHigh", active: s1, reason: s1 ? ("三日不破低且收過前3日高 " + maxHigh3) : "" });
    if (s1) standReasons.push("立底：三日不破低且收盤 " + close + " > 前3日高 " + maxHigh3);

    var s2 = keyMaToday !== null && keyMaPrev !== null && close > keyMaToday && keyMaToday > keyMaPrev;
    stands.push({ key: "standMa", active: s2, reason: s2 ? ("立線：收盤 " + close + " > " + keyMaLabel + " " + keyMaToday.toFixed(2) + " 且均線上揚") : "" });
    if (s2) standReasons.push("立線：收盤 " + close + " > " + keyMaLabel + " " + keyMaToday.toFixed(2) + " 且均線上揚");

    var s3 = mav5 > 0 && todayVol >= cfg.STAND_VOL_MULT * mav5 && close > open;
    stands.push({ key: "standMomentum", active: s3, reason: s3 ? ("立勢：紅K且量 " + todayVol + " ≥ " + cfg.STAND_VOL_MULT + "×MAV5") : "" });
    if (s3) standReasons.push("立勢：紅K且量 " + todayVol + " ≥ " + cfg.STAND_VOL_MULT + "×MAV5");
  } else {
    // 定義 A（結構口徑 — 正式預設）
    // 三破 ① 破線：收盤 < MA20 連 3 日
    var breakMaActive = belowMaDays >= cfg.BREAK_MA_DAYS;
    var breakMaReason = breakMaActive
      ? ("破線：收盤 " + close + " < " + keyMaLabel + " " + keyMaToday.toFixed(2) + "，第 " + belowMaDays + " 日")
      : "";
    breaks.push({ key: "breakMa", active: breakMaActive, reason: breakMaReason });
    if (breakMaActive) breakReasons.push(breakMaReason);
    else if (belowMaDays > 0 && keyMaToday !== null) {
      earlyWarnings.push("收盤 " + close + " < " + keyMaLabel + " " + keyMaToday.toFixed(2) + "（第 " + belowMaDays + " 日，未滿 " + cfg.BREAK_MA_DAYS + " 日）");
    } else if (ma10Today !== null && close < ma10Today) {
      earlyWarnings.push("早期警示：收盤 " + close + " < MA10 " + ma10Today.toFixed(2));
    }

    // 三破 ② 破量低：收盤 < 最大量 K 棒低點（當日即成立）
    var breakVolActive = Boolean(maxVolBar && close < maxVolBar.low);
    var breakVolReason = breakVolActive
      ? ("破量低：收盤 " + close + " < " + maxVolBar.date + " 最大量K低點 " + maxVolBar.low)
      : "";
    breaks.push({ key: "breakVolLow", active: breakVolActive, reason: breakVolReason });
    if (breakVolActive) breakReasons.push(breakVolReason);

    // 三破 ③ 破前低：收盤 < 最近已確認的波段低點
    var breakPivotActive = Boolean(lastPivotLow && close < lastPivotLow.low);
    var breakPivotReason = breakPivotActive
      ? ("破前低：收盤 " + close + " < " + lastPivotLow.date + " 波段低點 " + lastPivotLow.low)
      : "";
    breaks.push({ key: "breakPivotLow", active: breakPivotActive, reason: breakPivotReason });
    if (breakPivotActive) breakReasons.push(breakPivotReason);

    // 三立 ① 立底：最近兩個已確認的波段低點為底底高，且收盤未破最近低點；或收盤 > 最大量 K 棒高點
    var higherLows = Boolean(prevPivotLow && lastPivotLow && lastPivotLow.low > prevPivotLow.low && close >= lastPivotLow.low);
    var aboveMaxVolHigh = Boolean(maxVolBar && close > maxVolBar.high);
    var standBottomActive = higherLows || aboveMaxVolHigh;
    var standBottomReason = "";
    if (higherLows) {
      standBottomReason = "立底：波段低點底底高(" + prevPivotLow.low + "→" + lastPivotLow.low + ")且收盤未破";
    } else if (aboveMaxVolHigh) {
      standBottomReason = "立底：收盤 " + close + " > " + maxVolBar.date + " 最大量K高點 " + maxVolBar.high;
    }
    stands.push({ key: "standBottom", active: standBottomActive, reason: standBottomReason });
    if (standBottomActive) standReasons.push(standBottomReason);

    // 三立 ② 立線：收盤 > MA20 且 MA20 今日 > 昨日
    var standMaActive = Boolean(keyMaToday !== null && keyMaPrev !== null && close > keyMaToday && keyMaToday > keyMaPrev);
    var standMaReason = standMaActive
      ? ("立線：收盤 " + close + " > " + keyMaLabel + " " + keyMaToday.toFixed(2) + " 且均線上揚")
      : "";
    stands.push({ key: "standMa", active: standMaActive, reason: standMaReason });
    if (standMaActive) standReasons.push(standMaReason);

    // 三立 ③ 立勢：收盤 > 最近已確認的波段高點，且量達門檻 (>= 1.3 * MAV5)
    var standMomActive = Boolean(lastPivotHigh && close > lastPivotHigh.high && mav5 > 0 && todayVol >= cfg.STAND_VOL_MULT * mav5);
    var standMomReason = standMomActive
      ? ("立勢：收盤 " + close + " > " + lastPivotHigh.date + " 波段高點 " + lastPivotHigh.high + " 且量比 " + (todayVol / mav5).toFixed(2) + "x ≥ " + cfg.STAND_VOL_MULT + "x")
      : "";
    stands.push({ key: "standMomentum", active: standMomActive, reason: standMomReason });
    if (standMomActive) standReasons.push(standMomReason);
  }

  var breakCount = breaks.filter(function(b) { return b.active; }).length;
  var standCount = stands.filter(function(s) { return s.active; }).length;

  var BREAK_LABELS = ["無", "破 1（警戒）", "破 2（減碼）", "破 3（出場）"];
  var STAND_LABELS = ["無", "立 1（觀察）", "立 2（試單）", "立 3（確認）"];
  var breakLevel = BREAK_LABELS[breakCount] || "無";
  var standLevel = STAND_LABELS[standCount] || "無";

  // 防守價：在 {MA20、最大量 K 棒低點、最近波段低點} 中，取低於收盤的最高者
  var cands = [];
  if (maInfo && maInfo.ma20 !== null && maInfo.ma20 < close) {
    cands.push({ price: maInfo.ma20, source: "MA20" });
  }
  if (maxVolBar && maxVolBar.low < close) {
    cands.push({ price: maxVolBar.low, source: "最大量低(" + maxVolBar.date.slice(5) + ")" });
  }
  if (lastPivotLow && lastPivotLow.low < close) {
    cands.push({ price: lastPivotLow.low, source: "波段低(" + lastPivotLow.date.slice(5) + ")" });
  }
  var bestDef = null;
  cands.forEach(function(c) {
    if (!bestDef || c.price > bestDef.price) bestDef = c;
  });

  var defensePrice = bestDef ? bestDef.price : null;
  var defenseSource = bestDef ? bestDef.source : null;
  var defenseDistRatio = (defensePrice !== null && close > 0) ? ((close - defensePrice) / close) : null;
  var defenseDistPct = defenseDistRatio !== null ? (defenseDistRatio * 100) : null;
  var atr14 = (atrInfo && atrInfo.atr) ? atrInfo.atr : null;
  var defenseAtrMult = (defensePrice !== null && atr14 && atr14 > 0) ? ((close - defensePrice) / atr14) : null;

  var allReasons = standReasons.concat(breakReasons).concat(earlyWarnings);

  return {
    standCount: standCount,
    standLevel: standLevel,
    stands: stands,
    standReasons: standReasons,
    breakCount: breakCount,
    breakLevel: breakLevel,
    breaks: breaks,
    breakReasons: breakReasons,
    earlyWarnings: earlyWarnings,
    belowMaDays: belowMaDays,
    defensePrice: defensePrice,
    defenseSource: defenseSource,
    defenseDistRatio: defenseDistRatio,
    defenseDistPct: defenseDistPct,
    defenseAtrMult: defenseAtrMult,
    reasonText: allReasons.join("；") || "無特殊訊號"
  };
}

/**
 * 2-7 純函式：台股合法升降單位 (tick size)
 * - 股票：<10 為 0.01、<50 為 0.05、<100 為 0.1、<500 為 0.5、<1000 為 1、>=1000 為 5
 * - ETF：<50 為 0.01、>=50 為 0.05
 */
function tickSize_(price, isEtf) {
  if (price === null || price === undefined || price === "" || typeof price === "boolean") return null;
  var p = typeof price === "number" ? price : parseFloat(String(price).replace(/,/g, ""));
  if (typeof p !== "number" || !isFinite(p) || p <= 0) return null;
  if (isEtf === true) {
    return p < 50 ? 0.01 : 0.05;
  }
  if (p < 10) return 0.01;
  if (p < 50) return 0.05;
  if (p < 100) return 0.1;
  if (p < 500) return 0.5;
  if (p < 1000) return 1;
  return 5;
}

function tickStepCentsAt_(cent, isEtf) {
  if (isEtf === true) return cent < 5000 ? 1 : 5;
  if (cent < 1000) return 1;
  if (cent < 5000) return 5;
  if (cent < 10000) return 10;
  if (cent < 50000) return 50;
  if (cent < 100000) return 100;
  return 500;
}

/**
 * 2-7 純函式：將門檻價 X 換算為合法升降單位價位（以整數分 cent 運算避免浮點誤差跨檔）
 * - dir = "down" / "<" / "exit"：取嚴格小於 X 的最大合法價位
 * - dir = "up"   / ">" / "entry"：取嚴格大於 X 的最小合法價位
 * - dir = "lte"  / "<="：取小於等於 X 的最大合法價位（如漲停價）
 * - dir = "gte"  / ">="：取大於等於 X 的最小合法價位（如跌停價）
 */
function roundToTick_(x, dir, isEtf) {
  if (x === null || x === undefined || x === "" || typeof x === "boolean") return null;
  var val = typeof x === "number" ? x : parseFloat(String(x).replace(/,/g, ""));
  if (typeof val !== "number" || !isFinite(val) || val <= 0) return null;

  var mode = String(dir || "down").toLowerCase();
  var isStrictDown = (mode === "down" || mode === "<" || mode === "exit" || mode === "below" || mode === "strict_down");
  var isStrictUp = (mode === "up" || mode === ">" || mode === "entry" || mode === "above" || mode === "strict_up");
  var isLte = (mode === "lte" || mode === "<=" || mode === "floor" || mode === "limit_up");
  var isGte = (mode === "gte" || mode === ">=" || mode === "ceil" || mode === "limit_down");
  if (!isStrictDown && !isStrictUp && !isLte && !isGte) isStrictDown = true;

  var rawCents = val * 100;
  var nearInt = Math.round(rawCents);
  var isExactCent = Math.abs(rawCents - nearInt) < 1e-7;

  if (isStrictDown || isLte) {
    var maxCent = isStrictDown
      ? (isExactCent ? (nearInt - 1) : Math.floor(rawCents))
      : (isExactCent ? nearInt : Math.floor(rawCents));
    if (maxCent < 1) return null;
    var stepD = tickStepCentsAt_(maxCent, isEtf === true);
    var validDownCent = Math.floor(maxCent / stepD) * stepD;
    if (validDownCent < 1) return null;
    return Number((validDownCent / 100).toFixed(2));
  } else {
    var minCent = isStrictUp
      ? (isExactCent ? (nearInt + 1) : Math.ceil(rawCents))
      : (isExactCent ? nearInt : Math.ceil(rawCents));
    if (minCent < 1) minCent = 1;
    var stepU = tickStepCentsAt_(minCent, isEtf === true);
    var validUpCent = Math.ceil(minCent / stepU) * stepU;
    return Number((validUpCent / 100).toFixed(2));
  }
}

function fmtTickPrice_(p) {
  if (p === null || p === undefined || isNaN(p)) return "-";
  var n = Number(p);
  var c = Math.round(n * 100);
  if (c % 100 === 0) return String(Math.round(n));
  if (c % 10 === 0) return n.toFixed(1);
  return n.toFixed(2);
}

/**
 * 2-7 純函式：明日關鍵價（條件價格，非預測）
 * @param {Array<Array>} bars - 截至今日之 OHLCV 陣列 [[date, open, high, low, close, vol], ...]
 * @param {Object} [diag] - 選填之已計算指標物件 { code, ma, vol, pivots, atr, signal }
 * @param {Object} [opts] - 選填 { code, isEtf, entryPrice, signalCfg }
 */
function computeNextDayLevels_(bars, diag, opts) {
  opts = opts || {};
  diag = diag || {};
  if (!Array.isArray(bars) || !bars.length) return null;
  var n = bars.length;
  var lastBar = bars[n - 1];
  if (!Array.isArray(lastBar) || lastBar.length < 5) return null;
  var close = Number(lastBar[4]);
  if (!isFinite(close) || close <= 0) return null;

  var cfg = Object.assign({
    KEY_MA: 20,
    WARN_MA: 10,
    BREAK_MA_DAYS: 3,
    MAX_VOL_LOOKBACK: 20,
    PIVOT_BARS: 3,
    STAND_VOL_MULT: 1.3,
    DIV_MAX_AGE_DAYS: 5,
    DIV_MAX_ATR_DIST: 2
  }, CONFIG.SIGNAL || {}, opts.signalCfg || {});

  var code = String(opts.code !== undefined ? opts.code : (diag.code || "")).trim();
  var isEtf = typeof opts.isEtf === "boolean" ? opts.isEtf : /^00/.test(code);

  var maInfo = diag.ma || computeMAIndicators_(bars);
  var pivots = diag.pivots || findPivots_(bars, cfg.PIVOT_BARS, cfg.PIVOT_BARS);
  var atrInfo = diag.atr || computeATR_(bars, 14);
  var sig = diag.signal || computeThreeBreakStand_(bars, cfg, { ma: maInfo, pivots: pivots, atr: atrInfo });

  // 漲跌停（今日收盤 ±10% 原始邊界與合法價位換算）
  var rawLimitUp = Number((close * 1.10).toFixed(6));
  var rawLimitDown = Number((close * 0.90).toFixed(6));
  var limitUpPrice = roundToTick_(rawLimitUp, "lte", isEtf);
  var limitDownPrice = roundToTick_(rawLimitDown, "gte", isEtf);

  var checkLimit = function(trigPrice) {
    if (trigPrice === null || trigPrice === undefined || !isFinite(trigPrice)) {
      return { outOfLimit: false, limitNote: "" };
    }
    var belowDown = (trigPrice < rawLimitDown - 1e-9) || (limitDownPrice !== null && trigPrice < limitDownPrice - 1e-9);
    var aboveUp = (trigPrice > rawLimitUp + 1e-9) || (limitUpPrice !== null && trigPrice > limitUpPrice + 1e-9);
    if (belowDown || aboveUp) {
      return { outOfLimit: true, limitNote: "超出漲跌停，明日不會觸發" };
    }
    return { outOfLimit: false, limitNote: "" };
  };

  // 1 & 2. 破線價與立線價（需至少 20 根有效收盤 K 棒，不能以 0 補齊）
  var breakMa = {
    available: false,
    rawThreshold: null,
    triggerPrice: null,
    s19Sum: null,
    belowMaDaysToday: sig ? sig.belowMaDays : 0,
    nextBelowMaDaysIfTriggered: null,
    willConfirmBreak: false,
    outOfLimit: false,
    limitNote: "",
    text: "不可用（資料不足 20 根）"
  };
  var standMa = {
    available: false,
    rawThreshold: null,
    triggerPrice: null,
    s19Avg: null,
    deductPrice: null,
    outOfLimit: false,
    limitNote: "",
    text: "不可用（資料不足 20 根）"
  };

  var hasValid20Closes = n >= 20;
  if (hasValid20Closes) {
    for (var ci = n - 20; ci < n; ci++) {
      var cVal = Number(bars[ci] && bars[ci][4]);
      if (!isFinite(cVal) || cVal <= 0) {
        hasValid20Closes = false;
        break;
      }
    }
  }

  if (hasValid20Closes) {
    var s19Sum = 0;
    for (var mi = n - 19; mi < n; mi++) {
      s19Sum += Number(bars[mi][4]);
    }
    var s19Avg = s19Sum / 19;
    var deduct20 = Number(bars[n - 20][4]); // c[t-19]
    var belowToday = sig ? sig.belowMaDays : 0;
    var nextBelowDays = belowToday + 1;
    var willConfirm = nextBelowDays >= cfg.BREAK_MA_DAYS;

    var trigBreakMa = roundToTick_(s19Avg, "down", isEtf);
    var limBMa = checkLimit(trigBreakMa, "down");
    var bMaDayNote = "";
    if (belowToday === 2) {
      bMaDayNote = "今日已連 2 日收在 MA20 之下，明日觸發即破線成立（第 3 日）";
    } else if (belowToday >= 3) {
      bMaDayNote = "今日已連 " + belowToday + " 日收在 MA20 之下（破線已成立），明日觸發為第 " + nextBelowDays + " 日";
    } else {
      bMaDayNote = "今日已連 " + belowToday + " 日收在 MA20 之下，明日觸發為第 " + nextBelowDays + " 日（未滿 3 日）";
    }
    var bMaTxt = trigBreakMa !== null
      ? ("≤ " + fmtTickPrice_(trigBreakMa) + "（門檻 < " + s19Avg.toFixed(2) + "；" + bMaDayNote + (limBMa.outOfLimit ? "；" + limBMa.limitNote : "") + "）")
      : "不可用";

    breakMa = {
      available: trigBreakMa !== null,
      rawThreshold: s19Avg,
      triggerPrice: trigBreakMa,
      s19Sum: s19Sum,
      belowMaDaysToday: belowToday,
      nextBelowMaDaysIfTriggered: nextBelowDays,
      willConfirmBreak: willConfirm,
      outOfLimit: limBMa.outOfLimit,
      limitNote: limBMa.limitNote,
      dayStatusNote: bMaDayNote,
      text: bMaTxt
    };

    var rawStandMa = Math.max(s19Avg, deduct20);
    var trigStandMa = roundToTick_(rawStandMa, "up", isEtf);
    var limSMa = checkLimit(trigStandMa, "up");
    var sMaTxt = trigStandMa !== null
      ? ("≥ " + fmtTickPrice_(trigStandMa) + "（門檻 > " + rawStandMa.toFixed(2) + "，由明日MA20均價 " + s19Avg.toFixed(2) + " 與扣抵價 c[t-19]=" + deduct20.toFixed(2) + " 取大" + (limSMa.outOfLimit ? "；" + limSMa.limitNote : "") + "）")
      : "不可用";

    standMa = {
      available: trigStandMa !== null,
      rawThreshold: rawStandMa,
      triggerPrice: trigStandMa,
      s19Avg: s19Avg,
      deductPrice: deduct20,
      outOfLimit: limSMa.outOfLimit,
      limitNote: limSMa.limitNote,
      text: sMaTxt
    };
  }

  // 3. 破量低價：以明日的回溯視窗計算（最近 20 根，含今天）中，量最大那根 K 棒的低點
  // 決勝規則與 computeVolumeIndicators_ 一致：嚴格大於 (>) 才替換，同量時保留視窗內較早出現之 K 棒；僅考慮量 > 0 且低點 > 0 之有效 K 棒
  var lookbackVol = Number(cfg.MAX_VOL_LOOKBACK) || 20;
  var nextVolWindow = bars.slice(Math.max(0, n - lookbackVol), n);
  var nextMaxVolBar = null;
  nextVolWindow.forEach(function(b) {
    if (!Array.isArray(b) || b.length < 6) return;
    var v = Number(b[5]);
    var l = Number(b[3]);
    var h = Number(b[2]);
    if (!isFinite(v) || v <= 0 || !isFinite(l) || l <= 0) return;
    if (!nextMaxVolBar || v > nextMaxVolBar.volume) {
      nextMaxVolBar = {
        date: String(b[0]),
        open: Number(b[1]),
        high: isFinite(h) && h > 0 ? h : l,
        low: l,
        close: Number(b[4]),
        volume: v
      };
    }
  });

  var breakVolLow = {
    available: false,
    rawThreshold: null,
    triggerPrice: null,
    maxVolBar: nextMaxVolBar,
    outOfLimit: false,
    limitNote: "",
    text: "不可用（無有效最大量 K 棒）"
  };
  if (nextMaxVolBar) {
    var rawBVol = nextMaxVolBar.low;
    var trigBVol = roundToTick_(rawBVol, "down", isEtf);
    var limBVol = checkLimit(trigBVol, "down");
    breakVolLow = {
      available: trigBVol !== null,
      rawThreshold: rawBVol,
      triggerPrice: trigBVol,
      maxVolBar: nextMaxVolBar,
      outOfLimit: limBVol.outOfLimit,
      limitNote: limBVol.limitNote,
      text: trigBVol !== null
        ? ("≤ " + fmtTickPrice_(trigBVol) + "（門檻 < " + rawBVol.toFixed(2) + "，" + nextMaxVolBar.date + " 最大量 " + nextMaxVolBar.volume + " 張低點" + (limBVol.outOfLimit ? "；" + limBVol.limitNote : "") + "）")
        : "不可用"
    };
  }

  // 4. 立勢需要的量：V >= 1.3 * (最近 4 日量加總 + V) / 5 => V >= 0.26 * 最近 4 日量加總 / 0.74（張，無條件進位）
  // s13b #3：null、空字串、非數字皆視為「量資料不可用」（絕不以 Number() 轉成 0）
  var parseBarVol_ = function(rawV) {
    if (rawV === null || rawV === undefined || rawV === "" || typeof rawV === "boolean") return null;
    if (typeof rawV === "string") {
      var s = rawV.trim();
      if (!s || s === "-") return null;
      var nVal = Number(s);
      return (isFinite(nVal) && nVal >= 0) ? nVal : null;
    }
    if (typeof rawV === "number" && isFinite(rawV) && rawV >= 0) return rawV;
    return null;
  };
  var standVolRequired = null;
  var sum4Vol = null;
  var rawStandVol = null;
  if (n >= 4) {
    var valid4Vol = true;
    var s4 = 0;
    for (var vi = n - 4; vi < n; vi++) {
      var bRow = bars[vi];
      if (!Array.isArray(bRow) || bRow.length < 6) {
        valid4Vol = false;
        break;
      }
      var vv = parseBarVol_(bRow[5]);
      if (vv === null) {
        valid4Vol = false;
        break;
      }
      s4 += vv;
    }
    if (valid4Vol) {
      sum4Vol = s4;
      var mult = Number(cfg.STAND_VOL_MULT) || 1.3;
      if (Math.abs(mult - 1.3) < 1e-9) {
        // 0.26 / 0.74 === 26 / 74 === 13 / 37，以精確分子分母計算避免浮點誤差
        rawStandVol = (13 * sum4Vol) / 37;
        if (sum4Vol === 0) {
          standVolRequired = 0;
        } else if (Number.isInteger(sum4Vol)) {
          standVolRequired = Math.floor((13 * sum4Vol + 36) / 37);
        } else {
          standVolRequired = Math.ceil(rawStandVol - 1e-9);
        }
      } else if (mult > 0 && mult < 5) {
        rawStandVol = ((mult / 5) * sum4Vol) / (1 - mult / 5);
        standVolRequired = sum4Vol === 0 ? 0 : Math.ceil(rawStandVol - 1e-9);
      }
    }
  }
  var standVolText = standVolRequired !== null
    ? (standVolRequired + " 張（近 4 日量合計 " + sum4Vol + " 張）")
    : (n < 4 ? "不可用（量資料不足，未滿 4 根）" : "不可用（量資料不足）");

  // 5. 破前低價 / 立勢價（截至今天已確認的最近波段低點、波段高點；並註明明天可能會確認新的波段點）
  var pivotDynamicNote = "明天可能會確認新的波段點";
  var lastPivotLow = pivots ? pivots.lastLow : null;
  var lastPivotHigh = pivots ? pivots.lastHigh : null;

  var breakPivotLow = {
    available: false,
    rawThreshold: null,
    triggerPrice: null,
    pivot: lastPivotLow,
    pivotNote: pivotDynamicNote,
    outOfLimit: false,
    limitNote: "",
    text: "不可用（尚無已確認波段低點；" + pivotDynamicNote + "）"
  };
  if (lastPivotLow && isFinite(Number(lastPivotLow.low)) && Number(lastPivotLow.low) > 0) {
    var rawBPiv = Number(lastPivotLow.low);
    var trigBPiv = roundToTick_(rawBPiv, "down", isEtf);
    var limBPiv = checkLimit(trigBPiv, "down");
    breakPivotLow = {
      available: trigBPiv !== null,
      rawThreshold: rawBPiv,
      triggerPrice: trigBPiv,
      pivot: lastPivotLow,
      pivotNote: pivotDynamicNote,
      outOfLimit: limBPiv.outOfLimit,
      limitNote: limBPiv.limitNote,
      text: trigBPiv !== null
        ? ("≤ " + fmtTickPrice_(trigBPiv) + "（門檻 < " + rawBPiv.toFixed(2) + "，" + lastPivotLow.date + " 波段低點；" + pivotDynamicNote + (limBPiv.outOfLimit ? "；" + limBPiv.limitNote : "") + "）")
        : "不可用"
    };
  }

  var standMomentum = {
    available: false,
    rawThreshold: null,
    triggerPrice: null,
    pivot: lastPivotHigh,
    volRequired: standVolRequired,
    pivotNote: pivotDynamicNote,
    outOfLimit: false,
    limitNote: "",
    text: "不可用（尚無已確認波段高點" + (standVolRequired === null ? "、量資料不足" : "") + "；" + pivotDynamicNote + "）"
  };
  if (lastPivotHigh && isFinite(Number(lastPivotHigh.high)) && Number(lastPivotHigh.high) > 0) {
    var rawSMom = Number(lastPivotHigh.high);
    var trigSMom = roundToTick_(rawSMom, "up", isEtf);
    var limSMom = checkLimit(trigSMom, "up");
    var hasMomVol = standVolRequired !== null;
    var momVolNote = hasMomVol ? ("且量 ≥ " + standVolRequired + " 張") : "量資料不足";
    standMomentum = {
      available: trigSMom !== null && hasMomVol,
      rawThreshold: rawSMom,
      triggerPrice: trigSMom,
      pivot: lastPivotHigh,
      volRequired: standVolRequired,
      pivotNote: pivotDynamicNote,
      outOfLimit: limSMom.outOfLimit,
      limitNote: limSMom.limitNote,
      text: trigSMom !== null
        ? (hasMomVol
            ? ("≥ " + fmtTickPrice_(trigSMom) + "（門檻 > " + rawSMom.toFixed(2) + "，" + lastPivotHigh.date + " 波段高點，" + momVolNote + "；" + pivotDynamicNote + (limSMom.outOfLimit ? "；" + limSMom.limitNote : "") + "）")
            : ("不可用（價位 ≥ " + fmtTickPrice_(trigSMom) + "，門檻 > " + rawSMom.toFixed(2) + "，" + lastPivotHigh.date + " 波段高點；量資料不足；" + pivotDynamicNote + (limSMom.outOfLimit ? "；" + limSMom.limitNote : "") + "）"))
        : "不可用（量資料不足）"
    };
  }

  // 6. 震盪區間：今日收盤 ± ATR(14)（使用原始 ATR 數值）
  var rawAtr = (atrInfo && typeof atrInfo.atr === "number" && isFinite(atrInfo.atr) && atrInfo.atr > 0) ? atrInfo.atr : null;
  var atrRange = {
    available: rawAtr !== null,
    atr14: rawAtr,
    low: rawAtr !== null ? (close - rawAtr) : null,
    high: rawAtr !== null ? (close + rawAtr) : null,
    text: rawAtr !== null
      ? ((close - rawAtr).toFixed(2) + " ～ " + (close + rawAtr).toFixed(2) + "（±ATR " + rawAtr.toFixed(2) + "）")
      : "不可用"
  };

  // 7. 彙總：最近出場價（嚴格低於今日收盤的出場觸發價中最高者）与最近入場價（嚴格高於今日收盤的入場觸發價中最低者）
  var BREAK_SHORT = ["破 0", "破 1", "破 2", "破 3"];
  var BREAK_FULL = ["無", "破 1（警戒）", "破 2（減碼）", "破 3（出場）"];
  var todayBreakCount = sig ? sig.breakCount : 0;

  var evalTomorrowBreakAtPrice = function(cTest) {
    var b1 = breakMa.available && cTest < breakMa.rawThreshold && ((breakMa.belowMaDaysToday + 1) >= cfg.BREAK_MA_DAYS);
    var b2 = breakVolLow.available && cTest < breakVolLow.rawThreshold;
    var b3 = breakPivotLow.available && cTest < breakPivotLow.rawThreshold;
    return (b1 ? 1 : 0) + (b2 ? 1 : 0) + (b3 ? 1 : 0);
  };

  var exitCandidatesRaw = [];
  if (breakMa.available && breakMa.triggerPrice !== null && breakMa.triggerPrice < close - 1e-9) {
    var bMaReason = breakMa.belowMaDaysToday === 2
      ? "破線（第3日成立）"
      : (breakMa.belowMaDaysToday >= 3 ? ("破線（第" + (breakMa.belowMaDaysToday + 1) + "日）") : ("跌破MA20（第" + (breakMa.belowMaDaysToday + 1) + "日）"));
    exitCandidatesRaw.push({
      key: "breakMa",
      reason: bMaReason,
      triggerPrice: breakMa.triggerPrice,
      outOfLimit: breakMa.outOfLimit
    });
  }
  if (breakVolLow.available && breakVolLow.triggerPrice !== null && breakVolLow.triggerPrice < close - 1e-9) {
    exitCandidatesRaw.push({
      key: "breakVolLow",
      reason: "破量低",
      triggerPrice: breakVolLow.triggerPrice,
      outOfLimit: breakVolLow.outOfLimit
    });
  }
  if (breakPivotLow.available && breakPivotLow.triggerPrice !== null && breakPivotLow.triggerPrice < close - 1e-9) {
    exitCandidatesRaw.push({
      key: "breakPivotLow",
      reason: "破前低",
      triggerPrice: breakPivotLow.triggerPrice,
      outOfLimit: breakPivotLow.outOfLimit
    });
  }

  var validExitCands = exitCandidatesRaw.filter(function(c) { return !c.outOfLimit; });
  var nearestExit = {
    available: false,
    price: null,
    reason: "",
    fromBreakCount: todayBreakCount,
    toBreakCount: todayBreakCount,
    levelTransition: "",
    allOutOfLimit: exitCandidatesRaw.length > 0 && validExitCands.length === 0,
    text: "無"
  };

  if (validExitCands.length > 0) {
    var bestExitPrice = Math.max.apply(null, validExitCands.map(function(c) { return c.triggerPrice; }));
    var matchedExits = validExitCands.filter(function(c) { return Math.abs(c.triggerPrice - bestExitPrice) < 1e-9; });
    var mergedExitReason = matchedExits.map(function(c) { return c.reason; }).join(" + ");
    var toBreakCnt = evalTomorrowBreakAtPrice(bestExitPrice);
    var transTxt = (BREAK_SHORT[todayBreakCount] || ("破 " + todayBreakCount)) + " → " + (BREAK_FULL[toBreakCnt] || ("破 " + toBreakCnt));
    nearestExit = {
      available: true,
      price: bestExitPrice,
      reason: mergedExitReason,
      fromBreakCount: todayBreakCount,
      toBreakCount: toBreakCnt,
      levelTransition: transTxt,
      allOutOfLimit: false,
      text: "≤ " + fmtTickPrice_(bestExitPrice) + "（" + mergedExitReason + "，" + transTxt + "）"
    };
  } else if (nearestExit.allOutOfLimit) {
    nearestExit.text = "超出漲跌停，明日不會觸發";
  }

  var entryCandidatesRaw = [];
  if (standMa.available && standMa.triggerPrice !== null && standMa.triggerPrice > close + 1e-9) {
    entryCandidatesRaw.push({
      key: "standMa",
      reason: "立線",
      triggerPrice: standMa.triggerPrice,
      requiresVol: false,
      outOfLimit: standMa.outOfLimit
    });
  }
  if (standMomentum.available && standMomentum.triggerPrice !== null && standMomentum.triggerPrice > close + 1e-9) {
    entryCandidatesRaw.push({
      key: "standMomentum",
      reason: "立勢",
      triggerPrice: standMomentum.triggerPrice,
      requiresVol: true,
      outOfLimit: standMomentum.outOfLimit
    });
  }

  var validEntryCands = entryCandidatesRaw.filter(function(c) { return !c.outOfLimit; });
  var nearestEntry = {
    available: false,
    price: null,
    reason: "",
    requiresMomentumVol: false,
    volRequired: standVolRequired,
    volNote: "",
    allOutOfLimit: entryCandidatesRaw.length > 0 && validEntryCands.length === 0,
    text: "無"
  };

  if (validEntryCands.length > 0) {
    var bestEntryPrice = Math.min.apply(null, validEntryCands.map(function(c) { return c.triggerPrice; }));
    var matchedEntries = validEntryCands.filter(function(c) { return Math.abs(c.triggerPrice - bestEntryPrice) < 1e-9; });
    var mergedEntryReason = matchedEntries.map(function(c) { return c.reason; }).join(" + ");
    var reqMomVol = matchedEntries.some(function(c) { return c.requiresVol; });
    var onlyMomVol = matchedEntries.every(function(c) { return c.requiresVol; });
    var entryVolNote = "";
    if (onlyMomVol) {
      entryVolNote = standVolRequired !== null ? ("需量 ≥ " + standVolRequired + " 張") : "量門檻不可用";
    } else if (reqMomVol) {
      entryVolNote = standVolRequired !== null ? ("立線無量門檻；立勢需量 ≥ " + standVolRequired + " 張") : "立線無量門檻";
    } else {
      entryVolNote = standVolRequired !== null ? ("立線無量門檻；若達立勢需量 ≥ " + standVolRequired + " 張") : "立線無量門檻";
    }
    nearestEntry = {
      available: true,
      price: bestEntryPrice,
      reason: mergedEntryReason,
      requiresMomentumVol: reqMomVol,
      onlyMomentumVol: onlyMomVol,
      volRequired: standVolRequired,
      volNote: entryVolNote,
      allOutOfLimit: false,
      text: "≥ " + fmtTickPrice_(bestEntryPrice) + "（" + mergedEntryReason + "；" + entryVolNote + "）"
    };
  } else if (nearestEntry.allOutOfLimit) {
    nearestEntry.text = "超出漲跌停，明日不會觸發";
  }

  // 8. 觀察股與預計進場價之差距
  var entryPriceNum = (opts.entryPrice !== null && opts.entryPrice !== undefined && opts.entryPrice !== "")
    ? parseFloat(String(opts.entryPrice).replace(/,/g, ""))
    : NaN;
  var entryPriceDiff = {
    available: false,
    entryPrice: (!isNaN(entryPriceNum) && entryPriceNum > 0) ? entryPriceNum : null,
    diff: null,
    diffPct: null,
    text: "不可用"
  };
  if (!isNaN(entryPriceNum) && entryPriceNum > 0 && close > 0) {
    var eDiff = close - entryPriceNum;
    var eDiffPct = (eDiff / entryPriceNum) * 100;
    entryPriceDiff = {
      available: true,
      entryPrice: entryPriceNum,
      diff: eDiff,
      diffPct: eDiffPct,
      text: (eDiff > 0 ? "+" : "") + eDiff.toFixed(2) + " (" + (eDiffPct > 0 ? "+" : "") + eDiffPct.toFixed(2) + "%)"
    };
  }

  // 主要那一行顯示：「明日 出場 ≤ X／入場 ≥ Y（量 ≥ N 張）」
  // s12b #8：沒有入場價時（nearestEntry.available 為 false）不要顯示「（量 ≥ N 張）」；量的門檻只附在立勢那一個入場價後面
  var exitMainTxt = nearestExit.available
    ? ("出場 ≤ " + fmtTickPrice_(nearestExit.price))
    : (nearestExit.allOutOfLimit ? "出場 超跌停" : "出場 -");
      var entryMainTxt = nearestEntry.available
    ? ("入場 ≥ " + fmtTickPrice_(nearestEntry.price))
    : (nearestEntry.allOutOfLimit ? "入場 超漲停" : "入場 -");
  var volMainTxt = "";
  if (nearestEntry.available && nearestEntry.requiresMomentumVol && standVolRequired !== null) {
    volMainTxt = nearestEntry.onlyMomentumVol
      ? ("（量 ≥ " + standVolRequired + " 張）")
      : ("（立線無量門檻；立勢需量 ≥ " + standVolRequired + " 張）");
  }
  var summaryText = "明日 " + exitMainTxt + "／" + entryMainTxt + volMainTxt;

  var defPrice = sig && sig.defensePrice !== null ? sig.defensePrice : null;
  var defSource = sig && sig.defenseSource ? sig.defenseSource : null;

  return {
    isConditional: true,
    conditionNote: "條件價格（假設明日收盤之觸發條件，非預測）",
    code: code,
    isEtf: isEtf,
    close: close,
    rawLimitUp: rawLimitUp,
    rawLimitDown: rawLimitDown,
    limitUpPrice: limitUpPrice,
    limitDownPrice: limitDownPrice,
    breakMa: breakMa,
    standMa: standMa,
    breakVolLow: breakVolLow,
    breakPivotLow: breakPivotLow,
    standMomentum: standMomentum,
    standVolRequired: standVolRequired,
    sum4Vol: sum4Vol,
    standVolText: standVolText,
    atrRange: atrRange,
    nearestExit: nearestExit,
    nearestEntry: nearestEntry,
    defensePrice: defPrice,
    defenseSource: defSource,
    entryPriceDiff: entryPriceDiff,
    summaryText: summaryText
  };
}

/**
 * 2-3 ~ 2-5 純函式：綜合計算單檔個股完整技術體檢物件與資料列
 */
function computeStockDiagnosis_(code, meta, bars, benchBars, signalCfg) {
  meta = meta || {};
  if (!Array.isArray(bars) || !bars.length) return null;
  var n = bars.length;
  var lastBar = bars[n - 1];
  var prevBar = n >= 2 ? bars[n - 2] : lastBar;
  var close = Number(lastBar[4]) || 0;
  var prevClose = Number(prevBar[4]) || close;
  var chgPct = prevClose > 0 ? ((close - prevClose) / prevClose * 100) : 0;

  var ma = computeMAIndicators_(bars);
  var vol = computeVolumeIndicators_(bars, ma, signalCfg && signalCfg.MAX_VOL_LOOKBACK);
  var kd = computeKD_(bars, 9);
  var macd = computeMACD_(bars, 12, 26, 9);
  var atr = computeATR_(bars, 14);
  var pivots = findPivots_(bars, signalCfg && signalCfg.PIVOT_BARS, signalCfg && signalCfg.PIVOT_BARS);
  var div = computeDivergence_(bars, pivots, kd, macd);
  var divStatus = computeDivergenceStatus_(bars, pivots, div, atr, signalCfg);
  var rs = computeRS_(bars, benchBars);
  var sig = computeThreeBreakStand_(bars, signalCfg, { ma: ma, vol: vol, pivots: pivots, atr: atr });
  var nextDay = computeNextDayLevels_(bars, { code: code, ma: ma, vol: vol, pivots: pivots, atr: atr, signal: sig }, {
    code: code,
    entryPrice: meta.entryPrice !== undefined ? meta.entryPrice : null,
    signalCfg: signalCfg
  });

  var f2 = function(v) { return (v === null || v === undefined || isNaN(v)) ? "-" : Number(v).toFixed(2); };
  var f1 = function(v) { return (v === null || v === undefined || isNaN(v)) ? "-" : Number(v).toFixed(1); };
  var fPct = function(v) { return (v === null || v === undefined || isNaN(v)) ? "-" : (v > 0 ? "+" : "") + Number(v).toFixed(2) + "%"; };

  var ma20DedTxt = ma && ma.ma20Deduct && ma.ma20Deduct.today !== null
    ? (f2(ma.ma20Deduct.today) + " / " + f2(ma.ma20Deduct.next3Avg) + " / " + ma.ma20Deduct.slope)
    : "-";
  var ma60DedTxt = ma && ma.ma60Deduct && ma.ma60Deduct.today !== null
    ? (f2(ma.ma60Deduct.today) + " / " + f2(ma.ma60Deduct.next3Avg) + " / " + ma.ma60Deduct.slope)
    : "-";
  var maxVolTxt = vol && vol.maxVolBar20
    ? (vol.maxVolBar20.date + " / 高" + f2(vol.maxVolBar20.high) + " / 低" + f2(vol.maxVolBar20.low))
    : "-";
  var pvTxt = vol && vol.patterns && vol.patterns.length ? vol.patterns.join("、") : "-";
  var kdTxt = kd ? ("K" + f1(kd.k) + " / D" + f1(kd.d)) : "-";
  var macdTxt = macd ? (f2(macd.dif) + " / " + f2(macd.macd) + " / " + f2(macd.osc)) : "-";
  var pHighTxt = pivots && pivots.lastHigh ? (pivots.lastHigh.date + " / " + f2(pivots.lastHigh.high)) : "-";
  var pLowTxt = pivots && pivots.lastLow ? (pivots.lastLow.date + " / " + f2(pivots.lastLow.low)) : "-";
  var defPriceTxt = sig && sig.defensePrice !== null ? (f2(sig.defensePrice) + " (" + sig.defenseSource + ")") : "-";
  var defDistTxt = sig && sig.defenseDistPct !== null
    ? (f1(sig.defenseDistPct) + "%" + (sig.defenseAtrMult !== null ? " (" + f1(sig.defenseAtrMult) + "x ATR)" : ""))
    : "-";

  return {
    code: String(code),
    name: String(meta.name || ""),
    scopeType: String(meta.scopeType || "持股"),
    market: String(meta.market || "上市"),
    date: String(lastBar[0]),
    close: close,
    chgPct: chgPct,
    chgPctText: fPct(chgPct),
    volume: Number(lastBar[5]) || 0,
    ma: ma,
    vol: vol,
    kd: kd,
    macd: macd,
    atr: atr,
    pivots: pivots,
    divergence: div,
    divergenceStatus: divStatus,
    divergenceActive: (divStatus && Array.isArray(divStatus.items)) ? divStatus.items : [],
    rs: rs,
    signal: sig,
    nextDay: nextDay,
    // 壓平供試算表與前端直接顯示的文字欄位
    maAlignment: ma ? ma.alignment : "-",
    ma20DeductText: ma20DedTxt,
    ma60DeductText: ma60DedTxt,
    tanglePctText: ma && ma.tanglePct !== null ? f2(ma.tanglePct) + "%" : "-",
    bias20Text: ma && ma.bias20 !== null ? fPct(ma.bias20) : "-",
    volRatioText: vol ? (f2(vol.volRatio5) + "x / " + f2(vol.volRatio20) + "x") : "-",
    maxVolBarText: maxVolTxt,
    pvPatterns: pvTxt,
    kdText: kdTxt,
    macdText: macdTxt,
    atrText: atr ? f2(atr.atr) : "-",
    pivotHighText: pHighTxt,
    pivotLowText: pLowTxt,
    divergenceText: div ? div.text : "-",
    rsText: rs ? rs.label : "-",
    standStatus: sig ? sig.standLevel : "無",
    breakStatus: sig ? sig.breakLevel : "無",
    signalReasons: sig ? sig.reasonText : "-",
    defensePriceText: defPriceTxt,
    defenseDistText: defDistTxt,
    barSource: String(meta.barSource || "旺得富日K"),
    quoteSource: (meta.quoteSource !== undefined && meta.quoteSource !== null && String(meta.quoteSource) !== "")
      ? String(meta.quoteSource)
      : (String(meta.barSource || "") === "盤中報價補值" ? "list分頁" : ""),
    nextBreakMaText: nextDay && nextDay.breakMa ? nextDay.breakMa.text : "不可用",
    nextStandMaText: nextDay && nextDay.standMa ? nextDay.standMa.text : "不可用",
    nextBreakVolLowText: nextDay && nextDay.breakVolLow ? nextDay.breakVolLow.text : "不可用",
    nextBreakPivotLowText: nextDay && nextDay.breakPivotLow ? nextDay.breakPivotLow.text : "不可用",
    nextStandMomentumText: nextDay && nextDay.standMomentum ? nextDay.standMomentum.text : "不可用",
    nextStandVolText: nextDay ? nextDay.standVolText : "不可用",
    nextAtrRangeText: nextDay && nextDay.atrRange ? nextDay.atrRange.text : "不可用",
    nextSummaryText: nextDay ? nextDay.summaryText : "-"
  };
}

/**
 * s13b #2：將 nextDay 序列化為「技術體檢」第 45 欄 JSON 字串（限制上限 4000 字元，絕不字串截斷，寫入前執行往返解析驗證）
 */
function serializeNextDayForSheet_(nd, maxLen, quoteSource) {
  if (!nd || typeof nd !== "object") return "";
  var limit = (typeof maxLen === "number" && maxLen > 0) ? maxLen : 4000;
  var numOrNull = function(v) { return (typeof v === "number" && isFinite(v)) ? v : null; };
  var bm = nd.breakMa || {};
  var sm = nd.standMa || {};
  var bv = nd.breakVolLow || {};
  var bp = nd.breakPivotLow || {};
  var sMom = nd.standMomentum || {};
  var ar = nd.atrRange || {};
  var ne = nd.nearestExit || {};
  var ni = nd.nearestEntry || {};
  var ep = nd.entryPriceDiff || {};
  var qSrcVal = String(quoteSource !== undefined && quoteSource !== null ? quoteSource : (nd.quoteSource || "")).slice(0, 20);

  var payload = {
    isConditional: true,
    code: String(nd.code || "").slice(0, 20),
    isEtf: Boolean(nd.isEtf),
    close: numOrNull(nd.close),
    limitUpPrice: numOrNull(nd.limitUpPrice),
    limitDownPrice: numOrNull(nd.limitDownPrice),
    nearestExit: {
      available: Boolean(ne.available),
      price: numOrNull(ne.price),
      reason: String(ne.reason || ""),
      fromBreakCount: numOrNull(ne.fromBreakCount),
      toBreakCount: numOrNull(ne.toBreakCount),
      levelTransition: String(ne.levelTransition || ""),
      allOutOfLimit: Boolean(ne.allOutOfLimit),
      text: String(ne.text || "無")
    },
    nearestEntry: {
      available: Boolean(ni.available),
      price: numOrNull(ni.price),
      reason: String(ni.reason || ""),
      requiresMomentumVol: Boolean(ni.requiresMomentumVol),
      onlyMomentumVol: Boolean(ni.onlyMomentumVol),
      volRequired: numOrNull(ni.volRequired),
      volNote: String(ni.volNote || ""),
      allOutOfLimit: Boolean(ni.allOutOfLimit),
      text: String(ni.text || "無")
    },
    breakMa: {
      available: Boolean(bm.available),
      rawThreshold: numOrNull(bm.rawThreshold),
      triggerPrice: numOrNull(bm.triggerPrice),
      belowMaDaysToday: numOrNull(bm.belowMaDaysToday),
      willConfirmBreak: Boolean(bm.willConfirmBreak),
      outOfLimit: Boolean(bm.outOfLimit),
      text: String(bm.text || "不可用")
    },
    standMa: {
      available: Boolean(sm.available),
      rawThreshold: numOrNull(sm.rawThreshold),
      triggerPrice: numOrNull(sm.triggerPrice),
      outOfLimit: Boolean(sm.outOfLimit),
      text: String(sm.text || "不可用")
    },
    breakVolLow: {
      available: Boolean(bv.available),
      rawThreshold: numOrNull(bv.rawThreshold),
      triggerPrice: numOrNull(bv.triggerPrice),
      outOfLimit: Boolean(bv.outOfLimit),
      text: String(bv.text || "不可用")
    },
    breakPivotLow: {
      available: Boolean(bp.available),
      rawThreshold: numOrNull(bp.rawThreshold),
      triggerPrice: numOrNull(bp.triggerPrice),
      outOfLimit: Boolean(bp.outOfLimit),
      text: String(bp.text || "不可用")
    },
    standMomentum: {
      available: Boolean(sMom.available),
      rawThreshold: numOrNull(sMom.rawThreshold),
      triggerPrice: numOrNull(sMom.triggerPrice),
      volRequired: numOrNull(sMom.volRequired),
      outOfLimit: Boolean(sMom.outOfLimit),
      text: String(sMom.text || "不可用")
    },
    standVolRequired: numOrNull(nd.standVolRequired),
    standVolText: String(nd.standVolText || "不可用"),
    atrRange: {
      available: Boolean(ar.available),
      atr14: numOrNull(ar.atr14),
      low: numOrNull(ar.low),
      high: numOrNull(ar.high),
      text: String(ar.text || "不可用")
    },
    defensePrice: numOrNull(nd.defensePrice),
    defenseSource: nd.defenseSource ? String(nd.defenseSource) : null,
    entryPriceDiff: {
      available: Boolean(ep.available),
      entryPrice: numOrNull(ep.entryPrice),
      diff: numOrNull(ep.diff),
      diffPct: numOrNull(ep.diffPct),
      text: String(ep.text || "不可用")
    },
    summaryText: String(nd.summaryText || "明日 出場 -／入場 -")
  };
  if (qSrcVal) payload.quoteSource = qSrcVal;

  var jsonStr = JSON.stringify(payload);

  // 第 1 階精簡：若超過上限，先移除已獨立存在於第 37~43 欄的單項細項文字與次要比較欄位
  if (jsonStr.length > limit) {
    delete payload.breakMa.text;
    delete payload.standMa.text;
    delete payload.breakVolLow.text;
    delete payload.breakPivotLow.text;
    delete payload.standMomentum.text;
    delete payload.atrRange.text;
    delete payload.standVolText;
    delete payload.entryPriceDiff;
    delete payload.defenseSource;
    jsonStr = JSON.stringify(payload);
  }

  // 第 2 階精簡：若仍超過上限（如夾帶外部異常長文字），移除次要敘述文字欄位，只保留結構化數值與必要欄位
  if (jsonStr.length > limit) {
    delete payload.nearestExit.text;
    delete payload.nearestExit.levelTransition;
    delete payload.nearestEntry.text;
    delete payload.nearestEntry.volNote;
    jsonStr = JSON.stringify(payload);
  }

  // 第 3 階精簡：若 reason 或 summaryText 本身夾帶超長異常字串，以精簡原因與標準摘要重組（絕不對 JSON 字串做 slice 截斷）
  if (jsonStr.length > limit) {
    payload.nearestExit.reason = String(payload.nearestExit.reason || "").slice(0, 60);
    payload.nearestEntry.reason = String(payload.nearestEntry.reason || "").slice(0, 60);
    var exTxt = payload.nearestExit.available && payload.nearestExit.price !== null
      ? ("出場 ≤ " + fmtTickPrice_(payload.nearestExit.price))
      : (payload.nearestExit.allOutOfLimit ? "出場 超跌停" : "出場 -");
    var enTxt = payload.nearestEntry.available && payload.nearestEntry.price !== null
      ? ("入場 ≥ " + fmtTickPrice_(payload.nearestEntry.price))
      : (payload.nearestEntry.allOutOfLimit ? "入場 超漲停" : "入場 -");
    var vTxt = "";
    if (payload.nearestEntry.available && payload.nearestEntry.requiresMomentumVol && payload.standVolRequired !== null) {
      vTxt = payload.nearestEntry.onlyMomentumVol
        ? ("（量 ≥ " + payload.standVolRequired + " 張）")
        : ("（立線無量門檻；立勢需量 ≥ " + payload.standVolRequired + " 張）");
    }
    payload.summaryText = "明日 " + exTxt + "／" + enTxt + vTxt;
    jsonStr = JSON.stringify(payload);
  }

  // 寫入前往返解析驗證 (round-trip parse verification)
  try {
    if (jsonStr.length > limit) return "";
    var roundTrip = JSON.parse(jsonStr);
    if (!roundTrip || typeof roundTrip !== "object" || roundTrip.isConditional !== true) return "";
    return jsonStr;
  } catch (eRt) {
    return "";
  }
}

/**
 * s16 #6 純函式：正規化「技術體檢」工作表的「資料日」與「更新時間」欄位
 * - Date 物件一律以 Asia/Taipei 格式化成 yyyy/MM/dd（更新時間為 yyyy/MM/dd HH:mm:ss）
 * - 字串若已被轉成英文 Date 字串（如 "Wed Dec 02 2026 ..."），亦解析並以 Asia/Taipei 格式化為 yyyy/MM/dd
 */
function normalizeDiagnosisDateCell_(val) {
  if (val === null || val === undefined || val === "") return "";
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return "";
    return Utilities.formatDate(val, "Asia/Taipei", "yyyy/MM/dd");
  }
  var s = String(val).replace(/^'/, "").trim();
  if (!s || s === "-") return s;
  var m = s.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})$/);
  if (m) {
    return m[1] + "/" + ("0" + m[2]).slice(-2) + "/" + ("0" + m[3]).slice(-2);
  }
  if (/^\d{8}$/.test(s)) {
    return s.slice(0, 4) + "/" + s.slice(4, 6) + "/" + s.slice(6, 8);
  }
  if (/^[A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d{4}/.test(s) || /^\d{4}-\d{2}-\d{2}T/.test(s)) {
    var dt = new Date(s);
    if (!isNaN(dt.getTime())) {
      return Utilities.formatDate(dt, "Asia/Taipei", "yyyy/MM/dd");
    }
  }
  return s;
}

function normalizeDiagnosisStampCell_(val) {
  if (val === null || val === undefined || val === "") return "";
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return "";
    return Utilities.formatDate(val, "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
  }
  return String(val).replace(/^'/, "").trim();
}

/**
 * s22 & s22b 純函式：逐筆驗證與正規化有效背離項目
 * - side 只能是 "底" 或 "頂"
 * - reasons 只能是 ["KD", "OSC"] 的非空子集
 * - pivotPrice 必須是 > 0 的有限數字
 * - ageDays 必須是 0 <= ageDays <= DIV_MAX_AGE_DAYS 的整數
 * - atrDist 必須是 0 <= atrDist < DIV_MAX_ATR_DIST 的有限數字（上限由 CONFIG.SIGNAL 讀取）
 */
function sanitizeDivergenceActiveItems_(rawArr) {
  if (!Array.isArray(rawArr) || !rawArr.length) return [];
  var sigCfg = (typeof CONFIG !== "undefined" && CONFIG && CONFIG.SIGNAL) ? CONFIG.SIGNAL : {};
  var maxAgeDays = (typeof sigCfg.DIV_MAX_AGE_DAYS === "number" && isFinite(sigCfg.DIV_MAX_AGE_DAYS))
    ? sigCfg.DIV_MAX_AGE_DAYS
    : 5;
  var maxAtrDist = (typeof sigCfg.DIV_MAX_ATR_DIST === "number" && isFinite(sigCfg.DIV_MAX_ATR_DIST))
    ? sigCfg.DIV_MAX_ATR_DIST
    : 2;
  var out = [];
  rawArr.forEach(function(el) {
    if (!el || typeof el !== "object" || Array.isArray(el)) return;
    if (el.side !== "底" && el.side !== "頂") return;
    if (!Array.isArray(el.reasons) || !el.reasons.length || el.reasons.length > 2) return;
    var validReasons = [];
    for (var i = 0; i < el.reasons.length; i++) {
      var r = el.reasons[i];
      if (r !== "KD" && r !== "OSC") return;
      if (validReasons.indexOf(r) === -1) validReasons.push(r);
    }
    if (!validReasons.length) return;
    var orderedReasons = [];
    if (validReasons.indexOf("KD") !== -1) orderedReasons.push("KD");
    if (validReasons.indexOf("OSC") !== -1) orderedReasons.push("OSC");

    var pPrice = el.pivotPrice;
    var aDays = el.ageDays;
    var aDistRaw = el.atrDist;
    if (typeof pPrice !== "number" || !isFinite(pPrice) || pPrice <= 0) return;
    if (typeof aDays !== "number" || !isFinite(aDays) || !Number.isInteger(aDays) || aDays < 0 || aDays > maxAgeDays) return;
    if (typeof aDistRaw !== "number" || !isFinite(aDistRaw)) return;
    var aDistNorm = Math.round(aDistRaw * 100) / 100;
    if (aDistNorm < 0 || aDistNorm >= maxAtrDist) return;

    var pDate = typeof el.pivotDate === "string" ? el.pivotDate.trim().slice(0, 20) : "";
    var cDate = typeof el.confirmDate === "string" ? el.confirmDate.trim().slice(0, 20) : "";
    var isDbl = orderedReasons.indexOf("KD") !== -1 && orderedReasons.indexOf("OSC") !== -1;

    out.push({
      side: el.side,
      reasons: orderedReasons,
      double: isDbl,
      pivotDate: pDate,
      pivotPrice: Number(pPrice.toFixed(2)),
      confirmDate: cDate,
      ageDays: aDays,
      atrDist: aDistNorm
    });
  });
  return out;
}

/**
 * s22 純函式：將有效背離 items 序列化為「技術體檢」第 46 欄精簡 JSON 陣列（上限 600 字元，經 intelStr_ 防護，無有效背離則回傳空字串）
 */
function serializeDivergenceActiveForSheet_(items, maxLen) {
  var valid = sanitizeDivergenceActiveItems_(items);
  if (!valid.length) return "";
  var limit = (typeof maxLen === "number" && maxLen > 0) ? maxLen : 600;
  var working = valid.slice();
  while (working.length > 0) {
    var jsonStr = JSON.stringify(working);
    var safeStr = intelStr_(jsonStr, limit);
    if (jsonStr.length <= limit && safeStr === jsonStr) {
      try {
        var parsed = JSON.parse(safeStr);
        if (Array.isArray(parsed)) return safeStr;
      } catch (eP) {}
    }
    working.pop();
  }
  return "";
}

/**
 * s22 純函式：由「技術體檢」第 46 欄讀取並逐筆驗證 divergenceActive（舊列缺欄或 JSON 損壞時回傳 []）
 */
function parseDivergenceActiveFromSheet_(rawVal) {
  if (rawVal === null || rawVal === undefined || rawVal === "" || rawVal === "-") return [];
  var s = String(rawVal).replace(/^'/, "").trim();
  if (!s || s === "-") return [];
  try {
    var parsed = JSON.parse(s);
    return sanitizeDivergenceActiveItems_(parsed);
  } catch (e) {
    return [];
  }
}

/**
 * 2-5 將診斷結果轉為「技術體檢」工作表列（全部文字經 intelStr_ 防護公式注入；資料日加單引號前綴避免被自動轉成 Date；明日關鍵價JSON 經結構化精簡與往返解析驗證；第 46 欄為有效背離 JSON）
 */
function diagnosisToSheetRow_(d, updatedAt) {
  var f2 = function(v) { return (v === null || v === undefined || isNaN(v)) ? "" : Number(Number(v).toFixed(2)); };
  var codeCell = /^\d+$/.test(d.code) ? ("'" + d.code) : intelStr_(d.code, 20);
  var normDate = normalizeDiagnosisDateCell_(d.date);
  var dateCell = /^\d{4}\/\d{2}\/\d{2}$/.test(normDate) ? ("'" + normDate) : intelStr_(normDate, 16);
  var qSrcForRow = (d.barSource === "盤中報價補值") ? String(d.quoteSource || "list分頁") : String(d.quoteSource || "");
  var ndJson = d.nextDay ? serializeNextDayForSheet_(d.nextDay, 4000, qSrcForRow) : "";
  var isStaleDiag = d.barSource === "資料未更新" || d.barSource === "資料過期" || (updatedAt && String(updatedAt).indexOf("資料過期") !== -1);
  var rawDivItems = (!isStaleDiag && d.divergenceStatus && Array.isArray(d.divergenceStatus.items))
    ? d.divergenceStatus.items
    : (!isStaleDiag && Array.isArray(d.divergenceActive) ? d.divergenceActive : []);
  var divActiveJson = rawDivItems.length ? serializeDivergenceActiveForSheet_(rawDivItems, 600) : "";
  return [
    codeCell,
    intelStr_(d.name, 40),
    intelStr_(d.scopeType, 20),
    intelStr_(d.market, 10),
    dateCell,
    f2(d.close),
    intelStr_(d.chgPctText, 16),
    d.volume,
    f2(d.ma && d.ma.ma5),
    f2(d.ma && d.ma.ma10),
    f2(d.ma && d.ma.ma20),
    f2(d.ma && d.ma.ma60),
    intelStr_(d.maAlignment, 16),
    intelStr_(d.ma20DeductText, 40),
    intelStr_(d.ma60DeductText, 40),
    intelStr_(d.tanglePctText, 16),
    intelStr_(d.bias20Text, 16),
    f2(d.vol && d.vol.mav5),
    f2(d.vol && d.vol.mav20),
    intelStr_(d.volRatioText, 24),
    intelStr_(d.maxVolBarText, 50),
    intelStr_(d.pvPatterns, 60),
    intelStr_(d.kdText, 30),
    intelStr_(d.macdText, 40),
    f2(d.atr && d.atr.atr),
    intelStr_(d.pivotHighText, 40),
    intelStr_(d.pivotLowText, 40),
    intelStr_(d.divergenceText, 60),
    intelStr_(d.rsText, 50),
    intelStr_(d.standStatus, 20),
    intelStr_(d.breakStatus, 20),
    intelStr_(d.signalReasons, 300),
    intelStr_(d.defensePriceText, 40),
    intelStr_(d.defenseDistText, 40),
    intelStr_(updatedAt, 30),
    intelStr_(d.barSource || "旺得富日K", 20),
    intelStr_(d.nextBreakMaText || "不可用", 120),
    intelStr_(d.nextStandMaText || "不可用", 120),
    intelStr_(d.nextBreakVolLowText || "不可用", 120),
    intelStr_(d.nextBreakPivotLowText || "不可用", 120),
    intelStr_(d.nextStandMomentumText || "不可用", 120),
    intelStr_(d.nextStandVolText || "不可用", 60),
    intelStr_(d.nextAtrRangeText || "不可用", 60),
    intelStr_(d.nextSummaryText || "-", 120),
    ndJson,
    divActiveJson
  ];
}

var DIAG_LAST_RUN_STATUS_PROP = "DIAG_LAST_RUN_STATUS";

function readDiagnosisLastRunStatus_() {
  var out = { lastRunOk: true, lastRunReason: "", lastRunFailedAt: "", lastRunDate: "" };
  try {
    var props = PropertiesService.getScriptProperties();
    var raw = props ? props.getProperty(DIAG_LAST_RUN_STATUS_PROP) : null;
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        out.lastRunOk = parsed.ok !== false;
        out.lastRunReason = String(parsed.reason || parsed.error || "");
        out.lastRunFailedAt = String(parsed.failedAt || "");
        out.lastRunDate = String(parsed.date || "");
      }
    }
  } catch (eSt) {}
  return out;
}

function writeDiagnosisLastRunStatus_(statusObj) {
  try {
    var props = PropertiesService.getScriptProperties();
    if (!props) {
      return { ok: false, error: "properties_unavailable" };
    }
    props.setProperty(DIAG_LAST_RUN_STATUS_PROP, JSON.stringify(statusObj || {}));
    return { ok: true, error: "" };
  } catch (eW) {
    return { ok: false, error: String((eW && eW.message) || eW) };
  }
}

/**
 * 2-5 讀取「技術體檢」工作表，並依持股與觀察清單拆分為 { updatedAt, dataDate, lastRunOk, lastRunReason, lastRunFailedAt, holdings, watchlist }
 */
function readDiagnosisForApi_(ss, holdingsStocks, watchlistItems) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  var runSt = readDiagnosisLastRunStatus_();
  var empty = {
    updatedAt: "",
    dataDate: "",
    lastRunOk: runSt.lastRunOk,
    lastRunReason: runSt.lastRunReason,
    lastRunFailedAt: runSt.lastRunFailedAt,
    holdings: {},
    watchlist: {}
  };
  if (!ss) return empty;
  var sh = ss.getSheetByName(DIAGNOSIS_SHEET_NAME);
  if (!sh || sh.getLastRow() < 2) return empty;
  var readCols = Math.min(DIAGNOSIS_HEADERS.length, typeof sh.getLastColumn === "function" ? Math.max(1, sh.getLastColumn()) : DIAGNOSIS_HEADERS.length);
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, readCols).getValues();
  var unq = function(s) { s = String(s === undefined || s === null ? "" : s); return s.charAt(0) === "'" ? s.substring(1) : s; };

  var byCode = {};
  var latestStamp = "";
  var latestDataDate = "";
  vals.forEach(function(r) {
    var c = normalizeCode_(unq(r[0]));
    if (!c) return;
    var stamp = normalizeDiagnosisStampCell_(r[34]);
    var dStr = normalizeDiagnosisDateCell_(r[4]);
    var bSrc = unq(r[35]) || "旺得富日K";
    if (stamp > latestStamp) latestStamp = stamp;
    if (/^\d{4}\/\d{2}\/\d{2}$/.test(dStr) && dStr > latestDataDate) latestDataDate = dStr;
    var parsedNextDay = null;
    var rawNdJson = unq(r[44]);
    if (rawNdJson) {
      try { parsedNextDay = JSON.parse(rawNdJson); } catch (eNdP) { parsedNextDay = null; }
    }
    if (parsedNextDay && typeof parsedNextDay === "object") {
      if (!parsedNextDay.conditionNote) parsedNextDay.conditionNote = "條件價格（假設明日收盤之觸發條件，非預測）";
      if (!parsedNextDay.breakMa) parsedNextDay.breakMa = {};
      if (!parsedNextDay.breakMa.text) parsedNextDay.breakMa.text = unq(r[36]) || "不可用";
      if (!parsedNextDay.standMa) parsedNextDay.standMa = {};
      if (!parsedNextDay.standMa.text) parsedNextDay.standMa.text = unq(r[37]) || "不可用";
      if (!parsedNextDay.breakVolLow) parsedNextDay.breakVolLow = {};
      if (!parsedNextDay.breakVolLow.text) parsedNextDay.breakVolLow.text = unq(r[38]) || "不可用";
      if (!parsedNextDay.breakPivotLow) parsedNextDay.breakPivotLow = {};
      if (!parsedNextDay.breakPivotLow.text) parsedNextDay.breakPivotLow.text = unq(r[39]) || "不可用";
      if (!parsedNextDay.standMomentum) parsedNextDay.standMomentum = {};
      if (!parsedNextDay.standMomentum.text) parsedNextDay.standMomentum.text = unq(r[40]) || "不可用";
      if (!parsedNextDay.standVolText) parsedNextDay.standVolText = unq(r[41]) || "不可用";
      if (!parsedNextDay.atrRange) parsedNextDay.atrRange = {};
      if (!parsedNextDay.atrRange.text) parsedNextDay.atrRange.text = unq(r[42]) || "不可用";
      if (!parsedNextDay.summaryText) parsedNextDay.summaryText = unq(r[43]) || "明日 出場 -／入場 -";
      if (parsedNextDay.nearestExit && !parsedNextDay.nearestExit.text) {
        parsedNextDay.nearestExit.text = parsedNextDay.nearestExit.available && parsedNextDay.nearestExit.price !== null
          ? ("≤ " + fmtTickPrice_(parsedNextDay.nearestExit.price) + (parsedNextDay.nearestExit.reason ? "（" + parsedNextDay.nearestExit.reason + "）" : ""))
          : (parsedNextDay.nearestExit.allOutOfLimit ? "超出漲跌停，明日不會觸發" : "無");
      }
      if (parsedNextDay.nearestEntry && !parsedNextDay.nearestEntry.text) {
        parsedNextDay.nearestEntry.text = parsedNextDay.nearestEntry.available && parsedNextDay.nearestEntry.price !== null
          ? ("≥ " + fmtTickPrice_(parsedNextDay.nearestEntry.price) + (parsedNextDay.nearestEntry.reason ? "（" + parsedNextDay.nearestEntry.reason + "）" : ""))
          : (parsedNextDay.nearestEntry.allOutOfLimit ? "超出漲跌停，明日不會觸發" : "無");
      }
    } else {
      parsedNextDay = {
        isConditional: true,
        conditionNote: "條件價格（假設明日收盤之觸發條件，非預測）",
        code: c,
        breakMa: { text: unq(r[36]) || "不可用" },
        standMa: { text: unq(r[37]) || "不可用" },
        breakVolLow: { text: unq(r[38]) || "不可用" },
        breakPivotLow: { text: unq(r[39]) || "不可用" },
        standMomentum: { text: unq(r[40]) || "不可用" },
        standVolText: unq(r[41]) || "不可用",
        atrRange: { text: unq(r[42]) || "不可用" },
        summaryText: unq(r[43]) || "明日 出場 -／入場 -"
      };
    }
    var qSrc = "";
    if (bSrc === "盤中報價補值") {
      if (parsedNextDay && typeof parsedNextDay.quoteSource === "string" && parsedNextDay.quoteSource) {
        qSrc = parsedNextDay.quoteSource;
      } else if (!rawNdJson) {
        qSrc = "未知";
      } else {
        qSrc = "list分頁";
      }
    } else if (bSrc !== "資料未更新" && bSrc !== "資料過期" && parsedNextDay && typeof parsedNextDay.quoteSource === "string" && parsedNextDay.quoteSource) {
      qSrc = parsedNextDay.quoteSource;
    }
    var isStaleApiRow = bSrc === "資料未更新" || bSrc === "資料過期" || (stamp && String(stamp).indexOf("資料過期") !== -1);
    var divActive = isStaleApiRow ? [] : parseDivergenceActiveFromSheet_(unq(r[45]));
    byCode[c] = {
      code: c,
      name: unq(r[1]),
      scopeType: unq(r[2]),
      market: unq(r[3]),
      date: dStr,
      close: r[5],
      chgPct: unq(r[6]),
      volume: r[7],
      ma5: r[8],
      ma10: r[9],
      ma20: r[10],
      ma60: r[11],
      maAlignment: unq(r[12]),
      ma20Deduct: unq(r[13]),
      ma60Deduct: unq(r[14]),
      tanglePct: unq(r[15]),
      bias20: unq(r[16]),
      mav5: r[17],
      mav20: r[18],
      volRatio: unq(r[19]),
      maxVolBar: unq(r[20]),
      pvPatterns: unq(r[21]),
      kd: unq(r[22]),
      macd: unq(r[23]),
      atr14: r[24],
      pivotHigh: unq(r[25]),
      pivotLow: unq(r[26]),
      divergence: unq(r[27]),
      divergenceActive: divActive,
      rsText: unq(r[28]),
      standStatus: unq(r[29]),
      breakStatus: unq(r[30]),
      signalReasons: unq(r[31]),
      defensePriceText: unq(r[32]),
      defenseDistText: unq(r[33]),
      updatedAt: stamp,
      barSource: bSrc,
      quoteSource: qSrc,
      nextDay: parsedNextDay
    };
  });

  var hMap = {}, wMap = {};
  (holdingsStocks || []).forEach(function(s) {
    if (s && s.code && byCode[s.code]) hMap[s.code] = byCode[s.code];
  });
  (watchlistItems || []).forEach(function(w) {
    if (w && w.code && byCode[w.code]) wMap[w.code] = byCode[w.code];
  });

  return {
    updatedAt: latestStamp,
    dataDate: latestDataDate,
    lastRunOk: runSt.lastRunOk,
    lastRunReason: runSt.lastRunReason,
    lastRunFailedAt: runSt.lastRunFailedAt,
    holdings: hMap,
    watchlist: wMap
  };
}

/**
 * 2-2 & 2-5 收集技術體檢目標：錢袋1 + 錢袋2 持股 + 觀察清單(啟用=Y)，去重並附帶市場屬性
 */
function collectStage2TargetCodes_(ss, preloadedListVals) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  var marketByCode = {};
  var lVals = Array.isArray(preloadedListVals) ? preloadedListVals : null;
  if (!lVals && ss) {
    var listSheet = ss.getSheetByName(CONFIG.LIST_SHEET_NAME);
    if (listSheet && listSheet.getLastRow() >= 2) {
      lVals = listSheet.getRange(2, 11, listSheet.getLastRow() - 1, 8).getValues(); // K~R 欄
    }
  }
  if (lVals && lVals.length) {
    lVals.forEach(function(r) {
      var c = normalizeCode_(r[0] || r[1]);
      var m = String(r[7] || "").trim();
      if (c && m) marketByCode[c] = m.indexOf("櫃") !== -1 ? "上櫃" : "上市";
    });
  }

  var map = {}, order = [];
  Object.keys(POCKETS).forEach(function(pk) {
    var sh = ss.getSheetByName(POCKETS[pk].holdingsSheet);
    if (!sh || sh.getLastRow() < 3) return;
    var vals = sh.getRange(3, 1, sh.getLastRow() - 2, 4).getValues();
    vals.forEach(function(r) {
      var c = normalizeCode_(r[0]);
      var nm = String(r[1] || "").trim();
      var shNum = parseFloat(String(r[3] || "").replace(/,/g, "")) || 0;
      if (!c || shNum <= 0) return;
      if (!map[c]) {
        map[c] = { code: c, name: nm, isHolding: true, isWatchlist: false, market: marketByCode[c] || "上市" };
        order.push(c);
      } else {
        map[c].isHolding = true;
        if (!map[c].name && nm) map[c].name = nm;
      }
    });
  });

  var wl = readWatchlist_(ss, true);
  wl.forEach(function(w) {
    if (!map[w.code]) {
      map[w.code] = { code: w.code, name: w.name, isHolding: false, isWatchlist: true, market: marketByCode[w.code] || "上市", entryPrice: w.entryPrice };
      order.push(w.code);
    } else {
      map[w.code].isWatchlist = true;
      if (!map[w.code].name && w.name) map[w.code].name = w.name;
      if (w.entryPrice !== null && w.entryPrice !== undefined) map[w.code].entryPrice = w.entryPrice;
    }
  });

  return order.map(function(c) {
    var it = map[c];
    it.scopeType = (it.isHolding && it.isWatchlist) ? "持股+觀察" : (it.isHolding ? "持股" : "觀察");
    return it;
  });
}

/**
 * F-DIAG #4 & s12b #4：僅刪除已記錄之 trigger ID（絕不誤刪其他 handler 或未記錄之觸發器）
 */
function deleteDiagnosisRetryTriggersByIds_(triggerIds) {
  var idList = Array.isArray(triggerIds)
    ? triggerIds.filter(function(x) { return Boolean(x); }).map(String)
    : (triggerIds ? [String(triggerIds)] : []);
  if (!idList.length) return 0;
  var idSet = {};
  idList.forEach(function(id) { idSet[id] = true; });
  var deleted = 0;
  try {
    if (typeof ScriptApp !== "undefined" && ScriptApp && typeof ScriptApp.getProjectTriggers === "function") {
      ScriptApp.getProjectTriggers().forEach(function(t) {
        if (!t || typeof t.getUniqueId !== "function") return;
        var uid = String(t.getUniqueId() || "");
        if (uid && idSet[uid]) {
          ScriptApp.deleteTrigger(t);
          deleted++;
        }
      });
    }
  } catch (eT) {
    Logger.log("依 ID 清理技術體檢重試觸發器異常: " + eT.message);
  }
  return deleted;
}

/**
 * 相容輔助：讀取 DIAG_RETRY_STATE 內記錄之 triggerIds 並刪除
 */
function clearDiagnosisRetryTriggers_() {
  var deleted = 0;
  try {
    var props = PropertiesService.getScriptProperties();
    var raw = props ? props.getProperty("DIAG_RETRY_STATE") : null;
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.triggerIds) && parsed.triggerIds.length) {
        deleted += deleteDiagnosisRetryTriggersByIds_(parsed.triggerIds);
        parsed.triggerIds = [];
        props.setProperty("DIAG_RETRY_STATE", JSON.stringify(parsed));
      }
    }
  } catch (eC) {
    Logger.log("清理已記錄技術體檢重試觸發器異常: " + eC.message);
  }
  return deleted;
}

/**
 * F-DIAG #4 & s13d #2：一次性重試觸發器入口（30 分鐘後自動重跑，使用事件的 triggerUid 在 finally 裡精確刪除自己這個觸發器，包含休市、無目標股或鎖忙碌提早 return 的情況）
 */
function runDailyTechnicalDiagnosisRetry(eOrNow, nowOverride) {
  var dt = null;
  var eventTriggerUid = "";
  if (eOrNow instanceof Date) {
    dt = eOrNow;
  } else if (eOrNow && typeof eOrNow === "object") {
    if (eOrNow.triggerUid) eventTriggerUid = String(eOrNow.triggerUid).trim();
    if (eOrNow.now instanceof Date) dt = eOrNow.now;
  } else if (typeof eOrNow === "string" && eOrNow.trim()) {
    eventTriggerUid = eOrNow.trim();
  }
  if (nowOverride instanceof Date) dt = nowOverride;

  // 若呼叫端未傳入 event.triggerUid，於進入前先記下本輪啟動前已記錄之舊重試 triggerIds（避免 finally 誤刪本輪新排定的下一次觸發器）
  var targetUidsToClean = eventTriggerUid ? [eventTriggerUid] : [];
  if (!targetUidsToClean.length) {
    try {
      var preProps = PropertiesService.getScriptProperties();
      var preRaw = preProps ? preProps.getProperty("DIAG_RETRY_STATE") : null;
      if (preRaw) {
        var preParsed = JSON.parse(preRaw);
        if (preParsed && Array.isArray(preParsed.triggerIds) && preParsed.triggerIds.length) {
          targetUidsToClean = preParsed.triggerIds.map(String);
        }
      }
    } catch (ePreRead) {}
  }

  try {
    return runDailyTechnicalDiagnosis(false, dt, true, eventTriggerUid);
  } finally {
    // 1. 無條件先精確刪除本次觸發器本身（即使休市、無目標或鎖忙碌提早 return 亦不殘留，且絕不誤刪剛新建的下一次重試觸發器）
    if (targetUidsToClean.length) {
      deleteDiagnosisRetryTriggersByIds_(targetUidsToClean);
    }
    // 2. 嘗試在鎖保護下同步從 DIAG_RETRY_STATE.triggerIds 移除本次已執行的 triggerUid（拿不到鎖則不強寫狀態）
    if (targetUidsToClean.length) {
      var cleanSet = {};
      targetUidsToClean.forEach(function(id) { cleanSet[String(id)] = true; });
      var cleanLock = null;
      var lockedClean = false;
      try {
        cleanLock = LockService.getScriptLock();
        lockedClean = Boolean(cleanLock && typeof cleanLock.tryLock === "function" && cleanLock.tryLock(5000));
        if (lockedClean) {
          var props = PropertiesService.getScriptProperties();
          var raw = props ? props.getProperty("DIAG_RETRY_STATE") : null;
          if (raw) {
            var parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.triggerIds) && parsed.triggerIds.length) {
              var filteredIds = parsed.triggerIds.filter(function(id) { return !cleanSet[String(id)]; });
              if (filteredIds.length !== parsed.triggerIds.length) {
                parsed.triggerIds = filteredIds;
                props.setProperty("DIAG_RETRY_STATE", JSON.stringify(parsed));
              }
            }
          }
        }
      } catch (eFin) {} finally {
        if (cleanLock && lockedClean && typeof cleanLock.releaseLock === "function") {
          try { cleanLock.releaseLock(); } catch (eRelF) {}
        }
      }
    }
  }
}

/**
 * F-DIAG #6 & s12b #3 純函式：逐筆過濾資料日等於今天且非過期/未更新之體檢項目
 */
function filterTodayDiagnosisItems_(diagItems, todayKey) {
  var normToday = equityDateKey_(todayKey);
  if (!normToday || !Array.isArray(diagItems) || !diagItems.length) return [];
  return diagItems.filter(function(it) {
    if (!it) return false;
    var dStr = normalizeDiagnosisDateCell_(it.date);
    if (dStr !== normToday) return false;
    if (it.barSource === "資料未更新" || it.barSource === "資料過期") return false;
    if (it.updatedAt && String(it.updatedAt).indexOf("資料過期") !== -1) return false;
    return true;
  });
}

/**
 * F-DIAG #6 & s12b #3 純函式：判斷體檢結果是否符合階段 T 發送條件（只在過濾後仍有今日資料時發送）
 */
function shouldSendTelegramDiagnosis_(diagItems, todayKey) {
  return filterTodayDiagnosisItems_(diagItems, todayKey).length > 0;
}

/**
 * s12b #3 & s20：發送端二次檢查包裝函式（確保傳入 sendTelegramDiagnosisSummary_ 的每一筆皆為今日資料，全部過期則不發）
 */
function dispatchTelegramDiagnosisSummary_(diagItems, todayKey, opts) {
  var todayOnly = filterTodayDiagnosisItems_(diagItems, todayKey);
  if (!todayOnly.length) return { ok: false, skipped: true, reason: "no_today_items", sentCount: 0 };
  if (typeof sendTelegramDiagnosisSummary_ === "function") {
    var res = sendTelegramDiagnosisSummary_(todayOnly, todayKey, opts);
    return { ok: true, skipped: false, sentCount: todayOnly.length, items: todayOnly, result: res };
  }
  return { ok: false, skipped: true, reason: "handler_not_defined", sentCount: 0, items: todayOnly };
}

/**
 * F-DIAG #4 & s12b #4：排程執行時若仍有「資料未更新」股票，建立 30 分鐘後一次性觸發器重跑（最多 2 次；仍不行就寫【通知】）
 * - 重跑狀態的讀改寫以 LockService 保護
 * - 記下建立之 trigger ID，只刪除自己記錄的那個 ID，絕不刪除其他觸發器
 * - 觸發器建立成功之後才增加計數
 * - 檢查 writeIntelPart_ 回傳是否 ok === true，失敗就不標記為已通知
 */
function handleDiagnosisRetryAndNotify_(unupdatedCodes, todayKey, isManual, isRetryRun, eventTriggerUid) {
  var out = {
    scheduled: false,
    count: 0,
    executedRetryNo: 0,
    priorUnupdatedCodes: [],
    generation: 0,
    notified: false,
    triggerId: "",
    notificationItem: null
  };
  var retryLock = null;
  try { retryLock = LockService.getScriptLock(); } catch (eL) {}
  if (!retryLock || typeof retryLock.tryLock !== "function" || !retryLock.tryLock(20000)) {
    out.error = "lock_busy";
    return out;
  }

  var needSendNotify = false;
  var notifyItem = null;
  var props = null;
  var expectedGeneration = 0;
  var state = {
    date: todayKey,
    generation: 0,
    count: 0,
    notified: false,
    resolved: false,
    triggerIds: [],
    unupdatedCodes: []
  };

  try {
    try { props = PropertiesService.getScriptProperties(); } catch (eP) {}
    if (props) {
      try {
        var raw = props.getProperty("DIAG_RETRY_STATE");
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && parsed.date === todayKey) {
            state = Object.assign({}, parsed, {
              date: todayKey,
              generation: Number(parsed.generation) || 0,
              count: Number(parsed.count) || 0,
              notified: Boolean(parsed.notified),
              resolved: Boolean(parsed.resolved),
              triggerIds: Array.isArray(parsed.triggerIds) ? parsed.triggerIds.slice() : [],
              unupdatedCodes: Array.isArray(parsed.unupdatedCodes) ? parsed.unupdatedCodes.slice() : []
            });
            out.priorUnupdatedCodes = state.unupdatedCodes.slice();
            if (isRetryRun === true) {
              out.executedRetryNo = Math.max(1, state.count);
            }
          } else if (parsed && Array.isArray(parsed.triggerIds) && parsed.triggerIds.length) {
            // 跨日先清理前一日記錄之重試觸發器 ID
            deleteDiagnosisRetryTriggersByIds_(parsed.triggerIds);
          }
        }
      } catch (eJ) {}
    }

    // 若本次為重試執行或全部皆已更新，先刪除自己記錄過的舊一次性觸發器 ID
    if (eventTriggerUid) {
      deleteDiagnosisRetryTriggersByIds_([eventTriggerUid]);
      state.triggerIds = state.triggerIds.filter(function(id) { return String(id) !== String(eventTriggerUid); });
    }
    if (isRetryRun === true && state.triggerIds.length) {
      deleteDiagnosisRetryTriggersByIds_(state.triggerIds);
      state.triggerIds = [];
    }

    // 若全部皆已取得今日資料且無計算異常，清理自己記錄的重試觸發器 ID 並標記完成
    if (!Array.isArray(unupdatedCodes) || unupdatedCodes.length === 0) {
      if (state.triggerIds.length) {
        deleteDiagnosisRetryTriggersByIds_(state.triggerIds);
        state.triggerIds = [];
      }
      if (props) {
        try {
          var resolvedStateObj = Object.assign({}, state, {
            date: todayKey,
            generation: state.generation,
            count: state.count,
            notified: state.notified,
            triggerIds: [],
            unupdatedCodes: [],
            resolved: true
          });
          props.setProperty("DIAG_RETRY_STATE", JSON.stringify(resolvedStateObj));
        } catch (eS0) {
          out.error = "state_persist_failed: " + String((eS0 && eS0.message) || eS0);
        }
      }
      out.count = state.count;
      out.generation = state.generation;
      return out;
    }

    // 手動執行不建立排程重試觸發器
    if (isManual === true) {
      out.count = state.count;
      out.generation = state.generation;
      return out;
    }

    // 排程執行：先清理自己已記錄的舊 trigger ID（避免重複排程累積）
    if (state.triggerIds.length) {
      deleteDiagnosisRetryTriggersByIds_(state.triggerIds);
      state.triggerIds = [];
    }

    if (state.count < 2) {
      var createdTrig = null;
      var createErr = "";
      try {
        if (typeof ScriptApp !== "undefined" && ScriptApp && typeof ScriptApp.newTrigger === "function") {
          createdTrig = ScriptApp.newTrigger("runDailyTechnicalDiagnosisRetry")
            .timeBased()
            .after(30 * 60 * 1000)
            .create();
        }
      } catch (eTrig) {
        createdTrig = null;
        createErr = String((eTrig && eTrig.message) || eTrig);
        Logger.log("建立技術體檢一次性重試觸發器失敗: " + createErr);
      }

      if (!createdTrig) {
        out.scheduled = false;
        out.count = state.count;
        out.generation = state.generation;
        out.error = createErr || "trigger_create_failed";
        return out;
      }

      // s12b #4 & s13d #2 & s13e：建立觸發器後必須成功寫入 DIAG_RETRY_STATE（每次重新安排時遞增 generation）；若 setProperty 失敗，刪除剛建立的觸發器並回報錯誤
      var uid = typeof createdTrig.getUniqueId === "function" ? String(createdTrig.getUniqueId() || "") : "";
      var nextCount = state.count + 1;
      var nextGeneration = (Number(state.generation) || 0) + 1;
      var nextTriggerIds = uid ? state.triggerIds.concat([uid]) : state.triggerIds.slice();
      var persistOk = false;
      var persistErr = "";
      if (props) {
        try {
          var nextStateObj = Object.assign({}, state, {
            date: todayKey,
            generation: nextGeneration,
            count: nextCount,
            notified: state.notified,
            resolved: false,
            triggerIds: nextTriggerIds,
            unupdatedCodes: unupdatedCodes.slice()
          });
          props.setProperty("DIAG_RETRY_STATE", JSON.stringify(nextStateObj));
          persistOk = true;
        } catch (eS1) {
          persistOk = false;
          persistErr = String((eS1 && eS1.message) || eS1);
        }
      } else {
        persistErr = "properties_unavailable";
      }

      if (!persistOk) {
        if (uid) {
          deleteDiagnosisRetryTriggersByIds_([uid]);
        } else {
          try { ScriptApp.deleteTrigger(createdTrig); } catch (eDelCreated) {}
        }
        out.scheduled = false;
        out.count = state.count;
        out.generation = state.generation;
        out.triggerId = "";
        out.error = "state_persist_failed: " + persistErr;
        return out;
      }

      state.count = nextCount;
      state.generation = nextGeneration;
      state.triggerIds = nextTriggerIds;
      out.scheduled = true;
      out.count = state.count;
      out.generation = state.generation;
      out.triggerId = uid;
      return out;
    }

    // 已重跑滿 2 次仍未更新或計算失敗：不再建立觸發器，準備寫入【通知】至每日情報
    out.count = state.count;
    out.generation = state.generation;
    expectedGeneration = Number(state.generation) || 0;
    if (!state.notified && !state.resolved) {
      needSendNotify = true;
      notifyItem = {
        cat: "待查證",
        code: "",
        name: "",
        title: "【通知】技術體檢部分個股資料未更新（已重試 2 次）",
        summary: "今日（" + todayKey + "）技術體檢經 2 次延後 30 分鐘重試後，仍有以下代號尚未取得當日 K 棒或計算異常：" + unupdatedCodes.join("、") + "。系統已標示為「資料未更新」。",
        value: "未更新 " + unupdatedCodes.length + " 檔",
        url: "",
        src: "系統排程監控",
        level: "官方",
        tc: "",
        verify: true
      };
      out.notificationItem = notifyItem;
      if (props) {
        try {
          var preNotifyStateObj = Object.assign({}, state, {
            date: todayKey,
            generation: expectedGeneration,
            count: state.count,
            notified: false,
            resolved: false,
            triggerIds: state.triggerIds.slice(),
            unupdatedCodes: unupdatedCodes.slice()
          });
          props.setProperty("DIAG_RETRY_STATE", JSON.stringify(preNotifyStateObj));
        } catch (ePre) {}
      }
    }
  } finally {
    if (retryLock && typeof retryLock.releaseLock === "function") {
      try { retryLock.releaseLock(); } catch (eRel) {}
    }
  }

  // s12b #4 & s13d #2 & s13e：在鎖外呼叫 writeIntelPart_，寫入成功後必須取得鎖（拿不到鎖不寫狀態並回報 lock_busy）、
  // 重新讀取最新狀態後，必須確認日期相同、世代相同（generation）、而且尚未 resolved，才把 notified:true 合併進最新的物件（保留最新物件的所有欄位）
  if (needSendNotify && notifyItem) {
    var writeRes = null;
    try {
      writeRes = writeIntelPart_("通知", todayKey, "盤後", [notifyItem]);
    } catch (eW) {
      Logger.log("寫入技術體檢未更新通知失敗: " + eW.message);
      writeRes = { ok: false, error: String((eW && eW.message) || eW) };
    }
    if (writeRes && writeRes.ok === true) {
      var postLock = null;
      try { postLock = LockService.getScriptLock(); } catch (eL2) {}
      if (!postLock || typeof postLock.tryLock !== "function" || !postLock.tryLock(20000)) {
        out.notified = false;
        out.error = "lock_busy";
        return out;
      }
      try {
        if (!props) {
          try { props = PropertiesService.getScriptProperties(); } catch (eP2) {}
        }
        if (!props) {
          out.notified = false;
          out.error = "state_persist_failed: properties_unavailable";
          return out;
        }
        var latestRaw = props.getProperty("DIAG_RETRY_STATE");
        var latestParsed = null;
        if (latestRaw) {
          try { latestParsed = JSON.parse(latestRaw); } catch (eLP) { latestParsed = null; }
        }
        if (!latestParsed || typeof latestParsed !== "object") {
          out.notified = false;
          out.skippedOverwrite = true;
          out.skipOverwriteReason = "state_missing";
          return out;
        }
        if (latestParsed.date !== todayKey) {
          out.notified = false;
          out.skippedOverwrite = true;
          out.skipOverwriteReason = "date_mismatch";
          return out;
        }
        var latestGen = Number(latestParsed.generation) || 0;
        if (latestGen !== expectedGeneration) {
          out.notified = false;
          out.skippedOverwrite = true;
          out.skipOverwriteReason = "generation_mismatch";
          return out;
        }
        if (latestParsed.resolved === true) {
          out.notified = false;
          out.skippedOverwrite = true;
          out.skipOverwriteReason = "already_resolved";
          return out;
        }

        // 保留最新物件的所有欄位，僅將 notified: true 合併進最新物件（絕不用舊的 unupdatedCodes 重建）
        var mergedPayload = Object.assign({}, latestParsed, {
          notified: true
        });
        props.setProperty("DIAG_RETRY_STATE", JSON.stringify(mergedPayload));
        var confirmRaw = props.getProperty("DIAG_RETRY_STATE");
        var confirmParsed = confirmRaw ? JSON.parse(confirmRaw) : null;
        if (
          confirmParsed &&
          confirmParsed.date === todayKey &&
          (Number(confirmParsed.generation) || 0) === expectedGeneration &&
          confirmParsed.resolved !== true &&
          confirmParsed.notified === true
        ) {
          out.notified = true;
          out.count = Number(confirmParsed.count) || state.count;
          out.generation = Number(confirmParsed.generation) || expectedGeneration;
        } else {
          out.notified = false;
          out.error = "state_confirm_failed";
        }
      } catch (eS2) {
        out.notified = false;
        out.error = "state_persist_failed: " + String((eS2 && eS2.message) || eS2);
      } finally {
        try { postLock.releaseLock(); } catch (eRel2) {}
      }
    } else {
      out.notified = false;
      out.notifyError = (writeRes && writeRes.error) ? String(writeRes.error) : "notify_write_failed";
    }
  }
  return out;
}

/**
 * 2-5 每日技術體檢排程主函式（每交易日 15 點自動執行；休市日跳過，沿用 CONFIG.HOLIDAYS）
 * - F-DIAG #3：手動執行（選單與 runDailyTechnicalDiagnosisManual）一律 forceRefresh: true
 */
function runDailyTechnicalDiagnosisManual(nowOverride) {
  var dt = (nowOverride instanceof Date) ? nowOverride : null;
  return runDailyTechnicalDiagnosis(true, dt, false);
}

function runDailyTechnicalDiagnosis(isManual, nowOverride, isRetryRun, eventTriggerUid) {
  var runT0 = Date.now();
  var timings = {
    collectTargetsMs: 0,
    readQuotesMs: 0,
    fetchOhlcvMs: 0,
    ohlcvTimings: null,
    realtimeFetchMs: 0,
    realtimeRequested: 0,
    realtimeSynthesized: 0,
    readExistingSheetMs: 0,
    computeIndicatorsMs: 0,
    writeSheetMs: 0,
    retryStateMs: 0,
    telegramEnqueueMs: 0,
    totalMs: 0
  };
  var now = (nowOverride instanceof Date) ? nowOverride : new Date();
  if (isManual !== true && !isTradingDay_(now)) {
    Logger.log("今日為休市日，跳過每日技術體檢。");
    return { ok: true, skipped: true, timings: timings };
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var todayKey = Utilities.formatDate(now, "Asia/Taipei", "yyyy/MM/dd");
  var hhmm = parseInt(Utilities.formatDate(now, "Asia/Taipei", "HHmm"), 10) || 0;
  var prevDays = alertTradingDays_(alertShiftDays_(todayKey, -1), 1);
  var prevTradingDay = prevDays.length ? prevDays[0] : "";
  var isAfterClose = isTradingDay_(now) && hhmm >= 1330;

  var tCollect0 = Date.now();
  var preloadedListVals = null;
  var listSheet = ss ? ss.getSheetByName(CONFIG.LIST_SHEET_NAME) : null;
  if (listSheet && listSheet.getLastRow() >= 2) {
    var lRows = listSheet.getLastRow() - 1;
    var colsToRead = isAfterClose ? 18 : 8;
    preloadedListVals = listSheet.getRange(2, 11, lRows, colsToRead).getValues();
  }
  var targets = collectStage2TargetCodes_(ss, preloadedListVals);
  timings.collectTargetsMs = Date.now() - tCollect0;
  if (!targets.length) {
    Logger.log("無持股或啟用之觀察清單，略過技術體檢。");
    timings.totalMs = Date.now() - runT0;
    return { ok: true, count: 0, freshCount: 0, staleCount: 0, noDataCount: 0, timings: timings };
  }

  var tQuote0 = Date.now();
  var quotesByCode = isAfterClose ? readIntradayQuotesForDiagnosis_(ss, preloadedListVals) : {};
  timings.readQuotesMs = Date.now() - tQuote0;

  var tOhlcv0 = Date.now();
  var allCodes = ["TSE000", "OTC000"].concat(targets.map(function(t) { return t.code; }));
  var ohlcvRes = fetchOhlcvFor_(allCodes, { forceRefresh: isManual === true, now: now });
  timings.fetchOhlcvMs = Date.now() - tOhlcv0;
  timings.ohlcvTimings = ohlcvRes.timings || null;
  var rawTseBars = ohlcvRes.ohlcv["TSE000"] || [];
  var rawOtcBars = ohlcvRes.ohlcv["OTC000"] || [];

  // D-a：大盤指數 (TSE000 / OTC000) 不做盤中補值；交易日 13:30 後若旺得富沒有今天的指數 K 棒，置為空陣列使 RS 一律標示「不可用」
  var tseBars = rawTseBars;
  var otcBars = rawOtcBars;
  if (isAfterClose) {
    var tseLastDate = rawTseBars.length ? String((rawTseBars[rawTseBars.length - 1] && rawTseBars[rawTseBars.length - 1][0]) || "").trim() : "";
    var otcLastDate = rawOtcBars.length ? String((rawOtcBars[rawOtcBars.length - 1] && rawOtcBars[rawOtcBars.length - 1][0]) || "").trim() : "";
    tseBars = tseLastDate === todayKey ? rawTseBars : [];
    otcBars = otcLastDate === todayKey ? rawOtcBars : [];
  }

  var stamp = Utilities.formatDate(now, "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");

  // s21：收盤後先以 list 分頁報價 (quotesByCode) 呼叫 synthesizeTodayBar_；
  // 若仍缺今日 K 棒且原因屬於報價問題，列入即時報價補抓清單，以一次 UrlFetchApp.fetchAll 平行抓取 stock_rt 再呼叫同一個 synthesizeTodayBar_
  var synByCode = {};
  if (isAfterClose) {
    var rtFallbackCodes = [];
    var rtFallbackSeen = {};
    targets.forEach(function(t) {
      var rawBars1 = ohlcvRes.ohlcv[t.code] || [];
      var syn1 = synthesizeTodayBar_(rawBars1, quotesByCode[t.code], todayKey, {
        prevTradingDay: prevTradingDay,
        code: t.code
      });
      synByCode[t.code] = {
        syn: syn1,
        quoteSource: syn1.synthesized ? "list分頁" : ""
      };
      if (shouldFallbackToRealtimeQuote_(syn1, t.code) && !rtFallbackSeen[t.code]) {
        rtFallbackSeen[t.code] = true;
        rtFallbackCodes.push(t.code);
      }
    });

    if (rtFallbackCodes.length > 0) {
      timings.realtimeRequested = rtFallbackCodes.length;
      var rtRequests = rtFallbackCodes.map(function(c) {
        return {
          url: "https://wantrich.chinatimes.com/api/stock_rt/" + encodeURIComponent(c),
          muteHttpExceptions: true
        };
      });
      var rtResps = null;
      var tRt0 = Date.now();
      try {
        rtResps = UrlFetchApp.fetchAll(rtRequests);
      } catch (eRtAll) {
        Logger.log("技術體檢即時報價補抓 fetchAll 失敗: " + ((eRtAll && eRtAll.message) || eRtAll));
        rtResps = null;
      }
      timings.realtimeFetchMs = Date.now() - tRt0;

      if (Array.isArray(rtResps)) {
        for (var rti = 0; rti < rtFallbackCodes.length; rti++) {
          var rtCode = rtFallbackCodes[rti];
          var rtErrType = "response_error";
          try {
            var rtRes = rtResps[rti];
            rtErrType = "status_read_error";
            if (!rtRes || typeof rtRes.getResponseCode !== "function") {
              continue;
            }
            var rtStatus = rtRes.getResponseCode();
            if (rtStatus !== 200) {
              continue;
            }
            rtErrType = "content_read_error";
            var rtRawText = rtRes.getContentText();
            rtErrType = "json_parse_error";
            var rtParsed = JSON.parse(rtRawText);
            rtErrType = "quote_build_error";
            var rtQuote = buildDiagQuoteFromRealtime_(rtParsed, stamp);
            if (!rtQuote || rtQuote.dataTime === "-") {
              synByCode[rtCode] = {
                syn: {
                  bars: (ohlcvRes.ohlcv[rtCode] || []).slice(),
                  synthesized: false,
                  hasTodayBar: false,
                  barSource: "資料未更新",
                  reason: (rtQuote && rtQuote.reason) || "data_time_not_today"
                },
                quoteSource: ""
              };
              continue;
            }
            rtErrType = "synthesize_error";
            var syn2 = synthesizeTodayBar_(ohlcvRes.ohlcv[rtCode] || [], rtQuote, todayKey, {
              prevTradingDay: prevTradingDay,
              code: rtCode
            });
            if (syn2 && syn2.synthesized) {
              synByCode[rtCode] = {
                syn: syn2,
                quoteSource: "即時報價"
              };
              timings.realtimeSynthesized++;
            } else if (syn2) {
              synByCode[rtCode] = {
                syn: syn2,
                quoteSource: ""
              };
            }
          } catch (eRtItem) {
            Logger.log("技術體檢即時報價單檔處理失敗: code=" + rtCode + " error_type=" + rtErrType);
          }
        }
      }
    }
  }

  var rowsOut = [];
  var freshCount = 0;
  var staleCount = 0;
  var noDataCount = 0;
  var stalePreservedCodes = [];
  var staleComputedCodes = [];
  var noDataCodes = [];
  var computeFailed = [];
  var synthesizedCodes = [];
  var unupdatedCodes = [];
  var diagnosedItems = [];
  var pendingUnupdatedRows = [];
  var combinedFailed = [];
  var allFetchOrComputeFailed = false;
  var lastRunReasonText = "";
  var existingRowByCode = {};
  var newlyUpdatedStocks = [];

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: "busy" };
  try {
    var tReadEx0 = Date.now();
    var shExisting = ss.getSheetByName(DIAGNOSIS_SHEET_NAME);
    if (shExisting && shExisting.getLastRow() >= 2) {
      var exCols = Math.min(DIAGNOSIS_HEADERS.length, typeof shExisting.getLastColumn === "function" ? Math.max(1, shExisting.getLastColumn()) : DIAGNOSIS_HEADERS.length);
      var oldVals = shExisting.getRange(2, 1, shExisting.getLastRow() - 1, exCols).getValues();
      oldVals.forEach(function(r) {
        var rawC = String(r[0] === undefined || r[0] === null ? "" : r[0]).replace(/^'/, "").trim();
        var c = normalizeCode_(rawC);
        var origD = normalizeDiagnosisDateCell_(r[4]);
        if (c && /^\d{4}\/\d{2}\/\d{2}$/.test(origD)) {
          var rowCopy = r.slice();
          rowCopy[4] = "'" + origD;
          existingRowByCode[c] = rowCopy;
        }
      });
    }
    timings.readExistingSheetMs = Date.now() - tReadEx0;

    var tComp0 = Date.now();
    targets.forEach(function(t) {
      var rawBars = ohlcvRes.ohlcv[t.code] || [];
      var bars = rawBars;
      var barSource = "旺得富日K";
      var quoteSource = "";
      // s13d #3：「當日資料」的定義全天一致，freshCount 只計算最新 K 棒日期等於今天的股票（13:30 之前也一樣）
      var rawLastDate = rawBars.length ? String((rawBars[rawBars.length - 1] && rawBars[rawBars.length - 1][0]) || "").trim() : "";
      var isFreshToday = (rawLastDate === todayKey);
      if (isAfterClose) {
        var synEntry = synByCode[t.code];
        var syn = synEntry ? synEntry.syn : synthesizeTodayBar_(rawBars, quotesByCode[t.code], todayKey, { prevTradingDay: prevTradingDay, code: t.code });
        bars = syn.bars;
        barSource = syn.barSource;
        quoteSource = syn.synthesized ? ((synEntry && synEntry.quoteSource) || "list分頁") : "";
        isFreshToday = Boolean(syn.hasTodayBar);
        if (syn.synthesized) {
          synthesizedCodes.push(t.code);
        } else if (!syn.hasTodayBar) {
          unupdatedCodes.push(t.code);
        }
      }

      var d = null;
      var rowForSheet = null;
      var diagErr = "";
      if (bars.length) {
        // R1-7 (s4 #4) & F-DIAG #5：大盤指數缺失或無當天資料時不得以另一市場指數或昨天資料替代，使 RS 標記為「不可用」
        var bench = t.market === "上櫃" ? otcBars : tseBars;
        var metaWithSource = Object.assign({}, t, { barSource: barSource, quoteSource: quoteSource });
        try {
          d = computeStockDiagnosis_(t.code, metaWithSource, bars, bench, CONFIG.SIGNAL);
          if (d) {
            if (isFreshToday) {
              rowForSheet = diagnosisToSheetRow_(d, stamp);
            } else {
              // s12b #6 & s22：舊資料列要標示過期，不得算進當日成功 (freshCount)，且有效背離(參考)欄寫空字串
              var staleStamp = "資料過期（原資料日 " + (d.date || "未知") + "）";
              d.barSource = "資料未更新";
              d.quoteSource = "";
              d.divergenceStatus = { items: [], inactive: [] };
              d.divergenceActive = [];
              d.updatedAt = staleStamp;
              rowForSheet = diagnosisToSheetRow_(d, staleStamp);
            }
          }
        } catch (eDiag) {
          d = null;
          rowForSheet = null;
          diagErr = String((eDiag && eDiag.message) || eDiag);
        }
      }
      // C8 & s12b #6 & s13d #1：無 K 棒、或 computeStockDiagnosis_ 回傳 null / 拋出例外時，視為單檔失敗：
      // 保留舊列並標示「資料過期」，且當日 K 棒已存在但計算失敗時亦必須納入重跑清單 (unupdatedCodes)，錯誤分類保留為「計算異常」
      if (!bars.length || !d || !rowForSheet) {
        if (bars.length && (!d || !rowForSheet)) {
          computeFailed.push(t.code + "(計算異常:" + (diagErr || "計算結果為空") + ")");
        }
        if (unupdatedCodes.indexOf(t.code) === -1) {
          unupdatedCodes.push(t.code);
        }
        if (existingRowByCode[t.code]) {
          var staleRow = existingRowByCode[t.code].slice();
          while (staleRow.length < DIAGNOSIS_HEADERS.length) staleRow.push("");
          var origDate = normalizeDiagnosisDateCell_(staleRow[4]);
          staleRow[4] = /^\d{4}\/\d{2}\/\d{2}$/.test(origDate) ? ("'" + origDate) : origDate;
          staleRow[34] = intelStr_("資料過期（原資料日 " + (origDate || "未知") + "）", 40);
          staleRow[35] = intelStr_("資料未更新", 20);
          staleRow[45] = "";
          rowsOut.push(staleRow);
          stalePreservedCodes.push(t.code);
          staleCount++;
        } else {
          noDataCount++;
          noDataCodes.push(t.code);
          if (isAfterClose) {
            var codeCell = /^\d+$/.test(t.code) ? ("'" + t.code) : intelStr_(t.code, 20);
            var placeholderRow = new Array(DIAGNOSIS_HEADERS.length).fill("-");
            placeholderRow[0] = codeCell;
            placeholderRow[1] = intelStr_(t.name || "", 40);
            placeholderRow[2] = intelStr_(t.scopeType || "觀察", 20);
            placeholderRow[3] = intelStr_(t.market || "上市", 10);
            placeholderRow[4] = "資料未更新";
            placeholderRow[5] = "";
            placeholderRow[7] = "";
            placeholderRow[28] = "不可用";
            placeholderRow[29] = "無";
            placeholderRow[30] = "無";
            placeholderRow[34] = intelStr_("資料過期（尚無歷史日K）", 40);
            placeholderRow[35] = "資料未更新";
            placeholderRow[44] = "";
            placeholderRow[45] = "";
            pendingUnupdatedRows.push(placeholderRow);
          }
        }
        return;
      }
      rowsOut.push(rowForSheet);
      diagnosedItems.push(d);
      if (isFreshToday) {
        freshCount++;
        var exR = existingRowByCode[t.code];
        var exD = exR ? normalizeDiagnosisDateCell_(exR[4]) : "";
        var exSrc = exR ? String(exR[35] === undefined || exR[35] === null ? "" : exR[35]).replace(/^'/, "").trim() : "";
        if (!exR || exD !== todayKey || exSrc === "資料未更新" || exSrc === "資料過期") {
          newlyUpdatedStocks.push({ code: t.code, name: String(t.name || "") });
        }
      } else {
        staleCount++;
        staleComputedCodes.push(t.code);
      }
    });
    timings.computeIndicatorsMs = Date.now() - tComp0;

    combinedFailed = (ohlcvRes.failed || []).concat(computeFailed);

    var tWrite0 = Date.now();
    var stWriteRes = null;
    if (freshCount === 0 && staleComputedCodes.length === 0) {
      // 全部目標皆抓取失敗或計算異常：保留原工作表不覆寫，記錄 DIAG_LAST_RUN_STATUS，並於釋放鎖後繼續安排重跑與通知
      allFetchOrComputeFailed = true;
      var hasFetchFail = Array.isArray(ohlcvRes.failed) && ohlcvRes.failed.length > 0;
      var hasCompFail = computeFailed.length > 0;
      lastRunReasonText = (hasCompFail && !hasFetchFail)
        ? "全部目標計算異常"
        : (hasFetchFail && !hasCompFail ? "全部目標日K抓取失敗" : "全部目標日K抓取或計算失敗");
      stWriteRes = writeDiagnosisLastRunStatus_({
        ok: false,
        error: "all_targets_failed",
        reason: lastRunReasonText,
        failedAt: stamp,
        date: todayKey
      });
      if (!stWriteRes || !stWriteRes.ok) {
        Logger.log("⚠️ 寫入 DIAG_LAST_RUN_STATUS 失敗: " + ((stWriteRes && stWriteRes.error) || "status_write_failed"));
      }
      clearMobileCache_();
      Logger.log("⚠️ 技術體檢全部目標皆抓取或計算失敗，保留原工作表不覆寫。");
    } else {
      if (pendingUnupdatedRows.length) {
        pendingUnupdatedRows.forEach(function(pr) { rowsOut.push(pr); });
      }
      // C8 & s16 #6：先把要寫入的全部資料 rowsOut 準備好，再一次清除並寫入（不先清再算）；將 A 欄與 E 欄(資料日)設為純文字格式
      var sh = alertGetSheet_(ss, DIAGNOSIS_SHEET_NAME, DIAGNOSIS_HEADERS);
      sh.getRange("A:A").setNumberFormat("@");
      sh.getRange("E:E").setNumberFormat("@");
      if (sh.getLastRow() >= 2) {
        sh.getRange(2, 1, sh.getLastRow() - 1, DIAGNOSIS_HEADERS.length).clearContent();
      }
      if (rowsOut.length) {
        sh.getRange(2, 1, rowsOut.length, DIAGNOSIS_HEADERS.length).setValues(rowsOut);
      }
      if (freshCount > 0) {
        stWriteRes = writeDiagnosisLastRunStatus_({
          ok: true,
          error: "",
          reason: "",
          updatedAt: stamp,
          date: todayKey
        });
      } else {
        lastRunReasonText = "尚未取得今日日K資料";
        stWriteRes = writeDiagnosisLastRunStatus_({
          ok: false,
          error: "no_fresh_data",
          reason: lastRunReasonText,
          failedAt: stamp,
          date: todayKey
        });
      }
      if (!stWriteRes || !stWriteRes.ok) {
        Logger.log("⚠️ 寫入 DIAG_LAST_RUN_STATUS 失敗: " + ((stWriteRes && stWriteRes.error) || "status_write_failed"));
      }
      clearMobileCache_();
      Logger.log("✅ 技術體檢更新完成：當日成功 " + freshCount + " 檔，補值 " + synthesizedCodes.length + " 檔，舊資料/過期 " + staleCount + " 檔，無資料 " + noDataCount + " 檔，失敗 " + combinedFailed.length + " 檔");
    }
    timings.writeSheetMs = Date.now() - tWrite0;
    var statusWriteErr = (!stWriteRes || !stWriteRes.ok) ? String((stWriteRes && stWriteRes.error) || "status_write_failed") : "";
  } finally {
    lock.releaseLock();
  }

  // F-DIAG #4 & s12b #1 & s13d #1~#2：鎖釋放後，無論是否全部失敗，仍依未更新/計算失敗清單安排一次性重試觸發器或寫入【通知】
  var tRetry0 = Date.now();
  var retryInfo = { scheduled: false, count: 0, notified: false, notificationItem: null };
  if (isAfterClose) {
    retryInfo = handleDiagnosisRetryAndNotify_(unupdatedCodes, todayKey, isManual, isRetryRun, eventTriggerUid);
  }
  timings.retryStateMs = Date.now() - tRetry0;

  // F-DIAG #6 & s12b #3 & s20：發送前逐筆過濾資料日等於今天的項目；全部過期就不發
  var tTg0 = Date.now();
  var todayDiagItems = filterTodayDiagnosisItems_(diagnosedItems, todayKey);
  var telegramEligible = todayDiagItems.length > 0;
  if (telegramEligible) {
    try {
      var runKind = isManual === true ? "manual" : (isRetryRun === true ? "retry" : "scheduled");
      var runAtHm = Utilities.formatDate(now, "Asia/Taipei", "HH:mm");
      var executedRetryNo = isRetryRun === true ? Math.max(1, Number(retryInfo.executedRetryNo || retryInfo.count) || 1) : 0;
      var retryUpdatedList = newlyUpdatedStocks.slice();
      if (isRetryRun === true && Array.isArray(retryInfo.priorUnupdatedCodes) && retryInfo.priorUnupdatedCodes.length > 0) {
        var priorUnupSet = {};
        retryInfo.priorUnupdatedCodes.forEach(function(uc) { priorUnupSet[normalizeCode_(uc)] = true; });
        var fromPriorList = [];
        todayDiagItems.forEach(function(item) {
          var ic = normalizeCode_(item.code);
          if (ic && priorUnupSet[ic]) {
            fromPriorList.push({ code: ic, name: String(item.name || "") });
          }
        });
        if (fromPriorList.length > 0) retryUpdatedList = fromPriorList;
      }
      dispatchTelegramDiagnosisSummary_(todayDiagItems, todayKey, {
        runInfo: {
          kind: runKind,
          retryNo: executedRetryNo,
          at: runAtHm,
          newlyUpdatedStocks: retryUpdatedList
        },
        prevSheetRowsByCode: existingRowByCode,
        ss: ss,
        now: now
      });
    } catch (eTg) {
      var safeTgErr = typeof redactTelegramSecrets_ === "function"
        ? redactTelegramSecrets_(String((eTg && eTg.message) || eTg))
        : "telegram_diagnosis_failed";
      Logger.log("發送 Telegram 體檢摘要異常: " + safeTgErr);
    }
  }
  timings.telegramEnqueueMs = Date.now() - tTg0;
  timings.totalMs = Date.now() - runT0;

  var isOk = freshCount > 0 && !allFetchOrComputeFailed;
  var errCode = allFetchOrComputeFailed ? "all_targets_failed" : (freshCount === 0 ? "no_fresh_data" : "");

  var resObj = {
    ok: isOk,
    count: freshCount,
    freshCount: freshCount,
    staleCount: staleCount,
    noDataCount: noDataCount,
    totalRows: allFetchOrComputeFailed ? 0 : rowsOut.length,
    stalePreservedCount: stalePreservedCodes.length,
    stalePreservedCodes: stalePreservedCodes,
    staleComputedCodes: staleComputedCodes,
    noDataCodes: noDataCodes,
    synthesizedCodes: synthesizedCodes,
    unupdatedCodes: unupdatedCodes,
    retryScheduled: retryInfo.scheduled,
    retryCount: retryInfo.count,
    retryNotified: retryInfo.notified,
    telegramEligible: telegramEligible,
    telegramSentCount: telegramEligible ? todayDiagItems.length : 0,
    todayKey: todayKey,
    networkFailed: ohlcvRes.networkFailed || [],
    emptyDataFailed: ohlcvRes.emptyDataFailed || [],
    computeFailed: computeFailed,
    failed: combinedFailed,
    fetchedCount: ohlcvRes.fetchedCount,
    timings: timings
  };
  if (errCode) resObj.error = errCode;
  if (statusWriteErr) resObj.statusWriteError = statusWriteErr;
  return resObj;
}

/**
 * 2-5 設定每交易日 15 點技術體檢觸發器（屬上線閘門動作，未經使用者同意不得自動執行）
 * - Apps Script 的 atHour(h) 會在 h:00 到 h+1:00 之間隨機執行
 */
function setupDiagnosisTriggers() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === "runDailyTechnicalDiagnosis") ScriptApp.deleteTrigger(t);
  });
  // Apps Script 的 atHour(h) 會在 h:00 到 h+1:00 之間隨機執行
  ScriptApp.newTrigger("runDailyTechnicalDiagnosis")
    .timeBased()
    .atHour(15)
    .everyDays(1)
    .inTimezone("Asia/Taipei")
    .create();
  Logger.log("已設定每日 15 點（15:00–16:00 之間）自動執行 runDailyTechnicalDiagnosis");
}

/**
 * 2-6 純函式：對入出清單已平倉交易進行三立三破訊號回測
 * - 模擬「出現破 2 即出場」與「出現破 3 即出場」，並與實際出場比較
 * - 排除條件：
 *   1. 當沖（買日 = 賣日）
 *   2. 買日之前少於 60 根 K 棒（MA60 暖機不足）
 *   3. 持有區間 (買日, 賣日] 在資料中沒有任何 K 棒（無資料 / 早於資料範圍）
 * - 同時列出 4 組參數組合差異：
 *   1. A_MA20 (定義 A 結構口徑 + MA20，現行預設)
 *   2. A_MA10 (定義 A 結構口徑 + MA10)
 *   3. B_MA20 (定義 B K棒三日轉折 + MA20)
 *   4. B_MA10 (定義 B K棒三日轉折 + MA10)
 * - 只產出報告物件，絕不自動修改 CONFIG.SIGNAL
 */
function backtestTradeLots_(lots, ohlcvByCode, baseSignalCfg) {
  var normDate = function(v) {
    if (!v) return "";
    var m = String(v).trim().match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
    return m ? (m[1] + "/" + ("0" + m[2]).slice(-2) + "/" + ("0" + m[3]).slice(-2)) : "";
  };

  var variants = [
    { key: "A_MA20", label: "定義A(結構)+MA20", mode: "A", KEY_MA: 20 },
    { key: "A_MA10", label: "定義A(結構)+MA10", mode: "A", KEY_MA: 10 },
    { key: "B_MA20", label: "定義B(K棒三日)+MA20", mode: "B", KEY_MA: 20 },
    { key: "B_MA10", label: "定義B(K棒三日)+MA10", mode: "B", KEY_MA: 10 }
  ];

  var closedLots = (Array.isArray(lots) ? lots : []).filter(function(l) {
    return l && normDate(l.buy) && normDate(l.sell) && (Number(l.shares) || 0) > 0;
  });

  var minDate = "", maxDate = "";
  Object.keys(ohlcvByCode || {}).forEach(function(c) {
    var b = ohlcvByCode[c];
    if (!Array.isArray(b) || !b.length) return;
    var firstD = String(b[0][0] || "");
    var lastD = String(b[b.length - 1][0] || "");
    if (firstD && (!minDate || firstD < minDate)) minDate = firstD;
    if (lastD && (!maxDate || lastD > maxDate)) maxDate = lastD;
  });
  var dataDateRange = {
    start: minDate,
    end: maxDate,
    label: (minDate && maxDate) ? (minDate + " ~ " + maxDate) : "無資料"
  };

  var excluded = {
    total: 0,
    dayTrade: 0,
    insufficientData: 0,
    noData: 0
  };
  var evaluableLots = [];
  closedLots.forEach(function(lot) {
    var code = String(lot.code || "").trim();
    var buyKey = normDate(lot.buy);
    var sellKey = normDate(lot.sell);
    if (buyKey >= sellKey) {
      excluded.dayTrade++;
      excluded.total++;
      return;
    }
    var bars = (ohlcvByCode && ohlcvByCode[code]) || [];
    var barsBeforeBuy = 0;
    var holdBarsCount = 0;
    for (var bi = 0; bi < bars.length; bi++) {
      var dk = String(bars[bi][0]);
      if (dk < buyKey) barsBeforeBuy++;
      else if (dk > buyKey && dk <= sellKey) holdBarsCount++;
    }
    if (!bars.length || holdBarsCount === 0) {
      excluded.noData++;
      excluded.total++;
      return;
    }
    if (barsBeforeBuy < 60) {
      excluded.insufficientData++;
      excluded.total++;
      return;
    }
    evaluableLots.push(lot);
  });

  var calcSimPnl = function(lot, exitPrice) {
    var shares = Number(lot.shares) || 0;
    var baseCost = Number(lot.settleCost) || Number(lot.cost) || 0;
    var mv = exitPrice * shares;
    var fee = Math.max(20, Math.floor(mv * 0.001425));
    var isEtf = /^00/.test(String(lot.code || "").trim());
    var taxRate = isEtf ? 0.001 : 0.003;
    var netProceeds = mv - fee - Math.floor(mv * taxRate);
    return netProceeds - baseCost;
  };

  var summaryByVariant = {};
  var detailsByVariant = {};

  variants.forEach(function(vCfg) {
    var mergedCfg = Object.assign({}, CONFIG.SIGNAL || {}, baseSignalCfg || {}, {
      mode: vCfg.mode,
      KEY_MA: vCfg.KEY_MA
    });
    var tradeRows = [];
    var totalActualPnl = 0;
    var totalBreak2Pnl = 0, break2Triggered = 0, break2SavedLoss = 0, break2PrematureExit = 0;
    var totalBreak3Pnl = 0, break3Triggered = 0, break3SavedLoss = 0, break3PrematureExit = 0;

    evaluableLots.forEach(function(lot) {
      var code = String(lot.code || "").trim();
      var buyKey = normDate(lot.buy);
      var sellKey = normDate(lot.sell);
      var actualPnl = Number(lot.pnl) || 0;
      var bars = (ohlcvByCode && ohlcvByCode[code]) || [];

      var firstBreak2 = null;
      var firstBreak3 = null;

      for (var i = 0; i < bars.length; i++) {
        var dKey = String(bars[i][0]);
        if (dKey <= buyKey) continue; // 買進當日收盤後隔日起檢查出場訊號
        if (dKey > sellKey) break;
        var subBars = bars.slice(0, i + 1);
        var sig = computeThreeBreakStand_(subBars, mergedCfg);
        if (!sig) continue;
        if (!firstBreak2 && sig.breakCount >= 2) {
          firstBreak2 = { date: dKey, close: Number(bars[i][4]), reason: sig.breakReasons.join("；") };
        }
        if (!firstBreak3 && sig.breakCount >= 3) {
          firstBreak3 = { date: dKey, close: Number(bars[i][4]), reason: sig.breakReasons.join("；") };
        }
        if (firstBreak2 && firstBreak3) break;
      }

      var b2Pnl = (firstBreak2 && firstBreak2.date < sellKey) ? calcSimPnl(lot, firstBreak2.close) : actualPnl;
      var b3Pnl = (firstBreak3 && firstBreak3.date < sellKey) ? calcSimPnl(lot, firstBreak3.close) : actualPnl;

      if (firstBreak2 && firstBreak2.date < sellKey) {
        break2Triggered++;
        if (b2Pnl > actualPnl) break2SavedLoss++;
        else if (b2Pnl < actualPnl) break2PrematureExit++;
      }
      if (firstBreak3 && firstBreak3.date < sellKey) {
        break3Triggered++;
        if (b3Pnl > actualPnl) break3SavedLoss++;
        else if (b3Pnl < actualPnl) break3PrematureExit++;
      }

      totalActualPnl += actualPnl;
      totalBreak2Pnl += b2Pnl;
      totalBreak3Pnl += b3Pnl;

      tradeRows.push({
        code: code,
        buy: buyKey,
        sell: sellKey,
        shares: Number(lot.shares) || 0,
        actualPnl: actualPnl,
        break2Date: firstBreak2 ? firstBreak2.date : "-",
        break2Close: firstBreak2 ? firstBreak2.close : null,
        break2Pnl: b2Pnl,
        break2Diff: b2Pnl - actualPnl,
        break3Date: firstBreak3 ? firstBreak3.date : "-",
        break3Close: firstBreak3 ? firstBreak3.close : null,
        break3Pnl: b3Pnl,
        break3Diff: b3Pnl - actualPnl
      });
    });

    summaryByVariant[vCfg.key] = {
      key: vCfg.key,
      label: vCfg.label,
      mode: vCfg.mode,
      keyMa: vCfg.KEY_MA,
      evaluatedTrades: tradeRows.length,
      excludedTrades: excluded.total,
      excluded: Object.assign({}, excluded),
      totalActualPnl: totalActualPnl,
      break2: {
        triggeredCount: break2Triggered,
        simulatedPnl: totalBreak2Pnl,
        pnlDiff: totalBreak2Pnl - totalActualPnl,
        improvedCount: break2SavedLoss,
        prematureExitCount: break2PrematureExit
      },
      break3: {
        triggeredCount: break3Triggered,
        simulatedPnl: totalBreak3Pnl,
        pnlDiff: totalBreak3Pnl - totalActualPnl,
        improvedCount: break3SavedLoss,
        prematureExitCount: break3PrematureExit
      }
    };
    detailsByVariant[vCfg.key] = tradeRows;
  });

  return {
    totalClosedLots: closedLots.length,
    evaluatedTrades: evaluableLots.length,
    excluded: excluded,
    dataDateRange: dataDateRange,
    variants: summaryByVariant,
    details: detailsByVariant
  };
}

/**
 * 2-6 每日檢視純函式：檢視前一交易日之前發出的三立三破訊號，其後 5 / 10 / 20 日的實際漲跌与是否觸及防守價，
 * 滾動統計誤報率；若破 2 後 10 日內收復比例 > 50% 持續 2 週，產出「參數調整建議」通知物件（絕不自動改 CONFIG.SIGNAL）。
 */
function evaluateSignalFollowup_(ohlcvByCode, signalCfg) {
  var cfg = Object.assign({}, CONFIG.SIGNAL || {}, signalCfg || {});
  var events = [];
  var codes = Object.keys(ohlcvByCode || {}).sort();

  codes.forEach(function(code) {
    var bars = ohlcvByCode[code] || [];
    if (bars.length < 25) return;
    var prevBreak2 = false;
    // 只檢視前一交易日之前 (i <= bars.length - 2) 發出的訊號
    for (var i = 20; i <= bars.length - 2; i++) {
      var sub = bars.slice(0, i + 1);
      var sig = computeThreeBreakStand_(sub, cfg);
      var isBreak2 = Boolean(sig && sig.breakCount >= 2);
      if (isBreak2 && !prevBreak2) {
        var signalClose = Number(bars[i][4]) || 0;
        var defPrice = sig.defensePrice;
        var calcHorizon = function(h) {
          if (i + h >= bars.length) return null;
          var futureClose = Number(bars[i + h][4]) || 0;
          var retPct = signalClose > 0 ? ((futureClose / signalClose - 1) * 100) : 0;
          var minLow = Infinity, maxClose = -Infinity;
          for (var k = i + 1; k <= i + h; k++) {
            var lk = Number(bars[k][3]), ck = Number(bars[k][4]);
            if (lk < minLow) minLow = lk;
            if (ck > maxClose) maxClose = ck;
          }
          var touchedDefense = defPrice !== null ? (minLow <= defPrice) : false;
          var recovered = maxClose > signalClose && futureClose >= signalClose;
          return { retPct: retPct, touchedDefense: touchedDefense, recovered: recovered };
        };
        events.push({
          code: code,
          date: String(bars[i][0]),
          barIdx: i,
          breakCount: sig.breakCount,
          signalClose: signalClose,
          defensePrice: defPrice,
          after5d: calcHorizon(5),
          after10d: calcHorizon(10),
          after20d: calcHorizon(20)
        });
      }
      prevBreak2 = isBreak2;
    }
  });

  // 統計具備 10 日後追蹤結果之破 2 訊號誤報率 (10 日內收復訊號日收盤價視為誤報/被洗出)
  var with10d = events.filter(function(e) { return e.after10d !== null; });
  with10d.sort(function(a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
  var totalFalseAlarms = with10d.filter(function(e) { return e.after10d.recovered; }).length;
  var falseAlarmRate10d = with10d.length > 0 ? (totalFalseAlarms / with10d.length * 100) : 0;

  // R2 (清單 15)：以實際交易日曆切分最近兩個 5 交易日視窗（第 6~10 個已到期交易日 vs 最近第 1~5 個已到期交易日）
  var calSet = {};
  codes.forEach(function(code) {
    var bars = ohlcvByCode[code] || [];
    for (var bi = 0; bi < bars.length; bi++) {
      var dStr = String(bars[bi][0] || "");
      if (dStr) calSet[dStr] = true;
    }
  });
  var allCalDates = Object.keys(calSet).sort();

  var persistentBias = false;
  var week1Stats = { count: 0, falseAlarmRate: null };
  var week2Stats = { count: 0, falseAlarmRate: null };

  if (with10d.length >= 2 && allCalDates.length >= 10) {
    var latestMaturedDate = with10d[with10d.length - 1].date;
    var anchorIdx = allCalDates.indexOf(latestMaturedDate);
    if (anchorIdx < 0) anchorIdx = allCalDates.length - 1;
    var w2Dates = {};
    var w1Dates = {};
    for (var wi = Math.max(0, anchorIdx - 4); wi <= anchorIdx; wi++) {
      w2Dates[allCalDates[wi]] = true;
    }
    var w1End = Math.max(0, anchorIdx - 4) - 1;
    for (var wj = Math.max(0, w1End - 4); wj <= w1End; wj++) {
      w1Dates[allCalDates[wj]] = true;
    }
    var w1 = with10d.filter(function(e) { return Boolean(w1Dates[e.date]); });
    var w2 = with10d.filter(function(e) { return Boolean(w2Dates[e.date]); });
    week1Stats.count = w1.length;
    week2Stats.count = w2.length;
    if (w1.length >= 1 && w2.length >= 1) {
      var r1 = w1.filter(function(e) { return e.after10d.recovered; }).length / w1.length;
      var r2 = w2.filter(function(e) { return e.after10d.recovered; }).length / w2.length;
      week1Stats.falseAlarmRate = r1 * 100;
      week2Stats.falseAlarmRate = r2 * 100;
      if (r1 > 0.5 && r2 > 0.5) persistentBias = true;
    }
  }

  var notificationItem = null;
  if (persistentBias) {
    notificationItem = {
      cat: "待查證",
      code: "",
      name: "",
      title: "【通知】三立三破參數調整建議（破 2 後 10 日內收復率持續偏高）",
      summary: "近兩週滾動檢視共 " + with10d.length + " 筆破 2/破 3 訊號，10 日內收復比例達 " + falseAlarmRate10d.toFixed(1) + "% (> 50%)，建議評估是否調整 CONFIG.SIGNAL（如破線確認天數或量能門檻）；系統未自動修改參數，請使用者決定。",
      value: "誤報率 " + falseAlarmRate10d.toFixed(1) + "%",
      url: "",
      src: "系統每日檢視",
      level: "官方",
      tc: "",
      verify: true
    };
  }

  return {
    totalSignals: events.length,
    evaluated10dCount: with10d.length,
    falseAlarmCount10d: totalFalseAlarms,
    falseAlarmRate10d: falseAlarmRate10d,
    persistentBias: persistentBias,
    notificationItem: notificationItem,
    events: events
  };
}

/**
 * 2-6 將回測結果寫入新工作表「訊號回測」（只產出報告，不自動改參數）
 * - 包含兩個主要表格區塊與資料涵蓋範圍/排除統計列：
 *   1. 四組參數組合回測摘要（含排除筆數與原因分類）
 *   2. 實際涵蓋日期區間（註明早於資料範圍的交易不納入）與排除原因統計
 *   3. 定義 A（結構）+ MA20 逐筆交易核對明細
 */
function runSignalBacktestToSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var lots = [];
  Object.keys(POCKETS).forEach(function(pk) {
    readTradeLots_(pk).forEach(function(l) {
      if (l && l.sell) lots.push(l);
    });
  });
  var codes = [];
  lots.forEach(function(l) { if (l.code && codes.indexOf(l.code) === -1) codes.push(l.code); });
  var ohlcvRes = fetchOhlcvFor_(codes, { maxBars: 360 });
  var bt = backtestTradeLots_(lots, ohlcvRes.ohlcv, CONFIG.SIGNAL);

  var headers = [
    "參數組合", "評估筆數", "實際總損益", "破2觸發筆數", "破2模擬損益",
    "破2損益差額", "破2少賠筆數", "破2早洗出筆數", "破3觸發筆數", "破3模擬損益",
    "破3損益差額", "排除筆數", "排除原因分類(當沖/資料不足/無資料)"
  ];
  var sh = alertGetSheet_(ss, BACKTEST_SHEET_NAME, headers);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight("bold");
  if (sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(sh.getLastColumn(), headers.length)).clearContent();
  }

  var padRow = function(arr) {
    var out = arr.slice(0, headers.length);
    while (out.length < headers.length) out.push("");
    return out;
  };
  var exclText = "當沖:" + bt.excluded.dayTrade + " / 資料不足:" + bt.excluded.insufficientData + " / 無資料:" + bt.excluded.noData;

  var allRows = [];
  Object.keys(bt.variants).forEach(function(k) {
    var v = bt.variants[k];
    allRows.push(padRow([
      v.label,
      v.evaluatedTrades,
      Math.round(v.totalActualPnl),
      v.break2.triggeredCount,
      Math.round(v.break2.simulatedPnl),
      Math.round(v.break2.pnlDiff),
      v.break2.improvedCount,
      v.break2.prematureExitCount,
      v.break3.triggeredCount,
      Math.round(v.break3.simulatedPnl),
      Math.round(v.break3.pnlDiff),
      bt.excluded.total,
      exclText
    ]));
  });

  // 空列 + 實際涵蓋日期區間與排除原因說明
  allRows.push(padRow([]));
  allRows.push(padRow([
    "資料涵蓋日期區間",
    bt.dataDateRange.label,
    "排除規則說明",
    "早於資料範圍(無資料)、買日前K棒<60根(MA60暖機不足)、當沖單皆不納入回測",
    "總平倉筆數",
    bt.totalClosedLots,
    "納入評估筆數",
    bt.evaluatedTrades,
    "排除總筆數",
    bt.excluded.total,
    "當沖:" + bt.excluded.dayTrade,
    "資料不足:" + bt.excluded.insufficientData,
    "無資料:" + bt.excluded.noData
  ]));

  // 空列 + 定義 A (結構) + MA20 逐筆交易核對明細
  allRows.push(padRow([]));
  allRows.push(padRow([
    "代號", "買日", "實際賣日", "股數", "實際損益",
    "破2出場日", "破2出場價", "破2模擬損益", "破2損益差",
    "破3出場日", "破3出場價", "破3模擬損益", "破3損益差"
  ]));
  var detailRows = (bt.details && bt.details.A_MA20) || [];
  detailRows.forEach(function(r) {
    allRows.push(padRow([
      intelStr_(r.code),
      r.buy,
      r.sell,
      r.shares,
      Math.round(r.actualPnl),
      r.break2Date,
      r.break2Close !== null ? r.break2Close : "-",
      Math.round(r.break2Pnl),
      Math.round(r.break2Diff),
      r.break3Date,
      r.break3Close !== null ? r.break3Close : "-",
      Math.round(r.break3Pnl),
      Math.round(r.break3Diff)
    ]));
  });

  if (allRows.length) {
    sh.getRange(2, 1, allRows.length, headers.length).setValues(allRows);
  }
  return bt;
}

/* =====================================================================
 * ★ 階段 3：消息面與題材（3-1 題材對照、3-2 消息原始擷取、3-3 題材情報、3-4 排程介面） ★
 * ===================================================================== */

var THEME_SHEET_NAME = "題材對照";
var THEME_HEADERS = ["代號", "名稱", "市場", "官方產業別", "概念題材", "題材來源", "確認狀態", "更新日", "英文名稱", "英文搜尋詞"];
var THEME_PROGRAM_COL_COUNT = 9; // s30c §1：程式只讀寫與格式化 A:I（第 1~9 欄），J 欄「英文搜尋詞」永遠不碰

var RAW_NEWS_SHEET_NAME = "消息原始";
var RAW_NEWS_HEADERS = ["日期", "代號", "題材", "標題", "連結", "來源名稱", "來源等級", "擷取時間", "語言"];
var RAW_NEWS_KEEP_DAYS = 30;
var S30_EN_NAME_CACHE_KEY = "S30_EN_NAMES_MAP_V1";
var S30_EN_NAME_CACHE_TTL_SEC = 21600; // s30c §3：明確使用 CacheService 上限 21600 秒（6 小時），含負向快取
var S30_EN_MIN_REMAINING_MS = 90000; // s30c §2：開始英文名稱補查與英文任務前，剩餘時間必須 >= 90 秒

var TWSE_COMPANY_BASIC_URL = "https://openapi.twse.com.tw/v1/opendata/t187ap03_L";
var TPEX_COMPANY_BASIC_URL = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O";
var TWSE_MATERIAL_INFO_URL = "https://openapi.twse.com.tw/v1/opendata/t187ap04_L";
var TPEX_MATERIAL_INFO_URL = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap04_O";

// 證交所 / 櫃買中心公開資訊觀測站官方產業別代號對照表
var TW_OFFICIAL_INDUSTRY_MAP = {
  "01": "水泥工業", "02": "食品工業", "03": "塑膠工業", "04": "紡織纖維",
  "05": "電機機械", "06": "電器電纜", "07": "化學生技醫療", "08": "玻璃陶瓷",
  "09": "造紙工業", "10": "鋼鐵工業", "11": "橡膠工業", "12": "汽車工業",
  "13": "電子工業", "14": "建材營造業", "15": "航運業", "16": "觀光餐旅",
  "17": "金融保險業", "18": "貿易百貨業", "19": "綜合", "20": "其他業",
  "21": "化學工業", "22": "生技醫療業", "23": "油電燃氣業", "24": "半導體業",
  "25": "電腦及週邊設備業", "26": "光電業", "27": "通信網路業", "28": "電子零組件業",
  "29": "電子通路業", "30": "資訊服務業", "31": "其他電子業", "32": "文化創意業",
  "33": "農業科技業", "34": "電子商務", "35": "綠能環保", "36": "數位雲端",
  "37": "運動休閒", "38": "居家生活", "80": "管理股票", "91": "存託憑證"
};

/**
 * 3-1 純函式：將官方產業別代號（如 "24"）轉為中文產業名稱（如 "半導體業"）
 */
function resolveOfficialIndustryName_(rawCodeOrName, stockCode) {
  var s = String(rawCodeOrName === undefined || rawCodeOrName === null ? "" : rawCodeOrName).trim();
  if (!s) {
    return /^00/.test(String(stockCode || "").trim()) ? "ETF" : "";
  }
  var padded = /^\d+$/.test(s) ? ("0" + parseInt(s, 10)).slice(-2) : s;
  if (TW_OFFICIAL_INDUSTRY_MAP[padded]) return TW_OFFICIAL_INDUSTRY_MAP[padded];
  if (TW_OFFICIAL_INDUSTRY_MAP[s]) return TW_OFFICIAL_INDUSTRY_MAP[s];
  return s;
}

/**
 * s30 §1 純函式：正規化英文公司名稱（去掉 Co., Ltd.、Corporation、Inc.、Ltd. 等公司後綴，多餘空白合併）
 */
function normalizeCompanyEnglishName_(rawName) {
  var s = String(rawName === undefined || rawName === null ? "" : rawName)
    .replace(/[\u3000\s]+/g, " ")
    .trim();
  if (!s) return "";
  var suffixRe = /(?:[\s,]+(?:AND\s+SUBSIDIARIES|&\s*SUBSIDIARIES|CO\.,?\s*LTD\.?|COMPANY\s+LIMITED|COMPANY,?\s*LTD\.?|CORPORATION|CORP\.?|INCORPORATED|INC\.?|LIMITED|LTD\.?|CO\.))+[\s,.]*$/i;
  var prev;
  do {
    prev = s;
    s = s.replace(suffixRe, "").trim();
    s = s.replace(/[\s,.]+$/, "").trim();
  } while (s !== prev);
  return s;
}

// s30b §3：常見容易撞名的英文單字公司簡稱清單（集中定義、可擴充；不含 LITE-ON 等連字號專有品牌）
var AMBIGUOUS_ENGLISH_COMPANY_NAMES = [
  "DELTA", "WIN", "ACE", "ELITE", "PRIME", "FIRST", "GREAT", "BEST",
  "TRUE", "REAL", "GOLD", "STAR", "SUN", "KING", "CROWN", "UNION",
  "UNITY", "GLOBAL", "WORLD", "CHINA", "ASIA", "FORTUNE", "VICTORY",
  "CHAMPION", "PIONEER", "LEADER", "MASTER", "GIANT", "TITAN", "ALPHA",
  "BETA", "OMEGA", "APEX", "PEAK", "SUMMIT", "SPARK", "BRIGHT", "LIGHT",
  "CLEAR", "PURE", "FRESH", "GREEN", "BLUE", "ORANGE", "APPLE", "ROSE",
  "LION", "TIGER", "EAGLE", "DRAGON", "PHOENIX", "HOPE", "TRUST", "FAITH",
  "GRACE", "RICH", "LUCKY", "HAPPY", "SMART", "WISE", "SWIFT", "FAST",
  "ACTIVE", "DYNAMIC", "VITAL", "FOCUS", "VISION", "CORE", "LINK", "NET",
  "WAVE", "FLOW", "FORCE", "POWER", "ENERGY", "SOLAR", "WIND", "OCEAN",
  "RIVER", "MOUNTAIN", "ROCK", "STONE", "IRON", "STEEL", "SILVER",
  "CRYSTAL", "DIAMOND", "PEARL", "JADE", "CORAL", "AMBER", "RUBY"
];

/**
 * s30b §3 純函式：判斷英文公司名稱是否容易撞名（建議填寫英文搜尋詞）
 * - 3 個字母以內（正規化後長度 > 0 且 <= 3）
 * - 或屬於常見英文單字清單 AMBIGUOUS_ENGLISH_COMPANY_NAMES
 */
function isAmbiguousEnglishName_(name) {
  var norm = normalizeCompanyEnglishName_(name);
  if (!norm) return false;
  if (norm.length <= 3) return true;
  var upper = norm.toUpperCase();
  return AMBIGUOUS_ENGLISH_COMPANY_NAMES.indexOf(upper) !== -1;
}

function escapeRegExpS30_(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractDoubleQuotedTerms_(str) {
  var s = String(str === undefined || str === null ? "" : str);
  var out = [];
  var re = /"([^"]+)"/g;
  var m;
  while ((m = re.exec(s)) !== null) {
    var t = String(m[1] || "").trim();
    if (t && out.indexOf(t) === -1) out.push(t);
  }
  return out;
}

/**
 * s30b §2 純函式：英文新聞標題比對過濾
 * 標題必須符合下列任一條件才回傳 true：
 *   1. 含有英文名稱，或使用者「英文搜尋詞」中任一個雙引號片語：
 *      - 不分大小寫、字詞邊界比對（例如 TSMC 不比中 TSMCX，但可比中 TSMC's、MediaTek-based）
 *      - 名稱是 3 個字母以內的全大寫縮寫時（例如 AVC、GWC、WIN），改成區分大小寫比對（WIN 不比中 wins 或 Win）
 *   2. 含有股票代號，可以是 2330、2330.TW 或 2330.TWO（字詞邊界比對）
 */
function isEnglishNewsTitleMatch_(title, nameTerms, code) {
  var t = String(title === undefined || title === null ? "" : title);
  if (!t.trim()) return false;

  var terms = [];
  if (Array.isArray(nameTerms)) {
    nameTerms.forEach(function(raw) {
      var s = String(raw === undefined || raw === null ? "" : raw).trim();
      if (!s) return;
      var quoted = extractDoubleQuotedTerms_(s);
      if (quoted.length > 0 && s.indexOf('"') !== -1 && !(s.charAt(0) === '"' && s.charAt(s.length - 1) === '"' && quoted.length === 1)) {
        quoted.forEach(function(q) { if (terms.indexOf(q) === -1) terms.push(q); });
      } else {
        var cleaned = s.replace(/^"+|"+$/g, "").trim();
        if (cleaned && terms.indexOf(cleaned) === -1) terms.push(cleaned);
      }
    });
  } else if (typeof nameTerms === "string" && nameTerms.trim()) {
    var rawStr = nameTerms.trim();
    var quotedFromStr = extractDoubleQuotedTerms_(rawStr);
    if (quotedFromStr.length > 0 && rawStr.indexOf('"') !== -1 && !(rawStr.charAt(0) === '"' && rawStr.charAt(rawStr.length - 1) === '"' && quotedFromStr.length === 1)) {
      terms = quotedFromStr;
    } else {
      var singleCleaned = rawStr.replace(/^"+|"+$/g, "").trim();
      if (singleCleaned) terms.push(singleCleaned);
    }
  }

  for (var i = 0; i < terms.length; i++) {
    var term = terms[i];
    if (!term) continue;
    var isShortAllCaps = /^[A-Z]{1,3}$/.test(term);
    var escapedTerm = escapeRegExpS30_(term).replace(/\s+/g, "\\s+");
    var reFlags = isShortAllCaps ? "" : "i";
    var termRe = new RegExp("(?:^|[^A-Za-z0-9])" + escapedTerm + "(?![A-Za-z0-9])", reFlags);
    if (termRe.test(t)) return true;
  }

  var normCode = normalizeCode_(code || "");
  if (normCode) {
    var escCode = escapeRegExpS30_(normCode);
    var codeRe = new RegExp("(?:^|[^A-Za-z0-9])" + escCode + "(?:\\.TWO?(?![A-Za-z0-9])|(?![.A-Za-z0-9]))", "i");
    if (codeRe.test(t)) return true;
  }

  return false;
}

/**
 * 3-1 & s30 §1 純函式：解析證交所 (t187ap03_L) 與櫃買 (mopsfin_t187ap03_O) 全市場公司基本資料 OpenAPI
 * - 證交所英文簡稱欄位為「英文簡稱」；櫃買英文簡稱欄位為「Symbol」
 * @return {Object} { [code]: { code, name, fullName, market, officialIndustryCode, officialIndustry, englishName } }
 */
function parseOfficialCompanyBasic_(twseJson, tpexJson) {
  var map = {};
  (Array.isArray(twseJson) ? twseJson : []).forEach(function(r) {
    if (!r || typeof r !== "object") return;
    var code = normalizeCode_(r["公司代號"] || r.CompanyCode || "");
    if (!code) return;
    var indCode = String(r["產業別"] || "").trim();
    var rawEn = String(r["英文簡稱"] || r.EnglishAbbreviation || r.Symbol || "").trim();
    map[code] = {
      code: code,
      name: String(r["公司簡稱"] || r["公司名稱"] || "").trim(),
      fullName: String(r["公司名稱"] || "").trim(),
      market: "上市",
      officialIndustryCode: indCode,
      officialIndustry: resolveOfficialIndustryName_(indCode, code),
      englishName: normalizeCompanyEnglishName_(rawEn)
    };
  });
  (Array.isArray(tpexJson) ? tpexJson : []).forEach(function(r) {
    if (!r || typeof r !== "object") return;
    var code = normalizeCode_(r["SecuritiesCompanyCode"] || r["公司代號"] || "");
    if (!code) return;
    var indCode = String(r["SecuritiesIndustryCode"] || r["產業別"] || "").trim();
    var rawEn = String(r["Symbol"] || r["英文簡稱"] || r.EnglishAbbreviation || "").trim();
    map[code] = {
      code: code,
      name: String(r["CompanyAbbreviation"] || r["CompanyName"] || r["公司簡稱"] || "").trim(),
      fullName: String(r["CompanyName"] || r["公司名稱"] || "").trim(),
      market: "上櫃",
      officialIndustryCode: indCode,
      officialIndustry: resolveOfficialIndustryName_(indCode, code),
      englishName: normalizeCompanyEnglishName_(rawEn)
    };
  });
  return map;
}

/**
 * 3-1 純函式：切分概念題材字串（支援「、」「，」「,」「/」「;」）
 */
function splitConceptThemes_(str) {
  var s = String(str || "").trim();
  if (!s) return [];
  var out = [], seen = {};
  s.split(/[、,，/;；]+/).forEach(function(part) {
    var t = part.trim();
    if (t && !seen[t]) {
      seen[t] = true;
      out.push(t);
    }
  });
  return out;
}

/**
 * s30d §1 純函式：將 targets 陣列、Set 或代號 map 正規化為 { [code]: true } 物件
 */
function buildActiveTargetCodeSet_(targetsOrCodeSet) {
  var out = {};
  if (!targetsOrCodeSet) return out;
  if (Array.isArray(targetsOrCodeSet) || typeof targetsOrCodeSet.forEach === "function") {
    targetsOrCodeSet.forEach(function(t) {
      var c = normalizeCode_(t && typeof t === "object" ? t.code : t);
      if (c) out[c] = true;
    });
  } else if (typeof targetsOrCodeSet === "object") {
    Object.keys(targetsOrCodeSet).forEach(function(k) {
      if (targetsOrCodeSet[k]) {
        var c = normalizeCode_(k);
        if (c) out[c] = true;
      }
    });
  }
  return out;
}

/**
 * s30d §1 純函式：過濾「題材對照」資料列（或已解析之 items 陣列），只保留屬於目前對象（activeCodeSet）的項目
 * - 若第 0 列為表頭列（「代號」等），原樣保留表頭列以便後續 parseThemeMappingRows_ 處理
 * - 已出清或停用（N）的代號一律排除，不得進入聚合、API、擷取與 AI 上下文
 */
function filterThemeRowsToActiveTargets_(themeRows, activeCodeSet) {
  var arr = Array.isArray(themeRows) ? themeRows : [];
  if (!arr.length) return [];
  var activeMap = buildActiveTargetCodeSet_(activeCodeSet);
  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v).trim();
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };
  var out = [];
  for (var i = 0; i < arr.length; i++) {
    var r = arr[i];
    if (Array.isArray(r)) {
      if (i === 0) {
        var firstCell = String(r[0] || "").trim();
        if (firstCell === "代號" || firstCell === "股號" || firstCell.toLowerCase() === "code") {
          out.push(r);
          continue;
        }
      }
      var c = normalizeCode_(unq(r[0]));
      if (c && activeMap[c]) out.push(r);
    } else if (r && typeof r === "object") {
      var objCode = normalizeCode_(r.code);
      if (objCode && activeMap[objCode]) out.push(r);
    }
  }
  return out;
}

/**
 * 3-1 & s30 §1 & s30d §1 純函式：解析「題材對照」工作表列
 * 欄位：代號、名稱、市場、官方產業別、概念題材、題材來源、確認狀態、更新日、英文名稱、英文搜尋詞
 * 規則：
 * - 若傳入 activeCodeSet，先以 filterThemeRowsToActiveTargets_ 過濾，只保留目前對象
 * - 只有確認狀態 === "已確認" 的概念題材，才納入 confirmedThemes 與題材聚合！
 */
function parseThemeMappingRows_(rows, activeCodeSet) {
  var arr = Array.isArray(rows) ? rows : [];
  if (activeCodeSet !== undefined && activeCodeSet !== null) {
    arr = filterThemeRowsToActiveTargets_(arr, activeCodeSet);
  }
  if (!arr.length) {
    return { items: [], confirmedThemes: [], codeToConfirmedThemes: {}, themeToCodes: {} };
  }
  var startIdx = 0;
  var firstCell = String((arr[0] && arr[0][0]) || "").trim();
  if (firstCell === "代號" || firstCell === "股號" || firstCell.toLowerCase() === "code") {
    startIdx = 1;
  }
  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v).trim();
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };
  var fmtDate = function(v) {
    if (!v) return "";
    if (v instanceof Date) return Utilities.formatDate(v, "Asia/Taipei", "yyyy/MM/dd");
    return unq(v);
  };

  var items = [];
  var confirmedSet = {};
  var confirmedThemes = [];
  var codeToConfirmedThemes = {};
  var themeToCodes = {};

  for (var i = startIdx; i < arr.length; i++) {
    var r = arr[i];
    if (!Array.isArray(r)) continue;
    var code = normalizeCode_(unq(r[0]));
    if (!code) continue;
    var name = unq(r[1]);
    var market = unq(r[2]);
    var officialIndustry = unq(r[3]);
    var conceptRaw = unq(r[4]);
    var themes = splitConceptThemes_(conceptRaw);
    var source = unq(r[5]) || (themes.length ? "AI 建議" : "官方");
    var status = unq(r[6]) === "已確認" ? "已確認" : "待確認";
    var updatedAt = fmtDate(r[7]);
    var englishName = normalizeCompanyEnglishName_(unq(r[8]));
    var englishQuery = unq(r[9]);
    var isConfirmed = (status === "已確認");

    var item = {
      code: code,
      name: name,
      market: market,
      officialIndustry: officialIndustry,
      conceptThemesText: themes.join("、"),
      themes: themes,
      source: source,
      status: status,
      isConfirmed: isConfirmed,
      updatedAt: updatedAt,
      englishName: englishName,
      englishQuery: englishQuery
    };
    items.push(item);

    if (isConfirmed && themes.length) {
      codeToConfirmedThemes[code] = themes.slice();
      themes.forEach(function(th) {
        if (!confirmedSet[th]) {
          confirmedSet[th] = true;
          confirmedThemes.push(th);
        }
        if (!themeToCodes[th]) themeToCodes[th] = [];
        if (themeToCodes[th].indexOf(code) === -1) themeToCodes[th].push(code);
      });
    }
  }

  return {
    items: items,
    confirmedThemes: confirmedThemes,
    codeToConfirmedThemes: codeToConfirmedThemes,
    themeToCodes: themeToCodes
  };
}

/**
 * 3-1 & s30 §1 & s30c §1 純函式：合併既有「題材對照」列、目標個股、官方產業別（含英文名稱）與 AI 概念題材建議
 * 硬性規則：
 * - AI 建議寫入時一律標記為「題材來源 = AI 建議」、「確認狀態 = 待確認」，絕不標成「已確認」！
 * - 若使用者已將該列設為「已確認」或來源為「使用者」，保留使用者的題材與確認狀態，不被 AI 覆蓋。
 * - s30c §1：寫回範圍只到程式負責的 A:I（共 9 欄），J 欄「英文搜尋詞」不讀進寫入陣列、不清空、不寫入、不改格式。
 * - 列與代號對應穩定：既有列（含已不在對象中的舊代號列或空白/重複列）一律留在原位置就地更新 A:I，新代號接在最後面，絕不刪列或重排，確保 J 欄不位移。
 */
function mergeThemeMappingRows_(existingRows, targetStocks, officialMap, aiProposals, todayKey) {
  var arr = Array.isArray(existingRows) ? existingRows : [];
  var startIdx = 0;
  var firstCell = String((arr[0] && arr[0][0]) || "").trim();
  if (firstCell === "代號" || firstCell === "股號" || firstCell.toLowerCase() === "code") {
    startIdx = 1;
  }
  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v).trim();
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };
  var fmtDate = function(v) {
    if (!v) return "";
    if (v instanceof Date) return Utilities.formatDate(v, "Asia/Taipei", "yyyy/MM/dd");
    return unq(v);
  };

  var byCode = {};
  var rowSlots = [];

  for (var i = startIdx; i < arr.length; i++) {
    var r = arr[i];
    if (!Array.isArray(r)) {
      rowSlots.push({ type: "raw", cells: ["", "", "", "", "", "", "", "", ""] });
      continue;
    }
    var code = normalizeCode_(unq(r[0]));
    if (!code || byCode[code]) {
      var rawCells = [];
      for (var ci = 0; ci < THEME_PROGRAM_COL_COUNT; ci++) {
        rawCells.push(r[ci] === undefined || r[ci] === null ? "" : String(r[ci]));
      }
      rowSlots.push({ type: "raw", cells: rawCells });
      continue;
    }
    var name = unq(r[1]);
    var market = unq(r[2]);
    var officialIndustry = unq(r[3]);
    var conceptRaw = unq(r[4]);
    var themes = splitConceptThemes_(conceptRaw);
    var source = unq(r[5]) || (themes.length ? "AI 建議" : "官方");
    var status = unq(r[6]) === "已確認" ? "已確認" : "待確認";
    var updatedAt = fmtDate(r[7]);
    var englishName = normalizeCompanyEnglishName_(unq(r[8]));
    byCode[code] = {
      code: code,
      name: name,
      market: market,
      officialIndustry: officialIndustry,
      conceptThemesText: themes.join("、"),
      themes: themes,
      source: source,
      status: status,
      isConfirmed: status === "已確認",
      updatedAt: updatedAt,
      englishName: englishName
    };
    rowSlots.push({ type: "code", code: code });
  }

  var allowedTargetCodes = {};
  (Array.isArray(targetStocks) ? targetStocks : []).forEach(function(t) {
    var code = normalizeCode_(t && t.code);
    if (!code) return;
    allowedTargetCodes[code] = true;
    if (!byCode[code]) {
      byCode[code] = {
        code: code,
        name: String((t && t.name) || "").trim(),
        market: String((t && t.market) || "上市").trim(),
        officialIndustry: "",
        conceptThemesText: "",
        themes: [],
        source: "官方",
        status: "待確認",
        isConfirmed: false,
        updatedAt: todayKey || "",
        englishName: ""
      };
      rowSlots.push({ type: "code", code: code });
    } else {
      if (!byCode[code].name && t.name) byCode[code].name = String(t.name).trim();
      if (!byCode[code].market && t.market) byCode[code].market = String(t.market).trim();
    }
  });

  // 轉換 AI 建議為 map：{ [code]: ["題材1", "題材2"] }
  // R2 (清單 9)：AI 建議僅限目標股票（持股 + 啟用觀察清單）或已存在於表內之股票，拒絕任意未知代號寫入
  var hasTargetFilter = Object.keys(allowedTargetCodes).length > 0;
  var canAcceptAiCode = function(c) {
    if (!c) return false;
    if (byCode[c]) return true;
    if (hasTargetFilter) return Boolean(allowedTargetCodes[c]);
    return true;
  };
  var aiMap = {};
  if (Array.isArray(aiProposals)) {
    aiProposals.forEach(function(p) {
      if (!p || typeof p !== "object") return;
      var c = normalizeCode_(p.code);
      if (!canAcceptAiCode(c)) return;
      var thArr = Array.isArray(p.themes) ? p.themes.map(function(x) { return String(x || "").trim(); }).filter(Boolean) : splitConceptThemes_(p.themes || p.conceptThemes);
      if (thArr.length) aiMap[c] = thArr;
    });
  } else if (aiProposals && typeof aiProposals === "object") {
    Object.keys(aiProposals).forEach(function(k) {
      var c = normalizeCode_(k);
      if (!canAcceptAiCode(c)) return;
      var raw = aiProposals[k];
      var thArr = Array.isArray(raw) ? raw.map(function(x) { return String(x || "").trim(); }).filter(Boolean) : splitConceptThemes_(raw);
      if (thArr.length) aiMap[c] = thArr;
    });
  }

  Object.keys(aiMap).forEach(function(c) {
    if (!byCode[c]) {
      byCode[c] = {
        code: c,
        name: "",
        market: "",
        officialIndustry: "",
        conceptThemesText: "",
        themes: [],
        source: "AI 建議",
        status: "待確認",
        isConfirmed: false,
        updatedAt: todayKey || "",
        englishName: ""
      };
      rowSlots.push({ type: "code", code: c });
    }
  });

  var offMap = officialMap || {};
  var outRows = [];

  rowSlots.forEach(function(slot) {
    if (slot.type === "raw") {
      outRows.push(slot.cells.slice(0, THEME_PROGRAM_COL_COUNT));
      return;
    }
    var code = slot.code;
    var rec = byCode[code];
    var off = offMap[code];
    var changed = false;

    if (off) {
      if (off.name && !rec.name) { rec.name = off.name; changed = true; }
      if (off.market && (!rec.market || rec.market === "上市")) { rec.market = off.market; }
      if (off.officialIndustry && rec.officialIndustry !== off.officialIndustry) {
        rec.officialIndustry = off.officialIndustry;
        changed = true;
      }
      var normOffEn = normalizeCompanyEnglishName_(off.englishName || "");
      if (normOffEn && rec.englishName !== normOffEn) {
        rec.englishName = normOffEn;
        changed = true;
      }
    } else if (!rec.officialIndustry && /^00/.test(code)) {
      rec.officialIndustry = "ETF";
      changed = true;
    }

    // 套用 AI 建議：僅在尚未確認 (status !== "已確認") 且來源非「使用者」時寫入，且強制設為「AI 建議 / 待確認」
    if (aiMap[code] && rec.status !== "已確認" && rec.source !== "使用者") {
      var mergedThemes = splitConceptThemes_(rec.themes.concat(aiMap[code]).join("、"));
      var newText = mergedThemes.join("、");
      if (newText !== rec.conceptThemesText || rec.source !== "AI 建議" || rec.status !== "待確認") {
        rec.themes = mergedThemes;
        rec.conceptThemesText = newText;
        rec.source = "AI 建議";
        rec.status = "待確認";
        rec.isConfirmed = false;
        changed = true;
      }
    }

    if (changed || !rec.updatedAt) {
      rec.updatedAt = todayKey || rec.updatedAt || "";
    }

    var safeCode = /^\d+$/.test(code) ? ("'" + code) : intelStr_(code, 16);
    // s30c §1：只輸出程式負責的 A:I 共 9 欄，J 欄永遠不碰
    outRows.push([
      safeCode,
      intelStr_(rec.name, 40),
      intelStr_(rec.market || "上市", 10),
      intelStr_(rec.officialIndustry, 40),
      intelStr_(rec.conceptThemesText, 200),
      intelStr_(rec.source || "官方", 20),
      rec.status === "已確認" ? "已確認" : "待確認",
      intelStr_(rec.updatedAt, 20),
      intelStr_(rec.englishName || "", 80)
    ]);
  });

  return outRows;
}

/**
 * 3-1 建立「題材對照」空白工作表（手動或初始化時呼叫；s30c §1：只對 A:I 設定文字格式，不碰 J 欄）
 */
function setupThemeMappingSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = alertGetSheet_(ss, THEME_SHEET_NAME, THEME_HEADERS);
  sh.getRange("A:I").setNumberFormat("@");
  return sh;
}

/**
 * 3-1 & s30d §1 讀取「題材對照」工作表，並先以目前對象（錢袋 1 + 錢袋 2 持股 + 觀察清單啟用=Y）過濾後再解析
 */
function readThemeMapping_(ss, activeCodeSet) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss ? ss.getSheetByName(THEME_SHEET_NAME) : null;
  if (!sh || sh.getLastRow() < 2) {
    return parseThemeMappingRows_([]);
  }
  var vals = sh.getRange(1, 1, sh.getLastRow(), THEME_HEADERS.length).getValues();
  var codeSet = (activeCodeSet !== undefined && activeCodeSet !== null)
    ? activeCodeSet
    : collectStage2TargetCodes_(ss);
  var filteredVals = filterThemeRowsToActiveTargets_(vals, codeSet);
  return parseThemeMappingRows_(filteredVals, codeSet);
}

/**
 * 3-1 & s30d §1 & s30f §1 組合供前端 API 使用的 themes 結構（只包含目前對象：錢袋 1/2 持股 + 觀察清單啟用=Y；持股優先，絕不將非對象預設成觀察股）
 * @param {Spreadsheet} ss
 * @param {Array} holdingsStocks
 * @param {Array} watchlistItems
 * @param {Array} [preloadedTargets] - 選填，已預載的 collectStage2TargetCodes_ 結果
 */
function buildThemesForApi_(ss, holdingsStocks, watchlistItems, preloadedTargets) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  var holdingsByCode = {};
  var watchByCode = {};

  var hasPreloaded = Array.isArray(preloadedTargets);
  var stage2Targets = hasPreloaded
    ? preloadedTargets
    : (ss ? collectStage2TargetCodes_(ss) : []);
  stage2Targets.forEach(function(t) {
    if (!t || !t.code) return;
    var c = normalizeCode_(t.code);
    if (!c) return;
    if (t.isHolding) {
      holdingsByCode[c] = { code: c, name: String(t.name || "").trim(), role: "持股" };
      if (watchByCode[c]) delete watchByCode[c];
    } else if (t.isWatchlist && !holdingsByCode[c]) {
      watchByCode[c] = { code: c, name: String(t.name || "").trim(), role: "觀察" };
    }
  });

  (Array.isArray(holdingsStocks) ? holdingsStocks : []).forEach(function(s) {
    var c = normalizeCode_(s && s.code);
    if (!c) return;
    if (hasPreloaded) {
      if (holdingsByCode[c] && !holdingsByCode[c].name && s && s.name) {
        holdingsByCode[c].name = String(s.name).trim();
      }
      return;
    }
    var nm = String((s && s.name) || (holdingsByCode[c] && holdingsByCode[c].name) || "").trim();
    holdingsByCode[c] = { code: c, name: nm, role: "持股" };
    if (watchByCode[c]) delete watchByCode[c];
  });

  (Array.isArray(watchlistItems) ? watchlistItems : []).forEach(function(w) {
    if (!w) return;
    if (w.enabled === false || String(w.enabled || "").trim().toUpperCase() === "N") return;
    var c = normalizeCode_(w.code);
    if (!c) return;
    if (hasPreloaded) {
      if (watchByCode[c] && !watchByCode[c].name && w.name) {
        watchByCode[c].name = String(w.name).trim();
      }
      return;
    }
    if (!holdingsByCode[c] && !watchByCode[c]) {
      watchByCode[c] = { code: c, name: String(w.name || "").trim(), role: "觀察" };
    }
  });

  var activeCodeSet = {};
  Object.keys(holdingsByCode).forEach(function(c) { activeCodeSet[c] = true; });
  Object.keys(watchByCode).forEach(function(c) { activeCodeSet[c] = true; });

  var parsed = readThemeMapping_(ss, activeCodeSet);

  var themeStocks = {};
  parsed.confirmedThemes.forEach(function(th) {
    var codes = parsed.themeToCodes[th] || [];
    var peers = [];
    codes.forEach(function(c) {
      if (holdingsByCode[c]) {
        var hPeer = Object.assign({}, holdingsByCode[c]);
        if (!hPeer.name) {
          var hFound = parsed.items.filter(function(x) { return x.code === c; })[0];
          if (hFound && hFound.name) hPeer.name = hFound.name;
        }
        peers.push(hPeer);
      } else if (watchByCode[c]) {
        var wPeer = Object.assign({}, watchByCode[c]);
        if (!wPeer.name) {
          var wFound = parsed.items.filter(function(x) { return x.code === c; })[0];
          if (wFound && wFound.name) wPeer.name = wFound.name;
        }
        peers.push(wPeer);
      }
      // s30d §1：嚴格禁止將不在目前對象中的代號預設成 role: "觀察"
    });
    themeStocks[th] = peers;
  });

  return {
    items: parsed.items,
    confirmedThemes: parsed.confirmedThemes,
    themeStocks: themeStocks,
    codeThemes: parsed.codeToConfirmedThemes
  };
}

var MAX_EXTERNAL_BODY_BYTES = 2 * 1024 * 1024; // R2 (清單 1)：單一外部回應上限 2MB
var RAW_NEWS_INGEST_STATUS_PROP = "RAW_NEWS_INGEST_STATUS";

/**
 * R1-5 & R2 (清單 1)：檢查外部回應大小與 HTTP 200 HTML 擋頁 / 驗證頁
 */
function isHtmlBlockPage_(bodyText, expectFormat) {
  var s = String(bodyText || "").trim();
  if (!s) return false;
  var head = s.slice(0, 600).toLowerCase();
  if (expectFormat === "json") {
    if (head.indexOf("<!doctype html") === 0 || head.indexOf("<html") === 0 || head.indexOf("<head") === 0) return true;
  }
  if (expectFormat === "xml") {
    if (head.indexOf("<!doctype html") === 0 || head.indexOf("<html") === 0) return true;
  }
  if (/cloudflare|just a moment|attention required|security check|captcha|請稍候|驗證碼|異常流量|access denied/i.test(head) &&
      (head.indexOf("<html") !== -1 || head.indexOf("<!doctype") !== -1)) {
    return true;
  }
  return false;
}

function readBoundedResponseText_(res, expectFormat, maxBytes) {
  maxBytes = maxBytes || MAX_EXTERNAL_BODY_BYTES;
  if (!res) return { ok: false, blocked: false, reason: "no_response", text: "" };
  var status = res.getResponseCode();
  if (status === 301 || status === 302 || status === 303 || status === 307 || status === 308 || status === 403 || status === 429) {
    return { ok: false, blocked: true, status: status, reason: "HTTP_" + status, text: "" };
  }
  if (status !== 200) {
    return { ok: false, blocked: false, status: status, reason: "HTTP_" + status, text: "" };
  }
  var text = String(res.getContentText() || "");
  if (text.length > maxBytes) {
    return { ok: false, blocked: false, status: status, reason: "response_too_large", text: "" };
  }
  if (isHtmlBlockPage_(text, expectFormat)) {
    return { ok: false, blocked: true, status: status, reason: "html_block_page", text: "" };
  }
  return { ok: true, blocked: false, status: status, reason: "", text: text };
}

/**
 * R2 (清單 3)：嚴格驗證與正規化 https URL（只接受 https:、有效網域 hostname、無帳密 userinfo、無控制字元與空白、去除 fragment 與常見追蹤參數）
 * 若不合規一律回傳空字串 ""
 */
function validateAndNormalizeHttpsUrl_(rawUrl) {
  var s = String(rawUrl === undefined || rawUrl === null ? "" : rawUrl).trim();
  if (!s || s.length > 500) return "";
  if (/[\u0000-\u0020\u007F]/.test(s)) return "";
  var m = s.match(/^https:\/\/([^/?#]+)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i);
  if (!m) return "";
  var authority = m[1];
  if (authority.indexOf("@") !== -1) return ""; // 禁止 userinfo (user:pass@host)
  var hostPort = authority.split(":");
  if (hostPort.length > 2) return "";
  var host = hostPort[0].toLowerCase();
  var port = hostPort[1] || "";
  if (port && (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)) return "";
  if (port === "443") port = "";
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) {
    return "";
  }
  var labels = host.split(".");
  var tld = labels[labels.length - 1];
  if (!/^[a-z]{2,24}$/.test(tld)) return "";

  var pathname = m[2] || "/";
  var rawQuery = m[3] ? m[3].slice(1) : "";
  var dropParams = {
    utm_source: 1, utm_medium: 1, utm_campaign: 1, utm_term: 1, utm_content: 1,
    fbclid: 1, gclid: 1
  };
  var keptQuery = [];
  if (rawQuery) {
    rawQuery.split("&").forEach(function(pair) {
      if (!pair) return;
      var eqIdx = pair.indexOf("=");
      var k = (eqIdx >= 0 ? pair.slice(0, eqIdx) : pair).toLowerCase();
      if (dropParams[k]) return;
      keptQuery.push(pair);
    });
  }
  var queryPart = keptQuery.length ? ("?" + keptQuery.join("&")) : "";
  return "https://" + host + (port ? (":" + port) : "") + pathname + queryPart;
}

/**
 * R2 (清單 2)：單次掃描 (single-pass) 解碼 XML/HTML 實體與 CDATA，不二次展開 &amp;，並支援數字實體 &#...; / &#x...;
 */
function decodeXmlEntitiesSinglePass_(rawStr) {
  var str = String(rawStr === undefined || rawStr === null ? "" : rawStr).trim();
  if (!str) return "";
  str = str.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  var namedMap = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " "
  };
  return str.replace(/&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|(amp|lt|gt|quot|apos|nbsp));/g, function(full, dec, hex, named) {
    if (named) return namedMap[named] !== undefined ? namedMap[named] : full;
    var codePoint = dec ? parseInt(dec, 10) : parseInt(hex, 16);
    if (!isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10FFFF) return "";
    if (codePoint < 32 && codePoint !== 9 && codePoint !== 10 && codePoint !== 13) return "";
    try {
      return String.fromCodePoint ? String.fromCodePoint(codePoint) : String.fromCharCode(codePoint);
    } catch (e) {
      return "";
    }
  }).trim();
}

/**
 * 3-1 抓取證交所 / 櫃買中心公司基本資料 OpenAPI（全市場各 1 次請求），同步官方產業別至「題材對照」工作表
 * - R1-5：移除自訂 User-Agent、外層加 LockService
 * - R2 (清單 1)：TWSE 與 TPEx 拆開獨立 try/catch + 2MB 大小上限與 HTML 擋頁檢查
 */
function syncOfficialIndustryToThemeSheet(aiProposals) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: "busy" };
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var targets = collectStage2TargetCodes_(ss);

    var twseJson = [], tpexJson = [];
    var fetchStatus = { twse: 0, tpex: 0, fetchedCount: 2, twseStatus: "failed", tpexStatus: "failed" };
    var resps = [];
    try {
      resps = UrlFetchApp.fetchAll([
        { url: TWSE_COMPANY_BASIC_URL, muteHttpExceptions: true, followRedirects: false, headers: { "Accept": "application/json" } },
        { url: TPEX_COMPANY_BASIC_URL, muteHttpExceptions: true, followRedirects: false, headers: { "Accept": "application/json" } }
      ]);
    } catch (eFetch) {
      Logger.log("⚠️ 抓取官方公司基本資料網路請求失敗：" + eFetch.message);
    }

    if (resps[0]) {
      try {
        var rTwse = readBoundedResponseText_(resps[0], "json");
        fetchStatus.twse = rTwse.status || 0;
        if (rTwse.ok) {
          var parsedTwse = JSON.parse(rTwse.text || "[]");
          if (Array.isArray(parsedTwse)) {
            twseJson = parsedTwse;
            fetchStatus.twseStatus = "ok";
          }
        } else {
          fetchStatus.twseStatus = rTwse.blocked ? "blocked" : "failed";
          Logger.log("⚠️ 證交所公司基本資料 OpenAPI 略過 (" + rTwse.reason + ")");
        }
      } catch (eTwse) {
        fetchStatus.twseStatus = "failed";
        Logger.log("⚠️ 證交所公司基本資料解析失敗：" + eTwse.message);
      }
    }

    if (resps[1]) {
      try {
        var rTpex = readBoundedResponseText_(resps[1], "json");
        fetchStatus.tpex = rTpex.status || 0;
        if (rTpex.ok) {
          var parsedTpex = JSON.parse(rTpex.text || "[]");
          if (Array.isArray(parsedTpex)) {
            tpexJson = parsedTpex;
            fetchStatus.tpexStatus = "ok";
          }
        } else {
          fetchStatus.tpexStatus = rTpex.blocked ? "blocked" : "failed";
          Logger.log("⚠️ 櫃買公司基本資料 OpenAPI 略過 (" + rTpex.reason + ")");
        }
      } catch (eTpex) {
        fetchStatus.tpexStatus = "failed";
        Logger.log("⚠️ 櫃買公司基本資料解析失敗：" + eTpex.message);
      }
    }

    var existingRows = [];
    var sh = ss.getSheetByName(THEME_SHEET_NAME);
    if (sh) {
      ensureSheetHeaders_(sh, THEME_HEADERS);
      if (sh.getLastRow() >= 1) {
        // s30c §1：只讀取程式負責的 A:I（第 1~9 欄），J 欄「英文搜尋詞」不讀進寫入陣列
        existingRows = sh.getRange(1, 1, sh.getLastRow(), THEME_PROGRAM_COL_COUNT).getValues();
      }
    }

    var officialMap = parseOfficialCompanyBasic_(twseJson, tpexJson);
    var todayKey = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
    var mergedRows = mergeThemeMappingRows_(existingRows, targets, officialMap, aiProposals || null, todayKey);

    sh = alertGetSheet_(ss, THEME_SHEET_NAME, THEME_HEADERS);
    // s30c §1：只格式化與覆寫 A:I，不呼叫 clearContent、不碰 J 欄
    sh.getRange("A:I").setNumberFormat("@");
    if (mergedRows.length) {
      sh.getRange(2, 1, mergedRows.length, THEME_PROGRAM_COL_COUNT).setValues(mergedRows);
    }
    clearMobileCache_();

    // s30b §3：列出建議填寫「英文搜尋詞」的持股代號與英文名稱（唯讀讀取工作表最新狀態，不寫【通知】、不改工作表）
    var parsedMerged = readThemeMapping_(ss, targets);
    var mergedItemByCode = {};
    (parsedMerged.items || []).forEach(function(it) {
      if (it && it.code) mergedItemByCode[it.code] = it;
    });
    var ambiguousEnglishNames = [];
    (targets || []).forEach(function(t) {
      if (!t || !t.isHolding) return;
      var rec = mergedItemByCode[t.code];
      if (!rec) return;
      if (rec.englishQuery && String(rec.englishQuery).trim()) return;
      if (rec.englishName && isAmbiguousEnglishName_(rec.englishName)) {
        ambiguousEnglishNames.push({
          code: t.code,
          name: rec.name || t.name || "",
          englishName: rec.englishName
        });
      }
    });
    if (ambiguousEnglishNames.length > 0) {
      Logger.log(
        "💡 建議填寫英文搜尋詞（持股英文簡稱 3 字以內或易撞名）：" +
        ambiguousEnglishNames.map(function(x) { return x.code + " " + x.name + "(" + x.englishName + ")"; }).join("、")
      );
    }

    Logger.log("✅ 題材對照同步完成：共 " + mergedRows.length + " 檔");
    return {
      ok: true,
      count: mergedRows.length,
      fetchStatus: fetchStatus,
      ambiguousEnglishNames: ambiguousEnglishNames
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 3-1 & s30c §1 寫入 AI 建議的概念題材（一律強制標記為「AI 建議 / 待確認」，絕不改動「已確認」列，且只覆寫 A:I、永不碰 J 欄）
 */
function suggestConceptThemes(proposals) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: "busy" };
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var targets = collectStage2TargetCodes_(ss);
    var existingRows = [];
    var sh = ss.getSheetByName(THEME_SHEET_NAME);
    if (sh) {
      ensureSheetHeaders_(sh, THEME_HEADERS);
      if (sh.getLastRow() >= 1) {
        // s30c §1：只讀取程式負責的 A:I（第 1~9 欄），J 欄「英文搜尋詞」不讀進寫入陣列
        existingRows = sh.getRange(1, 1, sh.getLastRow(), THEME_PROGRAM_COL_COUNT).getValues();
      }
    }
    var todayKey = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
    var mergedRows = mergeThemeMappingRows_(existingRows, targets, {}, proposals || [], todayKey);

    sh = alertGetSheet_(ss, THEME_SHEET_NAME, THEME_HEADERS);
    // s30c §1：只格式化與覆寫 A:I，不呼叫 clearContent、不碰 J 欄
    sh.getRange("A:I").setNumberFormat("@");
    if (mergedRows.length) {
      sh.getRange(2, 1, mergedRows.length, THEME_PROGRAM_COL_COUNT).setValues(mergedRows);
    }
    clearMobileCache_();
    return { ok: true, count: mergedRows.length };
  } finally {
    lock.releaseLock();
  }
}

/**
 * s30 §1 & §2 純函式：依取用順序決定英文 RSS 查詢字串
 * 取用順序：
 *   1. 題材對照「英文搜尋詞」（非空）：原樣當作查詢，只自動補上 " when:1d"（已含 when: 時不補）
 *   2. 題材對照「英文名稱」（正規化後非空）：套用實測勝出之候選 B 樣式 `"<英文名>" (<代號>.TW OR Taiwan) when:1d`
 *   3. OpenAPI 補查之英文名稱（正規化後非空）：同上套用候選 B 樣式
 *   4. 都沒有時：回傳 query=""、reason="no_english_name"
 */
function buildEnglishNewsRssQuery_(code, themeRec, fallbackEnglishName) {
  var normCode = normalizeCode_(code || "");
  var customQuery = themeRec && typeof themeRec.englishQuery === "string"
    ? themeRec.englishQuery.trim()
    : "";
  if (customQuery) {
    var qCustom = /\bwhen:\S+/i.test(customQuery) ? customQuery : (customQuery + " when:1d");
    var quotedTerms = extractDoubleQuotedTerms_(customQuery);
    return {
      query: qCustom,
      source: "custom_query",
      englishName: "",
      filterTerms: quotedTerms,
      skipTitleFilter: quotedTerms.length === 0,
      reason: ""
    };
  }
  var sheetEnName = themeRec ? normalizeCompanyEnglishName_(themeRec.englishName || "") : "";
  if (sheetEnName) {
    var qSheet = '"' + sheetEnName + '" (' + normCode + '.TW OR Taiwan) when:1d';
    return {
      query: qSheet,
      source: "theme_english_name",
      englishName: sheetEnName,
      filterTerms: [sheetEnName],
      skipTitleFilter: false,
      reason: ""
    };
  }
  var fbEnName = normalizeCompanyEnglishName_(fallbackEnglishName || "");
  if (fbEnName) {
    var qFb = '"' + fbEnName + '" (' + normCode + '.TW OR Taiwan) when:1d';
    return {
      query: qFb,
      source: "openapi_fallback",
      englishName: fbEnName,
      filterTerms: [fbEnName],
      skipTitleFilter: false,
      reason: ""
    };
  }
  return {
    query: "",
    source: "none",
    englishName: "",
    filterTerms: [],
    skipTitleFilter: false,
    reason: "no_english_name"
  };
}

function buildEnglishNewsRssUrl_(query) {
  return "https://news.google.com/rss/search?q=" + encodeURIComponent(String(query || "")) + "&hl=en-US&gl=US&ceid=US:en";
}

/**
 * s30 §1 & s30c §3：當持股在「題材對照」既無英文搜尋詞也無英文名稱時，用證交所/櫃買 OpenAPI 補查
 * - 先讀 CacheService（6 小時 = 21600 秒）
 * - 快取未命中時最多送出 2 個請求（TWSE t187ap03_L + TPEx mopsfin_t187ap03_O）
 * - s30c §3：彙總快取寫入時只保留當次對象的代號（allowedSet），不沿用已不在對象中的舊項目，TTL 明確使用 21600 秒（含負向快取）
 * - 絕不寫回「題材對照」工作表
 */
function resolveMissingEnglishNamesViaOpenApi_(missingCodes, allTargetCodes, canSendFn) {
  var outMap = {};
  var needFetchCodes = [];
  var cache = null;
  try {
    if (typeof CacheService !== "undefined" && CacheService && typeof CacheService.getScriptCache === "function") {
      cache = CacheService.getScriptCache();
    }
  } catch (eC) {
    cache = null;
  }

  var cachedAllMap = {};
  if (cache) {
    try {
      var rawMapStr = cache.get(S30_EN_NAME_CACHE_KEY);
      if (rawMapStr) {
        var parsedMap = JSON.parse(rawMapStr);
        if (parsedMap && typeof parsedMap === "object") {
          cachedAllMap = parsedMap;
        }
      }
    } catch (eReadMap) {}
  }

  (Array.isArray(missingCodes) ? missingCodes : []).forEach(function(c) {
    var code = normalizeCode_(c);
    if (!code) return;
    var rawHit = null;
    if (cachedAllMap && Object.prototype.hasOwnProperty.call(cachedAllMap, code)) {
      rawHit = cachedAllMap[code];
    } else if (cache) {
      try {
        var single = cache.get("S30_EN_NAME_" + code);
        if (single !== null && single !== undefined) rawHit = single;
      } catch (eSingle) {}
    }
    if (rawHit === "__NONE__") {
      outMap[code] = "";
    } else if (typeof rawHit === "string" && rawHit) {
      var hit = normalizeCompanyEnglishName_(rawHit);
      if (hit) outMap[code] = hit;
      else needFetchCodes.push(code);
    } else {
      needFetchCodes.push(code);
    }
  });

  if (needFetchCodes.length === 0) {
    return { map: outMap, fetchedCount: 0, fromCache: true };
  }
  if (typeof canSendFn === "function" && !canSendFn()) {
    return { map: outMap, fetchedCount: 0, fromCache: false, skippedTimeBudget: true };
  }

  var fetchedCount = 0;
  var twseJson = [], tpexJson = [];
  var twseOk = false, tpexOk = false;
  try {
    fetchedCount = 2;
    var resps = UrlFetchApp.fetchAll([
      { url: TWSE_COMPANY_BASIC_URL, muteHttpExceptions: true, followRedirects: false, headers: { "Accept": "application/json" } },
      { url: TPEX_COMPANY_BASIC_URL, muteHttpExceptions: true, followRedirects: false, headers: { "Accept": "application/json" } }
    ]);
    if (resps && resps[0]) {
      try {
        var rTwse = readBoundedResponseText_(resps[0], "json");
        if (rTwse.ok) {
          var pTwse = JSON.parse(rTwse.text || "[]");
          if (Array.isArray(pTwse)) {
            twseJson = pTwse;
            twseOk = true;
          }
        }
      } catch (eT1) {}
    }
    if (resps && resps[1]) {
      try {
        var rTpex = readBoundedResponseText_(resps[1], "json");
        if (rTpex.ok) {
          var pTpex = JSON.parse(rTpex.text || "[]");
          if (Array.isArray(pTpex)) {
            tpexJson = pTpex;
            tpexOk = true;
          }
        }
      } catch (eT2) {}
    }
  } catch (eFetchBasic) {
    Logger.log("⚠️ s30 OpenAPI 補查英文名稱失敗：" + String((eFetchBasic && eFetchBasic.message) || eFetchBasic));
  }

  var parsedBasic = parseOfficialCompanyBasic_(twseJson, tpexJson);
  var allowedSet = {};
  (Array.isArray(allTargetCodes) ? allTargetCodes : []).forEach(function(c) {
    var nc = normalizeCode_(c);
    if (nc) allowedSet[nc] = true;
  });
  needFetchCodes.forEach(function(nc) { allowedSet[nc] = true; });

  // s30c §3：彙總快取只保留當次對象的代號，不沿用已不在對象中的舊項目
  var toCacheMap = {};
  Object.keys(allowedSet).forEach(function(code) {
    if (cachedAllMap && Object.prototype.hasOwnProperty.call(cachedAllMap, code)) {
      toCacheMap[code] = cachedAllMap[code];
    }
    var rec = parsedBasic[code];
    var en = rec && rec.englishName ? normalizeCompanyEnglishName_(rec.englishName) : "";
    if (en) {
      toCacheMap[code] = en;
      outMap[code] = en;
      if (cache) {
        try {
          cache.put("S30_EN_NAME_" + code, en, S30_EN_NAME_CACHE_TTL_SEC);
        } catch (ePutSingle) {}
      }
    } else if (twseOk && tpexOk) {
      toCacheMap[code] = "__NONE__";
      if (cache) {
        try {
          cache.put("S30_EN_NAME_" + code, "__NONE__", S30_EN_NAME_CACHE_TTL_SEC);
        } catch (ePutNone) {}
      }
    }
  });

  if (cache && Object.keys(toCacheMap).length > 0) {
    var mapPayload = JSON.stringify(toCacheMap);
    try {
      cache.put(S30_EN_NAME_CACHE_KEY, mapPayload, S30_EN_NAME_CACHE_TTL_SEC);
    } catch (ePutMap) {}
  }

  return { map: outMap, fetchedCount: fetchedCount, fromCache: false };
}

/**
 * 3-2 純函式：將民國日期字串（如 "1151201" 或 "115/12/01"）轉為西元 "yyyy/MM/dd"
 */
function rocToGregorianDateKey_(rocStr, fallbackDateKey) {
  var s = String(rocStr === undefined || rocStr === null ? "" : rocStr).trim();
  if (!s) return fallbackDateKey || "";
  var m7 = s.match(/^(\d{2,3})(\d{2})(\d{2})$/);
  if (m7) {
    return (+m7[1] + 1911) + "/" + m7[2] + "/" + m7[3];
  }
  var mSlash = s.match(/^(\d{2,3})[./-](\d{1,2})[./-](\d{1,2})$/);
  if (mSlash) {
    return (+mSlash[1] + 1911) + "/" + ("0" + mSlash[2]).slice(-2) + "/" + ("0" + mSlash[3]).slice(-2);
  }
  var mWest = s.match(/^(\d{4})[./-]?(\d{2})[./-]?(\d{2})/);
  if (mWest) {
    return mWest[1] + "/" + mWest[2] + "/" + mWest[3];
  }
  return fallbackDateKey || "";
}

/**
 * 3-2 純函式：解析上市 (t187ap04_L) 與上櫃 (mopsfin_t187ap04_O) 每日重大訊息 OpenAPI
 * - 只保留目標個股 (持股 + 觀察清單)
 * - 注意 TWSE JSON 欄位名稱「主旨 」帶有尾端空白，此處同時相容 "主旨" 與 "主旨 "
 */
function parseMaterialInfoOpenApi_(twseJson, tpexJson, targetCodesMap, fallbackDateKey) {
  var items = [];
  var pickField = function(obj, prefixes) {
    if (!obj || typeof obj !== "object") return "";
    for (var k in obj) {
      if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
      var tk = String(k).trim();
      if (prefixes.indexOf(tk) !== -1) return String(obj[k] || "").trim();
    }
    return "";
  };

  var processRow = function(r, marketLabel) {
    if (!r || typeof r !== "object") return;
    var code = normalizeCode_(pickField(r, ["公司代號", "SecuritiesCompanyCode"]));
    if (!code || (targetCodesMap && !targetCodesMap[code])) return;
    var compName = pickField(r, ["公司名稱", "CompanyName", "公司簡稱"]) || (targetCodesMap && targetCodesMap[code] && targetCodesMap[code].name) || "";
    var rocDate = pickField(r, ["發言日期", "出表日期", "Date"]);
    var timeStr = pickField(r, ["發言時間"]) || "000000";
    var dateKey = rocToGregorianDateKey_(rocDate, fallbackDateKey);
    var subject = pickField(r, ["主旨", "標題"]).replace(/\s+/g, " ").trim();
    if (!subject) return;
    var clause = pickField(r, ["符合條款"]);
    var title = (compName ? ("【" + compName + "(" + code + ") 重訊】") : ("【" + code + " 重訊】")) + subject + (clause ? ("（" + clause + "）") : "");
    var rawUrl = "https://mops.twse.com.tw/mops/web/t05st01?code=" + encodeURIComponent(code) +
      "&date=" + encodeURIComponent(rocDate || dateKey.replace(/\//g, "")) +
      "&time=" + encodeURIComponent(timeStr);
    var normUrl = validateAndNormalizeHttpsUrl_(rawUrl);
    if (!normUrl) return;
    items.push({
      date: dateKey,
      code: code,
      theme: "",
      title: title,
      url: normUrl,
      src: "公開資訊觀測站(" + marketLabel + "重訊)",
      level: "官方",
      lang: "zh"
    });
  };

  (Array.isArray(twseJson) ? twseJson : []).forEach(function(r) { processRow(r, "上市"); });
  (Array.isArray(tpexJson) ? tpexJson : []).forEach(function(r) { processRow(r, "上櫃"); });
  return items;
}

/**
 * 3-2 純函式：解析 Google News RSS XML（第三方新聞來源）
 * - 只擷取標題、連結、日期、來源名稱、來源等級（第三方），不轉載全文
 * - R2 (清單 2 & 3)：拒絕 <!DOCTYPE / <!ENTITY，單次實體解碼（不二次展開 &amp;），URL 經 validateAndNormalizeHttpsUrl_ 嚴格驗證
 */
function parseGoogleNewsRss_(xmlText, meta, maxItems, fallbackDateKey) {
  meta = meta || {};
  maxItems = maxItems || 5;
  var itemLang = String(meta.lang || "").trim().toLowerCase() === "en" ? "en" : "zh";
  var xml = String(xmlText || "");
  if (!xml || xml.length > MAX_EXTERNAL_BODY_BYTES) return [];
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return []; // 拒絕 DTD / 外部實體定義

  var toDateKey = function(pubDateStr) {
    if (!pubDateStr) return fallbackDateKey || "";
    var dt = new Date(pubDateStr);
    if (isNaN(dt.getTime())) return fallbackDateKey || "";
    try {
      return Utilities.formatDate(dt, "Asia/Taipei", "yyyy/MM/dd");
    } catch (e) {
      var y = dt.getUTCFullYear();
      var m = ("0" + (dt.getUTCMonth() + 1)).slice(-2);
      var d = ("0" + dt.getUTCDate()).slice(-2);
      return y + "/" + m + "/" + d;
    }
  };

  var blocks = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
  var out = [];
  for (var i = 0; i < blocks.length && out.length < maxItems; i++) {
    var blk = blocks[i];
    var rawTitle = decodeXmlEntitiesSinglePass_((blk.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || "");
    var rawLink = decodeXmlEntitiesSinglePass_((blk.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || "");
    var pubDate = decodeXmlEntitiesSinglePass_((blk.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || "");
    var source = decodeXmlEntitiesSinglePass_((blk.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1] || "");

    var link = validateAndNormalizeHttpsUrl_(rawLink);
    if (!rawTitle || !link) continue;
    // 移除 Google News 標題尾端重複的「 - 來源名稱」
    if (source && rawTitle.length > source.length + 3 && rawTitle.slice(-(source.length + 3)) === (" - " + source)) {
      rawTitle = rawTitle.slice(0, -(source.length + 3)).trim();
    }
    if (!source) {
      var dashIdx = rawTitle.lastIndexOf(" - ");
      if (dashIdx > 0 && dashIdx > rawTitle.length - 25) {
        source = rawTitle.slice(dashIdx + 3).trim();
        rawTitle = rawTitle.slice(0, dashIdx).trim();
      }
    }

    out.push({
      date: toDateKey(pubDate),
      code: meta.code ? normalizeCode_(meta.code) : "",
      theme: meta.theme ? String(meta.theme).trim() : "",
      title: rawTitle,
      url: link,
      src: source || "Google新聞",
      level: "第三方",
      lang: itemLang
    });
  }
  return out;
}

/**
 * 3-2 & s30 §3 純函式：合併既有「消息原始」資料列與新擷取項目
 * - R2 (清單 3)：既有列與新擷取項目之 URL 一律經 validateAndNormalizeHttpsUrl_ 重新驗證與正規化去重
 * - 只保留最近 30 天 (date >= cutoffDateKey)
 * - 全面經 intelStr_ 防範公式注入
 * - s30 §3：尾端第 9 欄為「語言」（zh / en；既有空白列視為 zh；中英文同連結時保留先寫入的那筆）
 */
function mergeAndDedupeRawNews_(existingRows, newItems, nowStamp, cutoffDateKey) {
  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v).trim();
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };
  var fmtDate = function(v) {
    if (!v) return "";
    if (v instanceof Date) return Utilities.formatDate(v, "Asia/Taipei", "yyyy/MM/dd");
    return unq(v).replace(/-/g, "/");
  };

  var byUrl = {};
  var order = [];

  var arr = Array.isArray(existingRows) ? existingRows : [];
  var startIdx = 0;
  if (arr.length && (String(arr[0][0] || "").trim() === "日期" || String(arr[0][4] || "").trim() === "連結")) {
    startIdx = 1;
  }

  for (var i = startIdx; i < arr.length; i++) {
    var r = arr[i];
    if (!Array.isArray(r)) continue;
    var dKey = fmtDate(r[0]);
    var url = validateAndNormalizeHttpsUrl_(unq(r[4]));
    var existTitle = unq(r[3]);
    if (!url || !existTitle || (cutoffDateKey && dKey && dKey < cutoffDateKey)) continue;
    var existLang = unq(r[8]).toLowerCase() === "en" ? "en" : "zh";
    if (!byUrl[url]) {
      byUrl[url] = {
        date: dKey,
        code: normalizeCode_(unq(r[1])),
        theme: unq(r[2]),
        title: existTitle,
        url: url,
        src: unq(r[5]),
        level: unq(r[6]) === "官方" ? "官方" : "第三方",
        fetchedAt: unq(r[7]),
        lang: existLang
      };
      order.push(url);
    } else {
      var existCode = normalizeCode_(unq(r[1]));
      var existTheme = unq(r[2]);
      if (!byUrl[url].code && existCode) byUrl[url].code = existCode;
      if (!byUrl[url].theme && existTheme) byUrl[url].theme = existTheme;
    }
  }

  var addedCount = 0;
  (Array.isArray(newItems) ? newItems : []).forEach(function(it) {
    if (!it || typeof it !== "object") return;
    var url = validateAndNormalizeHttpsUrl_(it.url);
    var title = String(it.title || "").trim();
    var dKey = fmtDate(it.date);
    if (!url || !title) return;
    if (cutoffDateKey && dKey && dKey < cutoffDateKey) return;

    var code = normalizeCode_(it.code || "");
    var theme = String(it.theme || "").trim();
    var itemLang = String(it.lang || "").trim().toLowerCase() === "en" ? "en" : "zh";
    if (byUrl[url]) {
      // 同一則新聞連結若同時命中個股與題材，補齊空白的代號或題材欄位；語言保留先寫入的那筆
      if (!byUrl[url].code && code) byUrl[url].code = code;
      if (!byUrl[url].theme && theme) byUrl[url].theme = theme;
      return;
    }
    byUrl[url] = {
      date: dKey || (nowStamp ? nowStamp.slice(0, 10) : ""),
      code: code,
      theme: theme,
      title: title,
      url: url,
      src: String(it.src || "").trim(),
      level: it.level === "官方" ? "官方" : "第三方",
      fetchedAt: nowStamp || "",
      lang: itemLang
    };
    order.push(url);
    addedCount++;
  });

  var rowsOut = order.map(function(url) {
    var rec = byUrl[url];
    var safeCode = rec.code ? (/^\d+$/.test(rec.code) ? ("'" + rec.code) : intelStr_(rec.code, 16)) : "";
    return [
      intelStr_(rec.date, 16),
      safeCode,
      intelStr_(rec.theme, 60),
      intelStr_(rec.title, 300),
      intelStr_(rec.url, 500),
      intelStr_(rec.src, 80),
      rec.level === "官方" ? "官方" : "第三方",
      intelStr_(rec.fetchedAt, 24),
      rec.lang === "en" ? "en" : "zh"
    ];
  });

  return {
    rows: rowsOut,
    addedCount: addedCount,
    totalCount: rowsOut.length
  };
}

/**
 * 3-2 建立「消息原始」空白工作表
 */
function setupRawNewsSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = alertGetSheet_(ss, RAW_NEWS_SHEET_NAME, RAW_NEWS_HEADERS);
  sh.getRange("A:I").setNumberFormat("@");
  return sh;
}

/**
 * 3-2 & s30 §3 讀取「消息原始」最近 recentDays 天的資料列（URL 重新驗證並正規化，含 lang 欄位，舊空白列視為 zh）
 */
function readRawNews_(ss, recentDays) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(RAW_NEWS_SHEET_NAME);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, RAW_NEWS_HEADERS.length).getValues();
  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v).trim();
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };
  var cutoff = "";
  if (recentDays && recentDays > 0) {
    cutoff = Utilities.formatDate(new Date(Date.now() - recentDays * 86400000), "Asia/Taipei", "yyyy/MM/dd");
  }
  var out = [];
  var seenUrls = {};
  vals.forEach(function(r) {
    var d = r[0] instanceof Date ? Utilities.formatDate(r[0], "Asia/Taipei", "yyyy/MM/dd") : unq(r[0]);
    if (cutoff && d && d < cutoff) return;
    var title = unq(r[3]);
    var normUrl = validateAndNormalizeHttpsUrl_(unq(r[4]));
    if (!normUrl || !title) return;
    if (seenUrls[normUrl]) return; // s24b §3：清尾失敗留有尾端重複列時，以先出現的新內容為準
    seenUrls[normUrl] = true;
    var langVal = unq(r[8]).toLowerCase() === "en" ? "en" : "zh";
    out.push({
      date: d,
      code: normalizeCode_(unq(r[1])),
      theme: unq(r[2]),
      title: title,
      url: normUrl,
      src: unq(r[5]),
      level: unq(r[6]) === "官方" ? "官方" : "第三方",
      fetchedAt: unq(r[7]),
      lang: langVal
    });
  });
  return out;
}

function readRawNewsIngestStatus_() {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(RAW_NEWS_INGEST_STATUS_PROP);
    if (!raw) return { latest: null, bySession: {} };
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { latest: null, bySession: {} };
    return {
      latest: parsed.latest || null,
      bySession: parsed.bySession || {}
    };
  } catch (e) {
    return { latest: null, bySession: {} };
  }
}

/**
 * G3 (C7)：純函式計算字串之 UTF-8 位元組長度（依字元編碼值計算，支援中文字 3 bytes 與 surrogate pair 4 bytes）
 */
function utf8ByteLength_(str) {
  var s = String(str === undefined || str === null ? "" : str);
  var bytes = 0;
  for (var i = 0; i < s.length; i++) {
    var code = s.charCodeAt(i);
    if (code <= 0x7F) {
      bytes += 1;
    } else if (code <= 0x7FF) {
      bytes += 2;
    } else if (code >= 0xD800 && code <= 0xDBFF) {
      if (i + 1 < s.length) {
        var next = s.charCodeAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) {
          bytes += 4;
          i++;
          continue;
        }
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function getIngestPayloadByteLength_(payload) {
  var calcBytes = utf8ByteLength_(payload);
  if (typeof Utilities !== "undefined" && Utilities && typeof Utilities.newBlob === "function") {
    try {
      var blobBytes = Utilities.newBlob(String(payload || "")).getBytes();
      if (blobBytes && typeof blobBytes.length === "number") {
        return Math.max(calcBytes, blobBytes.length);
      }
    } catch (eB) {}
  }
  return calcBytes;
}

function truncateIngestErrors_(arr, maxItems, maxItemLen) {
  var list = Array.isArray(arr) ? arr : [];
  var limit = maxItems || 12;
  var itemLen = maxItemLen || 100;
  var out = list.slice(0, limit).map(function(x) {
    var s = String(x === undefined || x === null ? "" : x).trim();
    return s.length > itemLen ? (s.slice(0, itemLen) + "...") : s;
  });
  if (list.length > limit) {
    out.push("...(共 " + list.length + " 項錯誤)");
  }
  return out;
}

var RAW_NEWS_INGEST_LEASE_PROP = "RAW_NEWS_INGEST_LEASE";
var RAW_NEWS_LEASE_TTL_MS = 7 * 60 * 1000;
var RSS_BATCH_SIZE = 5;
var RSS_BATCH_PAUSE_MS = 2000;
var RSS_RETRY_WAIT_MS = 60000;
var RSS_RETRY_BATCH_SIZE = 3;
var RSS_RETRY_BATCH_PAUSE_MS = 3000;
var RSS_RETRY_ENTRY_MAX_MS = 120000;
var RSS_SEND_DEADLINE_MS = 240000;

function sanitizeRssLangBucket_(b, includeReasons) {
  if (!b || typeof b !== "object") return undefined;
  var out = {
    requested: Math.max(0, parseInt(b.requested, 10) || 0),
    sent: Math.max(0, parseInt(b.sent, 10) || 0),
    ok: Math.max(0, parseInt(b.ok, 10) || 0),
    failed: Math.max(0, parseInt(b.failed, 10) || 0),
    blocked: Math.max(0, parseInt(b.blocked, 10) || 0),
    timeBudget: Math.max(0, parseInt(b.timeBudget, 10) || 0),
    skipped: Math.max(0, parseInt(b.skipped, 10) || 0)
  };
  if (includeReasons) {
    out.filteredOut = Math.max(0, parseInt(b.filteredOut, 10) || 0);
    out.noNameCount = Math.max(0, parseInt(b.noNameCount, 10) || 0);
    if (b.skippedReason) {
      out.skippedReason = intelStr_(String(b.skippedReason), 40);
    }
    out.skippedReasons = truncateIngestErrors_(b.skippedReasons, 10, 40);
  }
  return out;
}

function sanitizeRssStats_(st) {
  if (!st || typeof st !== "object") return undefined;
  var validRetry = ["ok", "blocked", "skipped_time", "time_budget", "failed", "none"];
  var rr = String(st.retryResult || "none");
  if (validRetry.indexOf(rr) < 0) rr = "none";
  var res = {
    requested: Math.max(0, parseInt(st.requested, 10) || 0),
    ok: Math.max(0, parseInt(st.ok, 10) || 0),
    failed: Math.max(0, parseInt(st.failed, 10) || 0),
    blocked: Math.max(0, parseInt(st.blocked, 10) || 0),
    timeBudget: Math.max(0, parseInt(st.timeBudget, 10) || 0),
    blockedAt: intelStr_(st.blockedAt || "", 60),
    retried: Boolean(st.retried),
    retryResult: rr
  };
  if (st.zh && typeof st.zh === "object") {
    res.zh = sanitizeRssLangBucket_(st.zh, false);
  }
  if (st.en && typeof st.en === "object") {
    res.en = sanitizeRssLangBucket_(st.en, true);
  }
  return res;
}

function getRawNewsLeasePropKey_(sessionKey) {
  var safe = String(sessionKey || "").replace(/[^0-9A-Za-z_\u4e00-\u9fa5]/g, "_");
  return RAW_NEWS_INGEST_LEASE_PROP + "_" + safe;
}

function readRawNewsIngestLease_(props, leasePropKey) {
  try {
    props = props || PropertiesService.getScriptProperties();
    var key = leasePropKey || RAW_NEWS_INGEST_LEASE_PROP;
    var raw = props.getProperty(key);
    if (!raw) return null;
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.runId) return null;
    return {
      runId: String(parsed.runId),
      sessionKey: String(parsed.sessionKey || ""),
      startedAt: Number(parsed.startedAt) || 0,
      expiresAt: Number(parsed.expiresAt) || 0
    };
  } catch (e) {
    return null;
  }
}

function deleteRawNewsLeaseIfMatchLocked_(props, leasePropKey, expectedRunId) {
  if (!expectedRunId || !leasePropKey) return false;
  try {
    props = props || PropertiesService.getScriptProperties();
    var cur = readRawNewsIngestLease_(props, leasePropKey);
    if (!cur || cur.runId !== String(expectedRunId)) {
      return true;
    }
    props.deleteProperty(leasePropKey);
    return true;
  } catch (e) {
    Logger.log("⚠️ deleteRawNewsLeaseIfMatchLocked_ 失敗 (" + leasePropKey + "): " + String((e && e.message) || e));
    return false;
  }
}

function cleanupRawNewsLeaseWithShortLock_(leasePropKey, expectedRunId) {
  if (!expectedRunId || !leasePropKey) return false;
  var lock = null;
  var locked = false;
  try {
    lock = LockService.getScriptLock();
    if (lock && typeof lock.tryLock === "function") {
      locked = Boolean(lock.tryLock(20000));
    }
    if (!locked) {
      Logger.log("⚠️ cleanupRawNewsLeaseWithShortLock_ 無法取得鎖 (runId=" + expectedRunId + ")");
      return false;
    }
    return deleteRawNewsLeaseIfMatchLocked_(null, leasePropKey, expectedRunId);
  } catch (e) {
    Logger.log("⚠️ cleanupRawNewsLeaseWithShortLock_ 異常: " + String((e && e.message) || e));
    return false;
  } finally {
    if (locked && lock && typeof lock.releaseLock === "function") {
      try { lock.releaseLock(); } catch (eRel) {}
    }
  }
}

function buildRawNewsIngestNoticeItem_(record) {
  if (!record || record.status === "ok") return null;
  var s = record.sources || {};
  var safeVal = function(v) {
    return /^(ok|failed|blocked|skipped)$/i.test(String(v || "")) ? String(v) : "unknown";
  };
  var srcSummary = "twseMops=" + safeVal(s.twseMops) + ",tpexMops=" + safeVal(s.tpexMops) + ",rss=" + safeVal(s.rss);
  var retryNote = (record.rssStats && record.rssStats.retried && record.rssStats.retryResult === "blocked" && s.rss === "blocked")
    ? "（已等待 60 秒重試 1 次仍被限流）"
    : "";
  return {
    cat: "待查證",
    code: "",
    name: "",
    title: "【通知】消息原始部分來源異常（" + (record.date || "") + " " + (record.session || "") + "）",
    summary: "本次消息擷取有部分來源未完成或受阻（error_code=ingest_incomplete, " + srcSummary + "）" + retryNote + "，今日摘要已標註「（部分來源）」，本時段狀態記為 partial。",
    value: "部分來源",
    url: "",
    src: "系統排程監控",
    level: "官方",
    tc: "",
    verify: true
  };
}

/**
 * C7 & G3：寫入消息擷取狀態前先以 UTF-8 位元組數控制大小（上限 8000 bytes），超過即截短錯誤清單直到 <= 8000 bytes；
 * 若寫入指令碼屬性失敗，記錄日誌並刪除舊狀態，避免把舊狀態誤認為今天的。
 */
function writeRawNewsIngestStatus_(record) {
  if (!record || !record.date || !record.session) return { ok: false, error: "invalid_record" };
  var props = null;
  try {
    props = PropertiesService.getScriptProperties();
  } catch (eP) {
    Logger.log("⚠️ writeRawNewsIngestStatus_ 無法取得 ScriptProperties: " + eP.message);
    return { ok: false, error: String(eP.message || eP) };
  }
  try {
    var cur = readRawNewsIngestStatus_();
    var bySession = {};
    var oldBySession = (cur && cur.bySession) || {};
    Object.keys(oldBySession).forEach(function(k) {
      var v = oldBySession[k];
      if (v && typeof v === "object") {
        var oldCopy = Object.assign({}, v, {
          blockedOrFailed: truncateIngestErrors_(v.blockedOrFailed, 8, 80)
        });
        if (v.rssStats) oldCopy.rssStats = sanitizeRssStats_(v.rssStats);
        bySession[k] = oldCopy;
      }
    });

    var curMaxItems = 12;
    var curMaxLen = 100;
    var safeRecord = Object.assign({}, record, {
      blockedOrFailed: truncateIngestErrors_(record.blockedOrFailed, curMaxItems, curMaxLen)
    });
    if (record.rssStats) {
      safeRecord.rssStats = sanitizeRssStats_(record.rssStats);
    }
    var key = safeRecord.date + "_" + safeRecord.session;
    bySession[key] = safeRecord;

    var keys = Object.keys(bySession).sort();
    if (keys.length > 6) {
      keys.slice(0, keys.length - 6).forEach(function(k) {
        if (k !== key) delete bySession[k];
      });
    }

    var payload = JSON.stringify({ latest: safeRecord, bySession: bySession });
    var byteLen = getIngestPayloadByteLength_(payload);

    // G3：若 UTF-8 位元組數超過 8000 bytes，先逐步縮減舊時段錯誤清單或移除舊時段，再持續截短當次錯誤清單直到 <= 8000 bytes
    var trimKeys = Object.keys(bySession).sort();
    for (var ti = 0; ti < trimKeys.length && byteLen > 8000; ti++) {
      if (trimKeys[ti] !== key) {
        delete bySession[trimKeys[ti]];
        payload = JSON.stringify({ latest: safeRecord, bySession: bySession });
        byteLen = getIngestPayloadByteLength_(payload);
      }
    }
    while (byteLen > 8000 && (curMaxItems > 1 || curMaxLen > 15)) {
      curMaxItems = Math.max(1, Math.floor(curMaxItems / 2));
      curMaxLen = Math.max(15, Math.floor(curMaxLen / 2));
      safeRecord.blockedOrFailed = truncateIngestErrors_(record.blockedOrFailed, curMaxItems, curMaxLen);
      bySession[key] = safeRecord;
      payload = JSON.stringify({ latest: safeRecord, bySession: bySession });
      byteLen = getIngestPayloadByteLength_(payload);
    }
    if (byteLen > 8000) {
      safeRecord.blockedOrFailed = ["...(錯誤過長已截斷)"];
      bySession = {};
      bySession[key] = safeRecord;
      payload = JSON.stringify({ latest: safeRecord, bySession: bySession });
      byteLen = getIngestPayloadByteLength_(payload);
    }

    props.setProperty(RAW_NEWS_INGEST_STATUS_PROP, payload);
    return { ok: true, byteLength: byteLen, length: payload.length, record: safeRecord };
  } catch (e) {
    Logger.log("⚠️ writeRawNewsIngestStatus_ 寫入失敗，刪除舊狀態避免誤判: " + (e && e.message ? e.message : e));
    try { props.deleteProperty(RAW_NEWS_INGEST_STATUS_PROP); } catch (eDel) {}
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/**
 * 3-2 擷取重大訊息與新聞寫入「消息原始」（06 點與 19 點那一小時內排程執行；休市日跳過）
 * - R1-3 & C7：在 PropertiesService 記錄各來源狀態（嚴格區分 ok / failed / blocked / skipped 四種）與實際完成時間戳
 * - R1-5：移除自訂瀏覽器 User-Agent、RSS followRedirects: false、偵測 HTTP 200 HTML 擋頁、外層加 LockService、全失敗時保留舊資料
 * - R2 (清單 1)：TWSE 與 TPEx 獨立 try/catch、單一回應 <= 2MB
 */
function collectRawNewsManual() {
  return collectRawNews(true);
}

function collectRawNewsMorningTrigger() {
  return collectRawNews(false, null, "早盤");
}

function collectRawNewsEveningTrigger() {
  return collectRawNews(false, null, "盤後");
}

function collectRawNews(isManual, nowOverride, scheduledSessionOverride) {
  var startedWallMs = Date.now();
  var now = (nowOverride instanceof Date) ? nowOverride : new Date();
  if (isManual !== true && !isTradingDay_(now)) {
    Logger.log("今日為休市日，跳過消息原始擷取。");
    return { ok: true, skipped: true };
  }

  // C7：狀態所屬的日期與時段依觸發器排程時段（或啟動當下時段）決定；completedAt 則取實際完成時間
  var todayKey = Utilities.formatDate(now, "Asia/Taipei", "yyyy/MM/dd");
  var hhmm = parseInt(Utilities.formatDate(now, "Asia/Taipei", "HHmm"), 10) || 0;
  var sessionLabel = (scheduledSessionOverride === "早盤" || scheduledSessionOverride === "盤後")
    ? scheduledSessionOverride
    : (hhmm < 1400 ? "早盤" : "盤後");
  var sessionKey = todayKey + "_" + sessionLabel;
  var leasePropKey = getRawNewsLeasePropKey_(sessionKey);
  var cutoffKey = Utilities.formatDate(new Date(now.getTime() - RAW_NEWS_KEEP_DAYS * 86400000), "Asia/Taipei", "yyyy/MM/dd");

  var getActualCompletedStamp = function() {
    var elapsedMs = Math.max(0, Date.now() - startedWallMs);
    var finishDt = (nowOverride instanceof Date) ? new Date(now.getTime() + elapsedMs) : new Date();
    return Utilities.formatDate(finishDt, "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
  };

  // =========================================================================
  // A. 開始（短鎖）：檢查並建立 RAW_NEWS_INGEST_LEASE_<sessionKey> 租約
  // =========================================================================
  var lockA = LockService.getScriptLock();
  if (!lockA.tryLock(20000)) {
    Logger.log("collectRawNews：系統忙碌，稍後再試");
    return { ok: false, error: "busy" };
  }

  var runId = "";
  var leaseCleared = false;
  try {
    var propsA = PropertiesService.getScriptProperties();
    // s24c §1：舊的單一屬性 RAW_NEWS_INGEST_LEASE 若存在，開始時順手刪除
    try {
      if (propsA.getProperty(RAW_NEWS_INGEST_LEASE_PROP)) {
        propsA.deleteProperty(RAW_NEWS_INGEST_LEASE_PROP);
      }
    } catch (eLegacyLease) {}

    var curLease = readRawNewsIngestLease_(propsA, leasePropKey);
    var nowMsA = Date.now();
    if (curLease && curLease.sessionKey === sessionKey && curLease.expiresAt > nowMsA) {
      Logger.log("collectRawNews：同一時段 (" + sessionKey + ") 已有未過期擷取租約執行中 (runId=" + curLease.runId + ")，略過本次擷取");
      leaseCleared = true;
      return {
        ok: false,
        skipped: true,
        error: "lease_active",
        sessionKey: sessionKey,
        activeRunId: curLease.runId
      };
    }
    runId = (typeof Utilities !== "undefined" && Utilities && typeof Utilities.getUuid === "function")
      ? String(Utilities.getUuid())
      : ("run_" + nowMsA + "_" + Math.random().toString(36).slice(2, 10));
    var newLease = {
      runId: runId,
      sessionKey: sessionKey,
      startedAt: nowMsA,
      expiresAt: nowMsA + RAW_NEWS_LEASE_TTL_MS
    };
    propsA.setProperty(leasePropKey, JSON.stringify(newLease));
  } catch (eLeaseA) {
    Logger.log("⚠️ collectRawNews 建立擷取租約失敗: " + String((eLeaseA && eLeaseA.message) || eLeaseA));
    return { ok: false, error: "lease_init_failed" };
  } finally {
    lockA.releaseLock();
  }

  var pendingNoticeItem = null;
  var finalReturnResult = null;

  try {
    // =========================================================================
    // B. 抓取（鎖外）：官方重大訊息、RSS 初輪、60 秒冷卻、重試、解析，全部在鎖外執行
    //    此階段不讀寫「消息原始」工作表，也不寫狀態屬性
    // =========================================================================
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var targets = collectStage2TargetCodes_(ss);
    var targetMap = {};
    targets.forEach(function(t) { targetMap[t.code] = t; });

    var themeParsed = readThemeMapping_(ss, targets);
    var confirmedThemes = themeParsed.confirmedThemes || [];
    var themeItemByCode = {};
    (themeParsed.items || []).forEach(function(it) {
      if (it && it.code) themeItemByCode[it.code] = it;
    });

    var collected = [];
    var fetchedCount = 0;
    var blockedOrFailed = [];
    // C7 & s30b §1：每個來源的狀態嚴格分成 ok、failed、blocked、skipped（rssEn 另可為 partial），且英文任務不影響 rss / blockedOrFailed / overallStatus
    var sourceStatus = {
      twseMops: "failed",
      tpexMops: "failed",
      rss: "skipped",
      rssEn: "skipped"
    };

    // 1. 官方每日重大訊息 OpenAPI (上市 + 上櫃全市場各 1 次請求，分別獨立解析容錯)
    var mResps = [];
    if (Math.max(0, Date.now() - startedWallMs) >= RSS_SEND_DEADLINE_MS) {
      blockedOrFailed.push("官方重訊(time_budget)");
    } else {
      try {
        fetchedCount += 2;
        mResps = UrlFetchApp.fetchAll([
          { url: TWSE_MATERIAL_INFO_URL, muteHttpExceptions: true, followRedirects: false, headers: { "Accept": "application/json" } },
          { url: TPEX_MATERIAL_INFO_URL, muteHttpExceptions: true, followRedirects: false, headers: { "Accept": "application/json" } }
        ]);
      } catch (eM) {
        blockedOrFailed.push("官方重訊網路失敗(" + eM.message + ")");
      }
    }

    var twseM = [], tpexM = [];
    if (mResps[0]) {
      try {
        var rTwseM = readBoundedResponseText_(mResps[0], "json");
        if (rTwseM.ok) {
          var pTwse = JSON.parse(rTwseM.text || "[]");
          if (Array.isArray(pTwse)) {
            twseM = pTwse;
            sourceStatus.twseMops = "ok";
          } else {
            sourceStatus.twseMops = "failed";
            blockedOrFailed.push("TWSE重訊(非陣列)");
          }
        } else {
          sourceStatus.twseMops = rTwseM.blocked ? "blocked" : "failed";
          blockedOrFailed.push("TWSE重訊(" + rTwseM.reason + ")");
        }
      } catch (eTwseM) {
        sourceStatus.twseMops = "failed";
        blockedOrFailed.push("TWSE重訊解析失敗(" + eTwseM.message + ")");
      }
    }

    if (mResps[1]) {
      try {
        var rTpexM = readBoundedResponseText_(mResps[1], "json");
        if (rTpexM.ok) {
          var pTpex = JSON.parse(rTpexM.text || "[]");
          if (Array.isArray(pTpex)) {
            tpexM = pTpex;
            sourceStatus.tpexMops = "ok";
          } else {
            sourceStatus.tpexMops = "failed";
            blockedOrFailed.push("TPEx重訊(非陣列)");
          }
        } else {
          sourceStatus.tpexMops = rTpexM.blocked ? "blocked" : "failed";
          blockedOrFailed.push("TPEx重訊(" + rTpexM.reason + ")");
        }
      } catch (eTpexM) {
        sourceStatus.tpexMops = "failed";
        blockedOrFailed.push("TPEx重訊解析失敗(" + eTpexM.message + ")");
      }
    }

    var officialItems = parseMaterialInfoOpenApi_(twseM, tpexM, targetMap, todayKey);
    collected = collected.concat(officialItems);

    // 2. 新聞 RSS 佇列（s30c §2 嚴格執行順序：1. 中文個股任務 -> 2. 題材任務 -> 3. 中文的重試 -> 4. 英文名稱補查 -> 5. 英文任務與英文重試）
    var zhTasks = [];
    targets.forEach(function(t) {
      var q = (t.name ? (t.name + " " + t.code) : t.code) + " when:2d";
      zhTasks.push({
        code: t.code,
        theme: "",
        lang: "zh",
        label: t.code,
        url: "https://news.google.com/rss/search?q=" + encodeURIComponent(q) + "&hl=zh-TW&gl=TW&ceid=TW:zh-Hant",
        finalState: null,
        finalReason: "",
        firstBlocked: false,
        inRetryQueue: false,
        retryBlocked: false,
        wasSent: false
      });
    });
    confirmedThemes.forEach(function(th) {
      var q = th + " 台股 when:2d";
      zhTasks.push({
        code: "",
        theme: th,
        lang: "zh",
        label: "題材:" + th,
        url: "https://news.google.com/rss/search?q=" + encodeURIComponent(q) + "&hl=zh-TW&gl=TW&ceid=TW:zh-Hant",
        finalState: null,
        finalReason: "",
        firstBlocked: false,
        inRetryQueue: false,
        retryBlocked: false,
        wasSent: false
      });
    });

    var rssStats = {
      requested: zhTasks.length,
      ok: 0,
      failed: 0,
      blocked: 0,
      timeBudget: 0,
      blockedAt: "",
      retried: false,
      retryResult: "none",
      zh: {
        requested: zhTasks.length,
        sent: 0,
        ok: 0,
        failed: 0,
        blocked: 0,
        timeBudget: 0,
        skipped: 0
      },
      en: {
        requested: 0,
        sent: 0,
        ok: 0,
        failed: 0,
        blocked: 0,
        timeBudget: 0,
        skipped: 0,
        filteredOut: 0,
        noNameCount: 0,
        skippedReasons: []
      }
    };

    // =========================================================================
    // 步驟 1~3：中文個股任務 + 題材任務 + 中文的重試（與英文完全隔離，優先使用時間預算）
    // =========================================================================
    if (zhTasks.length === 0) {
      sourceStatus.rss = "skipped";
    } else {
      var zhInitialBlocked = false;
      var firstZhBlockedLabelReason = "";
      var unsentZhAfterInitialBlock = [];

      for (var b = 0; b < zhTasks.length && !zhInitialBlocked; b += RSS_BATCH_SIZE) {
        if (Math.max(0, Date.now() - startedWallMs) >= RSS_SEND_DEADLINE_MS) {
          for (var tb0 = b; tb0 < zhTasks.length; tb0++) {
            if (!zhTasks[tb0].finalState) {
              zhTasks[tb0].finalState = "time_budget";
              zhTasks[tb0].finalReason = "time_budget";
            }
          }
          break;
        }
        if (b > 0) {
          Utilities.sleep(RSS_BATCH_PAUSE_MS);
          if (Math.max(0, Date.now() - startedWallMs) >= RSS_SEND_DEADLINE_MS) {
            for (var tb1 = b; tb1 < zhTasks.length; tb1++) {
              if (!zhTasks[tb1].finalState) {
                zhTasks[tb1].finalState = "time_budget";
                zhTasks[tb1].finalReason = "time_budget";
              }
            }
            break;
          }
        }
        var batch = zhTasks.slice(b, b + RSS_BATCH_SIZE);
        batch.forEach(function(tk) { tk.wasSent = true; });
        fetchedCount += batch.length;
        try {
          var rResps = UrlFetchApp.fetchAll(batch.map(function(tk) {
            return {
              url: tk.url,
              muteHttpExceptions: true,
              followRedirects: false,
              headers: { "Accept": "application/rss+xml, text/xml, */*" }
            };
          }));
          var respsArr = Array.isArray(rResps) ? rResps : (rResps ? Array.from(rResps) : []);
          var batchHadBlocked = false;
          for (var ri = 0; ri < batch.length; ri++) {
            var tk = batch[ri];
            if (ri >= respsArr.length || !respsArr[ri]) {
              tk.finalState = "failed";
              tk.finalReason = "no_response";
              continue;
            }
            var rCheck = readBoundedResponseText_(respsArr[ri], "xml");
            if (rCheck.blocked) {
              var bReason = rCheck.reason || "blocked";
              if (!firstZhBlockedLabelReason) {
                firstZhBlockedLabelReason = tk.label + ":" + bReason;
              }
              tk.firstBlocked = true;
              tk.finalState = "blocked";
              tk.finalReason = bReason;
              batchHadBlocked = true;
              continue;
            }
            if (!rCheck.ok) {
              tk.finalState = "failed";
              tk.finalReason = rCheck.reason || "failed";
              continue;
            }
            var parsedRss = parseGoogleNewsRss_(rCheck.text, { code: tk.code, theme: tk.theme, lang: "zh" }, 4, todayKey);
            collected = collected.concat(parsedRss);
            tk.finalState = "ok";
            tk.finalReason = "";
          }
          if (batchHadBlocked) {
            zhInitialBlocked = true;
            unsentZhAfterInitialBlock = zhTasks.slice(b + RSS_BATCH_SIZE);
          }
        } catch (eR) {
          var errMsgInit = String((eR && eR.message) || eR);
          for (var ei = b; ei < zhTasks.length; ei++) {
            if (!zhTasks[ei].finalState) {
              zhTasks[ei].finalState = "failed";
              zhTasks[ei].finalReason = "batch_exception:" + errMsgInit;
            }
          }
          break;
        }
      }

      if (zhInitialBlocked) {
        if (firstZhBlockedLabelReason) {
          rssStats.blockedAt = intelStr_(firstZhBlockedLabelReason, 60);
        }
        var retryZhTasks = [];
        zhTasks.forEach(function(tk) {
          if (tk.finalState === "blocked") {
            tk.inRetryQueue = true;
            retryZhTasks.push(tk);
          }
        });
        unsentZhAfterInitialBlock.forEach(function(tk) {
          if (!tk.inRetryQueue) {
            tk.inRetryQueue = true;
            retryZhTasks.push(tk);
          }
        });

        var elapsedBeforeRetryMs = Math.max(0, Date.now() - startedWallMs);
        // s24b §3：要進入 60 秒冷卻前，若已執行超過 120 秒就不重試，retryResult = "skipped_time"
        if (elapsedBeforeRetryMs >= RSS_RETRY_ENTRY_MAX_MS) {
          rssStats.retried = false;
          rssStats.retryResult = "skipped_time";
          unsentZhAfterInitialBlock.forEach(function(tk) {
            if (!tk.finalState) {
              tk.finalState = "blocked";
              tk.finalReason = "blocked_stopped";
            }
          });
        } else {
          // s24c §2：進入重試前，把所有重試任務的 finalState／finalReason 清空，改成 pending
          retryZhTasks.forEach(function(rtk) {
            rtk.finalState = "pending";
            rtk.finalReason = "";
            rtk.retryBlocked = false;
          });

          Utilities.sleep(RSS_RETRY_WAIT_MS);
          rssStats.retried = true;
          var retryTerminalMode = "";
          var retryExceptionDetail = "";

          for (var rb = 0; rb < retryZhTasks.length; rb += RSS_RETRY_BATCH_SIZE) {
            if (Math.max(0, Date.now() - startedWallMs) >= RSS_SEND_DEADLINE_MS) {
              retryTerminalMode = "time_budget";
              break;
            }
            if (rb > 0) {
              Utilities.sleep(RSS_RETRY_BATCH_PAUSE_MS);
              if (Math.max(0, Date.now() - startedWallMs) >= RSS_SEND_DEADLINE_MS) {
                retryTerminalMode = "time_budget";
                break;
              }
            }

            var rBatch = retryZhTasks.slice(rb, rb + RSS_RETRY_BATCH_SIZE);
            rBatch.forEach(function(tk) { tk.wasSent = true; });
            fetchedCount += rBatch.length;
            try {
              var retryResps = UrlFetchApp.fetchAll(rBatch.map(function(tk) {
                return {
                  url: tk.url,
                  muteHttpExceptions: true,
                  followRedirects: false,
                  headers: { "Accept": "application/rss+xml, text/xml, */*" }
                };
              }));
              var rRespsArr = Array.isArray(retryResps) ? retryResps : (retryResps ? Array.from(retryResps) : []);
              var retryBatchHadBlocked = false;
              // s24b §2：重試批次遇到擋頁時，同批回應全部處理完，不中途 break
              for (var rri = 0; rri < rBatch.length; rri++) {
                var rtk = rBatch[rri];
                if (rri >= rRespsArr.length || !rRespsArr[rri]) {
                  rtk.finalState = "failed";
                  rtk.finalReason = "no_response";
                  continue;
                }
                var rrCheck = readBoundedResponseText_(rRespsArr[rri], "xml");
                if (rrCheck.blocked) {
                  rtk.finalState = "blocked";
                  rtk.finalReason = rrCheck.reason || "blocked";
                  rtk.retryBlocked = true;
                  retryBatchHadBlocked = true;
                  continue;
                }
                if (!rrCheck.ok) {
                  rtk.finalState = "failed";
                  rtk.finalReason = rrCheck.reason || "failed";
                  continue;
                }
                var parsedRetry = parseGoogleNewsRss_(rrCheck.text, { code: rtk.code, theme: rtk.theme, lang: "zh" }, 4, todayKey);
                collected = collected.concat(parsedRetry);
                rtk.finalState = "ok";
                rtk.finalReason = "";
              }
              if (retryBatchHadBlocked) {
                retryTerminalMode = "blocked";
                break;
              }
            } catch (eRetry) {
              retryTerminalMode = "retry_exception";
              retryExceptionDetail = String((eRetry && eRetry.message) || eRetry);
              break;
            }
          }

          // s24c §2：重試結束時，任何仍然是 pending 的任務都要依結束原因明確給最終狀態
          retryZhTasks.forEach(function(rtk) {
            if (rtk.finalState === "pending" || !rtk.finalState) {
              if (retryTerminalMode === "blocked") {
                rtk.finalState = "blocked";
                rtk.finalReason = "blocked_stopped";
              } else if (retryTerminalMode === "time_budget") {
                rtk.finalState = "time_budget";
                rtk.finalReason = "time_budget";
              } else {
                rtk.finalState = "failed";
                rtk.finalReason = retryExceptionDetail ? ("retry_exception:" + retryExceptionDetail) : "retry_exception";
              }
            }
          });

          var retryHasBlocked = retryZhTasks.some(function(tk) { return tk.finalState === "blocked"; });
          var retryHasTimeBudget = retryZhTasks.some(function(tk) { return tk.finalState === "time_budget"; });
          var retryHasFailed = retryZhTasks.some(function(tk) { return tk.finalState === "failed"; });
          if (retryHasBlocked) {
            rssStats.retryResult = "blocked";
          } else if (retryHasTimeBudget) {
            rssStats.retryResult = "time_budget";
          } else if (retryHasFailed) {
            rssStats.retryResult = "failed";
          } else {
            rssStats.retryResult = "ok";
          }
        }
      }

      // 統計中文任務結果並決定 sourceStatus.rss（完全不受後續英文階段影響）
      zhTasks.forEach(function(tk) {
        var st = tk.finalState || "failed";
        var rsn = tk.finalReason || "unknown";
        if (tk.wasSent) {
          rssStats.zh.sent++;
        } else {
          rssStats.zh.skipped++;
        }
        if (st === "ok") {
          rssStats.zh.ok++;
          rssStats.ok++;
        } else if (st === "blocked") {
          rssStats.zh.blocked++;
          rssStats.blocked++;
          if (tk.retryBlocked) {
            blockedOrFailed.push("RSS擋頁/轉址/限流(" + tk.label + ":" + rsn + "，已等待 60 秒重試 1 次仍被限流)");
          } else if (rssStats.retried) {
            blockedOrFailed.push("RSS擋頁/轉址/限流(" + tk.label + ":" + rsn + "，因重試遭限流而未送出)");
          } else {
            blockedOrFailed.push("RSS擋頁/轉址/限流(" + tk.label + ":" + rsn + ")");
          }
        } else if (st === "time_budget") {
          rssStats.zh.timeBudget++;
          rssStats.timeBudget++;
          blockedOrFailed.push("RSS(" + tk.label + ":time_budget)");
        } else {
          rssStats.zh.failed++;
          rssStats.failed++;
          blockedOrFailed.push("RSS(" + tk.label + ":" + rsn + ")");
        }
      });

      if (rssStats.zh.blocked > 0) {
        sourceStatus.rss = "blocked";
      } else if (rssStats.zh.failed > 0 || rssStats.zh.timeBudget > 0 || rssStats.zh.ok === 0) {
        sourceStatus.rss = "failed";
      } else {
        sourceStatus.rss = "ok";
      }
    }

    // =========================================================================
    // 步驟 4~5（僅早盤）：英文名稱補查 -> 英文任務 -> 英文的重試
    // s30c §2：開始英文補查與英文任務前，剩餘時間必須 >= 90 秒（S30_EN_MIN_REMAINING_MS），否則整段略過
    // =========================================================================
    if (sessionLabel === "早盤") {
      var holdingTargets = targets.filter(function(t) { return Boolean(t && t.isHolding); });
      if (holdingTargets.length === 0) {
        sourceStatus.rssEn = "skipped";
      } else {
        var elapsedBeforeEnMs = Math.max(0, Date.now() - startedWallMs);
        var remainingBeforeEnMs = RSS_SEND_DEADLINE_MS - elapsedBeforeEnMs;
        if (remainingBeforeEnMs < S30_EN_MIN_REMAINING_MS) {
          sourceStatus.rssEn = "skipped";
          rssStats.en.requested = holdingTargets.length;
          rssStats.en.timeBudget = holdingTargets.length;
          rssStats.en.skipped = holdingTargets.length;
          rssStats.en.skippedReason = "time_budget_before_en";
          rssStats.en.skippedReasons.push("time_budget_before_en");
        } else {
          // 步驟 4：英文名稱補查
          var missingEnCodes = [];
          holdingTargets.forEach(function(t) {
            var tr = themeItemByCode[t.code];
            var hasCustom = Boolean(tr && typeof tr.englishQuery === "string" && tr.englishQuery.trim());
            var hasEnName = Boolean(tr && normalizeCompanyEnglishName_(tr.englishName || ""));
            if (!hasCustom && !hasEnName) {
              missingEnCodes.push(t.code);
            }
          });

          var fallbackEnMap = {};
          if (missingEnCodes.length > 0) {
            var allTargetCodeList = targets.map(function(t) { return t.code; });
            var fbRes = resolveMissingEnglishNamesViaOpenApi_(
              missingEnCodes,
              allTargetCodeList,
              function() { return (RSS_SEND_DEADLINE_MS - Math.max(0, Date.now() - startedWallMs)) >= S30_EN_MIN_REMAINING_MS; }
            );
            fallbackEnMap = fbRes.map || {};
            fetchedCount += (fbRes.fetchedCount || 0);
          }

          // s30d §2：英文名稱補查完成後、建立英文 RSS 任務之前，再算一次剩餘時間；不到 90 秒時設 rssEn = "skipped" 與 skippedReason = "time_budget_after_en_lookup"
          var elapsedAfterLookupMs = Math.max(0, Date.now() - startedWallMs);
          var remainingAfterLookupMs = RSS_SEND_DEADLINE_MS - elapsedAfterLookupMs;
          if (remainingAfterLookupMs < S30_EN_MIN_REMAINING_MS) {
            sourceStatus.rssEn = "skipped";
            rssStats.en.requested = holdingTargets.length;
            rssStats.en.timeBudget = holdingTargets.length;
            rssStats.en.skipped = holdingTargets.length;
            rssStats.en.skippedReason = "time_budget_after_en_lookup";
            rssStats.en.skippedReasons.push("time_budget_after_en_lookup");
          } else {
            // 步驟 5：建立並執行英文任務
            var enTasks = [];
            var enSkippedNoNameCount = 0;
            holdingTargets.forEach(function(t) {
              var qInfo = buildEnglishNewsRssQuery_(t.code, themeItemByCode[t.code], fallbackEnMap[t.code]);
              if (qInfo.query) {
                enTasks.push({
                  code: t.code,
                  theme: "",
                  lang: "en",
                  label: "EN:" + t.code,
                  url: buildEnglishNewsRssUrl_(qInfo.query),
                  query: qInfo.query,
                  querySource: qInfo.source,
                  filterTerms: qInfo.filterTerms || [],
                  skipTitleFilter: Boolean(qInfo.skipTitleFilter),
                  finalState: null,
                  finalReason: "",
                  firstBlocked: false,
                  inRetryQueue: false,
                  retryBlocked: false,
                  wasSent: false
                });
              } else {
                enSkippedNoNameCount++;
                rssStats.en.skippedReasons.push(t.code + ":" + (qInfo.reason || "no_english_name"));
              }
            });

            rssStats.en.requested = enTasks.length;
            rssStats.en.skipped = enSkippedNoNameCount;
            rssStats.en.noNameCount = enSkippedNoNameCount;

            if (enTasks.length === 0) {
              sourceStatus.rssEn = "skipped";
            } else {
              var enInitialBlocked = false;
              var unsentEnAfterInitialBlock = [];

              for (var eb = 0; eb < enTasks.length && !enInitialBlocked; eb += RSS_BATCH_SIZE) {
                if (Math.max(0, Date.now() - startedWallMs) >= RSS_SEND_DEADLINE_MS) {
                  for (var etb0 = eb; etb0 < enTasks.length; etb0++) {
                    if (!enTasks[etb0].finalState) {
                      enTasks[etb0].finalState = "time_budget";
                      enTasks[etb0].finalReason = "time_budget";
                    }
                  }
                  break;
                }
                if (eb > 0 || zhTasks.length > 0) {
                  Utilities.sleep(RSS_BATCH_PAUSE_MS);
                  if (Math.max(0, Date.now() - startedWallMs) >= RSS_SEND_DEADLINE_MS) {
                    for (var etb1 = eb; etb1 < enTasks.length; etb1++) {
                      if (!enTasks[etb1].finalState) {
                        enTasks[etb1].finalState = "time_budget";
                        enTasks[etb1].finalReason = "time_budget";
                      }
                    }
                    break;
                  }
                }
                var eBatch = enTasks.slice(eb, eb + RSS_BATCH_SIZE);
                eBatch.forEach(function(tk) { tk.wasSent = true; });
                fetchedCount += eBatch.length;
                try {
                  var eResps = UrlFetchApp.fetchAll(eBatch.map(function(tk) {
                    return {
                      url: tk.url,
                      muteHttpExceptions: true,
                      followRedirects: false,
                      headers: { "Accept": "application/rss+xml, text/xml, */*" }
                    };
                  }));
                  var eRespsArr = Array.isArray(eResps) ? eResps : (eResps ? Array.from(eResps) : []);
                  var eBatchHadBlocked = false;
                  for (var eri = 0; eri < eBatch.length; eri++) {
                    var etk = eBatch[eri];
                    if (eri >= eRespsArr.length || !eRespsArr[eri]) {
                      etk.finalState = "failed";
                      etk.finalReason = "no_response";
                      continue;
                    }
                    var erCheck = readBoundedResponseText_(eRespsArr[eri], "xml");
                    if (erCheck.blocked) {
                      etk.firstBlocked = true;
                      etk.finalState = "blocked";
                      etk.finalReason = erCheck.reason || "blocked";
                      eBatchHadBlocked = true;
                      continue;
                    }
                    if (!erCheck.ok) {
                      etk.finalState = "failed";
                      etk.finalReason = erCheck.reason || "failed";
                      continue;
                    }
                    var parsedEnRss = parseGoogleNewsRss_(erCheck.text, { code: etk.code, theme: etk.theme, lang: "en" }, 10, todayKey);
                    if (!etk.skipTitleFilter) {
                      var beforeFilterLen = parsedEnRss.length;
                      parsedEnRss = parsedEnRss.filter(function(item) {
                        return isEnglishNewsTitleMatch_(item && item.title, etk.filterTerms, etk.code);
                      });
                      rssStats.en.filteredOut += (beforeFilterLen - parsedEnRss.length);
                    }
                    parsedEnRss = parsedEnRss.slice(0, 4);
                    collected = collected.concat(parsedEnRss);
                    etk.finalState = "ok";
                    etk.finalReason = "";
                  }
                  if (eBatchHadBlocked) {
                    enInitialBlocked = true;
                    unsentEnAfterInitialBlock = enTasks.slice(eb + RSS_BATCH_SIZE);
                  }
                } catch (eEnR) {
                  var errMsgEnInit = String((eEnR && eEnR.message) || eEnR);
                  for (var eei = eb; eei < enTasks.length; eei++) {
                    if (!enTasks[eei].finalState) {
                      enTasks[eei].finalState = "failed";
                      enTasks[eei].finalReason = "batch_exception:" + errMsgEnInit;
                    }
                  }
                  break;
                }
              }

              // 英文的重試（s30c §2：英文重試同樣檢查剩餘時間 >= 90 秒且已執行 < 120 秒）
              if (enInitialBlocked) {
                var retryEnTasks = [];
                enTasks.forEach(function(tk) {
                  if (tk.finalState === "blocked") {
                    tk.inRetryQueue = true;
                    retryEnTasks.push(tk);
                  }
                });
                unsentEnAfterInitialBlock.forEach(function(tk) {
                  if (!tk.inRetryQueue) {
                    tk.inRetryQueue = true;
                    retryEnTasks.push(tk);
                  }
                });

                var elapsedBeforeEnRetryMs = Math.max(0, Date.now() - startedWallMs);
                var remainingBeforeEnRetryMs = RSS_SEND_DEADLINE_MS - elapsedBeforeEnRetryMs;
                if (elapsedBeforeEnRetryMs >= RSS_RETRY_ENTRY_MAX_MS || remainingBeforeEnRetryMs < S30_EN_MIN_REMAINING_MS) {
                  unsentEnAfterInitialBlock.forEach(function(tk) {
                    if (!tk.finalState) {
                      tk.finalState = "blocked";
                      tk.finalReason = "blocked_stopped";
                    }
                  });
                } else {
                  retryEnTasks.forEach(function(rtk) {
                    rtk.finalState = "pending";
                    rtk.finalReason = "";
                    rtk.retryBlocked = false;
                  });

                  Utilities.sleep(RSS_RETRY_WAIT_MS);
                  var enRetryTerminalMode = "";
                  var enRetryExceptionDetail = "";

                  for (var erb = 0; erb < retryEnTasks.length; erb += RSS_RETRY_BATCH_SIZE) {
                    if (Math.max(0, Date.now() - startedWallMs) >= RSS_SEND_DEADLINE_MS) {
                      enRetryTerminalMode = "time_budget";
                      break;
                    }
                    if (erb > 0) {
                      Utilities.sleep(RSS_RETRY_BATCH_PAUSE_MS);
                      if (Math.max(0, Date.now() - startedWallMs) >= RSS_SEND_DEADLINE_MS) {
                        enRetryTerminalMode = "time_budget";
                        break;
                      }
                    }

                    var erBatch = retryEnTasks.slice(erb, erb + RSS_RETRY_BATCH_SIZE);
                    erBatch.forEach(function(tk) { tk.wasSent = true; });
                    fetchedCount += erBatch.length;
                    try {
                      var enRetryResps = UrlFetchApp.fetchAll(erBatch.map(function(tk) {
                        return {
                          url: tk.url,
                          muteHttpExceptions: true,
                          followRedirects: false,
                          headers: { "Accept": "application/rss+xml, text/xml, */*" }
                        };
                      }));
                      var erRespsArr = Array.isArray(enRetryResps) ? enRetryResps : (enRetryResps ? Array.from(enRetryResps) : []);
                      var enRetryBatchHadBlocked = false;
                      for (var erri = 0; erri < erBatch.length; erri++) {
                        var ertk = erBatch[erri];
                        if (erri >= erRespsArr.length || !erRespsArr[erri]) {
                          ertk.finalState = "failed";
                          ertk.finalReason = "no_response";
                          continue;
                        }
                        var errCheck = readBoundedResponseText_(erRespsArr[erri], "xml");
                        if (errCheck.blocked) {
                          ertk.finalState = "blocked";
                          ertk.finalReason = errCheck.reason || "blocked";
                          ertk.retryBlocked = true;
                          enRetryBatchHadBlocked = true;
                          continue;
                        }
                        if (!errCheck.ok) {
                          ertk.finalState = "failed";
                          ertk.finalReason = errCheck.reason || "failed";
                          continue;
                        }
                        var parsedEnRetry = parseGoogleNewsRss_(errCheck.text, { code: ertk.code, theme: ertk.theme, lang: "en" }, 10, todayKey);
                        if (!ertk.skipTitleFilter) {
                          var beforeRetryFilterLen = parsedEnRetry.length;
                          parsedEnRetry = parsedEnRetry.filter(function(item) {
                            return isEnglishNewsTitleMatch_(item && item.title, ertk.filterTerms, ertk.code);
                          });
                          rssStats.en.filteredOut += (beforeRetryFilterLen - parsedEnRetry.length);
                        }
                        parsedEnRetry = parsedEnRetry.slice(0, 4);
                        collected = collected.concat(parsedEnRetry);
                        ertk.finalState = "ok";
                        ertk.finalReason = "";
                      }
                      if (enRetryBatchHadBlocked) {
                        enRetryTerminalMode = "blocked";
                        break;
                      }
                    } catch (eEnRetry) {
                      enRetryTerminalMode = "retry_exception";
                      enRetryExceptionDetail = String((eEnRetry && eEnRetry.message) || eEnRetry);
                      break;
                    }
                  }

                  retryEnTasks.forEach(function(rtk) {
                    if (rtk.finalState === "pending" || !rtk.finalState) {
                      if (enRetryTerminalMode === "blocked") {
                        rtk.finalState = "blocked";
                        rtk.finalReason = "blocked_stopped";
                      } else if (enRetryTerminalMode === "time_budget") {
                        rtk.finalState = "time_budget";
                        rtk.finalReason = "time_budget";
                      } else {
                        rtk.finalState = "failed";
                        rtk.finalReason = enRetryExceptionDetail ? ("retry_exception:" + enRetryExceptionDetail) : "retry_exception";
                      }
                    }
                  });
                }
              }

              // 統計英文任務結果（只記在 rssStats.en 與 sourceStatus.rssEn）
              enTasks.forEach(function(tk) {
                var st = tk.finalState || "failed";
                if (tk.wasSent) {
                  rssStats.en.sent++;
                } else {
                  rssStats.en.skipped++;
                }
                if (st === "ok") {
                  rssStats.en.ok++;
                } else if (st === "blocked") {
                  rssStats.en.blocked++;
                } else if (st === "time_budget") {
                  rssStats.en.timeBudget++;
                } else {
                  rssStats.en.failed++;
                }
              });

              if (rssStats.en.blocked > 0) {
                sourceStatus.rssEn = "blocked";
              } else if (rssStats.en.sent === 0 && rssStats.en.timeBudget > 0) {
                sourceStatus.rssEn = "skipped";
              } else if (rssStats.en.ok === enTasks.length) {
                sourceStatus.rssEn = "ok";
              } else if (rssStats.en.ok > 0) {
                sourceStatus.rssEn = "partial";
              } else {
                sourceStatus.rssEn = "failed";
              }
            }
          }
        }
      }
    }

    // C7：兩個官方來源都失敗，或所有實際執行的來源都失敗時，整體狀態為 failed
    var bothOfficialFailed = (sourceStatus.twseMops !== "ok" && sourceStatus.tpexMops !== "ok");
    var executedSources = [sourceStatus.twseMops, sourceStatus.tpexMops];
    if (sourceStatus.rss !== "skipped") executedSources.push(sourceStatus.rss);
    var allExecutedFailed = executedSources.every(function(st) { return st !== "ok"; });
    var allSourcesFailed = bothOfficialFailed || allExecutedFailed;

    var overallStatus = "ok";
    if (allSourcesFailed) overallStatus = "failed";
    else if (blockedOrFailed.length > 0) overallStatus = "partial";

    // =========================================================================
    // C. 提交（短鎖）：重新取得鎖 -> 驗證自己時段租約 runId -> 重讀消息原始、合併、寫表（先覆寫再清尾）、寫狀態 -> 刪除租約並釋放鎖
    // =========================================================================
    var lockC = LockService.getScriptLock();
    if (!lockC.tryLock(20000)) {
      Logger.log("collectRawNews：提交階段系統忙碌，放棄提交");
      return { ok: false, error: "busy" };
    }

    try {
      var propsC = PropertiesService.getScriptProperties();
      var verifyLease = readRawNewsIngestLease_(propsC, leasePropKey);
      if (!verifyLease || verifyLease.runId !== runId) {
        Logger.log("⚠️ collectRawNews：提交時租約 runId 不符或已失效，放棄寫入 (expected=" + runId + ", actual=" + (verifyLease ? verifyLease.runId : "none") + ")");
        leaseCleared = true;
        return { ok: false, error: "lease_mismatch" };
      }

      var existingRows = [];
      var oldDataRowCount = 0;
      var sh = ss.getSheetByName(RAW_NEWS_SHEET_NAME);
      if (sh) {
        ensureSheetHeaders_(sh, RAW_NEWS_HEADERS);
        var lastRowBefore = sh.getLastRow();
        if (lastRowBefore >= 1) {
          existingRows = sh.getRange(1, 1, lastRowBefore, RAW_NEWS_HEADERS.length).getValues();
          oldDataRowCount = Math.max(0, lastRowBefore - 1);
        }
      }

      var completedStamp = getActualCompletedStamp();

      // R1-5 & C7：若全部來源失敗（或兩官方來源皆失敗）且無新資料，保留舊表不清空
      if (allSourcesFailed && collected.length === 0) {
        var failRecord = {
          date: todayKey,
          session: sessionLabel,
          completedAt: completedStamp,
          status: "failed",
          sources: sourceStatus,
          rssStats: rssStats,
          addedCount: 0,
          totalCount: oldDataRowCount,
          blockedOrFailed: truncateIngestErrors_(blockedOrFailed, 12, 100)
        };
        var writeFailRes = writeRawNewsIngestStatus_(failRecord);
        var failSavedRec = writeFailRes.record || failRecord;
        if (sourceStatus.rss === "blocked") {
          pendingNoticeItem = buildRawNewsIngestNoticeItem_(failSavedRec);
        }
        leaseCleared = deleteRawNewsLeaseIfMatchLocked_(propsC, leasePropKey, runId);
        Logger.log("⚠️ 消息原始擷取全部來源失敗，保留舊資料不覆寫：" + blockedOrFailed.join("、"));
        finalReturnResult = {
          ok: false,
          error: "all_sources_failed",
          addedCount: 0,
          totalCount: oldDataRowCount,
          fetchedCount: fetchedCount,
          blockedOrFailed: failRecord.blockedOrFailed,
          ingestStatus: failSavedRec,
          rssStats: failSavedRec.rssStats || rssStats,
          noticeText: pendingNoticeItem ? pendingNoticeItem.summary : "",
          statusSaved: writeFailRes.ok
        };
      } else {
        var merged = mergeAndDedupeRawNews_(existingRows, collected, completedStamp, cutoffKey);

        sh = alertGetSheet_(ss, RAW_NEWS_SHEET_NAME, RAW_NEWS_HEADERS);
        oldDataRowCount = Math.max(0, sh.getLastRow() - 1);
        sh.getRange("A:I").setNumberFormat("@");

        // s24b §3：先用新內容覆寫第 2 列起的範圍，再清除超出新長度的尾端列；不得先 clearContent 再寫入
        try {
          if (merged.rows.length > 0) {
            sh.getRange(2, 1, merged.rows.length, RAW_NEWS_HEADERS.length).setValues(merged.rows);
          }
        } catch (eWrite) {
          var writeErrMsg = String((eWrite && eWrite.message) || eWrite);
          blockedOrFailed.push("消息原始寫入失敗(" + writeErrMsg + ")");
          Logger.log("⚠️ 寫入 消息原始 失敗，保留舊資料不清空: error_type=write_error rows=" + merged.rows.length + " msg=" + writeErrMsg);
          var writeErrRecord = {
            date: todayKey,
            session: sessionLabel,
            completedAt: getActualCompletedStamp(),
            status: "failed",
            sources: sourceStatus,
            rssStats: rssStats,
            addedCount: 0,
            totalCount: oldDataRowCount,
            blockedOrFailed: truncateIngestErrors_(blockedOrFailed, 12, 100)
          };
          var writeErrStatusRes = writeRawNewsIngestStatus_(writeErrRecord);
          leaseCleared = deleteRawNewsLeaseIfMatchLocked_(propsC, leasePropKey, runId);
          return {
            ok: false,
            error: "sheet_write_failed",
            addedCount: 0,
            totalCount: oldDataRowCount,
            fetchedCount: fetchedCount,
            blockedOrFailed: writeErrRecord.blockedOrFailed,
            ingestStatus: writeErrStatusRes.record || writeErrRecord,
            rssStats: (writeErrStatusRes.record && writeErrStatusRes.record.rssStats) || rssStats,
            noticeText: "",
            statusSaved: writeErrStatusRes.ok
          };
        }

        if (oldDataRowCount > merged.rows.length) {
          var extraTailRows = oldDataRowCount - merged.rows.length;
          try {
            sh.getRange(2 + merged.rows.length, 1, extraTailRows, RAW_NEWS_HEADERS.length).clearContent();
          } catch (eTail) {
            Logger.log("⚠️ 清理 消息原始 尾端多餘列失敗: error_type=tail_clear_error rows=" + extraTailRows + " msg=" + String((eTail && eTail.message) || eTail));
          }
        }

        var statusRecord = {
          date: todayKey,
          session: sessionLabel,
          completedAt: getActualCompletedStamp(),
          status: overallStatus,
          sources: sourceStatus,
          rssStats: rssStats,
          addedCount: merged.addedCount,
          totalCount: merged.totalCount,
          blockedOrFailed: truncateIngestErrors_(blockedOrFailed, 12, 100)
        };
        var writeRes = writeRawNewsIngestStatus_(statusRecord);
        var savedRec = writeRes.record || statusRecord;
        if (sourceStatus.rss === "blocked") {
          pendingNoticeItem = buildRawNewsIngestNoticeItem_(savedRec);
        }

        leaseCleared = deleteRawNewsLeaseIfMatchLocked_(propsC, leasePropKey, runId);
        Logger.log("✅ 消息原始擷取完成：新增 " + merged.addedCount + " 筆，目前保留 " + merged.totalCount + " 筆，請求 " + fetchedCount + " 次");
        finalReturnResult = {
          ok: overallStatus !== "failed",
          addedCount: merged.addedCount,
          totalCount: merged.totalCount,
          fetchedCount: fetchedCount,
          blockedOrFailed: statusRecord.blockedOrFailed,
          ingestStatus: savedRec,
          rssStats: savedRec.rssStats || rssStats,
          noticeText: pendingNoticeItem ? pendingNoticeItem.summary : "",
          statusSaved: writeRes.ok
        };
      }
    } finally {
      lockC.releaseLock();
    }

    // s24c §3 & s24d §2：放開提交鎖之後，再用一般方式呼叫 writeIntelPart_ 寫【通知】（它自己會取鎖並觸發 Telegram 掛鉤）；回傳 ok !== true 時也記一行日誌（只記錯誤代碼，不含內容）
    if (pendingNoticeItem) {
      try {
        var noticeWriteRes = writeIntelPart_("通知", todayKey, sessionLabel, [pendingNoticeItem]);
        if (!noticeWriteRes || noticeWriteRes.ok !== true) {
          var safeNoticeErr = String((noticeWriteRes && noticeWriteRes.error) || "unknown").replace(/[^0-9A-Za-z_:-]/g, "_").slice(0, 60);
          Logger.log("⚠️ collectRawNews 寫入【通知】未成功: error=" + safeNoticeErr);
        }
      } catch (eNotice) {
        Logger.log("⚠️ collectRawNews 寫入【通知】失敗: " + String((eNotice && eNotice.message) || eNotice));
      }
    }
    return finalReturnResult;
  } finally {
    if (!leaseCleared && runId) {
      leaseCleared = cleanupRawNewsLeaseWithShortLock_(leasePropKey, runId);
    }
  }
}

/**
 * 3-4 建立每交易日 06 點與 19 點消息原始擷取觸發器（屬上線閘門動作，未獲同意前不執行）
 * Apps Script 的 atHour(h) 會在 h:00–h+1:00 之間隨機執行，所以必須比 07:30／20:30 的 AI 摘要早一整個小時，擷取才保證先完成。
 */
function setupRawNewsTriggers() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    var hFn = t.getHandlerFunction();
    if (hFn === "collectRawNews" || hFn === "collectRawNewsMorningTrigger" || hFn === "collectRawNewsEveningTrigger") {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger("collectRawNewsMorningTrigger")
    .timeBased()
    .atHour(6)
    .everyDays(1)
    .inTimezone("Asia/Taipei")
    .create();
  ScriptApp.newTrigger("collectRawNewsEveningTrigger")
    .timeBased()
    .atHour(19)
    .everyDays(1)
    .inTimezone("Asia/Taipei")
    .create();
  Logger.log("✅ 已設定每日 06 點 (早盤)、19 點 (盤後) 那一小時內自動執行消息原始擷取");
}

/**
 * 3-3 & 3-4 提供給 Antigravity 固定排程 (agy -p) 的最小權限唯讀資料介面
 * - 透過 AI_SUMMARY_TOKEN (或 INTEL_TOKEN / WEBAPP_TOKEN) 授權
 * - R1-4 資料最小化：watchlist 只輸出 { code, name, theme }，移除 entryPrice / reason / note / addedDate / enabled
 * - R1-3 & C5：支援 statusOnly=1 輕量輪詢（只回傳擷取狀態與今日是否為交易日，不計算 followup 與工作表讀取）
 */
function getStage3AiContext_(recentDays, withFollowup, statusOnly) {
  var now = new Date();
  var today = Utilities.formatDate(now, "Asia/Taipei", "yyyy/MM/dd");
  var trading = isTradingDay_(now);
  var ingestStatus = readRawNewsIngestStatus_();
  if (statusOnly) {
    return {
      ok: true,
      statusOnly: true,
      today: today,
      isTradingDay: trading,
      ingestStatus: ingestStatus
    };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var targets = collectStage2TargetCodes_(ss);
  var holdingsCodes = targets.filter(function(t) { return Boolean(t.isHolding); }).map(function(t) {
    return { code: t.code, name: t.name, market: t.market };
  });
  var rawWatchlist = readWatchlist_(ss, true);
  var watchlist = rawWatchlist.map(function(w) {
    return { code: w.code, name: w.name, theme: w.theme };
  });
  var themeData = readThemeMapping_(ss, targets);
  var rawNews = readRawNews_(ss, recentDays || 3);

  var followup = null;
  if (withFollowup) {
    try {
      var codes = targets.map(function(t) { return t.code; });
      var ohlcvRes = fetchOhlcvFor_(codes, { maxBars: 180 });
      followup = evaluateSignalFollowup_(ohlcvRes.ohlcv, CONFIG.SIGNAL);
    } catch (eF) {
      followup = { error: eF.message };
    }
  }

  return {
    ok: true,
    today: today,
    isTradingDay: trading,
    holdingsCodes: holdingsCodes,
    watchlist: watchlist,
    themeMapping: themeData.items,
    confirmedThemes: themeData.confirmedThemes,
    rawNews: rawNews,
    ingestStatus: ingestStatus,
    signalFollowup: followup
  };
}

/* =====================================================================
 * ★ 階段 T (s14b D-T1 ~ D-T7)：Telegram 每日摘要（佇列 + 單一處理者架構） ★
 * ===================================================================== */

var TG_QUEUE_SHEET_NAME = "TG佇列";
var TG_QUEUE_HEADERS = ["id", "日期", "事件鍵", "序號", "內容", "內容雜湊", "狀態", "notBefore", "嘗試次數", "message_id", "更新時間", "已通知", "刪除嘗試次數"];
var DIAG_SNAPSHOT_SHEET_NAME = "體檢快照";
var DIAG_SNAPSHOT_HEADERS = ["日期", "代號", "名稱", "對象類別", "立數", "立級", "破數", "破級", "防守價", "收盤", "成立原因", "寫入時間"];
var DIAG_SNAPSHOT_KEEP_DAYS = 10;
var TG_ENABLED_PROP = "TELEGRAM_ENABLED";
var TG_QUEUE_PENDING_PROP = "TG_QUEUE_PENDING";
var TG_QUEUE_LAST_SCAN_PROP = "TG_QUEUE_LAST_SCAN_MS";
var TG_TOPIC_PROP_PREFIX = "TG_TOPIC_";
var TG_DIAG_SNAPSHOT_PROP = "TG_DIAG_SNAPSHOT";
var TG_DIAG_SENT_PROP_PREFIX = "TG_DIAG_SENT_";
var TG_DIAG_SENT_MAX_BYTES = 8192;
var TG_DIAG_STAND2_SCOPES = ["持股", "觀察"];
var TG_DIAG_BREAK2_SCOPES = ["持股"];
var TG_KEEP_DAYS = 14;
var TG_MAX_MSG_LEN = 4096;
var TG_MAX_BLOCK_LEN = 3500;
var TG_QUEUE_TIME_BUDGET_MS = 20000;
var TG_QUEUE_MIN_REMAINING_MS = 8000;
var TG_QUEUE_MAX_ITEMS_PER_RUN = 5;
var TG_QUEUE_MAX_ITEMS_TRADING = 2;
var TG_SENDING_STALE_MS = 5 * 60 * 1000;
var TG_QUEUE_SCAN_INTERVAL_MS = 30 * 60 * 1000;
var TG_AI_DEDUPE_DAYS = 7;
var TG_REPLACE_PREVIOUS_EVENT_PREFIXES = [
  "diag_defense",
  "diag_keylevels",
  "diag_upgrade",
  "diag_downgrade",
  "diag_stand2",
  "diag_break2",
  "finmind_"
];
var TG_DELETE_MAX_AGE_MS = 47 * 60 * 60 * 1000;
var TG_DELETE_MAX_ATTEMPTS = 3;
var TG_DELETE_MAX_PER_RUN = 20;

/**
 * 階段 T (D-T2 & D-T10)：初始化並隱藏「TG佇列」工作表（屬上線閘門動作，僅在獲授權上線或手動初始化時執行）
 */
function setupTelegramQueueSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var existed = Boolean(ss && ss.getSheetByName(TG_QUEUE_SHEET_NAME));
  var sh = alertGetSheet_(ss, TG_QUEUE_SHEET_NAME, TG_QUEUE_HEADERS);
  sh.getRange("A:M").setNumberFormat("@");
  if (typeof sh.hideSheet === "function") {
    try { sh.hideSheet(); } catch (eHide) {}
  }
  return { ok: true, created: !existed, sheetName: TG_QUEUE_SHEET_NAME, hidden: true };
}
var initTelegramQueueSheet = setupTelegramQueueSheet;

/**
 * s20 §1：初始化並隱藏「體檢快照」工作表（屬上線閘門動作，上線時由 Head 取得使用者同意後執行）
 */
function initDiagSnapshotSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var existed = Boolean(ss && ss.getSheetByName(DIAG_SNAPSHOT_SHEET_NAME));
  var sh = alertGetSheet_(ss, DIAG_SNAPSHOT_SHEET_NAME, DIAG_SNAPSHOT_HEADERS);
  sh.getRange("A:B").setNumberFormat("@");
  sh.getRange("L:L").setNumberFormat("@");
  if (typeof sh.hideSheet === "function") {
    try { sh.hideSheet(); } catch (eHide) {}
  }
  return { ok: true, created: !existed, sheetName: DIAG_SNAPSHOT_SHEET_NAME, hidden: true };
}
var setupDiagSnapshotSheet = initDiagSnapshotSheet;

/**
 * 階段 T (D-T8)：讀取 Telegram 總開關（TELEGRAM_ENABLED 必須嚴格為 "Y"）與指令碼屬性（TELEGRAM_BOT_TOKEN、TELEGRAM_CHAT_ID）
 * - TELEGRAM_ENABLED 未設定或非 "Y" 時回傳 { enabled: false, reason: "telegram_disabled" }
 * - 任一憑證缺失、空白或讀取失敗時回傳 { enabled: false, reason: "telegram_not_configured" }，絕不拋錯
 */
function getTelegramConfig_() {
  try {
    var props = PropertiesService.getScriptProperties();
    if (!props) return { enabled: false, reason: "properties_unavailable", token: "", chatId: "" };
    var enabledSwitch = String(props.getProperty(TG_ENABLED_PROP) || "").trim();
    if (enabledSwitch !== "Y") {
      return { enabled: false, reason: "telegram_disabled", token: "", chatId: "" };
    }
    var token = String(props.getProperty("TELEGRAM_BOT_TOKEN") || "").trim();
    var chatId = String(props.getProperty("TELEGRAM_CHAT_ID") || "").trim();
    if (!token || !chatId) {
      return { enabled: false, reason: "telegram_not_configured", token: "", chatId: "" };
    }
    return { enabled: true, reason: "", token: token, chatId: chatId };
  } catch (eCfg) {
    return { enabled: false, reason: "properties_error", token: "", chatId: "" };
  }
}

/**
 * 階段 T (D-T6)：遮罩字串中之敏感憑證（TELEGRAM_BOT_TOKEN、TELEGRAM_CHAT_ID、群組 ID、其他權杖與 bot URL）
 * - 確保日誌、錯誤訊息與 Web App run 回應絕不洩漏 token 或群組 ID
 */
function redactTelegramSecrets_(text) {
  var s = String(text === undefined || text === null ? "" : text);
  if (!s) return "";
  s = s.replace(/https?:\/\/api\.telegram\.org\/bot[^/\s"'<>]+/gi, "https://api.telegram.org/bot[REDACTED]");
  s = s.replace(/\bbot\d{5,}:[A-Za-z0-9_-]{10,}/g, "bot[REDACTED]");
  s = s.replace(/chat_id=[^&\s"'<>]+/gi, "chat_id=[REDACTED]");
  // D-T6：透過 run 取得 logs 時，一律遮罩超級群組探索紀錄與負數群組 ID
  s = s.replace(/超級群組：[^\r\n]*/g, "超級群組：[REDACTED]");
  s = s.replace(/-100\d{6,}/g, "[REDACTED]");
  try {
    var props = PropertiesService.getScriptProperties();
    if (props) {
      var secretKeys = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "WEBAPP_TOKEN", "INTEL_TOKEN", "AI_SUMMARY_TOKEN", "FINMIND_TOKEN"];
      for (var i = 0; i < secretKeys.length; i++) {
        var val = "";
        try { val = String(props.getProperty(secretKeys[i]) || "").trim(); } catch (eK) { val = ""; }
        if (val && val.length >= 4) {
          s = s.split(val).join("[REDACTED]");
          var encVal = encodeURIComponent(val);
          if (encVal && encVal !== val) {
            s = s.split(encVal).join("[REDACTED]");
          }
        }
      }
    }
  } catch (eP) {}
  return s;
}

/**
 * 階段 T (D-T6)：遞迴遮罩字串、數字、物件的鍵；超過深度上限的部分直接以 "[redacted]" 取代
 */
function redactSensitiveObject_(val, depth) {
  var d = typeof depth === "number" ? depth : 0;
  var MAX_DEPTH = 5;
  if (val === null || val === undefined) return val;
  if (d > MAX_DEPTH) return "[redacted]";
  if (typeof val === "string") return redactTelegramSecrets_(val);
  if (typeof val === "number") {
    if (!isFinite(val)) return val;
    var numStr = String(val);
    if (val <= -100000 || redactTelegramSecrets_(numStr) !== numStr) {
      return "[redacted]";
    }
    return val;
  }
  if (typeof val !== "object") return val;
  if (val instanceof Date) return val;
  if (Array.isArray(val)) {
    return val.map(function(item) { return redactSensitiveObject_(item, d + 1); });
  }
  var out = {};
  var sensitiveKeyRe = /token|secret|chat_?id|authorization|password|credential/i;
  Object.keys(val).forEach(function(k) {
    var safeKey = redactTelegramSecrets_(String(k));
    var childVal = val[k];
    if (sensitiveKeyRe.test(String(k)) && (typeof childVal === "number" || (typeof childVal === "string" && childVal.trim().length > 0))) {
      out[safeKey] = "[redacted]";
    } else {
      out[safeKey] = redactSensitiveObject_(childVal, d + 1);
    }
  });
  return out;
}

/**
 * 階段 T 純函式：HTML 跳脫（所有外部文字：股名、新聞標題、摘要、來源名稱、原因文字、通知內容一律跳脫 & < > " '）
 */
function tgEscapeHtml_(raw) {
  var s = String(raw === undefined || raw === null ? "" : raw);
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * s31 §1-1 純函式：反跳脫 HTML 實體（供從 TG佇列 內容 href="..." 或標題還原原始字串後統一正規化）
 */
function unescapeTelegramHtmlEntities_(raw) {
  return String(raw === undefined || raw === null ? "" : raw)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * s31 §1-1 純函式：AI 摘要連結正規化（與 tgSafeHttpsLink_ 產生 href、TG佇列 href 擷取、消息原始日期對照共用同一正規化函式）
 */
function normalizeTelegramAiUrlKey_(rawUrl) {
  var u = unescapeTelegramHtmlEntities_(rawUrl).replace(/^'/, "").trim();
  if (!u) return "";
  var norm = typeof validateAndNormalizeHttpsUrl_ === "function"
    ? validateAndNormalizeHttpsUrl_(u)
    : (/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(u) ? u : "");
  if (!norm || !/^https:\/\//i.test(norm)) return "";
  return norm;
}

/**
 * s31 §1-1 純函式：無連結項目之標題正規化比對鍵
 */
function normalizeTelegramAiTitleKey_(rawTitle) {
  var t = unescapeTelegramHtmlEntities_(rawTitle).replace(/^'/, "").replace(/\s+/g, " ").trim();
  return t;
}

/**
 * s31c §1 & s31d §1 純函式：計算 AI 摘要項目的同批分組對象鍵（個股代號、theme:<題材名>、或 name:<名稱>），只用於同批去重與組 block，不做反解
 */
function buildTelegramAiGroupKey_(itemOrRow) {
  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v).trim();
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };
  var cat = "", code = "", name = "";
  if (Array.isArray(itemOrRow)) {
    cat = unq(itemOrRow[2]);
    code = normalizeCode_(unq(itemOrRow[3]));
    name = unq(itemOrRow[4]);
  } else if (itemOrRow && typeof itemOrRow === "object") {
    cat = unq(itemOrRow.cat);
    code = normalizeCode_(unq(itemOrRow.code));
    name = unq(itemOrRow.name || itemOrRow.theme);
  }
  var cleanName = name.replace(/\s+/g, " ").trim();
  if (cat === "題材") {
    return "theme:" + (cleanName || "其他題材");
  }
  if (code) {
    return code;
  }
  return "name:" + (cleanName || "其他個股");
}

/**
 * s31c §1 & s31d §1 純函式：產生 AI 摘要組標題 HTML（📌 <b>代號 名稱</b> 或 🏷 <b>題材：名稱</b>，支援「（續）」）
 */
function buildTelegramAiGroupHeaderHtml_(itemOrRow, isContinuation) {
  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v).trim();
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };
  var cat = "", code = "", name = "";
  if (Array.isArray(itemOrRow)) {
    cat = unq(itemOrRow[2]);
    code = normalizeCode_(unq(itemOrRow[3]));
    name = unq(itemOrRow[4]);
  } else if (itemOrRow && typeof itemOrRow === "object") {
    cat = unq(itemOrRow.cat);
    code = normalizeCode_(unq(itemOrRow.code));
    name = unq(itemOrRow.name || itemOrRow.theme);
  }
  var cleanName = name.replace(/\s+/g, " ").trim();
  var suffix = isContinuation ? "（續）" : "";
  if (cat === "題材") {
    var thLabel = (cleanName || "其他題材") + suffix;
    return "🏷 <b>題材：" + tgEscapeHtml_(thLabel) + "</b>";
  }
  if (code) {
    var stLabel = (code + (cleanName ? (" " + cleanName) : "")) + suffix;
    return "📌 <b>" + tgEscapeHtml_(stLabel) + "</b>";
  }
  var noCodeLabel = (cleanName || "其他個股") + suffix;
  return "📌 <b>" + tgEscapeHtml_(noCodeLabel) + "</b>";
}

/**
 * s31 §1-1 & s31d §1 純函式：從 TG佇列「內容」HTML 擷取已發送之連結鍵（url:<正規化連結>）與標題鍵（title:<正規化標題>，供無連結項目使用），不帶對象、不追蹤組標題
 */
function extractTelegramAiSentKeysFromHtml_(html, outSet) {
  var set = (outSet && typeof outSet === "object") ? outSet : {};
  var s = String(html === undefined || html === null ? "" : html);
  if (!s) return set;

  var hrefRe = /href="([^"]+)"/g;
  var mHref;
  while ((mHref = hrefRe.exec(s)) !== null) {
    var normU = normalizeTelegramAiUrlKey_(mHref[1]);
    if (normU) {
      set["url:" + normU] = true;
    }
  }

  var titleRe = /・<b>([\s\S]*?)<\/b>/g;
  var mTitle;
  while ((mTitle = titleRe.exec(s)) !== null) {
    var normT = normalizeTelegramAiTitleKey_(mTitle[1]);
    if (normT) {
      set["title:" + normT] = true;
    }
  }
  return set;
}

/**
 * s31 §2 純函式：判斷事件鍵是否屬於「新版全部送出後刪除舊版訊息」的白名單事件
 */
function isTelegramReplacePreviousEvent_(evKey) {
  var k = String(evKey || "").trim();
  if (!k) return false;
  for (var i = 0; i < TG_REPLACE_PREVIOUS_EVENT_PREFIXES.length; i++) {
    var p = TG_REPLACE_PREVIOUS_EVENT_PREFIXES[i];
    if (p.charAt(p.length - 1) === "_") {
      if (k.indexOf(p) === 0) return true;
    } else if (k === p) {
      return true;
    }
  }
  return false;
}

/**
 * 階段 T 純函式：產生安全之 HTML 連結（僅接受驗證通過之 https 連結；否則僅輸出跳脫後之純文字）
 */
function tgSafeHttpsLink_(rawUrl, labelText) {
  var safeLabel = tgEscapeHtml_(labelText || "來源連結");
  var norm = normalizeTelegramAiUrlKey_(rawUrl);
  if (!norm) return safeLabel;
  return '<a href="' + tgEscapeHtml_(norm) + '">' + safeLabel + '</a>';
}

/**
 * 階段 T 純函式：將日期轉為每日 Topic 名稱，如「2026/12/02（三）」（時區 Asia/Taipei）
 */
function formatTelegramTopicTitle_(dateKeyOrDate) {
  var dKey = "";
  if (dateKeyOrDate instanceof Date) {
    dKey = Utilities.formatDate(dateKeyOrDate, "Asia/Taipei", "yyyy/MM/dd");
  } else {
    var m = String(dateKeyOrDate || "").trim().match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})/);
    if (m) {
      dKey = m[1] + "/" + ("0" + m[2]).slice(-2) + "/" + ("0" + m[3]).slice(-2);
    } else if (/^\d{8}$/.test(String(dateKeyOrDate || "").trim())) {
      var s8 = String(dateKeyOrDate).trim();
      dKey = s8.slice(0, 4) + "/" + s8.slice(4, 6) + "/" + s8.slice(6, 8);
    } else {
      dKey = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd");
    }
  }
  var parts = dKey.split("/");
  var dtUtc = new Date(Date.UTC(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10), 4, 0, 0));
  var weekdays = ["日", "一", "二", "三", "四", "五", "六"];
  var w = weekdays[dtUtc.getUTCDay()] || "";
  return dKey + "（" + w + "）";
}

function normalizeTelegramYmd_(dateKeyOrDate) {
  var title = formatTelegramTopicTitle_(dateKeyOrDate);
  return title.slice(0, 10).replace(/\//g, "");
}

function normalizeTelegramDateSlash_(dateKeyOrDate) {
  return formatTelegramTopicTitle_(dateKeyOrDate).slice(0, 10);
}

/**
 * 階段 T 純函式：計算訊息內容雜湊（供同日同事件冪等比對）
 */
function computeTelegramHash_(text) {
  var s = String(text === undefined || text === null ? "" : text);
  if (typeof Utilities !== "undefined" && Utilities && typeof Utilities.computeDigest === "function" && Utilities.DigestAlgorithm) {
    try {
      var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s);
      if (Array.isArray(digest) && digest.length > 0) {
        return digest.map(function(b) {
          var v = (b < 0 ? b + 256 : b).toString(16);
          return v.length === 1 ? "0" + v : v;
        }).join("");
      }
    } catch (eD) {}
  }
  var h1 = 0x811c9dc5;
  var h2 = 0x01000193;
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (c + i);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return ("00000000" + h1.toString(16)).slice(-8) + ("00000000" + h2.toString(16)).slice(-8) + "_" + s.length;
}

/**
 * 階段 T (D-T5 & s20 §4) 純函式：正規化單一區塊
 * - 若單一區塊 <= 3,500 字，保留該區塊完整 HTML（每個區塊生成時標籤與實體皆完整）
 * - s20 §4：若單一區塊超過上限且包含 <blockquote expandable>...</blockquote>（或 <blockquote>...</blockquote>），
 *   保留外層行與標籤，僅安全截斷 blockquote 內文並補上結尾標籤 </blockquote>（確保每個 <b>、<blockquote> 皆平衡）
 * - 若不含 blockquote（或外層前綴本身已超過上限），退回純文字安全截短並做 tgEscapeHtml_（不留標籤且實體字元絕不被拆開）
 */
function normalizeSingleTelegramBlock_(blockHtml, maxBlockLen) {
  var limit = (typeof maxBlockLen === "number" && maxBlockLen > 0) ? maxBlockLen : TG_MAX_BLOCK_LEN;
  var s = String(blockHtml === undefined || blockHtml === null ? "" : blockHtml).trim();
  if (!s) return "";
  if (s.length <= limit) return s;

  var unescapeHtmlEntities = function(txt) {
    return String(txt || "")
      .replace(/<[^>]*>/g, "")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
  };

  // s20 §4：若含有 <blockquote>...</blockquote>，截斷 blockquote 內文並補上結尾標籤
  var mBq = s.match(/^([\s\S]*?)(<blockquote(?:\s+expandable)?>)([\s\S]*?)(<\/blockquote>)\s*$/i);
  if (mBq) {
    var bqPrefix = mBq[1];
    var bqOpen = mBq[2];
    var bqInnerRaw = mBq[3];
    var bqClose = "</blockquote>";
    var fixedShellLen = bqPrefix.length + bqOpen.length + "...".length + bqClose.length;
    if (fixedShellLen < limit) {
      var bqPlain = unescapeHtmlEntities(bqInnerRaw);
      var maxInnerBudget = limit - bqPrefix.length - bqOpen.length - bqClose.length;
      var targetBqLen = Math.min(bqPlain.length, Math.max(1, maxInnerBudget - 3));
      while (targetBqLen > 0) {
        var bqCut = targetBqLen;
        var bqPrevCode = bqPlain.charCodeAt(bqCut - 1);
        if (bqPrevCode >= 0xD800 && bqPrevCode <= 0xDBFF) {
          bqCut--;
        }
        var bqSub = bqPlain.slice(0, bqCut);
        var bqEsc = tgEscapeHtml_(bqSub) + "...";
        var candidateBq = bqPrefix + bqOpen + bqEsc + bqClose;
        if (candidateBq.length <= limit) {
          return candidateBq;
        }
        var bqExcess = candidateBq.length - limit;
        targetBqLen = bqCut - Math.max(1, Math.ceil(bqExcess / 2));
      }
      return bqPrefix + bqOpen + "..." + bqClose;
    }
  }

  // 還原為純文字（移除所有 HTML 標籤並將標準實體還原為單一字元，避免截斷在實體中間）
  var plain = unescapeHtmlEntities(s);

  var targetPlainLen = Math.min(plain.length, Math.max(10, limit - 10));
  while (targetPlainLen > 0) {
    var cut = targetPlainLen;
    var prevCode = plain.charCodeAt(cut - 1);
    if (prevCode >= 0xD800 && prevCode <= 0xDBFF) {
      cut--;
    }
    var subPlain = plain.slice(0, cut);
    var escaped = tgEscapeHtml_(subPlain) + "...";
    if (escaped.length <= limit) {
      return escaped;
    }
    var excess = escaped.length - limit;
    targetPlainLen = cut - Math.max(1, Math.ceil(excess / 2));
  }
  return "...";
}

/**
 * 階段 T (D-T5 & s20 §5) 純函式：只在區塊之間切分訊息（每則 <= 4,096 字元）
 * @param {string} headerTitle - 標題純文字（可空）
 * @param {Array<string>|string} blocksOrText - 區塊陣列（或以 \n\n 分隔之區塊字串）
 * @param {number} [maxLen] - 單則上限（預設 4096）
 * @param {Object} [opts] - 選項（例如 subHeaderHtml 緊接於粗體標題下一行）
 */
function splitTelegramBlocksToChunks_(headerTitle, blocksOrText, maxLen, opts) {
  var limit = (typeof maxLen === "number" && maxLen > 0) ? maxLen : TG_MAX_MSG_LEN;
  var blockLimit = Math.min(TG_MAX_BLOCK_LEN, Math.max(100, limit - 300));
  var options = (opts && typeof opts === "object") ? opts : {};
  var rawBlocks = [];
  if (Array.isArray(blocksOrText)) {
    rawBlocks = blocksOrText;
  } else {
    var str = String(blocksOrText === undefined || blocksOrText === null ? "" : blocksOrText).trim();
    if (str) rawBlocks = str.split(/\n\n+/);
  }

  var safeTitle = String(headerTitle === undefined || headerTitle === null ? "" : headerTitle).trim();
  if (safeTitle.length > 200) safeTitle = safeTitle.slice(0, 200) + "...";
  var headerBlock = safeTitle ? ("<b>" + tgEscapeHtml_(safeTitle) + "</b>") : "";
  var subHeaderHtml = options.subHeaderHtml ? String(options.subHeaderHtml).trim() : "";
  if (subHeaderHtml) {
    headerBlock = headerBlock ? (headerBlock + "\n" + subHeaderHtml) : subHeaderHtml;
  }

  var normBlocks = [];
  for (var i = 0; i < rawBlocks.length; i++) {
    var nb = normalizeSingleTelegramBlock_(rawBlocks[i], blockLimit);
    if (nb) normBlocks.push(nb);
  }
  if (!normBlocks.length) {
    if (options.allowHeaderOnly && headerBlock) return [headerBlock];
    return [];
  }

  var chunks = [];
  var current = headerBlock ? (headerBlock + "\n\n" + normBlocks[0]) : normBlocks[0];
  if (current.length > limit && headerBlock) {
    chunks.push(headerBlock);
    current = normBlocks[0];
  }

  for (var bi = 1; bi < normBlocks.length; bi++) {
    var blk = normBlocks[bi];
    var candidate = current ? (current + "\n\n" + blk) : blk;
    if (candidate.length <= limit) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      current = blk;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * 相容包裝：供直接傳入單一字串或區塊陣列切分使用（內部一律走 D-T5 區塊切分）
 */
function splitTelegramHtmlMessage_(blocksOrHtml, maxLen) {
  return splitTelegramBlocksToChunks_("", blocksOrHtml, maxLen);
}

/**
 * 階段 T (D-T4 & D-T6)：單次 Telegram API 呼叫（不在同一次執行內 sleep 等待 429；只回傳安全欄位 ok / message_id / thread_id / error_code / retry_after / description）
 */
function telegramApiCallWithRetry_(token, method, payloadObj) {
  var url = "https://api.telegram.org/bot" + token + "/" + method;
  var resp = null;
  try {
    resp = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify(payloadObj || {}),
      muteHttpExceptions: true,
      followRedirects: false
    });
  } catch (eNet) {
    var safeNetErr = redactTelegramSecrets_(String((eNet && eNet.message) || eNet));
    Logger.log("⚠️ Telegram API (" + method + ") 網路請求異常: " + safeNetErr);
    return {
      ok: false,
      message_id: null,
      thread_id: null,
      error_code: 0,
      retry_after: null,
      description: safeNetErr || "network_error",
      unknownRemoteState: true
    };
  }

  var code = 0;
  var text = "";
  try { code = Number(resp.getResponseCode()) || 0; } catch (eC) { code = 0; }
  try { text = String(resp.getContentText() || ""); } catch (eT) { text = ""; }

  var parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch (eJ) { parsed = null; }

  // 非 JSON 或 5xx 伺服器逾時/閘道異常屬於遠端結果不明 (unknownRemoteState)
  if (!parsed || typeof parsed !== "object") {
    return {
      ok: false,
      message_id: null,
      thread_id: null,
      error_code: code || 0,
      retry_after: null,
      description: "invalid_json_response",
      unknownRemoteState: true
    };
  }

  if (code === 200 && parsed.ok === true) {
    var resObj = parsed.result || {};
    var msgId = typeof resObj.message_id === "number" ? resObj.message_id : null;
    var tid = typeof resObj.message_thread_id === "number" ? resObj.message_thread_id : null;
    return {
      ok: true,
      message_id: msgId,
      thread_id: tid,
      error_code: 200,
      retry_after: null,
      description: "",
      unknownRemoteState: false
    };
  }

  var errCode = Number(parsed.error_code) || code || 400;
  var rawRetry = parsed.parameters && parsed.parameters.retry_after;
  var retrySec = (typeof rawRetry === "number" && isFinite(rawRetry) && rawRetry > 0) ? Math.ceil(rawRetry) : null;
  var safeDesc = redactTelegramSecrets_(String(parsed.description || ("http_" + errCode)));
  var isUnknown5xx = errCode >= 500;

  return {
    ok: false,
    message_id: null,
    thread_id: null,
    error_code: errCode,
    retry_after: errCode === 429 ? (retrySec || 5) : null,
    description: safeDesc,
    unknownRemoteState: isUnknown5xx
  };
}

/**
 * 階段 T：清理超過 14 天的 TG_TOPIC_<yyyyMMdd> 指令碼屬性
 */
function cleanupOldTelegramProperties_(props, anchorYmd) {
  if (!props || typeof props.getProperties !== "function") return 0;
  var curYmd = String(anchorYmd || "").trim();
  if (!/^\d{8}$/.test(curYmd)) return 0;
  var y = parseInt(curYmd.slice(0, 4), 10);
  var m = parseInt(curYmd.slice(4, 6), 10);
  var d = parseInt(curYmd.slice(6, 8), 10);
  var anchorMs = Date.UTC(y, m - 1, d, 4, 0, 0);
  var cutoffDt = new Date(anchorMs - (TG_KEEP_DAYS - 1) * 86400000);
  var cutoffYmd = Utilities.formatDate(cutoffDt, "Asia/Taipei", "yyyyMMdd");

  var allProps = {};
  try { allProps = props.getProperties() || {}; } catch (eAll) { return 0; }
  var deleted = 0;
  Object.keys(allProps).forEach(function(k) {
    var mKey = k.match(/^(?:TG_TOPIC_|TG_SENT_)(\d{8})$/);
    if (mKey && mKey[1] < cutoffYmd) {
      try {
        props.deleteProperty(k);
        deleted++;
      } catch (eDel) {}
      return;
    }
    // s20 §5：TG_DIAG_SENT_<yyyyMMdd> 只存當天，跨日刪除舊的
    var mDiagSent = k.match(/^TG_DIAG_SENT_(\d{8})$/);
    if (mDiagSent && mDiagSent[1] !== curYmd) {
      try {
        props.deleteProperty(k);
        deleted++;
      } catch (eDelDiag) {}
    }
  });
  return deleted;
}

/**
 * 階段 T (s16 A2) 純函式：解析 TG佇列「更新時間」欄位為毫秒時間戳（Asia/Taipei）
 */
function parseTelegramQueueStampMs_(stampVal) {
  if (stampVal instanceof Date) {
    var dMs = stampVal.getTime();
    return isFinite(dMs) ? dMs : NaN;
  }
  var s = String(stampVal === undefined || stampVal === null ? "" : stampVal).replace(/^'/, "").trim();
  if (!s) return NaN;
  var m = s.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/);
  if (m) {
    var iso = m[1] + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[3]).slice(-2) +
      "T" + ("0" + m[4]).slice(-2) + ":" + ("0" + m[5]).slice(-2) + ":" + ("0" + (m[6] || "0")).slice(-2) + "+08:00";
    var t = Date.parse(iso);
    if (isFinite(t)) return t;
  }
  var fallback = Date.parse(s);
  return isFinite(fallback) ? fallback : NaN;
}

/**
 * 階段 T (D-T3, D-T4 & s16 A4)：在單一處理者已持有鎖的情況下解析或建立當日 Topic（不另外取巢狀鎖）
 * - 建立前先檢查剩餘時間預算（不足 8 秒則停止本輪，不呼叫 createForumTopic）
 * - 建立前先寫入 TG_TOPIC_<ymd>=creating
 * - 結果不明時改寫為 unknown，當天不再建立新 topic，該日訊息改送到群組一般主題（不帶 thread_id），標題前加註「（主題建立結果不明）」
 */
function resolveDailyTopicInLock_(cfg, props, dateKeyOrDate, canCallApiFn) {
  var ymd = normalizeTelegramYmd_(dateKeyOrDate);
  var propKey = TG_TOPIC_PROP_PREFIX + ymd;
  var topicName = formatTelegramTopicTitle_(dateKeyOrDate);

  if (!props) {
    return { ok: false, error: "properties_unavailable" };
  }

  var existing = "";
  try { existing = String(props.getProperty(propKey) || "").trim(); } catch (eR) {
    return { ok: false, error: "topic_prop_read_failed" };
  }

  if (/^\d+$/.test(existing) && parseInt(existing, 10) > 0) {
    return { ok: true, threadId: parseInt(existing, 10), topicUnknown: false, created: false, topicName: topicName };
  }

  // 若前次已在 creating 中斷或已標為 unknown，當天不再重建 topic，改送一般主題並加註「（主題建立結果不明）」
  if (existing === "unknown" || existing === "creating") {
    var transitionedFromCreating = false;
    if (existing === "creating") {
      try {
        props.setProperty(propKey, "unknown");
        transitionedFromCreating = true;
      } catch (eU0) {}
    }
    return {
      ok: true,
      threadId: null,
      topicUnknown: true,
      created: false,
      topicName: topicName,
      transitionedUnknown: transitionedFromCreating
    };
  }

  // s16 A4：呼叫 Telegram API (createForumTopic) 之前先檢查剩餘時間預算（不足 8 秒即停止本輪）
  if (typeof canCallApiFn === "function" && !canCallApiFn()) {
    return { ok: false, stoppedByBudget: true, error: "time_budget_insufficient" };
  }

  // 建立前先持久化寫入 creating（若寫入失敗則不發起外部請求，避免重複建立）
  try {
    props.setProperty(propKey, "creating");
    cleanupOldTelegramProperties_(props, ymd);
  } catch (ePreSet) {
    return { ok: false, error: "topic_state_write_failed" };
  }

  var apiRes = telegramApiCallWithRetry_(cfg.token, "createForumTopic", {
    chat_id: cfg.chatId,
    name: topicName
  });

  if (apiRes.ok && apiRes.thread_id) {
    try {
      props.setProperty(propKey, String(apiRes.thread_id));
      return { ok: true, threadId: apiRes.thread_id, topicUnknown: false, created: true, topicName: topicName };
    } catch (ePostSet) {
      // Topic 已在遠端建立但寫入 thread_id 失敗 -> 視為結果不明/不再重建，當天後續不重複建
      try { props.setProperty(propKey, "unknown"); } catch (eU1) {}
      return { ok: true, threadId: apiRes.thread_id, topicUnknown: true, created: true, topicName: topicName, transitionedUnknown: true };
    }
  }

  if (apiRes.unknownRemoteState) {
    try { props.setProperty(propKey, "unknown"); } catch (eU2) {}
    return {
      ok: true,
      threadId: null,
      topicUnknown: true,
      created: false,
      topicName: topicName,
      transitionedUnknown: true
    };
  }

  // 明確失敗（429 或其他 4xx，遠端並未建立 topic）：清除 creating 標記
  try { props.deleteProperty(propKey); } catch (eDel) {}
  return {
    ok: false,
    error_code: apiRes.error_code,
    retry_after: apiRes.retry_after,
    error: apiRes.description || ("http_" + apiRes.error_code)
  };
}

/**
 * 相容包裝：獨立呼叫 ensureDailyTopic_ 時以單一鎖包覆 resolveDailyTopicInLock_
 */
function ensureDailyTopic_(dateKeyOrDate) {
  var cfg = getTelegramConfig_();
  if (!cfg.enabled) {
    Logger.log("Telegram 未啟用或未設定 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID，靜默略過。");
    return { ok: false, skipped: true, reason: cfg.reason || "telegram_not_configured" };
  }
  var lock = null;
  try { lock = LockService.getScriptLock(); } catch (eL) {}
  if (!lock || typeof lock.tryLock !== "function" || !lock.tryLock(5000)) {
    return { ok: false, error: "topic_lock_busy" };
  }
  try {
    var props = PropertiesService.getScriptProperties();
    return resolveDailyTopicInLock_(cfg, props, dateKeyOrDate);
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

/**
 * 階段 T (D-T1, D-T2, D-T5, D-T8, D-T9, D-T10, s16 A1 & s20 §5)：將事件訊息切分後在隱藏工作表「TG佇列」尾部附加（不直接呼叫 Telegram API）
 * - D-T8：TELEGRAM_ENABLED 必須為 "Y"，否則直接略過不碰 TG佇列；工作表不存在時亦靜默略過不拋錯
 * - s16 A1：入列一律在尾部附加（getLastRow() + 1），絕不對整個佇列工作表做 clearContent 再整表重寫
 * - D-T9：入列時不再去改舊列的狀態；由處理者持鎖時只挑同一個（日期，事件鍵）最新入列的那一組分段，並將較舊的 pending 列標為 superseded
 * - D-T10：欄位共 12 欄：id、日期、事件鍵、序號、內容（已組好的 HTML）、內容雜湊、狀態、notBefore、嘗試次數、message_id、更新時間、已通知
 * - s20 §5：支援 opts.hashSource（以穩定內容計算冪等雜湊，排除執行說明與變動行）、opts.skipOnRerun（重跑時不重送總覽）、opts.subHeaderHtml 與 opts.buildUpdatedPayloadFn
 */
function enqueueTelegramEvent_(eventKey, headerTitle, blocksOrHtml, dateKeyOrDate, opts) {
  var cfg = getTelegramConfig_();
  if (!cfg.enabled) {
    // D-T6 & D-T8：未啟用或未設定屬性時，日誌不記錄 eventKey 的原文，且直接略過不碰 TG佇列
    Logger.log("Telegram 未啟用或未設定 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID，靜默略過。");
    return {
      ok: false,
      skipped: true,
      reason: cfg.reason || "telegram_not_configured",
      enqueuedCount: 0,
      enqueuedChunks: 0
    };
  }

  var options = (opts && typeof opts === "object") ? opts : {};
  var hasDynamicBuilder = typeof options.buildBlocksWithSentKeys === "function";
  var rawBlocks = Array.isArray(blocksOrHtml)
    ? blocksOrHtml.map(function(b) { return String(b === undefined || b === null ? "" : b).trim(); }).filter(Boolean)
    : (String(blocksOrHtml === undefined || blocksOrHtml === null ? "" : blocksOrHtml).trim()
        ? String(blocksOrHtml).trim().split(/\n\n+/)
        : []);
  if (!hasDynamicBuilder && !rawBlocks.length && !options.allowHeaderOnly) {
    return { ok: false, skipped: true, reason: "empty_content", enqueuedChunks: 0 };
  }

  var evKey = String(eventKey || "default").trim().replace(/[\r\n\t]/g, "").slice(0, 80);
  var baseTitle = String(headerTitle || "系統摘要").trim();
  var dateStr = normalizeTelegramDateSlash_(dateKeyOrDate);
  var ymd = dateStr.replace(/\//g, "");
  var canonicalText = "";
  var eventHash = "";
  if (!hasDynamicBuilder) {
    canonicalText = (typeof options.hashSource === "string" && options.hashSource.length > 0)
      ? options.hashSource
      : (baseTitle + "\n" + rawBlocks.join("\n\n"));
    eventHash = computeTelegramHash_(canonicalText);
  }

  var lock = null;
  try { lock = LockService.getScriptLock(); } catch (eL) {}
  if (!lock || typeof lock.tryLock !== "function" || !lock.tryLock(20000)) {
    return { ok: false, skipped: false, error: "queue_lock_busy", enqueuedChunks: 0 };
  }

  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss ? ss.getSheetByName(TG_QUEUE_SHEET_NAME) : null;
    if (!sh) {
      // D-T2：建立工作表屬於上線動作；若工作表尚未建立則不自動建表
      Logger.log("⚠️ TG佇列 工作表尚未建立，略過入列。");
      return { ok: false, skipped: true, reason: "queue_sheet_missing", enqueuedChunks: 0 };
    }
    if (sh.getLastRow() < 1 || (typeof sh.getLastColumn === "function" && sh.getLastColumn() < TG_QUEUE_HEADERS.length)) {
      ensureSheetHeaders_(sh, TG_QUEUE_HEADERS);
    }

    var unq = function(v) {
      var s = String(v === undefined || v === null ? "" : v);
      return s.charAt(0) === "'" ? s.substring(1) : s;
    };
    var fmtDateCell = function(v) {
      if (v instanceof Date) return Utilities.formatDate(v, "Asia/Taipei", "yyyy/MM/dd");
      return unq(v).trim();
    };

    var cutoffDateStr = alertShiftDays_(dateStr, -(TG_KEEP_DAYS - 1));
    var existingEntries = [];
    var lastRow = sh.getLastRow();
    if (lastRow >= 2) {
      var rawVals = sh.getRange(2, 1, lastRow - 1, TG_QUEUE_HEADERS.length).getValues();
      for (var ri = 0; ri < rawVals.length; ri++) {
        var r = rawVals[ri];
        var rDate = fmtDateCell(r[1]);
        existingEntries.push({
          sheetRow: ri + 2,
          dateStr: rDate,
          evKey: unq(r[2]).trim(),
          hash: unq(r[5]).trim(),
          status: unq(r[6]).trim(),
          row: r
        });
      }
    }

    // s31 §1-1 & §1-4 & s31b §4.1：在鎖內用已讀出的 existingEntries 組出 sentKeySet（寫入日與前 6 天，共 7 個日曆日），回呼產生過濾後的 blocks 與 hashSource（不另外再讀 TG佇列）
    var dynOversizedDropped = 0;
    var dynOmittedCount = 0;
    if (hasDynamicBuilder) {
      var aiDedupeCutoffStr = alertShiftDays_(dateStr, -(TG_AI_DEDUPE_DAYS - 1));
      var sentKeySet = {};
      for (var si = 0; si < existingEntries.length; si++) {
        var sEnt = existingEntries[si];
        if (!sEnt || sEnt.evKey.indexOf("ai_") !== 0) continue;
        if (sEnt.status !== "sent" && sEnt.status !== "sending" && sEnt.status !== "unknown") continue;
        if (!sEnt.dateStr || sEnt.dateStr < aiDedupeCutoffStr || sEnt.dateStr > dateStr) continue;
        extractTelegramAiSentKeysFromHtml_(unq(sEnt.row[4]), sentKeySet);
      }
      var dynRes = options.buildBlocksWithSentKeys(sentKeySet);
      dynOversizedDropped = Number(dynRes && dynRes.oversizedDropped) || 0;
      dynOmittedCount = Number(dynRes && dynRes.omittedCount) || 0;
      if (dynRes && dynRes.skipEnqueue) {
        return {
          ok: true,
          skipped: true,
          reason: dynRes.reason || "no_new_items_after_dedupe",
          omittedCount: Number(dynRes.omittedCount) || 0,
          oversizedDropped: dynOversizedDropped,
          enqueuedCount: 0,
          enqueuedChunks: 0
        };
      }
      var dynBlocksRaw = (dynRes && Array.isArray(dynRes.blocks)) ? dynRes.blocks : [];
      rawBlocks = dynBlocksRaw.map(function(b) { return String(b === undefined || b === null ? "" : b).trim(); }).filter(Boolean);
      if (!rawBlocks.length && !options.allowHeaderOnly) {
        return {
          ok: false,
          skipped: true,
          reason: "empty_content",
          oversizedDropped: dynOversizedDropped,
          enqueuedChunks: 0
        };
      }
      canonicalText = (dynRes && typeof dynRes.hashSource === "string" && dynRes.hashSource.length > 0)
        ? dynRes.hashSource
        : ((typeof options.hashSource === "string" && options.hashSource.length > 0)
            ? options.hashSource
            : (baseTitle + "\n" + rawBlocks.join("\n\n")));
      eventHash = computeTelegramHash_(canonicalText);
    }

    // 檢查同日同事件（14 天保留視窗內）既有有效列
    var sameEventEntries = existingEntries.filter(function(ent) {
      if (ent.dateStr && ent.dateStr < cutoffDateStr) return false;
      return ent.dateStr === dateStr && ent.evKey === evKey;
    });
    var activeSameEventEntries = sameEventEntries.filter(function(ent) {
      return ent.status === "pending" || ent.status === "sending" || ent.status === "sent" || ent.status === "unknown";
    });
    var latestActiveEntry = activeSameEventEntries.length > 0
      ? activeSameEventEntries[activeSameEventEntries.length - 1]
      : null;

    // s20 §5 & s20c §3：帳戶總覽重跑時不重送（以佇列狀態為準：僅當佇列中今天有 pending / sending / sent / unknown 列時才略過；failed 不算）
    if (options.skipOnRerun && activeSameEventEntries.length > 0) {
      return {
        ok: true,
        skipped: true,
        reason: "skip_on_rerun",
        hash: eventHash,
        enqueuedChunks: 0
      };
    }

    // s20c §3：重跑後段落變空時，必須確認佇列中今天有該段落的有效列（pending / sending / sent / unknown）才送「（0 檔）（更新）」
    if (options.requireActiveInQueue && activeSameEventEntries.length === 0) {
      return {
        ok: true,
        skipped: true,
        reason: "no_active_prior_in_queue",
        hash: eventHash,
        enqueuedChunks: 0
      };
    }

    if (latestActiveEntry && latestActiveEntry.hash === eventHash) {
      // s16 A1：若最新一版既有列為 pending 或 sending，順手補設 TG_QUEUE_PENDING="1" 自癒前次可能失敗的旗標寫入
      var hasPendingOrSending = activeSameEventEntries.some(function(ent) {
        return ent.hash === eventHash && (ent.status === "pending" || ent.status === "sending");
      });
      if (hasPendingOrSending) {
        try {
          var pDup = PropertiesService.getScriptProperties();
          if (pDup) pDup.setProperty(TG_QUEUE_PENDING_PROP, "1");
        } catch (eDupFlag) {}
      }
      return {
        ok: true,
        skipped: true,
        reason: "idempotent_duplicate",
        hash: eventHash,
        enqueuedChunks: 0
      };
    }

    // s20c §3 & s31 §2-7：是否已送過以佇列狀態為準（診斷段落以 activeSameEventEntries.length > 0 判斷；一般事件含 sent / sending / unknown / deleted / delete_skipped / delete_failed）
    var hasPriorDeliveredOrInFlight = sameEventEntries.some(function(ent) {
      return (
        ent.status === "sent" ||
        ent.status === "sending" ||
        ent.status === "unknown" ||
        ent.status === "deleted" ||
        ent.status === "delete_skipped" ||
        ent.status === "delete_failed"
      );
    });
    var isUpdated = options.useQueueActiveForUpdate
      ? (activeSameEventEntries.length > 0)
      : Boolean(hasPriorDeliveredOrInFlight || options.hasPriorVersion);
    var effectiveTitle = (isUpdated && baseTitle.indexOf("（更新）") === -1)
      ? (baseTitle + "（更新）")
      : baseTitle;

    var blocksToSplit = rawBlocks;
    var effectiveSubHeaderHtml = options.subHeaderHtml ? String(options.subHeaderHtml) : "";
    if (typeof options.buildUpdatedPayloadFn === "function") {
      var latestActiveHash = latestActiveEntry ? String(latestActiveEntry.hash || "") : "";
      var updPayload = options.buildUpdatedPayloadFn(isUpdated, latestActiveHash);
      if (updPayload && typeof updPayload === "object") {
        if (Array.isArray(updPayload.blocks)) {
          blocksToSplit = updPayload.blocks;
        }
        if (typeof updPayload.subHeaderHtml === "string") {
          effectiveSubHeaderHtml = updPayload.subHeaderHtml;
        }
      }
    }

    var chunks = splitTelegramBlocksToChunks_(effectiveTitle, blocksToSplit, TG_MAX_MSG_LEN, {
      subHeaderHtml: effectiveSubHeaderHtml,
      allowHeaderOnly: Boolean(options.allowHeaderOnly)
    });
    if (!chunks.length) {
      return { ok: false, skipped: true, reason: "empty_chunks", enqueuedChunks: 0 };
    }

    var nowStamp = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
    var newRows = chunks.map(function(chunkHtml, idx) {
      var seq = idx + 1;
      var rowId = ymd + "_" + evKey + "_" + eventHash.slice(0, 8) + "_" + seq;
      return [
        intelStr_(rowId, 120),
        dateStr,
        intelStr_(evKey, 80),
        String(seq),
        chunkHtml,
        eventHash,
        "pending",
        "",
        "0",
        "",
        nowStamp,
        "",  // 第 12 欄：已通知（空白或 Y）
        "0"  // 第 13 欄：刪除嘗試次數（s31b §2，與第 9 欄發送嘗試次數分開）
      ];
    });

    // s16 A1 & D-T9：在尾部附加新列（getLastRow() + 1），絕不呼叫 clearContent()，且入列時不再去改舊列的狀態
    var appendStartRow = Math.max(2, sh.getLastRow() + 1);
    var appendRange = sh.getRange(appendStartRow, 1, newRows.length, TG_QUEUE_HEADERS.length);
    if (typeof appendRange.setNumberFormat === "function") {
      try { appendRange.setNumberFormat("@"); } catch (eFmt) {}
    }
    appendRange.setValues(newRows);

    var props = PropertiesService.getScriptProperties();
    if (!props) {
      return { ok: false, skipped: false, error: "properties_unavailable", enqueuedChunks: chunks.length };
    }
    try {
      props.setProperty(TG_QUEUE_PENDING_PROP, "1");
    } catch (eFlag) {
      // s16 A1：若旗標寫入失敗，將 TG_QUEUE_LAST_SCAN_MS 設為 "1" 讓下一輪 processTelegramQueue_ 立即觸發掃描自癒
      try { props.setProperty(TG_QUEUE_LAST_SCAN_PROP, "1"); } catch (eScanReset) {}
      var safeFlagErr = redactTelegramSecrets_(String((eFlag && eFlag.message) || eFlag));
      Logger.log("⚠️ enqueueTelegramEvent_ 寫入 TG_QUEUE_PENDING 失敗（將由排程掃描自癒）: " + safeFlagErr);
      return {
        ok: true,
        skipped: false,
        enqueued: true,
        flagWriteFailed: true,
        updated: isUpdated,
        hash: eventHash,
        omittedCount: dynOmittedCount,
        oversizedDropped: dynOversizedDropped,
        enqueuedCount: chunks.length,
        enqueuedChunks: chunks.length,
        totalChunks: chunks.length
      };
    }

    return {
      ok: true,
      skipped: false,
      enqueued: true,
      updated: isUpdated,
      hash: eventHash,
      omittedCount: dynOmittedCount,
      oversizedDropped: dynOversizedDropped,
      enqueuedCount: chunks.length,
      enqueuedChunks: chunks.length,
      totalChunks: chunks.length
    };
  } catch (eEnq) {
    var safeErr = redactTelegramSecrets_(String((eEnq && eEnq.message) || eEnq));
    Logger.log("⚠️ enqueueTelegramEvent_ 入列失敗: " + safeErr);
    return {
      ok: false,
      skipped: false,
      error: "queue_write_failed: " + safeErr,
      enqueuedChunks: 0
    };
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }
}

/**
 * 相容別名：原 telegramSend_ 一律改為入列（D-T1 不再同步呼叫 Telegram）
 */
function telegramSend_(eventKey, headerTitle, blocksOrHtml, dateKeyOrDate) {
  return enqueueTelegramEvent_(eventKey, headerTitle, blocksOrHtml, dateKeyOrDate);
}

/**
 * 階段 T (s16c #3) 純函式：將狀態為 unknown 且未通知的列依序分組，每組彙整後的摘要長度不得超過 INTEL_SUMMARY_MAX_LEN（1,500 字）
 */
function buildUnknownNoticeBatches_(unnotifiedRows, maxSummaryLen) {
  var list = Array.isArray(unnotifiedRows) ? unnotifiedRows : [];
  if (!list.length) return [];
  var limit = (typeof maxSummaryLen === "number" && maxSummaryLen > 0) ? maxSummaryLen : INTEL_SUMMARY_MAX_LEN;
  var suffix = " 發送時發生網路中斷、逾時或執行中斷，遠端是否已收到結果不明。系統已將狀態標為 unknown 且不會自動重送，請自行查看 Telegram 群組確認。";
  var maxDetailSingleLen = Math.max(20, limit - suffix.length - 5);

  var groups = [];
  var curRows = [];
  var curDetails = [];

  for (var i = 0; i < list.length; i++) {
    var u = list[i];
    if (!u) continue;
    var detail = "日期 " + String(u.rowDate || "") + " 事件「" + String(u.rowEvKey || "") + "」（第 " + String(u.rowSeq || "1") + " 則）";
    if (detail.length > maxDetailSingleLen) {
      detail = detail.slice(0, maxDetailSingleLen - 3) + "...";
    }
    var candDetailsStr = curDetails.length > 0 ? (curDetails.join("；") + "；" + detail) : detail;
    var candSummary = candDetailsStr + suffix;
    if (/^[=+\-@]/.test(candSummary)) {
      candSummary = "'" + candSummary;
    }

    if (curRows.length > 0 && candSummary.length > limit) {
      groups.push({
        rows: curRows,
        summary: curDetails.join("；") + suffix
      });
      curRows = [u];
      curDetails = [detail];
    } else {
      curRows.push(u);
      curDetails.push(detail);
    }
  }
  if (curRows.length > 0) {
    groups.push({
      rows: curRows,
      summary: curDetails.join("；") + suffix
    });
  }

  var totalBatches = groups.length;
  return groups.map(function(g, idx) {
    var title = totalBatches > 1
      ? ("【通知】Telegram 訊息發送結果不明（第 " + (idx + 1) + "/" + totalBatches + " 批），請自行查看群組")
      : "【通知】Telegram 訊息發送結果不明，請自行查看群組";
    return {
      rows: g.rows,
      summary: g.summary,
      noticeItem: {
        cat: "待查證",
        code: "",
        name: "",
        title: title,
        summary: g.summary,
        value: "狀態 unknown（" + g.rows.length + " 筆）",
        url: "",
        src: "Telegram佇列監控",
        level: "官方",
        tc: "",
        verify: true
      }
    };
  });
}

/**
 * 階段 T (D-T3, D-T4, D-T9, D-T10 & s16 A1/A2/A4)：唯一處理者 processTelegramQueue_
 * - 由每分鐘觸發器 updateStockWatchlist 在檢查交易時段之前呼叫
 * - 佇列為空時：先讀屬性 TG_QUEUE_PENDING，若非 "1" 且距離上次掃描未滿 30 分鐘，立即結束（不開工作表，< 50ms）；
 *   每隔 30 分鐘（或旗標寫入失敗後）主動掃描一次 TG佇列 工作表，若有待處理列而旗標是 "0"，自動修正為 "1" 並處理（s16 A1 自癒）
 * - D-T9：處理 pending 列時，對同一個（日期，事件鍵），只發 row 序號最大（最新入列）的那一組分段，較舊的 pending 列直接標為 superseded
 * - D-T10：通知狀態放在佇列列第 12 欄「已通知」（空白或 Y）：
 *   1. 卡在 sending 超過 5 分鐘的列只改成 unknown
 *   2. 每一輪持鎖時，找出狀態為 unknown 且「已通知」空白的列，彙整成一則通知內容，然後釋放鎖
 *   3. 呼叫 writeIntelPart_("通知", ..., { skipTelegramEnqueue: true })；成功後重新取鎖，只把這幾列的「已通知」改成 Y
 */
function collectDeletableOldTelegramRowIndices_(vals, todayKey, unq, fmtRowDate) {
  var list = Array.isArray(vals) ? vals : [];
  if (list.length < 2) return [];
  var allIndicesByEvent = {};
  for (var pIdx = 0; pIdx < list.length; pIdx++) {
    var pRow = list[pIdx];
    var pDate = fmtRowDate(pRow[1]) || todayKey;
    var pEv = unq(pRow[2]).trim();
    if (!pEv || !isTelegramReplacePreviousEvent_(pEv)) continue;
    var evGroupKey = pDate + "||" + pEv;
    if (!allIndicesByEvent[evGroupKey]) allIndicesByEvent[evGroupKey] = [];
    allIndicesByEvent[evGroupKey].push(pIdx);
  }

  var deletableIndices = [];
  Object.keys(allIndicesByEvent).forEach(function(evGroupKey) {
    var idxList = allIndicesByEvent[evGroupKey];
    if (!idxList || idxList.length < 2) return;
    var maxRowIdx = idxList[idxList.length - 1];
    var latestHash = unq(list[maxRowIdx][5]).trim();
    var currentMinSeq = parseInt(unq(list[maxRowIdx][3]).trim(), 10) || 1;
    var latestVersionSet = {};
    var latestVersionIndices = [maxRowIdx];
    latestVersionSet[maxRowIdx] = true;

    for (var pos = idxList.length - 2; pos >= 0; pos--) {
      var candIdx = idxList[pos];
      var candRow = list[candIdx];
      var candHash = unq(candRow[5]).trim();
      var candSeq = parseInt(unq(candRow[3]).trim(), 10) || 1;
      if (candHash === latestHash && candSeq < currentMinSeq) {
        latestVersionSet[candIdx] = true;
        latestVersionIndices.push(candIdx);
        currentMinSeq = candSeq;
      } else {
        break;
      }
    }

    if (currentMinSeq !== 1) return;
    var allLatestSent = latestVersionIndices.every(function(li) {
      return unq(list[li][6]).trim() === "sent";
    });
    if (!allLatestSent) return;

    for (var j = 0; j < idxList.length; j++) {
      var rowIdx = idxList[j];
      if (latestVersionSet[rowIdx]) continue;
      var rObj = list[rowIdx];
      var rHash = unq(rObj[5]).trim();
      if (!latestHash || rHash === latestHash) continue;
      var rSt = unq(rObj[6]).trim();
      var rNotified = unq(rObj[11]).trim();
      // s31b §3：unknown 舊列只有在第 12 欄「已通知」為 Y 時，才能進入刪除候選；未通知的先留著等 D-T10 通知完成
      if (rSt !== "sent" && !(rSt === "unknown" && rNotified === "Y")) continue;
      var rMsgId = unq(rObj[9]).trim();
      if (!rMsgId) continue;
      deletableIndices.push(rowIdx);
    }
  });
  return deletableIndices;
}

function processTelegramQueue_(opts) {
  opts = opts || {};
  var hasCustomClock = typeof opts.nowFn === "function";
  var clockFn = hasCustomClock ? opts.nowFn : function() { return Date.now(); };
  var nowObj = (opts.now instanceof Date)
    ? opts.now
    : (typeof opts.nowMs === "number" && isFinite(opts.nowMs) ? new Date(opts.nowMs) : new Date(clockFn()));
  var nowMs = nowObj.getTime();
  var startedWallMs = clockFn();
  var getStampDate = function() {
    return hasCustomClock ? new Date(clockFn()) : nowObj;
  };
  var budgetMs = (typeof opts.budgetMs === "number" && opts.budgetMs > 0)
    ? opts.budgetMs
    : ((typeof opts.timeBudgetMs === "number" && opts.timeBudgetMs > 0) ? opts.timeBudgetMs : TG_QUEUE_TIME_BUDGET_MS);
  var minRemainingMs = (typeof opts.minRemainingMs === "number" && opts.minRemainingMs >= 0)
    ? opts.minRemainingMs
    : Math.min(TG_QUEUE_MIN_REMAINING_MS, Math.floor(budgetMs * 0.4));

  var isTradingHours = false;
  try {
    if (isTradingDay_(nowObj)) {
      var hhmm = parseInt(Utilities.formatDate(nowObj, "Asia/Taipei", "HHmm"), 10);
      if (hhmm >= 900 && hhmm <= 1350) {
        isTradingHours = true;
      }
    }
  } catch (eTh) {}
  var defaultMaxItems = isTradingHours ? TG_QUEUE_MAX_ITEMS_TRADING : TG_QUEUE_MAX_ITEMS_PER_RUN;
  var maxItems = (typeof opts.maxItems === "number" && opts.maxItems > 0) ? opts.maxItems : defaultMaxItems;
  var maxDeletes = (typeof opts.maxDeletes === "number" && opts.maxDeletes > 0) ? opts.maxDeletes : TG_DELETE_MAX_PER_RUN;
  var scanIntervalMs = (typeof opts.scanIntervalMs === "number" && opts.scanIntervalMs > 0)
    ? opts.scanIntervalMs
    : TG_QUEUE_SCAN_INTERVAL_MS;
  var sendingStaleMs = (typeof opts.sendingStaleMs === "number" && opts.sendingStaleMs > 0)
    ? opts.sendingStaleMs
    : TG_SENDING_STALE_MS;

  var props = null;
  try { props = PropertiesService.getScriptProperties(); } catch (eP) {
    return { ok: false, skipped: true, reason: "properties_unavailable", processed: 0, sent: 0 };
  }
  if (!props) {
    return { ok: false, skipped: true, reason: "properties_unavailable", processed: 0, sent: 0 };
  }

  // D-T8：總開關 TELEGRAM_ENABLED 必須嚴格為 "Y"；未設定或為其他值時，讀一個屬性後立即返回（< 50ms），不碰 TG佇列 工作表
  var enabledSwitch = "";
  try { enabledSwitch = String(props.getProperty(TG_ENABLED_PROP) || "").trim(); } catch (eEn) {}
  if (enabledSwitch !== "Y") {
    return { ok: true, skipped: true, reason: "telegram_disabled", processed: 0, sent: 0 };
  }

  // D-T3 & s16 A1：先讀 TG_QUEUE_PENDING；若非 "1" 且未達 30 分鐘定時自癒掃描週期，立即結束（不開工作表，< 50ms）
  var pendingFlag = "";
  try { pendingFlag = String(props.getProperty(TG_QUEUE_PENDING_PROP) || "").trim(); } catch (ePf) {}

  var isPeriodicScan = false;
  if (pendingFlag !== "1" && opts.forceScan !== true) {
    var lastScanRaw = "";
    try { lastScanRaw = String(props.getProperty(TG_QUEUE_LAST_SCAN_PROP) || "").trim(); } catch (eLs) {}
    var lastScanMs = Number(lastScanRaw);
    if (!lastScanRaw || !isFinite(lastScanMs) || lastScanMs <= 0) {
      try { props.setProperty(TG_QUEUE_LAST_SCAN_PROP, String(nowMs)); } catch (eInitScan) {}
      return { ok: true, skipped: true, reason: "queue_empty_fast", processed: 0, sent: 0 };
    }
    if ((nowMs - lastScanMs) < scanIntervalMs) {
      return { ok: true, skipped: true, reason: "queue_empty_fast", processed: 0, sent: 0 };
    }
    isPeriodicScan = true;
  }

  var cfg = getTelegramConfig_();
  if (!cfg.enabled) {
    Logger.log("Telegram 未啟用或未設定 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID，靜默略過。");
    return { ok: false, skipped: true, reason: cfg.reason || "telegram_not_configured", processed: 0, sent: 0 };
  }

  var lock = null;
  try { lock = LockService.getScriptLock(); } catch (eL) {}
  if (!lock || typeof lock.tryLock !== "function" || !lock.tryLock(1000)) {
    return { ok: false, skipped: true, reason: "lock_busy", processed: 0, sent: 0 };
  }

  var processedCount = 0;
  var sentCount = 0;
  var unknownCount = 0;
  var staleSendingRecoveredCount = 0;
  var supersededCount = 0;
  var failedCount = 0;
  var deferred429Count = 0;
  var deletedCount = 0;
  var deleteSkippedCount = 0;
  var deleteFailedCount = 0;
  var deletedApiCallCount = 0;
  var stoppedByBudget = false;
  var selfHealedFlag = false;
  var unnotifiedUnknownRows = [];
  var stillPendingRows = false;
  var todayKey = Utilities.formatDate(nowObj, "Asia/Taipei", "yyyy/MM/dd");

  var getElapsedMs = function() {
    return (typeof opts.elapsedMsFn === "function")
      ? opts.elapsedMsFn(processedCount + deletedApiCallCount)
      : (clockFn() - startedWallMs);
  };
  var hasEnoughRemainingTime = function() {
    var elapsed = getElapsedMs();
    return (budgetMs - elapsed) >= minRemainingMs;
  };
  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v);
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };
  var fmtRowDate = function(v) {
    if (v instanceof Date) return Utilities.formatDate(v, "Asia/Taipei", "yyyy/MM/dd");
    return unq(v).trim();
  };

  try {
    try { props.setProperty(TG_QUEUE_LAST_SCAN_PROP, String(nowMs)); } catch (eScanUpd) {}

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss ? ss.getSheetByName(TG_QUEUE_SHEET_NAME) : null;
    if (!sh) {
      // D-T8：工作表不存在時，靜默略過，不拋錯
      try { props.setProperty(TG_QUEUE_PENDING_PROP, "0"); } catch (eP0a) {}
      return { ok: true, skipped: true, reason: "queue_sheet_missing", processed: 0, sent: 0 };
    }
    if (sh.getLastRow() >= 1 && typeof sh.getLastColumn === "function" && sh.getLastColumn() < TG_QUEUE_HEADERS.length) {
      ensureSheetHeaders_(sh, TG_QUEUE_HEADERS);
    }

    var lastRow = sh.getLastRow();
    var vals = lastRow >= 2 ? sh.getRange(2, 1, lastRow - 1, TG_QUEUE_HEADERS.length).getValues() : [];
    for (var padIdx = 0; padIdx < vals.length; padIdx++) {
      while (vals[padIdx].length < TG_QUEUE_HEADERS.length) vals[padIdx].push("");
    }
    var updateRowStatusCells = function(rowIdxZeroBased, newStatus, newNotBefore, newAttempts, newMsgId, newStamp) {
      var targetRow = vals[rowIdxZeroBased];
      sh.getRange(rowIdxZeroBased + 2, 7, 1, 5).setValues([[
        newStatus,
        newNotBefore,
        newAttempts,
        newMsgId,
        newStamp
      ]]);
      targetRow[6] = newStatus;
      targetRow[7] = newNotBefore;
      targetRow[8] = newAttempts;
      targetRow[9] = newMsgId;
      targetRow[10] = newStamp;
    };
    var writeRowDeleteAttempt = function(rowIdxZeroBased, newDelAttempts) {
      var targetRow = vals[rowIdxZeroBased];
      var rowNo = rowIdxZeroBased + 2;
      var delAttStr = String(newDelAttempts);
      sh.getRange(rowNo, 13, 1, 1).setValues([[delAttStr]]);
      targetRow[12] = delAttStr;
    };
    var updateRowDeleteCells = function(rowIdxZeroBased, newStatus, newNotBefore, newDelAttempts, newStamp) {
      var targetRow = vals[rowIdxZeroBased];
      var rowNo = rowIdxZeroBased + 2;
      var prevNb = unq(targetRow[7]).trim();
      var nextNb = String(newNotBefore === undefined || newNotBefore === null ? "" : newNotBefore);
      // s31c §4 & s31d §2：刪除流程只寫實際需要的欄位：狀態 G（7）、需要時的 notBefore H（8）、更新時間 K（11）；第 13 欄 M 在呼叫 API 前先寫入；第 9 欄與第 12 欄絕不寫入
      if (nextNb !== "" || prevNb !== "") {
        sh.getRange(rowNo, 7, 1, 2).setValues([[newStatus, nextNb]]);
      } else {
        sh.getRange(rowNo, 7, 1, 1).setValues([[newStatus]]);
      }
      targetRow[6] = newStatus;
      targetRow[7] = nextNb;
      sh.getRange(rowNo, 11, 1, 1).setValues([[newStamp]]);
      targetRow[10] = newStamp;
      if (newDelAttempts !== undefined && newDelAttempts !== null && String(targetRow[12]) !== String(newDelAttempts)) {
        var delAttStr = String(newDelAttempts);
        sh.getRange(rowNo, 13, 1, 1).setValues([[delAttStr]]);
        targetRow[12] = delAttStr;
      }
    };

    var scanStampStr = Utilities.formatDate(nowObj, "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");

    // 1. s16 A2 & D-T10：拿到鎖後，先掃描 sending 超過 5 分鐘的列，只改成 unknown（通知交由下方 D-T10 流程統一處理）
    for (var sIdx = 0; sIdx < vals.length; sIdx++) {
      var sRow = vals[sIdx];
      var sStatus = unq(sRow[6]).trim();
      if (sStatus !== "sending") continue;
      var updatedMs = parseTelegramQueueStampMs_(sRow[10]);
      if (!isFinite(updatedMs) || (nowMs - updatedMs) >= sendingStaleMs) {
        updateRowStatusCells(
          sIdx,
          "unknown",
          unq(sRow[7]).trim(),
          unq(sRow[8]).trim() || "1",
          unq(sRow[9]).trim(),
          scanStampStr
        );
        unknownCount++;
        staleSendingRecoveredCount++;
      }
    }

    // 2. D-T9 (s16c #2)：分組時，對每個（日期，事件鍵），從所有狀態（pending、sending、sent、unknown、failed、superseded）中
    //    找出 row 序號最大的那一批作為「最新版本」。只有最新版本的 pending 列可以發送；其他 pending 列一律不送，並嘗試標記為 superseded（失敗也沒關係）
    var allIndicesByEvent = {};
    for (var pIdx = 0; pIdx < vals.length; pIdx++) {
      var pRow = vals[pIdx];
      var pDate = fmtRowDate(pRow[1]) || todayKey;
      var pEv = unq(pRow[2]).trim();
      if (!pEv) continue;
      var evGroupKey = pDate + "||" + pEv;
      if (!allIndicesByEvent[evGroupKey]) allIndicesByEvent[evGroupKey] = [];
      allIndicesByEvent[evGroupKey].push(pIdx);
    }

    var latestPendingRowIndexSet = {};
    Object.keys(allIndicesByEvent).forEach(function(evGroupKey) {
      var idxList = allIndicesByEvent[evGroupKey];
      if (!idxList || !idxList.length) return;
      var maxRowIdx = idxList[idxList.length - 1];
      var latestHash = unq(vals[maxRowIdx][5]).trim();
      var currentMinSeq = parseInt(unq(vals[maxRowIdx][3]).trim(), 10) || 1;
      var latestVersionSet = {};
      latestVersionSet[maxRowIdx] = true;

      for (var pos = idxList.length - 2; pos >= 0; pos--) {
        var candIdx = idxList[pos];
        var candRow = vals[candIdx];
        var candHash = unq(candRow[5]).trim();
        var candSeq = parseInt(unq(candRow[3]).trim(), 10) || 1;
        if (candHash === latestHash && candSeq < currentMinSeq) {
          latestVersionSet[candIdx] = true;
          currentMinSeq = candSeq;
        } else {
          break;
        }
      }

      for (var j = 0; j < idxList.length; j++) {
        var rowIdx = idxList[j];
        var rObj = vals[rowIdx];
        var rSt = unq(rObj[6]).trim();
        if (rSt !== "pending") continue;
        if (latestVersionSet[rowIdx]) {
          latestPendingRowIndexSet[rowIdx] = true;
        } else {
          // 非最新版本的 pending 列：一律不送，在記憶體改為 superseded 並嘗試更新工作表狀態欄（失敗也沒關係，後續輪次仍會從所有狀態識別最新版本）
          rObj[6] = "superseded";
          rObj[10] = scanStampStr;
          supersededCount++;
          try {
            updateRowStatusCells(
              rowIdx,
              "superseded",
              "",
              unq(rObj[8]).trim() || "0",
              unq(rObj[9]).trim(),
              scanStampStr
            );
          } catch (eSup) {}
        }
      }
    });

    // 3. s16 A1 & s31 §2-7：若原本 TG_QUEUE_PENDING !== "1"，掃描發現有待處理列（pending、未通知之 unknown、或待刪除之舊版訊息）時自動修正為 "1"
    if (pendingFlag !== "1") {
      var foundWorkOnScan = vals.some(function(r) {
        var st = unq(r[6]).trim();
        var notified = unq(r[11]).trim();
        return st === "pending" || (st === "unknown" && notified !== "Y");
      }) || collectDeletableOldTelegramRowIndices_(vals, todayKey, unq, fmtRowDate).length > 0;
      if (foundWorkOnScan) {
        try {
          props.setProperty(TG_QUEUE_PENDING_PROP, "1");
          selfHealedFlag = true;
        } catch (eHeal) {}
      }
    }

    // 4. 依序處理最新版本之 pending 列
    for (var i = 0; i < vals.length; i++) {
      var row = vals[i];
      var status = unq(row[6]).trim();
      if (status !== "pending" || !latestPendingRowIndexSet[i]) continue;

      var nbRaw = unq(row[7]).trim();
      if (nbRaw) {
        var nbMs = Number(nbRaw);
        if (isFinite(nbMs) && nbMs > nowMs) {
          continue; // 尚未到達 429 notBefore 時間
        }
      }

      if (processedCount >= maxItems) {
        break;
      }
      // s16 A4：每次呼叫 Telegram API 之前檢查剩餘時間，不足 8 秒就停止本輪
      if (!hasEnoughRemainingTime()) {
        stoppedByBudget = true;
        break;
      }

      var rowDate = fmtRowDate(row[1]);
      var rowEvKey = unq(row[2]).trim();
      var rowHtml = String(row[4] === undefined || row[4] === null ? "" : row[4]);
      if (rowHtml.charAt(0) === "'") rowHtml = rowHtml.substring(1);

      // (a) 解析或建立當日 Topic（在同一把鎖內完成，無巢狀鎖；建立前檢查剩餘時間）
      var topicRes = resolveDailyTopicInLock_(cfg, props, rowDate || todayKey, hasEnoughRemainingTime);
      if (topicRes.stoppedByBudget) {
        stoppedByBudget = true;
        break;
      }

      var stampNow = Utilities.formatDate(nowObj, "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
      if (!topicRes.ok) {
        if (topicRes.error_code === 429) {
          var tWaitSec = topicRes.retry_after || 5;
          updateRowStatusCells(i, "pending", String(nowMs + tWaitSec * 1000), unq(row[8]).trim() || "0", unq(row[9]).trim(), stampNow);
          deferred429Count++;
          break; // 遇 429 不在同一次執行等待
        } else if (topicRes.error === "topic_state_write_failed" || topicRes.error === "topic_prop_read_failed" || topicRes.error === "properties_unavailable") {
          return { ok: false, error: topicRes.error, processed: processedCount, sent: sentCount };
        } else {
          updateRowStatusCells(i, "failed", unq(row[7]).trim(), unq(row[8]).trim() || "0", unq(row[9]).trim(), stampNow);
          failedCount++;
          processedCount++;
          continue;
        }
      }

      // s16 A4：在寫入 sending 與呼叫 sendMessage 之前再次檢查剩餘時間（因為前面可能剛執行過 createForumTopic）
      if (!hasEnoughRemainingTime()) {
        stoppedByBudget = true;
        break;
      }

      // (b) D-T4 & s16 A1：送出前只把該列狀態欄（G~K 欄）寫成 sending（若狀態寫入失敗則絕不呼叫外部 API）
      var attempts = (parseInt(unq(row[8]), 10) || 0) + 1;
      try {
        updateRowStatusCells(i, "sending", unq(row[7]).trim(), String(attempts), unq(row[9]).trim(), stampNow);
        if (typeof SpreadsheetApp.flush === "function") SpreadsheetApp.flush();
      } catch (eWriteSending) {
        return {
          ok: false,
          error: "queue_sending_state_write_failed",
          processed: processedCount,
          sent: sentCount
        };
      }

      // (c) 組裝最終傳送文字（若當日主題結果不明，標題前加註「（主題建立結果不明）」，且不帶 message_thread_id）
      var finalHtml = rowHtml;
      if (topicRes.topicUnknown && finalHtml.indexOf("（主題建立結果不明）") === -1) {
        if (finalHtml.indexOf("<b>") === 0) {
          finalHtml = "<b>（主題建立結果不明）" + finalHtml.slice(3);
        } else {
          finalHtml = "<b>（主題建立結果不明）</b>" + finalHtml;
        }
      }

      var msgPayload = {
        chat_id: cfg.chatId,
        text: finalHtml,
        parse_mode: "HTML",
        disable_web_page_preview: true
      };
      if (!topicRes.topicUnknown && topicRes.threadId) {
        msgPayload.message_thread_id = topicRes.threadId;
      }

      var sendRes = telegramApiCallWithRetry_(cfg.token, "sendMessage", msgPayload);
      processedCount++;
      var afterStamp = Utilities.formatDate(getStampDate(), "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");

      if (sendRes.ok) {
        updateRowStatusCells(
          i,
          "sent",
          "",
          String(attempts),
          sendRes.message_id !== null ? String(sendRes.message_id) : "",
          afterStamp
        );
        sentCount++;
      } else if (sendRes.unknownRemoteState) {
        // D-T4 & D-T10：網路錯誤、逾時等結果不明的情況，改成 unknown（第 12 欄「已通知」維持空白，交由下方 D-T10 流程彙整通知）
        updateRowStatusCells(i, "unknown", "", String(attempts), unq(row[9]).trim(), afterStamp);
        unknownCount++;
      } else if (sendRes.error_code === 429) {
        // D-T4：429 依 retry_after 設定 notBefore，狀態回到 pending，不在同一次執行中等待
        var waitSec = sendRes.retry_after || 5;
        updateRowStatusCells(i, "pending", String(nowMs + waitSec * 1000), String(attempts), unq(row[9]).trim(), afterStamp);
        deferred429Count++;
        break;
      } else {
        // D-T4：其他 4xx 改成 failed
        updateRowStatusCells(i, "failed", unq(row[7]).trim(), String(attempts), unq(row[9]).trim(), afterStamp);
        failedCount++;
      }
    }

    // 4b. s31 §2 & s31b §2~§4：在發送之後，針對整份重送白名單事件（diag_defense..diag_break2、finmind_*），
    //     若最新版本的所有分段皆已 sent，刪除同一（日期，事件鍵）較舊版本（雜湊不同、狀態 sent 或已通知之 unknown、有 message_id）的訊息；
    //     刪除嘗試次數只讀寫第 13 欄（缺欄視為 0），與第 9 欄發送嘗試次數完全分開
    var deletableRowIndices = collectDeletableOldTelegramRowIndices_(vals, todayKey, unq, fmtRowDate);
    for (var dPos = 0; dPos < deletableRowIndices.length; dPos++) {
      var dIdx = deletableRowIndices[dPos];
      var dRow = vals[dIdx];
      var dSt = unq(dRow[6]).trim();
      var dNbRaw = unq(dRow[7]).trim();
      var dMsgId = unq(dRow[9]).trim();
      var dStampRaw = unq(dRow[10]).trim();
      var prevDelAttempts = parseInt(unq(dRow[12]).trim(), 10) || 0;

      // (a) s31 §2-3 & s31b §4.2：舊列更新時間（送出時間）缺失、無法解析、晚於現在、或距今超過 47 小時，保守標記 delete_skipped，不呼叫 API
      var dSentMs = parseTelegramQueueStampMs_(dRow[10]);
      if (!isFinite(dSentMs) || dSentMs > nowMs || (nowMs - dSentMs) > TG_DELETE_MAX_AGE_MS) {
        var skipStamp = Utilities.formatDate(getStampDate(), "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
        try {
          updateRowDeleteCells(dIdx, "delete_skipped", "", prevDelAttempts, skipStamp);
          deleteSkippedCount++;
        } catch (eSkipWr) {
          Logger.log("⚠️ processTelegramQueue_ delete_skipped 寫入失敗: " + redactTelegramSecrets_(String((eSkipWr && eSkipWr.message) || eSkipWr)));
        }
        continue;
      }

      // (b) s31b §2：只依第 13 欄「刪除嘗試次數」檢查是否已達 3 次上限
      if (prevDelAttempts >= TG_DELETE_MAX_ATTEMPTS) {
        var exStamp = Utilities.formatDate(getStampDate(), "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
        try {
          updateRowDeleteCells(dIdx, "delete_failed", "", prevDelAttempts, exStamp);
          deleteFailedCount++;
        } catch (eExWr) {
          Logger.log("⚠️ processTelegramQueue_ delete_failed 寫入失敗: " + redactTelegramSecrets_(String((eExWr && eExWr.message) || eExWr)));
        }
        continue;
      }

      // (c) 檢查 429 notBefore 延後時間
      if (dNbRaw && dNbRaw !== "0") {
        var dNbMs = Number(dNbRaw);
        if (isFinite(dNbMs) && dNbMs > nowMs) {
          continue;
        }
      }

      // (d) s31 §2-6：每輪最多刪除 20 則，且受既有時間預算約束
      if (deletedApiCallCount >= maxDeletes) {
        break;
      }
      if (!hasEnoughRemainingTime()) {
        stoppedByBudget = true;
        break;
      }

      // (e) s31d §2：每列刪除前先把第 13 欄刪除嘗試次數 +1 並寫回；寫入成功才呼叫 deleteMessage，寫入失敗則本輪不呼叫 API，留到下一輪
      var curDelAttempts = prevDelAttempts + 1;
      try {
        writeRowDeleteAttempt(dIdx, curDelAttempts);
        SpreadsheetApp.flush();
      } catch (eWriteDelAtt) {
        Logger.log("⚠️ processTelegramQueue_ 刪除嘗試次數寫入失敗，本輪略過: " + redactTelegramSecrets_(String((eWriteDelAtt && eWriteDelAtt.message) || eWriteDelAtt)));
        continue;
      }

      var delMsgIdVal = /^\d+$/.test(dMsgId) ? parseInt(dMsgId, 10) : dMsgId;
      var delRes = telegramApiCallWithRetry_(cfg.token, "deleteMessage", {
        chat_id: cfg.chatId,
        message_id: delMsgIdVal
      });
      deletedApiCallCount++;
      var afterDelStamp = Utilities.formatDate(getStampDate(), "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
      var isMsgNotFound = !delRes.ok && /message[_\s]+to[_\s]+delete[_\s]+not[_\s]+found|message not found/i.test(String(delRes.description || ""));

      try {
        if (delRes.ok || isMsgNotFound) {
          updateRowDeleteCells(dIdx, "deleted", "", curDelAttempts, afterDelStamp);
          deletedCount++;
        } else if (delRes.error_code === 429 || delRes.unknownRemoteState || delRes.error_code >= 500 || delRes.error_code === 0) {
          // s31 §2-4：429、5xx、網路錯誤留給下一輪重試；每列最多嘗試 3 次，達 3 次標記 delete_failed
          if (curDelAttempts >= TG_DELETE_MAX_ATTEMPTS) {
            updateRowDeleteCells(dIdx, "delete_failed", "", curDelAttempts, afterDelStamp);
            deleteFailedCount++;
          } else if (delRes.error_code === 429) {
            var delWaitSec = delRes.retry_after || 5;
            updateRowDeleteCells(dIdx, dSt, String(nowMs + delWaitSec * 1000), curDelAttempts, dStampRaw || afterDelStamp);
            deferred429Count++;
            break;
          } else {
            updateRowDeleteCells(dIdx, dSt, "0", curDelAttempts, dStampRaw || afterDelStamp);
          }
        } else {
          // 其他 400 / 4xx 錯誤：標記 delete_failed，不重試
          updateRowDeleteCells(dIdx, "delete_failed", "", curDelAttempts, afterDelStamp);
          deleteFailedCount++;
        }
      } catch (eWriteDelSt) {
        Logger.log("⚠️ processTelegramQueue_ 刪除後狀態寫回失敗，留待下一輪重試: " + redactTelegramSecrets_(String((eWriteDelSt && eWriteDelSt.message) || eWriteDelSt)));
        if (delRes.error_code === 429) {
          deferred429Count++;
          break;
        }
      }
    }

    // 5. D-T10 & s31 §2-7：持鎖時找出狀態為 unknown 且「已通知」（第 12 欄）空白的列，並檢查是否仍有 pending / sending 列或待刪除舊列
    for (var k = 0; k < vals.length; k++) {
      var stAfter = unq(vals[k][6]).trim();
      var notifiedAfter = unq(vals[k][11]).trim();
      if (stAfter === "pending" || stAfter === "sending") {
        stillPendingRows = true;
      } else if (stAfter === "unknown" && notifiedAfter !== "Y") {
        unnotifiedUnknownRows.push({
          sheetRow: k + 2,
          rowId: unq(vals[k][0]).trim(),
          rowDate: fmtRowDate(vals[k][1]) || todayKey,
          rowEvKey: unq(vals[k][2]).trim(),
          rowSeq: unq(vals[k][3]).trim() || "1"
        });
      }
    }
    if (!stillPendingRows && collectDeletableOldTelegramRowIndices_(vals, todayKey, unq, fmtRowDate).length > 0) {
      stillPendingRows = true;
    }

    var keepFlagActive = stillPendingRows || unnotifiedUnknownRows.length > 0;
    try {
      props.setProperty(TG_QUEUE_PENDING_PROP, keepFlagActive ? "1" : "0");
      if (!keepFlagActive && !isPeriodicScan) {
        if (typeof props.deleteProperty === "function") {
          props.deleteProperty(TG_QUEUE_LAST_SCAN_PROP);
        } else {
          props.setProperty(TG_QUEUE_LAST_SCAN_PROP, "");
        }
      }
    } catch (ePend) {}
  } finally {
    try { lock.releaseLock(); } catch (eRel) {}
  }

  // 6. D-T10 (s16c #3 & s17 追加)：釋放鎖後，把 unknown 且未通知的列依序分組（每組摘要長度 <= INTEL_SUMMARY_MAX_LEN = 1,500 字），每組寫一則通知；
  //    只有在 written > 0 或該批通知已以相同內容存在 (duplicates > 0) 時，才把對應的列標成 Y；
  //    若是 droppedByCap（因每日 50 筆上限而略過），則不標記 Y，改寫入一則固定標題「【通知】今日通知已達上限，部分 Telegram 異常未列出」（取代當天最舊的一則通知），並在 TG_QUEUE_PENDING 留下待處理狀態
  var noticesFlushed = false;
  var notifiedRowCount = 0;
  var noticeBatchesCount = 0;
  var noticeDroppedByCap = false;
  var capNoticeWriteError = "";
  if (unnotifiedUnknownRows.length > 0 && opts.simulateInterruptBeforeNotice !== true) {
    if (typeof opts.onBeforeNoticeWrite === "function") {
      try { opts.onBeforeNoticeWrite(unnotifiedUnknownRows.slice()); } catch (eHook) {}
    }

    var noticeBatches = buildUnknownNoticeBatches_(unnotifiedUnknownRows, INTEL_SUMMARY_MAX_LEN);
    noticeBatchesCount = noticeBatches.length;
    var allBatchesOk = true;

    for (var bIdx = 0; bIdx < noticeBatches.length; bIdx++) {
      var batch = noticeBatches[bIdx];
      var writeNoticeRes = null;
      try {
        writeNoticeRes = writeIntelPart_("通知", todayKey, "盤後", [batch.noticeItem], null, { skipTelegramEnqueue: true });
      } catch (eUnkNot) {
        writeNoticeRes = { ok: false, error: String((eUnkNot && eUnkNot.message) || eUnkNot) };
      }

      if (!writeNoticeRes || writeNoticeRes.ok !== true) {
        allBatchesOk = false;
        break; // 失敗就立即停止，該組與後續組別留給下一輪
      }

      var wasWrittenOrDuplicate = (Number(writeNoticeRes.written) > 0 || Number(writeNoticeRes.duplicates) > 0) &&
        !(Number(writeNoticeRes.droppedByCap) > 0);
      if (!wasWrittenOrDuplicate) {
        allBatchesOk = false;
        if (Number(writeNoticeRes.droppedByCap) > 0) {
          noticeDroppedByCap = true;
          var remainingUnnotified = Math.max(1, unnotifiedUnknownRows.length - notifiedRowCount);
          var capOverflowNotice = {
            cat: "待查證",
            code: "",
            name: "",
            title: "【通知】今日通知已達上限，部分 Telegram 異常未列出",
            summary: "今日（" + todayKey + "）每日情報之【通知】已達 50 筆上限，尚有 " + remainingUnnotified + " 筆 Telegram 狀態不明（unknown）紀錄未能寫入，請查看『TG佇列』工作表與 Telegram 群組確認。",
            value: "通知達 50 筆上限",
            url: "",
            src: "Telegram佇列監控",
            level: "官方",
            tc: "",
            verify: true
          };
          var capRes = null;
          try {
            capRes = writeIntelPart_("通知", todayKey, "盤後", [capOverflowNotice], null, {
              skipTelegramEnqueue: true,
              replaceOldestOnCap: true
            });
          } catch (eCapNot) {
            capRes = { ok: false, error: String((eCapNot && eCapNot.message) || eCapNot) };
          }
          if (!capRes || capRes.ok !== true || (!(Number(capRes.written) > 0) && !(Number(capRes.duplicates) > 0))) {
            capNoticeWriteError = (capRes && capRes.error) ? String(capRes.error) : "cap_notice_write_failed";
          }
        }
        break; // 因每日 50 筆上限略過：不標記 Y，立即停止並留給下一輪
      }

      var lockAfter = null;
      try { lockAfter = LockService.getScriptLock(); } catch (eLa) {}
      if (!lockAfter || typeof lockAfter.tryLock !== "function" || !lockAfter.tryLock(5000)) {
        allBatchesOk = false;
        break;
      }

      try {
        var ssAfter = SpreadsheetApp.getActiveSpreadsheet();
        var shAfter = ssAfter ? ssAfter.getSheetByName(TG_QUEUE_SHEET_NAME) : null;
        if (shAfter && shAfter.getLastRow() >= 2) {
          var lastRowAfter = shAfter.getLastRow();
          var valsAfter = shAfter.getRange(2, 1, lastRowAfter - 1, TG_QUEUE_HEADERS.length).getValues();
          var batchTargetIdMap = {};
          batch.rows.forEach(function(u) {
            if (u.rowId) batchTargetIdMap[u.rowId] = true;
          });

          for (var rIdx = 0; rIdx < valsAfter.length; rIdx++) {
            var curRow = valsAfter[rIdx];
            var curId = unq(curRow[0]).trim();
            var curSt = unq(curRow[6]).trim();
            var isTarget = (curId && batchTargetIdMap[curId]) ||
              (!curId && batch.rows.some(function(u) { return u.sheetRow === (rIdx + 2); }));
            if (isTarget && curSt === "unknown") {
              // 只把這一組實際寫入成功的列第 12 欄「已通知」改成 Y，絕不觸碰其他組別或其他列
              shAfter.getRange(rIdx + 2, 12, 1, 1).setValues([["Y"]]);
              curRow[11] = "Y";
            }
          }

          notifiedRowCount += batch.rows.length;
          var anyRemainingAfter = false;
          for (var mIdx = 0; mIdx < valsAfter.length; mIdx++) {
            var mSt = unq(valsAfter[mIdx][6]).trim();
            var mNotified = unq(valsAfter[mIdx][11]).trim();
            if (mSt === "pending" || mSt === "sending" || (mSt === "unknown" && mNotified !== "Y")) {
              anyRemainingAfter = true;
              break;
            }
          }
          if (!anyRemainingAfter && collectDeletableOldTelegramRowIndices_(valsAfter, todayKey, unq, fmtRowDate).length > 0) {
            anyRemainingAfter = true;
          }
          stillPendingRows = anyRemainingAfter;
          try {
            props.setProperty(TG_QUEUE_PENDING_PROP, anyRemainingAfter ? "1" : "0");
            if (!anyRemainingAfter && !isPeriodicScan) {
              if (typeof props.deleteProperty === "function") {
                props.deleteProperty(TG_QUEUE_LAST_SCAN_PROP);
              } else {
                props.setProperty(TG_QUEUE_LAST_SCAN_PROP, "");
              }
            }
          } catch (eUpdFlag) {}
        }
      } finally {
        try { lockAfter.releaseLock(); } catch (eRel2) {}
      }
    }

    if (allBatchesOk && notifiedRowCount === unnotifiedUnknownRows.length) {
      noticesFlushed = true;
    } else {
      // 有未完成批次：確保 TG_QUEUE_PENDING="1"，讓下一輪繼續補寫剩餘組別
      try { props.setProperty(TG_QUEUE_PENDING_PROP, "1"); } catch (eKeepFlag) {}
    }
  }

  var remainingNoticeRowsCount = Math.max(0, unnotifiedUnknownRows.length - notifiedRowCount);
  var hasMorePending = stillPendingRows || remainingNoticeRowsCount > 0;
  if (capNoticeWriteError) {
    try { props.setProperty(TG_QUEUE_PENDING_PROP, "1"); } catch (eCapFlag) {}
    return {
      ok: false,
      error: capNoticeWriteError,
      skipped: false,
      processed: processedCount,
      sent: sentCount,
      unknown: unknownCount,
      staleSendingRecovered: staleSendingRecoveredCount,
      superseded: supersededCount,
      failed: failedCount,
      deferred429: deferred429Count,
      rateLimited: deferred429Count,
      deleted: deletedCount,
      deleteSkipped: deleteSkippedCount,
      deleteFailed: deleteFailedCount,
      stoppedByBudget: stoppedByBudget,
      selfHealedFlag: selfHealedFlag,
      isPeriodicScan: isPeriodicScan,
      isTradingHours: isTradingHours,
      maxItemsUsed: maxItems,
      noticeBatchesCount: noticeBatchesCount,
      notifiedRowCount: notifiedRowCount,
      noticeDroppedByCap: noticeDroppedByCap,
      noticesPendingCount: remainingNoticeRowsCount,
      hasMorePending: true
    };
  }
  return {
    ok: true,
    skipped: false,
    processed: processedCount,
    sent: sentCount,
    unknown: unknownCount,
    staleSendingRecovered: staleSendingRecoveredCount,
    superseded: supersededCount,
    failed: failedCount,
    deferred429: deferred429Count,
    rateLimited: deferred429Count,
    deleted: deletedCount,
    deleteSkipped: deleteSkippedCount,
    deleteFailed: deleteFailedCount,
    stoppedByBudget: stoppedByBudget,
    selfHealedFlag: selfHealedFlag,
    isPeriodicScan: isPeriodicScan,
    isTradingHours: isTradingHours,
    maxItemsUsed: maxItems,
    noticeBatchesCount: noticeBatchesCount,
    notifiedRowCount: notifiedRowCount,
    noticeDroppedByCap: noticeDroppedByCap,
    noticesPendingCount: remainingNoticeRowsCount,
    hasMorePending: Boolean(hasMorePending)
  };
}

/**
 * 階段 T (s16 A3) 純函式：遮罩超級群組名稱（只留前 2 字加「…」，例如「台股…」），避免群組名稱含敏感資訊寫入日誌
 */
function maskTelegramGroupTitle_(rawTitle) {
  var s = redactTelegramSecrets_(String(rawTitle === undefined || rawTitle === null ? "" : rawTitle).trim());
  if (!s) return "(無…";
  var chars = Array.from(s);
  return chars.slice(0, 2).join("") + "…";
}

/**
 * 階段 T (D-T6, s16 A3 & A5)：由使用者在 Apps Script 編輯器手動執行：呼叫 getUpdates，只在日誌列出遮罩後的超級群組名稱（前 2 字加「…」）與 chat_id，絕不輸出 token
 * - s16 A5：此函式屬於手動探索工具，允許在總開關 TELEGRAM_ENABLED 未啟用時由使用者在編輯器執行
 * - 透過 Web App run 取得時，logs 一律由 redactTelegramSecrets_ 遮罩其中的群組 ID
 */
function telegramDiscoverChatId() {
  var props = null;
  try { props = PropertiesService.getScriptProperties(); } catch (eP) {}
  var token = props ? String(props.getProperty("TELEGRAM_BOT_TOKEN") || "").trim() : "";
  if (!token) {
    Logger.log("Telegram 尚未設定 TELEGRAM_BOT_TOKEN，無法查詢超級群組 chat_id。");
    return { ok: false, skipped: true, reason: "missing_bot_token" };
  }

  var url = "https://api.telegram.org/bot" + token + "/getUpdates";
  var resp = null;
  try {
    resp = UrlFetchApp.fetch(url, {
      method: "get",
      muteHttpExceptions: true,
      followRedirects: false
    });
  } catch (eNet) {
    Logger.log("⚠️ telegramDiscoverChatId 網路異常: " + redactTelegramSecrets_(String((eNet && eNet.message) || eNet)));
    return { ok: false, error: "network_error" };
  }

  var code = 0;
  var text = "";
  try { code = Number(resp.getResponseCode()) || 0; } catch (eC) {}
  try { text = String(resp.getContentText() || ""); } catch (eT) {}
  var parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch (eJ) {}

  if (code !== 200 || !parsed || parsed.ok !== true || !Array.isArray(parsed.result)) {
    Logger.log("⚠️ telegramDiscoverChatId 失敗 (status=" + code + ")");
    return { ok: false, error: "http_" + (code || "unknown") };
  }

  var seen = {};
  var count = 0;
  parsed.result.forEach(function(upd) {
    if (!upd || typeof upd !== "object") return;
    var candidates = [
      upd.message && upd.message.chat,
      upd.edited_message && upd.edited_message.chat,
      upd.channel_post && upd.channel_post.chat,
      upd.my_chat_member && upd.my_chat_member.chat,
      upd.chat_member && upd.chat_member.chat
    ];
    candidates.forEach(function(ch) {
      if (!ch || typeof ch !== "object") return;
      if (ch.type !== "supergroup") return;
      var cid = String(ch.id || "").trim();
      if (!cid || seen[cid]) return;
      seen[cid] = true;
      count++;
      var maskedTitle = maskTelegramGroupTitle_(ch.title || "(無名稱)");
      Logger.log("超級群組：" + maskedTitle + "｜chat_id=" + cid);
    });
  });

  if (count === 0) {
    Logger.log("未在最近的 getUpdates 中找到超級群組訊息，請先在目標超級群組發送一則訊息後再試。");
  }
  return {
    ok: true,
    supergroupCount: count,
    note: "超級群組名稱（已遮罩）與 chat_id 已列於 Apps Script 執行紀錄（不經回應回傳）"
  };
}

/**
 * 階段 T：將一則測試訊息放進 TG佇列（供上線時由 Head 事先通知使用者後執行）
 */
function telegramSendTestMessage(nowOverride) {
  var dt = (nowOverride instanceof Date) ? nowOverride : new Date();
  var todayKey = Utilities.formatDate(dt, "Asia/Taipei", "yyyy/MM/dd");
  var body = "這是一則系統連線測試訊息，確認每日主題（Topic）與佇列發送正常。";
  return enqueueTelegramEvent_("test_message", "🔔【系統測試】Telegram 每日摘要連線測試", [tgEscapeHtml_(body)], todayKey);
}

/**
 * 階段 T：讀取並格式化錢袋 1、錢袋 2、合計之今日損益、總市值、未實現損益（金額格式沿用前端千分位，不含股數、成本或交易明細）
 */
function readPocketAmountsForTelegram_() {
  var fmtSignedMoney = function(n) {
    var val = Math.round(Number(n) || 0);
    if (val > 0) return "+$" + val.toLocaleString();
    if (val < 0) return "-$" + Math.abs(val).toLocaleString();
    return "$0";
  };
  var fmtUnsignedMoney = function(n) {
    var val = Math.round(Number(n) || 0);
    return "$" + val.toLocaleString();
  };
  var lines = [];
  var pocketDefs = [
    { key: "1", label: "錢袋 1" },
    { key: "2", label: "錢袋 2" },
    { key: "combined", label: "合計" }
  ];

  pocketDefs.forEach(function(pd) {
    try {
      var d = getMobileWatchlistData(false, "holdings", pd.key);
      var p = (d && d.portfolio) || {};
      var nums = p.nums || {};
      var todayStr = fmtSignedMoney(nums.today);
      var todayRateStr = p.todayRate ? ("（" + String(p.todayRate) + "）") : "";
      var valStr = fmtUnsignedMoney(nums.totalValue);
      var unrStr = fmtSignedMoney(nums.unrealized);
      var unrRateStr = p.unrealizedRate ? ("（" + String(p.unrealizedRate) + "）") : "";
      lines.push(
        "・" + tgEscapeHtml_(pd.label) + "：今日損益 <b>" + tgEscapeHtml_(todayStr + todayRateStr) + "</b>" +
        "｜總市值 " + tgEscapeHtml_(valStr) +
        "｜未實現 " + tgEscapeHtml_(unrStr + unrRateStr)
      );
    } catch (ePk) {}
  });
  return lines;
}

/**
 * 階段 T 純函式：解析立破分級數值（0~3）
 */
function parseStandBreakLevelNum_(statusStr, prefixChar) {
  var s = String(statusStr || "").trim();
  if (!s || s === "無") return 0;
  var re = new RegExp(prefixChar + "\\s*([123])");
  var m = s.match(re);
  return m ? parseInt(m[1], 10) : 0;
}

/**
 * 階段 T & s20 §1：讀取舊版體檢快照屬性 TG_DIAG_SNAPSHOT（僅作為「體檢快照」工作表尚無前一日資料時的遷移讀取退路；新版不再寫入此屬性）
 */
function readTelegramDiagSnapshots_() {
  try {
    var props = PropertiesService.getScriptProperties();
    if (!props) return { byDate: {} };
    var raw = props.getProperty(TG_DIAG_SNAPSHOT_PROP);
    if (!raw) return { byDate: {} };
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.byDate || typeof parsed.byDate !== "object") {
      return { byDate: {} };
    }
    return parsed;
  } catch (e) {
    return { byDate: {} };
  }
}

/**
 * s20 §1：從體檢項目擷取數值型防守價
 */
function extractDiagDefensePriceNum_(it) {
  if (!it || typeof it !== "object") return null;
  var defNum = (it.signal && typeof it.signal.defensePrice === "number")
    ? it.signal.defensePrice
    : (it.nextDay && typeof it.nextDay.defensePrice === "number" ? it.nextDay.defensePrice : null);
  if (defNum === null && it.defensePriceText && it.defensePriceText !== "-") {
    var mDef = String(it.defensePriceText).replace(/^'/, "").trim().match(/^([0-9]+(?:\.[0-9]+)?)/);
    if (mDef) defNum = parseFloat(mDef[1]);
  }
  return (typeof defNum === "number" && isFinite(defNum) && defNum > 0) ? defNum : null;
}

/**
 * s20c §2 & §4.7 純函式：檢查快照日期字串是否為合法日曆日且為交易日（isTradingDay_）
 */
function isValidSnapshotTradingDate_(dateStr) {
  var s = String(dateStr || "").replace(/^'/, "").trim();
  var m = s.match(/^(\d{4})\/(\d{2})\/(\d{2})$/);
  if (!m) return false;
  var y = parseInt(m[1], 10);
  var mo = parseInt(m[2], 10);
  var d = parseInt(m[3], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  var dtCheck = new Date(Date.UTC(y, mo - 1, d, 4, 0, 0));
  if (
    dtCheck.getUTCFullYear() !== y ||
    dtCheck.getUTCMonth() + 1 !== mo ||
    dtCheck.getUTCDate() !== d
  ) {
    return false;
  }
  var dt = alertKeyToDate_(s);
  if (!dt || isNaN(dt.getTime())) return false;
  return Boolean(isTradingDay_(dt));
}

var DIAG_SNAPSHOT_LAST_PROP = "DIAG_SNAPSHOT_LAST";

/**
 * s20e §3：寫入快照執行觀測屬性 DIAG_SNAPSHOT_LAST（只含日期、時間、結果代碼和列數，不含股票內容；寫入失敗時忽略並只記一行日誌）
 */
function writeDiagSnapshotLastStatus_(statusObj) {
  try {
    var props = PropertiesService.getScriptProperties();
    if (!props) return false;
    var payload = {
      date: String((statusObj && statusObj.date) || ""),
      at: String((statusObj && statusObj.at) || Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd HH:mm:ss")),
      result: String((statusObj && statusObj.result) || "skipped"),
      rows: Number((statusObj && statusObj.rows) || 0) || 0,
      prevRowsMigrated: Number((statusObj && statusObj.prevRowsMigrated) || 0) || 0
    };
    props.setProperty(DIAG_SNAPSHOT_LAST_PROP, JSON.stringify(payload));
    return true;
  } catch (eW) {
    Logger.log("⚠️ 寫入 DIAG_SNAPSHOT_LAST 失敗: error_type=status_prop_write_error");
    return false;
  }
}

/**
 * s20 §1 & s20c §1~§2 & s20e §3：將體檢快照（含遷移補齊之前一交易日列與今日列）寫入隱藏工作表「體檢快照」
 * - 沿用 s16 A5：TELEGRAM_ENABLED !== "Y" 時不寫快照
 * - 工作表不存在時靜默略過、記一行日誌，不得自動建立工作表或讓體檢失敗
 * - 以「日期＋代號」upsert（同日重跑覆蓋同一檔，不重複加列）；讀取既有列時以「日期＋代號」去重，先出現的為準
 * - 只保留最近 10 個有效交易日（DIAG_SNAPSHOT_KEEP_DAYS = 10），休市日與異常日期略過不拋錯
 * - s20c §2 安全寫入：不先 clearContent；先把完整新表一次 setValues 寫到第 2 列起的範圍直接覆蓋，成功後若新表比舊表短才用一次 clearContent 清掉多出來的尾端列
 * - s20e §3：每次結束時（成功、失敗或略過）寫入獨立屬性 DIAG_SNAPSHOT_LAST
 */
function saveTelegramDiagSnapshotForDay_(todayKey, todayItems, ssOpt, nowStampOpt, extraDayBatchesOpt) {
  var normToday = equityDateKey_(todayKey);
  var stampStr = nowStampOpt
    ? String(nowStampOpt).trim()
    : Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
  var cfg = getTelegramConfig_();
  if (!cfg.enabled) {
    writeDiagSnapshotLastStatus_({
      date: normToday || String(todayKey || ""),
      at: stampStr,
      result: "skipped",
      rows: 0,
      prevRowsMigrated: 0
    });
    return false;
  }
  if (!normToday || !Array.isArray(todayItems) || !todayItems.length) {
    writeDiagSnapshotLastStatus_({
      date: normToday || String(todayKey || ""),
      at: stampStr,
      result: "skipped",
      rows: 0,
      prevRowsMigrated: 0
    });
    return false;
  }

  var attemptedRows = Array.isArray(todayItems) ? todayItems.length : 0;
  var prevMigratedCount = 0;
  try {
    var ss = ssOpt || SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss ? ss.getSheetByName(DIAG_SNAPSHOT_SHEET_NAME) : null;
    if (!sh) {
      Logger.log("⚠️ 體檢快照 工作表尚未建立，略過快照寫入: error_type=sheet_missing rows=" + attemptedRows);
      writeDiagSnapshotLastStatus_({
        date: normToday,
        at: stampStr,
        result: "sheet_missing",
        rows: attemptedRows,
        prevRowsMigrated: 0
      });
      return false;
    }

    var unq = function(v) {
      var s = String(v === undefined || v === null ? "" : v);
      return s.charAt(0) === "'" ? s.substring(1) : s;
    };
    var f2 = function(v) {
      return (v === null || v === undefined || v === "" || !isFinite(Number(v)) || Number(v) <= 0)
        ? ""
        : Number(Number(v).toFixed(2));
    };

    var byDateRows = {};
    var codeOrderByDate = {};
    var lastRow = sh.getLastRow();
    var oldDataRowCount = lastRow >= 2 ? (lastRow - 1) : 0;
    if (lastRow >= 2) {
      var colCount = Math.min(
        DIAG_SNAPSHOT_HEADERS.length,
        typeof sh.getLastColumn === "function" ? Math.max(1, sh.getLastColumn()) : DIAG_SNAPSHOT_HEADERS.length
      );
      var rawVals = sh.getRange(2, 1, oldDataRowCount, colCount).getValues();
      for (var i = 0; i < rawVals.length; i++) {
        var r = rawVals[i];
        var dStr = normalizeDiagnosisDateCell_(r[0]);
        var c = normalizeCode_(unq(r[1]).trim());
        // s20c §2 & §4.7：略過異常日期與非交易日；同（日期＋代號）去重以先出現的為準
        if (!isValidSnapshotTradingDate_(dStr) || !c) continue;
        if (!byDateRows[dStr]) {
          byDateRows[dStr] = {};
          codeOrderByDate[dStr] = [];
        }
        if (byDateRows[dStr][c]) {
          continue;
        }
        codeOrderByDate[dStr].push(c);
        var rowCopy = new Array(DIAG_SNAPSHOT_HEADERS.length).fill("");
        for (var ci = 0; ci < DIAG_SNAPSHOT_HEADERS.length && ci < r.length; ci++) {
          rowCopy[ci] = r[ci];
        }
        rowCopy[0] = "'" + dStr;
        rowCopy[1] = /^\d+$/.test(c) ? ("'" + c) : intelStr_(c, 20);
        byDateRows[dStr][c] = rowCopy;
      }
    }

    var upsertBatchForDate = function(targetDateKey, batchItems) {
      var normDate = equityDateKey_(targetDateKey);
      if (!isValidSnapshotTradingDate_(normDate) || !Array.isArray(batchItems) || !batchItems.length) return 0;
      if (!byDateRows[normDate]) {
        byDateRows[normDate] = {};
        codeOrderByDate[normDate] = [];
      }
      var count = 0;
      var upsertedCodes = [];
      batchItems.forEach(function(it) {
        if (!it || !it.code) return;
        var c = normalizeCode_(it.code);
        if (!c) return;
        var sCnt = (it.signal && typeof it.signal.standCount === "number")
          ? it.signal.standCount
          : (typeof it.standCount === "number" ? it.standCount : parseStandBreakLevelNum_(it.standStatus, "立"));
        var bCnt = (it.signal && typeof it.signal.breakCount === "number")
          ? it.signal.breakCount
          : (typeof it.breakCount === "number" ? it.breakCount : parseStandBreakLevelNum_(it.breakStatus, "破"));
        var defNum = extractDiagDefensePriceNum_(it);
        if (defNum === null && typeof it.defensePrice === "number" && isFinite(it.defensePrice) && it.defensePrice > 0) {
          defNum = it.defensePrice;
        }
        var closeNum = Number(it.close) || 0;
        var reasonsStr = it.signalReasons !== undefined ? String(it.signalReasons || "") : String(it.reasons || "");
        var dateCell = "'" + normDate;
        var codeCell = /^\d+$/.test(c) ? ("'" + c) : intelStr_(c, 20);

        if (upsertedCodes.indexOf(c) === -1) {
          upsertedCodes.push(c);
        }
        byDateRows[normDate][c] = [
          dateCell,
          codeCell,
          intelStr_(it.name || "", 40),
          intelStr_(it.scopeType || "持股", 20),
          sCnt,
          intelStr_(it.standStatus || "無", 20),
          bCnt,
          intelStr_(it.breakStatus || "無", 20),
          defNum !== null ? f2(defNum) : "",
          closeNum > 0 ? f2(closeNum) : "",
          intelStr_(reasonsStr, 300),
          intelStr_(stampStr, 30)
        ];
        count++;
      });
      // 將本次 upsert 的代號排在該日期最前面，確保清尾失敗時新寫入的列永遠先出現
      var untouchedCodes = (codeOrderByDate[normDate] || []).filter(function(c) {
        return upsertedCodes.indexOf(c) === -1;
      });
      codeOrderByDate[normDate] = upsertedCodes.concat(untouchedCodes);
      return count;
    };

    if (Array.isArray(extraDayBatchesOpt)) {
      extraDayBatchesOpt.forEach(function(b) {
        if (b && b.dateKey && Array.isArray(b.items)) {
          prevMigratedCount += upsertBatchForDate(b.dateKey, b.items);
        }
      });
    }

    var upsertedTodayCount = upsertBatchForDate(normToday, todayItems);
    if (upsertedTodayCount === 0) {
      writeDiagSnapshotLastStatus_({
        date: normToday,
        at: stampStr,
        result: "skipped",
        rows: 0,
        prevRowsMigrated: 0
      });
      return false;
    }

    var allDates = Object.keys(byDateRows).filter(function(d) {
      return isValidSnapshotTradingDate_(d) && Object.keys(byDateRows[d]).length > 0;
    }).sort();
    var keptDates = allDates.length > DIAG_SNAPSHOT_KEEP_DAYS
      ? allDates.slice(allDates.length - DIAG_SNAPSHOT_KEEP_DAYS)
      : allDates;

    var outRows = [];
    keptDates.forEach(function(d) {
      var codes = codeOrderByDate[d] || Object.keys(byDateRows[d]);
      codes.forEach(function(c) {
        if (byDateRows[d][c]) outRows.push(byDateRows[d][c]);
      });
    });
    attemptedRows = upsertedTodayCount;
    if (outRows.length === 0) {
      writeDiagSnapshotLastStatus_({
        date: normToday,
        at: stampStr,
        result: "skipped",
        rows: 0,
        prevRowsMigrated: 0
      });
      return false;
    }

    if (sh.getLastRow() < 1 || (typeof sh.getLastColumn === "function" && sh.getLastColumn() < DIAG_SNAPSHOT_HEADERS.length)) {
      ensureSheetHeaders_(sh, DIAG_SNAPSHOT_HEADERS);
    }
    sh.getRange("A:B").setNumberFormat("@");
    sh.getRange("L:L").setNumberFormat("@");

    // s20c §2：不先清空；先把完整的新表一次 setValues 寫到第 2 列起的範圍直接覆蓋
    sh.getRange(2, 1, outRows.length, DIAG_SNAPSHOT_HEADERS.length).setValues(outRows);

    // setValues 成功後，若新表比舊表短，才用一次 clearContent 清掉多出來的尾端列
    var finalResultCode = "ok";
    if (oldDataRowCount > outRows.length) {
      var extraTailRows = oldDataRowCount - outRows.length;
      try {
        sh.getRange(2 + outRows.length, 1, extraTailRows, DIAG_SNAPSHOT_HEADERS.length).clearContent();
      } catch (eTail) {
        finalResultCode = "tail_clear_error";
        Logger.log("⚠️ 清理 體檢快照 尾端多餘列失敗: error_type=tail_clear_error rows=" + extraTailRows);
      }
    }
    writeDiagSnapshotLastStatus_({
      date: normToday,
      at: stampStr,
      result: finalResultCode,
      rows: upsertedTodayCount,
      prevRowsMigrated: prevMigratedCount
    });
    return true;
  } catch (eS) {
    Logger.log("⚠️ 寫入 體檢快照 失敗: error_type=write_error rows=" + attemptedRows);
    writeDiagSnapshotLastStatus_({
      date: normToday,
      at: stampStr,
      result: "write_error",
      rows: attemptedRows,
      prevRowsMigrated: prevMigratedCount
    });
    return false;
  }
}

/**
 * s20 §1 & s20c §1~§2：讀取前一交易日體檢快照（逐檔合併與遷移持久化）
 * - 讀取「體檢快照」時以「日期＋代號」去重，先出現的為準
 * - 逐檔合併：優先序為 快照表 > 覆寫前「技術體檢」（資料日等於前一交易日）> 舊屬性 TG_DIAG_SNAPSHOT；成立原因以有值的來源為準
 * - 回傳 usedFallback 旗標與 mergedPrevItems，供保存時將合併後的前日列連同今日列放進同一次批次寫入
 */
function loadPrevDiagSnapshotForTelegram_(expectedPrevTradingDay, prevDiagnosisRowsByCode, ssOpt) {
  var expDate = equityDateKey_(expectedPrevTradingDay);
  if (!expDate) {
    return { dateKey: "", map: null, source: "none", usedFallback: false, mergedPrevItems: [] };
  }

  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v);
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };

  var ss = null;
  try { ss = ssOpt || SpreadsheetApp.getActiveSpreadsheet(); } catch (eSs) { ss = null; }

  // 1. 讀取「體檢快照」工作表（以「日期＋代號」去重，先出現的為準）
  var sheetMap = {};
  var codeOrder = [];
  var addCodeOrder = function(c) {
    if (c && codeOrder.indexOf(c) === -1) codeOrder.push(c);
  };

  var sh = ss ? ss.getSheetByName(DIAG_SNAPSHOT_SHEET_NAME) : null;
  if (!sh) {
    Logger.log("⚠️ 體檢快照 工作表尚未建立，略過快照讀取。");
  } else if (sh.getLastRow() >= 2) {
    try {
      var colCount = Math.min(
        DIAG_SNAPSHOT_HEADERS.length,
        typeof sh.getLastColumn === "function" ? Math.max(1, sh.getLastColumn()) : DIAG_SNAPSHOT_HEADERS.length
      );
      var rawVals = sh.getRange(2, 1, sh.getLastRow() - 1, colCount).getValues();
      for (var i = 0; i < rawVals.length; i++) {
        var r = rawVals[i];
        var dStr = normalizeDiagnosisDateCell_(r[0]);
        if (dStr !== expDate) continue;
        var c = normalizeCode_(unq(r[1]).trim());
        if (!c) continue;
        // s20c §2：同（日期＋代號）去重，先出現的為準
        if (sheetMap[c]) continue;
        var sSt = unq(r[5]).trim() || "無";
        var bSt = unq(r[7]).trim() || "無";
        var sCnt = (r[4] !== "" && r[4] !== null && r[4] !== undefined && isFinite(Number(r[4])))
          ? parseInt(r[4], 10)
          : parseStandBreakLevelNum_(sSt, "立");
        var bCnt = (r[6] !== "" && r[6] !== null && r[6] !== undefined && isFinite(Number(r[6])))
          ? parseInt(r[6], 10)
          : parseStandBreakLevelNum_(bSt, "破");
        var rawDef = unq(r[8]).trim();
        var defVal = (rawDef !== "" && rawDef !== "-" && isFinite(Number(rawDef)) && Number(rawDef) > 0)
          ? Number(rawDef)
          : null;
        sheetMap[c] = {
          name: unq(r[2]).trim(),
          scopeType: unq(r[3]).trim() || "持股",
          standCount: sCnt,
          standStatus: sSt,
          breakCount: bCnt,
          breakStatus: bSt,
          defensePrice: defVal,
          close: Number(unq(r[9])) || 0,
          reasons: unq(r[10]).trim()
        };
        addCodeOrder(c);
      }
    } catch (eReadSh) {
      Logger.log("⚠️ 讀取 體檢快照 異常: " + String((eReadSh && eReadSh.message) || eReadSh));
    }
  }

  // 2. 讀取覆寫前的「技術體檢」列（只採資料日 === expDate 且非未更新/過期的列）
  var diagSheetMap = {};
  var prevRowsByCode = (prevDiagnosisRowsByCode && typeof prevDiagnosisRowsByCode === "object")
    ? prevDiagnosisRowsByCode
    : null;
  if (!prevRowsByCode && ss) {
    var shDiag = ss.getSheetByName(DIAGNOSIS_SHEET_NAME);
    if (shDiag && shDiag.getLastRow() >= 2) {
      prevRowsByCode = {};
      var dCols = Math.min(DIAGNOSIS_HEADERS.length, typeof shDiag.getLastColumn === "function" ? Math.max(1, shDiag.getLastColumn()) : DIAGNOSIS_HEADERS.length);
      var dVals = shDiag.getRange(2, 1, shDiag.getLastRow() - 1, dCols).getValues();
      dVals.forEach(function(r) {
        var rc = normalizeCode_(unq(r[0]).trim());
        if (rc && !prevRowsByCode[rc]) prevRowsByCode[rc] = r;
      });
    }
  }
  if (prevRowsByCode) {
    Object.keys(prevRowsByCode).forEach(function(rawC) {
      var c = normalizeCode_(rawC);
      var r = prevRowsByCode[rawC];
      if (!c || !Array.isArray(r)) return;
      var rDate = normalizeDiagnosisDateCell_(r[4]);
      if (rDate !== expDate) return;
      var rBarSrc = unq(r[35]).trim();
      if (rBarSrc === "資料未更新" || rBarSrc === "資料過期") return;

      var rName = unq(r[1]).trim();
      var rScope = unq(r[2]).trim() || "持股";
      var rClose = Number(unq(r[5])) || 0;
      var rStandSt = unq(r[29]).trim() || "無";
      var rBreakSt = unq(r[30]).trim() || "無";
      var rStandCnt = parseStandBreakLevelNum_(rStandSt, "立");
      var rBreakCnt = parseStandBreakLevelNum_(rBreakSt, "破");
      var rReasons = unq(r[31]).trim();
      var rDefTxt = unq(r[32]).trim();
      var rDefNum = null;
      if (rDefTxt && rDefTxt !== "-") {
        var mDef = rDefTxt.match(/^([0-9]+(?:\.[0-9]+)?)/);
        if (mDef) rDefNum = parseFloat(mDef[1]);
      }
      diagSheetMap[c] = {
        name: rName,
        scopeType: rScope,
        standCount: rStandCnt,
        standStatus: rStandSt,
        breakCount: rBreakCnt,
        breakStatus: rBreakSt,
        defensePrice: (typeof rDefNum === "number" && isFinite(rDefNum) && rDefNum > 0) ? rDefNum : null,
        close: rClose,
        reasons: rReasons
      };
      addCodeOrder(c);
    });
  }

  // 3. 讀取舊屬性 TG_DIAG_SNAPSHOT
  var propMap = {};
  var propStore = readTelegramDiagSnapshots_();
  var byDate = (propStore && propStore.byDate) || {};
  if (byDate[expDate] && typeof byDate[expDate] === "object") {
    Object.keys(byDate[expDate]).forEach(function(rawC) {
      var c = normalizeCode_(rawC);
      var pv = byDate[expDate][rawC];
      if (!c || !pv || typeof pv !== "object") return;
      var sSt = String(pv.standStatus || "無");
      var bSt = String(pv.breakStatus || "無");
      var sCnt = typeof pv.standCount === "number" ? pv.standCount : parseStandBreakLevelNum_(sSt, "立");
      var bCnt = typeof pv.breakCount === "number" ? pv.breakCount : parseStandBreakLevelNum_(bSt, "破");
      propMap[c] = {
        name: String(pv.name || ""),
        scopeType: String(pv.scopeType || "持股"),
        standCount: sCnt,
        standStatus: sSt,
        breakCount: bCnt,
        breakStatus: bSt,
        defensePrice: (typeof pv.defensePrice === "number" && isFinite(pv.defensePrice) && pv.defensePrice > 0) ? pv.defensePrice : null,
        close: Number(pv.close) || 0,
        reasons: String(pv.reasons || "")
      };
      addCodeOrder(c);
    });
  }

  // 4. 逐檔合併：優先序 快照表 (sheetMap) > 覆寫前技術體檢 (diagSheetMap) > 舊屬性 (propMap)；成立原因以有值的來源為準
  var outMap = {};
  var mergedPrevItems = [];
  var usedFallback = false;
  var hasSheetAny = Object.keys(sheetMap).length > 0;
  var hasPropAny = Object.keys(propMap).length > 0;
  var hasDiagAny = Object.keys(diagSheetMap).length > 0;

  codeOrder.forEach(function(c) {
    var fromSh = sheetMap[c] || null;
    var fromDiag = diagSheetMap[c] || null;
    var fromProp = propMap[c] || null;
    var primary = fromSh || fromDiag || fromProp;
    if (!primary) return;

    var pickedName = (fromSh && fromSh.name) || (fromDiag && fromDiag.name) || (fromProp && fromProp.name) || "";
    var pickedScope = (fromSh && fromSh.scopeType) || (fromDiag && fromDiag.scopeType) || (fromProp && fromProp.scopeType) || "持股";
    var pickedReasons = (fromSh && fromSh.reasons) || (fromDiag && fromDiag.reasons) || (fromProp && fromProp.reasons) || "";
    var pickedDef = (fromSh && fromSh.defensePrice !== null && fromSh.defensePrice !== undefined)
      ? fromSh.defensePrice
      : ((fromDiag && fromDiag.defensePrice !== null && fromDiag.defensePrice !== undefined)
          ? fromDiag.defensePrice
          : (fromProp ? fromProp.defensePrice : null));
    var pickedClose = (fromSh && fromSh.close > 0)
      ? fromSh.close
      : ((fromDiag && fromDiag.close > 0) ? fromDiag.close : ((fromProp && fromProp.close > 0) ? fromProp.close : 0));

    if (!fromSh) {
      usedFallback = true;
    } else if (!fromSh.reasons && pickedReasons) {
      usedFallback = true;
    }

    var mergedEntry = {
      name: pickedName,
      scopeType: pickedScope,
      standCount: primary.standCount,
      standStatus: primary.standStatus,
      breakCount: primary.breakCount,
      breakStatus: primary.breakStatus,
      defensePrice: pickedDef,
      close: pickedClose,
      reasons: pickedReasons
    };
    outMap[c] = mergedEntry;
    mergedPrevItems.push({
      code: c,
      name: mergedEntry.name,
      scopeType: mergedEntry.scopeType,
      close: mergedEntry.close,
      standCount: mergedEntry.standCount,
      standStatus: mergedEntry.standStatus,
      breakCount: mergedEntry.breakCount,
      breakStatus: mergedEntry.breakStatus,
      defensePrice: mergedEntry.defensePrice,
      signal: {
        standCount: mergedEntry.standCount,
        breakCount: mergedEntry.breakCount,
        defensePrice: mergedEntry.defensePrice
      },
      signalReasons: mergedEntry.reasons
    });
  });

  if (Object.keys(outMap).length === 0) {
    return { dateKey: "", map: null, source: "none", usedFallback: false, mergedPrevItems: [] };
  }
  var source = hasSheetAny ? "sheet" : (hasPropAny ? "property" : (hasDiagAny ? "diag_sheet" : "none"));
  return {
    dateKey: expDate,
    map: outMap,
    source: source,
    usedFallback: usedFallback,
    mergedPrevItems: mergedPrevItems
  };
}

/**
 * 階段 T (D-T7) 純函式：依 isTradingDay_ 推算指定日期（yyyy/MM/dd）的前一交易日
 */
function getExpectedPrevTradingDay_(todayKey) {
  var normToday = equityDateKey_(todayKey);
  if (!normToday) return "";
  var cur = normToday;
  for (var step = 0; step < 30; step++) {
    cur = alertShiftDays_(cur, -1);
    var dt = alertKeyToDate_(cur);
    if (dt && isTradingDay_(dt)) {
      return cur;
    }
  }
  return "";
}

/**
 * 階段 T (D-T5 & D-T7) 純函式：比對今日體檢結果與前一交易日快照，並產生區塊陣列（每檔股票一個獨立區塊，方便按區塊切分）
 * - D-T7：只有快照的日期等於依 isTradingDay_ 推算出的前一交易日時才比較，否則寫「前一交易日無快照，無法比較」
 */
function buildTelegramDiagnosisBlocks_(todayItems, prevSnapshotMap, pocketLines, prevDateKey, expectedPrevDateKey) {
  var items = Array.isArray(todayItems) ? todayItems : [];
  if (!items.length) return [];

  var fmtStockDetailBlock = function(it, prefixNote) {
    var codeStr = tgEscapeHtml_(it.code || "");
    var nameStr = tgEscapeHtml_(it.name || "");
    var stStr = tgEscapeHtml_(it.standStatus || "無");
    var brStr = tgEscapeHtml_(it.breakStatus || "無");
    var defTxt = (it.defensePriceText && it.defensePriceText !== "-") ? tgEscapeHtml_(it.defensePriceText) : "無";
    var distTxt = (it.defenseDistText && it.defenseDistText !== "-") ? tgEscapeHtml_(it.defenseDistText) : "-";
    var reasonTxt = tgEscapeHtml_(it.signalReasons || "無特殊訊號");
    var nd = it.nextDay || null;
    var ndLine = "";
    if (nd && nd.summaryText) {
      ndLine = "｜" + tgEscapeHtml_(nd.summaryText);
    }
    return "・<b>" + codeStr + " " + nameStr + "</b>" +
      (prefixNote ? "（" + tgEscapeHtml_(prefixNote) + "）" : "") +
      "：立[" + stStr + "] / 破[" + brStr + "]｜防守 " + defTxt + "（距 " + distTxt + "）" + ndLine +
      "\n  └ 原因：" + reasonTxt;
  };

  var classifyChange = function(prevCnt, curCnt, labelPrefix) {
    if (prevCnt === curCnt) return "";
    if (prevCnt === 0 && curCnt > 0) return labelPrefix + "新出現(無→" + labelPrefix + curCnt + ")";
    if (prevCnt > 0 && curCnt === 0) return labelPrefix + "消失(" + labelPrefix + prevCnt + "→無)";
    if (curCnt > prevCnt) return labelPrefix + "升級(" + labelPrefix + prevCnt + "→" + labelPrefix + curCnt + ")";
    return labelPrefix + "降級(" + labelPrefix + prevCnt + "→" + labelPrefix + curCnt + ")";
  };

  // D-T7：只有快照日期嚴格等於 expectedPrevDateKey 時才視為有效前一交易日快照
  var isExactPrevDay = Boolean(
    expectedPrevDateKey &&
    prevDateKey === expectedPrevDateKey &&
    prevSnapshotMap &&
    typeof prevSnapshotMap === "object" &&
    Object.keys(prevSnapshotMap).length > 0
  );

  var changedBlocks = [];
  var break2HoldingsBlocks = [];
  var brokePrevDefenseBlocks = [];
  var watchStand3Blocks = [];
  var allKeyLevelsLines = [];

  items.forEach(function(it) {
    if (!it || !it.code) return;
    var c = normalizeCode_(it.code);
    var scope = String(it.scopeType || "持股");
    var isHolding = scope.indexOf("持股") !== -1;
    var isWatch = scope.indexOf("觀察") !== -1;

    var curStand = (it.signal && typeof it.signal.standCount === "number")
      ? it.signal.standCount
      : parseStandBreakLevelNum_(it.standStatus, "立");
    var curBreak = (it.signal && typeof it.signal.breakCount === "number")
      ? it.signal.breakCount
      : parseStandBreakLevelNum_(it.breakStatus, "破");

    // 1. 與前一交易日相比立破分級有變化（僅當 isExactPrevDay 為 true 時比對）
    if (isExactPrevDay && prevSnapshotMap[c]) {
      var pv = prevSnapshotMap[c];
      var prevStand = typeof pv.standCount === "number" ? pv.standCount : parseStandBreakLevelNum_(pv.standStatus, "立");
      var prevBreak = typeof pv.breakCount === "number" ? pv.breakCount : parseStandBreakLevelNum_(pv.breakStatus, "破");
      var chgParts = [];
      var sChg = classifyChange(prevStand, curStand, "立");
      var bChg = classifyChange(prevBreak, curBreak, "破");
      if (sChg) chgParts.push(sChg);
      if (bChg) chgParts.push(bChg);
      if (chgParts.length > 0) {
        changedBlocks.push(fmtStockDetailBlock(it, chgParts.join("、")));
      }
    }

    // 2. 破 2 以上的持股
    if (isHolding && curBreak >= 2) {
      break2HoldingsBlocks.push(fmtStockDetailBlock(it, "持股" + (it.breakStatus || ("破" + curBreak))));
    }

    // 3. 收盤跌破前一日防守價的持股（僅當 isExactPrevDay 為 true 時比對）
    if (isHolding && isExactPrevDay && prevSnapshotMap[c]) {
      var prevDef = prevSnapshotMap[c].defensePrice;
      var curClose = Number(it.close) || 0;
      if (typeof prevDef === "number" && isFinite(prevDef) && prevDef > 0 && curClose > 0 && curClose < prevDef - 1e-9) {
        brokePrevDefenseBlocks.push(
          fmtStockDetailBlock(it, "收盤 " + curClose + " 跌破前日防守價 " + prevDef.toFixed(2))
        );
      }
    }

    // 4. 觀察清單出現「立 3」的股票
    if (isWatch && curStand >= 3) {
      watchStand3Blocks.push(fmtStockDetailBlock(it, "觀察股立 3"));
    }

    // 5. 2-7 明日關鍵價彙整
    var nd = it.nextDay || null;
    if (nd && nd.summaryText) {
      allKeyLevelsLines.push(
        "・<b>" + tgEscapeHtml_(it.code + " " + (it.name || "")) + "</b>（" + tgEscapeHtml_(scope) + "）：" +
        tgEscapeHtml_(nd.summaryText)
      );
    }
  });

  var blocks = [];
  if (Array.isArray(pocketLines) && pocketLines.length > 0) {
    blocks.push("💰 <b>帳戶總覽（錢袋 1 / 錢袋 2 / 合計）</b>\n" + pocketLines.join("\n"));
  }

  if (!isExactPrevDay) {
    blocks.push("🔄 <b>較前一交易日分級變化</b>\n・前一交易日無快照，無法比較");
  } else if (changedBlocks.length > 0) {
    blocks.push("🔄 <b>較前一交易日（" + tgEscapeHtml_(expectedPrevDateKey) + "）分級變化</b>");
    changedBlocks.forEach(function(b) { blocks.push(b); });
  } else {
    blocks.push("🔄 <b>較前一交易日（" + tgEscapeHtml_(expectedPrevDateKey) + "）分級變化</b>\n・無立破分級變化");
  }

  if (break2HoldingsBlocks.length > 0) {
    blocks.push("⚠️ <b>破 2 以上持股</b>");
    break2HoldingsBlocks.forEach(function(b) { blocks.push(b); });
  } else {
    blocks.push("⚠️ <b>破 2 以上持股</b>\n・無");
  }

  if (!isExactPrevDay) {
    blocks.push("🛡️ <b>跌破前一日防守價之持股</b>\n・前一交易日無快照，無法比較");
  } else if (brokePrevDefenseBlocks.length > 0) {
    blocks.push("🛡️ <b>跌破前一日防守價之持股</b>");
    brokePrevDefenseBlocks.forEach(function(b) { blocks.push(b); });
  } else {
    blocks.push("🛡️ <b>跌破前一日防守價之持股</b>\n・無");
  }

  if (watchStand3Blocks.length > 0) {
    blocks.push("🌟 <b>觀察清單「立 3」個股</b>");
    watchStand3Blocks.forEach(function(b) { blocks.push(b); });
  } else {
    blocks.push("🌟 <b>觀察清單「立 3」個股</b>\n・無");
  }

  if (allKeyLevelsLines.length > 0) {
    blocks.push("🎯 <b>明日關鍵價（條件價格，非預測）</b>\n" + allKeyLevelsLines.join("\n"));
  }

  return blocks;
}

function buildTelegramDiagnosisHtml_(todayItems, prevSnapshotMap, pocketLines, prevDateKey, expectedPrevDateKey) {
  var expKey = expectedPrevDateKey !== undefined ? expectedPrevDateKey : prevDateKey;
  return buildTelegramDiagnosisBlocks_(todayItems, prevSnapshotMap, pocketLines, prevDateKey, expKey).join("\n\n");
}

/**
 * s20 §5 純函式：計算字串之 UTF-8 byte 長度（供檢查 TG_DIAG_SENT_<yyyyMMdd> <= 8KB）
 */
function utf8ByteLength_(str) {
  var s = String(str === undefined || str === null ? "" : str);
  var bytes = 0;
  for (var i = 0; i < s.length; i++) {
    var code = s.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * s20 §5：讀取與寫入當日已送出段落之每檔短雜湊 TG_DIAG_SENT_<yyyyMMdd>
 * - 只存當天，跨日刪除舊的 TG_DIAG_SENT_*
 * - 寫入前與讀取時檢查大小 <= 8KB（8,192 bytes）；超過或讀取失敗時標記 degraded=true，變動行降級為「本則內容有變動（明細無法比對）」，不得拋錯或拒送
 */
function readTelegramDiagSentStore_(ymd, propsOpt) {
  var cleanYmd = String(ymd || "").replace(/\D/g, "").slice(0, 8);
  var propKey = TG_DIAG_SENT_PROP_PREFIX + cleanYmd;
  try {
    var props = propsOpt || PropertiesService.getScriptProperties();
    if (!props) {
      return { ok: false, empty: false, degraded: true, reason: "properties_unavailable", sections: {}, hashes: {}, names: {}, overviewSent: false };
    }
    var raw = props.getProperty(propKey);
    if (raw === null || raw === undefined || String(raw).trim() === "") {
      return { ok: true, empty: true, degraded: false, reason: "", sections: {}, hashes: {}, names: {}, overviewSent: false };
    }
    var rawStr = String(raw);
    if (utf8ByteLength_(rawStr) > TG_DIAG_SENT_MAX_BYTES) {
      return { ok: false, empty: false, degraded: true, reason: "exceeds_8kb", sections: {}, hashes: {}, names: {}, overviewSent: true };
    }
    var parsed = JSON.parse(rawStr);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, empty: false, degraded: true, reason: "invalid_json", sections: {}, hashes: {}, names: {}, overviewSent: true };
    }
    if (parsed._overflow === true) {
      return { ok: false, empty: false, degraded: true, reason: "overflow_flag", sections: {}, hashes: {}, names: {}, overviewSent: Boolean(parsed._overviewSent !== false) };
    }
    var sections = {};
    var hashes = (parsed._hashes && typeof parsed._hashes === "object" && !Array.isArray(parsed._hashes))
      ? Object.assign({}, parsed._hashes)
      : {};
    var srcSections = (parsed.sections && typeof parsed.sections === "object") ? parsed.sections : parsed;
    var knownKeys = ["diag_defense", "diag_keylevels", "diag_upgrade", "diag_downgrade", "diag_stand2", "diag_break2"];
    knownKeys.forEach(function(k) {
      if (srcSections[k] && typeof srcSections[k] === "object" && !Array.isArray(srcSections[k])) {
        var secCopy = Object.assign({}, srcSections[k]);
        if (typeof secCopy._eventHash === "string" && secCopy._eventHash) {
          if (!hashes[k]) hashes[k] = secCopy._eventHash;
          delete secCopy._eventHash;
        }
        if (typeof secCopy.eventHash === "string" && secCopy.eventHash) {
          if (!hashes[k]) hashes[k] = secCopy.eventHash;
          delete secCopy.eventHash;
        }
        sections[k] = secCopy;
      }
    });
    var names = (parsed._names && typeof parsed._names === "object")
      ? Object.assign({}, parsed._names)
      : ((parsed.names && typeof parsed.names === "object") ? Object.assign({}, parsed.names) : {});
    var ovSent = Boolean(parsed._overviewSent || (srcSections.diag_overview && srcSections.diag_overview._sent));
    return {
      ok: true,
      empty: false,
      degraded: false,
      reason: "",
      sections: sections,
      hashes: hashes,
      names: names,
      overviewSent: ovSent
    };
  } catch (eR) {
    return { ok: false, empty: false, degraded: true, reason: "read_error", sections: {}, hashes: {}, names: {}, overviewSent: true };
  }
}

function saveTelegramDiagSentStore_(ymd, storeData, propsOpt) {
  var cleanYmd = String(ymd || "").replace(/\D/g, "").slice(0, 8);
  if (!/^\d{8}$/.test(cleanYmd)) {
    Logger.log("⚠️ saveTelegramDiagSentStore_ 寫入失敗: error_type=invalid_ymd bytes=0");
    return { ok: false, degraded: true, reason: "invalid_ymd", byteLength: 0 };
  }
  var propKey = TG_DIAG_SENT_PROP_PREFIX + cleanYmd;
  var byteLen = 0;
  try {
    var props = propsOpt || PropertiesService.getScriptProperties();
    if (!props) {
      Logger.log("⚠️ saveTelegramDiagSentStore_ 寫入失敗: error_type=properties_unavailable bytes=0");
      return { ok: false, degraded: true, reason: "properties_unavailable", byteLength: 0 };
    }

    // 跨日刪除舊的 TG_DIAG_SENT_*
    if (typeof props.getProperties === "function") {
      try {
        var allProps = props.getProperties() || {};
        Object.keys(allProps).forEach(function(k) {
          var m = k.match(/^TG_DIAG_SENT_(\d{8})$/);
          if (m && m[1] !== cleanYmd) {
            try { props.deleteProperty(k); } catch (eDel) {}
          }
        });
      } catch (eClean) {}
    }

    // s20b §2 & s20c §3：合併既有當日記錄（未被覆寫的段落、段落 eventHash 與代號名稱一律保留上一版記錄）
    var existingStore = readTelegramDiagSentStore_(cleanYmd, props);
    var mergedSections = (!existingStore.degraded && existingStore.sections)
      ? Object.assign({}, existingStore.sections)
      : {};
    var incomingSections = (storeData && storeData.sections) || {};
    Object.keys(incomingSections).forEach(function(k) {
      if (incomingSections[k] && typeof incomingSections[k] === "object" && !Array.isArray(incomingSections[k])) {
        mergedSections[k] = incomingSections[k];
      }
    });
    var mergedHashes = (!existingStore.degraded && existingStore.hashes)
      ? Object.assign({}, existingStore.hashes)
      : {};
    if (storeData && storeData.hashes && typeof storeData.hashes === "object") {
      Object.assign(mergedHashes, storeData.hashes);
    }
    var mergedNames = (!existingStore.degraded && existingStore.names)
      ? Object.assign({}, existingStore.names)
      : {};
    if (storeData && storeData.names && typeof storeData.names === "object") {
      Object.assign(mergedNames, storeData.names);
    }
    var mergedOverviewSent = Boolean(
      (!existingStore.degraded && existingStore.overviewSent) ||
      (storeData && storeData.overviewSent)
    );

    var payload = {};
    Object.keys(mergedSections).forEach(function(k) {
      if (mergedSections[k] && typeof mergedSections[k] === "object") {
        payload[k] = mergedSections[k];
      }
    });
    if (Object.keys(mergedHashes).length > 0) {
      payload._hashes = mergedHashes;
    }
    if (mergedOverviewSent) {
      payload._overviewSent = true;
    }
    if (Object.keys(mergedNames).length > 0) {
      payload._names = mergedNames;
    }

    var jsonStr = JSON.stringify(payload);
    byteLen = utf8ByteLength_(jsonStr);
    if (byteLen > TG_DIAG_SENT_MAX_BYTES) {
      // 若帶 _names 超過 8KB，先試試移除 _names；若仍超過 8KB 則標記 _overflow 降級
      delete payload._names;
      jsonStr = JSON.stringify(payload);
      byteLen = utf8ByteLength_(jsonStr);
    }
    if (byteLen > TG_DIAG_SENT_MAX_BYTES) {
      Logger.log("⚠️ saveTelegramDiagSentStore_ 寫入降級: error_type=exceeds_8kb bytes=" + byteLen);
      try {
        props.setProperty(propKey, JSON.stringify({ _overflow: true, _overviewSent: mergedOverviewSent }));
      } catch (eOv) {
        Logger.log("⚠️ saveTelegramDiagSentStore_ 寫入失敗: error_type=overflow_marker_write_error bytes=" + byteLen);
      }
      return { ok: false, degraded: true, reason: "exceeds_8kb", byteLength: byteLen };
    }
    props.setProperty(propKey, jsonStr);
    return { ok: true, degraded: false, byteLength: byteLen };
  } catch (eW) {
    Logger.log("⚠️ saveTelegramDiagSentStore_ 寫入失敗: error_type=write_error bytes=" + byteLen);
    return { ok: false, degraded: true, reason: "write_error", byteLength: byteLen };
  }
}

/**
 * s20 §6-1 純函式：正規化對象類別分組（「持股+觀察」視為「持股」）
 */
function normalizeDiagScopeGroup_(scopeType) {
  var s = String(scopeType || "").trim();
  if (s.indexOf("持股") !== -1) return "持股";
  if (s.indexOf("觀察") !== -1) return "觀察";
  return "持股";
}

/**
 * s20 §3 純函式：格式化簡短分級文字（「立N／破N／無」；立、破同時成立時寫「立1＋破1」）
 */
function formatCompactStandBreakLabel_(standCount, breakCount) {
  var s = Number(standCount) || 0;
  var b = Number(breakCount) || 0;
  if (s > 0 && b > 0) return "立" + s + "＋破" + b;
  if (s > 0) return "立" + s;
  if (b > 0) return "破" + b;
  return "無";
}

/**
 * s20 §4 純函式：格式化防守價與距防守價 %（只把防守價數值加粗）
 */
function formatDiagDefenseFieldHtml_(it) {
  var defNum = extractDiagDefensePriceNum_(it);
  var rawDefTxt = String((it && it.defensePriceText) || "").replace(/^'/, "").trim();
  var defHtml = "無";
  if (rawDefTxt && rawDefTxt !== "-") {
    var mNum = rawDefTxt.match(/^([0-9]+(?:\.[0-9]+)?)(.*)$/);
    if (mNum) {
      var numStr = mNum[1].replace(/\.00$/, "");
      defHtml = "<b>" + tgEscapeHtml_(numStr) + "</b>";
    } else {
      defHtml = "<b>" + tgEscapeHtml_(rawDefTxt) + "</b>";
    }
  } else if (defNum !== null) {
    var cleanNum = String(Number(defNum.toFixed(2)));
    defHtml = "<b>" + tgEscapeHtml_(cleanNum) + "</b>";
  }
  var rawDist = String((it && it.defenseDistText) || "").replace(/^'/, "").trim();
  var distPart = "";
  if (rawDist && rawDist !== "-") {
    var shortDistMatch = rawDist.match(/^([+-]?[0-9]+(?:\.[0-9]+)?%)/);
    var distDisplay = shortDistMatch ? shortDistMatch[1] : rawDist;
    distPart = "（距 " + tgEscapeHtml_(distDisplay) + "）";
  }
  return "防守 " + defHtml + distPart;
}

/**
 * s20 §4 純函式：將明日關鍵價 summaryText 中的出場價與入場價數值加上 <b> 粗體
 */
function formatDiagKeyLevelSummaryHtml_(summaryText) {
  var escaped = tgEscapeHtml_(String(summaryText || "").trim());
  if (!escaped) return "";
  escaped = escaped.replace(/(出場\s*(?:&lt;=|≤)\s*)([0-9]+(?:\.[0-9]+)?)/g, "$1<b>$2</b>");
  escaped = escaped.replace(/(入場\s*(?:&gt;=|≥)\s*)([0-9]+(?:\.[0-9]+)?)/g, "$1<b>$2</b>");
  return escaped;
}

/**
 * s20 §4 純函式：組合 <blockquote expandable> 長文字區塊（成立原因、RS、以及選配的前日成立原因）
 */
function formatDiagExpandableQuoteHtml_(it, opts) {
  var options = (opts && typeof opts === "object") ? opts : {};
  var curReason = String((it && it.signalReasons) || "").trim() || "無特殊訊號";
  var rsStr = String((it && it.rsText) || "").trim();
  var todayLine = "今日：" + tgEscapeHtml_(curReason);
  if (rsStr && rsStr !== "不可用" && rsStr !== "-") {
    todayLine += "｜RS：" + tgEscapeHtml_(rsStr);
  }
  var lines = [todayLine];
  if (options.includePrevReason) {
    var prevReasons = String(options.prevReasons || "").trim();
    var prevDateMmDd = String(options.prevDateMmDd || "").trim();
    if (prevReasons) {
      lines.push("前日" + (prevDateMmDd ? "（" + tgEscapeHtml_(prevDateMmDd) + "）" : "") + "：" + tgEscapeHtml_(prevReasons));
    } else {
      lines.push("前日：無成立原因紀錄");
    }
  }
  return "<blockquote expandable>" + lines.join("\n") + "</blockquote>";
}

/**
 * s20 §5 純函式：產生每則標題下方第二行的執行說明文字（已跳脫 HTML）
 * - 排程：14:38 排程執行
 * - 重跑：15:08 第 1 次重跑（補上 N 檔今日 K 線：2059 南亞、…，最多列 5 檔，其餘寫「等 N 檔」）
 * - 手動：14:26 手動執行
 */
function formatDiagnosisRunInfoLine_(runInfo, nowFallback) {
  var info = (runInfo && typeof runInfo === "object") ? runInfo : {};
  var at = String(info.at || "").trim();
  if (!/^\d{2}:\d{2}$/.test(at)) {
    var dt = (nowFallback instanceof Date) ? nowFallback : new Date();
    at = Utilities.formatDate(dt, "Asia/Taipei", "HH:mm");
  }
  var kind = String(info.kind || "scheduled").trim();
  if (kind === "manual") {
    return tgEscapeHtml_(at + " 手動執行");
  }
  if (kind === "retry") {
    var rNo = Math.max(1, parseInt(info.retryNo, 10) || 1);
    var added = Array.isArray(info.newlyUpdatedStocks) ? info.newlyUpdatedStocks : [];
    var formattedNames = [];
    added.forEach(function(s) {
      if (!s) return;
      if (typeof s === "string") {
        var st = s.trim();
        if (st) formattedNames.push(st);
      } else if (typeof s === "object" && s.code) {
        var c = String(s.code || "").trim();
        var nm = String(s.name || "").trim();
        if (c) formattedNames.push(nm ? (c + " " + nm) : c);
      }
    });
    var totalN = formattedNames.length;
    if (totalN > 0) {
      var shown = formattedNames.slice(0, 5).join("、");
      if (totalN > 5) {
        shown += "等 " + totalN + " 檔";
      }
      return tgEscapeHtml_(at + " 第 " + rNo + " 次重跑（補上 " + totalN + " 檔今日 K 線：" + shown + "）");
    }
    return tgEscapeHtml_(at + " 第 " + rNo + " 次重跑（補上 0 檔今日 K 線）");
  }
  return tgEscapeHtml_(at + " 排程執行");
}

/**
 * s20d §1 純函式：判斷是否可安全比對段落逐檔變動明細（三處共用同一判斷）
 * - 只有 store 未降級，且 store 記錄的 eventHash 與佇列中 latestActiveEntry.hash 都不是空值、而且兩者相等時，才回傳 true
 */
function canCompareDiagnosisSectionDiff_(storeDegraded, prevRecordedEventHash, latestActiveHash) {
  if (storeDegraded) return false;
  var sh = String(prevRecordedEventHash || "").trim();
  var qh = String(latestActiveHash || "").trim();
  if (!sh || !qh) return false;
  return sh === qh;
}

/**
 * s20 §5 & s20d §1 純函式：比對同日同段落前次已送出之 {代號: 短雜湊}，產生變動說明行與附 🆕／✏️ 標記之區塊陣列
 */
function buildDiagnosisSectionDiff_(sectionItems, prevSectionHashes, nameMap, isStoreDegraded, prevRecordedEventHash, latestActiveHash) {
  var items = Array.isArray(sectionItems) ? sectionItems : [];
  var fallbackLine = "🔁 本則內容有變動（明細無法比對）";
  var canCompare = arguments.length >= 5
    ? canCompareDiagnosisSectionDiff_(isStoreDegraded, prevRecordedEventHash, latestActiveHash)
    : !Boolean(isStoreDegraded);
  if (!canCompare || !prevSectionHashes || typeof prevSectionHashes !== "object" || Array.isArray(prevSectionHashes)) {
    return {
      diffLine: fallbackLine,
      blocks: items.map(function(it) { return it.stableBlock; }),
      addedCodes: [],
      removedCodes: [],
      changedCodes: []
    };
  }

  var fmtStockLabel = function(code, fallbackName) {
    var nm = String(fallbackName || (nameMap && nameMap[code]) || "").trim();
    return nm ? (code + " " + nm) : code;
  };

  var curCodeSet = {};
  var addedLabels = [];
  var changedLabels = [];
  var addedCodes = [];
  var changedCodes = [];
  var outBlocks = [];

  items.forEach(function(it) {
    var c = it.code;
    curCodeSet[c] = true;
    var hasPrev = Object.prototype.hasOwnProperty.call(prevSectionHashes, c) && c.charAt(0) !== "_";
    if (!hasPrev) {
      addedCodes.push(c);
      addedLabels.push(fmtStockLabel(c, it.name));
      outBlocks.push("🆕 " + it.stableBlock);
    } else if (String(prevSectionHashes[c]) !== String(it.shortHash)) {
      changedCodes.push(c);
      changedLabels.push(fmtStockLabel(c, it.name));
      outBlocks.push("✏️ " + it.stableBlock);
    } else {
      outBlocks.push(it.stableBlock);
    }
  });

  var removedLabels = [];
  var removedCodes = [];
  Object.keys(prevSectionHashes).forEach(function(prevCode) {
    if (!prevCode || prevCode.charAt(0) === "_") return;
    if (!curCodeSet[prevCode]) {
      removedCodes.push(prevCode);
      removedLabels.push(fmtStockLabel(prevCode, ""));
    }
  });

  var diffParts = [];
  if (addedLabels.length > 0) diffParts.push("新增 " + addedLabels.join("、"));
  if (removedLabels.length > 0) diffParts.push("移除 " + removedLabels.join("、"));
  if (changedLabels.length > 0) diffParts.push("內容變動 " + changedLabels.join("、"));

  var diffLine = diffParts.length > 0
    ? ("🔁 本則變動：" + tgEscapeHtml_(diffParts.join("｜")))
    : fallbackLine;

  return {
    diffLine: diffLine,
    blocks: outBlocks,
    addedCodes: addedCodes,
    removedCodes: removedCodes,
    changedCodes: changedCodes
  };
}

/**
 * s20 §2 ~ §6 純函式：將技術體檢結果拆為 7 則依序獨立事件（diag_overview、diag_defense、diag_keylevels、diag_upgrade、diag_downgrade、diag_stand2、diag_break2）
 */
function buildTelegramDiagnosisMessages_(todayItems, prevSnapshotMap, pocketLines, prevDateKey, expectedPrevDateKey, opts) {
  var items = Array.isArray(todayItems) ? todayItems : [];
  var options = (opts && typeof opts === "object") ? opts : {};
  var runInfoLine = formatDiagnosisRunInfoLine_(options.runInfo, options.now);
  var stand2Scopes = Array.isArray(options.stand2Scopes) ? options.stand2Scopes : TG_DIAG_STAND2_SCOPES;
  var break2Scopes = Array.isArray(options.break2Scopes) ? options.break2Scopes : TG_DIAG_BREAK2_SCOPES;

  var isExactPrevDay = Boolean(
    expectedPrevDateKey &&
    prevDateKey === expectedPrevDateKey &&
    prevSnapshotMap &&
    typeof prevSnapshotMap === "object" &&
    Object.keys(prevSnapshotMap).length > 0
  );
  var prevDateMmDd = (isExactPrevDay && expectedPrevDateKey.length >= 10)
    ? expectedPrevDateKey.slice(5)
    : "";

  var defenseRecords = [];
  var keylevelRecords = [];
  var upgradeRecords = [];
  var downgradeRecords = [];
  var stand2Records = [];
  var break2Records = [];
  var nameMap = {};

  if (prevSnapshotMap && typeof prevSnapshotMap === "object") {
    Object.keys(prevSnapshotMap).forEach(function(pc) {
      if (prevSnapshotMap[pc] && prevSnapshotMap[pc].name) {
        nameMap[pc] = String(prevSnapshotMap[pc].name);
      }
    });
  }

  items.forEach(function(it, origIdx) {
    if (!it || !it.code) return;
    var c = normalizeCode_(it.code);
    if (!c) return;
    var nm = String(it.name || "").trim();
    if (nm) nameMap[c] = nm;

    var scopeGroup = normalizeDiagScopeGroup_(it.scopeType);
    var scopeRank = scopeGroup === "持股" ? 0 : 1;
    var isHolding = scopeGroup === "持股";

    var curStand = (it.signal && typeof it.signal.standCount === "number")
      ? it.signal.standCount
      : parseStandBreakLevelNum_(it.standStatus, "立");
    var curBreak = (it.signal && typeof it.signal.breakCount === "number")
      ? it.signal.breakCount
      : parseStandBreakLevelNum_(it.breakStatus, "破");
    var curScore = curStand - curBreak;

    var stockHeaderHtml = "・<b>" + tgEscapeHtml_(c + (nm ? " " + nm : "")) + "</b>（" + tgEscapeHtml_(scopeGroup) + "）";
    var defFieldHtml = formatDiagDefenseFieldHtml_(it);
    var pv = (isExactPrevDay && prevSnapshotMap[c]) ? prevSnapshotMap[c] : null;

    // (2) diag_defense：跌破前一日防守價（持股）
    if (isHolding && pv) {
      var prevDef = pv.defensePrice;
      var curClose = Number(it.close) || 0;
      if (typeof prevDef === "number" && isFinite(prevDef) && prevDef > 0 && curClose > 0 && curClose < prevDef - 1e-9) {
        var closeTxt = String(Number(curClose.toFixed(2)));
        var prevDefTxt = String(Number(prevDef.toFixed(2)));
        var defQuote = formatDiagExpandableQuoteHtml_(it, {
          includePrevReason: Boolean(pv.reasons),
          prevReasons: pv.reasons,
          prevDateMmDd: prevDateMmDd
        });
        var defBlock = stockHeaderHtml +
          "收盤 <b>" + tgEscapeHtml_(closeTxt) + "</b> 跌破前日防守 <b>" + tgEscapeHtml_(prevDefTxt) + "</b>｜" +
          defFieldHtml + "\n" + defQuote;
        defenseRecords.push({
          code: c,
          name: nm,
          scopeRank: scopeRank,
          origIdx: origIdx,
          stableBlock: defBlock,
          shortHash: computeTelegramHash_(defBlock).slice(0, 12)
        });
      }
    }

    // (3) diag_keylevels：明日關鍵價（持股在前、觀察股在後）
    var nd = it.nextDay || null;
    if (nd && nd.summaryText) {
      var klBlock = stockHeaderHtml + "：" + formatDiagKeyLevelSummaryHtml_(nd.summaryText);
      keylevelRecords.push({
        code: c,
        name: nm,
        scopeRank: scopeRank,
        origIdx: origIdx,
        stableBlock: klBlock,
        shortHash: computeTelegramHash_(klBlock).slice(0, 12)
      });
    }

    // (4) diag_upgrade & (5) diag_downgrade（含立破互見）
    if (pv) {
      var prevStand = typeof pv.standCount === "number" ? pv.standCount : parseStandBreakLevelNum_(pv.standStatus, "立");
      var prevBreak = typeof pv.breakCount === "number" ? pv.breakCount : parseStandBreakLevelNum_(pv.breakStatus, "破");
      var prevScore = prevStand - prevBreak;
      var scoreDiff = curScore - prevScore;
      var isMixedSameScore = (scoreDiff === 0 && (curStand !== prevStand || curBreak !== prevBreak));

      if (scoreDiff !== 0 || isMixedSameScore) {
        var prevLabel = formatCompactStandBreakLabel_(prevStand, prevBreak);
        var curLabel = formatCompactStandBreakLabel_(curStand, curBreak);
        var transitionHtml = "<b>" + tgEscapeHtml_(prevLabel + " → " + curLabel) + "</b>" +
          (isMixedSameScore ? "（立破互見）" : "");
        var chgQuote = formatDiagExpandableQuoteHtml_(it, {
          includePrevReason: true,
          prevReasons: pv.reasons,
          prevDateMmDd: prevDateMmDd
        });
        var chgBlock = stockHeaderHtml + transitionHtml + "｜" + defFieldHtml + "\n" + chgQuote;
        var rec = {
          code: c,
          name: nm,
          scopeRank: scopeRank,
          absDiff: Math.abs(scoreDiff),
          isMixedSameScore: isMixedSameScore,
          origIdx: origIdx,
          stableBlock: chgBlock,
          shortHash: computeTelegramHash_(chgBlock).slice(0, 12)
        };
        if (scoreDiff > 0) {
          upgradeRecords.push(rec);
        } else {
          downgradeRecords.push(rec);
        }
      }
    }

    // (6) diag_stand2：目前立數 >= 2（範圍依 TG_DIAG_STAND2_SCOPES，預設持股+觀察）
    if (curStand >= 2 && stand2Scopes.indexOf(scopeGroup) !== -1) {
      var stBadge = "🔴 立" + curStand + (curBreak > 0 ? ("＋🟢 破" + curBreak) : "");
      var stQuote = formatDiagExpandableQuoteHtml_(it, { includePrevReason: false });
      var stBlock = stockHeaderHtml + "<b>" + tgEscapeHtml_(stBadge) + "</b>｜" + defFieldHtml + "\n" + stQuote;
      stand2Records.push({
        code: c,
        name: nm,
        scopeRank: scopeRank,
        levelNum: curStand,
        origIdx: origIdx,
        stableBlock: stBlock,
        shortHash: computeTelegramHash_(stBlock).slice(0, 12)
      });
    }

    // (7) diag_break2：目前破數 >= 2（範圍依 TG_DIAG_BREAK2_SCOPES，預設只列持股）
    if (curBreak >= 2 && break2Scopes.indexOf(scopeGroup) !== -1) {
      var brBadge = "🟢 破" + curBreak + (curStand > 0 ? ("＋🔴 立" + curStand) : "");
      var brQuote = formatDiagExpandableQuoteHtml_(it, { includePrevReason: false });
      var brBlock = stockHeaderHtml + "<b>" + tgEscapeHtml_(brBadge) + "</b>｜" + defFieldHtml + "\n" + brQuote;
      break2Records.push({
        code: c,
        name: nm,
        scopeRank: scopeRank,
        levelNum: curBreak,
        origIdx: origIdx,
        stableBlock: brBlock,
        shortHash: computeTelegramHash_(brBlock).slice(0, 12)
      });
    }
  });

  // 排序：
  // - 明日關鍵價：持股在前、觀察股在後，組內依原順序或代號
  keylevelRecords.sort(function(a, b) {
    if (a.scopeRank !== b.scopeRank) return a.scopeRank - b.scopeRank;
    return a.origIdx - b.origIdx;
  });
  // - 升級 / 降級：持股在前、觀察股在後；組內依分數變化幅度大到小，再依代號
  var sortScoreChange = function(a, b) {
    if (a.scopeRank !== b.scopeRank) return a.scopeRank - b.scopeRank;
    if (b.absDiff !== a.absDiff) return b.absDiff - a.absDiff;
    return a.code < b.code ? -1 : (a.code > b.code ? 1 : 0);
  };
  upgradeRecords.sort(sortScoreChange);
  downgradeRecords.sort(sortScoreChange);

  // - 立2以上 / 破2以上：持股在前、觀察股在後；組內依級數大到小，再依代號
  var sortByLevelDesc = function(a, b) {
    if (a.scopeRank !== b.scopeRank) return a.scopeRank - b.scopeRank;
    if (b.levelNum !== a.levelNum) return b.levelNum - a.levelNum;
    return a.code < b.code ? -1 : (a.code > b.code ? 1 : 0);
  };
  stand2Records.sort(sortByLevelDesc);
  break2Records.sort(sortByLevelDesc);

  // (1) diag_overview：錢袋 1、錢袋 2、合計 + 一行索引
  var indexLine = isExactPrevDay
    ? ("本次：跌破防守 " + defenseRecords.length +
       "｜升級 " + upgradeRecords.length +
       "｜降級 " + downgradeRecords.length +
       "｜立2以上 " + stand2Records.length +
       "｜破2以上 " + break2Records.length)
    : ("本次：跌破防守 " + defenseRecords.length +
       "｜分級變化：前一交易日無快照" +
       "｜立2以上 " + stand2Records.length +
       "｜破2以上 " + break2Records.length);

  var overviewBlocks = [];
  if (Array.isArray(pocketLines) && pocketLines.length > 0) {
    overviewBlocks.push(pocketLines.join("\n"));
  }
  overviewBlocks.push(tgEscapeHtml_(indexLine));

  var overviewTitle = "💰 帳戶總覽";
  var orderedSpecs = [
    {
      order: 1,
      eventKey: "diag_overview",
      headerTitle: overviewTitle,
      shouldSend: true,
      skipOnRerun: true,
      count: 1,
      records: [],
      stableBlocks: overviewBlocks,
      subHeaderHtml: runInfoLine,
      hashSource: overviewTitle + "\n" + overviewBlocks.join("\n\n"),
      itemHashes: {}
    },
    {
      order: 2,
      eventKey: "diag_defense",
      headerTitle: "🛡️ 跌破前一日防守價（" + defenseRecords.length + " 檔）",
      shouldSend: isExactPrevDay && defenseRecords.length > 0,
      skipOnRerun: false,
      count: defenseRecords.length,
      records: defenseRecords
    },
    {
      order: 3,
      eventKey: "diag_keylevels",
      headerTitle: "🎯 明日關鍵價（" + keylevelRecords.length + " 檔）",
      shouldSend: keylevelRecords.length > 0,
      skipOnRerun: false,
      count: keylevelRecords.length,
      records: keylevelRecords
    },
    {
      order: 4,
      eventKey: "diag_upgrade",
      headerTitle: "⬆️ 分級升級（" + upgradeRecords.length + " 檔）",
      shouldSend: isExactPrevDay && upgradeRecords.length > 0,
      skipOnRerun: false,
      count: upgradeRecords.length,
      records: upgradeRecords
    },
    {
      order: 5,
      eventKey: "diag_downgrade",
      headerTitle: "⬇️ 分級降級（" + downgradeRecords.length + " 檔）",
      shouldSend: isExactPrevDay && downgradeRecords.length > 0,
      skipOnRerun: false,
      count: downgradeRecords.length,
      records: downgradeRecords
    },
    {
      order: 6,
      eventKey: "diag_stand2",
      headerTitle: "🔴 立2以上（" + stand2Records.length + " 檔）",
      shouldSend: stand2Records.length > 0,
      skipOnRerun: false,
      count: stand2Records.length,
      records: stand2Records
    },
    {
      order: 7,
      eventKey: "diag_break2",
      headerTitle: "🟢 破2以上（" + break2Records.length + " 檔）",
      shouldSend: break2Records.length > 0,
      skipOnRerun: false,
      count: break2Records.length,
      records: break2Records
    }
  ];

  for (var si = 1; si < orderedSpecs.length; si++) {
    var sp = orderedSpecs[si];
    var stBlocks = sp.records.map(function(r) { return r.stableBlock; });
    var itemHashes = {};
    sp.records.forEach(function(r) { itemHashes[r.code] = r.shortHash; });
    sp.stableBlocks = stBlocks;
    sp.subHeaderHtml = runInfoLine;
    sp.hashSource = sp.headerTitle + "\n" + stBlocks.join("\n\n");
    sp.itemHashes = itemHashes;
  }

  return {
    isExactPrevDay: isExactPrevDay,
    expectedPrevDateKey: expectedPrevDateKey || "",
    prevDateKey: prevDateKey || "",
    runInfoLine: runInfoLine,
    indexLine: indexLine,
    nameMap: nameMap,
    counts: {
      defense: defenseRecords.length,
      keylevels: keylevelRecords.length,
      upgrade: upgradeRecords.length,
      downgrade: downgradeRecords.length,
      stand2: stand2Records.length,
      break2: break2Records.length
    },
    messages: orderedSpecs
  };
}

/**
 * 階段 T & s20 / s20b：將 15 點技術體檢與訊號摘要拆為 7 則依序放進 TG佇列（不直接呼叫 Telegram API）
 * - s16 A5：當 TELEGRAM_ENABLED !== "Y" 時，不得寫入體檢快照
 * - s20 §1：優先讀「體檢快照」工作表，缺失時退回舊屬性 TG_DIAG_SNAPSHOT 並以覆寫前之「技術體檢」列補成立原因；新快照寫入「體檢快照」工作表，不再寫 TG_DIAG_SNAPSHOT 屬性
 * - s20 §2~§5 & s20b §2：依序入列 7 個獨立事件；重跑時總覽不重送，其餘段落僅在內容有變時重送並加上（更新）、🔁 本則變動、🆕／✏️ 標記；若當天已送過且有股票的段落在重跑後變空，送出一則「（0 檔）（更新）」並將該段落記錄更新為空物件
 */
function sendTelegramDiagnosisSummary_(todayDiagItems, todayKey, opts) {
  var options = (opts && typeof opts === "object") ? opts : {};
  var snapStamp = options.now instanceof Date
    ? Utilities.formatDate(options.now, "Asia/Taipei", "yyyy/MM/dd HH:mm:ss")
    : undefined;
  var validTodayItems = filterTodayDiagnosisItems_(todayDiagItems, todayKey);
  if (!validTodayItems.length) {
    saveTelegramDiagSnapshotForDay_(todayKey, [], options.ss || null, snapStamp);
    return { ok: false, skipped: true, reason: "no_today_items" };
  }

  var normToday = equityDateKey_(todayKey);
  var cfg = getTelegramConfig_();
  if (!cfg.enabled) {
    saveTelegramDiagSnapshotForDay_(normToday, validTodayItems, options.ss || null, snapStamp);
    Logger.log("Telegram 未啟用或未設定 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID，靜默略過。");
    return { ok: false, skipped: true, reason: cfg.reason || "telegram_not_configured" };
  }
  var expectedPrevTradingDay = getExpectedPrevTradingDay_(normToday);
  var prevSnapInfo = loadPrevDiagSnapshotForTelegram_(
    expectedPrevTradingDay,
    options.prevSheetRowsByCode || null,
    options.ss || null
  );
  var prevSnapMap = prevSnapInfo.map;
  var prevDateKey = prevSnapInfo.dateKey;

  var pocketLines = Array.isArray(options.pocketLines)
    ? options.pocketLines
    : readPocketAmountsForTelegram_();

  var built = buildTelegramDiagnosisMessages_(
    validTodayItems,
    prevSnapMap,
    pocketLines,
    prevDateKey,
    expectedPrevTradingDay,
    options
  );

  var ymd = normToday.replace(/\//g, "");
  var sentStore = readTelegramDiagSentStore_(ymd);
  var nextSectionsStore = Object.assign({}, sentStore.sections || {});
  var nextHashesStore = Object.assign({}, sentStore.hashes || {});
  var nextNamesStore = Object.assign({}, sentStore.names || {}, built.nameMap || {});
  var nextOverviewSent = Boolean(sentStore.overviewSent);

  var enqueuedEvents = [];
  var skippedEvents = [];
  var resultsByEvent = {};
  var anyEnqueued = false;
  var anyOk = false;

  built.messages.forEach(function(msgSpec) {
    var evKey = msgSpec.eventKey;
    var hasSectionKey = Boolean(
      sentStore.sections &&
      Object.prototype.hasOwnProperty.call(sentStore.sections, evKey) &&
      sentStore.sections[evKey] &&
      typeof sentStore.sections[evKey] === "object"
    );
    var prevSecHashes = hasSectionKey ? sentStore.sections[evKey] : null;
    var prevRecordedEventHash = (sentStore.hashes && typeof sentStore.hashes[evKey] === "string")
      ? sentStore.hashes[evKey]
      : "";
    var prevStockCodes = prevSecHashes
      ? Object.keys(prevSecHashes).filter(function(k) { return k && k.charAt(0) !== "_"; })
      : [];

    if (!msgSpec.shouldSend) {
      // s20b §2 & s20c §3：只有佇列中今天有該段落的有效列（requireActiveInQueue: true），而且 store 記錄有股票時，才送「（0 檔）（更新）」
      if (!msgSpec.skipOnRerun && prevStockCodes.length > 0) {
        var removedLabels = prevStockCodes.map(function(c) {
          var nm = String((nextNamesStore && nextNamesStore[c]) || "").trim();
          return nm ? (c + " " + nm) : c;
        });
        var emptyHashSource = msgSpec.headerTitle + "\n__EMPTY__";
        var enqEmptyRes = enqueueTelegramEvent_(
          evKey,
          msgSpec.headerTitle,
          [],
          normToday,
          {
            hashSource: emptyHashSource,
            skipOnRerun: false,
            requireActiveInQueue: true,
            useQueueActiveForUpdate: true,
            allowHeaderOnly: true,
            subHeaderHtml: msgSpec.subHeaderHtml,
            buildUpdatedPayloadFn: function(_isUpdated, latestActiveHash) {
              var canCompareEmpty = canCompareDiagnosisSectionDiff_(sentStore.degraded, prevRecordedEventHash, latestActiveHash);
              var emptyDiffLine = canCompareEmpty
                ? ("🔁 本則變動：移除 " + tgEscapeHtml_(removedLabels.join("、")) + "｜目前無符合條件的股票")
                : "🔁 本則變動：目前無符合條件的股票（先前明細無法比對）";
              return {
                blocks: [],
                subHeaderHtml: msgSpec.subHeaderHtml + "\n" + emptyDiffLine
              };
            }
          }
        );
        resultsByEvent[evKey] = enqEmptyRes;
        if (enqEmptyRes && enqEmptyRes.ok) {
          anyOk = true;
          if (!enqEmptyRes.skipped) {
            anyEnqueued = true;
            enqueuedEvents.push(evKey);
            nextSectionsStore[evKey] = {};
            nextHashesStore[evKey] = enqEmptyRes.hash || computeTelegramHash_(emptyHashSource);
          } else {
            skippedEvents.push({ eventKey: evKey, reason: enqEmptyRes.reason || "skipped" });
          }
        }
        return;
      }
      skippedEvents.push({ eventKey: msgSpec.eventKey, reason: "empty_section" });
      return;
    }

    var enqRes = enqueueTelegramEvent_(
      evKey,
      msgSpec.headerTitle,
      msgSpec.stableBlocks,
      normToday,
      {
        hashSource: msgSpec.hashSource,
        skipOnRerun: msgSpec.skipOnRerun,
        useQueueActiveForUpdate: true,
        subHeaderHtml: msgSpec.subHeaderHtml,
        buildUpdatedPayloadFn: function(isUpdated, latestActiveHash) {
          if (!isUpdated || msgSpec.skipOnRerun) {
            return {
              blocks: msgSpec.stableBlocks,
              subHeaderHtml: msgSpec.subHeaderHtml
            };
          }
          // s20d §1：共用 canCompareDiagnosisSectionDiff_，必須兩邊雜湊皆存在且相等才輸出逐檔明細
          var canCompare = canCompareDiagnosisSectionDiff_(sentStore.degraded, prevRecordedEventHash, latestActiveHash);
          var diffRes = buildDiagnosisSectionDiff_(
            msgSpec.records,
            prevSecHashes,
            nextNamesStore,
            !canCompare,
            prevRecordedEventHash,
            latestActiveHash
          );
          return {
            blocks: diffRes.blocks,
            subHeaderHtml: msgSpec.subHeaderHtml + "\n" + diffRes.diffLine
          };
        }
      }
    );

    resultsByEvent[evKey] = enqRes;
    if (enqRes && enqRes.ok) {
      anyOk = true;
      if (!enqRes.skipped) {
        anyEnqueued = true;
        enqueuedEvents.push(evKey);
        if (evKey === "diag_overview") {
          nextOverviewSent = true;
        } else {
          nextSectionsStore[evKey] = msgSpec.itemHashes;
          nextHashesStore[evKey] = enqRes.hash || computeTelegramHash_(msgSpec.hashSource);
        }
      } else {
        skippedEvents.push({ eventKey: evKey, reason: enqRes.reason || "skipped" });
      }
    }
  });

  if (anyEnqueued) {
    saveTelegramDiagSentStore_(ymd, {
      overviewSent: nextOverviewSent,
      sections: nextSectionsStore,
      hashes: nextHashesStore,
      names: nextNamesStore
    });
  }

  var snapStamp = options.now instanceof Date
    ? Utilities.formatDate(options.now, "Asia/Taipei", "yyyy/MM/dd HH:mm:ss")
    : undefined;
  var extraPrevBatches = (prevSnapInfo.usedFallback && prevSnapInfo.dateKey && Array.isArray(prevSnapInfo.mergedPrevItems) && prevSnapInfo.mergedPrevItems.length > 0)
    ? [{ dateKey: prevSnapInfo.dateKey, items: prevSnapInfo.mergedPrevItems }]
    : null;
  var snapSaved = saveTelegramDiagSnapshotForDay_(normToday, validTodayItems, options.ss || null, snapStamp, extraPrevBatches);

  return {
    ok: anyOk,
    skipped: !anyEnqueued,
    enqueued: anyEnqueued,
    enqueuedEvents: enqueuedEvents,
    skippedEvents: skippedEvents,
    resultsByEvent: resultsByEvent,
    snapshotSaved: snapSaved,
    prevDateKey: prevDateKey,
    prevSource: prevSnapInfo.source,
    counts: built.counts
  };
}

/**
 * 階段 T (D-T5) 純函式：過濾並產生「籌碼財報」重點訊息區塊陣列
 */
function buildTelegramFinMindBlocks_(rawRowsOrItems) {
  var list = Array.isArray(rawRowsOrItems) ? rawRowsOrItems : [];
  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v).trim();
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };

  var instBlocks = [];
  var revBlocks = [];

  list.forEach(function(r) {
    var cat = "", code = "", name = "", title = "", summary = "", value = "";
    if (Array.isArray(r)) {
      cat = unq(r[2]);
      code = normalizeCode_(unq(r[3]));
      name = unq(r[4]);
      title = unq(r[5]);
      summary = unq(r[6]);
      value = unq(r[7]);
    } else if (r && typeof r === "object") {
      cat = unq(r.cat);
      code = normalizeCode_(unq(r.code));
      name = unq(r.name);
      title = unq(r.title);
      summary = unq(r.summary);
      value = unq(r.value);
    }
    var combined = summary + " " + value + " " + title;
    var stockLabel = "<b>" + tgEscapeHtml_((code ? code + " " : "") + name) + "</b>";

    if (cat === "三大法人") {
      var hasTrust3 = combined.indexOf("投信連買 ≥ 3 日") !== -1 || /投信[^】\n]*連買\s*≥?\s*([3-9]|\d{2,})\s*日/.test(combined);
      var hasCoBuy = combined.indexOf("土洋同買") !== -1;
      var hasCoSell = combined.indexOf("土洋同賣") !== -1;
      if (hasTrust3 || hasCoBuy || hasCoSell) {
        var tags = [];
        if (hasTrust3) tags.push("投信連買 ≥ 3 日");
        if (hasCoBuy) tags.push("土洋同買");
        if (hasCoSell) tags.push("土洋同賣");
        instBlocks.push(
          "・" + stockLabel + "【" + tgEscapeHtml_(tags.join("、")) + "】" +
          (value ? "：" + tgEscapeHtml_(value) : "") +
          "\n  └ " + tgEscapeHtml_(summary)
        );
      }
    } else if (cat === "月營收") {
      var is12mHigh = combined.indexOf("近12月新高") !== -1 || combined.indexOf("近 12 月新高") !== -1;
      var mStreak = combined.match(/連\s*(\d+)\s*月年增/);
      var streakNum = mStreak ? parseInt(mStreak[1], 10) : 0;
      var hasStreak3 = streakNum >= 3;
      if (is12mHigh || hasStreak3) {
        var rTags = [];
        if (is12mHigh) rTags.push("近12月新高");
        if (hasStreak3) rTags.push("連 " + streakNum + " 月年增");
        var mCum = summary.match(/累計年增\s*([+-]?\d+(?:\.\d+)?%)/);
        if (mCum && mCum[1]) rTags.push("累計年增 " + mCum[1]);
        revBlocks.push(
          "・" + stockLabel + "【" + tgEscapeHtml_(rTags.join("、")) + "】" +
          "\n  └ " + tgEscapeHtml_(summary)
        );
      }
    }
  });

  var blocks = [];
  if (instBlocks.length > 0) {
    blocks.push("🏦 <b>三大法人重點（投信連買 ≥ 3 日／土洋同買同賣）</b>");
    instBlocks.forEach(function(b) { blocks.push(b); });
  }
  if (revBlocks.length > 0) {
    blocks.push("📈 <b>月營收重點（近 12 月新高／連 3 月以上年增／累計年增）</b>");
    revBlocks.forEach(function(b) { blocks.push(b); });
  }
  return blocks;
}

function buildTelegramFinMindHtml_(rawRowsOrItems) {
  return buildTelegramFinMindBlocks_(rawRowsOrItems).join("\n\n");
}

/**
 * s31c §2 純函式：在不切斷 UTF-16 surrogate pair 的前提下截取原始字串前 maxChars 個字元（跳脫前進行）
 */
function sliceSurrogateSafe_(rawStr, maxChars) {
  var s = String(rawStr === undefined || rawStr === null ? "" : rawStr);
  if (typeof maxChars !== "number" || maxChars <= 0) return "";
  if (s.length <= maxChars) return s;
  var cut = maxChars;
  var prevCode = s.charCodeAt(cut - 1);
  if (prevCode >= 0xD800 && prevCode <= 0xDBFF) {
    cut--;
  }
  return cut > 0 ? s.slice(0, cut) : "";
}

/**
 * s31b §1 & s31c §2 純函式：格式化單則 AI 摘要項目 HTML（在跳脫之後計算長度）
 * - 先依序縮短可縮短的欄位：摘要 -> 來源名稱（上限 30 字）-> value（上限 30 字）-> 標題（上限 60 字）；縮短在跳脫前進行，不切斷 HTML 實體或代理對
 * - 縮短後仍超過上限（例如連結本身極長或連結無效無法產生 href）：回傳空字串 ""，由呼叫端丟棄並計入 oversizedDropped
 */
function formatSingleTelegramAiItemHtml_(parts, maxItemLen) {
  var p = parts || {};
  var limit = (typeof maxItemLen === "number" && maxItemLen > 0) ? maxItemLen : TG_MAX_BLOCK_LEN;
  var rawUrl = String(p.url === undefined || p.url === null ? "" : p.url).replace(/^'/, "").trim();
  var normUrl = rawUrl ? normalizeTelegramAiUrlKey_(rawUrl) : "";
  if (rawUrl && !normUrl) {
    // 附有連結但連結超長或無法正規化產生 <a href="...">：不得無連結送出，直接丟棄
    return "";
  }

  var curTitle = String(p.title === undefined || p.title === null ? "" : p.title);
  var curValue = String(p.value === undefined || p.value === null ? "" : p.value);
  var curSrc = String(p.src === undefined || p.src === null ? "" : p.src);
  var curSummary = String(p.summary === undefined || p.summary === null ? "" : p.summary);
  var verifyTag = p.verify ? " ⚠️<b>【需查證】</b>" : "";
  var lvlTag = p.level ? ("[" + tgEscapeHtml_(p.level) + "]") : "";

  var assembleItem = function(titleStr, valStr, srcStr, sumEscStr) {
    var srcLink = normUrl
      ? ('<a href="' + tgEscapeHtml_(normUrl) + '">' + tgEscapeHtml_(srcStr || "來源連結") + '</a>')
      : tgEscapeHtml_(srcStr || "無連結");
    var valBadge = valStr ? ("（" + tgEscapeHtml_(valStr) + "）") : "";
    var prefixHtml = "・<b>" + tgEscapeHtml_(titleStr) + "</b>" + valBadge + verifyTag + "\n  └ ";
    var suffixHtml = "（" + lvlTag + " " + srcLink + "）";
    return {
      prefixHtml: prefixHtml,
      suffixHtml: suffixHtml,
      html: prefixHtml + sumEscStr + suffixHtml
    };
  };

  var tryFitByShorteningSummary = function(titleStr, valStr, srcStr, sumRawStr) {
    var fullSumEsc = tgEscapeHtml_(sumRawStr);
    var fullBuilt = assembleItem(titleStr, valStr, srcStr, fullSumEsc);
    if (fullBuilt.html.length <= limit) {
      return fullBuilt.html;
    }
    var availForSummary = limit - fullBuilt.prefixHtml.length - fullBuilt.suffixHtml.length - 3;
    if (availForSummary <= 0) {
      var minBuilt = assembleItem(titleStr, valStr, srcStr, "...");
      return minBuilt.html.length <= limit ? minBuilt.html : "";
    }
    var targetLen = Math.min(sumRawStr.length, availForSummary);
    while (targetLen > 0) {
      var sub = sliceSurrogateSafe_(sumRawStr, targetLen);
      if (!sub) break;
      var subEsc = tgEscapeHtml_(sub) + "...";
      var candBuilt = assembleItem(titleStr, valStr, srcStr, subEsc);
      if (candBuilt.html.length <= limit) {
        return candBuilt.html;
      }
      var excess = candBuilt.html.length - limit;
      targetLen = sub.length - Math.max(1, Math.ceil(excess / 2));
    }
    var fallbackBuilt = assembleItem(titleStr, valStr, srcStr, "...");
    return fallbackBuilt.html.length <= limit ? fallbackBuilt.html : "";
  };

  // 步驟 1：只縮短摘要（僅當來源名稱、value、標題未超長且固定外殼留有空間時直接採用；若固定外殼過長則繼續依序縮短來源名稱/value/標題）
  var shell0 = assembleItem(curTitle, curValue, curSrc, "");
  if (shell0.html.length + tgEscapeHtml_(curSummary).length <= limit) {
    return assembleItem(curTitle, curValue, curSrc, tgEscapeHtml_(curSummary)).html;
  }
  var canKeepUnshortenedMeta = (
    curSrc.length <= 30 &&
    curValue.length <= 30 &&
    curTitle.length <= 60 &&
    (limit - shell0.html.length) >= 4
  );
  if (canKeepUnshortenedMeta) {
    var fitStep1 = tryFitByShorteningSummary(curTitle, curValue, curSrc, curSummary);
    if (fitStep1) return fitStep1;
  }

  // 步驟 2：縮短來源名稱（上限 30 字，跳脫前進行）
  if (curSrc.length > 30) {
    curSrc = sliceSurrogateSafe_(curSrc, 30) + "...";
  }
  var shell2 = assembleItem(curTitle, curValue, curSrc, "");
  if (curValue.length <= 30 && curTitle.length <= 60 && (limit - shell2.html.length) >= 4) {
    var fitStep2 = tryFitByShorteningSummary(curTitle, curValue, curSrc, curSummary);
    if (fitStep2) return fitStep2;
  }

  // 步驟 3：縮短 value（上限 30 字，跳脫前進行）
  if (curValue.length > 30) {
    curValue = sliceSurrogateSafe_(curValue, 30) + "...";
  }
  var shell3 = assembleItem(curTitle, curValue, curSrc, "");
  if (curTitle.length <= 60 && (limit - shell3.html.length) >= 4) {
    var fitStep3 = tryFitByShorteningSummary(curTitle, curValue, curSrc, curSummary);
    if (fitStep3) return fitStep3;
  }

  // 步驟 4：縮短標題（上限 60 字，跳脫前進行；注意無連結項目以標題為鍵，只有在有連結時才允許縮短標題，否則若無連結項目連 60 字標題都放不下則直接丟棄以免鍵不一致）
  if (normUrl && curTitle.length > 60) {
    curTitle = sliceSurrogateSafe_(curTitle, 60) + "...";
  }
  var fitStep4 = tryFitByShorteningSummary(curTitle, curValue, curSrc, curSummary);
  if (fitStep4 && fitStep4.length <= limit) {
    return fitStep4;
  }
  return "";
}

/**
 * s31b §1 & s31c §1~§2 純函式：產生「AI 消息摘要」區塊陣列並統計因超長或無法抽回鍵而丟棄的項目數（oversizedDropped）
 * - 以單則新聞為不可分割的單位組 block，確保每個 block 長度皆 <= blockLimit
 * - 輸出前做最後檢查：任何單則或組裝後的 block 超過切分上限，或抽不回該 block 內所有項目的鍵時，丟棄該項目，絕不交給 splitTelegramBlocksToChunks_
 */
function buildTelegramAiSummaryBlocksWithStats_(rawRowsOrItems, maxBlockLenOpt) {
  var list = Array.isArray(rawRowsOrItems) ? rawRowsOrItems : [];
  var blockLimit = (typeof maxBlockLenOpt === "number" && maxBlockLenOpt > 0) ? maxBlockLenOpt : TG_MAX_BLOCK_LEN;
  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v).trim();
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };

  var stockGroups = {};
  var stockOrder = [];
  var themeGroups = {};
  var themeOrder = [];
  var oversizedDropped = 0;

  list.forEach(function(r) {
    var cat = "", code = "", name = "", title = "", summary = "", value = "", url = "", src = "", level = "", verify = false;
    if (Array.isArray(r)) {
      cat = unq(r[2]);
      code = normalizeCode_(unq(r[3]));
      name = unq(r[4]);
      title = unq(r[5]);
      summary = unq(r[6]);
      value = unq(r[7]);
      url = unq(r[8]);
      src = unq(r[9]);
      level = unq(r[10]);
      verify = (unq(r[12]) === "是" || r[12] === true);
    } else if (r && typeof r === "object") {
      cat = unq(r.cat);
      code = normalizeCode_(unq(r.code));
      name = unq(r.name || r.theme);
      title = unq(r.title);
      summary = unq(r.summary);
      value = unq(r.value);
      url = unq(r.url);
      src = unq(r.src);
      level = unq(r.level);
      verify = (r.verify === true || unq(r.verify) === "是");
    }
    if (!title) return;

    var rawUrlTrimmed = String(url || "").replace(/^'/, "").trim();
    var normUrl = rawUrlTrimmed ? normalizeTelegramAiUrlKey_(rawUrlTrimmed) : "";
    if (rawUrlTrimmed && !normUrl) {
      oversizedDropped++;
      return;
    }

    var itemParts = {
      cat: cat,
      code: code,
      name: name,
      title: title,
      summary: summary,
      value: value,
      url: normUrl,
      src: src,
      level: level,
      verify: verify
    };
    var grpKey = buildTelegramAiGroupKey_(itemParts);
    var expectedKey = normUrl
      ? ("url:" + normUrl)
      : ("title:" + normalizeTelegramAiTitleKey_(title));
    itemParts.expectedKey = expectedKey;

    if (cat === "題材") {
      if (!themeGroups[grpKey]) {
        themeGroups[grpKey] = { sampleItem: itemParts, items: [] };
        themeOrder.push(grpKey);
      }
      themeGroups[grpKey].items.push(itemParts);
    } else {
      if (!stockGroups[grpKey]) {
        stockGroups[grpKey] = { sampleItem: itemParts, items: [] };
        stockOrder.push(grpKey);
      }
      stockGroups[grpKey].items.push(itemParts);
    }
  });

  var blocks = [];
  var keptItemsCount = 0;

  var pushGroupAsAtomicItemBlocks = function(groupObj) {
    if (!groupObj || !groupObj.items || !groupObj.items.length) return;
    var firstHeader = buildTelegramAiGroupHeaderHtml_(groupObj.sampleItem, false);
    var contHeader = buildTelegramAiGroupHeaderHtml_(groupObj.sampleItem, true);
    var maxHeaderLen = Math.max(firstHeader.length, contHeader.length);
    var maxSingleItemLen = blockLimit - maxHeaderLen - 1;
    if (maxSingleItemLen <= 20) {
      oversizedDropped += groupObj.items.length;
      return;
    }

    var verifiedEntries = [];
    groupObj.items.forEach(function(parts) {
      var lineHtml = formatSingleTelegramAiItemHtml_(parts, maxSingleItemLen);
      if (!lineHtml) {
        oversizedDropped++;
        return;
      }
      var singleBlockTest = contHeader + "\n" + lineHtml;
      if (singleBlockTest.length > blockLimit) {
        oversizedDropped++;
        return;
      }
      var extractedSingle = extractTelegramAiSentKeysFromHtml_(singleBlockTest, {});
      if (!parts.expectedKey || !extractedSingle[parts.expectedKey]) {
        oversizedDropped++;
        return;
      }
      verifiedEntries.push({
        lineHtml: lineHtml,
        expectedKey: parts.expectedKey
      });
    });

    if (!verifiedEntries.length) return;

    var finalizeAndPushBlock = function(blkHtml, entriesInBlock) {
      if (!blkHtml || blkHtml.length > blockLimit) {
        oversizedDropped += entriesInBlock.length;
        return;
      }
      var extractedBlk = extractTelegramAiSentKeysFromHtml_(blkHtml, {});
      var allKeysPresent = entriesInBlock.every(function(e) {
        return Boolean(extractedBlk[e.expectedKey]);
      });
      if (!allKeysPresent) {
        oversizedDropped += entriesInBlock.length;
        return;
      }
      blocks.push(blkHtml);
      keptItemsCount += entriesInBlock.length;
    };

    var curBlock = firstHeader + "\n" + verifiedEntries[0].lineHtml;
    var curEntries = [verifiedEntries[0]];
    for (var idx = 1; idx < verifiedEntries.length; idx++) {
      var entry = verifiedEntries[idx];
      var candidate = curBlock + "\n" + entry.lineHtml;
      if (candidate.length <= blockLimit) {
        curBlock = candidate;
        curEntries.push(entry);
      } else {
        finalizeAndPushBlock(curBlock, curEntries);
        curBlock = contHeader + "\n" + entry.lineHtml;
        curEntries = [entry];
      }
    }
    if (curEntries.length > 0) {
      finalizeAndPushBlock(curBlock, curEntries);
    }
  };

  if (stockOrder.length > 0) {
    var beforeStockBlockIdx = blocks.length;
    stockOrder.forEach(function(gk) {
      pushGroupAsAtomicItemBlocks(stockGroups[gk]);
    });
    if (blocks.length > beforeStockBlockIdx) {
      blocks.splice(beforeStockBlockIdx, 0, "📰 <b>個股消息摘要</b>");
    }
  }
  if (themeOrder.length > 0) {
    var beforeThemeBlockIdx = blocks.length;
    themeOrder.forEach(function(gk) {
      pushGroupAsAtomicItemBlocks(themeGroups[gk]);
    });
    if (blocks.length > beforeThemeBlockIdx) {
      blocks.splice(beforeThemeBlockIdx, 0, "🔥 <b>題材消息摘要</b>");
    }
  }

  return {
    blocks: blocks,
    keptItemsCount: keptItemsCount,
    oversizedDropped: oversizedDropped
  };
}

function buildTelegramAiSummaryBlocks_(rawRowsOrItems, maxBlockLenOpt) {
  return buildTelegramAiSummaryBlocksWithStats_(rawRowsOrItems, maxBlockLenOpt).blocks;
}

function buildTelegramAiSummaryHtml_(rawRowsOrItems) {
  return buildTelegramAiSummaryBlocks_(rawRowsOrItems).join("\n\n");
}

/**
 * 階段 T (D-T5) 純函式：產生【通知】全文區塊陣列（只針對本次新增且標題以【通知】開頭之列）
 */
function buildTelegramNoticeBlocks_(rawRowsOrItems) {
  var list = Array.isArray(rawRowsOrItems) ? rawRowsOrItems : [];
  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v).trim();
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };
  var blocks = [];
  list.forEach(function(r) {
    var title = "", summary = "", value = "", url = "", src = "";
    if (Array.isArray(r)) {
      title = unq(r[5]);
      summary = unq(r[6]);
      value = unq(r[7]);
      url = unq(r[8]);
      src = unq(r[9]);
    } else if (r && typeof r === "object") {
      title = unq(r.title);
      summary = unq(r.summary);
      value = unq(r.value);
      url = unq(r.url);
      src = unq(r.src);
    }
    if (title.indexOf("【通知】") !== 0) return;
    var line = "🔔 <b>" + tgEscapeHtml_(title) + "</b>" + (value ? "（" + tgEscapeHtml_(value) + "）" : "");
    if (summary) line += "\n" + tgEscapeHtml_(summary);
    if (url || src) {
      var sLink = url ? tgSafeHttpsLink_(url, src || "來源連結") : tgEscapeHtml_(src);
      line += "\n來源：" + sLink;
    }
    blocks.push(line);
  });
  return blocks;
}

function buildTelegramNoticeHtml_(rawRowsOrItems) {
  return buildTelegramNoticeBlocks_(rawRowsOrItems).join("\n\n");
}

/**
 * s31 §1-2：從「消息原始」建立 { 正規化連結: 日期(yyyy/MM/dd) } 對照表（在鎖外先讀好傳入，供 AI 摘要過期判定使用）
 */
function buildRawNewsDateMapByUrl_(ssOpt) {
  var map = {};
  try {
    var ss = ssOpt || SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss ? ss.getSheetByName(RAW_NEWS_SHEET_NAME) : null;
    if (!sh || sh.getLastRow() < 2) return map;
    var vals = sh.getRange(2, 1, sh.getLastRow() - 1, Math.min(RAW_NEWS_HEADERS.length, Math.max(5, sh.getLastColumn()))).getValues();
    var unq = function(v) {
      var s = String(v === undefined || v === null ? "" : v).trim();
      return s.charAt(0) === "'" ? s.substring(1) : s;
    };
    for (var i = 0; i < vals.length; i++) {
      var r = vals[i];
      var dRaw = r[0] instanceof Date
        ? Utilities.formatDate(r[0], "Asia/Taipei", "yyyy/MM/dd")
        : equityDateKey_(unq(r[0]));
      var normUrl = normalizeTelegramAiUrlKey_(unq(r[4]));
      if (!normUrl || !dRaw || !/^\d{4}\/\d{2}\/\d{2}$/.test(dRaw)) continue;
      if (!map[normUrl]) {
        map[normUrl] = dRaw;
      }
    }
  } catch (eRawMap) {}
  return map;
}

/**
 * s31 §1-1 ~ §1-5 純函式：依已發送鍵集合（sentKeySet）與消息原始日期對照過濾 AI 摘要項目，產生過濾後的 blocks 與不含略過計數行之 hashSource
 */
function buildFilteredTelegramAiSummaryPayload_(rawRowsOrItems, headerTitle, opts) {
  var list = Array.isArray(rawRowsOrItems) ? rawRowsOrItems : [];
  var options = (opts && typeof opts === "object") ? opts : {};
  var applyFilter = Boolean(options.applyFilter);
  var sentKeySet = (options.sentKeySet && typeof options.sentKeySet === "object") ? options.sentKeySet : {};
  var rawUrlDateMap = (options.rawNewsUrlDateMap && typeof options.rawNewsUrlDateMap === "object") ? options.rawNewsUrlDateMap : {};
  var minAllowedNewsDate = String(options.minAllowedNewsDate || "").trim();
  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v).trim();
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };

  var validItems = [];
  list.forEach(function(r) {
    var title = Array.isArray(r) ? unq(r[5]) : unq(r && r.title);
    if (!title) return;
    validItems.push(r);
  });

  if (!validItems.length) {
    return {
      skipEnqueue: true,
      reason: "no_ai_summary_items",
      blocks: [],
      hashSource: "",
      omittedCount: 0
    };
  }

  var keptItems = [];
  var omittedCount = 0;
  var preOversizedDropped = 0;
  var seenInBatch = {};

  if (!applyFilter) {
    validItems.forEach(function(r) {
      var rawUrl = Array.isArray(r) ? unq(r[8]) : unq(r && r.url);
      var normUrl = rawUrl ? normalizeTelegramAiUrlKey_(rawUrl) : "";
      if (rawUrl && !normUrl) {
        preOversizedDropped++;
        return;
      }
      var title = Array.isArray(r) ? unq(r[5]) : unq(r && r.title);
      var groupKey = buildTelegramAiGroupKey_(r);
      var baseKey = normUrl
        ? ("url:" + normUrl)
        : ("title:" + normalizeTelegramAiTitleKey_(title));
      var scopedKey = baseKey ? (baseKey + "||" + groupKey) : "";
      if (scopedKey && seenInBatch[scopedKey]) {
        return;
      }
      if (scopedKey) seenInBatch[scopedKey] = true;
      keptItems.push(r);
    });
  } else {
    validItems.forEach(function(r) {
      var title = Array.isArray(r) ? unq(r[5]) : unq(r && r.title);
      var rawUrl = Array.isArray(r) ? unq(r[8]) : unq(r && r.url);
      var normUrl = rawUrl ? normalizeTelegramAiUrlKey_(rawUrl) : "";
      if (rawUrl && !normUrl) {
        // s31c §2：連結本身極長或無效無法產生 href，不寫入 Telegram、不算已送、不計入「另有 N 則」
        preOversizedDropped++;
        return;
      }
      var groupKey = buildTelegramAiGroupKey_(r);
      var baseKey = normUrl
        ? ("url:" + normUrl)
        : ("title:" + normalizeTelegramAiTitleKey_(title));
      var scopedKey = baseKey ? (baseKey + "||" + groupKey) : "";

      // s31c §3 & s31d §1 步驟 1：先以「連結 + 對象」（無連結為「標題 + 對象」）去掉同批重複，靜默去掉，不計數
      if (scopedKey && seenInBatch[scopedKey]) {
        return;
      }
      if (scopedKey) seenInBatch[scopedKey] = true;

      // s31d §1 步驟 2：對唯一的項目以「只看連結」（無連結時為標題，不帶對象）判斷已送與過期，略過的才計入 N
      if (baseKey && sentKeySet[baseKey]) {
        omittedCount++;
        return;
      }

      if (minAllowedNewsDate && normUrl && Object.prototype.hasOwnProperty.call(rawUrlDateMap, normUrl)) {
        var newsDate = String(rawUrlDateMap[normUrl] || "").trim();
        if (newsDate && newsDate < minAllowedNewsDate) {
          omittedCount++;
          return;
        }
      }

      keptItems.push(r);
    });
  }

  var builtStats = keptItems.length > 0
    ? buildTelegramAiSummaryBlocksWithStats_(keptItems, options.maxBlockLen)
    : { blocks: [], keptItemsCount: 0, oversizedDropped: 0 };
  var totalOversizedDropped = preOversizedDropped + (Number(builtStats.oversizedDropped) || 0);
  if (totalOversizedDropped > 0) {
    Logger.log("⚠️ Telegram AI 摘要略過超長或無法保留去重鍵之項目: count=" + totalOversizedDropped);
  }

  var stableBlocks = builtStats.blocks;
  if (!stableBlocks.length) {
    return {
      skipEnqueue: true,
      reason: "no_new_items_after_dedupe",
      blocks: [],
      hashSource: "",
      omittedCount: omittedCount,
      oversizedDropped: totalOversizedDropped
    };
  }

  var baseTitle = String(headerTitle || "系統摘要").trim();
  var hashSource = baseTitle + "\n" + stableBlocks.join("\n\n");
  var finalBlocks = omittedCount > 0
    ? stableBlocks.concat(["（另有 " + omittedCount + " 則先前已發送或過期，完整內容見情報頁）"])
    : stableBlocks;

  return {
    skipEnqueue: false,
    reason: "",
    blocks: finalBlocks,
    hashSource: hashSource,
    omittedCount: omittedCount,
    oversizedDropped: totalOversizedDropped
  };
}

/**
 * 階段 T (D-T1) & s31 §1 & s31c §2：情報寫入成功後的共用入列掛鉤（在 writeIntelPart_ 釋放鎖之後呼叫，只放進 TG佇列，不直接呼叫 Telegram）
 */
function dispatchTelegramIntelHook_(part, date, session, actualNewRows) {
  var rows = Array.isArray(actualNewRows) ? actualNewRows : [];
  if (!rows.length) return { ok: false, skipped: true, reason: "no_new_rows" };

  var cfg = getTelegramConfig_();
  if (!cfg.enabled) {
    Logger.log("Telegram 未設定 TELEGRAM_BOT_TOKEN 或 TELEGRAM_CHAT_ID，靜默略過。");
    return { ok: false, skipped: true, reason: "telegram_not_configured" };
  }

  var unq = function(v) {
    var s = String(v === undefined || v === null ? "" : v).trim();
    return s.charAt(0) === "'" ? s.substring(1) : s;
  };

  if (part === "通知") {
    var noticeBlocks = buildTelegramNoticeBlocks_(rows);
    if (!noticeBlocks.length) return { ok: false, skipped: true, reason: "no_matching_notice_rows" };
    var noticeBatchHash = computeTelegramHash_(noticeBlocks.join("\n\n")).slice(0, 12);
    return enqueueTelegramEvent_(
      "notice_" + noticeBatchHash,
      "⚠️ 系統通知（" + date + " " + session + "）",
      noticeBlocks,
      date
    );
  }

  if (part === "籌碼財報") {
    var fmBlocks = buildTelegramFinMindBlocks_(rows);
    if (!fmBlocks.length) return { ok: false, skipped: true, reason: "no_finmind_highlights" };
    return enqueueTelegramEvent_(
      "finmind_" + session,
      "💼 籌碼與營收重點（" + date + "）",
      fmBlocks,
      date
    );
  }

  if (part === "消息摘要" || part === "題材消息") {
    var hasAnyTitledRow = rows.some(function(r) {
      var t = Array.isArray(r) ? unq(r[5]) : unq(r && r.title);
      return Boolean(t);
    });
    if (!hasAnyTitledRow) return { ok: false, skipped: true, reason: "no_ai_summary_items" };
    var partLabel = part === "題材消息" ? "AI 題材消息摘要" : "AI 個股消息摘要";
    var aiHeaderTitle = "🤖 " + partLabel + "（" + date + " " + session + "）";
    var normWriteDate = normalizeTelegramDateSlash_(date);
    var writeDt = alertKeyToDate_(normWriteDate);
    var isWriteTradingDay = Boolean(writeDt && isTradingDay_(writeDt));
    var rawNewsUrlDateMap = isWriteTradingDay ? buildRawNewsDateMapByUrl_() : {};
    var minAllowedNewsDate = isWriteTradingDay ? getExpectedPrevTradingDay_(normWriteDate) : "";

    return enqueueTelegramEvent_(
      "ai_" + part + "_" + session,
      aiHeaderTitle,
      [],
      date,
      {
        buildBlocksWithSentKeys: function(sentKeySet) {
          return buildFilteredTelegramAiSummaryPayload_(rows, aiHeaderTitle, {
            applyFilter: isWriteTradingDay,
            sentKeySet: sentKeySet,
            rawNewsUrlDateMap: rawNewsUrlDateMap,
            minAllowedNewsDate: minAllowedNewsDate
          });
        }
      }
    );
  }

  // 其他 part（如「台股」「美股」「podcast」）：依規不發送一般情報，但若其中夾帶標題以【通知】開頭的項目，將該【通知】放進佇列
  var embeddedNoticeRows = rows.filter(function(r) {
    var t = Array.isArray(r) ? unq(r[5]) : unq(r && r.title);
    return t.indexOf("【通知】") === 0;
  });
  if (embeddedNoticeRows.length > 0) {
    var embBlocks = buildTelegramNoticeBlocks_(embeddedNoticeRows);
    if (embBlocks.length) {
      var embHash = computeTelegramHash_(embBlocks.join("\n\n")).slice(0, 12);
      return enqueueTelegramEvent_(
        "notice_" + embHash,
        "⚠️ 系統通知（" + date + " " + session + "）",
        embBlocks,
        date
      );
    }
  }

  return { ok: false, skipped: true, reason: "ignored_part" };
}




