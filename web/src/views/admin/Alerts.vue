<template>
  <div class="page-wrap">
    <div class="page-head">
      <div>
        <h2 class="page-title">
          告警中心
          <HelpTip content="汇总异常登录、新设备/新 IP 登录、高频访问、策略拒绝、MFA 失败等安全事件；可在此标记已处理、删除告警或发送测试通知。告警阈值与通知渠道在「系统设置」中配置。" :width="320" />
        </h2>
        <p class="page-sub">异常登录、高频访问、策略拦截等安全事件的集中视图</p>
      </div>
      <div class="head-actions">
        <el-tooltip content="重新读取告警列表与未处理数量" placement="top">
          <el-button :icon="Refresh" @click="load">刷新</el-button>
        </el-tooltip>
        <el-tooltip content="按当前 Webhook / 邮件配置发送一条测试告警，用于验证通知渠道是否可达" placement="top">
          <el-button :icon="Bell" @click="testNotify" :loading="testing">测试通知</el-button>
        </el-tooltip>
      </div>
    </div>

    <div class="stat-row">
      <div class="stat-box">
        <div class="stat-label">未处理告警</div>
        <div class="stat-value danger">{{ unhandled }}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">告警总数</div>
        <div class="stat-value">{{ total }}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">已通知</div>
        <div class="stat-value success">{{ notifiedCount }}</div>
      </div>
    </div>

    <el-card shadow="never" class="table-card">
      <template #header>
        <div class="filter-bar">
          <el-select v-model="filter.severity" placeholder="级别" clearable style="width:110px" @change="load">
            <el-option label="严重" value="critical" />
            <el-option label="警告" value="warning" />
            <el-option label="提示" value="info" />
          </el-select>
          <el-select v-model="filter.handled" placeholder="处理状态" clearable style="width:120px" @change="load">
            <el-option label="未处理" value="0" />
            <el-option label="已处理" value="1" />
          </el-select>
          <el-select v-model="filter.type" placeholder="类型" clearable style="width:150px" @change="load">
            <el-option v-for="t in typeOptions" :key="t.value" :label="t.label" :value="t.value" />
          </el-select>
          <div class="spacer"></div>
          <el-button size="small" :disabled="!unhandled" @click="handleAll">全部标为已处理</el-button>
          <el-button size="small" type="danger" plain @click="clearHandled">清理已处理</el-button>
        </div>
      </template>

      <el-table :data="alerts" v-loading="loading" size="small">
        <el-table-column label="级别" width="80">
          <template #default="{ row }">
            <el-tag :type="severityType(row.severity)" size="small">{{ severityLabel(row.severity) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="title" label="告警标题" min-width="160" />
        <el-table-column prop="username" label="账号" width="110" />
        <el-table-column prop="ip" label="源 IP" width="130" />
        <el-table-column label="类型" width="120">
          <template #default="{ row }">{{ typeLabel(row.type) }}</template>
        </el-table-column>
        <el-table-column prop="detail" label="详情" min-width="220" show-overflow-tooltip />
        <el-table-column label="通知" width="70">
          <template #default="{ row }">
            <el-tag :type="row.notify_sent ? 'success' : 'info'" size="small">{{ row.notify_sent ? '已发' : '未发' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="createdAt" label="时间" width="160" />
        <el-table-column label="操作" width="130" fixed="right">
          <template #default="{ row }">
            <el-button v-if="!row.handled" link type="primary" size="small" @click="handle(row)">处理</el-button>
            <el-button link type="danger" size="small" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="pager">
        <el-pagination
          v-model:current-page="page" v-model:page-size="limit"
          :total="total" :page-sizes="[20, 50, 100]" layout="total, sizes, prev, pager, next"
          @size-change="load" @current-change="load" background />
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { Refresh, Bell } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../../api';
import HelpTip from '../../components/HelpTip.vue';

const alerts = ref([]);
const total = ref(0);
const notifiedCount = ref(0);
const loading = ref(true);
const testing = ref(false);
const page = ref(1);
const limit = ref(20);
const filter = reactive({ severity: '', handled: '', type: '' });

const typeOptions = [
  { label: '登录失败', value: 'login_failed' },
  { label: '新设备登录', value: 'new_device' },
  { label: '异地登录', value: 'new_ip' },
  { label: '高频访问', value: 'high_freq' },
  { label: '策略拒绝', value: 'policy_denied' },
  { label: 'MFA验证失败', value: 'mfa_failed' },
  { label: '测试告警', value: 'test' },
];

const unhandled = computed(() => alerts.value.filter((a) => !a.handled).length);

function severityType(s) { return { critical: 'danger', warning: 'warning', info: 'info' }[s] || 'info'; }
function severityLabel(s) { return { critical: '严重', warning: '警告', info: '提示' }[s] || s; }
function typeLabel(t) { return typeOptions.find((o) => o.value === t)?.label || t; }

async function load() {
  loading.value = true;
  try {
    const data = await api.admin.alerts({
      severity: filter.severity || undefined,
      handled: filter.handled === '' ? undefined : filter.handled,
      type: filter.type || undefined,
      limit: limit.value,
      offset: (page.value - 1) * limit.value,
    });
    alerts.value = data.alerts;
    total.value = data.total;
    // 通知数量基于当前页统计（完整值由后端汇总时可扩展）
    notifiedCount.value = data.alerts.filter((a) => a.notify_sent).length;
  } catch { /* ignore */ } finally { loading.value = false; }
}

async function handle(row) {
  try { await api.admin.handleAlert(row.id); row.handled = 1; ElMessage.success('已标记处理'); }
  catch { /* ignore */ }
}
async function handleAll() {
  try {
    await api.admin.handleAllAlerts();
    ElMessage.success('已全部标记为已处理');
    await load();
  } catch { /* ignore */ }
}
async function remove(row) {
  try {
    await ElMessageBox.confirm('确认删除该告警？', '提示', { type: 'warning' });
    await api.admin.deleteAlert(row.id);
    ElMessage.success('已删除');
    await load();
  } catch { /* 取消 */ }
}
async function clearHandled() {
  try {
    await ElMessageBox.confirm('确认清理所有已处理的告警？', '提示', { type: 'warning' });
    await api.admin.clearAlerts(true);
    ElMessage.success('已清理');
    await load();
  } catch { /* 取消 */ }
}
async function testNotify() {
  testing.value = true;
  try {
    const data = await api.admin.testNotify();
    if (data.sent) ElMessage.success('测试告警已发送通知');
    else ElMessage.warning('告警已记录，但未配置有效通知通道（请在系统设置中配置 Webhook 或邮件）');
    await load();
  } catch { /* ignore */ } finally { testing.value = false; }
}

onMounted(load);
</script>

<style scoped>
.page-head { display: flex; align-items: flex-start; justify-content: space-between; margin-bottom: 16px; }
.page-title { margin: 0; font-size: 20px; font-weight: 600; }
.page-sub { margin: 4px 0 0; font-size: 13px; color: var(--text-secondary, #6b7280); }
.head-actions { display: flex; gap: 8px; }
.stat-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-bottom: 16px; }
.stat-box { background: var(--bg-surface, #fff); border: 1px solid var(--border, #e5e7eb); border-radius: var(--radius-md, 8px); padding: 16px 18px; }
.stat-label { font-size: 12px; color: var(--text-secondary, #6b7280); }
.stat-value { font-size: 26px; font-weight: 650; margin-top: 6px; }
.stat-value.danger { color: var(--danger-500, #ef4444); }
.stat-value.success { color: var(--success-500, #10b981); }
.table-card { border-radius: var(--radius-md, 8px); }
.filter-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.spacer { flex: 1; }
.pager { display: flex; justify-content: flex-end; margin-top: 14px; }
</style>
