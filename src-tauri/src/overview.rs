use reqwest::{Client, Url};
use serde_json::{json, Value};
use std::time::Duration;

async fn get(url: Url) -> Result<Value, String> {
    let mut response = Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build().map_err(super::error)?
        .get(url).send().await.map_err(|_| "Steam is unreachable.")?;
    if !response.status().is_success() {
        return Err(format!("Steam returned HTTP {}.", response.status()));
    }
    let mut buf = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "Interrupted download.")? {
        if buf.len() + chunk.len() > 4_000_000 { return Err("Response too large.".into()); }
        buf.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&buf).map_err(|_| "Unexpected response from Steam.".into())
}

#[tauri::command]
pub async fn steam_info(id: u32) -> Result<Value, String> {
    let url = Url::parse(&format!("https://store.steampowered.com/api/appdetails?appids={id}&l=english")).unwrap();
    let result = get(url).await?;
    let d = &result[id.to_string()]["data"];
    if d["steam_appid"].as_u64() != Some(u64::from(id)) {
        return Err("Steam has no public details for this App ID.".into());
    }
    Ok(json!({
        "name":d["name"], "description":d["short_description"],
        "developers":d["developers"], "publishers":d["publishers"],
        "release":d["release_date"]["date"], "genres":d["genres"],
        "requirements":d["pc_requirements"]
    }))
}

#[tauri::command]
pub async fn steam_reviews(id: u32) -> Result<Value, String> {
    let mut url = Url::parse("https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/").unwrap();
    let input = json!({"appid":id,"languages":["english"],"num_per_page":3,"day_range":0});
    url.query_pairs_mut().append_pair("input_json", &input.to_string());
    let result = get(url).await?;
    let data = &result["response"];
    if !data["query_summary"].is_object() { return Err("Steam reviews unavailable.".into()); }
    let mut excerpts = Vec::new();
    if let Some(rows) = data["reviews"].as_array() {
        for row in rows.iter().take(3) {
            if let Some(text) = row["review"].as_str() {
                excerpts.push(json!({"positive":row["voted_up"],"text":text.chars().take(1500).collect::<String>()}));
            }
        }
    }
    Ok(json!({"summary":data["query_summary"],"reviews":excerpts}))
}

// A manually added Steam executable keeps its original launch target.
fn match_install(path: &std::path::Path) -> Option<u32> {
    if !path.components().any(|c| c.as_os_str().eq_ignore_ascii_case("steamapps")) {
        return None;
    }
    let steam = steamlocate::SteamDir::locate().ok()?;
    let mut ids = std::collections::HashSet::new();
    for lib in steam.libraries().ok()?.flatten() {
        for app in lib.apps().flatten() {
            let folder = std::path::Path::new(&app.install_dir);
            if folder.as_os_str().is_empty() || !folder.components().all(|c| matches!(c,std::path::Component::Normal(_))) {
                continue;
            }
            if let Ok(root) = lib.resolve_app_dir(&app).canonicalize() {
                if path.starts_with(root) && app.app_id != 0 {
                    ids.insert(app.app_id);
                }
            }
        }
    }
    if ids.len() == 1 { ids.into_iter().next() } else { None }
}

#[tauri::command]
pub async fn installed_steam_id(app: tauri::AppHandle, id: i64) -> Result<Option<u32>, String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<u32>,String> {
        let db = app.state::<super::Db>();
        let path: String = db.lock().map_err(super::error)?.query_row(
            "SELECT path FROM games WHERE id=?1", [id], |row| row.get(0)
        ).map_err(super::error)?;
        Ok(match_install(std::path::Path::new(&path)))
    }).await.map_err(super::error)?
}

#[tauri::command]
pub async fn search_store(title: String) -> Result<Vec<Value>, String> {
    let term = title.trim();
    if term.is_empty() || term.chars().count() > 120 || term.contains(['/', '\\']) {
        return Ok(Vec::new());
    }
    let mut url = Url::parse("https://store.steampowered.com/api/storesearch/").unwrap();
    url.query_pairs_mut().append_pair("term",term).append_pair("l","english");
    let response = get(url).await?;
    let items = response["items"].as_array().ok_or("Steam search unavailable.")?;
    Ok(items.iter().filter(|item| item["type"] == "app")
        .map(|item| json!({"id":item["id"],"name":item["name"]})).collect())
}

#[tauri::command]
pub fn save_match(db: tauri::State<'_, super::Db>, id: i64, name: String, app_id: u32) -> Result<bool,String> {
    if app_id == 0 {return Ok(false);}
    let conn = db.lock().map_err(super::error)?;
    conn.execute("UPDATE games SET metadata_id=?1 WHERE id=?2 AND name=?3 AND metadata_id IS NULL AND path NOT LIKE 'steam://%'",
        rusqlite::params![app_id,id,name]).map(|n| n==1).map_err(super::error)
}

#[tauri::command]
pub async fn search_community(title: String) -> Result<Vec<Value>,String> {
    let title=title.trim();
    if title.is_empty() || title.chars().count()>120 || title.contains(['/', '\\']) || matches!(title,"."|"..") {
        return Ok(Vec::new());
    }
    let mut url=Url::parse("https://steamcommunity.com/actions/SearchApps").unwrap();
    url.path_segments_mut().unwrap().push(title);
    let response=get(url).await?;
    let rows=response.as_array().ok_or("Community search unavailable.")?;
    Ok(rows.iter().map(|r| json!({"id":r["appid"],"name":r["name"]})).collect())
}
