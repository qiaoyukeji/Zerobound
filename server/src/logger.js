'use strict';

// 零依赖分级日志：控制台 + 按天滚动文件。数据库审计日志仍由 auth.logAccess / logLogin 负责，
// 这里记录服务运行事件（启动、代理错误、通知失败、配置变更等）。

const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_ROTATIONS = 3;

let currentLevel = String(process.env.LOG_LEVEL || 'info').toLowerCase();
let fileEnabled = process.env.FILE_LOG_ENABLED === '1';
let logDir = process.env.LOG_DIR || path.resolve(__dirname, '..', 'data', 'logs');
let currentDay = '';
let currentFile = '';

function normalizedLevel(level) {
  return Object.prototype.hasOwnProperty.call(LEVELS, level) ? level : 'info';
}

function dayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function filePathFor(day) {
  return path.join(logDir, `portal-${day}.log`);
}

function rotateIfNeeded(file) {
  try {
    if (!fs.existsSync(file) || fs.statSync(file).size < MAX_FILE_BYTES) return;
    for (let i = MAX_ROTATIONS; i >= 1; i -= 1) {
      const from = i === 1 ? file : `${file}.${i - 1}`;
      const to = `${file}.${i}`;
      if (fs.existsSync(from)) {
        try { fs.unlinkSync(to); } catch { /* ignore */ }
        fs.renameSync(from, to);
      }
    }
  } catch { /* 文件轮转失败不影响主流程 */ }
}

function appendFile(line) {
  if (!fileEnabled) return;
  try {
    const day = dayKey();
    if (day !== currentDay) {
      currentDay = day;
      currentFile = filePathFor(day);
    }
    fs.mkdirSync(logDir, { recursive: true });
    rotateIfNeeded(currentFile);
    fs.appendFileSync(currentFile, line + '\n', 'utf8');
  } catch { /* 忽略磁盘写入异常，避免日志影响业务 */ }
}

function format(level, scope, message) {
  const time = new Date().toISOString();
  const text = message instanceof Error
    ? `${message.message}${message.stack ? '\n' + message.stack : ''}`
    : typeof message === 'string' ? message : JSON.stringify(message);
  return { line: `${time} ${level.toUpperCase().padEnd(5)} [${scope}] ${text}`, time, level, scope, message: text };
}

function emit(level, scope, message) {
  if (LEVELS[level] < LEVELS[normalizedLevel(currentLevel)]) return;
  const { line } = format(level, scope, message);
  // 控制台保留既有前缀风格，便于桌面版 Stdout 转发查看
  const write = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  write(line);
  appendFile(line);
}

const logger = {
  debug: (scope, msg) => emit('debug', scope, msg),
  info: (scope, msg) => emit('info', scope, msg),
  warn: (scope, msg) => emit('warn', scope, msg),
  error: (scope, msg) => emit('error', scope, msg),
  levels: LEVELS,
  get level() { return normalizedLevel(currentLevel); },
  get fileEnabled() { return Boolean(fileEnabled); },
  get dir() { return logDir; },
};

function configure(options = {}) {
  if (options.level !== undefined) currentLevel = normalizedLevel(String(options.level));
  if (options.fileEnabled !== undefined) fileEnabled = Boolean(options.fileEnabled);
  if (options.dir) logDir = String(options.dir);
  currentDay = '';
  currentFile = '';
}

/** 读取运行日志文件尾部，返回结构化条目（管理端使用） */
function readRuntimeLogs({ level = '', limit = 200, includeRotated = true } = {}) {
  const max = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const files = [filePathFor(dayKey())];
  if (includeRotated) {
    const yesterday = new Date(Date.now() - 86400000);
    files.push(filePathFor(dayKey(yesterday)));
    files.push(`${files[0]}.1`);
  }
  const lines = [];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    try {
      const content = fs.readFileSync(file, 'utf8');
      for (const line of content.split(/\r?\n/).filter(Boolean)) {
        // 兼容多行的 Error stack：以时间戳开头的行才视作新条目
        if (!/^\d{4}-\d{2}-\d{2}T/.test(line)) {
          if (lines.length) lines[lines.length - 1].message += '\n' + line;
          continue;
        }
        const m = line.match(/^(\S+)\s+(\w+)\s+\[([^\]]+)\]\s([\s\S]*)$/);
        if (!m) continue;
        lines.push({ time: m[1], level: m[2].toLowerCase?.() || m[2].toLowerCase(), scope: m[3], message: m[4] });
      }
    } catch { /* ignore */ }
  }
  const filtered = level ? lines.filter((x) => x.level === level.toLowerCase()) : lines;
  return filtered.slice(-max).reverse();
}

/** 清空当天运行日志（管理员操作） */
function clearRuntimeLogs() {
  const file = filePathFor(dayKey());
  try {
    if (fs.existsSync(file)) fs.writeFileSync(file, '', 'utf8');
    return true;
  } catch {
    return false;
  }
}

module.exports = { logger, configure, readRuntimeLogs, clearRuntimeLogs, LEVELS };
