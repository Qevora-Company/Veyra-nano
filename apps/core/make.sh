#!/bin/sh
# Turns main.qore into veyra-core.c, which every system's own C compiler then builds.
# Needs Qore 1.0.1: QOREC=/path/to/qorec ./make.sh
set -e
cd "$(dirname "$0")"
"${QOREC:-qorec}" main.qore --emit c > veyra-core.c.new
mv veyra-core.c.new veyra-core.c
