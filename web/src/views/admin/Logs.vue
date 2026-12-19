<template>
  <div>
    <h1 class="page-title">
      日志审计
      <HelpTip content="三类日志统一审计：登录日志记录登录成功/失败与原因；应用访问日志记录经网关转发的每次请求与耗时；运行日志记录服务启动、告警通知、配置变更等运行事件。支持筛选与 CSV 导出。" :width="320" />
    </h1>
    <el-tabs v-model="tab" @tab-change="resetAndLoad">
      <el-tab-pane label="登录日志" name="login" />
      <el-tab-pane label="应用访问日志" name="access" />
      <el-tab-pane label="运行日志" name="runtime" />
    </el-tabs>
    <div v-if="tab !== 'runtime'" class="toolbar">
      <el-input v-model="filters.username" placeholder="账号" clearable style="width:160px" @keyup.enter="load" />
      <el-select v-if="tab === 'login'" v-model="filters.result" placeholder="登录结果" clearable style="width:140px">
        <el-option label="成功" value="success" />
        <el-option label="失败" value="fail" />
      </el-select>
      <el-input v-if="tab === 'access'" v-model="filters.appId" placeholder="应用 ID" clearable style="width:130px" />
      <el-date-picker v-model="dateRange" type="daterange" value-format="YYYY-MM-DD"
        start-placeholder="开始日期" end-placeholder="结束日期" style="width:340px" />
      <el-button type="primary" :icon="Search" @click="load">查询</el-button>
      <el-button :icon="Download" @click="exportLogs">导出 CSV</el-button>
    </div>
    <div v-else class="toolbar">
      <el-select v-model="runtimeLevel" clearable placeholder="全部级别" style="width:130px">
        <el-option label="DEBUG" value="debug" />
        <el-option label="INFO" value="info" />
        <el-option label="WARN" value="warn" />
        <el-option label="ERROR" value="error" />
      </el-select>
      <el-input-number v-model="runtimeLimit" :min="20" :max="500" :step="50" />
      <el-button type="primary" :icon="Search" @click="load">刷新</el-button>
      <el-button :icon="Download" @click="downloadRuntime">下载日志</el-button>
      <el-button type="danger" plain @click="clearRuntime">清空当天</el-button>
    </div>
    <div class="table-wrap">
      <el-table :data="logs" v-loading="loading" size="small" stripe>
        <template v-if="tab === 'login'">
          <el-table-column prop="id" label="ID" width="70" />
          <el-table-column prop="username" label="账号" width="130" />
          <el-table-column prop="createdAt" label="时间" width="170" />
          <el-table-column prop="ip" label="源 IP" width="140" />
          <el-table-column prop="result" label="结果" width="90">
            <template #default="{ row }">
              <el-tag :type="row.result === 'success' ? 'success' : 'danger'" size="small">
                {{ row.result === 'success' ? '成功' : '失败' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="reason" label="说明" min-width="120" />
          <el-table-column prop="ua" label="终端 UA" min-width="200" show-overflow-tooltip />
        </template>
        <template v-else-if="tab === 'runtime'">
          <el-table-column prop="time" label="时间" width="230" />
          <el-table-column prop="level" label="级别" width="90">
            <template #default="{ row }">
              <el-tag :type="levelTag(row.level)" size="small">{{ String(row.level).toUpperCase() }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="scope" label="模块" width="110" />
          <el-table-column prop="message" label="内容" min-width="360" show-overflow-tooltip />
        </template>
        <template v-else>
          <el-table-column prop="id" label="ID" width="70" />
          <el-table-column prop="username" label="账号" width="120" />
          <el-table-column prop="app_name" label="应用" width="130" />
          <el-table-column prop="method" label="方法" width="75" />
          <el-table-column prop="path" label="路径" min-width="200" show-overflow-tooltip />
          <el-table-column prop="ip" label="源 IP" width="130" />
          <el-table-column prop="status" label="状态" width="80" />
          <el-table-column prop="duration_ms" label="耗时ms" width="90" />
          <el-table-column prop="createdAt" label="时间" width="170" />
        </template>
      </el-table>
      <div v-if="tab !== 'runtime'" style="margin-top:16px;display:flex;justify-content:flex-end">
        <el-pagination background layout="total, prev, pager, next" :total="total"
          :page-size="20" v-model:current-page="page" @current-change="load" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Search, Download } from '@element-plus/icons-vue';
import { api } from '../../api';
import HelpTip from '../../components/HelpTip.vue';

const tab = ref('login');
const logs = ref([]);
const runtimeLevel = ref('');
const runtimeLimit = ref(200);
const total = ref(0);
const page = ref(1);
const loading = ref(false);
const dateRange = ref([]);
const filters = reactive({ username: '', result: '', appId: '' });

function params() {
  const p = { limit: 20, offset: (page.value - 1) * 20 };
  if (filters.username) p.username = filters.username;
  if (tab.value === 'login' && filters.result) p.result = filters.result;
  if (tab.value === 'access' && filters.appId) p.appId = filters.appId;
  if (dateRange.value?.length === 2) {
    p.from = dateRange.value[0];
    p.to = dateRange.value[1];
  }
  return p;
}

function levelTag(level) {
  return { debug: 'info', info: 'success', warn: 'warning', error: 'danger' }[String(level).toLowerCase()] || 'info';
}

async function load() {
  loading.value = true;
  try {
    if (tab.value === 'runtime') {
      const data = await api.admin.runtimeLogs({ level: runtimeLevel.value, limit: runtimeLimit.value });
      logs.value = data.logs;
      total.value = data.logs.length;
      return;
    }
    const data = tab.value === 'login'
      ? await api.admin.loginLogs(params())
      : await api.admin.accessLogs(params());
    logs.value = data.logs;
    total.value = data.total;
  } catch { /* ignore */ } finally { loading.value = false; }
}

function downloadRuntime() {
  api.admin.downloadRuntimeLogs({ level: runtimeLevel.value, limit: runtimeLimit.value });
}

async function clearRuntime() {
  try {
    await ElMessageBox.confirm('确认清空当天运行日志文件？数据库审计日志不受影响。', '警告', { type: 'warning' });
  } catch { return; }
  try {
    await api.admin.clearRuntimeLogs();
    ElMessage.success('已清空当天运行日志');
    await load();
  } catch { /* ignore */ }
}

function resetAndLoad() {
  page.value = 1;
  logs.value = [];
  load();
}

function exportLogs() {
  const p = params();
  delete p.limit;
  delete p.offset;
  api.admin.exportLogs(tab.value, p);
}

onMounted(load);
</script>
