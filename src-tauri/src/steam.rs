use super::{error, Db};
use rusqlite::{params, Connection};
use serde::Serialize;
use std::path::{Component, Path, PathBuf};

#[derive(Default, Serialize)]
pub struct Report {
    added: usize,
    existing: usize,
    skipped: usize,
    pending: Vec<(i64, u32)>,
}

fn import(conn: &mut Connection, entries: Vec<(u32, String, PathBuf)>, mut report: Report)
    -> Result<Report, String>
{
    let tx = conn.transaction().map_err(error)?;
    let manual = {
        let mut stmt = tx.prepare("SELECT path FROM games WHERE path NOT LIKE 'steam://%'").map_err(error)?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0)).map_err(error)?;
        rows.collect::<Result<Vec<_>,_>>().map_err(error)?
    };
    for (app, title, dir) in entries {
        let key = format!("steam://rungameid/{app}");
        let root = crate::epic::path_key(&dir);
        if manual.iter().any(|p| crate::epic::path_key(Path::new(p)).starts_with(&root)) {
            report.existing += 1;
            continue;
        }
        let n = tx.execute("INSERT INTO games(name,path) VALUES (?1,?2) ON CONFLICT(path) DO NOTHING",
            params![title,key]).map_err(error)?;
        report.added += n;
        report.existing += 1 - n;
        let (id, empty): (i64,bool) = tx.query_row(
            "SELECT id,banner IS NULL FROM games WHERE path=?1", [&key],
            |r| Ok((r.get(0)?,r.get(1)?))).map_err(error)?;
        if n == 1 && empty { report.pending.push((id,app)); }
    }
    tx.commit().map_err(error)?;
    Ok(report)
}

pub fn scan(db: &Db, folders: &mut std::collections::HashSet<PathBuf>) -> Result<crate::discovery::Source,String> {
    let steam = steamlocate::SteamDir::locate()
        .map_err(|_| "Steam library unavailable.")?;
    let mut report = Report::default();
    let mut entries = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for library in steam.libraries().map_err(|_| "Cannot read Steam libraries. Open Steam and retry.")? {
        let Ok(lib) = library else { report.skipped += 1; continue };
        for result in lib.apps() {
            let Ok(app) = result else { report.skipped += 1; continue };
            if matches!(app.app_id, 0 | 228980) || !app.state_flags.as_ref().is_some_and(|s| s.0 & 4 != 0) {
                continue;
            }
            let folder = Path::new(&app.install_dir);
            if folder.as_os_str().is_empty() || !folder.components().all(|c| matches!(c, Component::Normal(_))) {
                report.skipped += 1;
                continue;
            }
            let Ok(dir) = lib.resolve_app_dir(&app).canonicalize() else { report.skipped += 1; continue };
            let Some(name) = app.name.filter(|n| !n.trim().is_empty()) else { report.skipped += 1; continue };
            if dir.is_dir() && seen.insert(app.app_id) {
                if !folders.insert(crate::epic::path_key(&dir)) { continue; }
                entries.push((app.app_id,name,dir));
            }
        }
    }
    let mut conn = db.lock().map_err(error)?;
    let r = import(&mut conn, entries, report)?;
    Ok(crate::discovery::Source { added:r.pending.into_iter().map(|p|p.0).collect(), existing:r.existing, skipped:r.skipped, ..Default::default() })
}

#[tauri::command]
pub fn cache_steam_banner(db: tauri::State<'_,Db>, id: i64, banner: String, local_name: Option<String>) -> Result<bool,String> {
    if !banner.starts_with("data:image/jpeg;base64,") || banner.len() > 2_000_000 {
        return Err("Invalid or oversized banner.".into());
    }
    let conn = db.lock().map_err(error)?;
    conn.execute("UPDATE games SET banner=?1 WHERE id=?2 AND banner IS NULL
        AND ((?3 IS NULL AND path LIKE 'steam://rungameid/%')
             OR (name=?3 AND path NOT LIKE 'steam://%'))",
        params![banner,id,local_name]).map(|n| n == 1).map_err(error)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rescan_preserves_manual_and_customized_entries() {
        let mut db = Connection::open_in_memory().unwrap();
        crate::init(&db).unwrap();
        crate::insert(&db,"Manual","Games/One/bin/Game.exe").unwrap();
        let entries = || vec![(1,"One".into(),"Games/One".into()),(2,"Two".into(),"Games/One More".into())];
        let first = import(&mut db, entries(), Report::default()).unwrap();
        assert_eq!(first.added,1);
        assert_eq!(first.pending.len(),1);
        assert!(import(&mut db, entries(), Report::default()).unwrap().pending.is_empty());
        db.execute("UPDATE games SET name='Custom',banner='mine',favourite=1 WHERE id=?1",[first.pending[0].0]).unwrap();
        let again = import(&mut db, entries(), Report::default()).unwrap();
        assert_eq!(again.added,0);
        assert!(again.pending.is_empty());
        let games = crate::list(&db).unwrap();
        assert_eq!(games.len(),2);
        assert_eq!(games[1].name,"Custom");
        assert!(games[1].favourite && games[1].steam);
    }
}
