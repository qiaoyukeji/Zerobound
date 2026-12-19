fn main() {
    // 应用自定义命令需要在应用清单中声明，才能生成 allow-<command> 权限；
    // 桌面窗口加载本机服务页面（http://127.0.0.1:<port>）属于远程来源，
    // 必须在 capability 中显式声明 remote.urls 与对应 allow-* 权限才能调用这些命令。
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "win_control",
                "win_state",
                "open_app_window",
                "open_external_url",
            ]),
        ),
    )
    .expect("failed to run tauri-build");
}
