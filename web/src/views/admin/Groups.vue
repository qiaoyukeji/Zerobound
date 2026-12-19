<template>
  <div class="page-wrap">
    <div class="page-head">
      <div>
        <h2 class="page-title">
          账号分组
          <HelpTip content="按组织架构建立多层分组（如 单位 → 部门 → 科室）。对某个分组授权应用后，其下级分组的成员会自动继承；同时仍支持按角色授权与按账号直接授权。" :width="300" />
        </h2>
        <p class="page-sub">按组织层级（单位 / 部门 / 科室 等）组织账号，并可对分组批量授权内网应用；下级分组自动继承上级分组的应用授权。</p>
      </div>
      <div class="head-actions">
        <el-tooltip content="刷新分组、成员与授权应用统计" placement="top">
          <el-button :icon="Refresh" @click="load">刷新</el-button>
        </el-tooltip>
        <el-tooltip content="创建一个顶层分组，后续可在其下继续新增子分组" placement="top">
          <el-button type="primary" :icon="Plus" @click="openCreate(0)">新增顶层分组</el-button>
        </el-tooltip>
      </div>
    </div>

    <el-alert type="info" :closable="false" style="margin-bottom: 16px">
      分组授权与角色授权、账号直接授权<b>并集生效</b>：任意一种方式授权后，用户即可在门户看到并访问对应应用。
      删除分组前需先处理其下级分组；删除分组会同时移除该分组的成员关系与应用授权，但不会删除账号与应用本身。
    </el-alert>

    <el-card shadow="never" class="table-card">
      <el-table
        v-if="treeGroups.length"
        :data="treeGroups"
        v-loading="loading"
        size="small"
        row-key="id"
        default-expand-all
        :tree-props="{ children: 'children' }"
      >
        <el-table-column label="分组名称" min-width="240">
          <template #default="{ row }">
            <span class="group-name">{{ row.name }}</span>
            <el-tag v-if="row.children?.length" size="small" type="info" effect="plain" style="margin-left:6px">
              {{ row.children.length }} 个下级
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="description" label="说明" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">
            <span v-if="row.description">{{ row.description }}</span>
            <span v-else class="text-muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="直属成员" width="90" align="center">
          <template #header>
            直属成员 <HelpTip content="直接归属该分组的账号数量（不含下级分组成员）。" />
          </template>
          <template #default="{ row }">{{ row.memberCount }}</template>
        </el-table-column>
        <el-table-column label="授权应用" width="90" align="center">
          <template #header>
            授权应用 <HelpTip content="直接授权给该分组的应用数量；下级分组成员会自动继承。" />
          </template>
          <template #default="{ row }">{{ row.appCount }}</template>
        </el-table-column>
        <el-table-column prop="sortOrder" label="排序" width="70" align="center" />
        <el-table-column width="330" fixed="right">
          <template #header>
            操作 <HelpTip content="新增子分组、维护成员、授权应用或编辑 / 删除当前分组。" />
          </template>
          <template #default="{ row }">
            <el-tooltip content="在当前分组下创建子分组（如 部门 下建 科室）" placement="top">
              <el-button link type="primary" @click="openCreate(row.id)">新增子分组</el-button>
            </el-tooltip>
            <el-tooltip content="设置直接归属该分组的账号" placement="top">
              <el-button link type="primary" @click="openMembers(row)">成员</el-button>
            </el-tooltip>
            <el-tooltip content="为分组勾选可访问的内网应用（下级成员继承）" placement="top">
              <el-button link type="primary" @click="openApps(row)">授权应用</el-button>
            </el-tooltip>
            <el-tooltip content="修改分组名称、上级分组或说明" placement="top">
              <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
            </el-tooltip>
            <el-tooltip content="删除该分组（需先删除下级分组）" placement="top">
              <el-button link type="danger" @click="remove(row)">删除</el-button>
            </el-tooltip>
          </template>
        </el-table-column>
      </el-table>
      <div v-if="loading && !treeGroups.length" class="grant-list-empty">正在加载分组…</div>
      <el-empty v-else-if="!treeGroups.length" description="暂无账号分组，点击右上角「新增顶层分组」开始创建（如：总公司 → 研发部 → 平台科）" />
    </el-card>

    <!-- 新建 / 编辑分组 -->
    <el-dialog v-model="formDialog" :title="form.id ? '编辑分组' : '新增分组'" width="520px" destroy-on-close>
      <el-form :model="form" label-width="90px">
        <el-form-item label="分组名称" required>
          <el-input v-model="form.name" maxlength="60" placeholder="如：总公司 / 研发部 / 平台科" />
        </el-form-item>
        <el-form-item label="上级分组">
          <el-select v-model="form.parentId" style="width:100%">
            <el-option :value="0" label="（无，作为顶层分组）" />
            <el-option
              v-for="g in parentOptions"
              :key="g.id"
              :value="g.id"
              :label="g.pathLabel"
            />
          </el-select>
          <div class="form-hint">层级示例：总公司 → 研发部 → 平台科；上级分组授权的应用会传递给下级成员。</div>
        </el-form-item>
        <el-form-item label="说明">
          <el-input v-model="form.description" maxlength="200" placeholder="选填，如：负责平台研发的科室" />
        </el-form-item>
        <el-form-item label="排序值">
          <el-input-number v-model="form.sortOrder" :min="0" :max="9999" />
          <span class="form-hint">越小越靠前</span>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="formDialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveGroup">保存</el-button>
      </template>
    </el-dialog>

    <!-- 分组—成员 -->
    <el-dialog v-model="memberDialog" :title="`管理成员 · ${currentGroup?.name || ''}`" width="580px" destroy-on-close>
      <p class="text-muted" style="margin-top:0">
        勾选直接归属该分组的账号。成员同时自动继承其上级分组的应用授权；一个账号可属于多个分组。
      </p>
      <div class="grant-toolbar">
        <el-input v-model="memberKeyword" placeholder="搜索账号 / 姓名" clearable style="width:220px" :prefix-icon="Search" />
        <el-button link type="primary" @click="selectVisibleMembers">全选当前结果</el-button>
        <el-button link @click="clearMembers">清空选择</el-button>
        <span class="text-muted" style="margin-left:auto;font-size:12px">已选 {{ selectedMemberIds.length }} 人</span>
      </div>
      <div class="grant-list" v-loading="memberLoading">
        <label v-for="u in filteredUsers" :key="u.id" class="grant-row">
          <el-checkbox :model-value="selectedMemberIds.includes(u.id)" @change="(v) => toggleMember(u.id, v)" />
          <span class="grant-name">{{ u.realName || u.username }}</span>
          <span class="text-muted grant-account">@{{ u.username }}</span>
          <el-tag v-if="u.status !== 1" size="small" type="danger" effect="plain">禁用</el-tag>
          <el-tag v-for="g in u.groups || []" :key="g.id" size="small" type="info" effect="plain">{{ g.name }}</el-tag>
        </label>
        <el-empty v-if="!filteredUsers.length" description="没有匹配的账号" :image-size="60" />
      </div>
      <template #footer>
        <el-button @click="memberDialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveMembers">保存成员</el-button>
      </template>
    </el-dialog>

    <!-- 分组—授权应用 -->
    <el-dialog v-model="appDialog" :title="`授权应用 · ${currentGroup?.name || ''}`" width="580px" destroy-on-close>
      <p class="text-muted" style="margin-top:0">
        勾选该分组可访问的内网应用，保存后该分组及其下级分组的成员即可在门户看到并访问。与其他授权方式并集生效。
      </p>
      <div class="grant-toolbar">
        <el-input v-model="appKeyword" placeholder="搜索应用名称" clearable style="width:220px" :prefix-icon="Search" />
        <el-button link type="primary" @click="selectVisibleApps">全选当前结果</el-button>
        <el-button link @click="clearApps">清空选择</el-button>
        <span class="text-muted" style="margin-left:auto;font-size:12px">已选 {{ selectedAppIds.length }} 个</span>
      </div>
      <div class="grant-list" v-loading="appLoading">
        <label v-for="a in filteredApps" :key="a.id" class="grant-row">
          <el-checkbox :model-value="selectedAppIds.includes(a.id)" @change="(v) => toggleApp(a.id, v)" />
          <span class="grant-name">{{ a.name }}</span>
          <span class="text-muted grant-account">#{{ a.id }}</span>
          <el-tag v-if="!a.enabled" size="small" type="info" effect="plain">已下线</el-tag>
        </label>
        <el-empty v-if="!filteredApps.length" description="暂无应用，请先在「内网应用」中新增" :image-size="60" />
      </div>
      <template #footer>
        <el-button @click="appDialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveApps">保存授权</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
/**
 * 账号分组管理页
 * - 树形多层分组（单位 / 部门 / 科室…），支持新增顶级 / 子分组、编辑、删除（须先删除下级）。
 * - 维护分组直属成员，并为分组批量授权内网应用；下级成员自动继承上级分组授权。
 */
import { ref, reactive, computed, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Refresh, Search } from '@element-plus/icons-vue';
import { api } from '../../api';
import HelpTip from '../../components/HelpTip.vue';

const groups = ref([]);
const users = ref([]);
const apps = ref([]);
const loading = ref(false);
const saving = ref(false);

const formDialog = ref(false);
const form = reactive({ id: 0, name: '', parentId: 0, description: '', sortOrder: 0 });

const memberDialog = ref(false);
const memberLoading = ref(false);
const memberKeyword = ref('');
const selectedMemberIds = ref([]);

const appDialog = ref(false);
const appLoading = ref(false);
const appKeyword = ref('');
const selectedAppIds = ref([]);

const currentGroup = ref(null);

const byId = computed(() => new Map(groups.value.map((g) => [g.id, g])));

/** 生成分组完整路径（如 总公司 / 研发部 / 平台科） */
function pathOf(g) {
  const names = [];
  let cur = g;
  let guard = 0;
  while (cur && guard++ < 30) {
    names.unshift(cur.name);
    cur = byId.value.get(cur.parentId) || null;
  }
  return names.join(' / ');
}

/** 扁平分组 → 树（按 sortOrder、id 排序） */
const treeGroups = computed(() => {
  const sorted = [...groups.value].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const map = new Map(sorted.map((g) => [g.id, { ...g, children: [] }]));
  const roots = [];
  for (const g of map.values()) {
    const parent = g.parentId ? map.get(g.parentId) : null;
    if (parent) parent.children.push(g);
    else roots.push(g);
  }
  return roots;
});

const flatGroups = computed(() => {
  const out = [];
  const walk = (nodes, depth) => {
    for (const n of nodes) {
      out.push({ ...n, depth });
      if (n.children?.length) walk(n.children, depth + 1);
    }
  };
  walk(treeGroups.value, 0);
  return out;
});

const parentOptions = computed(() => {
  const selfId = form.id;
  // 编辑时排除自身及全部下级，避免形成循环
  const excluded = new Set();
  if (selfId) {
    const collect = (id) => {
      excluded.add(id);
      for (const g of groups.value) if (g.parentId === id) collect(g.id);
    };
    collect(selfId);
  }
  return flatGroups.value
    .filter((g) => !excluded.has(g.id))
    .map((g) => ({ id: g.id, pathLabel: `${'　'.repeat(g.depth)}${g.depth ? '└ ' : ''}${g.name}` }));
});

const filteredUsers = computed(() => {
  const q = memberKeyword.value.trim().toLowerCase();
  if (!q) return users.value;
  return users.value.filter((u) =>
    String(u.username || '').toLowerCase().includes(q) || String(u.realName || '').toLowerCase().includes(q));
});

const filteredApps = computed(() => {
  const q = appKeyword.value.trim().toLowerCase();
  if (!q) return apps.value;
  return apps.value.filter((a) => String(a.name || '').toLowerCase().includes(q));
});

async function load() {
  loading.value = true;
  try {
    const [g, u, a] = await Promise.all([api.admin.groups(), api.admin.users(), api.admin.apps()]);
    groups.value = g.groups || [];
    users.value = u.users || [];
    apps.value = a.apps || [];
  } catch { /* 拦截器已提示 */ } finally { loading.value = false; }
}

function openCreate(parentId = 0) {
  Object.assign(form, { id: 0, name: '', parentId, description: '', sortOrder: 0 });
  formDialog.value = true;
}

function openEdit(row) {
  Object.assign(form, {
    id: row.id, name: row.name, parentId: row.parentId || 0,
    description: row.description || '', sortOrder: row.sortOrder || 0,
  });
  formDialog.value = true;
}

async function saveGroup() {
  if (!form.name.trim()) return ElMessage.warning('请填写分组名称');
  saving.value = true;
  try {
    const payload = {
      name: form.name.trim(), parentId: form.parentId || 0,
      description: form.description, sortOrder: form.sortOrder,
    };
    if (form.id) await api.admin.updateGroup(form.id, payload);
    else await api.admin.createGroup(payload);
    ElMessage.success(form.id ? '分组已保存' : '分组已创建');
    formDialog.value = false;
    await load();
  } catch (err) {
    ElMessage.error(err?.response?.data?.error || err?.message || '保存失败');
  } finally { saving.value = false; }
}

function openMembers(row) {
  currentGroup.value = row;
  memberKeyword.value = '';
  selectedMemberIds.value = [...(row.memberIds || [])];
  memberDialog.value = true;
}

function toggleMember(id, checked) {
  if (checked) { if (!selectedMemberIds.value.includes(id)) selectedMemberIds.value.push(id); }
  else selectedMemberIds.value = selectedMemberIds.value.filter((x) => x !== id);
}
function selectVisibleMembers() {
  for (const u of filteredUsers.value) if (!selectedMemberIds.value.includes(u.id)) selectedMemberIds.value.push(u.id);
}
function clearMembers() { selectedMemberIds.value = []; }

async function saveMembers() {
  saving.value = true;
  try {
    await api.admin.setGroupMembers(currentGroup.value.id, selectedMemberIds.value);
    ElMessage.success('成员已保存');
    memberDialog.value = false;
    await load();
  } catch (err) {
    ElMessage.error(err?.response?.data?.error || err?.message || '保存失败');
  } finally { saving.value = false; }
}

function openApps(row) {
  currentGroup.value = row;
  appKeyword.value = '';
  selectedAppIds.value = [...(row.appIds || [])];
  appDialog.value = true;
}

function toggleApp(id, checked) {
  if (checked) { if (!selectedAppIds.value.includes(id)) selectedAppIds.value.push(id); }
  else selectedAppIds.value = selectedAppIds.value.filter((x) => x !== id);
}
function selectVisibleApps() {
  for (const a of filteredApps.value) if (!selectedAppIds.value.includes(a.id)) selectedAppIds.value.push(a.id);
}
function clearApps() { selectedAppIds.value = []; }

async function saveApps() {
  saving.value = true;
  try {
    await api.admin.setGroupApps(currentGroup.value.id, selectedAppIds.value);
    ElMessage.success('分组应用授权已保存');
    appDialog.value = false;
    await load();
  } catch (err) {
    ElMessage.error(err?.response?.data?.error || err?.message || '保存失败');
  } finally { saving.value = false; }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(
      `确认删除分组「${row.name}」？将移除该分组的成员关系与应用授权（不会删除账号与应用本身）。`,
      '删除分组', { type: 'warning' },
    );
  } catch { return; }
  try {
    await api.admin.deleteGroup(row.id);
    ElMessage.success('分组已删除');
    await load();
  } catch (err) {
    ElMessage.error(err?.response?.data?.error || err?.message || '删除失败');
  }
}

onMounted(load);
</script>

<style scoped>
.group-name { font-weight: 600; color: var(--text-primary); }
.grant-list-empty { padding: 28px 0; text-align: center; color: var(--text-tertiary); font-size: 13px; }
.form-hint { margin-left: 10px; font-size: 12px; color: var(--text-tertiary); }
.grant-toolbar { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
.grant-list { max-height: 360px; overflow-y: auto; border: 1px solid var(--border, #e5e7eb); border-radius: 8px; }
.grant-row { display: flex; align-items: center; gap: 8px; padding: 8px 12px; cursor: pointer; border-bottom: 1px solid var(--border, #e5e7eb); }
.grant-row:last-child { border-bottom: none; }
.grant-row:hover { background: var(--fill, #f5f7fa); }
.grant-name { font-weight: 500; }
.grant-account { font-size: 12px; }
</style>
