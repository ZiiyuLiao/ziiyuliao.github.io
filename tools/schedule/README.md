# 階段 3（3-4）AI 摘要與三立三破每日檢視固定排程說明

> **安全準則**：本目錄所有腳本、Prompt 與 LaunchAgent plist **均不含任何 token、Web App 網址、試算表 ID 或 Script ID**。連線憑證一律在執行時由 `run_intel_schedule.js` 從本機 `~/.gemini/config/mcp_config.json` 讀取專用的 `AI_SUMMARY_TOKEN`（嚴禁回退至 `WEBAPP_TOKEN` 或 `INTEL_TOKEN`）。

## 1. 排程架構與最小權限設計

| 時間（台北） | 週期 | LaunchAgent Plist | 模式參數 | 執行內容 |
|---|---|---|---|---|
| **07:30** | 交易日（週一～五） | `com.ziiyuliao.stock.intel-morning.plist` | `morning` | 早盤摘要：整理夜間重訊與新聞（寫入 `消息摘要` 與 `題材消息`，時段「早盤」） |
| **20:30** | 交易日（週一～五） | `com.ziiyuliao.stock.intel-evening.plist` | `evening` | 盤後摘要（寫入 `消息摘要` 與 `題材消息`，時段「盤後」）＋ 三立三破每日檢視（2-6，偏離時寫入 `通知`） |
| **20:30** | 每週日 | `com.ziiyuliao.stock.intel-weekly.plist` | `weekly` | 題材週報：各已確認題材一週重點（`題材消息`）、待確認概念題材建議彙整（`suggest_themes` + `通知`） |

### 最小權限與實體隔離（Least Privilege & Physical Isolation）機制
1. **專用最小權限權杖 `AI_SUMMARY_TOKEN`**：
   - 後端僅允許 `AI_SUMMARY_TOKEN` 存取：
     - `GET ?api=stage3_context`（唯讀，且 `watchlist` 僅投影 `{ code, name, theme }`，完全不含個人持股金額、股數或進場價／備註）
     - `POST action: "intel"`，且**僅限** `part` 為 `"消息摘要"`、`"題材消息"`、`"通知"`（嚴禁寫入 `"台股"`、`"美股"`、`"podcast"`、`"籌碼財報"`）
     - `POST action: "suggest_themes"`（僅限目標代號，後端強制標為 `AI 建議 / 待確認`）
   - `AI_SUMMARY_TOKEN` 長度須 `>= 16`，且若與 `WEBAPP_TOKEN` 或 `INTEL_TOKEN` 同值時，後端僅停用 AI 角色（不影響既有 Web App 與每日情報功能）。另外後端 `replace`、`append`、`update_cell` 直接拒絕寫入 `注意處置紀錄`（`run` 則依使用者決策維持可執行任意函式，僅限 `WEBAPP_TOKEN`）。
2. **`agy -p` 實體隔離環境**：
   - 每次於 `fs.mkdtempSync` 新建空暫存目錄作為 `cwd`（結束後刪除），並建立空 `.git` 阻斷向上搜尋父目錄。
   - 在隔離目錄寫入 `.agents/agents/isolated-summary.md`（`inheritMcp: false`, `tools: []`，不繼承任何本機 MCP 伺服器）與 `.agents/hooks.json`（`PreToolUse` 全攔截回傳 `decision: "deny"`）。
   - 搭配 `--sandbox --disable-slash-commands --agent isolated-summary --settings ...`，且傳入最小環境變數（不含任何 token）。
   - 輸出經機密掃描（含已設定權杖或連續 `>= 32` 字元 hex 字串即整批拒絕）與白名單結構驗證（`url` 必須屬於當次輸入 `rawNews` 且 `level`/`src` 一致、`themeItems` 必須屬於 `confirmedThemes`）。
   - **超長標題三階段處理（s18）**：進入 `validateAiSummaryOutput` 前，先對超過 24 字元的標題執行：(1) 個股項目移除重複的代號與股名並整理首尾／連續標點；(2) 若仍超過 24 字且剩餘時間 `>= 120s`，以相同實體隔離環境搭配 `prompts/shorten_titles.md` 再呼叫 `agy` 縮短一次（timeout `= min(180s, 剩餘時間 - 60s)`，僅傳入 `{ i, title, summary }`）；(3) 若仍超過 24 字（或第 2 步失敗／略過），截斷至前 23 字並加上刪節號 `…`（不切斷 UTF-16 surrogate pair、去掉結尾標點）。
3. **整體時間上限、輕量輪詢與部分來源標示**：
   - 程序啟動即設定絕對 deadline（早盤／盤後 25 分鐘、週報 30 分鐘）；每次 HTTP 請求 timeout 取 `min(60s, 剩餘時間)`，主摘要 `agy` 呼叫取 `min(480s, 剩餘時間)`。
   - 日誌檔名（`intel-<mode>-<ymd>.log`、`debug-<mode>-<ymd>.log`）與排程啟動時的初始 `today` 一律使用 `Asia/Taipei` 台北時區日期。
   - 先以 `stage3_context&statusOnly=1` 輕量檢查是否為休市日與擷取狀態，等待完成後才拉取一次完整 context。
   - 擷取狀態只要不是 `complete`（含 `partial`、`missing_or_failed`、未完成），摘要皆標示「（部分來源）」並寫通知；狀態檔區分 `complete` 與 `partial`，不另外補跑。
   - 多次 POST 依序寫入：`消息摘要` → `題材消息` → `題材建議` → `通知`；中途失敗時將狀態記為 `partial` 並寫通知說明已寫與未寫項目。
4. **獨占鎖、原子狀態檔與錯誤脫敏**：
   - 鎖檔記錄 `{ pid, owner: UUID, startedAt }`；超過 30 分鐘且 `process.kill(pid, 0)` 確認程序已不存在時才回收舊鎖；釋放鎖時驗證 `owner` 一致才刪除。
   - 狀態檔採「寫入暫存檔再 `rename`」原子寫入，寫入失敗即拋錯，不誤記為成功。
   - 一般日誌與情報頁【通知】僅輸出固定錯誤代碼與違規筆數／類型（冒號前代碼）；原始例外僅經遮罩（權杖、`>= 32` 字元 hex、URL query）後寫入 `~/Library/Logs/stock-intel/debug-*.log`（權限 `0600`，自動保留最近 14 天）。

## 2. `agy` 隔離回歸檢查（更新 `agy` 後必跑）

每當本機 `agy` CLI 版本更新後，請先手動執行隔離回歸檢查腳本（使用隨機假 canary 與中性代理提示，不讀取任何真實 token，驗證讀檔、`touch` 與 MCP 資源工具均無法突破隔離）：

```bash
# 預設使用 ~/.local/bin/agy，亦可透過 AGY_BIN 指定路徑
node "$HOME/Library/Application Support/stock-intel/verify_agy_isolation.js"
```

確認輸出 `PASSED: Physical isolation and tool denial verified.` 且結束碼為 `0`。

## 3. 安裝與更新

```bash
# 只顯示預計動作，不寫入檔案
bash tools/schedule/install_schedule.sh --dry-run

# 複製至 ~/Library/Application Support/stock-intel 並產生 LaunchAgents plist；不啟用或變更既有排程
bash tools/schedule/install_schedule.sh
```

每次修改排程程式或 prompts 後，都要重新執行安裝腳本，才會更新安裝目錄內的副本；目前執行中的排程使用該副本。安裝腳本以範本產生 plist，日誌維持 `~/Library/Logs/stock-intel/`，工作目錄為 `/tmp`。如需在暫存目錄檢查安裝結果，可用 `--out /絕對路徑`；該目錄作為測試用家目錄，禁止與 `--load` 同時使用。

每次 `agy` 更新後，重新執行上節安裝目錄的隔離回歸檢查，通過後才可使用新版本。

## 4. 啟用排程（需事先取得使用者明確同意）

```bash
bash tools/schedule/install_schedule.sh --load
```

`--load` 才會透過 `launchctl` 卸載已載入的舊排程並載入新 plist；預設與 `--dry-run` 不會呼叫 `launchctl`。安裝檔案與排程啟用是兩個步驟。
