<template>
  <div class="login-page">
    <div class="login-tools">
      <t-button variant="text" size="small" @click="router.push('/')">返回首页</t-button>
      <ThemeSwitcher />
    </div>

    <div class="login-card">
      <div class="login-brand">
        <BrandLogo variant="full" :name="siteName" />
        <h1 class="login-title"><VersionInfo variant="badge" /></h1>
        <p>零信任 WebVPN 应用门户 · 安全接入内网业务</p>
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

      <!-- 第二步：MFA 二次验证（TDesign 表单组件） -->
      <t-form v-else :data="mfaForm" label-align="top" @submit="verifyMfa">
        <div class="mfa-hint">
          <TCheckCircleFilledIcon />
          <span>{{ mfaReason || '请输入验证器中的 6 位动态口令' }}</span>
        </div>
        <t-form-item label="动态口令" name="code">
          <t-input
            v-model="mfaForm.code" class="otp-input" size="large" :maxlength="6"
            placeholder="6 位动态口令"
            @change="mfaForm.code = mfaForm.code.replace(/\D/g, '')" />
        </t-form-item>
        <div class="mfa-tip">也可输入恢复码（含短横线）</div>
        <t-checkbox v-model="mfaForm.trustDevice" class="trust-check">信任此设备 30 天内免二次验证</t-checkbox>
        <t-button type="submit" theme="primary" size="large" block :loading="loading" style="margin-top:14px">验 证 并 登 录</t-button>
        <t-button variant="text" block style="margin-top:4px" @click="backToPassword">返回重新登录</t-button>
      </t-form>

      <div class="login-footer">请通过单位统一入口访问 · 禁止共享账号</div>
      <VersionInfo variant="footer" />
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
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
import VersionInfo from '../components/VersionInfo.vue';
import BrandLogo from '../components/BrandLogo.vue';
import { api } from '../api';
import { clearSessionCache } from '../router';

const router = useRouter();
const route = useRoute();
const siteName = ref('零界零信任WebVPN');
const captchaSvg = ref('');
const captchaId = ref('');
const loading = ref(false);
const step = ref('password');
const mfaToken = ref('');
const mfaReason = ref('');
const form = reactive({ username: '', password: '', captchaText: '' });
const mfaForm = reactive({ code: '', trustDevice: false });

function deviceId() {
  let id = localStorage.getItem('zt_device_id');
  if (!id) {
    id = 'dev-' + (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2));
    localStorage.setItem('zt_device_id', id);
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
  // 强制 MFA 但尚未绑定：直接进入个人中心完成绑定（服务端已限制该会话不能访问应用）
  if (extra?.mfaEnrollmentRequired) {
    ElMessage.warning('请先完成双因素认证绑定');
    router.replace('/profile');
    return;
  }
  ElMessage.success('登录成功');
  const redirect = route.query.redirect;
  const safe = typeof redirect === 'string' && redirect.startsWith('/') && !redirect.startsWith('//');
  router.replace(safe ? redirect : '/portal');
}

async function submit() {
  if (!form.username || !form.password) {
    ElMessage.warning('请输入账号和密码');
    return;
  }
  loading.value = true;
  try {
    const res = await api.login({ ...form, captchaId: captchaId.value, deviceId: deviceId() });
    if (res.needMfa) {
      step.value = 'mfa';
      mfaToken.value = res.mfaToken;
      mfaReason.value = res.mfaReason || '';
      mfaForm.code = '';
      ElMessage.info('需要进行二次验证');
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
  if (!mfaForm.code) { ElMessage.warning('请输入动态口令或恢复码'); return; }
  loading.value = true;
  try {
    const res = await api.loginMfa({ mfaToken: mfaToken.value, code: mfaForm.code, trustDevice: mfaForm.trustDevice });
    afterLogin(res);
  } catch {
    mfaForm.code = '';
  } finally {
    loading.value = false;
  }
}

function backToPassword() {
  step.value = 'password';
  mfaForm.code = '';
  loadCaptcha();
}

onMounted(async () => {
  await loadCaptcha();
  try {
    const s = await api.session();
    if (s.settings?.siteName) siteName.value = s.settings.siteName;
  } catch { /* 未登录时忽略 */ }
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
.trust-check { font-size: 13px; }
.otp-input :deep(input) { letter-spacing: 6px; font-size: 20px; text-align: center; font-variant-numeric: tabular-nums; }
.login-brand { display: flex; flex-direction: column; align-items: center; gap: 10px; }
.login-brand h1.login-title { margin: 0; }
.login-brand h1 :deep(.ver-badge) { vertical-align: middle; }
.login-page :deep(.ver-footer) { padding: 6px 16px 0; }
</style>
