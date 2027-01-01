#!/bin/sh
# Builds the Qore part for Android phones: NDK=/path/to/ndk ./core.sh
# Qore needs 64 bits. 32-bit phones get an empty file instead, so Android still installs the app there,
# and it works without saved chats.
set -e
cd "$(dirname "$0")"
bin="$(ls -d "${NDK:-$ANDROID_NDK_LATEST_HOME}"/toolchains/llvm/prebuilt/*/bin)"
for abi in arm64-v8a:aarch64 x86_64:x86_64; do
  mkdir -p "core/${abi%%:*}"
  "$bin/${abi##*:}-linux-android26-clang" -include ../core/android.h -std=gnu11 -O2 -w -fno-math-errno -fno-trapping-math -ffp-contract=off \
    -s -Wl,-z,max-page-size=16384 -o "core/${abi%%:*}/libveyracore.so" ../core/veyra-core.c -lm
done
for abi in armeabi-v7a:armv7a-linux-androideabi26 x86:i686-linux-android26; do
  mkdir -p "core/${abi%%:*}"
  echo "int veyra_none;" | "$bin/${abi##*:}-clang" -shared -nostdlib -s -x c -o "core/${abi%%:*}/libveyranone.so" -
done
ls -l core/*/
