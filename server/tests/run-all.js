/**
 * 后端回归测试总入口
 * ------------------------------------------------------------------
 * 依次执行 server/tests 下的全部端到端测试套件（各套件自行启动临时端口与临时数据库），
 * 汇总每个套件的退出状态与断言统计。
 *
 * 用法：cd server && npm test
 */
'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const SUITES = [
  'functional-test.js',
  'full-functional-test.js',
  'first-login-test.js',
  'qrcode-test.js',
  'public-apps-test.js',
  'domain-mode-test.js',
  'phase2-test.js',
  'proxy-enhance-test.js',
  'password-policy-test.js',
  'security-test.js',
  'security-audit-test.js',
  'grant-path-test.js',
  'group-announcement-test.js',
  'https-test.js',
  'logger-test.js',
  'email-otp-test.js',
  'service-test.js',
];

const SERVER_DIR = path.join(__dirname, '..');
const results = [];

for (const suite of SUITES) {
  const started = Date.now();
  process.stdout.write(`\n=== ${suite} ===\n`);
  const r = spawnSync(process.execPath, [path.join('tests', suite)], {
    cwd: SERVER_DIR,
    encoding: 'utf8',
    timeout: 180000,
    env: { ...process.env },
  });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  process.stdout.write(out);
  // 各套件输出格式不完全一致：统计 PASS/FAIL 行，并兼容「结果：N/M 通过」「结果: N 通过 / M 失败」等汇总行
  let pass = (out.match(/^PASS\b/gm) || []).length;
  let fail = (out.match(/^FAIL\b/gm) || []).length;
  const m1 = out.match(/结果[：:]\s*(\d+)\s*\/\s*(\d+)\s*通过/);
  const m2 = out.match(/结果[：:]\s*(\d+)\s*通过\s*\/\s*(\d+)\s*失败/);
  const m3 = out.match(/^通过\s*(\d+)\s*\/\s*(\d+)/m);
  if (m1) pass = Math.max(pass, Number(m1[1]));
  if (m2) { pass = Math.max(pass, Number(m2[1])); fail = Math.max(fail, Number(m2[2])); }
  if (m3) pass = Math.max(pass, Number(m3[1]));
  const ok = r.status === 0 && fail === 0;
  const ms = Date.now() - started;
  results.push({ suite, ok, pass, fail, ms, status: r.status });
  console.log(`--> ${suite}: ${ok ? '通过' : '失败'}（PASS ${pass} / FAIL ${fail}，${(ms / 1000).toFixed(1)}s）`);
}

console.log('\n========== 汇总 ==========');
let totalPass = 0;
let totalFail = 0;
let failedSuites = 0;
for (const r of results) {
  totalPass += r.pass;
  totalFail += r.fail;
  if (!r.ok) failedSuites += 1;
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.suite.padEnd(26)} PASS ${String(r.pass).padStart(3)}  FAIL ${String(r.fail).padStart(2)}  ${(r.ms / 1000).toFixed(1)}s`);
}
console.log(`套件：${results.length} 个，失败 ${failedSuites} 个；断言：PASS ${totalPass} / FAIL ${totalFail}`);
process.exit(failedSuites ? 1 : 0);
