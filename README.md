<p align="center"><img src="src/gamehub.png" width="68" alt=""></p>
<h1 align="center">GameHub Cloud</h1>
<p align="center"><strong>An offline-first PC game launcher and library manager for Windows.</strong></p>
<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#find-your-games">Game discovery</a> ·
  <a href="#how-it-works">Architecture</a> ·
  <a href="#test-and-build">Build &amp; test</a> ·
  <a href="#licence-and-commercial-use">Licence</a>
</p>

![GameHub Cloud artwork showing a traveller overlooking a mountain valley and a suspended ring](src/horizon.webp)

<p align="center">
  <a href="https://github.com/rohit-singh-3200/gamehub-cloud/actions/workflows/windows.yml"><img alt="Windows build and tests" src="https://github.com/rohit-singh-3200/gamehub-cloud/actions/workflows/windows.yml/badge.svg?branch=main"></a>
  <br><sub>Windows x64 &nbsp; · &nbsp; Tauri 2 &nbsp; · &nbsp; Rust &nbsp; · &nbsp; SQLite &nbsp; · &nbsp; Vanilla JavaScript</sub>
</p>

Bring **Steam, Epic Games, Ubisoft Connect, GOG and local Windows games** into a single desktop library. Search for a title, pin it to **Favourites** and press **Play**. GameHub remembers which launcher or executable to open. You can rename games, choose custom banners and browse the library offline without creating a GameHub account.

| What you want to do | Where to start |
| --- | --- |
| Find games across multiple drives | **Scan for games** detects launcher installations and suggests local executables. |
| Find a favourite quickly | Search by title, filter by provider or sort alphabetically. |
| Check whether a game suits your PC | **Overview** shows Steam descriptions, system requirements and player reviews when a match is available. |
| Personalise a game | **Properties** lets you rename it, search SteamGridDB for artwork or upload your own banner. |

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

### How automatic game detection works

```mermaid
flowchart TD
    A["Scan for games"] --> B["Read launcher records"]
    B --> C["Save new launcher entries"]
    C --> D["Search eligible local drives"]
    D --> E{"Local candidates?"}
    E -->|Yes| F["Review names and executables"]
    F --> G["Import selected games"]
    G --> H["Reload library"]
    E -->|No| H
```

The scanner considers fixed drives, removable drives and RAM disks with Windows drive letters. It skips mapped network drives, optical media and common system or installer folders. Each drive has a limit of 1,500 candidates. **A suggested file is a guess.** Review its location before importing and only run executables you trust.

## How it works

Tauri 2 hosts the HTML, CSS and vanilla JavaScript interface in **Microsoft Edge WebView2**. The frontend invokes Rust commands through Tauri IPC. Rust handles Windows APIs, file discovery, SQLite transactions and process launching.

```mermaid
sequenceDiagram
    participant UI as Game library
    participant R as Rust backend
    participant DB as SQLite
    participant W as Windows
    UI->>R: Play selected game by row ID
    R->>DB: Read stored launch target
    DB-->>R: Protocol ID or executable path
    alt Steam, Epic or Ubisoft
        R->>W: Open the registered launcher protocol
    else GOG or local executable
        R->>R: Check the file and resolved path
        R->>W: Start the game if valid
    end
    R-->>UI: Return launch status
```

**Why keep two IDs?** A local game might use Steam for its description while launching directly from disk. GameHub stores the metadata match separately from the launch target. Changing the display name or matching a Steam page leaves the executable path intact.

| Engineering area | Implementation |
| --- | --- |
| Desktop UI and event handling | [HTML](src/index.html), [CSS](src/library.css) and [JavaScript](src/main.js) |
| Background scanning, progress and cancellation | [Rust discovery coordinator](src-tauri/src/discovery.rs) and [local candidate review](src-tauri/src/local.rs) |
| Store integrations | [Steam](src-tauri/src/steam.rs), [Epic manifests](src-tauri/src/epic.rs), [Windows registry and GOG](src-tauri/src/stores.rs) |
| Persistent storage and native launch | [SQLite via rusqlite and Windows process handling](src-tauri/src/lib.rs) |
| Game metadata and artwork | [Steam lookups](src-tauri/src/overview.rs) and [SteamGridDB client](src-tauri/src/artwork.rs) |
| Continuous integration and packaging | [GitHub Actions](.github/workflows/windows.yml), [Tauri and NSIS](src-tauri/tauri.conf.json) |

[Explore the architecture and data flow](docs/ARCHITECTURE.md)

## What stays on your PC?

**The library is local.** GameHub Cloud does not sync game saves or library entries between devices. You can browse installed titles offline. Launch requirements depend on the game and its store.

GameHub stores the library, favourites and saved banners in SQLite. The default database is
`%LOCALAPPDATA%\com.rohitsingh.gamehub-cloud\gamehub.sqlite3`.
Close the app before copying its data folder for backup. Development and packaged builds with the same identifier share a library.

Steam lookups can send game titles or app IDs to retrieve details and reviews. Optional SteamGridDB requests use a title or ID to find artwork. You can also upload a banner from disk. The WebView reuses cached game details and reviews for six hours and can fall back to saved responses when a request fails.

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

### Continuous integration

Pull requests and pushes to `main` run the Node.js tests on Linux, then repeat them on Windows, run the Rust tests and build the Windows executable. Maintainers can select **Actions → GameHub Windows → Run workflow → Upload the EXE and NSIS installer** to package both files. Build artifacts expire after seven days. Publishing a release is a separate step.

### Verify a packaged Windows build

1. From the [Windows workflow](.github/workflows/windows.yml), check that both test jobs passed for the commit you intend to package.
2. For an installer, run the manual workflow with installer output enabled. Download the artifacts from that same run and extract them to an empty directory.
3. On a Windows test account, add one trusted local game, mark it as a favourite and restart the app. Confirm that the entry and favourite persist. Test launching the game separately from fetching its artwork.
4. If the standalone executable works but installation fails, record the Windows version, installer filename and failing step. Follow the [release checklist](docs/RELEASE.md) before distribution.

## Licence and commercial use

GameHub Cloud is a source-available project by [Rohit Kumar Pramod Singh](https://github.com/rohit-singh-3200).

| Use | Permission under the [GameHub Cloud Personal Use Licence 1.0](LICENSE) |
| --- | --- |
| Clone, study, build and run on your own devices | Allowed for personal, non-commercial use |
| Modify privately or keep a backup | Allowed with the licence notice retained |
| Share the official repository link | Allowed |
| Sell, sublicense, redistribute builds or use commercially | Separate written permission required |

Contact [Rohit on GitHub](https://github.com/rohit-singh-3200) for commercial enquiries. The full licence governs use and preserves applicable law and hosting platform rights. See [third-party components and licensing](docs/THIRD_PARTY.md) for dependencies, artwork and external services.

[Report a bug](https://github.com/rohit-singh-3200/gamehub-cloud/issues/new/choose) · [Feedback guidelines](CONTRIBUTING.md) · [Security reporting](SECURITY.md)
