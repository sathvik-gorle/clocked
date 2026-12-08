#!/bin/bash
# Runs the ClockedCore unit tests (Swift Testing).
#
# With only the Command Line Tools installed, Testing.framework lives outside
# the default search paths, so point the compiler and linker at it. With full
# Xcode installed, plain `swift test` works too.
#
# Optional: CLOCKED_MOCK_URL=http://127.0.0.1:54329 ./test.sh also runs the
# REST client against mock/mock_supabase.py.
set -euo pipefail
cd "$(dirname "$0")"

DEV="$(xcode-select -p)"
FW="$DEV/Library/Developer/Frameworks"
LIB="$DEV/Library/Developer/usr/lib"
FLAGS=()
if [ -d "$FW/Testing.framework" ]; then
  FLAGS=(-Xswiftc -F -Xswiftc "$FW" -Xlinker -F -Xlinker "$FW" -Xlinker -rpath -Xlinker "$FW" -Xlinker -rpath -Xlinker "$LIB")
fi
exec swift test "${FLAGS[@]}" "$@"
