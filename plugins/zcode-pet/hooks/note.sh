#!/bin/sh
# A ZCode hook (hooks.json): drops the hook's payload into the pet's inbox, where the app picks it
# up (src/app/inbox.ts). ZCode runs hooks inline and waits for them, so this does nothing else, and
# nothing at all unless the pet is running. It never blocks or fails a hook: it prints nothing and
# always exits 0 (exit 2 would deny the tool).
home="${ZCODE_PET_HOME:-$HOME/.zcode-pet}"
pid=$(cat "$home/alive" 2>/dev/null) || { cat >/dev/null; exit 0; }
if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
  name="$home/inbox/$(date +%s)-$$"
  { cat >"$name.tmp" && mv "$name.tmp" "$name.json"; } 2>/dev/null || rm -f "$name.tmp" 2>/dev/null
else
  cat >/dev/null
fi
exit 0
