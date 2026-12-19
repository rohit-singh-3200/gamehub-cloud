# GameHub Cloud • Windows

One **Scan for games** button checks Steam, Epic, Ubisoft Connect and GOG, then walks the local drive letters. **Add game** still lets you pick an executable manually. No game is launched during a scan.

## Use your existing Windows library

This is a separate Tauri 2 project based on the available GameHub local and Epic source updates. The frontend shell and build configuration have been recreated. Keep your previous project folder. Close both GameHub and the old dev server first.

Extract the archive into F:\project2026 so GameHub-One and gamehub-cloud are siblings. Run these commands from PowerShell.

```powershell
cd F:\project2026\GameHub-One
node .\use-library.cjs ..\gamehub-cloud --artwork
npm install
npm run dev
```

The setup reads the previous Tauri identifier, backs up the existing gamehub.sqlite3 if present and writes that identifier into this copy's configuration. Check the output if no previous database is found. The first launch adds a nullable provider column to the shared database as needed. Changes to the library are shared with the old installation. To try a separate library instead, skip the setup command and use a different identifier from your original project.

The optional `--artwork` flag reads only STEAMGRIDDB_API_KEY from the old .env and saves that single setting in plain text at `%LOCALAPPDATA%\<identifier>\artwork.env` for the current user. Existing artwork settings are left alone. Omit the flag to avoid copying a key. The app also accepts STEAMGRIDDB_API_KEY in the environment. Development builds additionally support the project .env created by `node setup-env.cjs`. Keep all key files private. No key belongs in the app binary or CI.

## Check a first scan

1. Select **Scan for games**. Each launcher runs independently, followed by fixed drives, removable media and RAM disks with Windows drive letters. Disconnected, optical and network drives are excluded. Progress shows the drive being read. Stop leaves completed launcher imports in place.
2. Review any proposed local executables. Edit the names or select an alternate executable where offered. Uncertain matches are unchecked. Select only trusted game files. You can skip local games and keep the launcher imports.
3. Select a title, mark it as a favourite and try Play. Check the correct launcher opens. Use Properties to rename a game or set a custom banner. Scan again and verify that favourites and custom artwork stay in place.
4. Check whether games on a second drive appear. Try Stop and verify you can run a subsequent scan. Remove a game to remove its library entry only. It can be rediscovered later.

The scanner skips links, protected or system folders and common build, cache and installer directories. It looks for game folders, common engine files, known titles and portable executables. There is a 1,500 candidate limit per drive. Local identification is heuristic. Use Add game for unrecognised titles. An HDD with many files may take several minutes.

Steam reads installed libraries. Epic reads .item manifests. Ubisoft reads registry records and opens Ubisoft Connect through the registered uplay protocol. GOG uses installed registry records and a supported local executable from its game info or registry. GOG titles with special arguments, custom working folders or missing records may require manual setup. Store clients and accounts are still required where the game requires them.

The library and saved artwork stay on this PC. Looking up game information and reviews sends titles or app IDs to Steam. Optional artwork lookups use SteamGridDB. No drive listing or executable paths are needed for those requests. Only newly added games enter the background queue. Selecting a game also loads its overview on demand.

## Build a single Windows application

Use the existing Node 24, Rust stable MSVC, Visual Studio C++ Build Tools and WebView2 development setup. Close the dev session before building. From the same folder run

```powershell
.\build-windows.cmd
```

This installs the Tauri CLI if necessary, runs the JavaScript and Rust tests, builds the release application without an installer and copies it to **dist\GameHub.exe**. The script reports the file size. Choose this one file for distribution. No Node, Rust, .env, separate artwork or JavaScript folder goes with it. Windows needs WebView2. The executable stores each user's SQLite database and settings separately under LocalAppData. It does not carry installed games, credentials, saved banners or game clients to another PC.

The optional command `npm run build:installer` creates a separate NSIS installer. The included Windows GitHub Actions workflow builds the executable on main, pull requests or manual runs. The installer is opt-in for manual runs. The workflow is included locally and has not been published or run.

## Verification

Node tests cover the UI with simulated Tauri calls, title matching, scan cancellation and duplicate prevention, artwork queues, the previous-library setup and asset checks. Rust fixtures cover SQLite, local and launcher discovery, and validation. Run the Windows build and the first-scan steps above to verify real drives and launchers. No signed or compiled Windows executable is included in this source archive.
