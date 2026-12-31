#!/bin/bash
# Builds with the pretend addresses, then puts your own src/config.js back.
cd "$(dirname "$0")/.." && cp src/config.js /tmp/config.keep && sed -i -E "s#(SUPABASE_URL = )'[^']*'#\1'http://localhost:4100'#;s#(SUPABASE_KEY = )'[^']*'#\1'pub'#" src/config.js && npx vite build >/tmp/build.log 2>&1; R=$?; cp /tmp/config.keep src/config.js; [ $R = 0 ] || { cat /tmp/build.log; exit 1; }
mkdir -p /tmp/shots; bash tests/up.sh && timeout 110 node tests/screens.mjs
[ $? = 0 ] || exit 1
bash tests/up.sh && timeout 110 node tests/screens-stores.mjs
