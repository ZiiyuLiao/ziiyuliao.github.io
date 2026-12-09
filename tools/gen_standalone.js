#!/usr/bin/env node
/**
 * 重新產生獨立網頁版 realstock.html 並管理前端日期版本號與 version.json（s19c 安全強化版）
 * 用法：
 *   node tools/gen_standalone.js [--check] [StockWatchlist_Full.js] [realstock.html] [version.json]
 */
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const repoRoot = path.resolve(__dirname, "..");

function formatTaipeiDotDate(dateOrMs = Date.now()) {
  const dt = dateOrMs instanceof Date ? dateOrMs : new Date(Number(dateOrMs));
  const safeDt = Number.isNaN(dt.getTime()) ? new Date() : dt;
  const isoDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(safeDt);
  return isoDate.replace(/-/g, ".");
}

function normalizeDotDate(rawDate) {
  const s = String(rawDate === undefined || rawDate === null ? "" : rawDate).trim();
  const m = s.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
  if (!m) return formatTaipeiDotDate();
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  const day = parseInt(m[3], 10);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) {
    return formatTaipeiDotDate();
  }
  return `${year}.${String(month).padStart(2, "0")}.${String(day).padStart(2, "0")}`;
}

function parseAppVersion_(verStr) {
  if (typeof verStr !== "string") return null;
  const m = verStr.trim().match(/^v?(\d{4})\.(\d{1,2})\.(\d{1,2})-(\d+)$/i);
  if (!m) return null;
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  const day = parseInt(m[3], 10);
  const seq = parseInt(m[4], 10);
  if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day) || Number.isNaN(seq)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31 || seq < 1) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) {
    return null;
  }
  const datePart = `${year}.${String(month).padStart(2, "0")}.${String(day).padStart(2, "0")}`;
  return {
    year,
    month,
    day,
    seq,
    datePart,
    normalized: `${datePart}-${seq}`,
  };
}

function compareAppVersions_(a, b) {
  const pa = parseAppVersion_(a);
  const pb = parseAppVersion_(b);
  if (!pa || !pb) return null;
  if (pa.year !== pb.year) return pa.year > pb.year ? 1 : -1;
  if (pa.month !== pb.month) return pa.month > pb.month ? 1 : -1;
  if (pa.day !== pb.day) return pa.day > pb.day ? 1 : -1;
  if (pa.seq !== pb.seq) return pa.seq > pb.seq ? 1 : -1;
  return 0;
}

/**
 * 純函式 (s19 §1)：計算新版號與是否需要升版
 * @param {string} oldVersion - 舊版號（如 "2026.12.03-1"）
 * @param {string} oldHash - 舊前端雜湊（16 碼 hex）
 * @param {string} newHash - 新前端雜湊（16 碼 hex）
 * @param {string} todayDotDate - 台北今天日期（如 "2026.12.03"）
 * @return {{ version: string, hash: string, changed: boolean }}
 */
function computeNextAppVersion(oldVersion, oldHash, newHash, todayDotDate) {
  const normToday = normalizeDotDate(todayDotDate || formatTaipeiDotDate());
  const parsedOld = parseAppVersion_(oldVersion);
  const oldH = String(oldHash === undefined || oldHash === null ? "" : oldHash).trim();
  const newH = String(newHash === undefined || newHash === null ? "" : newHash).trim();

  if (parsedOld && oldH && newH && oldH === newH) {
    return {
      version: parsedOld.normalized,
      hash: newH,
      changed: false,
    };
  }

  let nextSeq = 1;
  if (parsedOld && parsedOld.datePart === normToday) {
    nextSeq = parsedOld.seq + 1;
  }
  return {
    version: `${normToday}-${nextSeq}`,
    hash: newH,
    changed: true,
  };
}

function createGeneratorSandbox() {
  const sandbox = {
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
    URLSearchParams,
    Intl,
    Logger: { log: () => {}, getLog: () => "" },
    Utilities: {
      formatDate: () => "2026/12/02",
      sleep: () => {},
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: () => "",
        setProperty: () => {},
        deleteProperty: () => {},
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: () => null,
        put: () => {},
        remove: () => {},
      }),
    },
    HtmlService: {
      createHtmlOutput: (h) => ({
        getContent: () => h,
        setTitle: function () { return this; },
        addMetaTag: function () { return this; },
        setXFrameOptionsMode: function () { return this; },
      }),
      XFrameOptionsMode: { ALLOWALL: "ALLOWALL" },
    },
    ContentService: {
      createTextOutput: (t) => ({
        setMimeType: function () { return this; },
        getContent: () => t,
      }),
      MimeType: { JSON: "JSON" },
    },
  };
  vm.createContext(sandbox);
  return sandbox;
}

function replaceVersionConstantsInSource(sourceCode, nextVersion, nextHash) {
  let updated = String(sourceCode);
  const verRe = /^var\s+APP_VERSION\s*=\s*"[^"]*";/m;
  const hashRe = /^var\s+APP_FRONTEND_HASH\s*=\s*"[^"]*";/m;
  if (verRe.test(updated)) {
    updated = updated.replace(verRe, `var APP_VERSION = "${nextVersion}";`);
  } else {
    updated = `var APP_VERSION = "${nextVersion}";\n` + updated;
  }
  if (hashRe.test(updated)) {
    updated = updated.replace(hashRe, `var APP_FRONTEND_HASH = "${nextHash}";`);
  } else {
    updated = updated.replace(
      /^var\s+APP_VERSION\s*=\s*"[^"]*";/m,
      `var APP_VERSION = "${nextVersion}";\nvar APP_FRONTEND_HASH = "${nextHash}";`
    );
  }
  return updated;
}

function atomicWriteFileViaRename(fsImpl, targetPath, content, ts) {
  const tmpPath = `${targetPath}.${process.pid}.${ts}.${crypto.randomUUID()}.tmp`;
  try {
    fsImpl.writeFileSync(tmpPath, content, "utf8");
    fsImpl.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (typeof fsImpl.existsSync === "function" && fsImpl.existsSync(tmpPath)) {
        fsImpl.unlinkSync(tmpPath);
      }
    } catch (_) {}
    throw err;
  }
}

function generateStandalone(opts = {}) {
  const fsImpl = opts.fsImpl || fs;
  const logFn = typeof opts.logFn === "function" ? opts.logFn : (msg) => console.log(msg);
  const srcPath = path.resolve(process.cwd(), opts.srcPath || path.join(repoRoot, "StockWatchlist_Full.js"));
  const outPath = path.resolve(process.cwd(), opts.outPath || path.join(repoRoot, "realstock.html"));
  const versionJsonPath = path.resolve(
    process.cwd(),
    opts.versionJsonPath || path.join(path.dirname(outPath), "version.json")
  );
  const manifestPath = path.resolve(
    process.cwd(),
    opts.manifestPath || path.join(repoRoot, "realstock.webmanifest")
  );
  const checkOnly = Boolean(opts.checkOnly);
  const nowMs = opts.nowMs !== undefined ? Number(opts.nowMs) : Date.now();
  const todayDotDate = opts.todayDotDate || formatTaipeiDotDate(nowMs);
  const backupDir = opts.backupDir || os.tmpdir();

  // s34 §6：驗證 realstock.webmanifest 存在且 JSON 可解析
  const manifestLookupFs =
    typeof fsImpl.existsSync === "function" && fsImpl.existsSync(manifestPath) ? fsImpl : fs;
  if (typeof manifestLookupFs.existsSync === "function" && !manifestLookupFs.existsSync(manifestPath)) {
    throw new Error(`找不到 Web App Manifest：${manifestPath}`);
  }
  const manifestRaw = manifestLookupFs.readFileSync(manifestPath, "utf8");
  let manifestObj = null;
  try {
    manifestObj = JSON.parse(manifestRaw);
  } catch (eMan) {
    throw new Error(`realstock.webmanifest JSON 解析失敗：${eMan.message}`);
  }
  if (!manifestObj || typeof manifestObj !== "object" || Array.isArray(manifestObj)) {
    throw new Error("realstock.webmanifest 必須為 JSON 物件");
  }

  const code = fsImpl.readFileSync(srcPath, "utf8");
  const sandbox = createGeneratorSandbox();
  vm.runInContext(code, sandbox, { filename: path.basename(srcPath) });

  const oldVersion = typeof sandbox.APP_VERSION === "string" ? sandbox.APP_VERSION : "";
  const oldHash = typeof sandbox.APP_FRONTEND_HASH === "string" ? sandbox.APP_FRONTEND_HASH : "";

  // 1. 先以固定版號佔位字串產生一次網頁，計算 sha256 前 16 碼
  sandbox.APP_VERSION = "__APP_VERSION__";
  sandbox.APP_FRONTEND_HASH = "__APP_FRONTEND_HASH__";
  const placeholderHtml = sandbox.buildMobileAppHtml(null, true);
  if (typeof placeholderHtml !== "string" || !placeholderHtml.includes("<!DOCTYPE html>")) {
    throw new Error("buildMobileAppHtml(null, true) 未回傳有效 HTML");
  }
  const newHash = crypto.createHash("sha256").update(placeholderHtml, "utf8").digest("hex").slice(0, 16);

  // 2. 判斷是否需要升版
  const verDecision = computeNextAppVersion(oldVersion, oldHash, newHash, todayDotDate);

  if (checkOnly) {
    return {
      checkOnly: true,
      changed: verDecision.changed,
      oldVersion,
      version: verDecision.version,
      oldHash,
      hash: verDecision.hash,
      statusText: verDecision.changed
        ? `需要升版：${oldVersion || "(無)"} -> ${verDecision.version} (hash ${oldHash || "(無)"} -> ${verDecision.hash})`
        : `不需要升版：v${verDecision.version} (hash ${verDecision.hash})`,
    };
  }

  // 3. s19c §1.1：先在記憶體中算完並驗證全部產出（新版號、更新後原始碼語法、最終 HTML 與內嵌 JS 語法、version.json），才開始寫任何檔案
  const updatedCode = verDecision.changed
    ? replaceVersionConstantsInSource(code, verDecision.version, verDecision.hash)
    : code;
  if (verDecision.changed) {
    new vm.Script(updatedCode, { filename: path.basename(srcPath) });
  }

  sandbox.APP_VERSION = verDecision.version;
  sandbox.APP_FRONTEND_HASH = verDecision.hash;
  const html = sandbox.buildMobileAppHtml(null, true);
  if (typeof html !== "string" || !html.includes("<!DOCTYPE html>")) {
    throw new Error("buildMobileAppHtml(null, true) 未回傳有效 HTML");
  }
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!scriptMatch) {
    throw new Error("產生的 HTML 中找不到 <script> 區塊");
  }
  new vm.Script(scriptMatch[1], { filename: "realstock.inline.js" });

  const versionJsonContent = `${JSON.stringify({ version: verDecision.version })}\n`;
  JSON.parse(versionJsonContent);

  // 4. s19c §1.2 & §1.4：寫入順序 Step A — 先寫原始碼（硬連結只能原地寫入：先備份至 os.tmpdir() -> 原地寫入 -> 讀回逐位元比對 -> 失敗時用備份原地還原 -> 成功後刪除備份）
  let backupPath = "";
  if (verDecision.changed) {
    backupPath = path.join(backupDir, `${path.basename(srcPath)}.gen-backup-${nowMs}`);
    fsImpl.writeFileSync(backupPath, code, "utf8");
    logFn(`Backup created: ${backupPath}`);

    try {
      fsImpl.writeFileSync(srcPath, updatedCode, "utf8");
      const readBack = fsImpl.readFileSync(srcPath, "utf8");
      if (
        typeof readBack !== "string" ||
        Buffer.compare(Buffer.from(readBack, "utf8"), Buffer.from(updatedCode, "utf8")) !== 0
      ) {
        throw new Error("原始碼寫入後讀回比對不一致");
      }
    } catch (writeErr) {
      let restored = false;
      try {
        const backupData = fsImpl.readFileSync(backupPath, "utf8");
        fsImpl.writeFileSync(srcPath, backupData, "utf8");
        restored = true;
      } catch (_) {
        try {
          fsImpl.writeFileSync(srcPath, code, "utf8");
          restored = true;
        } catch (_2) {}
      }
      const errMsg = `寫入 ${path.basename(srcPath)} 失敗（${writeErr.message}），${
        restored ? "已由備份還原原內容" : `備份位於 ${backupPath}`
      }；亦可執行 git checkout -- StockWatchlist_Full.js 復原。`;
      const wrapped = new Error(errMsg);
      wrapped.cause = writeErr;
      wrapped.backupPath = backupPath;
      wrapped.restored = restored;
      throw wrapped;
    }

    // 寫入與讀回比對成功後刪除備份
    try {
      fsImpl.unlinkSync(backupPath);
    } catch (_) {}
  }

  // 5. s19c §1.3 & §1.4：寫入順序 Step B — 再寫 realstock.html（同目錄暫存檔 + renameSync）
  atomicWriteFileViaRename(fsImpl, outPath, html, nowMs);

  // 6. s19c §1.3 & §1.4：寫入順序 Step C — 最後寫 version.json（同目錄暫存檔 + renameSync，確保宣告的版號對應的網頁已存在）
  let existingVersionJson = "";
  try {
    if (typeof fsImpl.existsSync === "function" && fsImpl.existsSync(versionJsonPath)) {
      existingVersionJson = fsImpl.readFileSync(versionJsonPath, "utf8");
    }
  } catch (_) {}
  if (existingVersionJson !== versionJsonContent) {
    atomicWriteFileViaRename(fsImpl, versionJsonPath, versionJsonContent, nowMs);
  }

  return {
    checkOnly: false,
    changed: verDecision.changed,
    oldVersion,
    version: verDecision.version,
    oldHash,
    hash: verDecision.hash,
    bytes: Buffer.byteLength(html, "utf8"),
    outPath,
    versionJsonPath,
    backupPath,
  };
}

if (require.main === module) {
  const rawArgs = process.argv.slice(2);
  const checkOnly = rawArgs.includes("--check");
  const posArgs = rawArgs.filter((a) => !a.startsWith("--"));

  try {
    const res = generateStandalone({
      checkOnly,
      srcPath: posArgs[0],
      outPath: posArgs[1],
      versionJsonPath: posArgs[2],
    });

    if (checkOnly) {
      console.log(res.statusText);
    } else {
      console.log(
        `Generated ${path.relative(repoRoot, res.outPath)} (${res.bytes} bytes), version v${res.version} (${
          res.changed ? "bumped" : "unchanged"
        }), inline JS syntax OK.`
      );
    }
  } catch (err) {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  }
}

module.exports = {
  formatTaipeiDotDate,
  normalizeDotDate,
  parseAppVersion_,
  compareAppVersions_,
  computeNextAppVersion,
  replaceVersionConstantsInSource,
  generateStandalone,
};
