#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::time::Duration;

const API: &str = "https://api.treblo.com/v1";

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

fn main() {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("http client");
    tauri::Builder::default()
        .manage(client)
        .invoke_handler(tauri::generate_handler![treblo])
        .run(tauri::generate_context!())
        .expect("failed to start");
}
