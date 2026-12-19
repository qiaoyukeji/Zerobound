<template>
  <div class="page-wrap">
    <div class="page-head">
      <div>
        <h2 class="page-title">
          通知公告
          <HelpTip content="逐条发布、编辑、置顶或删除门户公告。只有勾选「立即发布」的公告会在员工门户展示；置顶公告排在最前，其余按发布时间倒序。" :width="300" />
        </h2>
        <p class="page-sub">逐条发布门户公告（标题 + 正文），支持置顶与草稿；置顶公告将在门户优先展示</p>
      </div>
      <div class="head-actions">
        <el-tooltip content="重新读取公告列表" placement="top">
          <el-button :icon="Refresh" @click="load">刷新</el-button>
        </el-tooltip>
        <el-tooltip content="新增一条公告：填写标题与正文，保存后立即发布到门户（也可存为草稿）" placement="top">
          <el-button type="primary" :icon="Plus" @click="openCreate">发布公告</el-button>
        </el-tooltip>
      </div>
    </div>

    <el-card shadow="never" class="table-card">
      <template #header>
        <div class="filter-bar">
          <el-input v-model="keyword" placeholder="搜索标题/正文" clearable style="width:220px" :prefix-icon="Search" />
          <div class="spacer"></div>
          <el-tag type="info" size="small">共 {{ rows.length }} 条</el-tag>
        </div>
      </template>

      <el-table :data="filtered" v-loading="loading" size="small" row-key="id">
        <el-table-column label="置顶" width="70" align="center">
          <template #default="{ row }">
            <el-tag v-if="row.pinned" type="warning" size="small">置顶</el-tag>
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column prop="title" label="标题" min-width="180" show-overflow-tooltip />
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag :type="row.published ? 'success' : 'info'" size="small">
              {{ row.published ? '已发布' : '草稿' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="authorName" label="发布人" width="110" />
        <el-table-column prop="createdAt" label="发布时间" width="160" />
        <el-table-column label="操作" width="240" fixed="right">
          <template #default="{ row }">
            <el-button link type="warning" size="small" @click="togglePin(row)"
              :title="row.pinned ? '取消置顶后按发布时间排序' : '置顶后该公告将在门户最前展示'">
              {{ row.pinned ? '取消置顶' : '置顶' }}
            </el-button>
            <el-button link size="small" @click="openEdit(row)" title="修改标题、正文、置顶或发布状态">编辑</el-button>
            <el-button link type="danger" size="small" @click="remove(row)" title="删除该条公告，门户同步消失">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <!-- 发布 / 编辑弹窗 -->
    <el-dialog
      v-model="dialog.visible"
      :title="dialog.editId ? '编辑公告' : '发布公告'"
      width="720px"
      destroy-on-close
      @closed="resetForm"
    >
      <el-form :model="form" label-width="84px">
        <el-form-item label="标题" required>
          <el-input v-model="form.title" maxlength="120" show-word-limit placeholder="请输入公告标题" />
        </el-form-item>
        <el-form-item label="正文" required>
          <div class="editor-wrap">
            <div class="editor-toolbar">
              <el-button-group>
                <el-button size="small" @click="wrap('<b>', '</b>')" title="加粗"><b>B</b></el-button>
                <el-button size="small" @click="wrap('<br>', '')" title="换行">换行</el-button>
                <el-button size="small" @click="wrap('<ul><li>', '</li></ul>')" title="列表">列表</el-button>
              </el-button-group>
              <span class="editor-hint">支持 B / 换行 / 列表等基础排版，其他 HTML 将被自动过滤</span>
            </div>
            <el-input
              v-model="form.content"
              type="textarea"
              :rows="10"
              maxlength="6000"
              show-word-limit
              placeholder="请输入公告正文，可直接使用上方工具插入排版标签"
            />
            <div class="editor-preview">
              <div class="editor-preview__label">预览（门户展示效果）</div>
              <div class="editor-preview__body" v-html="previewHtml"></div>
            </div>
          </div>
        </el-form-item>
        <el-form-item label="选项">
          <el-checkbox v-model="form.pinned">置顶展示</el-checkbox>
          <el-checkbox v-model="form.published">立即发布（取消则为草稿）</el-checkbox>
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
 * 通知公告管理页
 * - 发布/编辑公告：标题 + 正文（基础富文本）+ 置顶 + 发布/草稿。
 * - 置顶/取消置顶一键切换；前台门户按置顶优先展示。
 */
import { ref, reactive, computed, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Refresh, Search } from '@element-plus/icons-vue';
import { api } from '../../api';
import HelpTip from '../../components/HelpTip.vue';

const rows = ref([]);
const loading = ref(false);
const saving = ref(false);
const keyword = ref('');

const dialog = reactive({ visible: false, editId: null });
const form = reactive({ title: '', content: '', pinned: false, published: true });

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase();
  if (!k) return rows.value;
  return rows.value.filter((r) =>
    String(r.title || '').toLowerCase().includes(k) || String(r.content || '').toLowerCase().includes(k));
});

/** 预览：仅展示基础标签，避免管理员看到被过滤后的差异 */
const previewHtml = computed(() => String(form.content || '')
  .replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/&lt;b&gt;(.*?)&lt;\/b&gt;/gi, '<b>$1</b>')
  .replace(/&lt;br&gt;/gi, '<br>')
  .replace(/&lt;ul&gt;&lt;li&gt;/gi, '<ul><li>')
  .replace(/&lt;\/li&gt;&lt;\/ul&gt;/gi, '</li></ul>'));

async function load() {
  loading.value = true;
  try {
    const data = await api.admin.announcements();
    rows.value = (data.announcements || []).map((r) => ({ ...r, createdAt: fmtTime(r.created_at) }));
  } finally { loading.value = false; }
}

function fmtTime(ts) {
  if (!ts) return '-';
  const d = new Date(Number(ts) * 1000);
  return d.toLocaleString('zh-CN', { hour12: false });
}

function resetForm() {
  dialog.editId = null;
  form.title = '';
  form.content = '';
  form.pinned = false;
  form.published = true;
}

function openCreate() { resetForm(); dialog.visible = true; }
function openEdit(row) {
  dialog.editId = row.id;
  form.title = row.title;
  form.content = row.content;
  form.pinned = Boolean(row.pinned);
  form.published = Boolean(row.published);
  dialog.visible = true;
}

function wrap(open, close) {
  const ta = document.querySelector('.editor-wrap textarea');
  if (!ta) return;
  const start = ta.selectionStart, end = ta.selectionEnd;
  const selected = form.content.slice(start, end);
  const insert = open + selected + close;
  form.content = form.content.slice(0, start) + insert + form.content.slice(end);
  requestAnimationFrame(() => {
    ta.focus();
    const pos = start + open.length + selected.length;
    ta.setSelectionRange(pos, pos);
  });
}

async function submit() {
  if (!form.title.trim()) return ElMessage.warning('请填写标题');
  if (!form.content.trim()) return ElMessage.warning('请填写正文');
  saving.value = true;
  try {
    const payload = { title: form.title, content: form.content, pinned: form.pinned, published: form.published };
    if (dialog.editId) await api.admin.updateAnnouncement(dialog.editId, payload);
    else await api.admin.createAnnouncement(payload);
    ElMessage.success(dialog.editId ? '已保存' : '公告已发布');
    dialog.visible = false;
    await load();
  } finally { saving.value = false; }
}

async function togglePin(row) {
  const data = await api.admin.toggleAnnouncementPin(row.id);
  ElMessage.success(data.pinned ? '已置顶' : '已取消置顶');
  await load();
}

async function remove(row) {
  try {
    await ElMessageBox.confirm(`确定删除公告「${row.title}」？此操作不可恢复。`, '删除确认', { type: 'warning' });
  } catch { return; }
  await api.admin.deleteAnnouncement(row.id);
  ElMessage.success('已删除');
  await load();
}

onMounted(load);
</script>

<style scoped>
.editor-wrap { width: 100%; border: 1px solid var(--border); border-radius: 6px; overflow: hidden; }
.editor-toolbar {
  display: flex; align-items: center; gap: 10px; padding: 6px 8px;
  border-bottom: 1px solid var(--border); background: var(--bg-surface-2, #fafafa);
}
.editor-hint { font-size: 11px; color: var(--text-tertiary); }
.editor-wrap :deep(textarea) { border: none !important; border-radius: 0 !important; }
.editor-preview { border-top: 1px solid var(--border); padding: 10px 12px; background: var(--bg-surface); }
.editor-preview__label { font-size: 11px; color: var(--text-tertiary); margin-bottom: 6px; }
.editor-preview__body { font-size: 13px; line-height: 1.7; color: var(--text-secondary); }
.editor-preview__body :deep(ul) { padding-left: 20px; }
</style>
