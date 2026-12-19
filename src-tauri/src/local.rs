use super::{error, is_exe, Db};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Manager;


// The webview can select rows from the last scan, never supply an executable path.
#[derive(Default)]
pub struct PendingScan(Mutex<Snapshot>);

#[derive(Default)]
struct Snapshot {
    generation: u64,
    paths: Vec<PathBuf>,
}

#[derive(Serialize, Default)]
pub struct ScanReport {
    generation: u64,
    paths: Vec<String>,
    review: Vec<usize>,
    existing: usize,
    skipped: usize,
    limited: bool,
    drives: Vec<String>,
}

#[derive(Deserialize)]
pub struct Pick {
    index: usize,
    name: String,
}

#[derive(Default, Serialize)]
pub struct ImportReport {
    added: Vec<i64>,
    skipped: usize,
}

#[cfg(windows)]
fn drive_roots() -> Result<Vec<PathBuf>, String> {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetDriveTypeW(root: *const u16) -> u32;
        fn GetLogicalDrives() -> u32;
    }
    // SAFETY: GetLogicalDrives has no arguments. GetDriveTypeW receives a terminated root.
    let mask = unsafe { GetLogicalDrives() };
    if mask == 0 { return Err(error(std::io::Error::last_os_error())); }
    let mut roots = Vec::new();
    for bit in 0u8..26 {
        if mask & (1_u32 << bit) == 0 { continue; }
        let letter = (b'A' + bit) as char;
        let root = [letter as u16, b':' as u16, b'\\' as u16, 0];
        // Local removable, fixed, or RAM disk. No mapped network or optical media.
        if matches!(unsafe { GetDriveTypeW(root.as_ptr()) }, 2 | 3 | 6) {
            roots.push(PathBuf::from(format!("{letter}:\\")));
        }
    }
    Ok(roots)
}
#[cfg(not(windows))]
fn drive_roots() -> Result<Vec<PathBuf>, String> { Err("Local drive discovery requires Windows.".into()) }

fn ignored_directory(name: &str) -> bool {
    matches!(name.to_ascii_lowercase().as_str(),
        "windows" | "windows.old" | "system volume information" | "$recycle.bin" | "$windows.~bt"
        | "windowsapps" | "winsxs" | "msocache" | "perflogs" | "recovery" | "boot"
        | "_commonredist" | "__installer" | "_redist" | "redist" | "redistributables" | "support"
        | "prerequisites" | "directx" | "engine" | "crashreporter" | "easyanticheat" | "battleye"
        | "node_modules" | ".git" | ".rustup" | ".cargo" | ".venv" | "target" | "cache"
        | "gpucache" | "code cache" | "temp" | "temporary internet files" | "package cache"
        | "packages" | "nvidia corporation" | "windows kits" | "microsoft visual studio")
}

fn redirected(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0 // FILE_ATTRIBUTE_REPARSE_POINT
    }
    #[cfg(not(windows))]
    { meta.is_symlink() }
}

fn display_path(path: &str) -> &str {
    path.strip_prefix(r"\\?\").unwrap_or(path)
}

pub(super) fn saved_paths(db: &Connection) -> Result<HashSet<String>, String> {
    let mut stmt = db.prepare("SELECT path FROM games WHERE path NOT LIKE 'steam://%' AND path NOT LIKE 'epic://%' AND path NOT LIKE 'uplay://%'")
        .map_err(error)?;
    let paths = stmt.query_map([], |row| {
        let path: String = row.get(0)?;
        Ok(display_path(&path).to_lowercase())
    }).map_err(error)?;
    paths.collect::<Result<_, _>>().map_err(error)
}

fn game_folder(name: &str) -> bool {
    matches!(name, "games" | "my games" | "pc games" | "game" | "gog games" | "epic games"
        | "xboxgames" | "ubisoft games" | "riot games" | "rockstar games" | "ea games"
        | "origin games" | "videogames" | "video games")
}
fn game_marker(file: &str) -> bool {
    matches!(file, "unityplayer.dll" | "steam_api64.dll" | "steam_api.dll" | "galaxy64.dll"
        | "galaxy.dll" | "uplay_r1_loader64.dll" | "uplay_r1_loader.dll" | "upc_r2_loader64.dll"
        | "eossdk-win64-shipping.dll" | "gameinfo.txt" | "unrealengine.dll" | "steam_appid.txt"
        | "goggame.dll" | "fmodstudio.dll" | "xnaframework.dll")
        || file.ends_with(".uproject") || file.ends_with(".pck")
        || (file.starts_with("goggame-") && file.ends_with(".info"))
}
// Loose matches outside game folders are always unchecked in the review.
fn portable_match(folder: &Path, exe: &str) -> bool {
    if folder.ancestors().any(|p| p.file_name().is_some_and(|name|
        ["Program Files", "Program Files (x86)", "AppData", "ProgramData", "Common Files"]
            .iter().any(|s| name.eq_ignore_ascii_case(*s)))) { return false; }
    let Some(name) = folder.file_name().and_then(|s| s.to_str()) else { return false };
    let compact = |s: &str| s.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    let stem = compact(exe.trim_end_matches(".exe"));
    stem.len() >= 4 && stem == compact(name)
}
fn likely_game(name: &str) -> bool {
    let s = name.trim_end_matches(".exe");
    matches!(s, "acvalhalla" | "acodyssey" | "acorigins" | "farcry4" | "gta5"
        | "gta5_enhanced" | "gta5_legacy" | "rdr2" | "cyberpunk2077" | "ghostoftsushima")
        || s.ends_with("-win64-shipping") || s.ends_with("-win32-shipping")
}

fn discover(
    roots: Vec<PathBuf>, existing: &HashSet<String>, stores: &HashSet<PathBuf>,
    mut progress: impl FnMut(&Path, usize) -> bool,
) -> (ScanReport, Vec<PathBuf>) {
    let mut report = ScanReport::default();
    let mut candidates = Vec::new();
    let mut seen = HashSet::new();
    let mut seen_roots = HashSet::new();
    // Depth-first traversal keeps memory proportional to the current branch.
    for root in roots {
        if !progress(&root, 0) { break; }
        let Ok(canonical) = root.canonicalize() else { report.skipped += 1; continue };
        if !seen_roots.insert(canonical.clone()) || super::epic::inside_install(&canonical, stores) { continue; }
        let mut stack = vec![(canonical.clone(), false)];
        let mut inspected = 0usize;
        let mut first = true;
        let start = candidates.len();
        while let Some((dir, in_games)) = stack.pop() {
            let Ok(entries) = fs::read_dir(&dir) else { report.skipped += 1; continue };
            if first {
                report.drives.push(root.to_string_lossy().to_string());
                first = false;
            }
            let mut files = Vec::new();
            let mut marked = in_games;
            for item in entries {
                inspected += 1;
                if inspected % 512 == 0 && !progress(&root, inspected) { return (report, candidates); }
                let Ok(item) = item else { report.skipped += 1; continue };
                let Ok(kind) = item.file_type() else { report.skipped += 1; continue };
                if kind.is_symlink() { continue; }
                let name = item.file_name().to_string_lossy().to_ascii_lowercase();
                if kind.is_dir() {
                    if ignored_directory(&name) || !item.metadata().is_ok_and(|m| !redirected(&m)) { continue; }
                    if name.ends_with("_data") || name == "gamedata" { marked = true; }
                    if !stores.is_empty() && stores.contains(&super::epic::path_key(&item.path())) { continue; }
                    stack.push((item.path(), in_games || game_folder(&name)));
                } else if kind.is_file() {
                    if game_marker(&name) { marked = true; }
                    if name.ends_with(".exe") && item.metadata().is_ok_and(|m| !redirected(&m)) {
                        files.push((item.path(), name));
                    }
                }
            }
            for (path, name) in files {
                let weak = !marked && !likely_game(&name);
                if weak && !portable_match(dir.strip_prefix(&canonical).unwrap_or(&dir), &name) { continue; }
                let Some(raw) = path.to_str() else { report.skipped += 1; continue };
                let display = display_path(raw);
                let key = display.to_lowercase();
                if !seen.insert(key.clone()) { continue; }
                if existing.contains(&key) { report.existing += 1; continue; }
                // Bound the review UI per volume. Keep checking the remaining drives.
                if candidates.len() - start >= 1500 { report.limited = true; break; }
                if weak { report.review.push(report.paths.len()); }
                report.paths.push(display.to_owned());
                candidates.push(path);
            }
            if candidates.len() - start >= 1500 && !stack.is_empty() { report.limited = true; break; }
        }
    }
    (report, candidates)
}

pub fn scan(app: &tauri::AppHandle, stores: &HashSet<PathBuf>, state: &super::discovery::ScanState)
    -> Result<ScanReport, String> {
    use tauri::Emitter;
    let existing = {
        let db = app.state::<Db>();
        let conn = db.lock().map_err(error)?;
        saved_paths(&conn)?
    };
    let mut last = std::time::Instant::now();
    let (mut report, paths) = discover(drive_roots()?, &existing, stores, |drive, inspected| {
        if state.cancelled() { return false; }
        if inspected == 0 || last.elapsed().as_millis() >= 300 {
            let _ = app.emit("scan-progress", format!("Checking {}  ·  {} entries", drive.display(), inspected));
            last = std::time::Instant::now();
        }
        true
    });
    let pending = app.state::<PendingScan>();
    let mut snapshot = pending.inner().0.lock().map_err(error)?;
    snapshot.generation += 1;
    snapshot.paths = if state.cancelled() { Vec::new() } else { paths };
    report.generation = snapshot.generation;
    Ok(report)
}

fn import(db: &mut Connection, snapshot: &Snapshot, picks: Vec<Pick>) -> Result<ImportReport, String> {
    let tx = db.transaction().map_err(error)?;
    let mut report = ImportReport::default();
    let mut existing = saved_paths(&tx)?;
    for pick in picks {
        let path = snapshot.paths.get(pick.index).ok_or("Invalid scan result.")?;
        let name = pick.name.trim();
        if name.is_empty() || name.chars().count() > 120 || name.contains(['/', '\\']) {
            return Err("Enter a game title with 1 to 120 characters.".into());
        }
        let raw = path.to_str().ok_or("Invalid game path.")?;
        if !existing.insert(display_path(raw).to_lowercase()) || !is_exe(path)
            || path.canonicalize().as_deref().ok() != Some(path.as_path())
        {
            report.skipped += 1;
            continue;
        }
        let count = tx.execute(
            "INSERT INTO games(name,path) VALUES (?1,?2) ON CONFLICT(path) DO NOTHING",
            params![name, raw],
        ).map_err(error)?;
        if count == 1 {
            report.added.push(tx.last_insert_rowid());
        } else {
            report.skipped += 1;
        }
    }
    tx.commit().map_err(error)?;
    Ok(report)
}

#[tauri::command]
pub async fn import_local(app: tauri::AppHandle, generation: u64, picks: Vec<Pick>) -> Result<ImportReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<PendingScan>();
        let mut snapshot = state.inner().0.lock().map_err(error)?;
        if snapshot.generation != generation || picks.len() > snapshot.paths.len() {
            return Err("The scan has changed. Scan again.".to_string());
        }
        let db = app.state::<Db>();
        let mut conn = db.lock().map_err(error)?;
        let result = import(&mut conn, &snapshot, picks)?;
        snapshot.paths.clear();
        Ok(result)
    }).await.map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multiple_volumes_unusual_folders_and_game_markers() {
        let tmp = std::env::temp_dir().join(format!("gh-volumes-{}", std::process::id()));
        let roots = vec![tmp.join("First"),tmp.join("Second")];
        for root in &roots { fs::create_dir_all(root).unwrap(); }
        let title = roots[0].join("Archive").join("Quiet Lake");
        fs::create_dir_all(&title).unwrap();
        fs::write(title.join("QuietLake.exe"), b"test").unwrap();
        fs::write(roots[1].join("Example.exe"), b"test").unwrap();
        fs::write(roots[1].join("steam_api64.dll"), b"test").unwrap();
        let (report, paths) = discover(roots, &HashSet::new(), &HashSet::new(), |_,_| true);
        assert_eq!(report.drives.len(), 2);
        assert_eq!(paths.len(), 2);
        assert_eq!(report.review, vec![0]);
        fs::remove_dir_all(tmp).unwrap();
    }

    #[test]
    fn local_scan_and_rescan_skip_existing_games() {
        let root = std::env::temp_dir().join(format!("gamehub-scan-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let root = root.canonicalize().unwrap();
        fs::create_dir_all(root.join("Title").join("bin")).unwrap();
        fs::create_dir(root.join("steamapps")).unwrap();
        fs::create_dir(root.join("_redist")).unwrap();
        let file = root.join("Title").join("bin").join("Title.EXE");
        fs::write(&file, b"test").unwrap();
        fs::write(root.join("Title").join("bin").join("UnityPlayer.dll"), b"").unwrap();
        fs::write(root.join("utility.exe"), b"").unwrap();
        fs::write(root.join("steamapps").join("Steam.exe"), b"test").unwrap();
        fs::write(root.join("_redist").join("Installer.exe"), b"test").unwrap();
        let mut db = Connection::open_in_memory().unwrap();
        crate::init(&db).unwrap();
        let roots = vec![root.clone(), root.join("Title")];
        let epic_dirs = HashSet::from([crate::epic::path_key(&root.join("Title"))]);
        assert!(discover(roots.clone(), &HashSet::new(), &epic_dirs, |_,_| true).1.is_empty());
        let (report, paths) = discover(roots.clone(), &HashSet::new(), &HashSet::new(), |_,_| true);
        assert_eq!(report.paths.len(), 1);
        assert_eq!(paths, vec![file.clone()]);
        let snapshot = Snapshot { generation: 1, paths };
        let pick = || Pick { index: 0, name: "Local title".into() };
        let invalid = Pick { index: 2, name: "Missing".into() };
        assert!(import(&mut db, &snapshot, vec![pick(), invalid]).is_err());
        assert!(crate::list(&db).unwrap().is_empty());
        assert_eq!(import(&mut db, &snapshot, vec![pick()]).unwrap().added.len(), 1);
        db.execute("UPDATE games SET name='Custom',favourite=1,banner='mine'", []).unwrap();
        assert!(import(&mut db, &snapshot, vec![pick()]).unwrap().added.is_empty());
        let (again, _) = discover(roots, &saved_paths(&db).unwrap(), &HashSet::new(), |_,_| true);
        assert!(again.paths.is_empty());
        assert_eq!(again.existing, 1);
        let saved = crate::list(&db).unwrap();
        assert!(saved[0].favourite);
        assert_eq!(saved[0].name, "Custom");
        fs::remove_dir_all(root).unwrap();
    }
}
