<template>
  <div>
    <h1 class="page-title">
      系统设置
      <HelpTip content="集中管理系统配置：服务访问（监听端口 / 绑定 IP）、基础安全策略（会话、密码、验证码、日志）、门户公告显示、传输安全（HTTPS 证书 / 强制跳转）、告警阈值与通知渠道（Webhook / 邮件 SMTP）。修改后按提示保存生效。" :width="340" />
    </h1>
    <div style="max-width:760px">
      <!-- 服务访问（门口展示 + 设置）：当前监听端口、绑定 IP 与访问地址 -->
      <el-card shadow="never" class="service-card" v-loading="serviceLoading">
        <template #header>
          <div class="service-head">
            <span class="service-head-title">服务访问 · 端口与关联 IP</span>
            <el-space wrap>
              <el-tag :type="service.desktop ? 'success' : 'primary'" size="small">{{ service.desktop ? '桌面客户端' : '服务器部署' }}</el-tag>
              <el-tag type="info" size="small">监听 {{ service.scheme.toUpperCase() }} · {{ service.host }}:{{ service.port }}</el-tag>
            </el-space>
          </div>
        </template>
        <div class="service-grid">
          <div class="service-urls">
            <div class="service-label">当前可访问地址</div>
            <div v-for="item in service.urls" :key="item.url" class="service-url-row">
              <el-tag size="small" type="info">{{ item.label }}</el-tag>
              <code class="service-url-text">{{ item.url }}</code>
              <el-button text size="small" @click="copyText(item.url)">复制</el-button>
            </div>
            <div class="service-note">当前页面来源：{{ currentOrigin }}（端口 {{ service.port }}）</div>
          </div>
          <el-form :model="form" label-width="92px" class="service-form">
            <el-form-item label="监听端口">
              <el-input-number v-model="form.bindPort" :min="1024" :max="65535" :disabled="Boolean(service.envLocked?.port)" />
              <span class="text-muted" style="margin-left:10px">
                {{ service.envLocked?.port ? `由环境变量 PORT=${service.envValues?.port} 固定` : '1024–65535，保存后立即生效' }}
              </span>
            </el-form-item>
            <el-form-item label="绑定 IP">
              <el-select v-model="form.bindHost" :disabled="Boolean(service.envLocked?.host)" filterable allow-create default-first-option style="width:100%">
                <el-option v-for="opt in hostOptions" :key="opt.value" :value="opt.value" :label="opt.label">
                  <div class="host-opt"><span>{{ opt.label }}</span><small>{{ opt.hint }}</small></div>
                </el-option>
              </el-select>
              <div class="text-muted service-hint">
                {{ service.envLocked?.host ? `由环境变量 HOST=${service.envValues?.host} 固定` : '127.0.0.1 仅本机可访问；0.0.0.0 或指定网卡 IP 可供局域网设备访问' }}
              </div>
            </el-form-item>
            <el-alert v-if="service.desktop" type="info" :closable="false">
              桌面客户端默认 127.0.0.1:18080：不触发防火墙弹窗、不暴露到局域网。改为 0.0.0.0 或局域网 IP 后，同网段设备可用上方局域网地址访问门户。
            </el-alert>
          </el-form>
        </div>
      </el-card>

      <el-card shadow="never">
        <el-tabs v-model="tab">
          <!-- 基础设置 -->
          <el-tab-pane label="基础设置" name="basic">
            <el-form :model="form" label-width="170px" v-loading="loading">
              <el-form-item label="站点名称">
                <el-input v-model="form.siteName" />
              </el-form-item>
              <el-form-item label="会话时长(小时)">
                <el-input-number v-model="form.sessionHours" :min="1" :max="168" />
              </el-form-item>
              <el-form-item label="登录失败锁定阈值">
                <el-input-number v-model="form.maxFailed" :min="3" :max="20" />
                <span class="text-muted" style="margin-left:10px">连续失败达到该次数后锁定账号</span>
              </el-form-item>
              <el-form-item label="锁定时长(分钟)">
                <el-input-number v-model="form.lockMinutes" :min="1" :max="1440" />
              </el-form-item>
              <el-form-item label="密码最小长度">
                <el-input-number v-model="form.passwordMinLen" :min="6" :max="32" />
              </el-form-item>
              <el-form-item label="密码字符类别">
                <el-input-number v-model="form.passwordMinClasses" :min="0" :max="4" />
                <span class="text-muted" style="margin-left:10px">至少包含的字符类别数：小写字母 / 大写字母 / 数字 / 符号。0 表示不限制</span>
              </el-form-item>
              <el-form-item label="启用图形验证码">
                <el-switch v-model="form.captchaEnabled" />
              </el-form-item>
              <el-form-item label="日志保留(天)">
                <el-input-number v-model="form.logRetentionDays" :min="30" :max="3650" />
              </el-form-item>
              <el-form-item label="运行日志级别">
                <el-select v-model="form.logLevel" style="width:160px">
                  <el-option label="DEBUG（最详细）" value="debug" />
                  <el-option label="INFO（推荐）" value="info" />
                  <el-option label="WARN" value="warn" />
                  <el-option label="ERROR" value="error" />
                </el-select>
              </el-form-item>
              <el-form-item label="写入运行日志文件">
                <el-switch v-model="form.fileLogEnabled" />
                <span class="text-muted" style="margin-left:10px">按天滚动写入 data/logs/portal-日期.log，单文件 20MB 轮转</span>
              </el-form-item>
            </el-form>
          </el-tab-pane>

          <!-- 门户文案：自定义员工门户的标题、说明与分区名称 -->
          <el-tab-pane label="门户文案" name="portalCopy">
            <el-form :model="form" label-width="170px">
              <el-alert type="info" :closable="false" style="margin-bottom:14px">
                自定义员工「应用门户」页面上的名称与文字，方便按本单位称谓展示（如「XX集团零信任门户」）。留空的项自动使用默认文案，保存后刷新门户即可看到效果。
              </el-alert>
              <el-form-item label="左上角名称">
                <el-input v-model="form.portalBrandName" maxlength="60" show-word-limit placeholder="留空使用站点名称（默认：零界零信任WebVPN）" />
              </el-form-item>
              <el-form-item label="门户主标题">
                <el-input v-model="form.portalTitle" maxlength="40" show-word-limit placeholder="默认：应用门户" />
              </el-form-item>
              <el-form-item label="门户副标题">
                <el-input v-model="form.portalSubtitle" maxlength="120" show-word-limit placeholder="默认：您可访问以下已授权的内网应用，点击卡片将在新窗口打开" />
              </el-form-item>
              <el-form-item label="公告区标题">
                <el-input v-model="form.portalNoticeTitle" maxlength="20" show-word-limit placeholder="默认：通知公告" />
              </el-form-item>
              <el-form-item label="应用区标题">
                <el-input v-model="form.portalAppsTitle" maxlength="20" show-word-limit placeholder="默认：内网应用" />
              </el-form-item>
              <el-form-item label="门户页脚说明">
                <el-input v-model="form.portalFooterText" maxlength="120" show-word-limit placeholder="选填，如「XX集团信息中心 · 服务电话 0000-0000000」；仅在门户页脚显示" />
              </el-form-item>
            </el-form>
          </el-tab-pane>

          <!-- 门户公告 -->
          <el-tab-pane label="门户公告" name="portal">
            <el-form :model="form" label-width="170px">
              <el-form-item label="门户显示公告">
                <el-switch v-model="form.noticeEnabled" />
                <span class="text-muted" style="margin-left:10px">关闭后用户门户不再展示公告栏</span>
              </el-form-item>
              <el-form-item label="公告内容（旧版兼容）">
                <el-input v-model="form.noticeItems" type="textarea" :rows="6"
                  placeholder="每行一条，格式：标题|正文" />
              </el-form-item>
              <el-alert type="info" :closable="false">
                公告已支持逐条发布、删除与置顶，推荐前往「通知公告」页面管理；此处文本仅作旧版兼容与新库首次迁移来源。
                <el-button link type="primary" style="margin-left:6px" @click="router.push('/admin/announcements')">前往通知公告管理</el-button>
              </el-alert>
            </el-form>
          </el-tab-pane>

          <!-- 传输安全 -->
          <el-tab-pane label="传输安全" name="tls">
            <el-form :model="form" label-width="170px">
              <el-form-item label="强制 HTTPS 跳转">
                <el-switch v-model="form.forceHttps" />
                <span class="text-muted" style="margin-left:10px">HTTP 明文请求自动 301 跳转至 HTTPS</span>
              </el-form-item>
              <el-form-item label="对外访问域名">
                <el-input v-model="form.publicOrigin" placeholder="portal.example.com" />
                <span class="text-muted" style="margin-left:10px">仅填域名[:端口]，用于生成跳转地址；留空则使用请求 Host</span>
              </el-form-item>
              <el-alert type="warning" :closable="false" style="margin:6px 0 16px">
                强制跳转仅在「已配置证书」或「已填对外域名（前置反代终止 TLS）」时生效；两者皆空时自动跳过，避免跳转循环。健康检查接口不受影响。
              </el-alert>
              <el-divider content-position="left">HTTPS 证书（PEM）</el-divider>
              <el-form-item label="证书状态">
                <el-space>
                  <el-tag :type="tlsCertConfigured ? 'success' : 'info'" size="small">{{ tlsCertConfigured ? '已配置' : '未配置' }}</el-tag>
                  <el-tag v-if="tlsEnvConfigured" type="warning" size="small">环境变量证书优先</el-tag>
                </el-space>
              </el-form-item>
              <el-form-item label="证书 CERTIFICATE">
                <el-input v-model="tlsCert" type="textarea" :rows="4" placeholder="-----BEGIN CERTIFICATE----- ..." />
              </el-form-item>
              <el-form-item label="私钥 PRIVATE KEY">
                <el-input v-model="tlsKey" type="textarea" :rows="4" placeholder="-----BEGIN PRIVATE KEY----- ...（不会回显）" />
              </el-form-item>
              <el-form-item>
                <el-button type="primary" :loading="tlsSaving" :icon="Lock" @click="uploadTls">上传证书</el-button>
                <el-button :loading="tlsSaving" @click="clearTlsConfig">清除后台证书</el-button>
              </el-form-item>
              <el-alert type="info" :closable="false">
                证书内容仅保存在本地数据库，私钥不会回显到页面。上传/清除后需重启服务生效（桌面版重启应用，服务器版重启进程）。也可改用 HTTPS_CERT / HTTPS_KEY 环境变量指定证书文件，优先级高于后台配置。
              </el-alert>
            </el-form>
          </el-tab-pane>

          <!-- MFA 策略 -->
          <el-tab-pane label="双因素认证" name="mfa">
            <el-form :model="form" label-width="170px">
              <el-form-item label="MFA 强制策略">
                <el-radio-group v-model="form.mfaMode">
                  <el-radio value="optional">自愿启用</el-radio>
                  <el-radio value="required">强制全体启用</el-radio>
                </el-radio-group>
              </el-form-item>
              <el-form-item label="可信设备有效期(天)">
                <el-input-number v-model="form.trustedDays" :min="1" :max="365" />
                <span class="text-muted" style="margin-left:10px">勾选"信任此设备"后免二次验证的天数</span>
              </el-form-item>
              <el-alert type="info" :closable="false">
                "强制全体启用"后，未绑定验证器的账号登录时会被引导先完成 MFA 绑定。管理员可在账号管理中为指定用户强制开启。
              </el-alert>
            </el-form>
          </el-tab-pane>

          <!-- 告警通知 -->
          <el-tab-pane label="告警通知" name="alert">
            <el-form :model="form" label-width="170px">
              <el-divider content-position="left">检测阈值</el-divider>
              <el-form-item label="登录失败告警阈值">
                <el-input-number v-model="form.alertLoginFailMin" :min="1" :max="100" />
                <span class="text-muted" style="margin-left:10px">10 分钟内失败达该次数触发告警</span>
              </el-form-item>
              <el-form-item label="高频访问阈值(次/分)">
                <el-input-number v-model="form.alertHighFreq" :min="10" :max="100000" />
                <span class="text-muted" style="margin-left:10px">单用户每分钟请求超该值触发告警</span>
              </el-form-item>

              <el-divider content-position="left">Webhook 通知（企微/钉钉）</el-divider>
              <el-form-item label="Webhook 类型">
                <el-select v-model="form.alertWebhookType" style="width:180px">
                  <el-option label="企业微信群机器人" value="wecom" />
                  <el-option label="钉钉群机器人" value="dingtalk" />
                  <el-option label="通用 JSON" value="generic" />
                </el-select>
              </el-form-item>
              <el-form-item label="Webhook 地址">
                <el-input v-model="form.alertWebhook" placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..." />
              </el-form-item>

              <el-divider content-position="left">邮件服务（SMTP）与验证码</el-divider>
              <el-form-item label="告警收件邮箱">
                <el-input v-model="form.alertEmail" placeholder="admin@example.com，留空则不发告警邮件" />
              </el-form-item>
              <el-form-item label="SMTP 服务器">
                <el-input v-model="form.smtpHost" placeholder="smtp.example.com" />
              </el-form-item>
              <el-form-item label="SMTP 端口">
                <el-input-number v-model="form.smtpPort" :min="1" :max="65535" />
                <el-switch v-model="form.smtpSecure" style="margin-left:12px" active-text="SSL/TLS" />
              </el-form-item>
              <el-form-item label="SMTP 账号">
                <el-input v-model="form.smtpUser" placeholder="通常为完整邮箱地址" />
              </el-form-item>
              <el-form-item label="SMTP 密码">
                <el-input v-model="form.smtpPass" type="password" show-password
                  :placeholder="smtpPassConfigured ? '已配置，留空表示不修改' : '邮箱授权码 / SMTP 密码'" />
              </el-form-item>
              <el-form-item label="发件人">
                <el-input v-model="form.smtpFrom" placeholder="留空则使用 SMTP 账号" />
              </el-form-item>
              <el-form-item label="邮箱验证码登录">
                <el-switch v-model="form.emailOtpLogin" />
                <span class="text-muted" style="margin-left:10px">允许已绑定邮箱的用户在登录时使用邮箱验证码作为二次验证（需先保存 SMTP 配置）</span>
              </el-form-item>
              <el-form-item>
                <el-button :icon="Bell" :loading="testing" @click="testNotify">发送测试告警</el-button>
                <el-button :icon="Message" :loading="mailTesting" @click="testMail">发送测试邮件</el-button>
                <span class="text-muted" style="margin-left:10px">测试邮件发往上方「告警收件邮箱」，也可在弹出的输入框中临时指定</span>
              </el-form-item>
            </el-form>
          </el-tab-pane>
        </el-tabs>

        <div class="save-bar">
          <el-button type="primary" :loading="saving" @click="save">保存设置</el-button>
        </div>
      </el-card>
      <el-alert style="margin-top:18px" type="info" :closable="false" title="安全提示">
        生产环境请在「传输安全」配置 HTTPS 证书或设置 HTTPS_CERT / HTTPS_KEY 环境变量，并开启强制 HTTPS 跳转；防火墙仅映射本平台服务端口。
        SMTP 密码与证书私钥均以加密/不回显方式保护。修改设置后对已登录会话不产生影响。
      </el-alert>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Bell, Lock, Message } from '@element-plus/icons-vue';
import { useRouter } from 'vue-router';
import { api } from '../../api';
import HelpTip from '../../components/HelpTip.vue';

const router = useRouter();
const loading = ref(true);
const saving = ref(false);
const serviceLoading = ref(true);
const currentOrigin = typeof location !== 'undefined' ? location.origin : '';
// 服务监听信息（后端 /api/admin/service-info）：实际监听、访问地址、可选网卡、环境变量锁定
const service = reactive({
  scheme: 'http', host: '', port: 0, desktop: false, url: '', urls: [], lanIps: [],
  envLocked: { host: false, port: false }, envValues: { host: '', port: '' },
  configured: { host: '', port: 0 }, hostOptions: [],
});
const testing = ref(false);
const mailTesting = ref(false);
const smtpPassConfigured = ref(false);
const tlsSaving = ref(false);
const tlsCert = ref('');
const tlsKey = ref('');
const tlsCertConfigured = ref(false);
const tlsKeyConfigured = ref(false);
const tlsEnvConfigured = ref(false);
const tab = ref('basic');
const form = reactive({
  siteName: '零界零信任WebVPN', sessionHours: 8, maxFailed: 5, lockMinutes: 15,
  passwordMinLen: 8, passwordMinClasses: 2, captchaEnabled: true, logRetentionDays: 180,
  logLevel: 'info', fileLogEnabled: false,
  mfaMode: 'optional', trustedDays: 30,
  alertLoginFailMin: 3, alertHighFreq: 120,
  alertWebhook: '', alertWebhookType: 'wecom', alertEmail: '',
  smtpHost: '', smtpPort: 465, smtpSecure: true, smtpUser: '', smtpPass: '', smtpFrom: '',
  emailOtpLogin: true,
  forceHttps: false, publicOrigin: '',
  noticeEnabled: true, noticeItems: '',
  // 门户文案自定义（留空回退默认）
  portalBrandName: '', portalTitle: '', portalSubtitle: '',
  portalNoticeTitle: '', portalAppsTitle: '', portalFooterText: '',
  // 服务监听（基础设置上方独立面板展示与修改）
  bindHost: '127.0.0.1', bindPort: 18080,
  // 2026-12 新增：服务端口/关联 IP 由 /api/admin/service-info 单独加载
});

/** 绑定 IP 候选项：仅本机 / 所有网卡 / 各网卡 IP；自定义输入也追加进下拉以便回显 */
const hostOptions = computed(() => {
  const list = service.hostOptions?.length ? [...service.hostOptions] : [
    { value: '127.0.0.1', label: '仅本机（127.0.0.1）', hint: '只允许本机访问，最安全' },
    { value: '0.0.0.0', label: '所有网卡（0.0.0.0）', hint: '局域网内其他设备可通过本机 IP 访问' },
  ];
  if (form.bindHost && !list.some((o) => o.value === form.bindHost)) {
    list.push({ value: form.bindHost, label: `自定义 ${form.bindHost}`, hint: '需为本机已配置的网卡 IP' });
  }
  return list;
});

async function loadService() {
  serviceLoading.value = true;
  try {
    const data = await api.admin.serviceInfo();
    const svc = data.service || {};
    // 嵌套对象显式合并，避免浅拷贝丢失 envLocked 默认值
    Object.assign(service, svc, {
      envLocked: svc.envLocked || { host: false, port: false },
      envValues: svc.envValues || { host: '', port: '' },
      configured: svc.configured || { host: '', port: 0 },
      urls: svc.urls || [],
    });
    // 被环境变量锁定项直接显示生效值（禁用态），其余显示已保存配置
    const cfgHost = service.envLocked.host ? (service.envValues.host || svc.host) : (svc.configured?.host || svc.host);
    const cfgPort = service.envLocked.port ? Number(service.envValues.port) || svc.port : (Number(svc.configured?.port) || svc.port);
    form.bindHost = cfgHost || '127.0.0.1';
    form.bindPort = cfgPort || 18080;
  } catch { /* 拦截器已提示 */ } finally { serviceLoading.value = false; }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success('已复制到剪贴板');
  } catch {
    // 剪贴板不可用时降级为可选中提示
    ElMessageBox.alert(text, '请手动复制', { confirmButtonText: '知道了' }).catch(() => {});
  }
}

async function load() {
  try {
    const s = (await api.admin.settings()).settings;
    Object.assign(form, {
      siteName: s.siteName, sessionHours: Number(s.sessionHours),
      maxFailed: Number(s.maxFailed), lockMinutes: Number(s.lockMinutes),
      passwordMinLen: Number(s.passwordMinLen),
      passwordMinClasses: Number(s.passwordMinClasses ?? 2),
      captchaEnabled: s.captchaEnabled === '1',
      logRetentionDays: Number(s.logRetentionDays),
      logLevel: s.logLevel || 'info', fileLogEnabled: s.fileLogEnabled === '1',
      mfaMode: s.mfaMode || 'optional', trustedDays: Number(s.trustedDays) || 30,
      alertLoginFailMin: Number(s.alertLoginFailMin) || 3,
      alertHighFreq: Number(s.alertHighFreq) || 120,
      alertWebhook: s.alertWebhook || '', alertWebhookType: s.alertWebhookType || 'wecom',
      alertEmail: s.alertEmail || '',
      smtpHost: s.smtpHost || '', smtpPort: Number(s.smtpPort) || 465,
      smtpSecure: s.smtpSecure !== '0', smtpUser: s.smtpUser || '',
      smtpPass: '', smtpFrom: s.smtpFrom || '',
      emailOtpLogin: s.emailOtpLogin !== '0',
      forceHttps: s.forceHttps === '1', publicOrigin: s.publicOrigin || '',
      noticeEnabled: s.noticeEnabled !== '0', noticeItems: s.noticeItems || '',
      portalBrandName: s.portalBrandName || '', portalTitle: s.portalTitle || '',
      portalSubtitle: s.portalSubtitle || '', portalNoticeTitle: s.portalNoticeTitle || '',
      portalAppsTitle: s.portalAppsTitle || '', portalFooterText: s.portalFooterText || '',
    });
    smtpPassConfigured.value = Boolean(s.smtpPassConfigured);
    tlsCertConfigured.value = Boolean(s.tlsCertConfigured);
    tlsKeyConfigured.value = Boolean(s.tlsKeyConfigured);
    tlsEnvConfigured.value = Boolean(s.tlsEnvConfigured);
    tlsCert.value = ''; tlsKey.value = ''; // 私钥/证书正文不回显
  } catch { /* ignore */ } finally { loading.value = false; }
}

async function save() {
  saving.value = true;
  try {
    await api.admin.saveSettings({
      siteName: form.siteName,
      sessionHours: form.sessionHours, maxFailed: form.maxFailed,
      lockMinutes: form.lockMinutes, passwordMinLen: form.passwordMinLen,
      passwordMinClasses: form.passwordMinClasses,
      captchaEnabled: form.captchaEnabled ? '1' : '0', logRetentionDays: form.logRetentionDays,
      logLevel: form.logLevel, fileLogEnabled: form.fileLogEnabled ? '1' : '0',
      mfaMode: form.mfaMode, trustedDays: form.trustedDays,
      alertLoginFailMin: form.alertLoginFailMin, alertHighFreq: form.alertHighFreq,
      alertWebhook: form.alertWebhook, alertWebhookType: form.alertWebhookType,
      alertEmail: form.alertEmail,
      smtpHost: form.smtpHost, smtpPort: form.smtpPort,
      smtpSecure: form.smtpSecure ? '1' : '0', smtpUser: form.smtpUser,
      smtpFrom: form.smtpFrom, emailOtpLogin: form.emailOtpLogin ? '1' : '0',
      forceHttps: form.forceHttps ? '1' : '0', publicOrigin: form.publicOrigin,
      noticeEnabled: form.noticeEnabled ? '1' : '0', noticeItems: form.noticeItems,
      // 门户文案自定义（留空允许，前端回退默认）
      portalBrandName: form.portalBrandName, portalTitle: form.portalTitle,
      portalSubtitle: form.portalSubtitle, portalNoticeTitle: form.portalNoticeTitle,
      portalAppsTitle: form.portalAppsTitle, portalFooterText: form.portalFooterText,
      // 服务监听：端口 / 绑定 IP（保存后后端会尝试热切换并返回新访问地址）
      bindHost: form.bindHost, bindPort: form.bindPort,
      ...(form.smtpPass ? { smtpPass: form.smtpPass } : {}),
    }).then((res) => {
      // 端口或绑定 IP 已切换：跳转到新地址继续使用（换主机名需重新登录）
      const svc = res?.service;
      if (svc?.changed && svc.targetUrl) {
        const targetHost = new URL(svc.targetUrl).hostname;
        const sameHost = targetHost === location.hostname;
        const next = `${svc.targetUrl}${sameHost ? '/admin/settings' : '/login'}`;
        ElMessage.success(sameHost
          ? `服务监听已切换至 ${svc.targetUrl}，正在刷新页面…`
          : `服务监听已切换至 ${svc.targetUrl}，请在新地址重新登录…`);
        setTimeout(() => { location.href = next; }, svc.samePort ? 1000 : 600);
        return;
      }
      ElMessage.success('设置已保存');
      return Promise.all([load(), loadService()]);
    });
  } catch { /* 错误提示由请求拦截器统一弹出 */ } finally { saving.value = false; }
}

async function uploadTls() {
  if (!tlsCert.value.trim() || !tlsKey.value.trim()) {
    ElMessage.warning('请同时填写证书与私钥');
    return;
  }
  tlsSaving.value = true;
  try {
    const data = await api.admin.saveTls(tlsCert.value.trim(), tlsKey.value.trim());
    ElMessage.success('证书已保存，重启服务后生效');
    tlsCert.value = ''; tlsKey.value = '';
    if (data?.restartRequired) {
      ElMessageBox.alert('证书已保存。请重启服务（桌面版重启应用 / 服务器版重启进程）后生效。', '需要重启', { type: 'warning' }).catch(() => {});
    }
    await load();
  } catch { /* ignore */ } finally { tlsSaving.value = false; }
}

async function clearTlsConfig() {
  try {
    await ElMessageBox.confirm('确认清除后台证书？清除后将回退为 HTTP 模式（除非使用环境变量证书）。', '警告', { type: 'warning' });
  } catch { return; }
  tlsSaving.value = true;
  try {
    await api.admin.clearTls();
    ElMessage.success('后台证书已清除，重启服务后生效');
    await load();
  } catch { /* ignore */ } finally { tlsSaving.value = false; }
}

async function testNotify() {
  testing.value = true;
  try {
    const data = await api.admin.testNotify();
    if (data.sent) ElMessage.success('测试告警通知已发送');
    else ElMessage.warning('已生成告警记录，但未配置有效通知通道');
  } catch { /* ignore */ } finally { testing.value = false; }
}

/** 发送 SMTP 测试邮件：默认发往告警收件邮箱，可在弹窗中临时修改 */
async function testMail() {
  let to = form.alertEmail || '';
  try {
    const { value } = await ElMessageBox.prompt(
      '测试邮件将发送到以下邮箱（留空则使用当前「告警收件邮箱」）。请先保存 SMTP 配置再测试。',
      '发送测试邮件',
      { inputValue: to, inputPlaceholder: 'name@example.com', confirmButtonText: '发送', cancelButtonText: '取消' },
    );
    to = String(value || '').trim();
  } catch { return; } // 用户取消
  mailTesting.value = true;
  try {
    const res = await api.admin.testMail(to);
    ElMessage.success(`测试邮件已发送至 ${res.to}`);
  } catch { /* 错误提示由请求拦截器统一弹出 */ } finally { mailTesting.value = false; }
}

onMounted(() => {
  // 服务监听信息与其余设置并行加载；监听表单字段仅由 loadService 填充，避免竞态覆盖
  loadService();
  load();
});
</script>

<style scoped>
.save-bar { margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--border, #e5e7eb); }
/* 服务访问面板（系统设置页顶部常驻） */
.service-card { margin-bottom: 16px; }
.service-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.service-head-title { font-weight: 650; color: var(--text-primary, #1f2937); }
.service-grid { display: grid; grid-template-columns: 1fr; gap: 16px; }
@media (min-width: 720px) {
  .service-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr); gap: 20px; }
}
.service-label { font-size: 12px; font-weight: 600; color: var(--text-secondary, #6b7280); margin-bottom: 8px; }
.service-url-row { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; }
.service-url-text {
  font-size: 12px; padding: 3px 8px; border-radius: 6px; background: var(--bg-surface-2, #f3f4f6);
  color: var(--text-primary, #111827); word-break: break-all; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.service-note { font-size: 11px; color: var(--text-tertiary, #9ca3af); margin-top: 6px; word-break: break-all; }
.service-hint { width: 100%; margin-top: 4px; font-size: 12px; line-height: 1.5; }
.service-form :deep(.el-form-item__content) { flex-wrap: wrap; }
.host-opt { display: flex; justify-content: space-between; gap: 12px; align-items: center; }
.host-opt small { color: var(--text-tertiary, #9ca3af); font-size: 11px; }
</style>
