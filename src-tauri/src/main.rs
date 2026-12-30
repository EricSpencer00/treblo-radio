#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::time::Duration;
use tauri::Manager;

const API: &str = "https://api.treblo.com/v1";
const CDN: &str = "https://cdn.treblo.com/";

#[tauri::command]
async fn treblo(
    client: tauri::State<'_, reqwest::Client>,
    key: String,
    method: String,
    path: String,
    body: Option<String>,
    idempotency_key: Option<String>,
) -> Result<(u16, String), String> {
    if !path.starts_with('/') {
        return Err("bad path".into());
    }
    let url = format!("{API}{path}");
    let mut request = if method == "POST" { client.post(url) } else { client.get(url) }.bearer_auth(key);
    if let Some(id) = idempotency_key {
        request = request.header("Idempotency-Key", id);
    }
    if let Some(json) = body {
        request = request.header("Content-Type", "application/json").body(json);
    }
    let response = request.send().await.map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    Ok((status, response.text().await.map_err(|e| e.to_string())?))
}

/// Saves a song from Treblo's CDN to Downloads/Treblo Radio, never replacing a file.
#[tauri::command]
async fn save(
    app: tauri::AppHandle,
    client: tauri::State<'_, reqwest::Client>,
    url: String,
    name: String,
) -> Result<(), String> {
    if !url.starts_with(CDN) {
        return Err("not a Treblo song".into());
    }
    let response = client.get(url).send().await.map_err(|e| e.to_string())?;
    let bytes = response.error_for_status().map_err(|e| e.to_string())?.bytes().await.map_err(|e| e.to_string())?;
    let clean: String = name.chars().map(|c| if c.is_control() || r#"/\:*?"<>|"#.contains(c) { '-' } else { c }).collect();
    let clean = clean.trim_matches(['.', ' ']);
    let folder = app.path().download_dir().map_err(|e| e.to_string())?.join("Treblo Radio");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let mut path = folder.join(format!("{clean}.mp3"));
    let mut copy = 2;
    while path.exists() {
        path = folder.join(format!("{clean} ({copy}).mp3"));
        copy += 1;
    }
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}

fn main() {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("http client");
    tauri::Builder::default()
        .manage(client)
        .invoke_handler(tauri::generate_handler![treblo, save])
        .run(tauri::generate_context!())
        .expect("failed to start");
}
