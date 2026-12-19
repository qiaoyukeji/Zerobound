<template>
  <div>
    <h1 class="page-title">运行概览</h1>
    <p class="page-subtitle">门户运行状态与关键指标一览</p>

    <div class="stat-grid" v-loading="loading">
      <div class="stat-card" v-for="s in cards" :key="s.label">
        <div class="label">
          <span class="stat-ico"><el-icon><component :is="s.icon" /></el-icon></span>
          <span class="stat-label">{{ s.label }}</span>
          <HelpTip :content="s.trend" />
        </div>
        <div class="value">{{ s.value ?? '-' }}</div>
        <div class="trend">{{ s.trend }}</div>
      </div>
    </div>

    <div style="margin-top: 24px">
      <el-card shadow="never">
        <template #header>快捷操作 <HelpTip content="常用功能的快速入口，点击直接跳转到对应管理页面。" /></template>
        <div class="quick-actions">
          <el-tooltip content="登记内网 Web 应用并配置代理地址" placement="top"><el-button type="primary" :icon="Plus" @click="router.push('/admin/apps')">新增内网应用</el-button></el-tooltip>
          <el-tooltip content="新增、编辑账号及分配应用权限" placement="top"><el-button :icon="User" @click="router.push('/admin/users')">管理账号</el-button></el-tooltip>
          <el-tooltip content="用角色批量管理应用访问权限" placement="top"><el-button :icon="UserFilled" @click="router.push('/admin/roles')">配置角色权限</el-button></el-tooltip>
          <el-tooltip content="查看登录与应用访问审计记录" placement="top"><el-button :icon="Document" @click="router.push('/admin/logs')">查看审计日志</el-button></el-tooltip>
          <el-tooltip content="按单位 / 部门 / 科室多层分组账号，并按分组批量授权应用" placement="top"><el-button :icon="OfficeBuilding" @click="router.push('/admin/groups')">账号分组</el-button></el-tooltip>
          <el-tooltip content="配置基于 IP、时段的访问控制策略" placement="top"><el-button :icon="Lock" @click="router.push('/admin/policies')">访问策略</el-button></el-tooltip>
          <el-tooltip content="查看并处置异常行为告警" placement="top"><el-button :icon="Bell" @click="router.push('/admin/alerts')">告警中心</el-button></el-tooltip>
        </div>
      </el-card>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { Plus, User, UserFilled, Document, OfficeBuilding, Lock, Bell } from '@element-plus/icons-vue';
import { api } from '../../api';
import HelpTip from '../../components/HelpTip.vue';

const router = useRouter();
const stats = ref({});
const loading = ref(true);

const cards = computed(() => [
  { label: '账号总数', value: stats.value.userCount, icon: 'User', trend: '系统中已注册的账号' },
  { label: '内网应用', value: stats.value.appCount, icon: 'Grid', trend: '可授权的 Web 应用' },
  { label: '角色数量', value: stats.value.roleCount, icon: 'UserFilled', trend: '权限角色分组' },
  { label: '账号分组', value: stats.value.groupCount, icon: 'OfficeBuilding', trend: '按单位 / 部门 / 科室多层分组' },
  { label: '近 24 小时登录', value: stats.value.loginToday, icon: 'Key', trend: '登录尝试次数' },
  { label: '近 24 小时访问', value: stats.value.accessToday, icon: 'Connection', trend: '代理转发请求数' },
  { label: '未处理告警', value: stats.value.alertCount, icon: 'Bell', trend: '待处置安全事件' },
  { label: '已启用 MFA', value: stats.value.mfaUsers, icon: 'CircleCheck', trend: '双因素认证账号数' },
  { label: '生效策略', value: stats.value.policyCount, icon: 'Lock', trend: '启用的访问策略' },
]);

onMounted(async () => {
  try {
    const data = await api.admin.overview();
    stats.value = data.overview;
  } catch { /* ignore */ } finally { loading.value = false; }
});
</script>

<style scoped>
.quick-actions { display: flex; gap: 12px; flex-wrap: wrap; }
</style>
