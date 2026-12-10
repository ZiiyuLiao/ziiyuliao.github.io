const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadBackend } = require("./helpers/load_backend");

function makeDateStr(idx) {
  const baseMs = Date.UTC(2026, 5, 1) + idx * 86400000;
  const d = new Date(baseMs);
  return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}`;
}

/**
 * 依據傳入的收盤價與最高價陣列建立模擬 K 線（不使用任何個人持股或觀察股代號/真實 K 線）
 */
function buildSyntheticBars(specList) {
  return specList.map((item, idx) => {
    const dt = item.date || makeDateStr(idx);
    const c = Number(item.c);
    const h = item.h !== undefined ? Number(item.h) : c + 1;
    const l = item.l !== undefined ? Number(item.l) : c - 1;
    const o = item.o !== undefined ? Number(item.o) : c;
    const v = item.v !== undefined ? Number(item.v) : 1000;
    return [dt, o, h, l, c, v];
  });
}

function createFrontendSandbox(ctx, opts = {}) {
  const htmlPath = path.resolve(__dirname, "..", "..", "realstock.html");
  const html = fs.readFileSync(htmlPath, "utf8");
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "realstock.html 應包含內嵌 <script>");

  const els = {};
  const lsStore = Object.assign({}, opts.lsInit || {});
  const makeClassList = (owner) => ({
    toggle: (cls, force) => {
      const cur = new Set(String(owner.className || "").split(/\s+/).filter(Boolean));
      const add = force !== undefined ? Boolean(force) : !cur.has(cls);
      if (add) cur.add(cls);
      else cur.delete(cls);
      owner.className = Array.from(cur).join(" ");
    },
    add: (cls) => {
      const cur = new Set(String(owner.className || "").split(/\s+/).filter(Boolean));
      cur.add(cls);
      owner.className = Array.from(cur).join(" ");
    },
    remove: (cls) => {
      const cur = new Set(String(owner.className || "").split(/\s+/).filter(Boolean));
      cur.delete(cls);
      owner.className = Array.from(cur).join(" ");
    },
    contains: (cls) => new Set(String(owner.className || "").split(/\s+/).filter(Boolean)).has(cls),
  });

  const getEl = (id) => {
    if (!els[id]) {
      const el = {
        id,
        innerHTML: "",
        textContent: "",
        innerText: "",
        value: "",
        style: {},
        className: "",
        dataset: {},
        attributes: {},
        offsetParent: {},
        clientWidth: 360,
        clientHeight: 240,
        offsetWidth: 120,
        scrollTop: 0,
        setAttribute: function (k, v) {
          this.attributes[k] = String(v);
        },
        getAttribute: function (k) {
          return this.attributes[k] !== undefined ? this.attributes[k] : null;
        },
        addEventListener: () => {},
        querySelector: () => ({ innerText: "", textContent: "", style: {}, setAttribute: () => {}, getBoundingClientRect: () => ({ left: 0, width: 320 }) }),
        querySelectorAll: () => [],
        insertAdjacentHTML: () => {},
        scrollIntoView: () => {},
      };
      el.classList = makeClassList(el);
      els[id] = el;
    }
    return els[id];
  };

  // 當 dd-body 被設定 innerHTML 時，若其中包含 id="dd-trend-chart-slot"，自動同步建立或更新該元素
  const ddBodyEl = getEl("dd-body");
  let ddBodyHtml = "";
  Object.defineProperty(ddBodyEl, "innerHTML", {
    get() {
      return ddBodyHtml;
    },
    set(v) {
      ddBodyHtml = String(v || "");
      const m = ddBodyHtml.match(/id="dd-trend-chart-slot"\s+data-code="([^"]*)"(?:\s+data-chart-ver="([^"]*)")?/);
      if (m) {
        const slot = getEl("dd-trend-chart-slot");
        slot.innerHTML = "";
        slot.setAttribute("data-code", m[1]);
        slot.dataset.code = m[1];
        slot.setAttribute("data-chart-ver", m[2] || "");
        slot.dataset.chartVer = m[2] || "";
      }
    },
  });

  const docObj = {
    visibilityState: "visible",
    documentElement: { scrollTop: 0 },
    body: { className: "", scrollTop: 0 },
    addEventListener: () => {},
    getElementById: getEl,
    querySelector: () => ({ innerText: "", textContent: "", style: {}, querySelectorAll: () => [] }),
    querySelectorAll: () => [],
    createDocumentFragment: () => ({ appendChild: () => {} }),
    createElement: () => ({ style: {}, appendChild: () => {}, setAttribute: () => {} }),
  };
  docObj.body.classList = makeClassList(docObj.body);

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
    Set,
    Map,
    Promise,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    AbortController: typeof AbortController !== "undefined" ? AbortController : undefined,
    setTimeout: opts.setTimeout || ((fn, ms) => (ms <= 200 ? setTimeout(fn, ms) : 1)),
    clearTimeout: opts.clearTimeout || ((id) => clearTimeout(id)),
    setInterval: opts.setInterval || (() => 1),
    clearInterval: opts.clearInterval || (() => {}),
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(lsStore, k) ? lsStore[k] : null),
      setItem: (k, v) => {
        lsStore[k] = String(v);
      },
      removeItem: (k) => {
        delete lsStore[k];
      },
    },
    location: { hash: "", pathname: "/realstock.html", search: "", replace: () => {} },
    history: { replaceState: () => {} },
    window: {
      innerHeight: 800,
      pageYOffset: 0,
      scrollY: 0,
      scrollTo: () => {},
      addEventListener: () => {},
    },
    document: docObj,
    fetch: opts.fetch || (() => new Promise(() => {})),
  };
  if (opts.google) {
    sb.google = opts.google;
  }

  vm.createContext(sb);
  vm.runInContext(scriptMatch[1], sb);
  return { sb, els, getEl, lsStore, html };
}

test("s36 §1 & Codex 清單 (計算與原型一致性)：CONFIG.SIGNAL.TREND 預設與覆寫、純函式不修改輸入、波段高點等高規則、WIN+PIV 邊界、NEAR_HIGH 距離 9/10/11 根邊界、S1 0.95 邊界、S2 邊界與兩線重合、MIN_GAP 邊界、上包絡與多次假突破、回測與重新站上、零量/異常數值防呆、明日突破價 tick/ETF/指數 0.01 x.xx5 邊界", () => {
  const { ctx } = loadBackend();
  assert.equal(typeof ctx.computeDownTrendLines_, "function");
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.CONFIG.SIGNAL.TREND)), {
    WIN: 60,
    PIV: 3,
    NEAR_HIGH: 10,
    TOP_ZONE: 0.95,
    SHORT_WIN: 30,
    MIN_GAP: 5,
    TOUCH_ATR: 0.5,
  });

  // 1. WIN + PIV 邊界：不足一根 (62)、恰好 (63)、多一根 (64)，且驗證不修改輸入 bars、重複執行一致
  {
    for (const len of [62, 63, 64]) {
      const spec = Array.from({ length: len }, () => ({ o: 80, h: 82, l: 78, c: 80, v: 500 }));
      spec[10] = { o: 115, h: 120, l: 112, c: 114, v: 600 };
      spec[25] = { o: 96, h: 100, l: 94, c: 95, v: 600 };
      const bars = buildSyntheticBars(spec);
      const snapshotBefore = JSON.stringify(bars);
      const r1 = ctx.computeDownTrendLines_(bars);
      const r2 = ctx.computeDownTrendLines_(bars);
      assert.equal(JSON.stringify(bars), snapshotBefore, "computeDownTrendLines_ 不得修改輸入 bars");
      assert.deepEqual(JSON.parse(JSON.stringify(r1)), JSON.parse(JSON.stringify(r2)), "重複執行結果必須完全一致");
      if (len < 63) {
        assert.equal(r1.state, "insufficient_data");
        assert.equal(r1.group, 5);
        assert.equal(r1.main, null);
      } else {
        assert.equal(r1.state, "ok");
        assert.ok(r1.main);
      }
    }
  }

  // 2. 無波段高點（單調下跌與所有價格完全相同）
  {
    const monoDown = buildSyntheticBars(
      Array.from({ length: 70 }, (_, i) => {
        const p = 200 - i * 1.0;
        return { o: p, h: p, l: p - 1, c: p - 0.5 };
      })
    );
    const resMono = ctx.computeDownTrendLines_(monoDown);
    assert.equal(resMono.state, "no_pivot");
    assert.equal(resMono.group, 5);

    const flatAll = buildSyntheticBars(Array.from({ length: 70 }, () => ({ o: 100, h: 100, l: 100, c: 100, v: 500 })));
    const resFlat = ctx.computeDownTrendLines_(flatAll);
    assert.equal(resFlat.state, "no_pivot");
    assert.equal(resFlat.group, 5);
  }

  // 3. Head 決策 1：「接近高點」索引語意 A >= n - 1 - NEAR_HIGH（A 距離最新一根 n-1 為 9、10、11 根的邊界測試），以及 WIN 左邊界 (n-60 vs n-61)
  {
    const n = 70; // 最新一根索引 n - 1 = 69；n - 1 - NEAR_HIGH = 59
    for (const [distFromLast, expectNearHigh] of [
      [9, true],   // A = 60 >= 59 -> near_high
      [10, true],  // A = 59 >= 59 -> near_high (恰好邊界)
      [11, false], // A = 58 < 59  -> 不視為 near_high，正常畫線
    ]) {
      const idxA = (n - 1) - distFromLast;
      const spec = Array.from({ length: n }, () => ({ o: 75, h: 76, l: 74, c: 75, v: 500 }));
      spec[idxA] = { o: 116, h: 120, l: 114, c: 115, v: 800 };
      spec[idxA + 5] = { o: 96, h: 100, l: 94, c: 95, v: 600 }; // B 距離 S1 = 5 = MIN_GAP
      const res = ctx.computeDownTrendLines_(buildSyntheticBars(spec));
      assert.equal(res.A, idxA);
      if (expectNearHigh) {
        assert.equal(res.state, "near_high", `距離最新一根 ${distFromLast} 根 (A=${idxA}) 應為 near_high`);
        assert.equal(res.group, 5);
        assert.equal(res.main, null);
      } else {
        assert.equal(res.state, "ok", `距離最新一根 ${distFromLast} 根 (A=${idxA}) 應正常畫線`);
        assert.ok(res.main);
        assert.equal(res.main.S, idxA);
      }
    }

    // WIN 左邊界：i = n - 64 (= 6, < n-60=10) 不在近 60 根內，i = n - 60 (= 10) 在近 60 根內
    const specWinEdge = Array.from({ length: 70 }, () => ({ o: 75, h: 76, l: 74, c: 75, v: 500 }));
    specWinEdge[6] = { o: 145, h: 150, l: 140, c: 142, v: 800 };  // 6 < n - 60 (WIN 之外)
    specWinEdge[10] = { o: 116, h: 120, l: 114, c: 115, v: 800 }; // n - 60 (WIN 左界內，且左 3 根 7..9 皆為 76 < 120)
    specWinEdge[25] = { o: 96, h: 100, l: 94, c: 95, v: 600 };
    const resWinEdge = ctx.computeDownTrendLines_(buildSyntheticBars(specWinEdge));
    assert.equal(resWinEdge.A, 10, "A 只能從 i >= n - WIN (10) 的波段高點選取");
  }

  // 4. S1 的 TOP_ZONE (0.95) 邊界：略低 (94.99)、恰好等於 (95.00)、略高 (95.01)，以及多個同高最高點與取最後符合者
  {
    for (const [secondHigh, expectS1] of [
      [94.99, 12], // < 0.95 * 100 -> 不取，S1 留在 A=12
      [95.0, 22],  // == 0.95 * 100 -> 取 22
      [95.01, 22], // > 0.95 * 100 -> 取 22
    ]) {
      const spec = Array.from({ length: 70 }, () => ({ o: 70, h: 71, l: 69, c: 70, v: 500 }));
      spec[12] = { o: 98, h: 100, l: 96, c: 97, v: 600 }; // A = 12, H = 100
      spec[22] = { o: 93, h: secondHigh, l: 91, c: 92, v: 600 };
      spec[35] = { o: 82, h: 85, l: 80, c: 81, v: 600 };
      const res = ctx.computeDownTrendLines_(buildSyntheticBars(spec));
      assert.equal(res.S1, expectS1, `secondHigh=${secondHigh} 時 S1 應為 ${expectS1}`);
    }
  }

  // 5. S2 的 SHORT_WIN 左界 (n-30)、S1 之後、以及 p < n - 1 - MIN_GAP 邊界 (n=70 -> p < 64，測試 p=63 vs p=64)，以及兩線重合時去除短期線
  {
    const specS2Edge = Array.from({ length: 70 }, () => ({ o: 70, h: 71, l: 69, c: 70, v: 500 }));
    specS2Edge[15] = { o: 116, h: 120, l: 114, c: 115, v: 600 }; // S1 = 15
    specS2Edge[30] = { o: 102, h: 105, l: 100, c: 101, v: 600 }; // B1 = 30
    specS2Edge[36] = { o: 97, h: 99, l: 95, c: 96, v: 600 };     // 36 < n - 30 = 40 (SHORT_WIN 外，且不干擾 i=40 的左 3 根 37..39)
    specS2Edge[40] = { o: 92, h: 95, l: 90, c: 91, v: 600 };     // n - 30 = 40 (SHORT_WIN 左界內) -> S2 = 40
    specS2Edge[50] = { o: 83, h: 85, l: 81, c: 82, v: 600 };     // B2 = 50
    specS2Edge[64] = { o: 96, h: 98, l: 94, c: 95, v: 600 };     // p = 64 == n - 1 - MIN_GAP (不可作為 S2)
    for (let i = 65; i < 70; i++) specS2Edge[i] = { o: 65, h: 66, l: 64, c: 65, v: 500 };
    const resS2Edge = ctx.computeDownTrendLines_(buildSyntheticBars(specS2Edge));
    assert.equal(resS2Edge.S2, 40, "S2 應選取 i >= n-30 且 i < n-1-MIN_GAP 的最高波段高點 (40)");
    assert.ok(resS2Edge.short);
    assert.equal(resS2Edge.short.S, 40);
  }

  // 6. MIN_GAP (5) 邊界：p - S = 4 (略過)、p - S = 5 (採用)、p - S = 6 (採用)，以及覆寫 CONFIG 參數生效驗證
  {
    for (const [gap, shouldFit] of [
      [4, false],
      [5, true],
      [6, true],
    ]) {
      const spec = Array.from({ length: 70 }, () => ({ o: 70, h: 71, l: 69, c: 70, v: 500 }));
      spec[20] = { o: 116, h: 120, l: 114, c: 115, v: 600 };
      spec[20 + gap] = { o: 96, h: 100, l: 94, c: 95, v: 600 };
      const res = ctx.computeDownTrendLines_(buildSyntheticBars(spec));
      if (shouldFit) {
        assert.ok(res.main, `p - S = ${gap} 應成功建立趨勢線`);
        assert.equal(res.main.B, 20 + gap);
      } else {
        assert.equal(res.main, null, `p - S = ${gap} < MIN_GAP(5) 不得建立趨勢線`);
      }
    }
    // 覆寫 trendCfg.MIN_GAP = 8 時，p - S = 6 變為不可建立
    const specCustomGap = Array.from({ length: 70 }, () => ({ o: 70, h: 71, l: 69, c: 70, v: 500 }));
    specCustomGap[20] = { o: 116, h: 120, l: 114, c: 115, v: 600 };
    specCustomGap[26] = { o: 96, h: 100, l: 94, c: 95, v: 600 };
    const resCustomGap = ctx.computeDownTrendLines_(buildSyntheticBars(specCustomGap), { trendCfg: { MIN_GAP: 8 } });
    assert.equal(resCustomGap.main, null, "覆寫 MIN_GAP=8 時 p-S=6 應不建立趨勢線");
  }

  // 7. 上包絡重畫（較緩斜率取代較陡斜率、相同斜率或較陡斜率不覆蓋）與有效突破後停止重畫
  {
    const specRedraw = Array.from({ length: 70 }, () => ({ o: 65, h: 66, l: 63, c: 64, v: 500 }));
    specRedraw[15] = { o: 115, h: 120, l: 112, c: 114, v: 600 }; // S = 15, H = 120
    specRedraw[25] = { o: 96, h: 100, l: 94, c: 95, v: 600 };    // B=25, H=100, 斜率 = -2.0/日 (i=35 線價=80)
    specRedraw[35] = { o: 79, h: 95, l: 77, c: 79, v: 600 };     // p=35, H=95, C=79 <= 80, 斜率 = -1.25/日 (較緩 -> 更新 B=35)
    specRedraw[45] = { o: 65, h: 75, l: 63, c: 64, v: 600 };     // p=45, H=75, 斜率 = (75-120)/30 = -1.5/日 (較陡 -> 不覆蓋 B=35)
    const resRedraw = ctx.computeDownTrendLines_(buildSyntheticBars(specRedraw));
    assert.equal(resRedraw.main.S, 15);
    assert.equal(resRedraw.main.B, 35, "應保留斜率最平緩的 B=35，不被後面較陡的 p=45 覆蓋");

    // 有效突破（突破後最低價 == 突破前最低價，未嚴格跌破）-> 突破成立，停止重畫
    const specLocked = Array.from({ length: 70 }, () => ({ o: 75, h: 76, l: 74, c: 75, v: 500 }));
    specLocked[15] = { o: 115, h: 120, l: 112, c: 114, v: 600 };
    specLocked[25] = { o: 96, h: 100, l: 94, c: 95, v: 600 };
    for (let i = 30; i < 70; i++) {
      specLocked[i] = { o: 95, h: 97, l: 74, c: 96, v: 1000 }; // 最低價 74 等於突破前最低價 74（未嚴格小於）
    }
    specLocked[45] = { o: 102, h: 105, l: 74, c: 103, v: 800 };
    specLocked[69] = { o: 108, h: 111, l: 107, c: 110, v: 900 };
    const resLocked = ctx.computeDownTrendLines_(buildSyntheticBars(specLocked));
    assert.equal(resLocked.main.B, 25, "突破後最低價等於突破前最低價時不算破底，不得重畫");
    assert.equal(resLocked.main.brk, 30);
    assert.equal(resLocked.main.state, "above");
  }

  // 8. 連續多次假突破（failedBreaks = 2）且重畫後再次突破
  {
    const specMultiFalse = Array.from({ length: 70 }, () => ({ o: 82, h: 83, l: 80, c: 81, v: 500 }));
    specMultiFalse[10] = { o: 116, h: 120, l: 114, c: 115, v: 600 }; // S = 10 (n-60=10), H = 120
    specMultiFalse[20] = { o: 96, h: 100, l: 94, c: 95, v: 600 };    // B1 = 20, H = 100 (斜率 -2.0/日)
    // 第 1 次假突破：i=26 線價=88，收盤 90 > 88；i=28 波段高 H=93 (斜率 (93-120)/18 = -1.5/日)；i=31 跌破 priorLow(80) 到 L=75
    specMultiFalse[26] = { o: 89, h: 91, l: 88, c: 90, v: 900 };
    specMultiFalse[27] = { o: 90, h: 91, l: 89, c: 90, v: 700 };
    specMultiFalse[28] = { o: 91, h: 93, l: 90, c: 91, v: 700 }; // p=28, H=93
    specMultiFalse[29] = { o: 88, h: 89, l: 84, c: 85, v: 600 };
    specMultiFalse[31] = { o: 78, h: 79, l: 75, c: 76, v: 600 }; // L=75 < 80 -> failedBreaks=1, 重畫 B=28 (斜率 -1.5/日)
    for (let i = 32; i < 40; i++) specMultiFalse[i] = { o: 76, h: 77, l: 75, c: 76, v: 500 };
    // 第 2 次假突破：在 i=40 線價 = 120 - 1.5*30 = 75，收盤 79 > 75；i=42 波段高 H=84 (斜率 (84-120)/32 = -1.125/日)；i=46 跌破 priorLow(75) 到 L=70
    specMultiFalse[40] = { o: 76, h: 80, l: 76, c: 79, v: 900 };
    specMultiFalse[41] = { o: 80, h: 82, l: 79, c: 81, v: 700 };
    specMultiFalse[42] = { o: 82, h: 84, l: 80, c: 81, v: 700 }; // p=42, H=84
    specMultiFalse[43] = { o: 78, h: 79, l: 75, c: 76, v: 600 };
    specMultiFalse[44] = { o: 75, h: 76, l: 74, c: 75, v: 500 };
    specMultiFalse[45] = { o: 75, h: 76, l: 74, c: 75, v: 500 };
    specMultiFalse[46] = { o: 72, h: 73, l: 70, c: 71, v: 600 }; // L=70 < 75 -> failedBreaks=2, 重畫 B=42
    for (let i = 47; i < 65; i++) specMultiFalse[i] = { o: 52, h: 53, l: 50, c: 51, v: 500 };
    // 最後在 i=65 真正突破重畫後的線 (i=65 線價 = 120 - 1.125*55 = 58.125，收盤 60 > 58.125)
    for (let i = 65; i < 70; i++) specMultiFalse[i] = { o: 58, h: 62, l: 57, c: 60, v: 1000 };
    const resMultiFalse = ctx.computeDownTrendLines_(buildSyntheticBars(specMultiFalse));
    assert.equal(resMultiFalse.main.B, 42, "經過 2 次假突破後應重畫到 p=42");
    assert.equal(resMultiFalse.main.failedBreaks, 2, "failedBreaks 應為 2");
    assert.equal(resMultiFalse.main.brk, 65, "最後一次重畫後的突破日應為 i=65");
    assert.equal(resMultiFalse.main.daysSince, 5, "n=70, brk=65 -> daysSince = 5 (突破當天算第 1 天)");
    assert.equal(resMultiFalse.main.state, "above");
  }

  // 9. 收盤恰好等於線值時不算突破，收盤等於線值也不計入跌回（C[t] < line.at(t) 才算跌回），今日收盤等於今日線值時為 fell_back
  {
    const specExact = Array.from({ length: 70 }, () => ({ o: 75, h: 76, l: 70, c: 74, v: 500 }));
    specExact[15] = { o: 116, h: 120, l: 114, c: 115, v: 600 }; // S=15, H=120
    specExact[35] = { o: 97, h: 100, l: 95, c: 96, v: 600 };    // B=35, H=100 -> 斜率 = -1.0/日
    for (let i = 36; i < 55; i++) {
      const lv = 120 - (i - 15);
      specExact[i] = { o: lv - 3, h: lv - 1, l: 70, c: lv - 2, v: 500 };
    }
    // i=55 線價 = 80：讓 C[55] = 80 (恰好等於線 -> 不算突破)
    specExact[55] = { o: 79, h: 80, l: 78, c: 80, v: 800 };
    // i=56 線價 = 79：讓 C[56] = 81 (> 79 -> 突破成立！維持平頂 h=82 避免產生新波段高點)
    for (let i = 56; i < 69; i++) {
      specExact[i] = { o: 80, h: 82, l: 75, c: 81, v: 600 };
    }
    // i=60 線價 = 75：讓 C[60] = 75 (恰好等於線 -> 不算跌回 fellBackDays)
    specExact[60] = { o: 75, h: 82, l: 74, c: 75, v: 600 };
    // 最後一根 i=69 線價 = 66：讓 C[69] = 66 (恰好等於今日線值 -> C[n-1] > lineToday 為 false -> state = "fell_back")
    specExact[69] = { o: 66, h: 82, l: 65, c: 66, v: 600 };
    const resExact = ctx.computeDownTrendLines_(buildSyntheticBars(specExact));
    assert.equal(resExact.main.brk, 56, "i=55 收盤等於線不算突破，i=56 收盤高於線才算突破");
    assert.equal(resExact.main.fellBackDays, 0, "收盤等於線值不算跌回線下 (C[t] < line 才計入)");
    assert.equal(resExact.main.state, "fell_back", "今日收盤等於今日線值時未嚴格在線上，狀態應為 fell_back");
  }

  // 10. 零成交量（前 5 日均量為 0 時 brkVolRatio 為 null 不為 Infinity/NaN）與異常值防護
  {
    const specZeroVol = Array.from({ length: 70 }, () => ({ o: 80, h: 82, l: 78, c: 80, v: 0 }));
    specZeroVol[15] = { o: 116, h: 120, l: 114, c: 115, v: 0 };
    specZeroVol[35] = { o: 97, h: 100, l: 95, c: 96, v: 0 };
    for (let i = 55; i < 70; i++) specZeroVol[i] = { o: 88, h: 90, l: 86, c: 89, v: 500 };
    const resZeroVol = ctx.computeDownTrendLines_(buildSyntheticBars(specZeroVol));
    assert.equal(resZeroVol.main.brk, 55);
    assert.equal(resZeroVol.main.brkVolRatio, null, "前 5 日均量為 0 時 brkVolRatio 應為 null 而非 Infinity");
  }

  // 11. 明日突破價嚴格大於原始線值：股票 (9.99/10, 49.95/50, 99.9/100, 999/1000)、ETF (49.95/50)、指數 0.01 格點與 x.xx5 (100.545)、<=0 回 null
  {
    const buildLineWithTomorrowVal = (targetLineTomorrow) => {
      const delta = targetLineTomorrow > 0 ? Math.max(50, targetLineTomorrow * 0.5) : 50;
      const sP = targetLineTomorrow + delta;
      const bP = sP - delta / 2.5;
      const lowC = Math.max(1, targetLineTomorrow > 0 ? Math.min(targetLineTomorrow * 0.8, bP - 10) : 5);
      const spec = Array.from({ length: 70 }, () => ({ o: lowC, h: lowC + 0.5, l: lowC - 0.5, c: lowC, v: 500 }));
      spec[20] = { o: sP - 2, h: sP, l: sP - 4, c: sP - 3, v: 600 };
      spec[40] = { o: bP - 2, h: bP, l: bP - 4, c: bP - 3, v: 600 };
      return buildSyntheticBars(spec);
    };

    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(9.99), { isEtf: false, isIndex: false }).main.breakPriceTomorrow, 10);
    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(10.0), { isEtf: false, isIndex: false }).main.breakPriceTomorrow, 10.05);
    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(49.95), { isEtf: false, isIndex: false }).main.breakPriceTomorrow, 50);
    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(50.0), { isEtf: false, isIndex: false }).main.breakPriceTomorrow, 50.1);
    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(99.9), { isEtf: false, isIndex: false }).main.breakPriceTomorrow, 100);
    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(100.0), { isEtf: false, isIndex: false }).main.breakPriceTomorrow, 100.5);
    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(999), { isEtf: false, isIndex: false }).main.breakPriceTomorrow, 1000);
    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(1000), { isEtf: false, isIndex: false }).main.breakPriceTomorrow, 1005);

    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(49.95), { isEtf: true, isIndex: false }).main.breakPriceTomorrow, 49.96);
    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(50.0), { isEtf: true, isIndex: false }).main.breakPriceTomorrow, 50.05);

    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(23000.5), { isIndex: true }).main.breakPriceTomorrow, 23000.51);
    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(100.545), { isIndex: true }).main.breakPriceTomorrow, 100.55);
    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(0), { isEtf: false, isIndex: false }).main.breakPriceTomorrow, null);
    assert.equal(ctx.computeDownTrendLines_(buildLineWithTomorrowVal(-5), { isEtf: false, isIndex: false }).main.breakPriceTomorrow, null);
  }
});

test("s36 §2 & 補充規格 §3–§6：K 棒範圍推論 (n-68=69 根不裁錨點、n<50 保護)、api=diag_chart 權限矩陣（先驗 WEBAPP_TOKEN、拒絕 INTEL/AI_SUMMARY/同值衝突）、嚴格代號白名單（不 trim 不轉大小寫回 bad_code）、版本快取鍵與舊請求防回寫、唯讀保證", () => {
  const mktFixturePath = path.resolve(__dirname, "fixtures", "s35b_market_kline.json");
  const mktFixture = JSON.parse(fs.readFileSync(mktFixturePath, "utf8"));

  let urlFetchCalled = 0;
  const { ctx, sheetMap } = loadBackend({
    properties: {
      WEBAPP_TOKEN: "TEST_WEBAPP_TOKEN_123456",
      INTEL_TOKEN: "TEST_INTEL_TOKEN_123456",
      AI_SUMMARY_TOKEN: "TEST_AI_SUMMARY_TOKEN_123456",
    },
    fetch: () => {
      urlFetchCalled++;
      throw new Error("getDiagChartData 禁止呼叫 UrlFetchApp");
    },
  });

  // 1. 補充規格 §3：驗證當 A 在最早位置 n - 60 時，起點為 n - 68（索引 92..159 共 68 根 <= 80 根），不會裁切到 S1/S2/A 錨點；同時驗證 n < 50 時安全回傳全部可用 K 棒
  {
    const n160 = 160;
    const spec160 = Array.from({ length: n160 }, () => ({ o: 75, h: 76, l: 74, c: 75, v: 500 }));
    // 令 A = n - 60 = 100 (最早可能位置)
    spec160[100] = { o: 116, h: 120, l: 114, c: 115, v: 800 };
    spec160[120] = { o: 96, h: 100, l: 94, c: 95, v: 600 };
    const bars160 = buildSyntheticBars(spec160);
    const tr160 = ctx.computeDownTrendLines_(bars160);
    assert.equal(tr160.A, 100);
    assert.equal(tr160.S1, 100);
    const chart160 = ctx.extractTrendChartBars_(bars160, tr160);
    assert.equal(chart160.length, 68, "當 A = n - 60 時，從索引 n - 68 = 92 到 n - 1 = 159 共 68 根（<= 80 根，不裁切錨點）");
    assert.equal(chart160[0][0], bars160[92][0], "第一根應為索引 n - 68 = 92");
    assert.equal(chart160[8][0], bars160[100][0], "索引 8 應對齊錨點 A = 100");

    // n < 50 時不拋錯，回傳全部 n 根
    const bars30 = buildSyntheticBars(Array.from({ length: 30 }, () => ({ o: 80, h: 82, l: 78, c: 80, v: 500 })));
    const chart30 = ctx.extractTrendChartBars_(bars30, ctx.computeDownTrendLines_(bars30));
    assert.equal(chart30.length, 30);

    // Worst-case 80 根且帶小數與大成交量的單格 JSON 字元數 < 5,000（遠小於 50,000 上限）
    const worst80 = Array.from({ length: 80 }, (_, i) => [
      `2026/10/${String((i % 28) + 1).padStart(2, "0")}`,
      9999.95,
      10050.55,
      9888.15,
      9955.25,
      999999,
    ]);
    const worstJson = ctx.serializeTrendChartBarsForSheet_(worst80);
    assert.ok(worstJson.length < 5000, `80 根最壞情況 JSON 長度 (${worstJson.length}) 應 < 5000`);
  }

  // 2. 寫入技術體檢表（含大盤 TSE000、一般合成代號 0001、ETF 合成代號 00003L、00001A、00002B、以及過期列 0002）
  const parsedTse25 = ctx.parseKlineOhlcv_(mktFixture.wantrich.TSE000);
  const prefix100 = Array.from({ length: 100 }, (_, i) => [
    makeDateStr(i),
    23500 - i * 10,
    23550 - i * 10,
    23450 - i * 10,
    23500 - i * 10,
    400000,
  ]);
  const tseBars = prefix100.concat(parsedTse25);
  const diagTse = ctx.computeStockDiagnosis_("TSE000", { name: "加權指數", scopeType: "大盤", isIndex: true }, tseBars, null);

  const synSpec = Array.from({ length: 75 }, () => ({ o: 80, h: 82, l: 78, c: 80, v: 500 }));
  synSpec[15] = { o: 116, h: 120, l: 114, c: 115, v: 800 };
  synSpec[35] = { o: 96, h: 100, l: 94, c: 95, v: 700 };
  for (let i = 55; i < 75; i++) synSpec[i] = { o: 90, h: 92, l: 88, c: 91, v: 1000 };
  const synBars = buildSyntheticBars(synSpec);
  const diag0001 = ctx.computeStockDiagnosis_("0001", { name: "模擬測試甲", scopeType: "錢袋1" }, synBars, tseBars);
  const diagEtfL = ctx.computeStockDiagnosis_("00003L", { name: "合成正2", scopeType: "錢袋1" }, synBars, tseBars);

  const ss = ctx.SpreadsheetApp.getActiveSpreadsheet();
  const diagSh = ctx.alertGetSheet_(ss, "技術體檢", ctx.DIAGNOSIS_HEADERS);
  const rowTse = ctx.diagnosisToSheetRow_(diagTse, "2026/12/10 15:10:00");
  const row0001 = ctx.diagnosisToSheetRow_(diag0001, "2026/12/10 15:10:00");
  const rowEtfL = ctx.diagnosisToSheetRow_(diagEtfL, "2026/12/10 15:10:00");
  const staleDiag = Object.assign({}, diag0001, { code: "0002", name: "過期測試乙", barSource: "資料未更新", trend: null, trendChartBars: [] });
  const rowStale = ctx.diagnosisToSheetRow_(staleDiag, "資料過期（原資料日 2026/12/05）");
  diagSh.getRange(2, 1, 4, 48).setValues([rowTse, row0001, rowEtfL, rowStale]);

  const callDoGet = (params) => {
    const out = ctx.doGet({ parameter: params });
    return JSON.parse(out.getContent());
  };

  // 3. 補充規格 §5：權限驗證（只接受 WEBAPP_TOKEN；先驗證權杖再驗代號格式與查表，避免未授權探測）
  {
    assert.deepEqual(callDoGet({ api: "diag_chart", code: "bad_code_format" }), { ok: false, error: "unauthorized" });
    assert.deepEqual(callDoGet({ api: "diag_chart", code: "0009", token: "" }), { ok: false, error: "unauthorized" });
    assert.deepEqual(callDoGet({ api: "diag_chart", code: "0001", token: "WRONG_TOKEN_VALUE_12345" }), { ok: false, error: "unauthorized" });
    assert.deepEqual(callDoGet({ api: "diag_chart", code: "0001", token: "TEST_INTEL_TOKEN_123456" }), { ok: false, error: "unauthorized" });
    assert.deepEqual(callDoGet({ api: "diag_chart", code: "0001", token: "TEST_AI_SUMMARY_TOKEN_123456" }), { ok: false, error: "unauthorized" });
  }

  // 4. 補充規格 §6 & B3：代號格式嚴格白名單（不 trim、不轉大小寫，小寫或含空白一律回 bad_code；全數使用合成代號 0001–0009 / 000001–000009 / 00001A / 00002B / 00003L / TSE000 / OTC000）
  {
    const tok = "TEST_WEBAPP_TOKEN_123456";
    for (const bad of [
      "",
      " 0001",
      "0001 ",
      "\t0001",
      "0001\n",
      "00003l",
      "00001a",
      "tse000",
      "otc000",
      "00003LA",
      "123",
      "1234567",
      "../0001",
      "=0001",
      "０００１",
      "0001;DROP",
    ]) {
      assert.deepEqual(
        callDoGet({ api: "diag_chart", code: bad, token: tok }),
        { ok: false, error: "bad_code" },
        `非法或未正規化代號 ${JSON.stringify(bad)} 必須回傳 bad_code`
      );
    }
    // 合法格式但不在表內 -> not_found
    assert.deepEqual(callDoGet({ api: "diag_chart", code: "00001A", token: tok }), { ok: false, error: "not_found" });
    assert.deepEqual(callDoGet({ api: "diag_chart", code: "00002B", token: tok }), { ok: false, error: "not_found" });
    assert.deepEqual(callDoGet({ api: "diag_chart", code: "000001", token: tok }), { ok: false, error: "not_found" });
    assert.deepEqual(callDoGet({ api: "diag_chart", code: "OTC000", token: tok }), { ok: false, error: "not_found" });

    // 過期列（資料未更新）-> stale_data，不把舊趨勢圖當成今日有效圖表回傳
    assert.deepEqual(callDoGet({ api: "diag_chart", code: "0002", token: tok }), { ok: false, error: "stale_data" });

    // 合法且在表內 -> 成功回傳（含 00003L 與 TSE000），且 readDiagnosisForApi_ 的 trend.chartVer 與 getDiagChartData 的 versionTag 完全一致 (B2)
    const resEtf = callDoGet({ api: "diag_chart", code: "00003L", token: tok });
    assert.equal(resEtf.ok, true);
    assert.equal(resEtf.code, "00003L");
    assert.equal(resEtf.bars.length, diagEtfL.trendChartBars.length);
    const apiDiag = ctx.readDiagnosisForApi_(ss, [{ code: "0001" }, { code: "00003L" }], []);
    assert.equal(apiDiag.holdings["00003L"].trend.chartVer, resEtf.versionTag, "readDiagnosisForApi_ 的 chartVer 必須與 getDiagChartData 的 versionTag 完全一致");
  }

  // 5. 補充規格 §4 & B2 & S1：快取 key 含代號 + 更新時間 + K棒來源 + 內容雜湊、先檢查狀態再查快取、同秒更新內容改變時 versionTag 改變、寫入快取前檢查版本防舊請求回填
  {
    const tok = "TEST_WEBAPP_TOKEN_123456";
    const scriptCache = ctx.CacheService.getScriptCache();
    const res1 = callDoGet({ api: "diag_chart", code: "0001", token: tok });
    assert.equal(res1.ok, true);
    assert.equal(res1.updatedAt, "2026/12/10 15:10:00");
    assert.ok(res1.versionTag && res1.versionTag.startsWith("20261210151000_"));
    const key1 = "DIAG_CHART_0001_" + res1.versionTag;
    assert.ok(scriptCache.get(key1), `應寫入版本化快取鍵 ${key1}`);

    // S1：即使舊快取還在，若試算表該列的 barSource 單獨改為「資料未更新」（時間與第 47、48 欄未變），getDiagChartData 必須先檢查狀態回傳 stale_data，絕不命中舊快取
    const row0001StaleOnly = row0001.slice();
    row0001StaleOnly[35] = "資料未更新";
    diagSh.getRange(3, 1, 1, 48).setValues([row0001StaleOnly]);
    assert.deepEqual(
      callDoGet({ api: "diag_chart", code: "0001", token: tok }),
      { ok: false, error: "stale_data" },
      "S1：先檢查 K 棒來源狀態再查快取，狀態為資料未更新時不得回傳快取中的舊圖"
    );

    // S1 & B2：K 棒來源納入版本雜湊（旺得富日K vs 盤中報價補值），即使 stamp 與第 47、48 欄相同，versionTag 也不同
    const row0001SynSource = row0001.slice();
    row0001SynSource[35] = "盤中報價補值";
    diagSh.getRange(3, 1, 1, 48).setValues([row0001SynSource]);
    const resSynSrc = callDoGet({ api: "diag_chart", code: "0001", token: tok });
    assert.equal(resSynSrc.ok, true);
    assert.notEqual(resSynSrc.versionTag, res1.versionTag, "K 棒來源改變時 versionTag 必須改變");

    // B2：同一秒內更新（updatedAt 完全相同，但內容改變）-> versionTag 必須不同
    const synSpecSameSec = synSpec.slice();
    synSpecSameSec[74] = { o: 91, h: 94, l: 90, c: 93, v: 1200 };
    const diag0001SameSec = ctx.computeStockDiagnosis_("0001", { name: "模擬測試甲", scopeType: "錢袋1" }, buildSyntheticBars(synSpecSameSec), tseBars);
    const row0001SameSec = ctx.diagnosisToSheetRow_(diag0001SameSec, "2026/12/10 15:10:00");
    diagSh.getRange(3, 1, 1, 48).setValues([row0001SameSec]);
    const resSameSec = callDoGet({ api: "diag_chart", code: "0001", token: tok });
    assert.equal(resSameSec.ok, true);
    assert.equal(resSameSec.updatedAt, "2026/12/10 15:10:00");
    assert.notEqual(resSameSec.versionTag, res1.versionTag, "同一秒內更新但內容不同時 versionTag 必須不同");
    assert.equal(resSameSec.bars[resSameSec.bars.length - 1][4], 93);

    // 同日 15:40 重跑更新了 0001 的更新時間與收盤價 -> 產出新 versionTag 並回傳最新圖表
    const synSpecUpdated = synSpec.slice();
    synSpecUpdated[74] = { o: 92, h: 96, l: 91, c: 95, v: 1500 };
    const diag0001Upd = ctx.computeStockDiagnosis_("0001", { name: "模擬測試甲", scopeType: "錢袋1" }, buildSyntheticBars(synSpecUpdated), tseBars);
    const row0001Upd = ctx.diagnosisToSheetRow_(diag0001Upd, "2026/12/10 15:40:00");
    diagSh.getRange(3, 1, 1, 48).setValues([row0001Upd]);

    const res2 = callDoGet({ api: "diag_chart", code: "0001", token: tok });
    assert.equal(res2.ok, true);
    assert.equal(res2.updatedAt, "2026/12/10 15:40:00");
    assert.notEqual(res2.versionTag, res1.versionTag, "更新時間與內容改變後 versionTag 必須改變");
    assert.equal(res2.bars[res2.bars.length - 1][4], 95, "應回傳重跑後的最新收盤價 95");
    const key2 = "DIAG_CHART_0001_" + res2.versionTag;
    assert.ok(scriptCache.get(key2));

    // 模擬併發：在第一次讀取 vals 後、寫入快取前，試算表該列被更新為 16:05:00 -> 舊請求不得寫入快取
    ctx.clearMobileCache_();
    assert.equal(scriptCache.get(key1), null, "clearMobileCache_ 應清除舊圖快取");
    assert.equal(scriptCache.get(key2), null, "clearMobileCache_ 應清除新圖快取");

    let rangeCallCount = 0;
    const origGetRange = diagSh.getRange.bind(diagSh);
    diagSh.getRange = function (r, c, numR, numC) {
      rangeCallCount++;
      const rangeObj = origGetRange(r, c, numR, numC);
      if (rangeCallCount === 2 && r === 3 && numR === 1) {
        // 在寫入快取前的重新確認讀取時，回傳已被新一輪體檢更新為 16:05:00 的列
        const newerRow = row0001Upd.slice();
        newerRow[34] = "2026/12/10 16:05:00";
        return {
          getValues: () => [newerRow],
        };
      }
      return rangeObj;
    };
    const resStaleRace = callDoGet({ api: "diag_chart", code: "0001", token: tok });
    assert.equal(resStaleRace.ok, true);
    assert.equal(
      scriptCache.get("DIAG_CHART_0001_" + resStaleRace.versionTag),
      null,
      "當寫入快取前發現試算表該列更新時間已改變時，舊請求不得把舊圖寫回快取"
    );
    diagSh.getRange = origGetRange;
  }

  // 6. T1 & s36c C1：透過正式入口 runDailyTechnicalDiagnosis 測試「46 欄舊表 + 個股全失敗 + 大盤成功」升級為 48 欄並保留舊個股列
  {
    const legacyHeaders46 = ctx.DIAGNOSIS_HEADERS.slice(0, 46);
    assert.equal(legacyHeaders46.length, 46);
    const legacyRow0003 = row0001.slice(0, 46);
    legacyRow0003[0] = "'0003";
    legacyRow0003[1] = "舊表46欄個股";
    legacyRow0003[2] = "持股";
    const legacyRow0004 = row0001.slice(0, 46);
    legacyRow0004[0] = "'0004";
    legacyRow0004[1] = "舊表46欄觀察";
    legacyRow0004[2] = "觀察";

    const tdays130 = ctx.alertTradingDays_("2026/12/09", 130).slice().reverse();
    const mktBars130 = tdays130.map((d, i) => {
      if (i === 80) return [d, 23800, 24000, 23600, 23750, 450000];
      if (i === 100) return [d, 23200, 23400, 23000, 23150, 420000];
      if (i >= 120) return [d, 23500, 23650, 23400, 23600, 500000];
      return [d, 22800, 22900, 22700, 22850, 380000];
    });

    const { ctx: upgCtx, sheetMap: upgSheets, cacheStore: upgCache } = loadBackend({
      now: new Date("2026-12-09T15:05:00+08:00"),
      cache: {
        MOBILE_DASHBOARD_DATA_V10_1: '{"stale":true}',
        DIAG_CHART_KEYS_V1: JSON.stringify(["DIAG_CHART_0003_old"]),
        DIAG_CHART_0003_old: '{"ok":true}',
      },
      sheets: {
        持股: [
          ["表頭1"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
          ["0003", "舊表46欄個股", 100000, 1000, 100, 105, 5000, 0.05],
        ],
        持股2: [
          ["表頭1"],
          ["股號", "股名", "成本", "股數", "均價", "現價", "未實現損益", "損益率"],
        ],
        觀察清單: [
          ["代號", "名稱", "加入日", "加入理由", "所屬題材", "預計進場價", "備註", "啟用"],
          ["0004", "舊表46欄觀察", "2026/11/10", "合成測試", "測試題材", 100, "", "Y"],
        ],
        "技術體檢": [legacyHeaders46.slice(), legacyRow0003.slice(), legacyRow0004.slice()],
      },
      fetch: (url) => {
        const isMarketUrl = String(url).includes("TSE000") || String(url).includes("OTC000");
        if (!isMarketUrl) {
          return { getResponseCode: () => 500, getContentText: () => "" };
        }
        return {
          getResponseCode: () => 200,
          getContentText: () =>
            JSON.stringify({
              chart: {
                data: [
                  {
                    _ItemName: ["日期", "開", "高", "低", "收", "量"],
                    DataPrice: mktBars130.map((b) => [b[0].replace(/\//g, ""), b[1], b[2], b[3], b[4], b[5]]),
                  },
                ],
              },
            }),
        };
      },
    });

    // 追蹤 LockService 鎖取得與釋放
    let lockAcquired = 0;
    let lockReleased = 0;
    upgCtx.LockService = {
      getScriptLock: () => ({
        tryLock: () => {
          lockAcquired++;
          return true;
        },
        releaseLock: () => {
          lockReleased++;
        },
      }),
    };

    // 直接呼叫正式入口 runDailyTechnicalDiagnosis（個股全失敗，大盤 TSE000 / OTC000 成功）
    const diagRunRes = upgCtx.runDailyTechnicalDiagnosis(true, new Date("2026-12-09T15:05:00+08:00"));
    assert.equal(diagRunRes.ok, false);
    assert.equal(diagRunRes.error, "all_targets_failed");

    // 斷言 1：表頭擴成 48 欄，前 46 欄的表頭不變，第 47、48 欄補上
    const sheetRows = upgSheets["技術體檢"]._data;
    const upgradedHeaderRow = sheetRows[0];
    assert.equal(upgradedHeaderRow.length, 48, "升級後表頭應擴成 48 欄");
    assert.deepEqual(upgradedHeaderRow.slice(0, 46), legacyHeaders46, "前 46 欄表頭不得改變");
    assert.equal(upgradedHeaderRow[46], "下降趨勢線JSON", "第 47 欄表頭應為『下降趨勢線JSON』");
    assert.equal(upgradedHeaderRow[47], "趨勢圖K線JSON", "第 48 欄表頭應為『趨勢圖K線JSON』");

    // 斷言 2：兩筆舊個股列的前 46 欄資料不變
    assert.deepEqual(sheetRows[1].slice(0, 46), legacyRow0003, "舊個股列 0003 前 46 欄資料不變");
    assert.deepEqual(sheetRows[2].slice(0, 46), legacyRow0004, "舊個股列 0004 前 46 欄資料不變");

    // 斷言 3：TSE000、OTC000 各一列，共 48 欄，第 47、48 欄為可解析的 JSON
    const tseRows = sheetRows.slice(1).filter((r) => String(r[0]).replace(/^'/, "") === "TSE000");
    const otcRows = sheetRows.slice(1).filter((r) => String(r[0]).replace(/^'/, "") === "OTC000");
    assert.equal(tseRows.length, 1, "TSE000 應寫入剛好 1 列");
    assert.equal(otcRows.length, 1, "OTC000 應寫入剛好 1 列");
    for (const [mCode, mRow] of [["TSE000", tseRows[0]], ["OTC000", otcRows[0]]]) {
      assert.equal(mRow.length, 48, `${mCode} 列應有完整 48 欄`);
      const parsedCol47 = JSON.parse(String(mRow[46]));
      const parsedCol48 = JSON.parse(String(mRow[47]));
      assert.ok(parsedCol47 && typeof parsedCol47 === "object", `${mCode} 第 47 欄應為可解析 JSON 物件`);
      assert.ok(Array.isArray(parsedCol48) && parsedCol48.length >= 50, `${mCode} 第 48 欄應為可解析 K 棒 JSON 陣列`);
    }

    // 斷言 4：鎖有釋放，手機快取與圖表快取有清除
    assert.ok(lockAcquired >= 1 && lockReleased === lockAcquired, `LockService 應釋放鎖 (acquired=${lockAcquired}, released=${lockReleased})`);
    assert.equal(upgCache.MOBILE_DASHBOARD_DATA_V10_1, undefined, "手機主快取應被清除");
    assert.equal(upgCache.DIAG_CHART_0003_old, undefined, "舊圖快取應被清除");

    // 斷言 5：readDiagnosisForApi_ 讀回：舊個股列的 trend 為 null，兩筆大盤的 trend.chartVer 都存在
    const upgSs = upgCtx.SpreadsheetApp.getActiveSpreadsheet();
    const apiMixed = upgCtx.readDiagnosisForApi_(upgSs, [{ code: "0003" }], [{ code: "0004" }]);
    assert.equal(apiMixed.holdings["0003"].trend, null, "46 欄舊個股列 0003 的 trend 應為 null");
    assert.equal(apiMixed.watchlist["0004"].trend, null, "46 欄舊個股列 0004 的 trend 應為 null");
    assert.ok(apiMixed.market["TSE000"] && apiMixed.market["TSE000"].trend && apiMixed.market["TSE000"].trend.chartVer, "TSE000 的 trend.chartVer 應存在");
    assert.ok(apiMixed.market["OTC000"] && apiMixed.market["OTC000"].trend && apiMixed.market["OTC000"].trend.chartVer, "OTC000 的 trend.chartVer 應存在");

    // 斷言 6：getDiagChartData("TSE000") 回 ok: true，versionTag 等於 API 的 chartVer
    const chartResTse = upgCtx.getDiagChartData("TSE000");
    assert.equal(chartResTse.ok, true, "getDiagChartData('TSE000') 應回傳 ok: true");
    assert.equal(chartResTse.versionTag, apiMixed.market["TSE000"].trend.chartVer, "getDiagChartData 的 versionTag 必須等於 API 的 chartVer");
  }

  // 7. 確認全程 0 次外部網路呼叫
  assert.equal(urlFetchCalled, 0, "getDiagChartData 不得觸發任何 UrlFetchApp 請求");
});

test("s36 §3 & s36b (B1, B2, H1, H2, S3)：世代分片快取、圖文 chartVer 綁定、同秒更新、快取命中序號、25s 逾時與重試、錯誤訊息白名單、XSS 跳脫", async () => {
  const { ctx } = loadBackend();

  // 1. B1：驗證世代分片快取（cachePutChunked_ / cacheGetChunked_）與 OHLCV 快取回歸
  {
    const store = {};
    let failOnPutPredicate = null;
    const mockCache = {
      put: (k, v) => {
        if (typeof failOnPutPredicate === "function" && failOnPutPredicate(k, v)) {
          throw new Error("simulated_cache_put_failure");
        }
        store[k] = String(v);
      },
      get: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      getAll: (keys) => {
        const out = {};
        keys.forEach((k) => {
          if (Object.prototype.hasOwnProperty.call(store, k)) out[k] = store[k];
        });
        return out;
      },
      putAll: (kv) => {
        Object.keys(kv).forEach((k) => {
          store[k] = String(kv[k]);
        });
      },
    };

    const baseKey = "MOBILE_DASHBOARD_DATA_V10_1";
    const oldPayload = JSON.stringify({
      version: "OLD_V1",
      items: Array.from({ length: 1200 }, (_, i) => `舊版資料項目🔥_${i}_${"甲".repeat(30)}`),
    });
    const newPayload = JSON.stringify({
      version: "NEW_V2",
      items: Array.from({ length: 1200 }, (_, i) => `新版資料項目🚀_${i}_${"乙".repeat(30)}`),
    });
    assert.ok(Buffer.byteLength(oldPayload, "utf8") > 100000);
    assert.ok(Buffer.byteLength(newPayload, "utf8") > 100000);

    // 1a: 先完整寫入舊版，確認每個 key <= 100KB 且讀回完全一致
    assert.equal(ctx.cachePutChunked_(mockCache, baseKey, oldPayload, 90), true);
    for (const [k, v] of Object.entries(store)) {
      const bytes = Buffer.byteLength(k, "utf8") + Buffer.byteLength(v, "utf8");
      assert.ok(bytes <= 100000, `CacheService key ${k} UTF-8 bytes (${bytes}) 必須 <= 100KB`);
    }
    assert.equal(ctx.cacheGetChunked_(mockCache, baseKey), oldPayload);

    // 1b: 新版寫到第 2 片（__p1）時拋錯 -> 讀回必須完全等於舊版（絕不混接新舊片段）
    failOnPutPredicate = (k) => k.endsWith("__p1");
    assert.equal(ctx.cachePutChunked_(mockCache, baseKey, newPayload, 90), false);
    failOnPutPredicate = null;
    const afterFailedOverwrite = ctx.cacheGetChunked_(mockCache, baseKey);
    assert.equal(afterFailedOverwrite, oldPayload, "B1：新版第 2 片寫入失敗時，讀回必須完全等於舊版");

    // 1c: 兩次寫入交錯（模擬並行寫入 A 與 B 的各分片與 metadata 交錯執行）-> 任一瞬間讀回必須是完整版本之一或 null，絕不混接
    const thirdPayload = JSON.stringify({
      version: "THIRD_V3",
      items: Array.from({ length: 1200 }, (_, i) => `第三版資料項目✨_${i}_${"丙".repeat(30)}`),
    });
    const opsB = [];
    const opsC = [];
    const recCacheB = { put: (k, v) => opsB.push([k, String(v)]) };
    const recCacheC = { put: (k, v) => opsC.push([k, String(v)]) };
    assert.equal(ctx.cachePutChunked_(recCacheB, baseKey, newPayload, 90), true);
    assert.equal(ctx.cachePutChunked_(recCacheC, baseKey, thirdPayload, 90), true);
    assert.ok(opsB.length >= 3 && opsC.length >= 3);
    const maxOps = Math.max(opsB.length, opsC.length);
    for (let step = 0; step < maxOps; step++) {
      if (step < opsB.length) {
        store[opsB[step][0]] = opsB[step][1];
        const midReadB = ctx.cacheGetChunked_(mockCache, baseKey);
        assert.ok(
          midReadB === oldPayload || midReadB === newPayload || midReadB === thirdPayload || midReadB === null,
          "交錯寫入期間任一瞬間讀回必須為完整版本或 null，不得混接"
        );
      }
      if (step < opsC.length) {
        store[opsC[step][0]] = opsC[step][1];
        const midReadC = ctx.cacheGetChunked_(mockCache, baseKey);
        assert.ok(
          midReadC === oldPayload || midReadC === newPayload || midReadC === thirdPayload || midReadC === null,
          "交錯寫入期間任一瞬間讀回必須為完整版本或 null，不得混接"
        );
      }
    }
    assert.equal(ctx.cacheGetChunked_(mockCache, baseKey), thirdPayload, "最後完成寫入 metadata 的世代應完整讀回");

    assert.equal(ctx.cachePutChunked_(mockCache, baseKey, newPayload, 90), true);
    assert.equal(ctx.cacheGetChunked_(mockCache, baseKey), newPayload, "新版完整寫入後應讀回新版");

    // 1d: 缺片、長度不符、雜湊不符、舊格式 metadata（無 v:2 / gen）-> 一律回傳 null
    const metaNow = JSON.parse(store[baseKey]);
    assert.equal(metaNow.v, 2);
    assert.ok(metaNow.gen && metaNow.len === newPayload.length && metaNow.sum);

    // 篡改長度 len
    store[baseKey] = JSON.stringify(Object.assign({}, metaNow, { len: metaNow.len + 1 }));
    assert.equal(ctx.cacheGetChunked_(mockCache, baseKey), null, "長度 len 不符時應回傳 null");

    // 篡改雜湊 sum
    store[baseKey] = JSON.stringify(Object.assign({}, metaNow, { sum: "bad_hash_val" }));
    assert.equal(ctx.cacheGetChunked_(mockCache, baseKey), null, "雜湊 sum 不符時應回傳 null");

    // 還原 metadata 後刪除第 2 片（缺片）
    store[baseKey] = JSON.stringify(metaNow);
    delete store[`${baseKey}__g${metaNow.gen}__p1`];
    assert.equal(ctx.cacheGetChunked_(mockCache, baseKey), null, "缺片時應回傳 null");

    // 舊格式 metadata（沒有 v:2 與 gen）
    store[baseKey] = JSON.stringify({ __chunked: true, count: 2 });
    store[`${baseKey}__p0`] = '{"a":';
    store[`${baseKey}__p1`] = '1}';
    assert.equal(ctx.cacheGetChunked_(mockCache, baseKey), null, "舊格式 metadata（無 v:2/gen）應視為無快取回傳 null");

    // 小於單片上限時直接寫入純字串，原子性取代舊 metadata
    const smallPayload = JSON.stringify({ version: "SMALL_V3", ok: true });
    assert.equal(ctx.cachePutChunked_(mockCache, baseKey, smallPayload, 90), true);
    assert.equal(ctx.cacheGetChunked_(mockCache, baseKey), smallPayload);

    // 1e: OHLCV 分片快取讀寫回歸（透過 cachePutAllBatched_ -> fetchOhlcvFor_ 偵測 "__chunked":true 並以 cacheGetChunked_ 讀回）
    const { ctx: ohlcvCtx } = loadBackend();
    const ohlcvCache = ohlcvCtx.CacheService.getScriptCache();
    const fakeNow = new Date("2026-12-10T10:00:00+08:00");
    const sessionKey = "OHLCV_0001_20261210_pre";
    const bars200 = Array.from({ length: 200 }, (_, i) => [
      makeDateStr(i),
      100 + (i % 10),
      105 + (i % 10),
      95 + (i % 10),
      102 + (i % 10),
      12345,
    ]);
    // 以極小 maxChunkBytes (1000 bytes) 強制將 OHLCV 快取分片寫入世代鍵
    assert.equal(
      ohlcvCtx.cachePutChunked_(ohlcvCache, sessionKey, JSON.stringify({ cap: 360, bars: bars200 }), 3600, 1000),
      true
    );
    assert.ok(ohlcvCache.get(sessionKey).includes('"__chunked":true'));
    assert.ok(ohlcvCache.get(sessionKey).includes('"v":2'));
    const ohlcvRes = ohlcvCtx.fetchOhlcvFor_(["0001"], { now: fakeNow, maxBars: 120 });
    assert.equal(ohlcvRes.fetchedCount, 0, "fetchOhlcvFor_ 應成功從 v:2 世代分片快取讀回而不觸發網路抓取");
    assert.equal(ohlcvRes.ohlcv["0001"].length, 120);
  }

  // 2. 驗證前端「明日收盤 ≥ P 才算突破」、「收盤 ≥ P 才重新站上」、關鍵價頁「明日 ≥ P」以及 XSS / clipPath ID 安全跳脫（使用合成代號 0001）
  {
    const { sb } = createFrontendSandbox(ctx);
    const belowHtml = sb.formatTrendLineInfoHtml_(
      {
        sDate: "2026/10/07", sPrice: 2560,
        bDate: "2026/12/02", bPrice: 1415,
        slopePctPerDay: -1.21, state: "below",
        distPct: -8.9, breakPriceTomorrow: 1200,
        failedBreaks: 2,
      },
      "主要線",
      "main"
    );
    assert.ok(belowHtml.includes("明日收盤 ≥ <b>1200</b> 才算突破"), `below 應顯示『明日收盤 ≥ 1200 才算突破』：${belowHtml}`);
    assert.ok(!belowHtml.includes("&gt;"), "不得使用 > 避免多算一跳");

    const fellBackHtml = sb.formatTrendLineInfoHtml_(
      {
        sDate: "2026/10/07", sPrice: 1560,
        bDate: "2026/11/11", bPrice: 1080,
        slopePctPerDay: -1.4, state: "fell_back",
        brkDate: "2026/12/01", daysSince: 8, brkVolRatio: 1.18, brkOnePrice: false,
        distPct: -1.3, breakPriceTomorrow: 601,
        failedBreaks: 0,
      },
      "主要線",
      "main"
    );
    assert.ok(fellBackHtml.includes("收盤 ≥ <b>601.0</b> 才重新站上"), `fell_back 應顯示『收盤 ≥ 601.0 才重新站上』：${fellBackHtml}`);
    assert.ok(!fellBackHtml.includes("&gt;"), "不得使用 > 避免多算一跳");

    const kpSummary = sb.summarizeTrendRowForKeyPrices_({
      group: 4,
      state: "ok",
      main: { sDate: "2026/10/07", sPrice: 100, bDate: "2026/11/11", bPrice: 90, state: "below", distPct: -5.0, breakPriceTomorrow: 85.5 },
      short: null,
    });
    assert.ok(kpSummary.summaryText.includes("明日 ≥ 85.50"), `關鍵價頁列摘要應使用 ≥：${kpSummary.summaryText}`);
    assert.equal(kpSummary.rightText, "明日 ≥ 85.50");

    const xssBars = buildSyntheticBars(Array.from({ length: 55 }, () => ({ o: 100, h: 102, l: 98, c: 101, v: 500 })));
    const svg1 = sb.renderTrendChartSvg_('"><script>alert(1)</script>', '<img src=x onerror=alert(1)>', xssBars, {});
    const svg2 = sb.renderTrendChartSvg_("0001", "合成測試股", xssBars, {});
    const svg3 = sb.renderTrendChartSvg_("0001", "合成測試股", xssBars, {});
    assert.ok(!svg1.includes("<script>") && !svg1.includes("<img"), "SVG 輸出必須完整跳脫惡意標籤");
    assert.ok(svg1.includes('id="clip-C-'), "非法代號繪圖時 clipPath id 應退回安全前綴 clip-C-<流水號>");
    const mClip2 = svg2.match(/id="(clip-0001-\d+)"/);
    const mClip3 = svg3.match(/id="(clip-0001-\d+)"/);
    assert.ok(mClip2 && mClip3 && mClip2[1] !== mClip3[1], "連續繪圖時 clipPath id 應加上遞增流水號避免碰撞");
  }

  // 3. B2 & H1 & H2：驗證圖與文字綁定 chartVer、同代號跨版本、命中快取後舊請求晚到、舊 API 無 chartVer、25s 逾時與重試、錯誤白名單、A->B 快速切換
  {
    const pendingRequests = [];
    const { sb, getEl } = createFrontendSandbox(ctx, {
      fetch: (url, opts) => {
        if (!String(url).includes("api=diag_chart")) {
          return new Promise(() => {});
        }
        return new Promise((resolve, reject) => {
          const m = String(url).match(/code=([^&]+)/);
          const code = m ? decodeURIComponent(m[1]) : "UNKNOWN";
          const reqItem = { url, code, opts, resolve, reject, aborted: false };
          if (opts && opts.signal && typeof opts.signal.addEventListener === "function") {
            opts.signal.addEventListener("abort", () => {
              reqItem.aborted = true;
              const abErr = new Error("Aborted");
              abErr.name = "AbortError";
              reject(abErr);
            });
          }
          pendingRequests.push(reqItem);
        });
      },
    });
    sb.apiCfg.url = "https://example.com/exec";
    sb.apiCfg.token = "MOCK_TOKEN";

    const mockBarsA = buildSyntheticBars(Array.from({ length: 55 }, () => ({ o: 50, h: 52, l: 48, c: 51, v: 500 })));
    const mockBarsB = buildSyntheticBars(Array.from({ length: 55 }, () => ({ o: 200, h: 205, l: 195, c: 202, v: 800 })));
    const makeTrendWithVer = (ver) => ({
      state: "ok",
      group: 1,
      chartVer: ver,
      main: { S: 10, sDate: "2026/06/11", sPrice: 120, B: 25, bDate: "2026/06/26", bPrice: 100, slopePctPerDay: -0.8, state: "above", distPct: 5, brk: 40, brkDate: "2026/07/11", daysSince: 2, brkVolRatio: 1.5, brkOnePrice: false, breakPriceTomorrow: 85 },
      short: null,
    });

    // 3a: A (0001) -> B (0002) 快速切換，A 晚到不得覆蓋 B
    sb.buildHoldingDiagHtml_(
      { code: "0001", name: "合成A", date: "2026/12/10", updatedAt: "2026/12/10 15:10:00", barSource: "旺得富日K", standStatus: "立1", breakStatus: "無", trend: makeTrendWithVer("20261210151000_vA1") },
      "hold_1_0001",
      { name: "合成A", code: "0001", data: { today: "2026/12/10" } }
    );
    sb.buildHoldingDiagHtml_(
      { code: "0002", name: "合成B", date: "2026/12/10", updatedAt: "2026/12/10 15:10:00", barSource: "旺得富日K", standStatus: "立2", breakStatus: "無", trend: makeTrendWithVer("20261210151000_vB1") },
      "hold_1_0002",
      { name: "合成B", code: "0002", data: { today: "2026/12/10" } }
    );

    sb.showDiagDetail("hold_1_0001");
    sb.showDiagDetail("hold_1_0002");
    assert.equal(pendingRequests.length, 2);
    const reqA1 = pendingRequests[0];
    const reqB1 = pendingRequests[1];

    reqB1.resolve({
      ok: true,
      json: () => Promise.resolve({ ok: true, code: "0002", name: "合成B", versionTag: "20261210151000_vB1", bars: mockBarsB, trend: makeTrendWithVer("20261210151000_vB1") }),
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(getEl("dd-trend-chart-slot").innerHTML.includes("合成B 0002"), "應渲染 B 的趨勢圖");

    reqA1.resolve({
      ok: true,
      json: () => Promise.resolve({ ok: true, code: "0001", name: "合成A", versionTag: "20261210151000_vA1", bars: mockBarsA, trend: makeTrendWithVer("20261210151000_vA1") }),
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(getEl("dd-trend-chart-slot").innerHTML.includes("合成B 0002"), "A 的晚到回應不得覆寫目前開啟的 B 視窗");

    // 3b: B2 同一代號跨版本（細項文字為 vA1，但伺服器回應已變成 vA2）-> 拒絕渲染、不寫入目前版本的快取 key，並提示「資料已更新，請按右上角更新後再開啟」
    pendingRequests.length = 0;
    sb.showDiagDetail("hold_1_0001");
    assert.equal(pendingRequests.length, 1);
    pendingRequests[0].resolve({
      ok: true,
      json: () => Promise.resolve({ ok: true, code: "0001", name: "合成A_新版", versionTag: "20261210154000_vA2", bars: mockBarsB, trend: makeTrendWithVer("20261210154000_vA2") }),
    });
    await new Promise((r) => setTimeout(r, 15));
    const slotAfterMismatch = getEl("dd-trend-chart-slot").innerHTML;
    assert.ok(
      slotAfterMismatch.includes("資料已更新，請按右上角更新後再開啟"),
      `版本不符時必須提示重新整理且不渲染 SVG：${slotAfterMismatch}`
    );
    assert.ok(!slotAfterMismatch.includes("<svg"), "版本不符時不得渲染 SVG");

    // 確認沒有寫進目前版本的快取 key（再次開啟 hold_1_0001 仍會發起新請求而非命中快取）
    pendingRequests.length = 0;
    sb.showDiagDetail("hold_1_0001");
    assert.equal(pendingRequests.length, 1, "版本不符的回應不得寫入目前版本的快取 key");

    // 3c: B2 命中記憶體快取後，先前仍在途的同代號舊請求晚到 -> 因命中快取時也遞增了 diagChartReqSeq_，舊請求不得覆蓋畫面
    // 先將 vB1 (已在 3a 寫入快取) 與一個新的在途請求測試：
    // 先對 0002 發起一個新版本 vB2 的請求（在途未決），接著主資料切回已快取的 vB1 並開啟細項（命中記憶體快取立即渲染 vB1），然後讓剛才在途的 vB2 請求晚到回傳錯誤/不同圖 -> 不得覆蓋 vB1！
    pendingRequests.length = 0;
    sb.buildHoldingDiagHtml_(
      { code: "0002", name: "合成B_v2", date: "2026/12/10", updatedAt: "2026/12/10 15:40:00", barSource: "旺得富日K", standStatus: "立2", breakStatus: "無", trend: makeTrendWithVer("20261210154000_vB2") },
      "hold_1_0002",
      { name: "合成B_v2", code: "0002", data: { today: "2026/12/10" } }
    );
    sb.showDiagDetail("hold_1_0002"); // 發起 vB2 在途請求
    assert.equal(pendingRequests.length, 1);
    const inFlightB2 = pendingRequests[0];

    // 此時開啟已快取的 vB1（模擬同代號命中記憶體快取）
    sb.buildHoldingDiagHtml_(
      { code: "0002", name: "合成B_快取版", date: "2026/12/10", updatedAt: "2026/12/10 15:10:00", barSource: "旺得富日K", standStatus: "立2", breakStatus: "無", trend: makeTrendWithVer("20261210151000_vB1") },
      "hold_1_0002",
      { name: "合成B_快取版", code: "0002", data: { today: "2026/12/10" } }
    );
    sb.showDiagDetail("hold_1_0002"); // 命中記憶體快取 0002|20261210151000_vB1
    assert.equal(pendingRequests.length, 1, "命中記憶體快取不應再發 fetch");
    assert.ok(getEl("dd-trend-chart-slot").innerHTML.includes("合成B_快取版 0002"), "命中快取應立即渲染");

    // 讓在途的舊請求晚到回傳失敗或不同版本 -> 因為命中快取已遞增序號，不得覆蓋畫面
    inFlightB2.resolve({
      ok: true,
      json: () => Promise.resolve({ ok: false, error: "read_error" }),
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(getEl("dd-trend-chart-slot").innerHTML.includes("合成B_快取版 0002"), "B2：命中記憶體快取時已遞增序號，在途舊請求晚到不得覆蓋畫面");

    // 3d: B2 主資料沒有 chartVer（舊 API）時，不載入圖，只顯示文字說明
    pendingRequests.length = 0;
    const trendWithoutChartVer = {
      state: "ok",
      group: 1,
      main: { S: 10, sDate: "2026/06/11", sPrice: 120, B: 25, bDate: "2026/06/26", bPrice: 100, slopePctPerDay: -0.8, state: "above", distPct: 5, brk: 40, brkDate: "2026/07/11", daysSince: 2, brkVolRatio: 1.5, brkOnePrice: false, breakPriceTomorrow: 85 },
      short: null,
    };
    sb.buildHoldingDiagHtml_(
      { code: "0003", name: "舊API個股", date: "2026/12/10", updatedAt: "2026/12/10 15:10:00", barSource: "旺得富日K", standStatus: "立1", breakStatus: "無", trend: trendWithoutChartVer },
      "hold_1_0003",
      { name: "舊API個股", code: "0003", data: { today: "2026/12/10" } }
    );
    sb.showDiagDetail("hold_1_0003");
    assert.equal(pendingRequests.length, 0, "B2：主資料無 chartVer 時不得發起 diag_chart 請求");
    assert.equal(getEl("dd-trend-chart-slot").innerHTML, "", "無 chartVer 時圖表區應保持空白");
    assert.ok(getEl("dd-body").innerHTML.includes("主要線"), "無 chartVer 時仍應顯示文字說明");

    // 3e: H2 錯誤訊息分流（固定白名單，不顯示伺服器原文）
    const testErrorCode = async (errCode, expectedText, shouldHaveRetry) => {
      pendingRequests.length = 0;
      const ver = "20261210151000_err_" + errCode;
      sb.buildHoldingDiagHtml_(
        { code: "0004", name: "錯誤測試股", date: "2026/12/10", updatedAt: "2026/12/10 15:10:00", barSource: "旺得富日K", standStatus: "立1", breakStatus: "無", trend: makeTrendWithVer(ver) },
        "hold_1_0004",
        { name: "錯誤測試股", code: "0004", data: { today: "2026/12/10" } }
      );
      sb.showDiagDetail("hold_1_0004");
      assert.equal(pendingRequests.length, 1);
      pendingRequests[0].resolve({
        ok: true,
        json: () => Promise.resolve({ ok: false, error: errCode, message: "SECRET_INTERNAL_STACK_TRACE" }),
      });
      await new Promise((r) => setTimeout(r, 15));
      const html = getEl("dd-trend-chart-slot").innerHTML;
      assert.ok(html.includes(expectedText), `error=${errCode} 應顯示『${expectedText}』，實際：${html}`);
      assert.ok(!html.includes("SECRET_INTERNAL_STACK_TRACE") && !html.includes(errCode), "不得輸出伺服器錯誤代碼或原文");
      assert.equal(html.includes("retryDiagChart()"), shouldHaveRetry, `error=${errCode} 重試按鈕存在性應為 ${shouldHaveRetry}`);
    };

    await testErrorCode("stale_data", "資料未更新，暫不顯示趨勢圖", false);
    await testErrorCode("not_found", "還沒有趨勢圖資料，下次 15 點體檢後產生", false);
    await testErrorCode("bad_chart_data", "還沒有趨勢圖資料，下次 15 點體檢後產生", false);
    await testErrorCode("read_error", "趨勢圖載入失敗", true);
    await testErrorCode("UNKNOWN_SERVER_ERR", "趨勢圖載入失敗", true);

    // 3f: H1 逾時（25 秒 REQUEST_TIMEOUT_NORMAL_MS）與重試按鈕（按下 retryDiagChart() 重新呼叫 requestDiagChart_ 並遞增序號）
    pendingRequests.length = 0;
    sb.REQUEST_TIMEOUT_NORMAL_MS = 30; // 縮短逾時毫秒以加速單元測試
    sb.buildHoldingDiagHtml_(
      { code: "0005", name: "逾時重試股", date: "2026/12/10", updatedAt: "2026/12/10 15:10:00", barSource: "旺得富日K", standStatus: "立1", breakStatus: "無", trend: makeTrendWithVer("20261210151000_vT1") },
      "hold_1_0005",
      { name: "逾時重試股", code: "0005", data: { today: "2026/12/10" } }
    );
    sb.showDiagDetail("hold_1_0005");
    assert.equal(pendingRequests.length, 1);
    const timeoutReq = pendingRequests[0];

    await new Promise((r) => setTimeout(r, 55));
    assert.equal(timeoutReq.aborted, true, "H1：逾時應透過 AbortController 中止在途 fetch");
    const timeoutHtml = getEl("dd-trend-chart-slot").innerHTML;
    assert.ok(timeoutHtml.includes("趨勢圖載入失敗") && timeoutHtml.includes("retryDiagChart()"), `逾時後應顯示『趨勢圖載入失敗』與重試按鈕：${timeoutHtml}`);

    // 按下「重試」按鈕呼叫 retryDiagChart() -> 發起新請求並成功渲染
    sb.REQUEST_TIMEOUT_NORMAL_MS = 25000;
    sb.retryDiagChart();
    assert.equal(pendingRequests.length, 2, "按下重試應重新發起請求");
    pendingRequests[1].resolve({
      ok: true,
      json: () => Promise.resolve({ ok: true, code: "0005", name: "逾時重試股", versionTag: "20261210151000_vT1", bars: mockBarsA, trend: makeTrendWithVer("20261210151000_vT1") }),
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(getEl("dd-trend-chart-slot").innerHTML.includes("逾時重試股 0005"), "重試成功後應渲染 SVG 趨勢圖");

    // 3g: H1 GAS 版（google.script.run）計時器逾時與重試驗證
    const gasCalls = [];
    const { sb: gasSb, getEl: gasGetEl } = createFrontendSandbox(ctx, {
      google: {
        script: {
          run: {
            withSuccessHandler(onSuccess) {
              const chain = {
                withFailureHandler(onFailure) {
                  return {
                    getDiagChartData(code) {
                      gasCalls.push({ code, onSuccess, onFailure });
                    },
                  };
                },
              };
              return chain;
            },
          },
        },
      },
    });
    gasSb.IS_GAS = true;
    gasSb.REQUEST_TIMEOUT_NORMAL_MS = 30;
    gasSb.buildHoldingDiagHtml_(
      { code: "0006", name: "GAS逾時股", date: "2026/12/10", updatedAt: "2026/12/10 15:10:00", barSource: "旺得富日K", standStatus: "立1", breakStatus: "無", trend: makeTrendWithVer("20261210151000_vG1") },
      "hold_1_0006",
      { name: "GAS逾時股", code: "0006", data: { today: "2026/12/10" } }
    );
    gasSb.showDiagDetail("hold_1_0006");
    assert.equal(gasCalls.length, 1);
    await new Promise((r) => setTimeout(r, 55));
    const gasTimeoutHtml = gasGetEl("dd-trend-chart-slot").innerHTML;
    assert.ok(gasTimeoutHtml.includes("趨勢圖載入失敗") && gasTimeoutHtml.includes("retryDiagChart()"), "GAS 版逾時後應顯示『趨勢圖載入失敗』與重試按鈕");

    // GAS 舊請求逾時後晚到回呼應被忽略，按下重試後新請求成功渲染
    gasCalls[0].onSuccess({ ok: true, code: "0006", name: "GAS逾時股", versionTag: "20261210151000_vG1", bars: mockBarsA, trend: makeTrendWithVer("20261210151000_vG1") });
    assert.ok(!gasGetEl("dd-trend-chart-slot").innerHTML.includes("<svg"), "GAS 已逾時的舊回呼不得再渲染");
    gasSb.REQUEST_TIMEOUT_NORMAL_MS = 25000;
    gasSb.retryDiagChart();
    assert.equal(gasCalls.length, 2, "GAS 版按下重試應遞增序號並重新呼叫 getDiagChartData");
    gasCalls[1].onSuccess({ ok: true, code: "0006", name: "GAS逾時股", versionTag: "20261210151000_vG1", bars: mockBarsA, trend: makeTrendWithVer("20261210151000_vG1") });
    assert.ok(gasGetEl("dd-trend-chart-slot").innerHTML.includes("GAS逾時股 0006"), "GAS 重試成功後應渲染 SVG 趨勢圖");
  }
});
