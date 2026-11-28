# Immich Desktop for Windows (unofficial)

A small Windows app that shows the web interface of your self-hosted
[Immich](https://github.com/immich-app/immich) server in its own window.
Built with Rust, Tauri 2 and Microsoft Edge WebView2.

> **This project was coded with the help of AI (Claude by Anthropic).**

> **Not affiliated with Immich.** This is a private, unofficial project. It is not
> developed, reviewed or supported by the Immich team. The Immich name and logo belong
> to the [Immich project](https://github.com/immich-app/immich).

## Features

- The Immich web UI in a dedicated window, without address bar or tabs. It opens maximized.
- The UI always comes from your server, so it stays as current as your server.
- Login is remembered. OAuth / OpenID Connect login (for example Authelia) happens inside
  the app window.
- Links to other websites open in your default browser.
- Downloads (single files and ZIP) and uploads, including drag and drop.
- Right-click menu on photos with **Delete** (see below).
- Tray icon (open, settings, quit), optional start with Windows, single instance.
- Settings window with URL check and connection test, in German or English.

This app does **not** sync folders.

### Right-click delete

Right-click a thumbnail in the timeline, an album or the search results and choose
**Delete**. The photo goes to the **trash**, it is not deleted permanently. If the photo is
part of a selection, the whole selection is moved to the trash.

The menu is intentionally missing in the trash and the locked folder, because deleting is
permanent there, and when the server has the trash disabled.

## Install

Requirements: 64-bit Windows 11 (Windows 10 should work but is untested) and an Immich
server you can reach. WebView2 is already part of Windows 11; if it is missing, the
installer downloads it.

1. Download `Immich_<version>_x64-setup.exe` from
   [Releases](https://github.com/teamnils/immich-desktop/releases).
2. Run it. It installs for the current user only and needs no administrator rights.
   The installer contains German and English and picks one based on your Windows language.

The installer is **not code-signed**. Windows SmartScreen may show "Windows protected your
PC". If you trust the file, choose **More info → Run anyway**. The release notes contain
the SHA-256 checksum; compare it with `Get-FileHash <file>` in PowerShell.

## First start

1. A settings window asks for the **server address**, for example
   `https://photos.example.com`. Use **Test connection** (*Verbindung testen*) to check it.
2. **Login server (optional):** leave it empty. The app asks your Immich server where its
   OAuth login lives. Fill it in only if that detection does not work.
3. Choose whether the app should start with Windows (it then starts in the tray).
4. Click **Save** (*Speichern*). The main window opens; log in as you would in a browser.

Closing the window (X) hides the app in the tray. Use **Quit** in the tray menu to exit.
You can change the settings later via the tray menu.

## Update

Download the newer installer and run it over the existing installation. Settings and login
are kept. There is no automatic app updater.

## Uninstall

**Option 1:** Windows Settings → Apps → Installed apps → *Immich* → Uninstall.

**Option 2:** run `Immich-Deinstallieren.bat`. It quits the app, uninstalls it silently,
removes the autostart entry and then asks whether the app data should be deleted too.
Its messages are in German: answer **J** (yes, delete) or **N** (no, keep).

To get the script, clone this repository or use **Code → Download ZIP**. Do not download
the single file via "Raw": it then has Unix line endings and may not run correctly.

App data (settings, login and WebView data) is stored in:

- `%APPDATA%\de.teamnils.immichapp`
- `%LOCALAPPDATA%\de.teamnils.immichapp`

## Build from source

You need [Rust](https://rustup.rs/), [Node.js](https://nodejs.org/) and the Visual Studio
Build Tools with the C++ workload and a Windows SDK.

```powershell
git clone https://github.com/teamnils/immich-desktop.git
cd immich-desktop
npm install
npm test         # page scripts, build script and core logic
npm run build    # installer in src-tauri\target\release\bundle\nsis\
```

Build with `npm run build`, not with `tauri build` directly: `scripts/build.mjs` keeps
local paths (and with them your Windows user name) out of the executable, and fails if the
name still shows up.

For a new version, raise the number in `src-tauri/tauri.conf.json`,
`src-tauri/Cargo.toml` and `package.json`.

| Path | Content |
|---|---|
| `src-tauri/src` | Window, tray, settings commands, injected page scripts (`downloads.js`, `contextmenu.js`) |
| `src-tauri/core` | URL validation, navigation policy, settings file, server check |
| `ui` | Settings window |
| `scripts` | Release build |
| `tests` | Tests. `tests/e2e` drives the right-click menu in the running app and needs prepared test images (see the file header) |

The Immich page gets no access to native app functions.

## Known limitations

- **Unsigned installer**, see the SmartScreen note above.
- Developed and tested on Windows 11 with Immich **3.4.2**.
- The right-click menu and the ZIP download rely on the structure of the Immich web UI. A
  future Immich update can break them. If the menu cannot recognise a photo, the normal
  context menu appears.
- In albums and search results: if you right-click a photo that is *not* selected while
  other photos are selected, only that photo is moved to the trash, but the page reloads
  and the selection is lost.
- Immich must run at the root of its address (for example `https://photos.example.com`),
  not in a sub-path.
- Only the Immich server and one login server stay inside the app. An identity provider
  that redirects to further domains would open them in your browser.
- Window sizing was checked at 100 % and 125 % display scaling, not fully at 150 %.
- The tray menu follows the Windows language (German or English). The uninstall script is
  German only.

## License

The code is licensed under the [MIT License](LICENSE).

The license does not cover the Immich name and logo (including the app icon), which belong
to the [Immich project](https://github.com/immich-app/immich).
