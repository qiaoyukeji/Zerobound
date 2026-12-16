<template>
  <div>
    <h1 class="page-title">角色权限 <HelpTip content="用角色批量管理权限：给角色授权应用后，把账号加入该角色，成员即可访问对应应用。适合多人批量授权。" /></h1>
    <div class="toolbar">
      <el-tooltip content="创建一个权限分组角色" placement="top">
        <el-button type="primary" :icon="Plus" @click="create">新增角色</el-button>
      </el-tooltip>
      <el-tooltip content="重新读取角色列表" placement="top">
        <el-button :icon="Refresh" @click="load">刷新</el-button>
      </el-tooltip>
    </div>
    <div class="table-wrap">
      <el-table :data="roles" v-loading="loading" size="small" stripe>
        <el-table-column prop="id" label="ID" width="60" />
        <el-table-column prop="name" label="角色名称" width="180" />
        <el-table-column prop="description" label="描述" min-width="200" />
        <el-table-column prop="user_count" label="成员数" width="90" />
        <el-table-column prop="app_count" label="应用数" width="90" />
        <el-table-column width="180" fixed="right">
          <template #header>
            操作 <HelpTip content="授权应用：勾选该角色可访问的应用，角色下所有成员自动继承。" />
          </template>
          <template #default="{ row }">
            <el-button link type="primary" @click="edit(row)">编辑</el-button>
            <el-button link type="primary" @click="assignApps(row)">授权应用</el-button>
            <el-button link type="danger" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="dialog" :title="editing ? '编辑角色' : '新增角色'" width="480px">
      <el-form :model="form" label-width="82px">
        <el-form-item label="角色名称"><el-input v-model="form.name" /></el-form-item>
        <el-form-item label="描述"><el-input v-model="form.description" type="textarea" :rows="3" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialog = false">取消</el-button>
        <el-button type="primary" @click="save">确定</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="appDialog" title="配置角色可访问应用" width="520px">
      <p class="text-muted" style="margin-top:0">勾选该角色可以访问的内网应用，保存后立即生效。</p>
      <el-checkbox-group v-model="selectedApps" class="app-checks">
        <el-checkbox v-for="app in apps" :key="app.id" :value="app.id" :label="app.id">
          {{ app.name }} <span class="text-muted">#{{ app.id }}</span>
        </el-checkbox>
      </el-checkbox-group>
      <el-empty v-if="!apps.length" description="暂无应用，请先在应用管理中新增" />
      <template #footer>
        <el-button @click="appDialog = false">取消</el-button>
        <el-button type="primary" @click="saveApps">保存授权</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Refresh } from '@element-plus/icons-vue';
import { api } from '../../api';
import HelpTip from '../../components/HelpTip.vue';

const roles = ref([]);
const apps = ref([]);
const loading = ref(false);
const dialog = ref(false);
const editing = ref(false);
const appDialog = ref(false);
const selectedApps = ref([]);
const currentRole = ref(null);
const form = reactive({ id: 0, name: '', description: '' });

async function load() {
  loading.value = true;
  try {
    const [r, a] = await Promise.all([api.admin.roles(), api.admin.apps()]);
    roles.value = r.roles;
    apps.value = a.apps;
  } catch { /* ignore */ } finally { loading.value = false; }
}

function create() {
  editing.value = false;
  Object.assign(form, { id: 0, name: '', description: '' });
  dialog.value = true;
}
function edit(row) {
  editing.value = true;
  Object.assign(form, { id: row.id, name: row.name, description: row.description });
  dialog.value = true;
}
async function save() {
  try {
    if (editing.value) await api.admin.updateRole(form.id, { name: form.name, description: form.description });
    else await api.admin.createRole({ name: form.name, description: form.description });
    ElMessage.success('保存成功');
    dialog.value = false;
    await load();
  } catch { /* ignore */ }
}

async function assignApps(row) {
  currentRole.value = row;
  selectedApps.value = [];
  appDialog.value = true;
  try {
    const all = await api.admin.apps();
    apps.value = all.apps;
    const detail = await api.admin.roles();
    const found = detail.roles.find((r) => r.id === row.id);
    selectedApps.value = found ? found.appIds || [] : [];
  } catch { /* ignore */ }
}
async function saveApps() {
  try {
    await api.admin.setRoleApps(currentRole.value.id, selectedApps.value);
    ElMessage.success('授权已更新');
    appDialog.value = false;
    await load();
  } catch { /* ignore */ }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(`确认删除角色「${row.name}」？关联的权限将一并移除。`, '警告', { type: 'warning' });
    await api.admin.deleteRole(row.id);
    ElMessage.success('已删除');
    await load();
  } catch { /* ignore */ }
}

onMounted(load);
</script>

<style scoped>
.app-checks { display: flex; flex-direction: column; gap: 10px; max-height: 320px; overflow-y: auto; }
</style>
