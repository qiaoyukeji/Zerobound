<template>
  <div>
    <h1 class="page-title">账号管理 <HelpTip content="管理系统用户。账号需被授权应用（直接分配或角色继承）后，才能在门户中看到并打开应用。" /></h1>
    <div class="toolbar">
      <el-tooltip content="创建一个可登录门户的新账号" placement="top">
        <el-button type="primary" :icon="Plus" @click="create">新增账号</el-button>
      </el-tooltip>
      <el-tooltip content="按行批量导入多个账号，格式为：账号,密码,姓名,角色名" placement="top">
        <el-button :icon="Upload" @click="importDialog = true">批量导入</el-button>
      </el-tooltip>
      <el-tooltip content="重新读取账号列表" placement="top">
        <el-button :icon="Refresh" @click="load">刷新</el-button>
      </el-tooltip>
    </div>
    <div class="table-wrap">
      <el-table :data="users" v-loading="loading" size="small" stripe>
        <el-table-column prop="id" label="ID" width="60" />
        <el-table-column prop="username" label="账号" width="130" />
        <el-table-column prop="real_name" label="姓名" width="110" />
        <el-table-column label="邮箱" min-width="190">
          <template #default="{ row }">
            <template v-if="row.email">
              <span>{{ row.email }}</span>
              <el-tag v-if="row.emailMfa" size="small" type="success" style="margin-left:4px">验证码</el-tag>
            </template>
            <span v-else class="text-muted">未绑定</span>
          </template>
        </el-table-column>
        <el-table-column label="角色" min-width="140">
          <template #default="{ row }">
            <el-tag v-for="r in row.roles" :key="r.id" size="small" style="margin-right:4px">{{ r.name }}</el-tag>
            <span v-if="!row.roles.length" class="text-muted">未分配</span>
          </template>
        </el-table-column>
        <el-table-column label="所属分组" min-width="150">
          <template #header>
            所属分组
            <HelpTip content="账号所属的账号分组（按单位 / 部门 / 科室 多层嵌套）。分组被授权应用后，成员自动继承访问权限。" />
          </template>
          <template #default="{ row }">
            <el-tag v-for="g in row.groups || []" :key="g.id" size="small" type="info" style="margin-right:4px">{{ g.name }}</el-tag>
            <span v-if="!(row.groups || []).length" class="text-muted">未分组</span>
          </template>
        </el-table-column>
        <el-table-column label="管理员" width="80">
          <template #default="{ row }">
            <el-tag :type="row.isAdmin ? 'warning' : 'info'" size="small">{{ row.isAdmin ? '是' : '否' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="安全" width="140">
          <template #default="{ row }">
            <el-tag v-if="row.mustChangePassword" size="small" type="warning" style="margin-right:3px">待改密</el-tag>
            <el-tag v-if="row.totpEnabled" size="small" type="success" style="margin-right:3px">MFA</el-tag>
            <el-tag v-if="row.accountType === 'temporary'" size="small" :type="row.accountExpired ? 'danger' : 'warning'">
              {{ row.accountExpired ? '已过期' : '临时' }}
            </el-tag>
            <span v-if="!row.totpEnabled && row.accountType !== 'temporary' && !row.mustChangePassword" class="text-muted">-</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="row.status === 1 ? 'success' : 'danger'" size="small">
              {{ row.status === 1 ? '启用' : '禁用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="created_at" label="创建时间" width="170">
          <template #default="{ row }">{{ fmt(row.created_at) }}</template>
        </el-table-column>
        <el-table-column width="340" fixed="right">
          <template #header>
            操作 <HelpTip content="分配应用：直接授权该账号可访问的应用；重置 MFA：清除双因素绑定，用户下次登录需重新绑定。" />
          </template>
          <template #default="{ row }">
            <el-button link type="primary" @click="assignApps(row)">分配应用</el-button>
            <el-button link type="primary" @click="edit(row)">编辑</el-button>
            <el-button link type="primary" @click="resetPassword(row)">重置密码</el-button>
            <el-button v-if="row.totpEnabled" link type="warning" @click="resetMfa(row)">重置MFA</el-button>
            <el-button link type="danger" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="dialog" :title="editing ? '编辑账号' : '新增账号'" width="540px">
      <el-form :model="form" label-width="82px">
        <el-form-item label="账号">
          <el-input v-model="form.username" :disabled="editing" placeholder="登录账号" />
        </el-form-item>
        <el-form-item v-if="!editing" label="密码">
          <el-input v-model="form.password" type="password" show-password placeholder="初始密码" />
          <div class="text-muted" style="line-height:1.4;margin-top:4px">{{ passwordHint }}</div>
        </el-form-item>
        <el-form-item label="姓名">
          <el-input v-model="form.realName" placeholder="真实姓名" />
        </el-form-item>
        <el-form-item label="邮箱">
          <el-input v-model="form.email" placeholder="选填，用于接收登录验证码（管理员填写视为已验证）" />
        </el-form-item>
        <el-form-item label="角色">
          <el-select v-model="form.roleIds" multiple style="width:100%" placeholder="可多选">
            <el-option v-for="r in roles" :key="r.id" :label="r.name" :value="r.id" />
          </el-select>
        </el-form-item>
        <el-form-item>
          <template #label>所属分组 <HelpTip content="一个账号可属于多个分组；对上级分组授权的应用会被下级分组成员自动继承。分组可在「账号分组」中维护。" /></template>
          <el-select v-model="form.groupIds" multiple filterable collapse-tags collapse-tags-tooltip style="width:100%" placeholder="选填，可多选">
            <el-option v-for="g in groupOptions" :key="g.id" :label="g.label" :value="g.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="管理员">
          <el-switch v-model="form.isAdmin" />
        </el-form-item>
        <el-form-item label="强制MFA">
          <el-switch v-model="form.forceMfa" />
          <span class="text-muted" style="margin-left:10px">要求该账号必须启用双因素认证</span>
        </el-form-item>
        <el-form-item label="账号类型">
          <el-radio-group v-model="form.accountType">
            <el-radio value="permanent">长期有效</el-radio>
            <el-radio value="temporary">临时账号</el-radio>
          </el-radio-group>
        </el-form-item>
        <template v-if="form.accountType === 'temporary'">
          <el-form-item label="生效日期">
            <el-date-picker v-model="form.validFrom" type="date" value-format="YYYY-MM-DD" placeholder="开始日期" style="width:100%" />
          </el-form-item>
          <el-form-item label="到期日期">
            <el-date-picker v-model="form.validUntil" type="date" value-format="YYYY-MM-DD" placeholder="到期日期" style="width:100%" />
          </el-form-item>
          <div class="text-muted" style="margin:-6px 0 12px 82px;font-size:12px">临时账号到期后自动失效，留空表示不限制</div>
        </template>
        <el-form-item v-if="editing" label="状态">
          <el-switch v-model="form.status" active-text="启用" inactive-text="禁用" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">确定</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="importDialog" title="批量导入账号" width="560px">
      <p class="text-muted" style="margin-top:0">
        每行一个账号，格式：<code>账号,密码,姓名,角色名</code>。角色可省略，多个角色用 <code>/</code> 分隔。密码要求：{{ passwordHint }}
      </p>
      <el-input v-model="importText" type="textarea" :rows="10"
        placeholder="zhangsan,Pass@1234,张三,员工&#10;lisi,Pass@1234,李四,员工/运维" />
      <template #footer>
        <el-button @click="importDialog = false">取消</el-button>
        <el-button type="primary" @click="doImport">开始导入</el-button>
      </template>
    </el-dialog>

    <!-- 分配应用：直接给该账号授权应用，无需先建角色 -->
    <el-dialog v-model="grantDialog" :title="`分配应用 · ${grantUserName}`" width="560px">
      <p class="text-muted" style="margin-top:0">
        勾选该账号可直接访问的应用。带「角色」或「分组」标记的应用已通过对应渠道继承获得权限，无需重复勾选。保存后立即生效。
      </p>
      <div class="grant-list" v-loading="grantLoading">
        <label v-for="a in grantApps" :key="a.id" class="grant-row">
          <el-checkbox v-model="a.granted" />
          <span class="grant-name">{{ a.name }}</span>
          <span class="text-muted grant-account">#{{ a.id }}</span>
          <el-tag v-if="a.viaRole" size="small" type="info" effect="plain">角色</el-tag>
          <el-tag v-if="a.viaGroup" size="small" type="success" effect="plain">分组</el-tag>
        </label>
        <el-empty v-if="!grantApps.length" description="暂无应用，请先在「内网应用」中新增" :image-size="60" />
      </div>
      <template #footer>
        <el-button @click="grantDialog = false">取消</el-button>
        <el-button type="primary" :loading="grantSaving" @click="saveUserApps">保存授权</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Upload, Refresh } from '@element-plus/icons-vue';
import { api } from '../../api';
import HelpTip from '../../components/HelpTip.vue';

const users = ref([]);
const roles = ref([]);
const groups = ref([]);
const loading = ref(false);
const saving = ref(false);
const dialog = ref(false);
const editing = ref(false);
const importDialog = ref(false);
const importText = ref('');
const grantDialog = ref(false);
const grantUserId = ref(0);
const grantUserName = ref('');
const grantApps = ref([]);
const grantLoading = ref(false);
const grantSaving = ref(false);
const passwordHint = ref('密码至少 8 位，且包含 2 类字符');
const defaultForm = {
  id: 0, username: '', password: '', realName: '', email: '', roleIds: [], groupIds: [], isAdmin: false, status: true,
  forceMfa: false, accountType: 'permanent', validFrom: '', validUntil: '',
};
const form = reactive({ ...defaultForm });

/** 分组下拉项：显示多级路径（如 总公司 / 研发部 / 平台科） */
const groupOptions = computed(() => {
  const map = new Map(groups.value.map((g) => [g.id, g]));
  const labelOf = (g) => {
    const names = [];
    let cur = g;
    let guard = 0;
    while (cur && guard++ < 30) {
      names.unshift(cur.name);
      cur = map.get(cur.parentId) || null;
    }
    return names.join(' / ');
  };
  return groups.value.map((g) => ({ id: g.id, label: labelOf(g) }));
});

function fmt(ts) { return ts ? new Date(ts * 1000).toLocaleString('zh-CN', { hour12: false }) : '-'; }

async function load() {
  loading.value = true;
  try {
    const [u, r, s, g] = await Promise.all([api.admin.users(), api.admin.roles(), api.admin.settings(), api.admin.groups()]);
    users.value = u.users;
    roles.value = r.roles;
    groups.value = g.groups || [];
    const rules = s.settings || {};
    passwordHint.value = `密码至少 ${rules.passwordMinLen || 8} 位，且包含 ${rules.passwordMinClasses ?? 2} 类字符（小写/大写/数字/符号）`;
  } catch { /* ignore */ } finally { loading.value = false; }
}

function create() {
  editing.value = false;
  Object.assign(form, defaultForm);
  dialog.value = true;
}

function edit(row) {
  editing.value = true;
  Object.assign(form, {
    ...defaultForm,
    id: row.id, username: row.username, password: '', realName: row.real_name,
    email: row.email || '',
    roleIds: row.roles.map((r) => r.id),
    groupIds: (row.groups || []).map((g) => g.id),
    isAdmin: row.isAdmin, status: row.status === 1,
    forceMfa: Boolean(row.forceMfa), accountType: row.account_type || 'permanent',
    validFrom: row.valid_from ? new Date(row.valid_from * 1000).toISOString().slice(0, 10) : '',
    validUntil: row.valid_until ? new Date(row.valid_until * 1000).toISOString().slice(0, 10) : '',
  });
  dialog.value = true;
}

async function save() {
  saving.value = true;
  try {
    const extra = {
      forceMfa: form.forceMfa, accountType: form.accountType,
      validFrom: form.validFrom, validUntil: form.validUntil,
    };
    if (editing.value) {
      await api.admin.updateUser(form.id, {
        realName: form.realName, email: form.email, roleIds: form.roleIds, groupIds: form.groupIds,
        isAdmin: form.isAdmin, status: form.status ? 1 : 0, ...extra,
      });
    } else {
      await api.admin.createUser({
        username: form.username, password: form.password, realName: form.realName,
        email: form.email, roleIds: form.roleIds, groupIds: form.groupIds, isAdmin: form.isAdmin, ...extra,
      });
    }
    ElMessage.success('保存成功');
    dialog.value = false;
    await load();
  } catch { /* ignore */ } finally { saving.value = false; }
}

async function assignApps(row) {
  grantUserId.value = row.id;
  grantUserName.value = row.real_name || row.username;
  grantApps.value = [];
  grantDialog.value = true;
  grantLoading.value = true;
  try {
    const data = await api.admin.userApps(row.id);
    grantApps.value = data.apps;
  } catch { /* ignore */ } finally { grantLoading.value = false; }
}
async function saveUserApps() {
  grantSaving.value = true;
  try {
    const appIds = grantApps.value.filter((a) => a.granted).map((a) => a.id);
    await api.admin.setUserApps(grantUserId.value, appIds);
    ElMessage.success('应用授权已保存');
    grantDialog.value = false;
    await load();
  } catch { /* ignore */ } finally { grantSaving.value = false; }
}

async function resetPassword(row) {
  try {
    const { value } = await ElMessageBox.prompt(`为账号「${row.username}」设置新密码`, '重置密码', {
      inputType: 'password', inputPlaceholder: '请输入新密码',
      confirmButtonText: '确定重置', cancelButtonText: '取消',
    });
      await api.admin.resetPassword(row.id, value);
      ElMessage.success('密码已重置，该用户下次登录须修改密码');
  } catch { /* 用户取消或请求失败 */ }
}

async function resetMfa(row) {
  try {
    await ElMessageBox.confirm(
      `确认重置账号「${row.username}」的双因素认证？该用户需重新绑定验证器，其恢复码与可信设备将全部清除。`,
      '重置 MFA', { type: 'warning' },
    );
    await api.admin.resetUserMfa(row.id);
    ElMessage.success('已重置，用户下次登录需重新绑定');
    await load();
  } catch { /* 取消或失败 */ }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(`确认删除账号「${row.username}」？此操作不可撤销。`, '警告', { type: 'warning' });
    await api.admin.deleteUser(row.id);
    ElMessage.success('已删除');
    await load();
  } catch { /* ignore */ }
}

async function doImport() {
  const lines = importText.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const usersPayload = lines.map((line) => {
    const [username, password, realName, rolesText] = line.split(',').map((s) => (s || '').trim());
    return { username, password, realName, roles: rolesText ? rolesText.split('/').map((s) => s.trim()) : [] };
  });
  try {
    const data = await api.admin.importUsers({ users: usersPayload });
    const warnings = [...(data.skippedDetails || []), ...(data.roleWarnings || [])];
    if (warnings.length) {
      ElMessageBox.alert(
        `导入完成：成功 ${data.created}，跳过 ${data.skipped}。\n\n${warnings.map((w) => '• ' + w).join('\n')}`,
        '导入结果（含未匹配项）',
        { type: 'warning' },
      ).catch(() => {});
    } else {
      ElMessage.success(`导入完成：成功 ${data.created}，跳过 ${data.skipped}`);
    }
    importDialog.value = false;
    importText.value = '';
    await load();
  } catch { /* ignore */ }
}

onMounted(load);
</script>

<style scoped>
.grant-list { max-height: 360px; overflow-y: auto; border: 1px solid var(--border, #e5e7eb); border-radius: 8px; }
.grant-row { display: flex; align-items: center; gap: 8px; padding: 8px 12px; cursor: pointer; border-bottom: 1px solid var(--border, #e5e7eb); }
.grant-row:last-child { border-bottom: none; }
.grant-row:hover { background: var(--fill, #f5f7fa); }
.grant-name { font-weight: 500; }
.grant-account { font-size: 12px; }
</style>
