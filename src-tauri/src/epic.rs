use super::{error, is_exe, Db};
use rusqlite::{params, Connection};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use tauri::Manager;

pub const PREFIX: &str = "epic://";

struct Install {
    name: String,
    key: String,
    directory: PathBuf,
    info: InstallInfo,
}

#[derive(Default, Serialize)]
pub struct InstallInfo {
    version: Option<String>,
    bytes: Option<u64>,
}

#[derive(Default, Serialize)]
pub struct Report {
    added: Vec<i64>,
    existing: usize,
    skipped: usize,
}

fn manifest_dir() -> PathBuf {
    let root = std::env::var_os("ProgramData")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));
    root.join("Epic/EpicGamesLauncher/Data/Manifests")
}

fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 256
        && value != "."
        && value != ".."
        && value.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.'))
}

// Current manifests identify a sandbox, catalogue item and artifact. Older ones
// can have only the artifact. Revalidate stored IDs before opening the protocol.
pub fn launch_url(key: &str) -> Result<String, String> {
    if !matches!(key.split(':').count(), 1 | 3) || !key.split(':').all(valid_id) {
        return Err("Invalid Epic launch ID. Remove this entry and scan Epic again.".into());
    }
    Ok(format!(
        "com.epicgames.launcher://apps/{}?action=launch&silent=true",
        key.replace(':', "%3A")
    ))
}

fn parse_item(bytes: &[u8]) -> Option<Install> {
    let data: Value = serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes)).ok()?;
    if data["bIsIncompleteInstall"] == true || data["bIsApplication"] == false
        || data["bIsExecutable"] == false || data["bIsDLC"] == true
    {
        return None;
    }
    let artifact = data["AppName"].as_str()?.trim();
    let main = data["MainGameAppName"].as_str().unwrap_or("").trim();
    if !valid_id(artifact) || (!main.is_empty() && !main.eq_ignore_ascii_case(artifact)) {
        return None;
    }
    let name = data["DisplayName"].as_str()?.trim();
    if name.is_empty() || name.chars().any(char::is_control)
        || artifact.starts_with("UE_") || artifact.eq_ignore_ascii_case("EpicGamesLauncher")
    {
        return None;
    }
    if let Some(categories) = data["AppCategories"].as_array() {
        if categories.iter().filter_map(Value::as_str).any(|category| {
            matches!(category.to_ascii_lowercase().as_str(), "dlc" | "engines" | "plugins" | "editors" | "mods")
        }) {
            return None;
        }
    }
    let namespace = data["CatalogNamespace"].as_str().unwrap_or("").trim();
    let item = data["CatalogItemId"].as_str().unwrap_or("").trim();
    let key = if namespace.is_empty() || item.is_empty() {
        artifact.to_owned()
    } else if valid_id(namespace) && valid_id(item) {
        format!("{namespace}:{item}:{artifact}")
    } else {
        return None;
    };

    let folder = Path::new(data["InstallLocation"].as_str()?);
    let executable = Path::new(data["LaunchExecutable"].as_str()?);
    if !folder.is_absolute() || folder.parent().is_none()
        || !executable.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
    {
        return None;
    }
    #[cfg(windows)]
    {
        use std::path::Prefix;
        let Component::Prefix(prefix) = folder.components().next()? else { return None };
        if !matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)) {
            return None;
        }
    }
    let directory = folder.canonicalize().ok()?;
    let target = directory.join(executable).canonicalize().ok()?;
    if !target.starts_with(&directory) || !is_exe(&target) {
        return None;
    }
    let version = data["AppVersionString"].as_str().map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 120)
        .map(str::to_owned);
    let bytes = data["InstallSize"].as_u64().filter(|size| *size > 0);
    Some(Install {
        name: name.to_string(),
        key,
        directory,
        info: InstallInfo { version, bytes },
    })
}

fn installations(dir: &Path) -> Result<(Vec<Install>, usize), String> {
    let files = fs::read_dir(dir).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound =>
            "Epic installation records not found. Open the Epic Games Launcher and install a game first.".to_string(),
        _ => format!("Cannot read Epic installation records: {e}"),
    })?;
    let mut games = Vec::new();
    let mut skipped = 0;
    for entry in files {
        let Ok(entry) = entry else { skipped += 1; continue };
        let path = entry.path();
        if !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("item")) {
            continue;
        }
        if !entry.metadata().is_ok_and(|meta| meta.is_file() && meta.len() <= 2_000_000) {
            skipped += 1;
            continue;
        }
        match fs::read(path).ok().and_then(|bytes| parse_item(&bytes)) {
            Some(game) => games.push(game),
            None => skipped += 1,
        }
    }
    games.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.key.cmp(&b.key)));
    Ok((games, skipped))
}

pub(super) fn path_key(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    PathBuf::from(text.trim_start_matches(r"\\?\").to_lowercase())
}

pub fn inside_install(path: &Path, directories: &HashSet<PathBuf>) -> bool {
    !directories.is_empty() && path_key(path).ancestors().any(|p| directories.contains(p))
}

fn import(conn: &mut Connection, games: Vec<Install>, skipped: usize) -> Result<Report, String> {
    let mut report = Report { skipped, ..Report::default() };
    let tx = conn.transaction().map_err(error)?;
    let mut existing_keys = HashSet::new();
    let mut manual = Vec::new();
    {
        let mut stmt = tx.prepare("SELECT path FROM games WHERE path NOT LIKE 'steam://%'").map_err(error)?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0)).map_err(error)?;
        for row in rows {
            let path = row.map_err(error)?;
            if let Some(key) = path.strip_prefix(PREFIX) {
                existing_keys.insert(key.rsplit(':').next().unwrap_or_default().to_ascii_lowercase());
            } else {
                manual.push(path_key(Path::new(&path)));
            }
        }
    }
    let mut directories = HashSet::new();
    for game in games {
        let root = path_key(&game.directory);
        let artifact = game.key.rsplit(':').next().unwrap_or_default().to_ascii_lowercase();
        if !directories.insert(root.clone()) || existing_keys.contains(&artifact)
            || manual.iter().any(|path| path.starts_with(&root))
        {
            report.existing += 1;
            continue;
        }
        let path = format!("{PREFIX}{}", game.key);
        let inserted = tx.execute(
            "INSERT INTO games(name,path) VALUES (?1,?2) ON CONFLICT(path) DO NOTHING",
            params![game.name, path],
        ).map_err(error)?;
        if inserted == 1 {
            existing_keys.insert(artifact);
            report.added.push(tx.last_insert_rowid());
        } else {
            report.existing += 1;
        }
    }
    tx.commit().map_err(error)?;
    Ok(report)
}

pub fn scan(db: &Db, folders: &mut HashSet<PathBuf>) -> Result<crate::discovery::Source, String> {
    if !manifest_dir().exists() { return Ok(Default::default()); }
    let (mut games, skipped) = installations(&manifest_dir())?;
    games.retain(|g| folders.insert(path_key(&g.directory)));
    let mut conn = db.lock().map_err(error)?;
    let r = import(&mut conn, games, skipped)?;
    Ok(crate::discovery::Source { added:r.added, existing:r.existing, skipped:r.skipped, ..Default::default() })
}

#[tauri::command]
pub async fn epic_info(app: tauri::AppHandle, id: i64) -> Result<Option<InstallInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = app.state::<Db>();
        let path: String = db.lock().map_err(error)?.query_row(
            "SELECT path FROM games WHERE id=?1", [id], |row| row.get(0)
        ).map_err(error)?;
        let key = path.strip_prefix(PREFIX).ok_or("Select an Epic game.")?;
        let (games, _) = installations(&manifest_dir())?;
        Ok(games.into_iter().find(|game| game.key == key).map(|game| game.info))
    }).await.map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn current_and_legacy_launch_ids() {
        assert_eq!(
            launch_url("sandbox:product:Artifact-1").unwrap(),
            "com.epicgames.launcher://apps/sandbox%3Aproduct%3AArtifact-1?action=launch&silent=true"
        );
        assert_eq!(
            launch_url("OldGame").unwrap(),
            "com.epicgames.launcher://apps/OldGame?action=launch&silent=true"
        );
        for key in ["", "a:b", "x::z", "a/b", "..", "id?x=1", "a%3Ab", "a:b:c:d"] {
            assert!(launch_url(key).is_err());
        }
    }

    #[test]
    fn reads_complete_installs_and_skips_bad_records() {
        let tmp = std::env::temp_dir().join(format!("gamehub-epic-{}", std::process::id()));
        fs::create_dir(&tmp).unwrap();
        let game = tmp.join("Example Game");
        fs::create_dir(&game).unwrap();
        fs::write(game.join("Example.exe"), b"fixture").unwrap();
        let mut item = json!({
            "DisplayName":"Example Game", "InstallLocation":game,
            "LaunchExecutable":"Example.exe", "AppName":"Example", "MainGameAppName":"",
            "CatalogNamespace":"demo", "CatalogItemId":"123", "bIsIncompleteInstall":false,
            "AppVersionString":"1.2", "InstallSize":1048576
        });
        fs::write(tmp.join("installed.ITEM"), format!("\u{feff}{item}")).unwrap();
        fs::write(tmp.join("ignored.txt"), "unrelated").unwrap();
        fs::write(tmp.join("broken.item"), "{").unwrap();
        item["bIsIncompleteInstall"] = json!(true);
        fs::write(tmp.join("downloading.item"), item.to_string()).unwrap();
        item["bIsIncompleteInstall"] = json!(false);
        item["MainGameAppName"] = json!("Other");
        fs::write(tmp.join("dlc.item"), item.to_string()).unwrap();
        item["MainGameAppName"] = json!("Example");
        item["LaunchExecutable"] = json!("Missing.exe");
        fs::write(tmp.join("missing.item"), item.to_string()).unwrap();
        let (games, skipped) = installations(&tmp).unwrap();
        fs::remove_dir_all(&tmp).unwrap();
        assert_eq!(skipped, 4);
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].key, "demo:123:Example");
        assert_eq!(games[0].info.version.as_deref(), Some("1.2"));
        assert_eq!(games[0].info.bytes, Some(1048576));
    }

    #[test]
    fn rescan_preserves_manual_and_customized_games() {
        let mut db = Connection::open_in_memory().unwrap();
        crate::init(&db).unwrap();
        crate::insert(&db, "Custom", "Games/One/bin/Play.exe").unwrap();
        let entries = || {
            ["One", "One More"].into_iter().enumerate().map(|(i, name)| Install {
                name: name.to_owned(),
                key: format!("sandbox:catalog:game{i}"),
                directory: PathBuf::from("Games").join(name),
                info: InstallInfo::default(),
            }).collect::<Vec<_>>()
        };
        let first = import(&mut db, entries(), 0).unwrap();
        assert_eq!(first.added.len(), 1);
        assert_eq!(first.existing, 1);
        let id = first.added[0];
        db.execute("UPDATE games SET name='My title',favourite=1,banner='custom',metadata_id=51 WHERE id=?1", [id]).unwrap();
        let again = import(&mut db, entries(), 0).unwrap();
        assert!(again.added.is_empty());
        assert_eq!(again.existing, 2);
        let games = crate::list(&db).unwrap();
        assert_eq!(games.len(), 2);
        assert!(!games[0].epic);
        assert_eq!(games[1].name, "My title");
        assert!(games[1].epic && games[1].favourite && !games[1].steam);
        assert_eq!(games[1].metadata_id, Some(51));
        let banner: String = db.query_row("SELECT banner FROM games WHERE id=?1", [id], |r| r.get(0)).unwrap();
        assert_eq!(banner, "custom");
    }
}
