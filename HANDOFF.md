# 股票記帳小工具 交接重點

> 最後更新：2026-12-01。本檔放在公開 repo，**不含任何 token、Web App 網址或試算表 ID**；這些請見 Apps Script 指令碼屬性與本機設定。

## 1. 系統組成

| 介面 | 檔案 | 說明 |
|---|---|---|
| 後端 | `StockWatchlist_Full.js` | Google Apps Script（V8）。整份貼進 Apps Script 編輯器後**重新部署** Web App 才生效。`doGet` 提供 JSON API（需 token）。 |
| 網頁 | `realstock.html` | GitHub Pages 純前端殼，不內嵌資料。**不要手改**，一律由後端 `buildMobileAppHtml(null, true)` 重新產生。 |
| 桌面小工具 | `stock-widget.jsx` | macOS Übersicht。**含真實 TOKEN，不納入 git**（目前為 untracked，請勿 `git add`）。 |

- 多錢袋：錢袋1（持股 / 入出清單 / 資產曲線 / 日內損益）、錢袋2（同名加 `2`）、合計頁為兩錢袋逐日加總。
- 每分鐘觸發器更新報價與「日內損益」快照；每交易日 23:00 記錄資產快照。

## 2. 重新產生網頁

```bash
# 在 repo 根目錄；gen_standalone.js 用 node vm 載入後端並呼叫 buildMobileAppHtml(null, true)
node gen_standalone.js StockWatchlist_Full.js realstock.html
```

`gen_standalone.js` 原放在臨時目錄，可能已被清除；重寫時只需：讀檔 → `vm.runInContext` 載入（mock `HtmlService` 等全域）→ 呼叫 `buildMobileAppHtml(null, true)` → 寫出結果。

## 3. 注意 / 處置風險功能

- **資料來源**：只用證交所 / 櫃買中心官方公告（不用 FinMind 付費資料）。觸發器 `collectAttentionDisposition` 每日 19:00、21:00 抓取（已確認有設定）。
- **工作表**：`注意處置紀錄`（原始紀錄，**不可手動排序或編輯**）、`注意處置設定`（門檻參數）、`注意處置狀態`（15 欄，O 欄為時間軸 JSON）、`注意日明細`。
- **計數規則**（證交所作業要點第六條第一項）：
  - 連續 3 個營業日：只計第 1 款。
  - 連續 5 日、10 日內 6 日、30 日內 12 日：計第 1～8 款（設定「計入處置的最大款別」= 8）。
  - 處置公布日（含）以前的注意日不再計入下一次（`↺`）。此規則只用 3167 實測驗證過。
- **休市日**：`CONFIG.HOLIDAYS`（格式 `yyyy/M/d`），已含 2026/10/26、2026/12/25；**每年需依證交所公告更新**。
- **狀態重算時機**：抓取後重算；另外每天第一次讀取 API 時會用既有紀錄重算一次（`ALERT_STATUS_DAY`），避免處置期滿隔天仍顯示「處置中」。手動：試算表選單「重新計算風險等級」。
- **證交所 307 / 安全性擋頁**：只能稍後重試或放慢，**不可偽裝瀏覽器標頭或改備援網址繞過**。
- 除錯：Apps Script 執行 `debugAlertCode('代號')` 看窗口、每日款別與原因。

## 4. 績效頁

- 「最近交易日」表格顯示所選期間的全部交易日，與上方「共 N 個交易日」一致；含「當日%」欄（分母 = 前日市值 + 當日淨買進，與累計曲線相同）。

## 5. 已定案、不要再提的事

- 「今日損益」不計入當天已賣出股數的當日漲幅（賣出後日內曲線會下掉），使用者決定**不修正**。
- `git push` 一律由使用者自己執行；commit 前需使用者同意。

## 6. 待辦 / 未驗證

1. 時間軸與進度條（網頁）、迷你條（小工具）的**實機畫面**（深 / 淺色、手機）尚未確認。
2. 「處置後重新累計」規則只驗證過 3167，建議再找一檔有處置紀錄的股票對照。
3. 櫃買中心是否完全適用相同處置條文未取得原文確認。
4. `index.html` 是否仍為舊版頁面、是否要同步，尚未決定。
5. 試算表中的備份分頁 `注意處置紀錄_備份1130` 可由使用者自行刪除。
6. FinMind：目前帳號等級為免費註冊（`register`），付費資料集不可用；若升級並在 MCP 設定新 token，需重開 Claude 桌面版後再驗證。若要改用 FinMind，需先推翻「只用官方資料」的決定。

## 7. 詳細紀錄

agent 的逐日執行紀錄與專案總覽在另一個 repo：`~/Documents/git/claude/agent-logs/股票記帳小工具/`（`_overview.md`、`log-YYYY-MM-DD.md`）。
