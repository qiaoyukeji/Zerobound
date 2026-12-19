<template>
  <div class="page-wrap">
    <div class="page-head">
      <div>
        <h2 class="page-title">
          应用分类
          <HelpTip content="分类用于员工门户「内网应用」的分组展示与排序（如 办公系统 / 研发平台 / 财务系统）；排序值越小越靠前。" />
        </h2>
        <p class="page-sub">创建内网应用分类，前台门户将按分类分组展示应用；排序值越小越靠前</p>
      </div>
      <div class="head-actions">
        <el-tooltip content="重新读取分类列表与应用数量" placement="top">
          <el-button :icon="Refresh" @click="load">刷新</el-button>
        </el-tooltip>
        <el-tooltip content="新建一个应用分类，随后可在内网应用中选择归属分类" placement="top">
          <el-button type="primary" :icon="Plus" @click="openCreate">新建分类</el-button>
        </el-tooltip>
      </div>
    </div>

    <el-alert
      title="分类删除后，原分类下的应用会自动变为“未分类”，不会删除应用本身。"
      type="info"
      show-icon
      :closable="false"
      style="margin-bottom: 16px;"
    />

    <el-card shadow="never" class="table-card">
      <el-table :data="rows" v-loading="loading" size="small" row-key="id">
        <el-table-column prop="id" label="ID" width="70" />
        <el-table-column prop="name" label="分类名称" min-width="160" />
        <el-table-column prop="description" label="描述" min-width="220" show-overflow-tooltip />
        <el-table-column prop="sortOrder" label="排序值" width="100" align="center" />
        <el-table-column prop="appCount" label="应用数" width="90" align="center" />
        <el-table-column label="操作" width="160" fixed="right">
          <template #default="{ row }">
            <el-button link size="small" @click="openEdit(row)">编辑</el-button>
            <el-button link type="danger" size="small" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!rows.length && !loading" description="暂无分类，点击右上角新建" />
    </el-card>

    <el-dialog v-model="dialog.visible" :title="dialog.editId ? '编辑分类' : '新建分类'" width="480px" destroy-on-close @closed="resetForm">
      <el-form :model="form" label-width="84px">
        <el-form-item label="分类名称" required>
          <el-input v-model="form.name" maxlength="40" placeholder="如：办公系统 / 研发平台 / 财务系统" />
        </el-form-item>
        <el-form-item label="描述">
          <el-input v-model="form.description" maxlength="200" placeholder="可选，分类用途说明" />
        </el-form-item>
        <el-form-item label="排序值">
          <el-input-number v-model="form.sortOrder" :min="0" :max="9999" />
          <span class="form-hint">越小越靠前</span>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialog.visible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submit">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
/**
 * 应用分类管理页：创建/编辑/删除分类，控制前台门户的应用分组。
 */
import { ref, reactive, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Refresh } from '@element-plus/icons-vue';
import { api } from '../../api';
import HelpTip from '../../components/HelpTip.vue';

const rows = ref([]);
const loading = ref(false);
const saving = ref(false);
const dialog = reactive({ visible: false, editId: null });
const form = reactive({ name: '', description: '', sortOrder: 0 });

async function load() {
  loading.value = true;
  try {
    const data = await api.admin.categories();
    rows.value = (data.categories || []).map((c) => ({
      ...c,
      sortOrder: c.sort_order ?? c.sortOrder ?? 0,
      appCount: c.app_count ?? 0,
    }));
  } finally { loading.value = false; }
}

function resetForm() {
  dialog.editId = null;
  form.name = ''; form.description = ''; form.sortOrder = 0;
}
function openCreate() { resetForm(); dialog.visible = true; }
function openEdit(row) {
  dialog.editId = row.id;
  form.name = row.name;
  form.description = row.description || '';
  form.sortOrder = row.sortOrder;
  dialog.visible = true;
}

async function submit() {
  if (!form.name.trim()) return ElMessage.warning('请填写分类名称');
  saving.value = true;
  try {
    const payload = { name: form.name, description: form.description, sortOrder: form.sortOrder };
    if (dialog.editId) await api.admin.updateCategory(dialog.editId, payload);
    else await api.admin.createCategory(payload);
    ElMessage.success('已保存');
    dialog.visible = false;
    await load();
  } finally { saving.value = false; }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(
      `确定删除分类「${row.name}」？该分类下的 ${row.appCount} 个应用将变为“未分类”。`,
      '删除确认', { type: 'warning' });
  } catch { return; }
  await api.admin.deleteCategory(row.id);
  ElMessage.success('已删除');
  await load();
}

onMounted(load);
</script>

<style scoped>
.form-hint { margin-left: 10px; font-size: 12px; color: var(--text-tertiary); }
</style>
