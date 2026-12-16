// 预处理指令：发布构建时隐藏控制台窗口（仅 Windows）
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    ztportal_lib::run();
}
