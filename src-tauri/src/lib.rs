// 零界零信任WebVPN · Tauri 桌面启动器
// 职责：启动内置 Node 后端 sidecar → 探测就绪 → 打开本地 WebView 窗口 → 退出时优雅关闭后端。

use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use tauri::path::BaseDirectory;
use tauri::Manager;
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;

/// 保存后端子进程句柄，供退出时回收
struct BackendState {
    child: Mutex<Option<CommandChild>>,
}

/// 向系统申请一个空闲端口，避免与已占用端口（如开发用的 8080）冲突
fn pick_free_port() -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("无法申请空闲端口");
    listener.local_addr().unwrap().port()
}

/// 轮询等待后端 HTTP 服务就绪（最多 ~15 秒）
fn wait_until_ready(port: u16, timeout_ms: u64) -> bool {
    let addr: SocketAddr = format!("127.0.0.1:{}", port).parse().unwrap();
    let start = std::time::Instant::now();
    while start.elapsed().as_millis() < timeout_ms as u128 {
        if TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok() {
            // 端口已监听，稍作等待确保 Express 完成初始化
            thread::sleep(Duration::from_millis(150));
            return true;
        }
        thread::sleep(Duration::from_millis(200));
    }
    false
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let handle = app.handle().clone();

            // 资源目录：随安装包释放的 server 与 web/dist
            let resource_dir: PathBuf = app
                .path()
                .resolve("resources/app", BaseDirectory::Resource)
                .expect("无法定位应用资源目录");

            // 数据目录：写入用户AppData，保证持久化且可写（不落在只读安装目录）
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("无法定位应用数据目录");
            std::fs::create_dir_all(&data_dir).ok();

            let server_entry = resource_dir.join("server").join("src").join("index.js");
            let static_dir = resource_dir.join("web").join("dist");
            let db_path = data_dir.join("portal.db");

            if !server_entry.exists() {
                eprintln!("[ztportal] 后端入口缺失: {:?}", server_entry);
            }

            let port = pick_free_port();
            let host = "127.0.0.1";

            // 以 sidecar 方式启动内置 Node 后端
            let sidecar = app.shell().sidecar("node-server")?;
            let (mut rx, child) = sidecar
                .args([server_entry.to_string_lossy().to_string()])
                .env("PORT", port.to_string())
                .env("HOST", host)
                .env("DB_PATH", db_path.to_string_lossy().to_string())
                .env("STATIC_DIR", static_dir.to_string_lossy().to_string())
                .env("SECURE_COOKIE", "0")
                .env("TRUST_PROXY", "0")
                .current_dir(&resource_dir)
                .spawn()?;

            // 转发后端日志到控制台，便于排障
            tauri::async_runtime::spawn(async move {
                use tauri_plugin_shell::process::CommandEvent;
                while let Some(event) = rx.recv().await {
                    match event {
                        CommandEvent::Stdout(line) => {
                            println!("[backend] {}", String::from_utf8_lossy(&line));
                        }
                        CommandEvent::Stderr(line) => {
                            eprintln!("[backend] {}", String::from_utf8_lossy(&line));
                        }
                        _ => {}
                    }
                }
            });

            app.manage(BackendState {
                child: Mutex::new(Some(child)),
            });

            // 后端就绪后创建主窗口并加载本地地址
            let ready_handle = handle.clone();
            thread::spawn(move || {
                if wait_until_ready(port, 15_000) {
                    // 桌面客户端直接进入登录页，避免先停留在产品介绍页
                    let url = format!("http://{}:{}/login", host, port);
                    // 单独 clone 一份给闭包捕获，避免与外层 ready_handle（else 分支仍要用）的所有权冲突
                    let window_handle = ready_handle.clone();
                    let _ = ready_handle.run_on_main_thread(move || {
                        match tauri::WebviewWindowBuilder::new(
                            &window_handle,
                            "main",
                            tauri::WebviewUrl::External(url.parse().unwrap()),
                        )
                        .title("零界零信任WebVPN · 应用安全接入门户")
                        .inner_size(1280.0, 820.0)
                        .min_inner_size(940.0, 620.0)
                        .center()
                        .resizable(true)
                        .build()
                        {
                            Ok(_) => {}
                            Err(e) => eprintln!("[ztportal] 创建窗口失败: {}", e),
                        }
                    });
                } else {
                    eprintln!("[ztportal] 后端启动超时，请查看日志");
                    let _ = ready_handle.exit(1);
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("构建 Tauri 应用失败")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app_handle.try_state::<BackendState>() {
                    if let Some(child) = state.child.lock().unwrap().take() {
                        let _ = child.kill();
                    }
                }
            }
        });
}
