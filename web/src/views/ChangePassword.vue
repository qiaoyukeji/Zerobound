<template>
  <div class="cp-page">
    <div class="cp-tools">
      <el-button text size="small" @click="backToLogin">返回登录</el-button>
      <ThemeSwitcher />
    </div>

    <div class="cp-card">
      <div class="cp-brand">
        <BrandLogo variant="full" :name="siteName" />
      </div>
      <h1 class="cp-title">首次登录 · 修改初始密码</h1>
      <el-alert
        type="warning" :closable="false" show-icon class="cp-alert"
        title="当前账号仍在使用初始密码，请先设置新密码后再继续使用系统。" />

      <el-form :model="form" label-position="top" @submit.prevent="submit">
        <el-form-item label="当前密码">
          <el-input
            v-model="form.oldPassword" type="password" show-password size="large"
            placeholder="请输入当前密码" autocomplete="current-password" @keyup.enter="submit" />
        </el-form-item>
        <el-form-item label="新密码">
          <el-input
            v-model="form.newPassword" type="password" show-password size="large"
            placeholder="请输入新密码" autocomplete="new-password" @keyup.enter="submit" />
          <div class="cp-hint">{{ passwordHint }}；新密码不能与当前密码相同</div>
        </el-form-item>
        <el-form-item label="确认新密码">
          <el-input
            v-model="form.confirmPassword" type="password" show-password size="large"
            placeholder="请再次输入新密码" autocomplete="new-password" @keyup.enter="submit" />
        </el-form-item>
        <el-button type="primary" size="large" class="cp-submit" :loading="saving" @click="submit">
          保存新密码并进入系统
        </el-button>
      </el-form>

      <div class="cp-footer">修改成功后，登录页的默认账号密码提示将自动隐藏。</div>
    </div>

    <div class="cp-bottom">
      <AppFooter variant="compact" />
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import ThemeSwitcher from '../components/ThemeSwitcher.vue';
import BrandLogo from '../components/BrandLogo.vue';
import AppFooter from '../components/AppFooter.vue';
import { api } from '../api';
import { clearSessionCache } from '../router';

const router = useRouter();
const siteName = ref('零界零信任WebVPN');
const passwordHint = ref('密码至少 8 位，且包含 2 类字符（小写/大写/数字/符号）');
const saving = ref(false);
const form = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' });
const nextPath = ref('/portal');

async function load() {
  try {
    const s = await api.session();
    if (s.settings?.siteName) siteName.value = s.settings.siteName;
    const rules = s.settings?.passwordRules;
    if (rules) {
      passwordHint.value = `密码至少 ${rules.minLen} 位${rules.minClasses ? `，且包含 ${rules.minClasses} 类字符（小写/大写/数字/符号）` : '（未限制字符类别）'}`;
    }
    if (!s.user) { router.replace('/login'); return; }
    // 已改密（或管理员重置后已完成）直接进入对应主页，不重复停留
    if (!s.user.mustChangePassword) {
      router.replace(s.user.isAdmin ? '/admin' : '/portal');
      return;
    }
    nextPath.value = s.user.mfaRequired ? '/profile' : (s.user.isAdmin ? '/admin' : '/portal');
  } catch {
    router.replace('/login');
  }
}

async function submit() {
  if (!form.oldPassword || !form.newPassword) {
    ElMessage.warning('请填写当前密码和新密码');
    return;
  }
  if (form.newPassword !== form.confirmPassword) {
    ElMessage.warning('两次输入的新密码不一致');
    return;
  }
  if (form.newPassword === form.oldPassword) {
    ElMessage.warning('新密码不能与当前密码相同');
    return;
  }
  saving.value = true;
  try {
    await api.changePassword({ oldPassword: form.oldPassword, newPassword: form.newPassword });
    clearSessionCache();
    ElMessage.success('初始密码已修改，请使用新密码继续');
    router.replace(nextPath.value);
  } catch { /* 错误提示由请求拦截器统一弹出 */ } finally {
    saving.value = false;
  }
}

async function backToLogin() {
  try { await api.logout(); } catch { /* ignore */ }
  clearSessionCache();
  router.replace('/login');
}

onMounted(load);
</script>

<style scoped>
.cp-page {
  min-height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center;
  padding: 32px 16px; background: var(--bg-page, #f5f6f8); position: relative;
}
.cp-tools { position: absolute; top: 16px; right: 20px; display: flex; align-items: center; gap: 6px; }
.cp-card {
  width: 100%; max-width: 440px; padding: 28px 30px 22px; box-sizing: border-box;
  background: var(--bg-surface, #fff); border: 1px solid var(--border, #e5e7eb);
  border-radius: var(--radius-md, 12px); box-shadow: var(--shadow-2, 0 8px 28px rgba(15, 23, 42, 0.08));
}
.cp-brand { display: flex; justify-content: center; margin-bottom: 14px; }
.cp-title { margin: 0 0 14px; text-align: center; font-size: 19px; font-weight: 600; color: var(--text-primary, #111827); }
.cp-alert { margin-bottom: 16px; }
.cp-hint { margin-top: 4px; font-size: 12px; line-height: 1.5; color: var(--text-tertiary, #6b7280); }
.cp-submit { width: 100%; margin-top: 4px; }
.cp-footer { margin-top: 14px; text-align: center; font-size: 12px; color: var(--text-tertiary, #6b7280); }
.cp-bottom { width: 100%; max-width: 860px; margin-top: 14px; }
</style>
