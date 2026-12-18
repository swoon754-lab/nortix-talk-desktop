# Nortix Talk+ Desktop

Electron desktop client for **Nortix Talk+** — an end-to-end encrypted messenger.

- **Protocol:** TLS/TCP to the Nortix relay with SPKI pinning (`src/config.json`), Double Ratchet for E2EE, NXENC001 (PBKDF2-HMAC-SHA256 + AES-256-GCM) for encrypted file sharing.
- **Platforms:** Windows 10/11 (x64), Windows 7/8 (x86+x64), Debian/Ubuntu (`.deb`), Arch Linux (`.pkg.tar.zst`).
- **License:** GPL-3.0-only (`LICENSE`).

## Build

```bash
npm ci
npx electron .                       # run in development
npx electron-builder --linux deb     # Linux .deb
npx electron-builder --win           # Windows installers (x64 / x86)
```

Packaging uses `electron-builder` with the custom `installer.nsi` and `afterPack.js` hooks.

## Layout

- `src/main.js` — Electron main process, IPC, single-instance lock
- `src/preload.js` — contextBridge API exposed to the renderer
- `src/config.json` — relay host/port and pinned server key (SPKI)
- `src/core/` — connection, Double Ratchet, sessions, store, file lock, LAN mesh, QR
- `src/renderer/` — UI, rich text, photo editor, i18n (26 languages + RTL)
- `installer.nsi`, `afterPack.js` — Windows/Linux packaging helpers

The Android clients and the relay server live in the sibling repositories:

- <https://github.com/swoon754-lab/nortix-talk-plus>
- <https://github.com/swoon754-lab/nortix-talk>
- <https://github.com/swoon754-lab/nortix-talk-server>
