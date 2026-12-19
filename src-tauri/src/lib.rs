// 零界零信任WebVPN · Tauri 桌面启动器
// 职责：
//   1. 单实例保护（本地回环端口占位，重复启动只唤醒已有窗口）；
//   2. 启动内置 Node 后端 sidecar（不再固定传 PORT/HOST，由后端读后台配置并写 runtime.json）；
//   3. 右下角系统托盘图标：展示运行状态与当前监听地址，提供打开窗口/浏览器打开/退出菜单；
//   4. 关闭主窗口默认最小化到托盘；托盘「退出」才真正结束后端；
//   5. 监听后台端口/IP 热切换（runtime.json 变化时自动更新托盘并让窗口跟随跳转）。

use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;

/// 单实例占位端口（仅本机回环，不对外监听业务流量）
const INSTANCE_LOCK_PORT: u16 = 47831;
/// 重复启动时发送给已有实例的唤醒指令
const SHOW_MAGIC: &[u8] = b"zerobound-show";

/// 全局 AppHandle：供单实例监听线程唤醒主窗口
static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
/// 独立应用窗口编号：避免同一进程多次打开应用时 WebView 窗口标签冲突
static APP_WINDOW_SEQ: AtomicU64 = AtomicU64::new(1);

/// 后端起停与托盘状态
struct BackendState {
    child: Mutex<Option<CommandChild>>,
    runtime_file: PathBuf,
    status_item: Mutex<Option<MenuItem<tauri::Wry>>>,
}

/// 后端写入的运行时信息（与 server/src/service.js 的 writeRuntime 对应）
#[allow(dead_code)]
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct RuntimeInfo {
    host: String,
    port: u16,
    scheme: String,
    connect_host: String,
    url: String,
}

fn read_runtime(path: &PathBuf) -> Option<RuntimeInfo> {
    let text = fs::read_to_string(path).ok()?;
    let info: RuntimeInfo = serde_json::from_str(&text).ok()?;
    if info.url.is_empty() || info.connect_host.is_empty() || info.port == 0 {
        return None;
    }
    Some(info)
}

/// 轮询等待后端写出可用的 runtime.json（最多 timeout_ms）
fn wait_runtime(path: &PathBuf, timeout_ms: u64) -> Option<RuntimeInfo> {
    let start = Instant::now();
    while start.elapsed().as_millis() < timeout_ms as u128 {
        if let Some(info) = read_runtime(path) {
            return Some(info);
        }
        thread::sleep(Duration::from_millis(150));
    }
    None
}

/// 单实例保护：成功占位返回 true；已有实例则发送唤醒信号并返回 false
fn claim_single_instance() -> bool {
    match TcpListener::bind(("127.0.0.1", INSTANCE_LOCK_PORT)) {
        Ok(listener) => {
            thread::spawn(move || {
                for stream in listener.incoming().flatten() {
                    let mut s = stream;
                    let mut buf = [0u8; 32];
                    if let Ok(n) = s.read(&mut buf) {
                        if buf[..n].starts_with(b"zerobound") {
                            if let Some(app) = APP_HANDLE.get() {
                                let app_clone = app.clone();
                                let _ = app.run_on_main_thread(move || show_main_window(&app_clone));
                            }
                        }
                    }
                }
            });
            true
        }
        Err(_) => {
            // 已有实例在运行：发送唤醒信号后让本进程直接退出
            if let Ok(mut s) = TcpStream::connect(("127.0.0.1", INSTANCE_LOCK_PORT)) {
                let _ = s.write_all(SHOW_MAGIC);
                let _ = s.flush();
            }
            false
        }
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let was_visible = win.is_visible().unwrap_or(true);
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        // 从托盘/最小化恢复时若页面仍停留在加载骨架或空白（例如热切换瞬间导航被中断），
        // 延迟检查并主动重载一次，避免恢复后一直白屏
        if !was_visible {
            let w = win.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(900));
                let _ = w.eval(
                    "(function(){try{var a=document.getElementById('app');var b=document.getElementById('zt-boot');if(!a||a.children.length===0||b){try{sessionStorage.removeItem('zt.boot.retry.at')}catch(e){}location.reload()}}catch(e){}})()",
                );
            });
        }
    }
}

/// 系统默认浏览器打开 http/https 地址（Windows / macOS / Linux）
fn open_url_in_system_browser(url: &str) {
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(url).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    }
}

/// 在默认浏览器中打开当前服务地址（托盘菜单「在浏览器中打开」）
fn open_in_browser(app: &AppHandle) {
    let url = app
        .try_state::<BackendState>()
        .and_then(|st| read_runtime(&st.runtime_file))
        .map(|info| format!("{}/login", info.url.trim_end_matches('/')))
        .unwrap_or_else(|| "http://127.0.0.1:18080/login".to_string());
    open_url_in_system_browser(&url);
}

/// 是否允许打开的 Web 地址（仅 http/https，拒绝含空白与控制字符的输入）
fn is_http_url(url: &str) -> bool {
    let trimmed = url.trim();
    (trimmed.starts_with("http://") || trimmed.starts_with("https://"))
        && !trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// 在系统默认浏览器打开链接 / 当前页面地址（前端「浏览器打开」「隐私政策」入口）
#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let target = url.trim();
    if !is_http_url(target) {
        return Err("仅支持打开 http/https 地址".to_string());
    }
    open_url_in_system_browser(target);
    Ok(())
}

/// 在桌面客户端内打开独立的应用窗口（/p/:id/）：
/// 使用与主窗口相同的 WebView2 用户数据目录，共享服务端会话 Cookie；
/// 关闭该窗口仅关闭自身，不影响主窗口隐藏到托盘。
#[tauri::command]
async fn open_app_window(app: AppHandle, url: String, title: String) -> Result<(), String> {
    let target = url.trim();
    if !is_http_url(target) {
        return Err("仅支持打开 http/https 地址".to_string());
    }
    let parsed_url = target
        .parse()
        .map_err(|e| format!("地址格式无效: {}", e))?;
    let seq = APP_WINDOW_SEQ.fetch_add(1, Ordering::Relaxed);
    let label = format!("app-{}-{}", std::process::id(), seq);
    let app_title = title.trim();
    let window_title = if app_title.is_empty() {
        "内网应用 · 零界零信任WebVPN".to_string()
    } else {
        format!("{} · 零界零信任WebVPN", app_title)
    };
    WebviewWindowBuilder::new(&app, label, WebviewUrl::External(parsed_url))
        .title(window_title)
        .inner_size(1180.0, 780.0)
        .min_inner_size(720.0, 480.0)
        .center()
        .resizable(true)
        .build()
        .map_err(|e| format!("打开应用窗口失败: {}", e))?;
    Ok(())
}

/// 更新托盘状态：状态栏文字 + 悬停提示（例："运行中 · 127.0.0.1:18080"）
fn update_status(app: &AppHandle, status: &str, detail: Option<&str>) {
    let text = match detail {
        Some(d) if !d.is_empty() => format!("{} · {}", status, d),
        _ => status.to_string(),
    };
    if let Some(state) = app.try_state::<BackendState>() {
        if let Ok(guard) = state.status_item.lock() {
            if let Some(item) = guard.as_ref() {
                let _ = item.set_text(&text);
            }
        }
    }
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_tooltip(Some(format!("零界零信任WebVPN · {}", text)));
    }
}

/// 追加一行到后端日志文件（用于白屏/启动异常排查；失败不影响主流程）
fn append_log(path: &PathBuf, text: &str) {
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{}", text.trim_end());
    }
}

/// 定位运行时资源目录（绿色版 / MSIX 包 / NSIS 安装目录通用）
fn locate_resource_dir(app: &AppHandle) -> PathBuf {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("resources").join("app"));
            candidates.push(dir.join("app"));
        }
    }
    if let Ok(dir) = app.path().resolve("resources/app", tauri::path::BaseDirectory::Resource) {
        candidates.push(dir);
    }
    for c in &candidates {
        if c.join("server").join("src").join("index.js").exists() {
            return c.clone();
        }
    }
    candidates
        .into_iter()
        .next()
        .unwrap_or_else(|| PathBuf::from("resources").join("app"))
}

/// 桌面端自绘标题栏的窗口控制命令（前端 TitleBar.vue 通过 IPC 调用）
/// action: minimize（最小化）| toggle_maximize（最大化/还原）| close（关闭，隐藏到托盘）| start_dragging（按住标题栏拖动）
#[tauri::command]
fn win_control(window: tauri::WebviewWindow, action: String) -> Result<(), String> {
    match action.as_str() {
        "minimize" => window.minimize().map_err(|e| e.to_string()),
        "toggle_maximize" => {
            if window.is_maximized().unwrap_or(false) {
                window.unmaximize().map_err(|e| e.to_string())
            } else {
                window.maximize().map_err(|e| e.to_string())
            }
        }
        "close" => window.close().map_err(|e| e.to_string()),
        "start_dragging" => window.start_dragging().map_err(|e| e.to_string()),
        _ => Ok(()),
    }
}

/// 查询主窗口是否处于最大化状态（自绘标题栏切换「最大化 / 还原」图标）
#[tauri::command]
fn win_state(window: tauri::WebviewWindow) -> bool {
    window.is_maximized().unwrap_or(false)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 已有实例则唤醒它并退出，避免重复启动多个后端共用同一 SQLite 文件
    if !claim_single_instance() {
        return;
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            win_control,
            win_state,
            open_app_window,
            open_external_url
        ])
        // 关闭主窗口时仅隐藏到系统托盘（托盘「退出」才真正结束程序）；
        // 内网应用子窗口允许正常关闭，不拦截 CloseRequested。
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();
            let _ = APP_HANDLE.set(handle.clone());

            // 资源目录：随安装包释放的 server 与 web/dist
            let resource_dir = locate_resource_dir(&handle);
            let server_entry = resource_dir.join("server").join("src").join("index.js");
            let static_dir = resource_dir.join("web").join("dist");

            // 数据目录：写入用户 AppData（绿色 / MSIX 均无需写安装目录）
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| {
                    std::env::var("LOCALAPPDATA")
                        .map(PathBuf::from)
                        .unwrap_or_else(|_| PathBuf::from("."))
                        .join("Zerobound")
                });
            fs::create_dir_all(&data_dir).ok();
            let db_path = data_dir.join("portal.db");
            let runtime_file = data_dir.join("runtime.json");
            // 清理上次运行残留，避免启动时读到过期端口
            let _ = fs::remove_file(&runtime_file);

            // 后端日志落盘（AppData/logs/backend.log）：release 版没有控制台，白屏/崩溃时便于排查
            let log_dir = data_dir.join("logs");
            fs::create_dir_all(&log_dir).ok();
            let log_file = log_dir.join("backend.log");
            if let Ok(md) = fs::metadata(&log_file) {
                if md.len() > 2 * 1024 * 1024 {
                    let _ = fs::write(&log_file, b"");
                }
            }
            append_log(&log_file, "==== ztportal 启动 ====");

            if !server_entry.exists() {
                eprintln!("[ztportal] 后端入口缺失: {:?}", server_entry);
            }

            // ---------- 系统托盘（右下角图标状态） ----------
            let status_item = MenuItem::with_id(&handle, "status", "启动中…", false, None::<&str>)?;
            let show_item = MenuItem::with_id(&handle, "show", "打开主窗口", true, None::<&str>)?;
            let browser_item = MenuItem::with_id(&handle, "browser", "在浏览器中打开", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(&handle)?;
            let quit_item = MenuItem::with_id(&handle, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(&handle, &[&show_item, &browser_item, &status_item, &sep, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id("main")
                .tooltip("零界零信任WebVPN · 启动中…")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show_main_window(app),
                    "browser" => open_in_browser(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| match event {
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    }
                    | TrayIconEvent::DoubleClick { .. } => show_main_window(tray.app_handle()),
                    _ => {}
                });
            if let Some(icon) = handle.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(&handle)?;

            app.manage(BackendState {
                child: Mutex::new(None),
                runtime_file: runtime_file.clone(),
                status_item: Mutex::new(Some(status_item)),
            });

            // ---------- 启动内置 Node 后端 sidecar ----------
            // 不再固定传 PORT/HOST：后端读取后台保存的绑定 IP/端口，
            // 并把实际监听信息写入 runtime_file 供托盘与窗口使用。
            let sidecar = app.shell().sidecar("node-server")?;
            let (mut rx, child) = sidecar
                .args([server_entry.to_string_lossy().to_string()])
                .env("ZT_DESKTOP", "1")
                .env("ZT_RUNTIME_FILE", runtime_file.to_string_lossy().to_string())
                .env("DB_PATH", db_path.to_string_lossy().to_string())
                .env("STATIC_DIR", static_dir.to_string_lossy().to_string())
                .env("SECURE_COOKIE", "0")
                .env("TRUST_PROXY", "0")
                .current_dir(&resource_dir)
                .spawn()?;

            if let Some(state) = handle.try_state::<BackendState>() {
                *state.child.lock().unwrap() = Some(child);
            }

            // 转发后端日志（同时落盘）；后端意外退出时在托盘提示
            let log_handle = handle.clone();
            let log_path = log_file.clone();
            tauri::async_runtime::spawn(async move {
                use tauri_plugin_shell::process::CommandEvent;
                while let Some(event) = rx.recv().await {
                    match event {
                        CommandEvent::Stdout(line) => {
                            let text = String::from_utf8_lossy(&line).to_string();
                            println!("[backend] {}", text);
                            append_log(&log_path, &format!("[out] {}", text));
                        }
                        CommandEvent::Stderr(line) => {
                            let text = String::from_utf8_lossy(&line).to_string();
                            eprintln!("[backend] {}", text);
                            append_log(&log_path, &format!("[err] {}", text));
                        }
                        CommandEvent::Terminated(payload) => {
                            eprintln!("[ztportal] 后端进程已退出: {:?}", payload.code);
                            append_log(&log_path, &format!("[ztportal] 后端进程已退出: code={:?}", payload.code));
                            update_status(&log_handle, "后端已停止", None);
                            break;
                        }
                        _ => {}
                    }
                }
            });

            // ---------- 后端就绪后创建主窗口 ----------
            let ready_handle = handle.clone();
            let ready_runtime = runtime_file.clone();
            thread::spawn(move || {
                match wait_runtime(&ready_runtime, 20_000) {
                    Some(info) => {
                        let detail = format!("{}:{}", info.connect_host, info.port);
                        update_status(&ready_handle, "运行中", Some(&detail));
                        let url = format!("{}/login", info.url.trim_end_matches('/'));
                        let window_handle = ready_handle.clone();
                        let _ = ready_handle.run_on_main_thread(move || {
                            match WebviewWindowBuilder::new(
                                &window_handle,
                                "main",
                                WebviewUrl::External(url.parse().unwrap()),
                            )
                            .title("零界零信任WebVPN · 应用安全接入门户")
                            .inner_size(1280.0, 820.0)
                            .min_inner_size(940.0, 620.0)
                            .center()
                            .resizable(true)
                            // 无边框窗口 + 系统阴影：标题栏由前端 TitleBar.vue 自绘（更接近原生桌面应用）
                            // 拖动、边缘缩放与最大化不遮挡任务栏由 tao/Windows 命中测试处理
                            .decorations(false)
                            .shadow(true)
                            .build()
                            {
                                Ok(_) => {}
                                Err(e) => eprintln!("[ztportal] 创建窗口失败: {}", e),
                            }
                        });

                        // 监听 runtime.json 变化：后台热切换端口/IP 后更新托盘并让窗口跳到新地址
                        let watch_handle = ready_handle.clone();
                        let watch_runtime = ready_runtime.clone();
                        thread::spawn(move || {
                            let mut last_url = info.url.clone();
                            let mut last_detail = detail;
                            loop {
                                thread::sleep(Duration::from_millis(1200));
                                let Some(rt) = read_runtime(&watch_runtime) else { continue };
                                let detail = format!("{}:{}", rt.connect_host, rt.port);
                                if detail != last_detail {
                                    last_detail = detail.clone();
                                    update_status(&watch_handle, "运行中", Some(&detail));
                                }
                                if rt.url != last_url {
                                    last_url = rt.url.clone();
                                    let base = rt.url.trim_end_matches('/').to_string();
                                    let nav = format!("{}/login", base);
                                    let app_for_nav = watch_handle.clone();
                                    let _ = watch_handle.run_on_main_thread(move || {
                                        if let Some(win) = app_for_nav.get_webview_window("main") {
                                            // 前端保存端口后可能已通过 location.href 自行跳到新地址；
                                            // 此时若再 navigate 会打断正在进行的页面加载而留下空白页，
                                            // 因此只在窗口仍停留在旧地址时才导航。
                                            let current = win
                                                .url()
                                                .ok()
                                                .map(|u| u.as_str().to_string())
                                                .unwrap_or_default();
                                            if current.starts_with(&base) {
                                                let _ = win.show();
                                                return;
                                            }
                                            if let Ok(parsed) = nav.parse() {
                                                let _ = win.navigate(parsed);
                                                let _ = win.show();
                                            }
                                        }
                                    });
                                }
                            }
                        });
                    }
                    None => {
                        eprintln!("[ztportal] 后端启动超时，请查看日志");
                        update_status(&ready_handle, "后端启动超时", None);
                        ready_handle.exit(1);
                    }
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
