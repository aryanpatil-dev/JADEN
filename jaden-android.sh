#!/data/data/com.termux/files/usr/bin/bash
ROOT="$(cd "$(dirname "$0")" && pwd)"
MODEL="$ROOT/models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf"
UI_DIR="$ROOT/interface"
PORT=8080

if [ ! -f "$MODEL" ]; then
  echo "[ERROR] Model not found at $MODEL"
  exit 1
fi

UI_FLAG=""
[ -f "$UI_DIR/index.html" ] && UI_FLAG="--path $UI_DIR"

echo "[JADEN] Starting offline core from OTG drive..."
llama-server -m "$MODEL" --host 127.0.0.1 --port $PORT -t 6 -c 2048 $UI_FLAG &
PID=$!

sleep 4
termux-open-url "http://127.0.0.1:$PORT" 2>/dev/null || echo "Open http://127.0.0.1:$PORT in your browser"
echo "[JADEN] Running (PID $PID). Press Ctrl+C to stop before ejecting OTG."
wait $PID