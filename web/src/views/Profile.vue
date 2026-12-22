<template>
  <div class="profile-page">
    <header class="topbar">
      <div class="brand">
        <BrandLogo variant="mark" />
        <span class="brand-text">
          <span class="brand-name">个人中心</span>
          <span class="brand-sub">{{ PRODUCT_NAME_EN }} · {{ BRAND_SLOGAN }}</span>
        </span>
      </div>
      <div class="actions">
        <ThemeSwitcher />
        <el-button text @click="router.push('/portal')">返回门户</el-button>
        <el-button text type="danger" @click="logout">退出</el-button>
      </div>
    </header>
    <main class="portal-main">
      <div class="profile-card">
        <h1 class="page-title">账号与安全</h1>

        <!-- 双因素认证 -->
        <el-card shadow="never" class="mfa-card">
          <template #header>
            <div class="card-head">
              <span><el-icon><CircleCheck /></el-icon> 双因素认证（MFA）</span>
              <el-tag :type="mfa.enabled ? 'success' : 'info'" size="small">{{ mfa.enabled ? '已启用' : '未启用' }}</el-tag>
            </div>
          </template>

          <template v-if="!mfa.enabled">
            <p class="mfa-desc">启用后，登录时除密码外还需输入验证器 App（如 Microsoft Authenticator、Google Authenticator）生成的 6 位动态口令，显著提升账号安全性。</p>
            <el-button type="primary" :loading="setupLoading" @click="startSetup">开始启用</el-button>
          </template>

          <template v-else>
            <el-descriptions :column="2" border size="small" class="mfa-status">
              <el-descriptions-item label="状态"><el-tag type="success" size="small">已启用 · TOTP</el-tag></el-descriptions-item>
              <el-descriptions-item label="恢复码剩余">{{ mfa.remaining }} 个</el-descriptions-item>
              <el-descriptions-item label="强制启用">{{ mfa.forceMfa ? '是（管理员要求）' : '否' }}</el-descriptions-item>
              <el-descriptions-item label="可信设备">{{ mfa.devices.length }} 台</el-descriptions-item>
            </el-descriptions>
            <div class="mfa-actions">
              <el-button size="small" @click="showRecovery">查看/重置恢复码</el-button>
              <el-button size="small" type="danger" plain @click="openDisable">关闭双因素认证</el-button>
            </div>
            <div v-if="mfa.devices.length" class="device-list">
              <div class="device-title">已信任设备</div>
              <div v-for="d in mfa.devices" :key="d.id" class="device-row">
                <span class="device-id">{{ d.device_id }}</span>
                <span class="device-ip">{{ d.ip || '-' }}</span>
                <span class="device-exp">至 {{ fmt(d.expires_at) }}</span>
                <el-button link type="danger" size="small" @click="removeDevice(d.id)">移除</el-button>
              </div>
            </div>
          </template>
        </el-card>

        <!-- 邮箱与验证码 -->
        <el-card shadow="never" class="mfa-card">
          <template #header>
            <div class="card-head">
              <span><el-icon><Message /></el-icon> 邮箱验证码</span>
              <el-tag :type="emailInfo.verified ? 'success' : 'info'" size="small">{{ emailInfo.verified ? '已绑定' : '未绑定' }}</el-tag>
            </div>
          </template>

          <el-alert v-if="!emailInfo.smtpReady" type="info" :closable="false" show-icon style="margin-bottom:14px"
            title="管理员尚未配置 SMTP 邮件服务，暂无法发送邮箱验证码。" />

          <template v-if="emailInfo.verified && !emailForm.editing">
            <el-descriptions :column="2" border size="small" class="mfa-status">
              <el-descriptions-item label="已绑定邮箱">{{ emailInfo.email }}</el-descriptions-item>
              <el-descriptions-item label="登录二次验证">
                <el-switch v-model="emailInfo.emailMfa" :disabled="!emailInfo.smtpReady || !emailInfo.loginEnabled || togglingEmailMfa"
                  @change="toggleEmailMfa" />
                <span class="text-muted" style="margin-left:8px">{{ emailInfo.emailMfa ? '已开启' : '未开启' }}</span>
              </el-descriptions-item>
            </el-descriptions>
            <p class="mfa-desc" style="margin-top:12px">
              开启后，登录二次验证时可直接选择「邮箱验证码」，系统会向该邮箱发送 6 位验证码（10 分钟内有效、仅可使用一次），无需安装验证器 App。
            </p>
            <div class="mfa-actions">
              <el-button size="small" :disabled="!emailInfo.smtpReady" @click="startEditEmail">更换邮箱</el-button>
              <el-button size="small" type="danger" plain @click="unbindEmail">解绑邮箱</el-button>
            </div>
          </template>

          <template v-else>
            <p class="mfa-desc">
              {{ emailInfo.verified ? '更换邮箱需重新验证，原邮箱的登录验证码将立即失效。' : '绑定并验证邮箱后，可用于接收登录二次验证码，作为验证器之外的第二验证方式。' }}
            </p>
            <el-form :model="emailForm" label-width="90px" style="max-width:520px">
              <el-form-item label="邮箱地址">
                <div class="email-row">
                  <el-input v-model="emailForm.email" placeholder="name@example.com" :disabled="!emailInfo.smtpReady" />
                  <el-button type="primary" plain :disabled="!emailInfo.smtpReady || emailCooldown > 0" :loading="sendingBind" @click="sendBindCode">
                    {{ emailCooldown > 0 ? `${emailCooldown}s 后重发` : '发送验证码' }}
                  </el-button>
                </div>
              </el-form-item>
              <el-form-item label="邮箱验证码">
                <el-input v-model="emailForm.code" maxlength="6" placeholder="6 位验证码" style="max-width:220px"
                  @input="emailForm.code = emailForm.code.replace(/\D/g, '')" />
              </el-form-item>
              <el-form-item>
                <el-button type="primary" :loading="savingBind" :disabled="!emailForm.code" @click="confirmBindEmail">确认绑定</el-button>
                <el-button v-if="emailInfo.verified" @click="emailForm.editing = false">取消</el-button>
              </el-form-item>
            </el-form>
          </template>
        </el-card>

        <!-- 修改密码 -->
        <el-card shadow="never" style="margin-bottom:20px">
          <template #header>修改登录密码</template>
          <el-form :model="pw" label-width="90px" style="max-width:460px">
            <el-form-item label="原密码">
              <el-input v-model="pw.oldPassword" type="password" show-password />
            </el-form-item>
            <el-form-item label="新密码">
              <el-input v-model="pw.newPassword" type="password" show-password />
              <div class="text-muted" style="line-height:1.4;margin-top:4px">{{ passwordHint }}</div>
            </el-form-item>
            <el-form-item>
              <el-button type="primary" :loading="saving" @click="savePassword">保存修改</el-button>
            </el-form-item>
          </el-form>
        </el-card>

        <el-card shadow="never">
          <template #header>最近登录记录</template>
          <el-table :data="logs" size="small" v-loading="loading">
            <el-table-column prop="createdAt" label="时间" width="170" />
            <el-table-column prop="ip" label="源 IP" width="140" />
            <el-table-column prop="result" label="结果" width="90">
              <template #default="{ row }">
                <el-tag :type="row.result === 'success' ? 'success' : 'danger'" size="small">
                  {{ row.result === 'success' ? '成功' : '失败' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="reason" label="说明" />
          </el-table>
        </el-card>
      </div>
    </main>

    <AppFooter />

    <!-- MFA 启用向导 -->
    <el-dialog v-model="setupVisible" title="启用双因素认证" width="460px" :close-on-click-modal="false">
      <ol class="setup-steps">
        <li>用验证器 App 扫描下方二维码，或手动输入密钥</li>
        <li>输入验证器显示的 6 位验证码完成绑定</li>
        <li>妥善保存恢复码（仅显示一次）</li>
      </ol>
      <div class="qr-wrap">
        <div class="qr-code">
          <img v-if="qrUrl" :src="qrUrl" alt="双因素认证绑定二维码" width="190" height="190" />
        </div>
        <div class="secret-box">
          <div class="secret-label">手动输入密钥（无法扫码时使用）</div>
          <code>{{ setup.secret }}</code>
          <el-button link size="small" @click="copySecret">复制密钥</el-button>
        </div>
      </div>
      <el-input v-model="setup.code" maxlength="6" placeholder="输入 6 位验证码" class="otp-verify"
        @input="setup.code = setup.code.replace(/\D/g,'')" />
      <template #footer>
        <el-button @click="setupVisible = false">取消</el-button>
        <el-button type="primary" :loading="setupLoading" @click="confirmSetup">确认启用</el-button>
      </template>
    </el-dialog>

    <!-- 恢复码弹窗 -->
    <el-dialog v-model="recoveryVisible" title="恢复码" width="460px">
      <p class="mfa-desc">恢复码用于在丢失验证器时登录，每个仅可使用一次。请妥善离线保存。</p>
      <div class="recovery-grid">
        <code v-for="c in recoveryCodes" :key="c">{{ c }}</code>
      </div>
      <template #footer>
        <el-button @click="recoveryVisible = false">我已保存</el-button>
        <el-button type="primary" :loading="setupLoading" @click="regenerateCodes">重新生成</el-button>
      </template>
    </el-dialog>

    <!-- 关闭 MFA 弹窗 -->
    <el-dialog v-model="disableVisible" title="关闭双因素认证" width="420px">
      <el-form :model="disable" label-width="100px">
        <el-form-item label="登录密码"><el-input v-model="disable.password" type="password" show-password /></el-form-item>
        <el-form-item label="动态口令"><el-input v-model="disable.code" maxlength="6" placeholder="验证码或恢复码" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="disableVisible = false">取消</el-button>
        <el-button type="danger" :loading="setupLoading" @click="confirmDisable">确认关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { User, Message } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import ThemeSwitcher from '../components/ThemeSwitcher.vue';
import BrandLogo from '../components/BrandLogo.vue';
import AppFooter from '../components/AppFooter.vue';
import { PRODUCT_NAME_EN, BRAND_SLOGAN } from '../version';
import { api } from '../api';
import { clearSessionCache } from '../router';

const router = useRouter();
const pw = reactive({ oldPassword: '', newPassword: '' });
const passwordHint = ref('密码至少 8 位，且包含 2 类字符');
const logs = ref([]);
const loading = ref(true);
const saving = ref(false);
const setupLoading = ref(false);

const mfa = reactive({ enabled: false, forceMfa: false, remaining: 0, devices: [] });
const setupVisible = ref(false);
const setup = reactive({ setupToken: '', secret: '', uri: '', code: '' });
const qrUrl = ref('');
const recoveryVisible = ref(false);
const recoveryCodes = ref([]);
const disableVisible = ref(false);
const disable = reactive({ password: '', code: '' });

// 邮箱与验证码
const emailInfo = reactive({ email: '', verified: false, emailMfa: false, smtpReady: false, loginEnabled: false });
const emailForm = reactive({ email: '', code: '', editing: false });
const emailCooldown = ref(0);
const sendingBind = ref(false);
const savingBind = ref(false);
const togglingEmailMfa = ref(false);
let emailTimer = null;

function fmt(ts) {
  return ts ? new Date(ts * 1000).toLocaleString('zh-CN', { hour12: false }) : '-';
}

async function load() {
  try {
    const [logData, mfaData, sessionData, emailData] = await Promise.all([
      api.myLoginLogs({ limit: 20 }), api.myMfa(), api.session(), api.myEmail(),
    ]);
    logs.value = logData.logs;
    mfa.enabled = mfaData.enabled;
    mfa.forceMfa = mfaData.forceMfa;
    mfa.devices = mfaData.devices || [];
    emailInfo.email = emailData.email || '';
    emailInfo.verified = Boolean(emailData.verified);
    emailInfo.emailMfa = Boolean(emailData.emailMfa);
    emailInfo.smtpReady = Boolean(emailData.smtpReady);
    emailInfo.loginEnabled = Boolean(emailData.loginEnabled);
    if (!emailForm.editing) emailForm.email = emailInfo.email;
    const rules = sessionData.settings?.passwordRules;
    if (rules) {
      passwordHint.value = `密码至少 ${rules.minLen} 位${rules.minClasses ? `，且包含 ${rules.minClasses} 类字符（小写/大写/数字/符号）` : '（未限制字符类别）'}`;
    }
    if (mfa.enabled) {
      const rc = await api.mfaRecoveryCodes();
      mfa.remaining = rc.remaining;
    }
  } catch { /* ignore */ } finally {
    loading.value = false;
  }
}

async function startSetup() {
  setupLoading.value = true;
  try {
    const data = await api.mfaSetup();
    setup.setupToken = data.setupToken;
    setup.secret = data.secret;
    setup.uri = data.uri;
    setup.code = '';
    qrUrl.value = api.mfaQrUrl(data.setupToken);
    setupVisible.value = true;
  } catch { /* ignore */ } finally {
    setupLoading.value = false;
  }
}

async function copySecret() {
  try { await navigator.clipboard.writeText(setup.secret); ElMessage.success('已复制'); }
  catch { ElMessage.warning('复制失败，请手动选择'); }
}

async function confirmSetup() {
  if (!/^\d{6}$/.test(setup.code)) { ElMessage.warning('请输入 6 位验证码'); return; }
  setupLoading.value = true;
  try {
    const data = await api.mfaEnable({ setupToken: setup.setupToken, code: setup.code });
    setupVisible.value = false;
    recoveryCodes.value = data.recoveryCodes;
    recoveryVisible.value = true;
    ElMessage.success('双因素认证已启用');
    await load();
  } catch { /* ignore */ } finally {
    setupLoading.value = false;
  }
}

async function showRecovery() {
  const { value } = await ElMessageBox.prompt(
    '查看恢复码将同时重置全部旧码。请输入当前动态口令以验证身份：', '查看/重置恢复码',
    { inputPattern: /^\d{6}$/, inputErrorMessage: '请输入 6 位动态口令' },
  ).catch(() => ({ value: null }));
  if (!value) return;
  setupLoading.value = true;
  try {
    const data = await api.mfaRegenerateCodes({ code: value });
    recoveryCodes.value = data.recoveryCodes;
    recoveryVisible.value = true;
    await load();
  } catch { /* ignore */ } finally {
    setupLoading.value = false;
  }
}

async function regenerateCodes() {
  const { value } = await ElMessageBox.prompt('请输入当前动态口令以重新生成恢复码', '验证身份', {
    inputPattern: /^\d{6}$/, inputErrorMessage: '请输入 6 位动态口令',
  }).catch(() => ({ value: null }));
  if (!value) return;
  setupLoading.value = true;
  try {
    const data = await api.mfaRegenerateCodes({ code: value });
    recoveryCodes.value = data.recoveryCodes;
    ElMessage.success('恢复码已重新生成，旧码已失效');
    await load();
  } catch { /* ignore */ } finally {
    setupLoading.value = false;
  }
}

async function openDisable() {
  disable.password = '';
  disable.code = '';
  disableVisible.value = true;
}

async function confirmDisable() {
  if (!disable.password) { ElMessage.warning('请输入登录密码'); return; }
  setupLoading.value = true;
  try {
    await api.mfaDisable(disable);
    disableVisible.value = false;
    ElMessage.success('双因素认证已关闭');
    await load();
  } catch { /* ignore */ } finally {
    setupLoading.value = false;
  }
}

async function removeDevice(id) {
  try {
    await api.mfaRemoveDevice(id);
    ElMessage.success('设备已移除');
    await load();
  } catch { /* ignore */ }
}

async function savePassword() {
  if (!pw.oldPassword || !pw.newPassword) {
    ElMessage.warning('请填写原密码和新密码');
    return;
  }
  saving.value = true;
  try {
    await api.changePassword(pw);
    ElMessage.success('密码修改成功');
    pw.oldPassword = '';
    pw.newPassword = '';
  } catch { /* ignore */ } finally {
    saving.value = false;
  }
}

// ---------- 邮箱与验证码 ----------
function startEditEmail() {
  emailForm.editing = true;
  emailForm.email = '';
  emailForm.code = '';
  emailCooldown.value = 0;
  clearInterval(emailTimer);
}

function startBindCooldown(seconds) {
  emailCooldown.value = seconds;
  clearInterval(emailTimer);
  emailTimer = setInterval(() => {
    emailCooldown.value -= 1;
    if (emailCooldown.value <= 0) {
      emailCooldown.value = 0;
      clearInterval(emailTimer);
    }
  }, 1000);
}

async function sendBindCode() {
  if (!emailForm.email) { ElMessage.warning('请输入邮箱地址'); return; }
  sendingBind.value = true;
  try {
    const res = await api.sendBindEmail({ email: emailForm.email });
    ElMessage.success(`验证码已发送至 ${res.maskedEmail || emailForm.email}`);
    startBindCooldown(Number(res.cooldown) || 60);
  } catch { /* 错误提示由请求拦截器统一弹出 */ } finally {
    sendingBind.value = false;
  }
}

async function confirmBindEmail() {
  if (!/^\d{6}$/.test(emailForm.code)) { ElMessage.warning('请输入 6 位邮箱验证码'); return; }
  savingBind.value = true;
  try {
    await api.verifyBindEmail({ code: emailForm.code });
    ElMessage.success('邮箱绑定成功，已开启邮箱验证码登录');
    emailForm.editing = false;
    emailForm.code = '';
    emailCooldown.value = 0;
    clearInterval(emailTimer);
    await load();
  } catch { /* 错误提示由请求拦截器统一弹出 */ } finally {
    savingBind.value = false;
  }
}

async function toggleEmailMfa(enabled) {
  togglingEmailMfa.value = true;
  try {
    await api.setEmailMfa({ enabled });
    ElMessage.success(enabled ? '已开启邮箱验证码登录' : '已关闭邮箱验证码登录');
  } catch {
    emailInfo.emailMfa = !enabled; // 失败回滚开关状态
  } finally {
    togglingEmailMfa.value = false;
  }
}

async function unbindEmail() {
  try {
    await ElMessageBox.confirm('解绑后将无法使用该邮箱接收登录验证码，确认解绑？', '解绑邮箱', { type: 'warning' });
    await api.removeEmail();
    ElMessage.success('邮箱已解绑');
    emailForm.editing = false;
    await load();
  } catch { /* 取消或失败 */ }
}

onBeforeUnmount(() => clearInterval(emailTimer));

async function logout() {
  await api.logout();
  clearSessionCache();
  router.replace('/login');
}

onMounted(load);
</script>

<style scoped>
.profile-page { min-height: 100%; display: flex; flex-direction: column; background: var(--bg-app); }
.profile-page .portal-main { flex: 1 1 auto; width: 100%; }
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.card-head > span { display: inline-flex; align-items: center; gap: 6px; line-height: 1.4; }
.card-head .el-icon { font-size: 16px; flex: none; }
.mfa-card { margin-bottom: 20px; }
.mfa-desc { color: var(--text-secondary, #6b7280); font-size: 13px; line-height: 1.7; margin: 0 0 14px; }
.mfa-status { margin-bottom: 14px; }
.mfa-actions { display: flex; gap: 8px; }
.email-row { display: flex; gap: 10px; width: 100%; align-items: center; }
.email-row .el-button { flex: none; white-space: nowrap; }
.device-list { margin-top: 16px; border-top: 1px solid var(--border, #e5e7eb); padding-top: 12px; }
.device-title { font-size: 13px; font-weight: 600; margin-bottom: 8px; }
.device-row { display: flex; align-items: center; gap: 12px; font-size: 12px; padding: 6px 0; color: var(--text-secondary, #6b7280); }
.device-id { font-family: monospace; flex: 1; }
.device-ip, .device-exp { white-space: nowrap; }
.setup-steps { margin: 0 0 16px; padding-left: 20px; font-size: 13px; line-height: 1.9; color: var(--text-secondary, #6b7280); }
.qr-wrap { display: flex; gap: 16px; align-items: center; margin-bottom: 16px; }
.qr-code {
  flex: none; width: 194px; height: 194px; padding: 2px; box-sizing: border-box;
  display: grid; place-items: center; background: #fff; border: 1px solid var(--border, #e5e7eb); border-radius: 10px;
}
.qr-code img { display: block; width: 190px; height: 190px; }
.secret-box { flex: 1; min-width: 0; }
.secret-label { font-size: 12px; color: var(--text-secondary, #6b7280); margin-bottom: 4px; }
.secret-box code { display: block; word-break: break-all; font-size: 13px; background: var(--bg-surface-2, #f3f4f6); padding: 8px; border-radius: 6px; }
.otp-verify :deep(input) { letter-spacing: 6px; text-align: center; font-size: 18px; }
.recovery-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.recovery-grid code { background: var(--bg-surface-2, #f3f4f6); padding: 8px; border-radius: 6px; text-align: center; font-size: 13px; }
</style>
