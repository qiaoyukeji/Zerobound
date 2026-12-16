//! 零界零信任WebVPN · 单文件绿色版自解压启动器 (SFX stub)
//! ------------------------------------------------------------------
//! 用 Rust 标准库实现，零外部依赖。原理：
//!   本 exe 尾部附加 [32B marker][ZIP 数据]：
//!     marker[0..8]  = 魔数 "ZTPORTAL"
//!     marker[8..16] = ZIP 长度 (u64 LE)
//!     marker[16..24]= ZIP 起始偏移 (u64 LE)
//!     marker[24..32]= 版本字符串 (ASCII, 0 结尾)，用于独立解压目录
//!   运行时读取 marker → 提取 ZIP → 用系统 tar.exe 解压到
//!   %LOCALAPPDATA%\ZeroboundPortable → 启动其中的 ztportal.exe。
//!   已解压过则跳过解压，二次双击秒开。

#![cfg_attr(windows, windows_subsystem = "windows")]

use std::env;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};

const MAGIC: &[u8; 8] = b"ZTPORTAL";
const MARKER_SIZE: usize = 32;

fn locate_payload(self_path: &PathBuf) -> Option<(u64, u64, String)> {
    let mut f = File::open(self_path).ok()?;
    let size = f.metadata().ok()?.len();
    if size < MARKER_SIZE as u64 {
        return None;
    }
    f.seek(SeekFrom::Start(size - MARKER_SIZE as u64)).ok()?;
    let mut marker = [0u8; MARKER_SIZE];
    f.read_exact(&mut marker).ok()?;
    if &marker[0..8] != MAGIC {
        return None;
    }
    let zip_len = u64::from_le_bytes(marker[8..16].try_into().ok()?);
    let zip_off = u64::from_le_bytes(marker[16..24].try_into().ok()?);
    if zip_len == 0 || zip_off >= size || zip_off + zip_len > size {
        return None;
    }
    if zip_off + zip_len + MARKER_SIZE as u64 != size {
        return None;
    }
    // 24..31 为版本字符串（ASCII，0 结尾），用于构造独立解压目录
    let ver_bytes = &marker[24..32];
    let ver_end = ver_bytes.iter().position(|&b| b == 0).unwrap_or(ver_bytes.len());
    let version = String::from_utf8_lossy(&ver_bytes[..ver_end]).to_string();
    Some((zip_off, zip_len, version))
}

fn extract_zip(self_path: &PathBuf, off: u64, len: u64, out_path: &PathBuf) -> std::io::Result<()> {
    let mut input = File::open(self_path)?;
    input.seek(SeekFrom::Start(off))?;
    let mut output = File::create(out_path)?;
    let mut remain = len;
    // 用堆分配避免栈溢出（栈上放 1MB 数组会触发 STATUS_STACK_OVERFLOW）
    let mut buf = vec![0u8; 1024 * 1024];
    while remain > 0 {
        let want = std::cmp::min(remain, buf.len() as u64) as usize;
        let n = input.read(&mut buf[..want])?;
        if n == 0 {
            break;
        }
        output.write_all(&buf[..n])?;
        remain -= n as u64;
    }
    Ok(())
}

fn show_error(msg: &str) {
    // 通过 PowerShell 弹窗提示；失败则静默（无 GUI 会话环境）
    let ps = format!(
        "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show('{}','零界零信任WebVPN · 启动失败',0,16)",
        msg.replace('\'', "''")
    );
    let _ = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

fn main() {
    let self_path = match env::current_exe() {
        Ok(p) => p,
        Err(_) => {
            show_error("无法定位当前程序路径。");
            std::process::exit(2);
        }
    };

    let (zip_off, zip_len, version) = match locate_payload(&self_path) {
        Some(v) => v,
        None => {
            show_error("自解压数据损坏或不完整，请重新下载安装包。");
            std::process::exit(2);
        }
    };

    let appdata = env::var("LOCALAPPDATA").unwrap_or_else(|_| String::from("C:\\Users\\Public"));
    // 目录名带版本号：不同版本各自独立，避免升级后误启动旧版本
    let dir_name = if version.is_empty() {
        String::from("ZeroboundPortable")
    } else {
        format!("ZeroboundPortable-{}", version)
    };
    let target = PathBuf::from(&appdata).join(dir_name);
    let main_exe = target.join("ztportal.exe");

    if !main_exe.exists() {
        let _ = fs::create_dir_all(&target);
        let tmp_zip = PathBuf::from(&appdata).join("ztportal-payload.zip");
        if extract_zip(&self_path, zip_off, zip_len, &tmp_zip).is_err() {
            show_error("释放内置压缩包失败，请检查磁盘空间。");
            std::process::exit(4);
        }

        let windir = env::var("WINDIR").unwrap_or_else(|_| String::from("C:\\Windows"));
        let tar = PathBuf::from(&windir).join("System32").join("tar.exe");
        let status = Command::new(&tar)
            .arg("-xf")
            .arg(&tmp_zip)
            .arg("-C")
            .arg(&target)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        let _ = fs::remove_file(&tmp_zip);
        match status {
            Ok(s) if s.success() => {}
            _ => {
                show_error("解压应用文件失败，请确认系统 tar.exe 可用。");
                std::process::exit(5);
            }
        }
    }

    let status = Command::new(&main_exe)
        .current_dir(&target)
        .status();
    match status {
        Ok(s) => std::process::exit(s.code().unwrap_or(0)),
        Err(_) => {
            show_error("启动主程序失败，请检查安装目录是否被安全软件拦截。");
            std::process::exit(6);
        }
    }
}
