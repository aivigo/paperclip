#!/bin/zsh
# =============================================================================
#  Cai MERSOL Jira MCP server chay nen tren macOS (launchd)
# =============================================================================
#  - Cai server vao ~/Library/Application Support/mersol-mcp
#  - Mat khau Jira luu trong Keychain, KHONG nam trong plist hay script
#  - Tu chay khi dang nhap, tu khoi dong lai neu chet
#  - Log: ~/Library/Logs/mersol-mcp.log
#
#  Chay:   zsh install-mersol-mcp.sh
#  Go:     zsh install-mersol-mcp.sh --uninstall
# =============================================================================

set -eu

LABEL="com.finviet.mersol-jira-mcp"
APP_DIR="$HOME/Library/Application Support/mersol-mcp"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs"
KEYCHAIN_SERVICE="mersol-jira-mcp"

JIRA_URL="${JIRA_URL:-https://hotro.finviet.com.vn}"
JIRA_USER="${JIRA_USER:-viet.huynh@finviet.com.vn}"
PORT="${PORT:-8848}"
HOST="${HOST:-127.0.0.1}"

GUI="gui/$(id -u)"

say() { print -r -- "  $*"; }
step() { print -r -- ""; print -r -- "==> $*"; }

# ----------------------------------------------------------------- uninstall --
if [[ "${1:-}" == "--uninstall" ]]; then
  step "Go MERSOL Jira MCP server"
  launchctl bootout "$GUI/$LABEL" 2>/dev/null || launchctl unload "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
  say "Da go launchd agent va xoa $PLIST"
  say "Thu muc $APP_DIR va muc Keychain '$KEYCHAIN_SERVICE' van con."
  say "Muon xoa han thi chay:"
  say "  rm -rf \"$APP_DIR\""
  say "  security delete-generic-password -a \"$JIRA_USER\" -s \"$KEYCHAIN_SERVICE\""
  exit 0
fi

# ------------------------------------------------------------ tim file server --
step "Tim file mersol-jira-mcp.mjs"
SRC=""
for c in "./mersol-jira-mcp.mjs" "$HOME/Downloads/mersol-jira-mcp.mjs" "$HOME/Desktop/mersol-jira-mcp.mjs" "$APP_DIR/mersol-jira-mcp.mjs"; do
  [[ -f "$c" ]] && { SRC="$c"; break; }
done
if [[ -z "$SRC" ]]; then
  print -u2 -r -- "Khong tim thay mersol-jira-mcp.mjs."
  print -u2 -r -- "Dat file canh script nay hoac trong ~/Downloads roi chay lai."
  exit 1
fi
say "Dung: $SRC"

# -------------------------------------------------------------------- node ----
step "Kiem tra Node"
NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  for c in /opt/homebrew/bin/node /usr/local/bin/node; do
    [[ -x "$c" ]] && { NODE_BIN="$c"; break; }
  done
fi
if [[ -z "$NODE_BIN" ]]; then
  print -u2 -r -- "Khong tim thay node. Cai Node 18+ roi chay lai."
  exit 1
fi
say "node: $NODE_BIN ($("$NODE_BIN" --version))"

# ---------------------------------------------------------------- keychain ----
step "Mat khau Jira trong Keychain"
if security find-generic-password -a "$JIRA_USER" -s "$KEYCHAIN_SERVICE" -w >/dev/null 2>&1; then
  say "Da co san muc Keychain cho $JIRA_USER. Giu nguyen."
  say "Muon doi mat khau thi chay:"
  say "  security delete-generic-password -a \"$JIRA_USER\" -s \"$KEYCHAIN_SERVICE\""
  say "  roi chay lai script nay."
else
  say "Chua co. Nhap mat khau Jira cua $JIRA_USER (khong hien ra man hinh):"
  security add-generic-password \
    -a "$JIRA_USER" \
    -s "$KEYCHAIN_SERVICE" \
    -l "MERSOL Jira MCP" \
    -T /usr/bin/security \
    -U -w
  say "Da luu vao Keychain."
fi

# --------------------------------------------------------------- cai dat ------
step "Cai vao $APP_DIR"
mkdir -p "$APP_DIR" "$LOG_DIR" "$HOME/Library/LaunchAgents"
cp "$SRC" "$APP_DIR/mersol-jira-mcp.mjs"
say "Da chep server."

cat > "$APP_DIR/run.sh" <<RUNSH
#!/bin/zsh
# Sinh tu dong boi install-mersol-mcp.sh. Khong sua tay.
set -eu

export JIRA_URL="$JIRA_URL"
export JIRA_USER="$JIRA_USER"
export PORT="$PORT"
export HOST="$HOST"

PW="\$(/usr/bin/security find-generic-password -a "\$JIRA_USER" -s "$KEYCHAIN_SERVICE" -w 2>/dev/null || true)"
if [[ -z "\$PW" ]]; then
  print -u2 -r -- "[mersol-mcp] Khong doc duoc mat khau tu Keychain cho \$JIRA_USER."
  exit 1
fi
export JIRA_PASSWORD="\$PW"

exec "$NODE_BIN" "$APP_DIR/mersol-jira-mcp.mjs"
RUNSH
chmod +x "$APP_DIR/run.sh"
say "Da tao run.sh (doc mat khau tu Keychain luc chay)."

# ------------------------------------------------------- dung ban foreground --
step "Dung tien trinh cu dang chiem cong $PORT"
OLD_PIDS="$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null || true)"
if [[ -n "$OLD_PIDS" ]]; then
  print -r -- "$OLD_PIDS" | while read -r pid; do
    [[ -n "$pid" ]] && kill "$pid" 2>/dev/null || true
  done
  sleep 2
  say "Da dung PID: $(print -r -- $OLD_PIDS | tr '\n' ' ')"
else
  say "Khong co tien trinh nao dang nghe cong $PORT."
fi

# ------------------------------------------------------------------ plist -----
step "Tao launchd agent"
cat > "$PLIST" <<PLISTXML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>

    <key>ProgramArguments</key>
    <array>
        <string>/bin/zsh</string>
        <string>$APP_DIR/run.sh</string>
    </array>

    <key>RunAtLoad</key>
    <true/>

    <key>KeepAlive</key>
    <true/>

    <key>ThrottleInterval</key>
    <integer>10</integer>

    <key>WorkingDirectory</key>
    <string>$APP_DIR</string>

    <key>StandardOutPath</key>
    <string>$LOG_DIR/mersol-mcp.log</string>

    <key>StandardErrorPath</key>
    <string>$LOG_DIR/mersol-mcp.log</string>

    <key>ProcessType</key>
    <string>Background</string>
</dict>
</plist>
PLISTXML
plutil -lint "$PLIST" >/dev/null
say "Da tao $PLIST"

# ------------------------------------------------------------------ nap -------
step "Nap va khoi dong"
launchctl bootout "$GUI/$LABEL" 2>/dev/null || true
launchctl bootstrap "$GUI" "$PLIST" 2>/dev/null || launchctl load -w "$PLIST"
launchctl kickstart -k "$GUI/$LABEL" 2>/dev/null || true
say "Da nap agent."

# ---------------------------------------------------------------- kiem tra ----
step "Kiem tra"
ok=0
for i in 1 2 3 4 5 6 7 8 9 10; do
  sleep 1
  if curl -fsS "http://$HOST:$PORT/health" >/dev/null 2>&1; then ok=1; break; fi
done

print -r -- ""
if (( ok )); then
  print -r -- "THANH CONG."
  print -r -- ""
  curl -fsS "http://$HOST:$PORT/health"
  print -r -- ""
  print -r -- ""
  print -r -- "  MCP endpoint : http://$HOST:$PORT/mcp"
  print -r -- "  Log          : $LOG_DIR/mersol-mcp.log"
  print -r -- "  Trang thai   : launchctl print $GUI/$LABEL | head -20"
  print -r -- "  Khoi dong lai: launchctl kickstart -k $GUI/$LABEL"
  print -r -- "  Go           : zsh $0 --uninstall"
  print -r -- ""
  print -r -- "  Lan dau chay, macOS co the hoi quyen doc Keychain."
  print -r -- "  Chon \"Always Allow\" de lan sau khong hoi nua."
else
  print -u2 -r -- "KHONG len duoc. Xem log:"
  print -u2 -r -- "  tail -40 $LOG_DIR/mersol-mcp.log"
  tail -20 "$LOG_DIR/mersol-mcp.log" 2>/dev/null || true
  exit 1
fi
