# Veyra apps

The live site (`https://qevora-veyra.boykamel8989.workers.dev/chat`) in its own window, with an opening animation. New site features show up without a new app.

| Folder | What it is |
| --- | --- |
| `shared/` | The opening animation, used by both apps |
| `desktop/` | Windows, Mac and Linux app (Electron) |
| `android/` | Android 8 and newer (WebView, Java) |

## Build

- Desktop: `cd desktop && npm ci && node node_modules/electron/install.js && npm run dist`. Each system builds its own package. `npm start` runs it without packaging.
- Android: `cd android && ./gradlew assembleDebug`. A release needs `VEYRA_KEYSTORE` and `VEYRA_KEYSTORE_PASSWORD`; the key is not in this repository, and every update must use the same one.

The "Veyra apps" workflow builds every package, installs it on Windows, macOS, Ubuntu and Android emulators, opens it and saves pictures. `Veyra --self-test=DIR` is what it runs on desktop, `android/smoke.py` on Android.

## Sign-in

Google refuses sign-in inside app windows, so Google and GitHub sign-in open the normal browser:

1. The app makes a random verifier and opens `/app/signin?challenge=<SHA-256 of it>`.
2. After sign-in, the page's button opens `veyra://signin?code=<one-time code>`.
3. The app posts the code and verifier to `/api/app/session`, which sets the normal session cookie.

Another app that catches the code can't use it without the verifier. Email sign-in runs inside the app.

## Not signed yet

The Windows and Mac packages have no paid developer certificate, so both systems warn on first open.
