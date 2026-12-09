#!/bin/zsh
# =============================================================================
#  Cai AgentMemory MCP server chay nen tren macOS (launchd)
# =============================================================================
#  Chay:   zsh install-agentmemory-mcp.sh
#  Go:     zsh install-agentmemory-mcp.sh --uninstall
# =============================================================================

set -eu

LABEL="com.finviet.agentmemory-mcp"
APP_DIR="$HOME/Library/Application Support/agentmemory-mcp"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs"

AGENTMEMORY_URL="${AGENTMEMORY_URL:-http://127.0.0.1:3113}"
AGENTMEMORY_PROJECT="${AGENTMEMORY_PROJECT:-MERSOL}"
PORT="${PORT:-8849}"
# Khong dung bien $HOST: zsh tu dat $HOST = hostname cua may.
MCP_HOST="${MCP_HOST:-127.0.0.1}"

GUI="gui/$(id -u)"
say() { print -r -- "  $*"; }
step() { print -r -- ""; print -r -- "==> $*"; }

if [[ "${1:-}" == "--uninstall" ]]; then
  step "Go AgentMemory MCP server"
  launchctl bootout "$GUI/$LABEL" 2>/dev/null || launchctl unload "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
  say "Da go. Muon xoa han: rm -rf \"$APP_DIR\""
  exit 0
fi

step "Tim file agentmemory-mcp.mjs"
SRC=""
for c in "./agentmemory-mcp.mjs" "$HOME/Downloads/agentmemory-mcp.mjs" "$HOME/Desktop/agentmemory-mcp.mjs" "$APP_DIR/agentmemory-mcp.mjs"; do
  [[ -f "$c" ]] && { SRC="$c"; break; }
done
if [[ -z "$SRC" ]]; then
  print -u2 -r -- "Khong tim thay agentmemory-mcp.mjs. Dat vao ~/Downloads roi chay lai."
  exit 1
fi
say "Dung: $SRC"

step "Kiem tra Node"
NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  for c in /opt/homebrew/bin/node /usr/local/bin/node; do
    [[ -x "$c" ]] && { NODE_BIN="$c"; break; }
  done
fi
[[ -n "$NODE_BIN" ]] || { print -u2 -r -- "Khong tim thay node. Cai Node 18+."; exit 1; }
say "node: $NODE_BIN ($("$NODE_BIN" --version))"

step "Kiem tra agentmemory dang chay"
if curl -fsS "$AGENTMEMORY_URL/agentmemory/health" >/dev/null 2>&1; then
  say "agentmemory OK tai $AGENTMEMORY_URL"
else
  say "CANH BAO: khong goi duoc $AGENTMEMORY_URL/agentmemory/health."
  say "Van cai tiep, nhung nho bat agentmemory truoc khi dung."
fi

step "Cai vao $APP_DIR"
mkdir -p "$APP_DIR" "$LOG_DIR" "$HOME/Library/LaunchAgents"
cp "$SRC" "$APP_DIR/agentmemory-mcp.mjs"

cat > "$APP_DIR/run.sh" <<RUNSH
#!/bin/zsh
# Sinh tu dong boi install-agentmemory-mcp.sh. Khong sua tay.
set -eu
export AGENTMEMORY_URL="$AGENTMEMORY_URL"
export AGENTMEMORY_PROJECT="$AGENTMEMORY_PROJECT"
export PORT="$PORT"
export MCP_HOST="$MCP_HOST"
exec "$NODE_BIN" "$APP_DIR/agentmemory-mcp.mjs"
RUNSH
chmod +x "$APP_DIR/run.sh"
say "Da tao run.sh"

step "Dung tien trinh cu dang chiem cong $PORT"
OLD_PIDS="$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null || true)"
if [[ -n "$OLD_PIDS" ]]; then
  print -r -- "$OLD_PIDS" | while read -r pid; do [[ -n "$pid" ]] && kill "$pid" 2>/dev/null || true; done
  sleep 2
  say "Da dung PID cu."
else
  say "Khong co gi dang nghe cong $PORT."
fi

step "Tao launchd agent"
cat > "$PLIST" <<PLISTXML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key><string>$LABEL</string>
    <key>ProgramArguments</key>
    <array><string>/bin/zsh</string><string>$APP_DIR/run.sh</string></array>
    <key>RunAtLoad</key><true/>
    <key>KeepAlive</key><true/>
    <key>ThrottleInterval</key><integer>10</integer>
    <key>WorkingDirectory</key><string>$APP_DIR</string>
    <key>StandardOutPath</key><string>$LOG_DIR/agentmemory-mcp.log</string>
    <key>StandardErrorPath</key><string>$LOG_DIR/agentmemory-mcp.log</string>
    <key>ProcessType</key><string>Background</string>
</dict>
</plist>
PLISTXML
plutil -lint "$PLIST" >/dev/null
say "Da tao $PLIST"

step "Nap va khoi dong"
launchctl bootout "$GUI/$LABEL" 2>/dev/null || true
launchctl bootstrap "$GUI" "$PLIST" 2>/dev/null || launchctl load -w "$PLIST"
launchctl kickstart -k "$GUI/$LABEL" 2>/dev/null || true

step "Kiem tra"
ok=0
for i in 1 2 3 4 5 6 7 8 9 10; do
  sleep 1
  if curl -fsS "http://$MCP_HOST:$PORT/health" >/dev/null 2>&1; then ok=1; break; fi
done

print -r -- ""
if (( ok )); then
  print -r -- "THANH CONG."
  print -r -- ""
  curl -fsS "http://$MCP_HOST:$PORT/health"
  print -r -- ""
  print -r -- ""
  print -r -- "  MCP endpoint : http://$MCP_HOST:$PORT/mcp"
  print -r -- "  Log          : $LOG_DIR/agentmemory-mcp.log"
  print -r -- "  Khoi dong lai: launchctl kickstart -k $GUI/$LABEL"
  print -r -- "  Go           : zsh \$0 --uninstall"
else
  print -u2 -r -- "KHONG len duoc. Xem log:"
  tail -20 "$LOG_DIR/agentmemory-mcp.log" 2>/dev/null || true
  exit 1
fi
