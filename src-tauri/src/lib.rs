mod capture;
mod debug_log;
mod local_ai;
mod local_image;
mod package_install;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_store::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            capture::capture_virtual_desktop_png,
            capture::capture_window_png,
            capture::get_virtual_desktop_bounds,
            capture::list_capture_windows,
            debug_log::set_debug_logging_enabled,
            debug_log::write_debug_log,
            debug_log::open_debug_log_folder,
            debug_log::save_ai_debug_image,
            local_ai::local_ai_execute,
            local_ai::local_ai_capabilities,
            local_ai::local_ai_installable_pack_ids,
            local_ai::local_ai_capability_pack_catalog,
            local_ai::local_ai_capability_pack_install,
            local_image::local_image_models_list,
            local_image::local_image_models_download,
            local_image::local_image_models_cancel_download,
            local_image::local_image_runtime_status,
            local_image::local_image_runtime_install,
            local_image::local_image_status,
            local_image::local_image_infer,
        ])
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|error| format!("failed to resolve app data directory: {error}"))?;
            let local_image_models_dir = app_data_dir.join("local-image-models");
            let local_ai_packs_dir = app_data_dir.join("local-ai-packs");
            std::fs::create_dir_all(&local_image_models_dir).map_err(|error| {
                format!("failed to create local image models directory: {error}")
            })?;
            std::fs::create_dir_all(&local_ai_packs_dir)
                .map_err(|error| format!("failed to create local AI packs directory: {error}"))?;
            app.manage(local_ai::LocalAiState::new(local_ai_packs_dir));
            app.manage(local_image::LocalImageModelsState::new(
                local_image_models_dir,
            ));
            Ok(())
        })
        .manage(debug_log::DebugLogState::default())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
