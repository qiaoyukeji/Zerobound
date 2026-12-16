'use strict';

/**
 * 异常告警模块：检测异常登录/高频访问 → 落库 → 多通道通知（Webhook / SMTP 邮件）。
 * Webhook 使用 Node 内置 fetch，无新增依赖；邮件使用 nodemailer（缺失时自动降级为仅落库）。
 */
const { db, getSetting, setSetting, nowSec } = require('./db');
const { logger } = require('./logger');

const { sendMail } = require('./smtp');

// 内存态：高频访问滑动窗口 + 告警去重
const freqWindows = new Map(); // key -> { times: number[], lastAlert: number }
const alertDedupe = new Map(); // key -> lastAlertTs

function throttle(key, intervalSec) {
  const now = Date.now();
  const last = alertDedupe.get(key) || 0;
  if (now - last < intervalSec * 1000) return false;
  alertDedupe.set(key, now);
  return true;
}

/**
 * 写入告警并尝试通知。
 * @param {object} opts {type, severity, title, detail, username, ip, appId, appName}
 */
function raise(opts) {
  const dedupeKey = `${opts.type}|${opts.username || ''}|${opts.ip || ''}|${opts.appId || 0}`;
  if (!throttle(dedupeKey, 60)) return null; // 同类 60 秒内不重复
  const info = db.prepare(`
    INSERT INTO alerts (type, severity, title, detail, username, ip, app_id, app_name, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(opts.type || 'other').slice(0, 40),
    String(opts.severity || 'warning').slice(0, 20),
    String(opts.title || '安全告警').slice(0, 200),
    String(opts.detail || '').slice(0, 1000),
    String(opts.username || '').slice(0, 100),
    String(opts.ip || '').slice(0, 100),
    Number(opts.appId || 0),
    String(opts.appName || '').slice(0, 100),
    nowSec(),
  );
  const id = Number(info.lastInsertRowid);
  setImmediate(() => notify(id).catch((err) => logger.error('alert', `通知失败: ${err.message}`)));
  return id;
}

async function notify(alertId) {
  const row = db.prepare('SELECT * FROM alerts WHERE id = ?').get(alertId);
  if (!row) return;
  const text = `【${row.severity === 'critical' ? '严重' : '警告'}】${row.title}\n账号：${row.username || '-'}\n源IP：${row.ip || '-'}\n时间：${new Date(row.created_at * 1000).toLocaleString('zh-CN', { hour12: false })}\n详情：${row.detail || '-'}`;
  let sent = false;
  try { sent = (await sendWebhook(text, row)) || sent; } catch (e) { logger.error('alert', `webhook: ${e.message}`); }
  try { sent = (await sendEmail(row, text)) || sent; } catch (e) { logger.error('alert', `email: ${e.message}`); }
  if (sent) db.prepare('UPDATE alerts SET notify_sent = 1 WHERE id = ?').run(alertId);
}

async function sendWebhook(text, alert) {
  const url = getSetting('alert_webhook');
  if (!url) return false;
  const type = getSetting('alert_webhook_type') || 'wecom';
  let payload;
  if (type === 'wecom') {
    payload = { msgtype: 'text', text: { content: text } };
  } else if (type === 'dingtalk') {
    payload = { msgtype: 'text', text: { content: text } };
  } else {
    payload = { text, title: alert.title, detail: alert.detail, username: alert.username, ip: alert.ip, type: alert.type, severity: alert.severity };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return res.ok;
  } finally {
    clearTimeout(timer);
  }
}

async function sendEmail(alert, text) {
  const to = getSetting('alert_email');
  const host = getSetting('smtp_host');
  const user = getSetting('smtp_user');
  const pass = getSetting('smtp_pass');
  if (!to || !host || !user || !pass) return false;
  await sendMail({
    host,
    port: Number.parseInt(getSetting('smtp_port') || '465', 10),
    secure: getSetting('smtp_secure') !== '0',
    user, pass,
    from: getSetting('smtp_from') || user,
    to,
    subject: `[御枢零信任WebVPN] ${alert.title}`,
    text,
    timeout: 8000,
  });
  return true;
}

// ---------- 检测辅助 ----------

/** 登录连续失败达到阈值时告警 */
function checkLoginFailures(username, ip, ua) {
  const threshold = Math.max(Number.parseInt(getSetting('alert_login_fail_min') || '3', 10) || 3, 1);
  const since = nowSec() - 10 * 60;
  const n = db.prepare(`
    SELECT COUNT(*) AS n FROM login_logs WHERE username = ? AND result = 'fail' AND created_at >= ?
  `).get(username, since).n;
  if (n >= threshold) {
    raise({ type: 'login_failed', severity: 'warning', title: '登录失败次数异常',
      detail: `账号 ${username} 在 10 分钟内登录失败 ${n} 次（阈值 ${threshold}），UA：${String(ua || '').slice(0, 120)}`,
      username, ip });
  }
}

/** 新设备登录告警 */
function checkNewDevice(user, deviceId, ip, ua) {
  if (deviceId && user.last_device && user.last_device !== deviceId) {
    raise({ type: 'new_device', severity: 'warning', title: '检测到新设备登录',
      detail: `账号 ${user.username} 使用新设备登录。设备指纹：${String(deviceId).slice(0, 40)}，UA：${String(ua || '').slice(0, 120)}`,
      username: user.username, ip });
  }
}

/** 异地登录告警（IP 前三段不同） */
function checkNewIp(user, ip) {
  function prefix(value) { return String(value || '').split('.').slice(0, 3).join('.'); }
  if (ip && user.last_ip && prefix(user.last_ip) !== prefix(ip)) {
    raise({ type: 'new_ip', severity: 'warning', title: '检测到异地登录',
      detail: `账号 ${user.username} 上次来源 ${user.last_ip}，本次 ${ip}`,
      username: user.username, ip });
  }
}

/** 高频访问检测（每用户滑动窗口） */
function checkHighFrequency(user, appId, appName, ip) {
  const threshold = Math.max(Number.parseInt(getSetting('alert_high_freq') || '120', 10) || 120, 1);
  const key = String(user.id);
  const now = Date.now();
  let win = freqWindows.get(key);
  if (!win) { win = { times: [], lastAlert: 0 }; freqWindows.set(key, win); }
  win.times.push(now);
  while (win.times.length && now - win.times[0] > 60000) win.times.shift();
  if (freqWindows.size > 5000) {
    for (const [k, v] of freqWindows) if (!v.times.length) freqWindows.delete(k);
  }
  if (win.times.length === threshold) {
    raise({ type: 'high_freq', severity: 'critical', title: '高频访问告警',
      detail: `账号 ${user.username} 1 分钟内请求应用「${appName || appId}」达 ${win.times.length} 次，已触发阈值 ${threshold}`,
      username: user.username, ip, appId, appName });
  }
}

function updateLoginFootprint(userId, ip, deviceId) {
  db.prepare('UPDATE users SET last_ip = ?, last_device = ? WHERE id = ?')
    .run(String(ip || '').slice(0, 100), String(deviceId || '').slice(0, 200), userId);
}

module.exports = {
  raise, notify, checkLoginFailures, checkNewDevice, checkNewIp,
  checkHighFrequency, updateLoginFootprint,
};
