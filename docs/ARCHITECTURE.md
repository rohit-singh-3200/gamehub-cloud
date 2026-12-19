# How GameHub Cloud works

[Back to GameHub Cloud](../README.md)

The Windows app loads a local HTML, CSS and JavaScript frontend in WebView2. Tauri commands connect the UI to Rust. SQLite holds the library under the current Windows profile. There is no GameHub account service or cloud save sync.

```mermaid
flowchart TD
    UI["Library and game details"] -->|Tauri commands| Rust["Rust backend"]
    Rust --> Scan["Game discovery"]
    Scan --> Stores["Launcher records"]
    Scan --> Disk["Local drive scan"]
    Rust --> DB[("SQLite library")]
    Rust --> Play["Launcher protocol or local executable"]
    Rust --> Online["Optional Steam and SteamGridDB requests"]
    Scan -->|Progress events| UI
```

## From scan to launch

1. [The frontend](../src/main.js) subscribes to progress events. [Discovery](../src-tauri/src/discovery.rs) guards against simultaneous scans and runs blocking work off the UI thread.
2. [Steam](../src-tauri/src/steam.rs), [Epic](../src-tauri/src/epic.rs) and [Ubisoft and GOG](../src-tauri/src/stores.rs) inspect installed records. A failure in one source can be reported while the remaining sources continue.
3. [Local discovery](../src-tauri/src/local.rs) proposes candidates for review. The pending scan generation ties the user's choices to the scan that produced them. Cancelling discards pending local results while retaining completed launcher imports.
4. [The database layer](../src-tauri/src/lib.rs) stores a unique launch target with a case-insensitive SQLite constraint. Two games can have the same display name. Renaming an entry leaves its launch target intact.
5. Play sends the selected row ID to Rust. The backend looks up its stored target. [Overview matching](../src-tauri/src/overview.rs) can associate a separate Steam metadata ID without changing the launch destination.

## Storage boundaries

| Data | Location and lifetime |
| --- | --- |
| Games, favourites, names, banners and metadata IDs | SQLite in the app profile, retained across launches |
| Overview and review responses | WebView local storage, reused for six hours with a saved-copy fallback on failure |
| Scan progress and pending candidates | Process memory, tied to the current session |
| Optional artwork key | [Rust lookup](../src-tauri/src/artwork.rs) checks a debug-only project .env, the environment and the profile artwork.env file |

The app identifier controls the profile directory. Changing it can make the library appear empty. Keep it stable across releases and test schema changes against an older copy before shipping.
