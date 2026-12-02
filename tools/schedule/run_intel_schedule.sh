#!/usr/bin/env bash
# 3-4 Antigravity 固定排程包裝腳本 (由 macOS LaunchAgent 呼叫)
# 用法: ./run_intel_schedule.sh <morning|evening|weekly>
# 注意: 本腳本不含任何 token 或敏感網址，執行時由 run_intel_schedule.js 從本機 ~/.gemini/config/mcp_config.json 讀取 AI_SUMMARY_TOKEN。

set -euo pipefail
umask 077

LOG_DIR="${HOME}/Library/Logs/stock-intel"
mkdir -p -m 700 "${LOG_DIR}"
chmod 700 "${LOG_DIR}" 2>/dev/null || true

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${PATH:-}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODE="${1:-morning}"

exec node "${SCRIPT_DIR}/run_intel_schedule.js" "${MODE}"
