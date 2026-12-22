<template>
  <div class="login-page">
    <div class="login-tools">
      <t-button v-if="!desktopShell" variant="text" size="small" @click="router.push('/')">返回首页</t-button>
      <ThemeSwitcher />
    </div>

    <div class="login-card-wrap">
      <div class="login-card">
      <div class="login-brand">
        <img class="login-mark" src="/logo-mark.svg" :alt="`${PRODUCT_NAME_EN} 标识`" />
        <h1 class="login-title">{{ siteName }}</h1>
        <div class="login-brand-en">{{ PRODUCT_NAME_EN }} · {{ BRAND_SLOGAN }}</div>
        <p>零信任 WebVPN 应用门户 · 安全接入内网业务</p>
      </div>

      <!-- 默认管理员提示：仅当初始管理员仍使用默认密码且尚未改密时显示，改密后自动隐藏 -->
      <div v-if="defaultAdmin && step === 'password'" class="default-admin-tip">
        <div class="tip-title">首次使用默认管理员账号</div>
        <div class="tip-row">
          <span>账号 <code>{{ defaultAdmin.username }}</code></span>
          <span>密码 <code>{{ defaultAdmin.password }}</code></span>
          <t-button size="small" variant="outline" @click="fillDefaultAdmin">一键填入</t-button>
        </div>
        <div class="tip-note">首次登录后必须修改初始密码，修改完成后本提示自动隐藏。</div>
      </div>

      <!-- 第一步：账号密码（TDesign 表单组件） -->
      <t-form v-if="step === 'password'" :data="form" label-align="top" @submit="submit">
        <t-form-item label="账号" name="username">
          <t-input v-model="form.username" placeholder="请输入账号" size="large" clearable autocomplete="username">
            <template #prefixIcon><TUserIcon /></template>
          </t-input>
        </t-form-item>
        <t-form-item label="密码" name="password">
          <t-input v-model="form.password" type="password" placeholder="请输入密码" size="large" clearable autocomplete="current-password">
            <template #prefixIcon><TLockOnIcon /></template>
          </t-input>
        </t-form-item>
        <t-form-item label="验证码" name="captchaText">
          <div class="captcha-block">
            <div class="captcha-row">
              <t-input v-model="form.captchaText" placeholder="请输入验证码" size="large" />
              <div class="captcha-img" v-html="captchaSvg" @click="loadCaptcha" title="点击刷新验证码" role="img" aria-label="验证码，点击刷新"></div>
            </div>
            <div class="captcha-tip">看不清？点击右侧图片更换一张</div>
          </div>
        </t-form-item>
        <t-button type="submit" theme="primary" size="large" block :loading="loading">登 录</t-button>
      </t-form>

      <!-- 第二步：MFA 二次验证（TDesign 表单组件）：支持验证器动态口令与邮箱验证码两种方式 -->
      <t-form v-else :data="mfaForm" label-align="top" @submit="verifyMfa">
        <div class="mfa-hint">
          <TCheckCircleFilledIcon />
          <span>{{ mfaReason || '请输入验证器中的 6 位动态口令' }}</span>
        </div>

        <!-- 方式切换：仅在账号同时具备 TOTP 与邮箱验证码时显示 -->
        <div v-if="mfaMethods.totp && mfaMethods.email" class="mfa-switch">
          <button type="button" class="switch-item" :class="{ active: mfaMode === 'totp' }" @click="useMode('totp')">验证器动态口令</button>
          <button type="button" class="switch-item" :class="{ active: mfaMode === 'email' }" @click="useMode('email')">邮箱验证码</button>
        </div>

        <template v-if="mfaMode === 'totp'">
          <t-form-item label="动态口令" name="code">
            <t-input
              v-model="mfaForm.code" class="otp-input" size="large" :maxlength="6"
              placeholder="6 位动态口令"
              @change="mfaForm.code = mfaForm.code.replace(/\D/g, '')" />
          </t-form-item>
          <div class="mfa-tip">也可输入恢复码（含短横线）</div>
        </template>

        <template v-else>
          <div class="email-tip">验证码将发送至 <b>{{ maskedEmail || '已绑定邮箱' }}</b>，10 分钟内有效、仅可使用一次。</div>
          <t-form-item label="邮箱验证码" name="code">
            <div class="email-code-row">
              <t-input
                v-model="mfaForm.code" class="otp-input" size="large" :maxlength="6"
                placeholder="6 位邮箱验证码"
                @change="mfaForm.code = mfaForm.code.replace(/\D/g, '')" />
              <t-button
                variant="outline" size="large" class="send-code-btn"
                :disabled="mailCooldown > 0" :loading="sendingMail" @click="sendLoginEmailCode">
                {{ mailCooldown > 0 ? `${mailCooldown}s 后重发` : (mailSent ? '重新发送' : '发送验证码') }}
              </t-button>
            </div>
          </t-form-item>
          <div class="mfa-tip">未收到请检查垃圾邮件，或点击重新发送</div>
        </template>

        <t-checkbox v-model="mfaForm.trustDevice" class="trust-check">信任此设备 30 天内免二次验证</t-checkbox>
        <t-button type="submit" theme="primary" size="large" block :loading="loading" style="margin-top:14px">验 证 并 登 录</t-button>
        <t-button variant="text" block style="margin-top:4px" @click="backToPassword">返回重新登录</t-button>
      </t-form>

      <div class="login-footer">禁止共享账号 · 离席请退出</div>
      </div>
    </div>

    <div class="login-bottom">
      <AppFooter variant="compact" />
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, onBeforeUnmount } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { MessagePlugin } from 'tdesign-vue-next';
// TDesign 通知统一封装：与 Element Plus 的 ElMessage 保持一致的调用手感
const ElMessage = {
  warning: (m) => MessagePlugin.warning(m),
  success: (m) => MessagePlugin.success(m),
  info: (m) => MessagePlugin.info(m),
  error: (m) => MessagePlugin.error(m),
};
import ThemeSwitcher from '../components/ThemeSwitcher.vue';
import AppFooter from '../components/AppFooter.vue';
import { api } from '../api';
import { clearSessionCache } from '../router';
import { isDesktopShell } from '../desktop';
import { PRODUCT_NAME_EN, BRAND_SLOGAN } from '../version';

const router = useRouter();
const route = useRoute();
const desktopShell = isDesktopShell;
const siteName = ref('零界零信任WebVPN');
const captchaSvg = ref('');
const captchaId = ref('');
const loading = ref(false);
const step = ref('password');
const mfaToken = ref('');
const mfaReason = ref('');
const form = reactive({ username: '', password: '', captchaText: '' });
const mfaForm = reactive({ code: '', trustDevice: false });
// 二次验证可用方式：totp=验证器动态口令，email=邮箱验证码
const mfaMethods = reactive({ totp: true, email: false });
const mfaMode = ref('totp');
const maskedEmail = ref('');
const sendingMail = ref(false);
const mailSent = ref(false);
const mailCooldown = ref(0);
let cooldownTimer = null;
// 默认管理员提示（服务端仅在初始管理员仍使用默认密码且尚未首次改密时下发）
const defaultAdmin = ref(null);

function fillDefaultAdmin() {
  if (!defaultAdmin.value) return;
  form.username = defaultAdmin.value.username;
  form.password = defaultAdmin.value.password;
  ElMessage.info('已填入默认管理员账号密码');
}

function readCookie(name) {
  const target = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const item = part.trim();
    if (item.startsWith(target)) {
      try { return decodeURIComponent(item.slice(target.length)); } catch { return ''; }
    }
  }
  return '';
}

/**
 * 设备标识固化在 Cookie（Cookie 按主机名生效、不区分端口）：
 * 桌面版端口可配置/可能顺延，localStorage 按 origin（含端口）隔离会导致每次启动都变成新设备，
 * 「信任此设备 30 天」随之失效；改用 Cookie 后跨端口、跨重启保持稳定。
 */
function deviceId() {
  let id = readCookie('zt_device_id');
  if (!id) {
    id = 'dev-' + (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2));
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `zt_device_id=${encodeURIComponent(id)}; path=/; max-age=${2 * 365 * 86400}; SameSite=Lax${secure}`;
  }
  return id;
}

async function loadCaptcha() {
  try {
    const data = await api.captcha();
    captchaId.value = data.id;
    captchaSvg.value = data.svg;
  } catch { /* 拦截器已提示 */ }
}

function afterLogin(extra) {
  clearSessionCache();
  // 首次登录（或密码被管理员重置后）必须先修改初始密码，服务端同时拦截其它接口
  if (extra?.user?.mustChangePassword) {
    ElMessage.warning('首次登录须先修改初始密码');
    router.replace('/change-password');
    return;
  }
  // 强制 MFA 但尚未绑定：直接进入个人中心完成绑定（服务端已限制该会话不能访问应用）
  if (extra?.mfaEnrollmentRequired) {
    ElMessage.warning('请先完成双因素认证绑定');
    router.replace('/profile');
    return;
  }
  // 域名模式：登录后需先完成跨域会话扇出（在各绑定域名写入本地会话 Cookie），再回到原目标
  if (extra?.ssoSyncUrl) {
    window.location.href = extra.ssoSyncUrl;
    return;
  }
  ElMessage.success('登录成功');
  const redirect = route.query.redirect;
  const safe = typeof redirect === 'string' && redirect.startsWith('/') && !redirect.startsWith('//');
  router.replace(safe ? redirect : '/portal');
}

/** 登录/二次验证请求统一携带回跳路径（域名模式下用于跨域会话同步完成后回到原目标） */
function redirectQuery() {
  const r = route.query.redirect;
  return typeof r === 'string' && r.startsWith('/') && !r.startsWith('//') ? r : '';
}

async function submit() {
  if (!form.username || !form.password) {
    ElMessage.warning('请输入账号和密码');
    return;
  }
  loading.value = true;
  try {
    const res = await api.login({ ...form, captchaId: captchaId.value, deviceId: deviceId(), redirect: redirectQuery() });
    if (res.needMfa) {
      step.value = 'mfa';
      mfaToken.value = res.mfaToken;
      mfaReason.value = res.mfaReason || '';
      mfaForm.code = '';
      mfaForm.trustDevice = false;
      mfaMethods.totp = res.mfaMethods ? Boolean(res.mfaMethods.totp) : true;
      mfaMethods.email = Boolean(res.mfaMethods?.email);
      maskedEmail.value = res.maskedEmail || '';
      mfaMode.value = mfaMethods.totp ? 'totp' : 'email';
      mailSent.value = false;
      mailCooldown.value = 0;
      ElMessage.info('需要进行二次验证');
      // 账号仅开启邮箱验证码时，直接发送验证码，省去一次点击
      if (mfaMode.value === 'email') sendLoginEmailCode();
      return;
    }
    afterLogin(res);
  } catch {
    await loadCaptcha();
    form.captchaText = '';
  } finally {
    loading.value = false;
  }
}

async function verifyMfa() {
  if (!mfaForm.code) {
    ElMessage.warning(mfaMode.value === 'email' ? '请输入邮箱验证码' : '请输入动态口令或恢复码');
    return;
  }
  loading.value = true;
  try {
    const payload = { mfaToken: mfaToken.value, code: mfaForm.code, trustDevice: mfaForm.trustDevice, redirect: redirectQuery() };
    const res = mfaMode.value === 'email'
      ? await api.loginMfaEmailVerify(payload)
      : await api.loginMfa(payload);
    afterLogin(res);
  } catch {
    mfaForm.code = '';
  } finally {
    loading.value = false;
  }
}

/** 切换二次验证方式；切到邮箱验证码且尚未发送时自动触发发送 */
function useMode(mode) {
  if (mfaMode.value === mode) return;
  mfaMode.value = mode;
  mfaForm.code = '';
  if (mode === 'email' && !mailSent.value && mailCooldown.value === 0) sendLoginEmailCode();
}

/** 发送邮箱二次验证码（发送按钮自带 60 秒倒计时，服务端另有冷却与每小时上限） */
async function sendLoginEmailCode() {
  if (sendingMail.value || mailCooldown.value > 0 || !mfaToken.value) return;
  sendingMail.value = true;
  try {
    const res = await api.loginMfaEmailSend({ mfaToken: mfaToken.value });
    mailSent.value = true;
    if (res.maskedEmail) maskedEmail.value = res.maskedEmail;
    startCooldown(Number(res.cooldown) || 60);
    ElMessage.success(`验证码已发送至 ${maskedEmail.value}`);
  } catch { /* 错误提示由请求拦截器统一弹出 */ } finally {
    sendingMail.value = false;
  }
}

function startCooldown(seconds) {
  mailCooldown.value = seconds;
  clearInterval(cooldownTimer);
  cooldownTimer = setInterval(() => {
    mailCooldown.value -= 1;
    if (mailCooldown.value <= 0) {
      mailCooldown.value = 0;
      clearInterval(cooldownTimer);
    }
  }, 1000);
}

function backToPassword() {
  step.value = 'password';
  mfaForm.code = '';
  mailSent.value = false;
  mailCooldown.value = 0;
  clearInterval(cooldownTimer);
  loadCaptcha();
}

onBeforeUnmount(() => clearInterval(cooldownTimer));

onMounted(async () => {
  await loadCaptcha();
  try {
    const s = await api.session();
    if (s.settings?.siteName) siteName.value = s.settings.siteName;
  } catch { /* 未登录时忽略 */ }
  try {
    const hint = await api.loginHint();
    defaultAdmin.value = hint.defaultAdmin || null;
  } catch { /* 忽略，仅影响默认账号提示 */ }
});
</script>

<style scoped>
/* 验证码：输入框与图片留出明确间距，图片略高于输入框便于点击 */
.captcha-block { width: 100%; }
.captcha-row { display: flex; align-items: center; gap: 14px; }
.captcha-row .t-input { flex: 1; min-width: 0; }
.captcha-img {
  width: 132px; height: 44px; flex: none; margin-left: 6px;
  border: 1px solid var(--border); border-radius: var(--radius-sm);
  background: var(--bg-surface-2); overflow: hidden; cursor: pointer;
  transition: border-color var(--dur-1) var(--ease-standard), box-shadow var(--dur-1) var(--ease-standard);
}
.captcha-img:hover { border-color: var(--brand-400); box-shadow: var(--shadow-1); }
.captcha-img svg { display: block; width: 100%; height: 100%; }
.captcha-tip { margin-top: 8px; font-size: 11px; color: var(--text-tertiary); }

.mfa-hint {
  display: flex; align-items: center; gap: 8px;
  padding: 10px 12px; margin-bottom: 16px;
  background: var(--brand-50, #eef2ff); color: var(--brand-700, #4338ca);
  border-radius: var(--radius-sm, 6px); font-size: 13px; line-height: 1.5;
}
.mfa-tip { font-size: 12px; color: var(--text-secondary, #6b7280); margin-top: -10px; margin-bottom: 12px; }
/* 二次验证方式切换（验证器动态口令 / 邮箱验证码） */
.mfa-switch {
  display: flex; gap: 6px; padding: 4px; margin-bottom: 14px;
  background: var(--bg-surface-2, #f3f4f6); border-radius: var(--radius-sm, 8px);
}
.switch-item {
  flex: 1; border: none; background: transparent; cursor: pointer; padding: 8px 10px;
  border-radius: var(--radius-sm, 6px); font-size: 13px; color: var(--text-secondary, #6b7280);
  transition: background var(--dur-1, 0.15s) ease, color var(--dur-1, 0.15s) ease;
}
.switch-item.active {
  background: var(--bg-surface, #fff); color: var(--brand-600, #4f46e5); font-weight: 600;
  box-shadow: var(--shadow-1, 0 1px 2px rgba(0, 0, 0, 0.08));
}
.email-tip {
  font-size: 12px; line-height: 1.6; color: var(--text-secondary, #6b7280);
  background: var(--bg-surface-2, #f3f4f6); padding: 8px 10px; border-radius: var(--radius-sm, 6px);
  margin-bottom: 12px; word-break: break-all;
}
.email-code-row { display: flex; gap: 10px; width: 100%; align-items: center; }
.email-code-row .otp-input { flex: 1; min-width: 0; }
.send-code-btn { flex: none; white-space: nowrap; }
.trust-check { font-size: 13px; }
.otp-input :deep(input) { letter-spacing: 6px; font-size: 20px; text-align: center; font-variant-numeric: tabular-nums; }
.login-brand { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.login-mark { width: 46px; height: 46px; display: block; }
.login-brand-en {
  font-size: 11px; font-weight: 600; letter-spacing: .4px; line-height: 1.45;
  color: var(--brand-500); text-align: center;
}
.login-brand h1.login-title {
  margin: 4px 0 0; font-size: 19px; font-weight: 650; letter-spacing: .2px;
  color: var(--text-primary);
}
.login-ver {
  margin-top: 10px; text-align: center; font-size: 11px;
  color: var(--text-tertiary, #9ca3af); letter-spacing: .3px;
}

.default-admin-tip {
  margin: 0 0 18px; padding: 12px 14px; border-radius: var(--radius-sm, 8px);
  border: 1px dashed var(--brand-400, #818cf8); background: var(--brand-50, #eef2ff);
  font-size: 12px; line-height: 1.6; color: var(--text-secondary, #4b5563);
}
.default-admin-tip .tip-title { font-weight: 600; color: var(--brand-700, #4338ca); margin-bottom: 6px; font-size: 13px; }
.default-admin-tip .tip-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.default-admin-tip code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  background: var(--bg-surface, #fff); border: 1px solid var(--border, #e5e7eb);
  border-radius: 4px; padding: 1px 6px; font-size: 12px; color: var(--text-primary, #111827);
}
.default-admin-tip .tip-note { margin-top: 6px; font-size: 11px; color: var(--text-tertiary, #6b7280); }
</style>
