use super::{init, insert, list};
use rusqlite::Connection;

#[test]
fn legacy_upgrade_preserves_custom_data_and_is_repeatable() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch(
        "CREATE TABLE games (
            id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
            path TEXT NOT NULL UNIQUE COLLATE NOCASE, favourite INTEGER NOT NULL DEFAULT 0,
            banner TEXT, added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO games(id,name,path,favourite,banner)
        VALUES (42,'Custom','A.exe',1,'my-banner');",
    ).unwrap();
    init(&db).unwrap();
    init(&db).unwrap();
    let rows = list(&db).unwrap();
    assert_eq!(rows.len(), 1);
    let game = &rows[0];
    assert_eq!(game.id, 42);
    assert_eq!(game.name, "Custom");
    assert!(game.favourite);
    assert_eq!(game.provider, "Local");
    assert_eq!(game.metadata_id, None);
    let banner: String = db.query_row("SELECT banner FROM games WHERE id=42", [], |r| r.get(0)).unwrap();
    assert_eq!(banner, "my-banner");
}

#[test]
fn steam_launch_id_stays_distinct_from_metadata_match() {
    let db = Connection::open_in_memory().unwrap();
    init(&db).unwrap();
    let id = insert(&db, "Title", "steam://rungameid/123").unwrap();
    db.execute("UPDATE games SET metadata_id=456 WHERE id=?1", [id]).unwrap();
    let rows = list(&db).unwrap();
    assert_eq!(rows[0].steam_id, Some(123));
    assert_eq!(rows[0].metadata_id, Some(456));
    assert_eq!(rows[0].provider, "Steam");
}

#[test]
fn same_title_at_two_paths_keeps_distinct_records() {
    let db = Connection::open_in_memory().unwrap();
    init(&db).unwrap();
    let first = insert(&db, "Pilot's Game", "A.exe").unwrap();
    let second = insert(&db, "Pilot's Game", "B.exe").unwrap();
    assert_ne!(first, second);
    assert!(insert(&db, "Renamed", "a.EXE").is_err());
    let rows = list(&db).unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].name, "Pilot's Game");
}
