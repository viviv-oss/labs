mod api;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_shell::init())
    .setup(|app| {
      api::start(app.handle().clone());
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running Session scatter (Tauri 2)");
}
