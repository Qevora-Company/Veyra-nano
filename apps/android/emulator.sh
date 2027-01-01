#!/usr/bin/env bash
# Starts the emulator named "veyra" and waits until Android is ready.
set -euo pipefail
export ANDROID_AVD_HOME="$HOME/.android/avd"
nohup "$ANDROID_HOME/emulator/emulator" -avd veyra -no-window -gpu swiftshader_indirect -no-snapshot -noaudio -no-boot-anim -memory 3072 > /tmp/emulator.txt 2>&1 &
adb="$ANDROID_HOME/platform-tools/adb"
emulator=$!
for i in $(seq 200); do
  kill -0 $emulator || { cat /tmp/emulator.txt; exit 1; }
  [ $((i % 30)) = 0 ] && { tail -8 /tmp/emulator.txt; $adb devices; }
  [ "$($adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break; sleep 2
done
tail -5 /tmp/emulator.txt; $adb shell getprop ro.build.version.release; $adb shell input keyevent 82
