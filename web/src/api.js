/**
 * 前端 API 客户端
 * ------------------------------------------------------------------
 * 基于 axios 的统一请求层：
 *   - baseURL 固定 /api，withCredentials 携带会话 Cookie；
 *   - 响应拦截器：检查业务码 ok=false 时弹出错误提示；
 *   - HTTP 401 时清理会话缓存并跳转登录页；
 *   - 以具名函数集中导出所有接口（auth / users / roles / apps / logs /
 *     policies / alerts / settings / mfa 等），视图层不直接调用 axios。
 */
import axios from 'axios';
import { ElMessage } from 'element-plus';

const http = axios.create({
  baseURL: '/api',
  timeout: 20000,
  withCredentials: true,
});

http.interceptors.response.use(
  (response) => {
    const data = response.data;
    if (data && data.ok === false) {
      return Promise.reject(new Error(data.error || '请求失败'));
    }
    return data;
  },
  (error) => {
    const status = error.response?.status;
    if (status === 401 && !location.pathname.startsWith('/login')) {
      location.href = '/login';
      return Promise.reject(error);
    }
    const message = error.response?.data?.error || error.message || '网络错误';
    ElMessage.error(message);
    return Promise.reject(error);
  },
);

export const api = {
  version: () => http.get('/version'),
  // 当前服务监听信息（公共）：端口 / 协议 / 是否桌面端，供登录页与门户底部展示
  serviceInfo: () => http.get('/service-info'),
  // 登录页默认管理员提示：仅当初始管理员尚未完成首次改密时返回账号密码
  loginHint: () => http.get('/login-hint'),
  captcha: () => http.get('/captcha'),
  login: (data) => http.post('/login', data),
  loginMfa: (data) => http.post('/login/mfa', data),
  // 邮箱验证码二次验证：发送 / 校验
  loginMfaEmailSend: (data) => http.post('/login/mfa/email/send', data),
  loginMfaEmailVerify: (data) => http.post('/login/mfa/email/verify', data),
  logout: () => http.post('/logout'),
  session: () => http.get('/session'),
  myApps: () => http.get('/my/apps'),
  myRoles: () => http.get('/my/roles'),
  myLoginLogs: (params) => http.get('/my/login-logs', { params }),
  changePassword: (data) => http.post('/my/password', data),

  // 二期：MFA 自助管理
  myMfa: () => http.get('/my/mfa'),
  mfaSetup: () => http.post('/my/mfa/setup'),
  mfaQrUrl: (token) => `/api/my/mfa/qr.svg?token=${encodeURIComponent(token)}`,
  mfaEnable: (data) => http.post('/my/mfa/enable', data),
  mfaDisable: (data) => http.post('/my/mfa/disable', data),
  mfaRecoveryCodes: () => http.get('/my/mfa/recovery-codes'),
  mfaRegenerateCodes: (data) => http.post('/my/mfa/recovery-codes/regenerate', data),
  mfaRemoveDevice: (id) => http.delete(`/my/mfa/devices/${id}`),

  // 邮箱绑定与邮箱验证码登录开关
  myEmail: () => http.get('/my/email'),
  sendBindEmail: (data) => http.post('/my/email/send', data),
  verifyBindEmail: (data) => http.post('/my/email/verify', data),
  setEmailMfa: (data) => http.post('/my/email/mfa', data),
  removeEmail: () => http.delete('/my/email'),

  admin: {
    overview: () => http.get('/admin/overview'),
    // 后台服务监听信息：当前绑定 IP/端口、访问地址、可选网卡、环境变量锁定状态
    serviceInfo: () => http.get('/admin/service-info'),
    users: () => http.get('/admin/users'),
    createUser: (data) => http.post('/admin/users', data),
    updateUser: (id, data) => http.put(`/admin/users/${id}`, data),
    deleteUser: (id) => http.delete(`/admin/users/${id}`),
    resetPassword: (id, password) => http.post(`/admin/users/${id}/reset-password`, { password }),
    importUsers: (data) => http.post('/admin/users/import', data),
    roles: () => http.get('/admin/roles'),
    createRole: (data) => http.post('/admin/roles', data),
    updateRole: (id, data) => http.put(`/admin/roles/${id}`, data),
    deleteRole: (id) => http.delete(`/admin/roles/${id}`),
    setRoleApps: (id, appIds) => http.put(`/admin/roles/${id}/apps`, { appIds }),
    // type 可选：proxy（内网应用）/ public（公网应用），不传返回全部
    apps: (type) => http.get('/admin/apps', { params: type ? { type } : {} }),
    createApp: (data) => http.post('/admin/apps', data),
    updateApp: (id, data) => http.put(`/admin/apps/${id}`, data),
    deleteApp: (id) => http.delete(`/admin/apps/${id}`),
    checkApp: (id) => http.post(`/admin/apps/${id}/check`),
    // 账号分组（多层嵌套）
    groups: () => http.get('/admin/groups'),
    createGroup: (data) => http.post('/admin/groups', data),
    updateGroup: (id, data) => http.put(`/admin/groups/${id}`, data),
    deleteGroup: (id) => http.delete(`/admin/groups/${id}`),
    setGroupApps: (id, appIds) => http.put(`/admin/groups/${id}/apps`, { appIds }),
    setGroupMembers: (id, userIds) => http.put(`/admin/groups/${id}/members`, { userIds }),
    appGroups: (id) => http.get(`/admin/apps/${id}/groups`),
    setAppGroups: (id, groupIds) => http.put(`/admin/apps/${id}/groups`, { groupIds }),
    // 应用 ↔ 账号 直接授权
    appUsers: (id) => http.get(`/admin/apps/${id}/users`),
    setAppUsers: (id, userIds) => http.put(`/admin/apps/${id}/users`, { userIds }),
    userApps: (id) => http.get(`/admin/users/${id}/apps`),
    setUserApps: (id, appIds) => http.put(`/admin/users/${id}/apps`, { appIds }),
    loginLogs: (params) => http.get('/admin/logs/login', { params }),
    accessLogs: (params) => http.get('/admin/logs/access', { params }),
    exportLogs: (type, params = {}) => {
      const qs = new URLSearchParams({ type, ...params });
      window.location.href = `/api/admin/logs/export?${qs.toString()}`;
    },
    runtimeLogs: (params) => http.get('/admin/logs/runtime', { params }),
    downloadRuntimeLogs: (params = {}) => {
      const qs = new URLSearchParams({ format: 'text', ...params });
      window.location.href = `/api/admin/logs/runtime?${qs.toString()}`;
    },
    clearRuntimeLogs: () => http.delete('/admin/logs/runtime'),
    settings: () => http.get('/admin/settings'),
    saveSettings: (data) => http.put('/admin/settings', data),
    testMail: (to) => http.post('/admin/settings/test-mail', { to }),
    // 传输安全：TLS 证书
    saveTls: (cert, key) => http.put('/admin/settings/tls', { cert, key }),
    clearTls: () => http.delete('/admin/settings/tls'),
    // 二期：访问策略
    policies: () => http.get('/admin/policies'),
    createPolicy: (data) => http.post('/admin/policies', data),
    updatePolicy: (id, data) => http.put(`/admin/policies/${id}`, data),
    deletePolicy: (id) => http.delete(`/admin/policies/${id}`),
    evaluatePolicy: (data) => http.post('/admin/policies/evaluate', data),
    // 二期：告警中心
    alerts: (params) => http.get('/admin/alerts', { params }),
    handleAlert: (id) => http.post(`/admin/alerts/${id}/handle`),
    handleAllAlerts: () => http.post('/admin/alerts/handle-all'),
    deleteAlert: (id) => http.delete(`/admin/alerts/${id}`),
    clearAlerts: (handledOnly) => http.delete('/admin/alerts', { params: { handled: handledOnly ? '1' : '0' } }),
    testNotify: () => http.post('/admin/alerts/test-notify'),
    // 二期：MFA 管理
    resetUserMfa: (id) => http.post(`/admin/users/${id}/reset-mfa`),
    // 应用分类
    categories: () => http.get('/admin/categories'),
    createCategory: (data) => http.post('/admin/categories', data),
    updateCategory: (id, data) => http.put(`/admin/categories/${id}`, data),
    deleteCategory: (id) => http.delete(`/admin/categories/${id}`),
    // 通知公告发布系统
    announcements: () => http.get('/admin/announcements'),
    createAnnouncement: (data) => http.post('/admin/announcements', data),
    updateAnnouncement: (id, data) => http.put(`/admin/announcements/${id}`, data),
    toggleAnnouncementPin: (id) => http.put(`/admin/announcements/${id}/pin`),
    deleteAnnouncement: (id) => http.delete(`/admin/announcements/${id}`),
  },
};

export default http;
