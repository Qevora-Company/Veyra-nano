# Veyra apps

Veyra for Windows, Mac, Linux and Android. Each app has its own screens and talks to the same server and account as the website.

| Folder | What it is |
|---|---|
| `ui/` | The screens, the same on every system. `kit/` holds copies of the website's answer parts (code, pictures, 3D, video, diagrams, voice); `node ui/sync.js <site public folder>` updates them. |
| `core/` | The part written in Qore: it saves chats on the device and searches inside them. `core/make.sh` turns `main.qore` into `veyra-core.c`, which each system's C compiler builds. It never uses the network. |
| `desktop/` | The window for Windows, Mac and Linux (Electron). |
| `android/` | The Android app. |
| `downloads/` | The download address. |

What is not Qore: the windows and screens, because Qore cannot draw them yet, and Veyra's answers, which come from the server.

## Try it

```
cd desktop && npm ci && npm start                 # the real server
node ../ui/mock.js 4199                           # or a stand-in server with made-up chats
VEYRA_TEST_SITE=http://127.0.0.1:4199 npm start
```

Android: `cd android && NDK=/path/to/ndk ./core.sh && ./gradlew assembleRelease`

Updates on Android must be signed with the same key every time. Give it in `VEYRA_KEYSTORE` and `VEYRA_KEYSTORE_PASSWORD`; it is not in this repository.

## Checks

The "Veyra apps" workflow builds every app, uses every screen against the stand-in server, then installs the real package on Windows, Mac, Linux and three Android versions and opens it.
