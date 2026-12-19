<p align="center"><img src="src/gamehub.png" width="68" alt=""></p>
<h1 align="center">GameHub Cloud</h1>
<p align="center"><strong>One Windows library for games installed across four launchers and your local drives.</strong></p>
<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#find-your-games">Game discovery</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/TESTING.md">Testing</a> ·
  <a href="LICENSE">Licence</a>
</p>

![GameHub Cloud artwork showing a traveller overlooking a mountain valley and a suspended ring](src/horizon.webp)

<p align="center">
  <a href="https://github.com/rohit-singh-3200/gamehub-cloud/actions/workflows/windows.yml"><img alt="Windows build and tests" src="https://github.com/rohit-singh-3200/gamehub-cloud/actions/workflows/windows.yml/badge.svg?branch=main"></a>
  <br><sub>Windows x64 &nbsp; · &nbsp; Tauri 2 &nbsp; · &nbsp; Rust &nbsp; · &nbsp; SQLite &nbsp; · &nbsp; Vanilla JavaScript</sub>
</p>

Search for a title, pin it to **Favourites** and press **Play**. GameHub remembers which launcher or executable to open. You can rename games, choose custom banners and browse the library offline without creating a GameHub account.

## Quick start

**Have a packaged build?** Run the Windows installer or open `GameHub.exe` from a trusted build. The app needs Microsoft Edge WebView2. Development tools are only needed to build from source.

**Building from source?** Use Windows 10 or 11 with [Git](https://git-scm.com/downloads/win), [Node.js 24](https://nodejs.org/), [Rust stable MSVC](https://rustup.rs/) and the [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/). Install the **Desktop development with C++** workload and a Windows SDK in Visual Studio Build Tools. Open a fresh PowerShell window.

```powershell
git clone https://github.com/rohit-singh-3200/gamehub-cloud.git
Set-Location gamehub-cloud
npm ci
npm run dev
```

The first build downloads dependencies and compiles Rust. No API key is required. To try it without a full scan, choose **Add game**, select a trusted executable and click the star. Reopen the app to see your saved favourite.

## Find your games

**Scan for games** checks the launchers first, then eligible drives. **Refresh** reloads entries already saved in SQLite.

| Source | Discovery | What to expect |
| --- | --- | --- |
| Steam | Installed Steam libraries | Play opens Steam with the game's app ID. |
| Epic Games | Local installation manifests | Play hands off to the Epic Games Launcher. |
| Ubisoft Connect | Windows registry | Play uses the registered Ubisoft protocol. |
| GOG | Registry and game information files | GameHub looks for a supported local executable. |
| Local drives | Folder and executable hints | Review the suggestions and select trusted files to import. |

A scan does not launch games. Stopping a scan keeps completed launcher imports. A game missed by the scanner can be added manually. Individual titles may still require a store account, client or internet connection.

**Properties → Remove from library** removes the entry and leaves the game installed. A later scan can find it again.

## What stays on your PC?

GameHub stores the library, favourites and saved banners in SQLite. The default database is
`%LOCALAPPDATA%\com.rohitsingh.gamehub-cloud\gamehub.sqlite3`.
Close the app before copying its data folder for backup. Development and packaged builds with the same identifier share a library.

Steam lookups can send game titles or app IDs to retrieve details and reviews. Optional SteamGridDB requests use a title or ID to find artwork. You can also upload a banner from disk.

<details>
<summary>Configure optional artwork or troubleshoot a first build</summary>

- **Artwork** — Run `node setup-env.cjs` for development. For a packaged build, set your own `STEAMGRIDDB_API_KEY` environment variable before launching. Keep credentials out of commits, screenshots and binaries.
- **Missing link.exe** — Verify the MSVC C++ tools and Windows SDK are installed, then reopen PowerShell.
- **Empty library after switching builds** — Check the identifier in `src-tauri/tauri.conf.json` before scanning again. An older build may have stored its data in a different profile.
- **A title opens the wrong overview** — Game metadata matching is separate from launching. Check the saved game name and use a more specific title.

</details>

## Test and build

| From the repository root | Result |
| --- | --- |
| `npm test` | Frontend, discovery and packaging checks |
| `npm run test:rust -- --locked` | Native checks including in-memory SQLite migrations |
| `npm run build:exe` | Standalone app at `dist\GameHub.exe` |
| `npm run build:installer` | NSIS setup file in `src-tauri\target\release\bundle\nsis` |

Close the development session before building. See the [Windows test matrix](docs/TESTING.md) and [release checklist](docs/RELEASE.md).

## Project and licence

Created by [Rohit Kumar Pramod Singh](https://github.com/rohit-singh-3200). GameHub Cloud is source-available for personal use and private modification. Commercial use and redistribution require separate written permission. See the [personal use licence](LICENSE).

[Report a bug](https://github.com/rohit-singh-3200/gamehub-cloud/issues/new/choose) · [Feedback guidelines](CONTRIBUTING.md) · [Security reporting](SECURITY.md)
