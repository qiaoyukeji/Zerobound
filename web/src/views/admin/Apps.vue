<template>
  <div>
    <h1 class="page-title">内网应用 <HelpTip content="把内网的 Web 系统登记为可代理访问的应用。创建后需在「分配用户」中授权账号，用户才能从门户打开。" /></h1>
    <div class="toolbar">
      <el-tooltip content="登记一个新的内网 Web 应用，配置后端地址与访问路径" placement="top">
        <el-button type="primary" :icon="Plus" @click="create">新增应用</el-button>
      </el-tooltip>
      <el-tooltip content="重新读取应用列表，同步最新配置" placement="top">
        <el-button :icon="Refresh" @click="load">刷新</el-button>
      </el-tooltip>
      <el-tooltip content="查看支持代理的应用类型与限制" placement="top">
        <el-button :icon="QuestionFilled" @click="showSupportGuide">代理能力说明</el-button>
      </el-tooltip>
    </div>
    <div class="table-wrap">
      <el-table :data="apps" v-loading="loading" size="small" stripe>
        <el-table-column prop="id" label="ID" width="60" />
        <el-table-column prop="name" label="应用名称" width="150" />
        <el-table-column label="分类" width="120">
          <template #default="{ row }">
            <el-tag v-if="row.category_id && categoryMap[row.category_id]" size="small" type="info">
              {{ categoryMap[row.category_id] }}
            </el-tag>
            <span v-else class="text-muted">未分类</span>
          </template>
        </el-table-column>
        <el-table-column prop="target_url" min-width="220" show-overflow-tooltip>
          <template #header>
            后端地址 <HelpTip content="代理实际转发到的目标地址（协议+域名+端口）。点击「连通检测」可验证是否可达。" />
          </template>
        </el-table-column>
        <el-table-column prop="path_prefix" width="120">
          <template #header>
            路径前缀 <HelpTip content="当后端应用不在根路径时需要填写，如 /admin；一般留空即可。" />
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag :type="row.enabled ? 'success' : 'info'" size="small">{{ row.enabled ? '启用' : '下线' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column min-width="200">
          <template #header>
            授权范围 <HelpTip content="哪些账号可访问该应用：「账号」为直接授权，「角色」为通过角色批量继承，「分组」为通过账号分组继承（含上级分组）。三种方式并集生效。" :width="300" />
          </template>
          <template #default="{ row }">
            <el-tooltip
              :content="`直接授权 ${row.direct_user_count || 0} 个账号 · 角色继承 ${row.role_count || 0} 个角色 · 分组授权 ${row.group_count || 0} 个分组`"
              placement="top"
            >
              <div class="grant-summary">
                <span v-if="row.direct_user_count" class="grant-badge direct">账号 {{ row.direct_user_count }}</span>
                <span v-if="row.role_count" class="grant-badge role">角色 {{ row.role_count }}</span>
                <span v-if="row.group_count" class="grant-badge group">分组 {{ row.group_count }}</span>
                <span v-if="!row.direct_user_count && !row.role_count && !row.group_count" class="text-muted">未授权</span>
              </div>
            </el-tooltip>
          </template>
        </el-table-column>
        <el-table-column width="180">
          <template #header>
            安全增强 <HelpTip content="水印、数据脱敏、SSO 代填等应用层安全措施，按需开启。" />
          </template>
          <template #default="{ row }">
            <el-tag v-if="row.watermark_enabled" size="small" type="warning" style="margin:2px">水印</el-tag>
            <el-tag v-if="row.mask_sensitive" size="small" type="warning" style="margin:2px">脱敏</el-tag>
            <el-tag v-if="row.sso_enabled" size="small" type="primary" style="margin:2px">SSO代填</el-tag>
            <span v-if="!row.watermark_enabled && !row.mask_sensitive && !row.sso_enabled" class="text-muted">-</span>
          </template>
        </el-table-column>
        <el-table-column width="140">
          <template #header>
            代理增强 <HelpTip content="自定义请求/响应 Header 规则与内层正向代理配置。" />
          </template>
          <template #default="{ row }">
            <el-tag v-if="row.header_rules?.length" size="small" type="success" style="margin:2px">Header {{ row.header_rules.length }}</el-tag>
            <el-tag v-if="row.upstream_proxy" size="small" type="info" style="margin:2px">内层代理</el-tag>
            <span v-if="!row.header_rules?.length && !row.upstream_proxy" class="text-muted">-</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="400" fixed="right">
          <template #default="{ row }">
            <el-tooltip content="把该应用直接授权给指定账号" placement="top">
              <el-button link type="primary" @click="assignUsers(row)">分配用户</el-button>
            </el-tooltip>
            <el-tooltip content="把该应用授权给账号分组，分组及下级分组成员自动继承" placement="top">
              <el-button link type="primary" @click="assignGroups(row)">分配分组</el-button>
            </el-tooltip>
            <el-tooltip content="修改该应用的地址、路径与安全配置" placement="top">
              <el-button link type="primary" @click="edit(row)">编辑</el-button>
            </el-tooltip>
            <el-tooltip content="测试后端地址是否可达（返回 HTTP 状态码）" placement="top">
              <el-button link type="primary" @click="check(row)">连通检测</el-button>
            </el-tooltip>
            <el-tooltip content="在新窗口以当前登录态打开该应用" placement="top">
              <el-button link type="primary" @click="openApp(row)" title="在桌面应用窗口或浏览器新标签打开该应用门户">打开</el-button>
            </el-tooltip>
            <el-tooltip content="删除应用及其全部授权" placement="top">
              <el-button link type="danger" @click="remove(row)">删除</el-button>
            </el-tooltip>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="dialog" :title="editing ? '编辑应用' : '新增应用'" width="620px">
      <el-form :model="form" label-width="110px">
        <el-form-item label="应用名称">
          <el-input v-model="form.name" placeholder="如：OA 系统" />
        </el-form-item>

        <el-form-item label="所属分类">
          <el-select v-model="form.categoryId" placeholder="未分类" style="width:100%" clearable>
            <el-option v-for="c in categories" :key="c.id" :label="c.name" :value="c.id" />
          </el-select>
          <div class="text-muted" style="line-height:1.4;margin-top:4px">
            分类用于门户分组展示，可在「应用分类」页面创建与管理
          </div>
        </el-form-item>

        <!-- 填写后端地址后，实时展示最终完整 URL，避免路径拼错导致白屏 -->
        <el-form-item label="后端地址">
          <el-input v-model="form.targetUrl" placeholder="http://10.0.0.10:8080" />
          <div class="text-muted" style="line-height:1.4;margin-top:4px">
            只填协议 + 域名 + 端口，如 <code>http://10.0.0.10:8080</code>；<b style="color:#d97706">不要</b>粘贴带页面路径或 <code>#</code> 的完整网址。
          </div>
          <div class="url-preview" :class="{ invalid: targetPreviewInvalid }">
            <div class="url-preview-head">
              <el-icon><Connection /></el-icon>
              <span>填写完成后的最终地址</span>
              <el-tag v-if="!targetPreviewInvalid" size="small" type="success" effect="plain">实时生效</el-tag>
            </div>
            <div class="url-preview-flow">
              <span class="flow-label">用户打开</span>
              <code class="flow-code">/p/{{ form.id || '{应用ID}' }}/</code>
              <el-icon class="flow-arrow"><Right /></el-icon>
              <span class="flow-label">代理目标</span>
              <code class="flow-code target">{{ targetPreview }}</code>
            </div>
            <div v-if="targetPreviewInvalid" class="url-preview-err">地址无效，请检查后重新填写</div>
            <div v-else class="url-preview-tip">用户访问门户中的 <code>/p/{{ form.id || '{应用ID}' }}/</code>，网关将转发到上方代理目标。</div>
          </div>
        </el-form-item>
        <el-form-item label="路径前缀">
          <el-input v-model="form.pathPrefix" placeholder="选填，如 /admin" />
          <div class="text-muted" style="line-height:1.4;margin-top:4px">
            仅当后端应用不在根路径时填写，例如实际地址是 <code>http://host/admin/</code>，这里填 <code>/admin</code>。上方「最终地址」会实时反映填写结果。
          </div>
        </el-form-item>
        <el-form-item label="应用图标">
          <el-select v-model="form.icon" filterable allow-create default-first-option clearable
            placeholder="选择内置图标，或直接输入图片 URL" style="width:330px">
            <el-option v-for="name in ICON_NAMES" :key="name" :label="name" :value="name" />
          </el-select>
          <div class="icon-preview">
            <img v-if="iconKind(form.icon) === 'image'" :src="iconUrl(form.icon)" alt="图标预览" @error="form.icon = ''" />
            <el-icon v-else><component :is="iconComponent(form.icon)" /></el-icon>
            <span class="text-muted">{{ iconKind(form.icon) === 'image' ? '图片地址' : '内置图标' }}</span>
          </div>
        </el-form-item>
        <el-form-item label="应用描述"><el-input v-model="form.description" placeholder="应用描述，展示在应用橱窗" /></el-form-item>
        <el-form-item>
          <template #label>超时(毫秒) <HelpTip content="等待后端响应的最长时间，超时后网关返回错误页。默认 30 秒，慢系统可调大。" /></template>
          <el-input-number v-model="form.timeoutMs" :min="1000" :max="300000" :step="1000" />
        </el-form-item>
        <el-form-item label="透传 Cookie">
          <el-switch v-model="form.passCookie" />
          <span class="text-muted" style="margin-left:10px">关闭后将不向后端应用传递浏览器 Cookie</span>
        </el-form-item>
        <el-form-item label="跳过证书校验">
          <el-switch v-model="form.skipTlsVerify" />
          <span class="text-muted" style="margin-left:10px">仅后端为内网自签 HTTPS 时开启</span>
        </el-form-item>
        <el-form-item label="启用"><el-switch v-model="form.enabled" /></el-form-item>

        <el-divider content-position="left">
          安全增强
          <HelpTip content="对通过网关访问的页面追加防护：水印用于溯源，脱敏用于隐藏敏感数据。均按需开启，对应用本身无侵入。" />
        </el-divider>
        <el-form-item label="网页水印">
          <el-switch v-model="form.watermarkEnabled" />
          <span class="text-muted" style="margin-left:10px">页面叠加账号+IP+时间水印，防范截图外传</span>
        </el-form-item>
        <el-form-item label="数据脱敏">
          <el-switch v-model="form.maskSensitive" />
          <span class="text-muted" style="margin-left:10px">自动脱敏页面中的身份证、手机号、银行卡</span>
        </el-form-item>

        <el-divider content-position="left">
          单点登录 · 表单代填
          <HelpTip content="针对不支持标准 SSO 协议的老系统：用户打开应用时，网关自动把账号密码填入其登录框，实现无感登录。" />
        </el-divider>
        <el-form-item label="启用SSO代填">
          <el-switch v-model="form.ssoEnabled" />
          <span class="text-muted" style="margin-left:10px">对无标准协议的老系统，自动填入账号密码</span>
        </el-form-item>
        <template v-if="form.ssoEnabled">
          <el-form-item label="用户名输入框">
            <el-input v-model="form.ssoUserField" placeholder="如 username（input 的 name 或 id）" />
          </el-form-item>
          <el-form-item label="密码输入框">
            <el-input v-model="form.ssoPassField" placeholder="如 password；留空则自动定位第一个 password 输入框" />
          </el-form-item>
          <el-form-item label="代填账号">
            <el-input v-model="form.ssoUsername" placeholder="后端系统登录账号（留空则用门户账号）" />
          </el-form-item>
          <el-form-item label="代填密码">
            <el-input v-model="form.ssoPassword" type="password" show-password
              :placeholder="form.ssoPasswordSet ? '已配置，留空表示不修改' : '后端系统登录密码'" />
          </el-form-item>
          <el-form-item label="自动提交">
            <el-switch v-model="form.ssoAutoSubmit" />
            <span class="text-muted" style="margin-left:10px">填入后自动提交登录表单</span>
          </el-form-item>
        </template>

        <el-divider content-position="left">
          代理增强
          <HelpTip content="高级转发配置：内层代理用于经正向代理访问目标；Header 规则用于增删转发时的请求/响应头。普通场景无需配置。" />
        </el-divider>
        <el-form-item label="内层代理">
          <el-input v-model="form.upstreamProxy" placeholder="选填，如 http://proxy.internal:3128" />
          <div class="text-muted" style="line-height:1.4;margin-top:4px">
            内网应用需经正向代理才能访问时填写；支持 HTTP/HTTPS 代理与 Basic 认证（http://user:pass@host:port）
          </div>
        </el-form-item>
        <el-form-item label="Header 规则">
          <div style="width:100%">
            <div v-for="(rule, i) in form.headerRules" :key="i" class="header-rule">
              <el-select v-model="rule.direction" style="width:100px">
                <el-option label="请求" value="request" />
                <el-option label="响应" value="response" />
              </el-select>
              <el-select v-model="rule.action" style="width:88px">
                <el-option label="设置" value="set" />
                <el-option label="删除" value="remove" />
              </el-select>
              <el-input v-model="rule.name" placeholder="Header 名称，如 X-Real-User" style="flex:1" />
              <el-input v-model="rule.value" :disabled="rule.action === 'remove'"
                placeholder="值，可用 {username}/{ip}/{roles}" style="flex:1.4" />
              <el-button :icon="Delete" circle @click="form.headerRules.splice(i, 1)" />
            </div>
            <el-tooltip content="新增一条 Header 改写规则，按顺序执行" placement="top">
              <el-button :icon="Plus" @click="addHeaderRule">添加规则</el-button>
            </el-tooltip>
            <div class="text-muted" style="line-height:1.4;margin-top:6px">
              禁止修改 Host / Content-Length / Connection / Set-Cookie 等逐跳 Header；规则按添加顺序执行。
            </div>
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialog = false">取消</el-button>
        <el-button type="primary" @click="save">确定</el-button>
      </template>
    </el-dialog>

    <!-- 分配用户：直接把应用授权给指定账号，无需经过角色 -->
    <el-dialog v-model="grantDialog" :title="`分配用户 · ${grantAppName}`" width="560px">
      <p class="text-muted" style="margin-top:0">
        勾选可直接访问该应用的账号。带「角色」或「分组」标记的用户已通过对应渠道继承获得权限，无需重复勾选。保存后立即生效。
      </p>
      <div class="grant-toolbar">
        <el-input v-model="grantSearch" placeholder="搜索账号/姓名" clearable style="width:220px" />
        <el-button link type="primary" @click="selectAllVisible">全选当前结果</el-button>
        <el-button link @click="clearGrants">清空直接授权</el-button>
      </div>
      <div class="grant-list" v-loading="grantLoading">
        <label v-for="u in filteredGrantUsers" :key="u.id" class="grant-row">
          <el-checkbox v-model="u.granted" />
          <span class="grant-name">{{ u.realName || u.username }}</span>
          <span class="text-muted grant-account">@{{ u.username }}</span>
          <el-tag v-if="u.viaRole" size="small" type="info" effect="plain">角色</el-tag>
          <el-tag v-if="u.viaGroup" size="small" type="success" effect="plain">分组</el-tag>
          <el-tag v-if="u.isAdmin" size="small" type="warning" effect="plain">管理员</el-tag>
        </label>
        <el-empty v-if="!filteredGrantUsers.length" description="没有匹配的账号" :image-size="60" />
      </div>
      <template #footer>
        <span class="text-muted grant-count">已选 {{ grantUsers.filter(u => u.granted).length }} 个账号</span>
        <el-button @click="grantDialog = false">取消</el-button>
        <el-button type="primary" :loading="grantSaving" @click="saveGrants">保存授权</el-button>
      </template>
    </el-dialog>

    <!-- 分配分组：把应用授权给账号分组，下级分组成员自动继承 -->
    <el-dialog v-model="groupDialog" :title="`分配分组 · ${groupAppName}`" width="560px">
      <p class="text-muted" style="margin-top:0">
        勾选可访问该应用的账号分组。对上级分组授权后，其下级分组的成员会自动继承访问权限；与账号、角色授权并集生效。
      </p>
      <div class="grant-toolbar">
        <el-input v-model="groupSearch" placeholder="搜索分组名称" clearable style="width:220px" :prefix-icon="Search" />
        <el-button link type="primary" @click="selectAllVisibleGroups">全选当前结果</el-button>
        <el-button link @click="clearGroupGrants">清空选择</el-button>
      </div>
      <div class="grant-list" v-loading="groupLoading">
        <label v-for="g in filteredGrantGroups" :key="g.id" class="grant-row">
          <el-checkbox v-model="g.granted" />
          <span class="grant-name">{{ g.pathLabel }}</span>
          <span class="text-muted grant-account">{{ g.memberCount || 0 }} 人</span>
        </label>
        <el-empty v-if="!filteredGrantGroups.length" description="暂无账号分组，请先在「账号分组」中创建" :image-size="60" />
      </div>
      <template #footer>
        <span class="text-muted grant-count">已选 {{ grantGroups.filter(g => g.granted).length }} 个分组</span>
        <el-button @click="groupDialog = false">取消</el-button>
        <el-button type="primary" :loading="groupSaving" @click="saveGroupGrants">保存授权</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Refresh, Delete, Connection, Right, QuestionFilled, Search } from '@element-plus/icons-vue';
import { api } from '../../api';
import { ICON_NAMES, iconKind, iconUrl, iconComponent } from '../../icon';
import { openAppUrl } from '../../desktop';
import HelpTip from '../../components/HelpTip.vue';

const apps = ref([]);
const categories = ref([]);
const categoryMap = ref({});
const loading = ref(false);
const dialog = ref(false);
const editing = ref(false);
const grantDialog = ref(false);
const grantAppId = ref(0);
const grantAppName = ref('');
const grantUsers = ref([]);
const grantSearch = ref('');
const grantLoading = ref(false);
const grantSaving = ref(false);
const groupDialog = ref(false);
const groupAppId = ref(0);
const groupAppName = ref('');
const grantGroups = ref([]);
const groupSearch = ref('');
const groupLoading = ref(false);
const groupSaving = ref(false);
const filteredGrantGroups = computed(() => {
  const q = groupSearch.value.trim().toLowerCase();
  if (!q) return grantGroups.value;
  return grantGroups.value.filter((g) => String(g.pathLabel || g.name || '').toLowerCase().includes(q));
});
const filteredGrantUsers = computed(() => {
  const q = grantSearch.value.trim().toLowerCase();
  if (!q) return grantUsers.value;
  return grantUsers.value.filter((u) =>
    (u.username || '').toLowerCase().includes(q) || (u.realName || '').toLowerCase().includes(q));
});
const defaultForm = {
  id: 0, name: '', categoryId: 0, targetUrl: '', pathPrefix: '', icon: '', description: '',
  timeoutMs: 30000, passCookie: true, skipTlsVerify: false, enabled: true,
  watermarkEnabled: false, maskSensitive: false,
  ssoEnabled: false, ssoUserField: '', ssoPassField: '', ssoUsername: '',
  ssoPassword: '', ssoPasswordSet: false, ssoAutoSubmit: true,
  upstreamProxy: '', headerRules: [],
};
const form = reactive({ ...defaultForm });

// 与后端 normalizeBackend 保持一致：后端地址自带路径时以其为准，避免与前缀叠加
const targetPreview = computed(() => {
  const raw = String(form.targetUrl || '').trim();
  if (!raw) return '（请先填写后端地址）';
  try {
    const u = new URL(raw);
    if (!['http:', 'https:'].includes(u.protocol)) return '（协议仅支持 http/https）';
    const urlPath = String(u.pathname || '').replace(/\/+$/, '').replace(/^\/+/, '');
    const prefix = String(form.pathPrefix || '').replace(/^\/+|\/+$/g, '');
    let path = '';
    if (urlPath && prefix) {
      if (urlPath === prefix || urlPath.endsWith('/' + prefix)) path = urlPath;
      else if (prefix.startsWith(urlPath + '/')) path = prefix;
      else path = urlPath;
    } else {
      path = urlPath || prefix;
    }
    return u.origin + (path ? '/' + path : '') + '/';
  } catch {
    return '（后端地址格式不合法）';
  }
});
const targetPreviewInvalid = computed(() => targetPreview.value.startsWith('（'));

async function load() {
  loading.value = true;
  try {
    const [appData, catData] = await Promise.all([api.admin.apps(), api.admin.categories()]);
    apps.value = appData.apps;
    categories.value = catData.categories || [];
    categoryMap.value = Object.fromEntries(categories.value.map((c) => [c.id, c.name]));
  } catch { /* ignore */ } finally { loading.value = false; }
}

function create() {
  editing.value = false;
  Object.assign(form, { ...defaultForm, headerRules: [] });
  dialog.value = true;
}
function edit(row) {
  editing.value = true;
  Object.assign(form, {
    ...defaultForm,
    id: row.id, name: row.name, categoryId: row.category_id || 0, targetUrl: row.target_url, pathPrefix: row.path_prefix,
    icon: row.icon || '', description: row.description, timeoutMs: row.timeout_ms,
    passCookie: Boolean(row.pass_cookie), skipTlsVerify: Boolean(row.skip_tls_verify), enabled: Boolean(row.enabled),
    watermarkEnabled: Boolean(row.watermark_enabled), maskSensitive: Boolean(row.mask_sensitive),
    ssoEnabled: Boolean(row.sso_enabled), ssoUserField: row.sso_user_field || '',
    ssoPassField: row.sso_pass_field || '', ssoUsername: row.sso_username || '',
    ssoPassword: '', ssoPasswordSet: Boolean(row.ssoPasswordSet), ssoAutoSubmit: row.sso_auto_submit !== 0,
    upstreamProxy: row.upstream_proxy || '',
    headerRules: (row.header_rules || []).map((r) => ({ ...r })),
  });
  dialog.value = true;
}
function addHeaderRule() {
  form.headerRules.push({ direction: 'request', action: 'set', name: '', value: '' });
}
async function save() {
  if (!form.name || !form.targetUrl) {
    ElMessage.warning('请填写应用名称和后端地址');
    return;
  }
  const payload = {
    name: form.name, categoryId: form.categoryId || 0, targetUrl: form.targetUrl, pathPrefix: form.pathPrefix,
    icon: form.icon, description: form.description, timeoutMs: form.timeoutMs,
    passCookie: form.passCookie, skipTlsVerify: form.skipTlsVerify, enabled: form.enabled,
    watermarkEnabled: form.watermarkEnabled, maskSensitive: form.maskSensitive,
    ssoEnabled: form.ssoEnabled, ssoUserField: form.ssoUserField,
    ssoPassField: form.ssoPassField, ssoUsername: form.ssoUsername,
    ssoAutoSubmit: form.ssoAutoSubmit,
    upstreamProxy: form.upstreamProxy,
    headerRules: form.headerRules.filter((r) => r.name),
  };
  if (form.ssoPassword) payload.ssoPassword = form.ssoPassword;
  try {
    const data = editing.value
      ? await api.admin.updateApp(form.id, payload)
      : await api.admin.createApp(payload);
    dialog.value = false;
    await load();
    if (data?.warning) {
      ElMessageBox.alert(
        `${data.warning}。已自动修正为：${data.targetUrl}${data.pathPrefix}/，应用可正常打开。`,
        '后端地址已自动规范化',
        { type: 'warning', confirmButtonText: '知道了' },
      ).catch(() => {});
    } else if (!editing.value) {
      ElMessage.success({
        message: '应用已创建。点列表中的「分配用户」即可授权账号访问。',
        duration: 4000,
      });
    } else {
      ElMessage.success('保存成功');
    }
  } catch { /* ignore */ }
}

async function check(row) {
  const loadingMsg = ElMessage({ message: '正在检测连通性...', duration: 0, type: 'info' });
  try {
    const data = await api.admin.checkApp(row.id);
    loadingMsg.close();
    if (data.result.ok) ElMessage.success(`连通正常（HTTP ${data.result.status}）`);
    else ElMessage.error(data.result.message || '连通失败');
  } catch {
    loadingMsg.close();
  }
}

async function openApp(row) {
  try {
    await openAppUrl(row.id, row.name);
  } catch (err) {
    ElMessage.error(err?.message || '打开应用失败，请检查服务状态');
  }
}

async function assignUsers(row) {
  grantAppId.value = row.id;
  grantAppName.value = row.name;
  grantSearch.value = '';
  grantUsers.value = [];
  grantDialog.value = true;
  grantLoading.value = true;
  try {
    const data = await api.admin.appUsers(row.id);
    grantUsers.value = data.users;
  } catch { /* ignore */ } finally { grantLoading.value = false; }
}
async function assignGroups(row) {
  groupAppId.value = row.id;
  groupAppName.value = row.name;
  groupSearch.value = '';
  grantGroups.value = [];
  groupDialog.value = true;
  groupLoading.value = true;
  try {
    const data = await api.admin.appGroups(row.id);
    const list = data.groups || [];
    const byId = new Map(list.map((g) => [g.id, g]));
    grantGroups.value = list.map((g) => {
      const names = [];
      let cur = g;
      let guard = 0;
      while (cur && guard++ < 30) {
        names.unshift(cur.name);
        cur = byId.get(cur.parent_id) || byId.get(cur.parentId) || null;
      }
      return { ...g, pathLabel: names.join(' / ') };
    });
  } catch { /* ignore */ } finally { groupLoading.value = false; }
}
function selectAllVisibleGroups() {
  for (const g of filteredGrantGroups.value) g.granted = true;
}
function clearGroupGrants() {
  for (const g of grantGroups.value) g.granted = false;
}
async function saveGroupGrants() {
  groupSaving.value = true;
  try {
    const groupIds = grantGroups.value.filter((g) => g.granted).map((g) => g.id);
    await api.admin.setAppGroups(groupAppId.value, groupIds);
    ElMessage.success('分组授权已保存，分组及下级分组成员将自动继承');
    groupDialog.value = false;
    await load();
  } catch { /* ignore */ } finally { groupSaving.value = false; }
}

function selectAllVisible() {
  for (const u of filteredGrantUsers.value) u.granted = true;
}
function clearGrants() {
  for (const u of grantUsers.value) u.granted = false;
}
async function saveGrants() {
  grantSaving.value = true;
  try {
    const userIds = grantUsers.value.filter((u) => u.granted).map((u) => u.id);
    await api.admin.setAppUsers(grantAppId.value, userIds);
    ElMessage.success('授权已保存，用户下次进入门户即可看到该应用');
    grantDialog.value = false;
    await load();
  } catch { /* ignore */ } finally { grantSaving.value = false; }
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(`确认删除应用「${row.name}」？所有角色对该应用的授权将一并移除。`, '警告', { type: 'warning' });
    await api.admin.deleteApp(row.id);
    ElMessage.success('已删除');
    await load();
  } catch { /* ignore */ }
}

/** 代理能力说明：让管理员快速判断某类内网系统是否可接入 */
function showSupportGuide() {
  ElMessageBox.alert(
    `<div style="line-height:1.9;font-size:13px">
      <b>支持代理（HTTP/HTTPS 的 Web 系统）：</b><br>
      • 静态 HTML 页面、JS/CSS/图片等资源<br>
      • 前后端分离的 SPA 单页应用（Vue/React/Angular）<br>
      • AJAX/REST 接口、表单提交、WebSocket 长连接<br>
      • HTTPS 自签证书（开启"跳过证书校验"）、跳转与 Cookie 会话<br><br>
      <b>不支持：</b><br>
      • RDP/SSH/VNC 等纯 TCP 远程桌面与数据库连接（非 HTTP 协议）<br>
      • 依赖浏览器插件的控件（ActiveX/UKey 等）<br><br>
      <b>有限制：</b>非 UTF-8 页面、写死在 JS 里的绝对地址、严格 CSP、SSE 长连接。<br><br>
      完整能力矩阵见项目根目录 <code>PROXY-SUPPORT.md</code>。
    </div>`,
    '代理能力说明',
    { dangerouslyUseHTMLString: true, confirmButtonText: '知道了', width: '560px' },
  ).catch(() => {});
}

onMounted(load);
</script>

<style scoped>
.icon-preview {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 32px;
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 8px;
  background: var(--fill, #f5f7fa);
}
.icon-preview img { width: 20px; height: 20px; object-fit: contain; }
.icon-preview .text-muted { white-space: nowrap; font-size: 12px; }
.header-rule { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; }
.target-preview {
  margin-top: 6px; padding: 6px 10px; border-radius: 6px;
  background: var(--fill, #f5f7fa); border: 1px solid var(--border, #e5e7eb);
  font-size: 12px; line-height: 1.5;
}
.target-preview code { color: var(--brand, #2563eb); word-break: break-all; }
.url-preview {
  margin-top: 10px; padding: 10px 12px; border-radius: 8px;
  background: var(--brand-50, #eef2fb); border: 1px solid var(--brand-200, #b9c9ee);
  font-size: 12px; line-height: 1.6;
}
.url-preview.invalid { background: var(--danger-50, #fdeeee); border-color: var(--danger-500, #c0392b); }
.url-preview-head { display: flex; align-items: center; gap: 6px; font-weight: 600; color: var(--brand-700, #2a407c); margin-bottom: 6px; }
.url-preview.invalid .url-preview-head { color: var(--danger-500, #c0392b); }
.url-preview-head .el-tag { margin-left: auto; }
.url-preview-flow { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.flow-label { color: var(--text-secondary, #5a6577); }
.flow-code {
  padding: 2px 7px; border-radius: 5px; background: var(--bg-surface, #fff);
  border: 1px solid var(--border, #e2e7f0); color: var(--text-primary, #1b2434); word-break: break-all;
}
.flow-code.target { color: var(--brand-600, #34509c); font-weight: 600; }
.flow-arrow { color: var(--text-tertiary, #8a94a6); }
.url-preview-tip { margin-top: 6px; color: var(--text-secondary, #5a6577); }
.url-preview-err { margin-top: 6px; color: var(--danger-500, #c0392b); font-weight: 600; }
.grant-summary { display: flex; gap: 4px; align-items: center; }
.grant-badge { display: inline-block; padding: 1px 7px; border-radius: 10px; font-size: 11px; line-height: 18px; }
.grant-badge.direct { background: var(--brand-100, #dbeafe); color: var(--brand-700, #1d4ed8); }
.grant-badge.role { background: var(--fill, #f1f5f9); color: var(--text-2, #64748b); }
.grant-badge.group { background: #dcfce7; color: #166534; }
.grant-toolbar { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; }
.grant-list { max-height: 360px; overflow-y: auto; border: 1px solid var(--border, #e5e7eb); border-radius: 8px; }
.grant-row { display: flex; align-items: center; gap: 8px; padding: 8px 12px; cursor: pointer; border-bottom: 1px solid var(--border, #e5e7eb); }
.grant-row:last-child { border-bottom: none; }
.grant-row:hover { background: var(--fill, #f5f7fa); }
.grant-name { font-weight: 500; }
.grant-account { font-size: 12px; }
.grant-count { margin-right: auto; font-size: 12px; }
/* 窄屏弹窗：图标预览不与下拉同排被挤压，保证 32×32 完整显示并在下一行左对齐 */
@media (max-width: 768px) {
  .icon-preview { flex: none; }
  .url-preview { padding: 8px 10px; }
}
</style>
