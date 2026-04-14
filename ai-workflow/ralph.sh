#!/bin/bash
# Ralph - Autonomous AI research exploration agent loop
# Usage: ./ralph.sh [--tool claude|codex] [--polling-mode] [max_iterations]

# 不使用 set -e，手动控制错误处理
set -o pipefail

MAX_ITERATIONS=10
TOOL="claude"
POLLING_MODE=0

EXIT_COMPLETE=0
EXIT_ERROR=1
EXIT_INCOMPLETE=10
EXIT_RATE_LIMIT=20

while [[ $# -gt 0 ]]; do
  case $1 in
    --tool)
      if [[ -z "${2:-}" ]]; then
        echo "Error: --tool requires a value (claude or codex)"
        exit 1
      fi
      TOOL="$2"
      shift 2
      ;;
    --tool=*)
      TOOL="${1#*=}"
      shift
      ;;
    --polling-mode)
      POLLING_MODE=1
      shift
      ;;
    *)
      if [[ "$1" =~ ^[0-9]+$ ]]; then
        MAX_ITERATIONS="$1"
      else
        echo "Error: Unknown argument '$1'"
        echo "Usage: $0 [--tool claude|codex] [--polling-mode] [max_iterations]"
        exit 1
      fi
      shift
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROGRESS_FILE="$SCRIPT_DIR/progress.txt"
PRD_FILE="$SCRIPT_DIR/prd.json"
LOG_DIR="$SCRIPT_DIR/logs"
PROMPT_FILE="$SCRIPT_DIR/CLAUDE.md"
NOTIFY_SCRIPT="$SCRIPT_DIR/lark_notify.sh"

case "$TOOL" in
  claude|codex)
    ;;
  *)
    echo "Error: unsupported tool '$TOOL' (expected: claude or codex)"
    exit "$EXIT_ERROR"
    ;;
esac

if ! command -v "$TOOL" >/dev/null 2>&1; then
  echo "Error: '$TOOL' is not installed or not in PATH"
  exit "$EXIT_ERROR"
fi

if ! command -v jq >/dev/null 2>&1; then
  echo "Error: jq is required"
  exit "$EXIT_ERROR"
fi

if [ ! -f "$PROMPT_FILE" ]; then
  echo "Error: prompt file not found: $PROMPT_FILE"
  exit "$EXIT_ERROR"
fi

if [ ! -f "$PRD_FILE" ]; then
  echo "Error: PRD file not found: $PRD_FILE"
  exit "$EXIT_ERROR"
fi

# 创建日志目录
mkdir -p "$LOG_DIR"

# Initialize progress file if it doesn't exist
if [ ! -f "$PROGRESS_FILE" ]; then
  echo "# Ralph Progress Log" > "$PROGRESS_FILE"
  echo "Started: $(date)" >> "$PROGRESS_FILE"
  echo "---" >> "$PROGRESS_FILE"
fi

USAGE_WAIT=1800  # 用量耗尽时等待 30 分钟（秒）

# 检测日志中是否包含用量耗尽相关的错误信息
check_usage_exhausted() {
  local log_file="$1"
  if grep -qF '"result":"You'\''ve hit your limit' "$log_file" 2>/dev/null; then
    return 0  # Claude 用量耗尽
  fi
  if grep -Eqi 'rate limit|usage limit|quota|too many requests|resource exhausted' "$log_file" 2>/dev/null; then
    return 0  # 检测到用量耗尽
  fi
  return 1
}

send_lark_notification() {
  local status_label="$1"
  local iteration="$2"
  local log_file="$3"

  if [ ! -x "$NOTIFY_SCRIPT" ]; then
    chmod +x "$NOTIFY_SCRIPT" 2>/dev/null || true
  fi

  "$NOTIFY_SCRIPT" \
    --status "$status_label" \
    --tool "$TOOL" \
    --iteration "$iteration" \
    --max-iterations "$MAX_ITERATIONS" \
    --log-file "$log_file" \
    --repo "$(pwd)" || true
}

run_agent() {
  local iter_log="$1"
  local prompt
  local pipe_status

  prompt="$(cat "$PROMPT_FILE")"

  case "$TOOL" in
    claude)
      claude --dangerously-skip-permissions \
        --print "$prompt" \
        --output-format stream-json \
        --verbose 2>&1 | tee "$iter_log"
      pipe_status=("${PIPESTATUS[@]}")
      ;;
    codex)
      codex exec \
        --dangerously-bypass-approvals-and-sandbox \
        --json \
        --color never \
        --cd "$(pwd)" \
        "$prompt" </dev/null 2>&1 | tee "$iter_log"
      pipe_status=("${PIPESTATUS[@]}")
      ;;
  esac

  AGENT_EXIT_CODE="${pipe_status[0]:-1}"
  AGENT_TEE_CODE="${pipe_status[1]:-1}"
}

all_tasks_complete() {
  local pending_count

  pending_count="$(jq '[.. | objects | select(has("passes")) | select(.passes == false)] | length' "$PRD_FILE" 2>/dev/null)" || return 1
  [ "${pending_count:-0}" -eq 0 ]
}

echo "Starting Ralph - Tool: $TOOL - Max iterations: $MAX_ITERATIONS"
echo "Logs directory: $LOG_DIR"

if all_tasks_complete; then
  echo "All tasks in $PRD_FILE are already complete."
  exit "$EXIT_COMPLETE"
fi

i=1
while [ "$i" -le "$MAX_ITERATIONS" ]; do
  echo ""
  echo "==============================================================="
  echo "  Ralph Iteration $i of $MAX_ITERATIONS - $(date)"
  echo "==============================================================="

  # 使用持久化日志文件而非 mktemp，方便回溯
  ITER_LOG="$LOG_DIR/${TOOL}_iteration_${i}_$(date +%Y%m%d_%H%M%S).log"

  # 运行 agent 并捕获管道中各命令的退出码
  run_agent "$ITER_LOG"
  EXIT_CODE="${AGENT_EXIT_CODE:-1}"
  TEE_CODE="${AGENT_TEE_CODE:-1}"

  # 检查 tee 是否出错（磁盘满等）
  if [ "${TEE_CODE:-0}" -ne 0 ]; then
    echo "[WARN] tee exited with code $TEE_CODE - possible disk issue"
  fi

  # prd.json is the sole source of truth for task completion.
  if all_tasks_complete; then
    echo ""
    echo "Ralph completed all research tasks!"
    echo "Completed at iteration $i of $MAX_ITERATIONS"
    echo "[$(date)] COMPLETED at iteration $i" >> "$PROGRESS_FILE"
    send_lark_notification "COMPLETE" "$i" "$ITER_LOG"
    exit "$EXIT_COMPLETE"
  fi

  # 检查 agent 退出码或用量耗尽
  if [ "${EXIT_CODE:-0}" -ne 0 ] || check_usage_exhausted "$ITER_LOG"; then
    if check_usage_exhausted "$ITER_LOG"; then
      echo "[WARN] Usage/rate limit detected at iteration $i"
      echo "[$(date)] Iteration $i: Usage exhausted, waiting ${USAGE_WAIT}s before retry" >> "$PROGRESS_FILE"
      send_lark_notification "RATE_LIMIT" "$i" "$ITER_LOG"
      if [ "$POLLING_MODE" -eq 1 ]; then
        exit "$EXIT_RATE_LIMIT"
      fi
      echo "Waiting $(( USAGE_WAIT / 60 )) minutes before retry..."
      sleep "$USAGE_WAIT"
      # 用量耗尽不消耗迭代次数，原地重试
      continue
    else
      echo "[WARN] $TOOL exited with code $EXIT_CODE at iteration $i"
      echo "[$(date)] Iteration $i: $TOOL exited with code $EXIT_CODE" >> "$PROGRESS_FILE"
      echo "Waiting 10s before retry..."
      sleep 10
      i=$((i + 1))
      continue
    fi
  fi

  echo "Iteration $i complete. Continuing..."
  echo "[$(date)] Iteration $i finished normally" >> "$PROGRESS_FILE"
  send_lark_notification "TURN_COMPLETE" "$i" "$ITER_LOG"
  sleep 2
  i=$((i + 1))
done

echo ""
echo "Ralph reached max iterations ($MAX_ITERATIONS) without completing all tasks."
echo "Check $PROGRESS_FILE for status and $LOG_DIR for detailed logs."
if [ "$POLLING_MODE" -eq 1 ]; then
  exit "$EXIT_INCOMPLETE"
fi
exit "$EXIT_ERROR"

