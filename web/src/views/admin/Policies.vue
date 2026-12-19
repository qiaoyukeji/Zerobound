<template>
  <div class="page-wrap">
    <div class="page-head">
      <div>
        <h2 class="page-title">
          访问策略
          <HelpTip content="访问策略按「主体 + 资源 + 条件」匹配访问请求：优先级数字越小越先匹配，首个命中的策略生效；未命中任何策略时默认放行。可用于限制异常时段、异常 IP 登录或访问指定应用。" :width="320" />
        </h2>
        <p class="page-sub">按主体、时段、来源 IP 组合控制访问动作，命中优先级从上到下，首个命中生效</p>
      </div>
      <el-tooltip content="新建一条访问策略，可指定适用用户/角色、应用、星期、时段、IP 白名单与命中动作" placement="top">
        <el-button type="primary" :icon="Plus" @click="openCreate">新建策略</el-button>
      </el-tooltip>
    </div>

    <el-alert type="info" :closable="false" class="tip-alert">
      动作说明：<b>拒绝</b>=命中条件时阻断访问；<b>要求MFA</b>=命中时需已启用双因素认证；<b>放行</b>=显式允许。未命中任何策略时默认放行。
    </el-alert>

    <el-card shadow="never" class="table-card">
      <el-table :data="policies" v-loading="loading" size="small">
        <el-table-column prop="priority" label="优先级" width="70" align="center" />
        <el-table-column prop="name" label="策略名称" min-width="150" />
        <el-table-column label="范围" width="150">
          <template #default="{ row }">
            <el-tag size="small" :type="row.scope === 'global' ? 'warning' : 'primary'">
              {{ row.scope === 'global' ? '全局登录' : '应用：' + (row.app_name || row.app_id) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="主体" width="140">
          <template #default="{ row }">{{ subjectLabel(row) }}</template>
        </el-table-column>
        <el-table-column label="条件" min-width="200">
          <template #default="{ row }">
            <span class="cond">{{ conditionLabel(row) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="动作" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="actionType(row.action)">{{ actionLabel(row.action) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="80">
          <template #default="{ row }">
            <el-switch v-model="row.enabled" :active-value="1" :inactive-value="0" size="small" @change="toggle(row)" />
          </template>
        </el-table-column>
        <el-table-column label="操作" width="130" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="openEdit(row)">编辑</el-button>
            <el-button link type="danger" size="small" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <!-- 策略编辑弹窗 -->
    <el-dialog v-model="dialogVisible" :title="editing ? '编辑策略' : '新建策略'" width="680px" :close-on-click-modal="false">
      <el-form :model="form" label-width="90px">
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="策略名称" required>
              <el-input v-model="form.name" placeholder="便于识别的名称" />
            </el-form-item>
          </el-col>
          <el-col :span="6">
            <el-form-item label="优先级">
              <el-input-number v-model="form.priority" :min="0" :max="9999" controls-position="right" style="width:100%" />
            </el-form-item>
          </el-col>
          <el-col :span="6">
            <el-form-item label="启用">
              <el-switch v-model="form.enabled" :active-value="1" :inactive-value="0" />
            </el-form-item>
          </el-col>
        </el-row>

        <el-divider content-position="left">作用范围</el-divider>
        <el-form-item label="范围">
          <el-radio-group v-model="form.scope">
            <el-radio value="global">全局登录</el-radio>
            <el-radio value="app">指定应用</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="form.scope === 'app'" label="应用">
          <el-select v-model="form.app_id" placeholder="选择应用" filterable style="width:100%">
            <el-option v-for="a in apps" :key="a.id" :label="a.name" :value="a.id" />
          </el-select>
        </el-form-item>

        <el-form-item label="主体">
          <el-radio-group v-model="form.subject_type">
            <el-radio value="all">所有用户</el-radio>
            <el-radio value="user">指定用户</el-radio>
            <el-radio value="role">指定角色</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="form.subject_type === 'user'" label="用户">
          <el-select v-model="form.subject_id" placeholder="选择用户" filterable style="width:100%">
            <el-option v-for="u in users" :key="u.id" :label="u.username + (u.real_name ? ' · ' + u.real_name : '')" :value="u.id" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="form.subject_type === 'role'" label="角色">
          <el-select v-model="form.subject_id" placeholder="选择角色" filterable style="width:100%">
            <el-option v-for="r in roles" :key="r.id" :label="r.name" :value="r.id" />
          </el-select>
        </el-form-item>

        <el-divider content-position="left">条件（留空表示不限）</el-divider>
        <el-form-item label="星期">
          <el-checkbox-group v-model="daysArray">
            <el-checkbox v-for="(d, i) in dayNames" :key="i" :value="String(i)">{{ d }}</el-checkbox>
          </el-checkbox-group>
        </el-form-item>
        <el-form-item label="时段">
          <el-time-select v-model="form.time_start" placeholder="开始" :picker-options="{ start: '00:00', step: '00:30', end: '23:30' }" style="width:130px" />
          <span style="margin:0 8px">至</span>
          <el-time-select v-model="form.time_end" placeholder="结束" :picker-options="{ start: '00:00', step: '00:30', end: '23:59' }" style="width:130px" />
          <el-select v-model="form.time_mode" style="width:110px;margin-left:10px">
            <el-option label="时段内" value="within" />
            <el-option label="时段外" value="outside" />
          </el-select>
        </el-form-item>
        <el-form-item label="来源IP白名单">
          <el-input v-model="form.ip_whitelist" type="textarea" :rows="3" placeholder="支持 CIDR，如 192.168.1.0/24、10.0.0.5；多个用逗号或换行分隔。留空表示不限制" />
        </el-form-item>

        <el-divider content-position="left">命中动作</el-divider>
        <el-form-item label="动作">
          <el-radio-group v-model="form.action">
            <el-radio value="deny">拒绝访问</el-radio>
            <el-radio value="require_mfa">要求 MFA</el-radio>
            <el-radio value="allow">显式放行</el-radio>
          </el-radio-group>
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>

    <!-- 策略预演 -->
    <el-dialog v-model="evalVisible" title="策略预演" width="520px">
      <p class="page-sub">模拟一个访问场景，查看会命中哪条策略（便于排查）</p>
      <el-form :model="evalForm" label-width="80px">
        <el-form-item label="用户ID"><el-input-number v-model="evalForm.userId" :min="0" /></el-form-item>
        <el-form-item label="角色ID"><el-input v-model="evalForm.roleIds" placeholder="多个用逗号分隔，如 1,2" /></el-form-item>
        <el-form-item label="应用ID"><el-input-number v-model="evalId" :min="0" /></el-form-item>
        <el-form-item label="来源IP"><el-input v-model="evalForm.ip" placeholder="如 192.168.1.50" /></el-form-item>
      </el-form>
      <div v-if="evalResult" class="eval-result">
        <el-tag :type="evalResult.allowed ? 'success' : 'danger'">
          {{ evalResult.allowed ? '允许' : '拒绝' }}
        </el-tag>
        <span>{{ evalResult.reason }}</span>
        <span v-if="evalResult.policyId">（命中策略 #{{ evalResult.policyId }}）</span>
      </div>
      <template #footer>
        <el-button @click="evalVisible = false">关闭</el-button>
        <el-button type="primary" @click="runEvaluate">预演</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { Plus } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../../api';
import HelpTip from '../../components/HelpTip.vue';

const policies = ref([]);
const apps = ref([]);
const users = ref([]);
const roles = ref([]);
const loading = ref(true);
const dialogVisible = ref(false);
const editing = ref(false);
const editId = ref(0);

const blank = () => ({
  name: '', priority: 100, enabled: 1, scope: 'global', app_id: 0,
  subject_type: 'all', subject_id: 0, days: '', time_start: '', time_end: '',
  time_mode: 'within', ip_whitelist: '', action: 'deny',
});
const form = reactive(blank());

const evalVisible = ref(false);
const evalForm = reactive({ userId: 0, roleIds: '', appId: 0, ip: '' });
const evalResult = ref(null);

const dayNames = ['日', '一', '二', '三', '四', '五', '六'];

function subjectLabel(row) {
  if (row.subject_type === 'all') return '全体用户';
  if (row.subject_type === 'user') return '用户 #' + row.subject_id;
  if (row.subject_type === 'role') return '角色 #' + row.subject_id;
  return '-';
}
function conditionLabel(row) {
  const parts = [];
  if (row.days) parts.push('周' + row.days.split(',').map((d) => dayNames[Number(d)]).join('/'));
  if (row.time_start && row.time_end) {
    parts.push((row.time_mode === 'outside' ? '时段外 ' : '时段 ') + row.time_start + '-' + row.time_end);
  }
  if (row.ip_whitelist) parts.push('IP:' + row.ip_whitelist.slice(0, 24) + (row.ip_whitelist.length > 24 ? '…' : ''));
  return parts.length ? parts.join(' · ') : '无条件（始终匹配）';
}
function actionLabel(a) { return { deny: '拒绝', allow: '放行', require_mfa: '要求MFA' }[a] || a; }
function actionType(a) { return { deny: 'danger', allow: 'success', require_mfa: 'warning' }[a] || 'info'; }

async function load() {
  loading.value = true;
  try {
    const [p, a, u, r] = await Promise.all([
      api.admin.policies(), api.admin.apps(), api.admin.users(), api.admin.roles(),
    ]);
    policies.value = p.policies;
    apps.value = a.apps;
    users.value = u.users;
    roles.value = r.roles;
  } catch { /* ignore */ } finally { loading.value = false; }
}

function openCreate() {
  editing.value = false;
  editId.value = 0;
  Object.assign(form, blank());
  dialogVisible.value = true;
}
function openEdit(row) {
  editing.value = true;
  editId.value = row.id;
  Object.assign(form, {
    name: row.name, priority: row.priority, enabled: row.enabled, scope: row.scope,
    app_id: row.app_id, subject_type: row.subject_type, subject_id: row.subject_id,
    days: row.days, time_start: row.time_start, time_end: row.time_end,
    time_mode: row.time_mode, ip_whitelist: row.ip_whitelist, action: row.action,
  });
  dialogVisible.value = true;
}

async function save() {
  if (!form.name) { ElMessage.warning('请输入策略名称'); return; }
  if (form.scope === 'app' && !form.app_id) { ElMessage.warning('请选择应用'); return; }
  if (form.subject_type !== 'all' && !form.subject_id) { ElMessage.warning('请选择主体'); return; }
  const payload = {
    ...form,
    days: daysArray.value.join(','),
    app_id: Number(form.app_id) || 0,
    subject_id: Number(form.subject_id) || 0,
  };
  delete payload.subjectIds;
  try {
    if (editing.value) await api.admin.updatePolicy(editId.value, payload);
    else await api.admin.createPolicy(payload);
    ElMessage.success('保存成功');
    dialogVisible.value = false;
    await load();
  } catch { /* ignore */ }
}

async function toggle(row) {
  try {
    await api.admin.updatePolicy(row.id, {
      name: row.name, priority: row.priority, enabled: row.enabled, scope: row.scope,
      app_id: row.app_id, subject_type: row.subject_type, subject_id: row.subject_id,
      days: row.days, time_start: row.time_start, time_end: row.time_end,
      time_mode: row.time_mode, ip_whitelist: row.ip_whitelist, action: row.action,
    });
  } catch { row.enabled = row.enabled ? 0 : 1; }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(`确认删除策略「${row.name}」？`, '提示', { type: 'warning' });
    await api.admin.deletePolicy(row.id);
    ElMessage.success('已删除');
    await load();
  } catch { /* 取消或失败 */ }
}

async function runEvaluate() {
  try {
    const data = await api.admin.evaluatePolicy({
      userId: evalForm.userId,
      roleIds: String(evalForm.roleIds || '').split(',').map((s) => Number(s.trim())).filter(Boolean),
      appId: evalId.value,
      ip: evalForm.ip,
    });
    evalResult.value = data.result;
  } catch { /* ignore */ }
}

// days 复选框绑定（根据 form.days 双向同步）
const daysArray = computed({
  get: () => String(form.days || '').split(',').filter(Boolean),
  set: (v) => { form.days = v.join(','); },
});
const evalId = computed({ get: () => evalForm.appId, set: (v) => { evalForm.appId = v; } });

onMounted(load);
</script>

<style scoped>
.page-head { display: flex; align-items: flex-start; justify-content: space-between; margin-bottom: 16px; }
.page-title { margin: 0; font-size: 20px; font-weight: 600; }
.page-sub { margin: 4px 0 0; font-size: 13px; color: var(--text-secondary, #6b7280); }
.tip-alert { margin-bottom: 16px; }
.table-card { border-radius: var(--radius-md, 8px); }
.cond { font-size: 12px; color: var(--text-secondary, #6b7280); }
.eval-result { display: flex; align-items: center; gap: 8px; padding: 12px; background: var(--bg-surface-2, #f3f4f6); border-radius: 6px; font-size: 13px; }
</style>
