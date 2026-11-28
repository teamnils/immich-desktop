fn main() {
    // Declaring the commands makes them require an explicit capability, so the
    // remote Immich page can never call them.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["get_settings", "test_connection", "save"]),
    ))
    .expect("tauri build script failed");
}
