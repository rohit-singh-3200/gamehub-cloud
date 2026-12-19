// Online artwork only. No filesystem paths or credentials are returned to the UI.
use reqwest::{Client, Response, Url};
use serde_json::Value;
use std::time::Duration;

fn client() -> Result<Client, String> {
    Client::builder()
        .user_agent("GameHubCloud/0.1")
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build().map_err(|_| "Cannot initialize artwork client.".into())
}

async fn read(mut response: Response, max: usize) -> Result<Vec<u8>, String> {
    match response.status().as_u16() {
        200 => (),
        401 | 403 => return Err("Access refused. Check your SteamGridDB key.".into()),
        429 => return Err("SteamGridDB rate limit reached. Try again later.".into()),
        code => return Err(format!("Artwork service returned HTTP {code}.")),
    }
    let mut buf = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "Artwork download interrupted.")? {
        if buf.len() + chunk.len() > max {
            return Err("Artwork response is too large.".into());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

// Read just this setting locally. Do not export the file to the WebView or child processes.
pub static PROFILE: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();

fn key_from_env_file(contents: &str) -> Option<String> {
    contents.trim_start_matches('\u{feff}').lines().find_map(|line| {
        let (name, value) = line.trim().split_once('=')?;
        if name.trim() != "STEAMGRIDDB_API_KEY" {
            return None;
        }
        let value = value.trim().trim_matches(['"', '\'']).trim();
        (!value.is_empty()).then(|| value.to_owned())
    })
}

fn artwork_key() -> Result<String, String> {
    #[cfg(debug_assertions)]
    {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.env");
        match std::fs::read_to_string(path) {
            Ok(contents) => {
                if let Some(key) = key_from_env_file(&contents) {
                    return Ok(key);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err("Cannot read the project .env file. Check its permissions and UTF-8 encoding.".into()),
        }
    }
    std::env::var("STEAMGRIDDB_API_KEY")
        .ok()
        .filter(|key| !key.trim().is_empty())
        .or_else(|| {
            let file = PROFILE.get()?.join("artwork.env");
            key_from_env_file(&std::fs::read_to_string(file).ok()?)
        })
        .ok_or_else(|| "Set STEAMGRIDDB_API_KEY to enable online artwork.".to_string())
}

async fn query(url: Url) -> Result<Vec<Value>, String> {
    let key = artwork_key()?;
    let response = client()?.get(url).bearer_auth(key.trim()).send().await
        .map_err(|_| "Cannot connect to SteamGridDB. Local games still work.")?;
    let json: Value = serde_json::from_slice(&read(response, 2_000_000).await?)
        .map_err(|_| "Unexpected SteamGridDB response.")?;
    json["data"].as_array().cloned().ok_or_else(|| "No artwork data available.".into())
}

#[tauri::command]
pub async fn search_titles(title: String) -> Result<Vec<Value>, String> {
    let title = title.trim();
    if title.is_empty() || title.len() > 320 || title.contains(['/', '\\']) || title == "." || title == ".." {
        return Err("Enter a game title, without any file path.".into());
    }
    let mut url = Url::parse("https://www.steamgriddb.com/api/v2/search/autocomplete").unwrap();
    url.path_segments_mut().unwrap().push(title);
    Ok(query(url).await?.into_iter().take(12).collect())
}

fn allowed(url: &Url) -> bool {
    url.scheme() == "https" && url.username().is_empty() && url.password().is_none()
        && url.port().is_none()
        && matches!(url.host_str(), Some("cdn2.steamgriddb.com" | "cdn.steamgriddb.com"))
        && url.path().starts_with("/hero/")
}

#[tauri::command]
pub async fn heroes(id: u64) -> Result<Vec<Value>, String> {
    fetch_heroes("game", id).await
}

#[tauri::command]
pub async fn steam_heroes(id: u32) -> Result<Vec<Value>, String> {
    fetch_heroes("steam", id.into()).await
}

async fn fetch_heroes(source: &str, id: u64) -> Result<Vec<Value>, String> {
    let url = Url::parse(&format!("https://www.steamgriddb.com/api/v2/heroes/{source}/{id}?nsfw=false&humor=false&types=static")).unwrap();
    Ok(query(url).await?.into_iter().filter(|item| {
        item["nsfw"] == false && item["humor"] != true &&
        item["url"].as_str().and_then(|s| Url::parse(s).ok()).is_some_and(|u| allowed(&u))
    }).take(6).collect())
}

#[tauri::command]
pub async fn download_hero(url: String) -> Result<tauri::ipc::Response, String> {
    let url = Url::parse(&url).map_err(|_| "Invalid banner URL.")?;
    if !allowed(&url) { return Err("Unrecognized artwork host.".into()); }
    // CDN calls never receive the API key.
    let response = client()?.get(url).send().await.map_err(|_| "Banner download failed.")?;
    let bytes = read(response, 12 * 1024 * 1024).await?;
    if !(bytes.starts_with(&[255,216,255]) || bytes.starts_with(b"\x89PNG\r\n\x1a\n") ||
        (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(&b"WEBP"[..]))) {
        return Err("Unsupported artwork format.".into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn env_file_ignores_unrelated_settings() {
        let contents = "\u{feff}# STEAMGRIDDB_API_KEY=old\r\nOTHER=1\r\nSTEAMGRIDDB_API_KEY = 'sample'\r\n";
        assert_eq!(key_from_env_file(contents).as_deref(), Some("sample"));
        assert_eq!(key_from_env_file("STEAMGRIDDB_API_KEY=  "), None);
        assert_eq!(key_from_env_file("OTHER_STEAMGRIDDB_API_KEY=sample"), None);
    }

    #[test]
    fn restrict_downloads() {
        assert!(allowed(&Url::parse("https://cdn2.steamgriddb.com/hero/a.png").unwrap()));
        assert!(!allowed(&Url::parse("https://cdn2.steamgriddb.com.other.org/hero/a.png").unwrap()));
        assert!(!allowed(&Url::parse("http://cdn2.steamgriddb.com/hero/a.png").unwrap()));
    }
}
