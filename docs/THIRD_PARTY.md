# Third-party components and licensing

[GameHub Cloud](../README.md) · [Project licence](../LICENSE) · [Release checklist](RELEASE.md)

The GameHub Cloud licence covers original project material. Dependency authors, service providers and artwork owners retain their own rights. This inventory is a starting point for release review. A distributor must assemble the notices required for the exact build.

## Direct Rust dependencies

The links identify the upstream packages for the Windows build. Review each package's licence expression and accompanying licence files. Recheck versions after updating [Cargo.lock](../src-tauri/Cargo.lock).

| Crate and upstream terms | Locked version |
| --- | --- |
| [reqwest](https://crates.io/crates/reqwest/0.12.28) | 0.12.28 |
| [rusqlite](https://crates.io/crates/rusqlite/0.44.0) | 0.44.0 |
| [serde](https://crates.io/crates/serde/1.0.230) | 1.0.230 |
| [serde_json](https://crates.io/crates/serde_json/1.0.157) | 1.0.157 |
| [steamlocate](https://crates.io/crates/steamlocate/2.1.1) | 2.1.1 |
| [tauri](https://crates.io/crates/tauri/2.13.1) | 2.13.1 |
| [tauri-build](https://crates.io/crates/tauri-build/2.8.1) | 2.8.1 |
| [tauri-plugin-dialog](https://crates.io/crates/tauri-plugin-dialog/2.9.0) | 2.9.0 |
| [tauri-plugin-opener](https://crates.io/crates/tauri-plugin-opener/2.7.3) | 2.7.3 |
| [windows-sys](https://crates.io/crates/windows-sys/0.61.2) | 0.61.2 |
| [winreg](https://crates.io/crates/winreg/0.56.0) | 0.56.0 |

## Tooling and bundled components

- The [npm lockfile](../package-lock.json) lists the Tauri CLI under `Apache-2.0 OR MIT`. The CLI runs during development and packaging.
- The [Rust manifest](../src-tauri/Cargo.toml) enables bundled SQLite through rusqlite. Include native libraries, transitive dependencies, WebView2 distribution choices and the NSIS installer in release review.
- To inspect the dependency graph from Windows PowerShell, run the following from the repository root.

```powershell
cargo tree --manifest-path src-tauri/Cargo.toml --locked --target x86_64-pc-windows-msvc
npm ls --all
```

## Services, brands and artwork

Steam, Epic Games, Ubisoft Connect and GOG are referenced to describe compatibility. GameHub Cloud is an independent project. A user's licence to a game is separate from permission to use the launcher.

Review provider terms for Steam metadata, reviews and SteamGridDB artwork before distributing a build. API access alone does not establish distribution rights for individual assets. Keep records for the app icon, background, screenshots and any bundled imagery. Use owned or cleared assets for promotional materials.
