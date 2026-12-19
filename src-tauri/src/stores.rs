//! Read installed Ubisoft and GOG records only. Never execute a registry command line.
use crate::{epic::path_key, error, is_exe, Db};
use rusqlite::params;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

pub const UPLAY: &str = "uplay://launch/";

pub fn ubisoft_url(raw: &str) -> Result<String, String> {
    let id = raw.strip_suffix("/0").ok_or("Invalid Ubisoft launch record.")?;
    if !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err("Invalid Ubisoft game ID.".into());
    }
    let id = id.parse::<std::num::NonZeroU32>().map_err(error)?;
    Ok(format!("{UPLAY}{id}/0"))
}

struct Entry {
    root: PathBuf,
    target: String,
    title: String,
}

fn relative_exe(root: &Path, filename: &str) -> Option<PathBuf> {
    use std::path::Component;
    let path = Path::new(filename);
    if !path.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir)) {
        return None;
    }
    let path = root.join(path).canonicalize().ok()?;
    (is_exe(&path) && path.starts_with(root)).then_some(path)
}

fn gog_task(root: &Path, id: &str) -> Option<(String, PathBuf)> {
    let info = root.join(format!("goggame-{id}.info"));
    let meta = info.symlink_metadata().ok()?;
    if !meta.is_file() || meta.len() > 2_000_000 { return None; }
    let bytes = std::fs::read(info).ok()?;
    let data: serde_json::Value =
        serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes)).ok()?;
    if data["gameId"].as_str()? != id || data["rootGameId"].as_str().is_some_and(|s| !s.is_empty() && s != id) {
        return None;
    }
    let tasks = data["playTasks"].as_array()?;
    let task = tasks.iter().find(|t| t["isPrimary"] == true)
        .or_else(|| (tasks.len() == 1).then(|| &tasks[0]))?;
    // Titles requiring a custom command line or working directory need manual setup.
    if task["arguments"].as_str().is_some_and(|s| !s.trim().is_empty()) { return None; }
    let path = relative_exe(root, task["path"].as_str()?)?;
    if let Some(dir) = task["workingDir"].as_str().filter(|d| !d.is_empty()) {
        if Some(root.join(dir).canonicalize().ok()?.as_path()) != path.parent() { return None; }
    }
    Some((data["name"].as_str().unwrap_or_default().to_owned(), path))
}

#[cfg(windows)]
fn records(gog: bool) -> Result<(Vec<Entry>, usize), String> {
    use winreg::{enums::*, RegKey};
    let mut entries = Vec::new();
    let mut skipped = 0;
    let base = if gog { r"SOFTWARE\GOG.com\Games" } else { r"SOFTWARE\Ubisoft\Launcher\Installs" };
    let machine = RegKey::predef(HKEY_LOCAL_MACHINE);
    for view in [KEY_WOW64_32KEY, KEY_WOW64_64KEY] {
        let key = match machine.open_subkey_with_flags(base, KEY_READ | view) {
            Ok(k) => k,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(error(e)),
        };
        for sub in key.enum_keys() {
            let Ok(id) = sub else { skipped += 1; continue };
            if !id.bytes().all(|c| c.is_ascii_digit()) || id.parse::<std::num::NonZeroU64>().is_err() { continue; }
            let Ok(game) = key.open_subkey_with_flags(&id, KEY_READ | view) else { skipped += 1; continue };
            let Ok(folder): Result<String, _> = game.get_value(if gog { "path" } else { "InstallDir" })
                else { skipped += 1; continue };
            let folder = Path::new(folder.trim_matches('"'));
            if !folder.is_absolute() || folder.parent().is_none() ||
                !matches!(folder.components().next(), Some(std::path::Component::Prefix(p))
                    if matches!(p.kind(), std::path::Prefix::Disk(_))) { skipped += 1; continue; }
            let Ok(root) = folder.canonicalize() else { skipped += 1; continue };
            if !root.is_dir() || root.parent().is_none() { skipped += 1; continue; }
            let (name, target) = if gog {
                let info_file = root.join(format!("goggame-{id}.info"));
                let exe = if info_file.exists() {
                    gog_task(&root, &id)
                } else {
                    let raw: String = game.get_value("exe").unwrap_or_default();
                    let file = Path::new(raw.trim_matches('"'));
                    let found = if file.is_absolute() {
                        file.canonicalize().ok().filter(|p| p.starts_with(&root) && is_exe(p))
                    } else {
                        relative_exe(&root, raw.trim_matches('"'))
                    };
                    found.map(|p| (String::new(), p))
                };
                let Some((name, path)) = exe else { skipped += 1; continue };
                let Some(path) = path.to_str() else { skipped += 1; continue };
                let title: String = game.get_value("gameName").unwrap_or(name);
                (title, path.to_owned())
            } else {
                let Ok(target) = ubisoft_url(&format!("{id}/0")) else { skipped += 1; continue };
                let uninstall = format!(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Uplay Install {id}");
                let title: String = machine.open_subkey_with_flags(uninstall, KEY_READ | view)
                    .and_then(|k| k.get_value("DisplayName")).unwrap_or_default();
                (title, target)
            };
            let title = if name.trim().is_empty() {
                folder.file_name().unwrap_or_default().to_string_lossy().into_owned()
            } else { name.trim().to_owned() };
            if title.is_empty() || title.chars().any(char::is_control) || title.chars().count() > 120 {
                skipped += 1;
                continue;
            }
            entries.push(Entry { root, target, title });
        }
    }
    Ok((entries, skipped))
}

#[cfg(not(windows))]
fn records(_: bool) -> Result<(Vec<Entry>, usize), String> { Ok((Vec::new(), 0)) }

pub fn scan(db: &Db, gog: bool, folders: &mut HashSet<PathBuf>) -> Result<crate::discovery::Source, String> {
    let (entries, skipped) = records(gog)?;
    let mut report = crate::discovery::Source { skipped, ..Default::default() };
    let mut conn = db.lock().map_err(error)?;
    let tx = conn.transaction().map_err(error)?;
    let paths = crate::local::saved_paths(&tx)?.into_iter().map(PathBuf::from).collect::<Vec<_>>();
    let mut imported = HashSet::new();
    for entry in entries {
        let root = path_key(&entry.root);
        if !imported.insert(root.clone()) { continue; }
        if !folders.insert(root.clone()) || paths.iter().any(|p| p.starts_with(&root)) {
            report.existing += 1;
            continue;
        }
        let n = tx.execute("INSERT INTO games(name,path,provider) VALUES (?1,?2,?3)
            ON CONFLICT(path) DO NOTHING", params![entry.title, entry.target, if gog { "GOG" } else { "Ubisoft" }])
            .map_err(error)?;
        if n == 1 { report.added.push(tx.last_insert_rowid()); } else { report.existing += 1; }
    }
    tx.commit().map_err(error)?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn numeric_ids_only() {
        assert_eq!(ubisoft_url("4553/0").unwrap(), "uplay://launch/4553/0");
        for bad in ["0/0", "1", "1/0?x", "42/0/0", "-3/0", "x/0"] {
            assert!(ubisoft_url(bad).is_err());
        }
    }
    #[test]
    fn gog_tasks_must_stay_inside_game() {
        let dir = std::env::temp_dir().join(format!("gh-gog-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        let root = dir.canonicalize().unwrap();
        std::fs::write(root.join("bin/start.exe"), b"test").unwrap();
        let info = root.join("goggame-99.info");
        let write = |path: &str, base: &str| std::fs::write(&info, serde_json::json!({
            "gameId":"99","rootGameId":base,"name":"Game","playTasks":[{"isPrimary":true,"path":path}]
        }).to_string()).unwrap();
        write("bin/start.exe", "99");
        assert_eq!(gog_task(&root,"99").unwrap().0, "Game");
        write("bin/start.exe","12");
        assert!(gog_task(&root,"99").is_none());
        write("bin/../bin/start.exe","99");
        assert!(gog_task(&root,"99").is_none());
        std::fs::remove_dir_all(root).unwrap();
    }
}
