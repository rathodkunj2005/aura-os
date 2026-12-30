#!/bin/bash
# Install the Aura gateway as a macOS LaunchAgent so it's always on.
# Creates ~/.aura/env for secrets (chmod 600) and a stable pairing token,
# so the puck doesn't need re-pairing after every reboot.
set -euo pipefail
umask 077 # the env file and the log both hold the pairing token

GATEWAY_DIR="$(cd "$(dirname "$0")" && pwd)"
AURA_DIR="$HOME/.aura"
ENV_FILE="$AURA_DIR/env"
PLIST="$HOME/Library/LaunchAgents/ai.aura.gateway.plist"
NODE_BIN="$(command -v node)"
LABEL="ai.aura.gateway"

# launchd starts services with a bare PATH, so `openclaw` (and the `node` its
# script runs on) would not be found. Keep the ones this shell uses.
SERVICE_PATH="$(dirname "$NODE_BIN"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
if OPENCLAW_BIN="$(command -v openclaw)"; then
  SERVICE_PATH="$(dirname "$OPENCLAW_BIN"):$SERVICE_PATH"
else
  echo "note: openclaw is not on your PATH — delegate_task and send_message need it."
  echo "      Install it, then run this script again."
fi

mkdir -p "$AURA_DIR"
chmod 700 "$AURA_DIR"

if [ ! -f "$ENV_FILE" ]; then
  PAIR_TOKEN="$(openssl rand -hex 16)"
  cat > "$ENV_FILE" <<EOF
# Aura gateway secrets — chmod 600, never committed anywhere.
OPENAI_API_KEY=
AURA_PAIR_TOKEN=$PAIR_TOKEN
EOF
  chmod 600 "$ENV_FILE"
  echo "created $ENV_FILE — put your OPENAI_API_KEY in it"
else
  echo "using existing $ENV_FILE"
fi

# LaunchAgents can't source env files, so wrap the start in a shell.
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-c</string>
    <string>set -a; source "$ENV_FILE"; set +a; exec "$NODE_BIN" "$GATEWAY_DIR/src/index.ts"</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$SERVICE_PATH</string>
  </dict>
  <key>Umask</key><integer>63</integer>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$AURA_DIR/gateway.log</string>
  <key>StandardErrorPath</key><string>$AURA_DIR/gateway.err.log</string>
</dict>
</plist>
EOF

launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"
echo "loaded $LABEL — logs in $AURA_DIR/gateway.log"
echo "pairing token (enter this in the puck):"
grep AURA_PAIR_TOKEN "$ENV_FILE" | cut -d= -f2
