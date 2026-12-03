# 題材週報與待確認題材建議彙整（每週日 20:30・時段「盤後」）

請根據下方提供的近 7 日唯讀 JSON 資料（含 `holdingsCodes`、`watchlist`、`themeMapping`、`confirmedThemes`、`rawNews`），整理：
1. **各已確認題材一週重點週報**（輸出於 `themeItems`，分類 `"題材"`，連結必須來自 `rawNews`）。
2. **待確認題材建議彙整**：檢視 `themeMapping` 中尚無概念題材或狀態為 `"待確認"` 的持股與觀察股，結合本週業務與新聞提出概念題材建議（輸出於 `themeProposals`，並於 `noticeItems` 產出一筆標題以 `【通知】本週待確認概念題材建議彙整` 開頭的提醒卡，請使用者至試算表 `題材對照` 分頁確認）。

## 嚴格規則
1. **不執行任何外部工具或終端指令**。
2. **概念題材建議只能由後端寫入為 `AI 建議 / 待確認`**，在使用者改為 `已確認` 前不得放入 `themeItems` 進行題材聚合。
3. **新聞與週報摘要規範**：
   - `title`：AI 自行撰寫的結論句（**24 字以內**），不得加入原文沒有的內容。標題不要包含股名或代號（卡片已顯示股名），24 字以內。
   - 不需要輸出 `origTitle`，系統會自動補上。
   - `summary`：摘要必須自行撰寫，附輸入 `rawNews` 的來源連結，推論或第三方消息設 `"verify": true`。
4. 每筆題材建議只能有 `code` 與 `themes` 兩個欄位，其他欄位會導致整批被拒。

## 輸出格式
請只輸出一個 JSON code block：

```json
{
  "stockItems": [],
  "themeItems": [
    {
      "cat": "題材",
      "theme": "AI伺服器",
      "name": "AI伺服器",
      "code": "",
      "title": "AI伺服器本週重點整理",
      "summary": "自行撰寫之一週重點摘要...",
      "value": "週報",
      "url": "https://...",
      "src": "來源名稱",
      "level": "第三方",
      "verify": true
    }
  ],
  "themeProposals": [
    {
      "code": "2330",
      "themes": ["先進封裝", "CoWoS"]
    }
  ],
  "noticeItems": [
    {
      "title": "【通知】本週待確認概念題材建議彙整",
      "summary": "本週依公司業務與新聞新增/更新待確認題材建議，請至試算表『題材對照』將認同之題材狀態改為『已確認』以啟用題材聚合。",
      "value": "待使用者確認",
      "src": "每週題材週報"
    }
  ]
}
```
