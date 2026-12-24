#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export ZCODE_PET_HOME="$(mktemp -d /tmp/agentpet.XXXXXX)"
export ZCODE_LOG_DIR="$ZCODE_PET_HOME/logs"
export ZCODE_SESSION_DB_PATH="$ZCODE_PET_HOME/usage.db"
export DSH_HOME="$ZCODE_PET_HOME/dsh"
export CLAUDE_CONFIG_DIR="$ZCODE_PET_HOME/claude"
export CODEX_HOME="$ZCODE_PET_HOME/codex"
mkdir -p "$ZCODE_LOG_DIR" "$CODEX_HOME/sessions"
sample="$CODEX_HOME/sessions/rollout-test.jsonl"
echo '{"type":"session_meta","payload":{"id":"smoke","source":"cli"}}' > "$sample"
emit_event() {
  printf '{"timestamp":"%s","type":"event_msg","payload":{"type":"%s","turn_id":"turn"}}\n' "$(date -u +%FT%TZ)" "$1" >> "$sample"
}
emit_event task_started
bin="release/Agent Pet.app/Contents/MacOS/Agent Pet"
"$bin" >"$ZCODE_PET_HOME/output" 2>&1 &
pid=$!
trap 'cat "$ZCODE_PET_HOME"/{app.log,output} || true; kill "$pid" 2>/dev/null || true' EXIT
for i in {1..50}; do
  if grep -q 'Codex .*活跃 1' "$ZCODE_PET_HOME/app.log" 2>/dev/null; then break; fi
  sleep .2
done
test "$(cat "$ZCODE_PET_HOME/alive")" = "$pid"
test -x "release/Agent Pet.app/Contents/MacOS/AgentPetLocate"
test -s "release/Agent Pet.app/Contents/Resources/app/report.cjs"
for asset in preferences.html preferences.css preferences-page.js preferences-preload.cjs; do
  test -s "release/Agent Pet.app/Contents/Resources/app/$asset"
done
test -s "$ZCODE_PET_HOME/agents.json"
grep 'Codex .*活跃 1' "$ZCODE_PET_HOME/app.log"
hook() {
  printf '{"hook_event_name":"%s","session_id":"smoke","turn_id":"turn","tool_name":"%s","tool_input":{"command":"private-sample"}}' "$1" "$2" | node src/plugin/codex-hook.cjs
}
hook PermissionRequest Bash
hook PermissionRequest apply_patch
sleep 3
grep '活跃 0 · 完成 0 · 等你 1（2 项）' "$ZCODE_PET_HOME/app.log"
hook PostToolUse Bash
sleep 1
tail -1 "$ZCODE_PET_HOME/app.log" | grep '活跃 0 · 完成 0 · 等你 1$'
hook Interrupt Bash
sleep 1
tail -1 "$ZCODE_PET_HOME/app.log" | grep '活跃 1 · 完成 0 · 等你 0'
if grep -q private-sample "$ZCODE_PET_HOME/app.log"; then exit 1; fi
emit_event task_complete
sleep 2
grep 'Codex .*活跃 0 · 完成 1' "$ZCODE_PET_HOME/app.log"
# Real interactions, independent of the legacy hook inbox. Never use the user's log.
rust_log="$ZCODE_LOG_DIR/zcode-$(date +%F).jsonl"
emit_interaction() {
  printf '{"timestamp":"%s","event":"interaction.%s","sessionId":"rust-smoke","context":{"interaction":"%s","kind":"permission","tool":"Edit"}}\n' "$(date -u +%FT%TZ)" "$1" "$2" >> "$rust_log"
}
expect_zcode() {
  for i in {1..25}; do
    if grep 'ZCode   ' "$ZCODE_PET_HOME/app.log" | tail -1 | grep -F "$1"; then return 0; fi
    sleep .2
  done
  return 1
}
emit_interaction asked edit1
emit_interaction asked edit2
expect_zcode '等你 1（2 项）'
emit_interaction resolved edit1
expect_zcode '等你 1（1 项）'
emit_interaction cancelled edit2
expect_zcode '等你 0（0 项）'
"$bin"
test "$(cat "$ZCODE_PET_HOME/alive")" = "$pid"
test -x "release/Agent Pet.app/Contents/MacOS/AgentPetLocate"
test -s "release/Agent Pet.app/Contents/Resources/app/report.cjs"
for asset in preferences.html preferences.css preferences-page.js preferences-preload.cjs; do
  test -s "release/Agent Pet.app/Contents/Resources/app/$asset"
done
test -s "$ZCODE_PET_HOME/agents.json"
node --input-type=module <<'JS'
import { activate, deactivate } from "./plugins/zcode-pet/extension.js";
import { setTimeout as wait } from "node:timers/promises";
let focus, metric;
activate({log:console,workbench:{onDidChange(fn){focus=fn}},models:{onDidGenerate(fn){metric=fn}}});
await wait(300);
focus({sessions:[{sessionId:"demo",focused:true,isDraft:false}]});
metric({sessionId:"demo",phase:"final",outputTokensPerSecond:27});
await wait(200);
deactivate();
JS
legacy="$HOME/.zcode-pet/runtime/electron-45.6.1/Electron.app/Contents/MacOS/Electron"
if [ -x "$legacy" ]; then
  (sleep 1; echo '{"type":"focus","sessionId":"legacy"}'; sleep 1) | "$legacy" dist/legacy-relay.cjs --link
  test "$(grep -c 'bridge connected' "$ZCODE_PET_HOME/app.log")" -ge 2
fi
sleep 1
grep 'bridge connected' "$ZCODE_PET_HOME/app.log"
kill -0 "$pid"
swift - "$pid" <<'SWIFT'
import CoreGraphics
import Foundation
let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements], kCGNullWindowID) as! [[String:Any]]
let owned = windows.filter { $0["kCGWindowOwnerPID"] as? Int == Int(CommandLine.arguments[1]) }
for w in owned {print(w["kCGWindowBounds"]!)}
exit(owned.isEmpty ? 1 : 0)
SWIFT
