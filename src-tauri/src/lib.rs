mod overview;
mod steam;
mod artwork;
mod local;
mod epic;
mod stores;
mod discovery;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::{path::{Path, PathBuf}, process::Command, sync::Mutex};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

type Db = Mutex<Connection>;

#[derive(Serialize)]
struct Game {
    id: i64,
    name: String,
    favourite: bool,
    steam: bool,
    epic: bool,
    provider: String,
    steam_id: Option<u32>,
    metadata_id: Option<u32>,
}

fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS games (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            path TEXT NOT NULL UNIQUE COLLATE NOCASE,
            favourite INTEGER NOT NULL DEFAULT 0,
            banner TEXT,
            added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );"
    )?;
    if !db.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('games') WHERE name='metadata_id')", [], |r| r.get::<_,bool>(0))? {
        db.execute_batch("ALTER TABLE games ADD COLUMN metadata_id INTEGER")?;
    }
    if !db.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('games') WHERE name='provider')", [], |r| r.get::<_,bool>(0))? {
        db.execute_batch("ALTER TABLE games ADD COLUMN provider TEXT")?;
    }
    Ok(())
}

fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn list(db: &Connection) -> rusqlite::Result<Vec<Game>> {
    let mut stmt = db.prepare("SELECT id,name,favourite,path,metadata_id,provider FROM games ORDER BY id")?;
    let rows = stmt.query_map([], |r| {
        let path: String = r.get(3)?;
        let steam = path.strip_prefix("steam://rungameid/");
        Ok(Game {
            id: r.get(0)?,
            name: r.get(1)?,
            favourite: r.get(2)?,
            steam: steam.is_some(),
            epic: path.starts_with(epic::PREFIX),
            provider: if steam.is_some() { "Steam".to_string() }
                else if path.starts_with(epic::PREFIX) { "Epic".to_string() }
                else if path.starts_with(stores::UPLAY) { "Ubisoft".to_string() }
                else { r.get::<_,Option<String>>(5)?.unwrap_or_else(|| "Local".to_string()) },
            metadata_id: r.get(4)?,
            steam_id: steam.and_then(|s| s.parse().ok()),
        })
    })?;
    rows.collect()
}

#[tauri::command]
fn get_games(db: State<'_, Db>) -> Result<Vec<Game>, String> {
    let conn = db.lock().map_err(error)?;
    list(&conn).map_err(error)
}

fn insert(db: &Connection, name: &str, path: &str) -> Result<i64, String> {
    let count = db.execute(
        "INSERT INTO games(name,path) VALUES (?1,?2) ON CONFLICT(path) DO NOTHING",
        params![name, path],
    ).map_err(error)?;
    if count == 0 {
        return Err("This executable is already in your library.".into());
    }
    Ok(db.last_insert_rowid())
}

fn is_exe(path: &Path) -> bool {
    path.is_absolute() && path.is_file()
        && path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
}

#[tauri::command]
async fn add_game(app: tauri::AppHandle) -> Result<Option<i64>, String> {
    let Some(file) = app.dialog().file()
        .set_title("Select Game Executable")
        .add_filter("Game Executable", &["exe"]).blocking_pick_file()
    else { return Ok(None) };
    let path = file.into_path().map_err(error)?.canonicalize().map_err(error)?;
    if !is_exe(&path) {
        return Err("Select a valid .exe file.".into());
    }
    let name = path.file_stem().and_then(|s| s.to_str()).ok_or("Invalid name")?;
    let db = app.state::<Db>();
    let conn = db.lock().map_err(error)?;
    insert(&conn, name, path.to_str().ok_or("Invalid path")?).map(Some)
}

fn changed(count: rusqlite::Result<usize>) -> Result<(), String> {
    if count.map_err(error)? == 0 {
        return Err("Game no longer in library. Refresh the list.".into());
    }
    Ok(())
}

#[tauri::command]
fn set_favourite(db: State<'_, Db>, id: i64, favourite: bool) -> Result<(), String> {
    changed(db.lock().map_err(error)?.execute(
        "UPDATE games SET favourite=?1 WHERE id=?2", params![favourite,id]))
}

#[tauri::command]
fn rename_game(db: State<'_, Db>, id: i64, name: String) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 120 {
        return Err("Enter a title between 1 and 120 characters.".into());
    }
    changed(db.lock().map_err(error)?.execute(
        "UPDATE games SET name=?1 WHERE id=?2", params![name,id]))
}

#[tauri::command]
fn remove_game(db: State<'_, Db>, id: i64) -> Result<(), String> {
    changed(db.lock().map_err(error)?.execute("DELETE FROM games WHERE id=?1", [id]))
}

#[tauri::command]
fn get_banner(db: State<'_, Db>, id: i64) -> Result<Option<String>, String> {
    db.lock().map_err(error)?.query_row(
        "SELECT banner FROM games WHERE id=?1", [id], |r| r.get(0)).map_err(error)
}

#[tauri::command]
fn set_banner(db: State<'_, Db>, id: i64, banner: Option<String>) -> Result<(), String> {
    if let Some(data) = &banner {
        if !data.starts_with("data:image/jpeg;base64,") || data.len() > 2_000_000 {
            return Err("Invalid or oversized banner.".into());
        }
    }
    changed(db.lock().map_err(error)?.execute(
        "UPDATE games SET banner=?1 WHERE id=?2", params![banner,id]))
}

#[cfg(windows)]
fn launch_as_admin(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let directory = path.parent().ok_or("Invalid game directory")?;
    let operation: Vec<u16> = "runas".encode_utf16().chain(Some(0)).collect();
    let executable: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let working_dir: Vec<u16> = directory.as_os_str().encode_wide().chain(Some(0)).collect();
    // SAFETY: all three UTF-16 buffers are terminated and live through the call.
    let result = unsafe {
        ShellExecuteW(std::ptr::null_mut(), operation.as_ptr(), executable.as_ptr(),
            std::ptr::null(), working_dir.as_ptr(), SW_SHOWNORMAL)
    };
    if result as isize <= 32 {
        return Err(format!("Administrator launch cancelled or failed ({}).", result as isize));
    }
    Ok(())
}

#[tauri::command]
fn launch_game(app: tauri::AppHandle, db: State<'_, Db>, id: i64) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let saved: String = db.lock().map_err(error)?.query_row(
        "SELECT path FROM games WHERE id=?1", [id], |r| r.get(0)).map_err(error)?;
    if let Some(raw) = saved.strip_prefix(stores::UPLAY) {
        return app.opener().open_url(stores::ubisoft_url(raw)?, None::<&str>)
            .map_err(|_| "Cannot open Ubisoft Connect. Check the launcher and sign in.".into());
    }
    if let Some(key) = saved.strip_prefix(epic::PREFIX) {
        return app.opener().open_url(epic::launch_url(key)?, None::<&str>)
            .map_err(|_| "Cannot open Epic Games Launcher. Check that it is installed and signed in.".into());
    }
    if let Some(raw) = saved.strip_prefix("steam://rungameid/") {
        let app_id = raw.parse::<std::num::NonZeroU32>().map_err(error)?;
        return app.opener().open_url(format!("steam://rungameid/{app_id}"), None::<&str>)
            .map_err(|_| "Cannot open Steam. Check the Steam installation and sign in.".into());
    }
    let path = PathBuf::from(saved);
    if !is_exe(&path) || path.canonicalize().as_deref().ok() != Some(path.as_path()) {
        return Err("Executable missing, moved or redirected. Re-add it from its trusted location.".into());
    }
    let directory = path.parent().ok_or("Invalid game directory")?;
    match Command::new(&path).env_remove("STEAMGRIDDB_API_KEY").current_dir(directory).spawn() {
        Ok(_) => Ok(()),
        Err(e) => {
            #[cfg(windows)]
            if e.raw_os_error() == Some(740) {
                return launch_as_admin(&path);
            }
            Err(format!("Failed to launch game: {e}"))
        }
    }
}

#[tauri::command]
fn get_system_info() -> String {
    format!("Operating System: {} | Architecture: {}", std::env::consts::OS, std::env::consts::ARCH)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(local::PendingScan::default())
        .manage(discovery::ScanState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let dir = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let _ = artwork::PROFILE.set(dir.clone());
            let conn = Connection::open(dir.join("gamehub.sqlite3"))?;
            init(&conn)?;
            app.manage(Mutex::new(conn));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![discovery::scan_all, discovery::cancel_scan, epic::epic_info, local::import_local,
            overview::save_match, overview::search_community, overview::installed_steam_id, overview::search_store, overview::steam_info, overview::steam_reviews, steam::cache_steam_banner, artwork::steam_heroes, get_system_info, get_games, add_game,
            launch_game, set_favourite, rename_game, remove_game, get_banner, set_banner, artwork::search_titles, artwork::heroes, artwork::download_hero])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn duplicate_and_stable_ids() {
        let db = Connection::open_in_memory().unwrap();
        init(&db).unwrap();
        let a = insert(&db, "One", "A.exe").unwrap();
        assert!(insert(&db, "Copy", "a.EXE").is_err());
        let b = insert(&db, "Two", "B.exe").unwrap();
        db.execute("DELETE FROM games WHERE id=?1", [a]).unwrap();
        init(&db).unwrap();
        assert_eq!(list(&db).unwrap()[0].id, b);
    }
}

#[cfg(test)]
mod library_regression;
