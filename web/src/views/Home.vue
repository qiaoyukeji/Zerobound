<template>
  <!--
    产品功能介绍首页（公开可访问）
    定位：让用户一眼看懂“零界零信任WebVPN”是什么、能做什么，然后手动点击进入登录。
    访问根路径 / 时展示本页；登录后的应用门户位于 /portal。
  -->
  <div class="home-page">
    <header class="home-header">
      <div class="home-brand">
        <BrandLogo variant="full" />
        <span class="home-brand__tag">零信任 WebVPN 应用门户</span>
      </div>
      <div class="home-header__tools">
        <ThemeSwitcher />
        <t-button theme="primary" variant="outline" @click="goLogin">{{ loggedIn ? '进入门户' : '登录门户' }}</t-button>
      </div>
    </header>

    <main>
      <!-- 首屏：一句话说明产品形态 -->
      <section class="hero">
        <div class="hero__content">
          <div class="hero__eyebrow">ZERO TRUST · APPLICATION ACCESS · WEBVPN</div>
          <h1>零界零信任WebVPN<span>统一安全接入 · 让每次访问都经过验证</span></h1>
          <p class="hero__lead">
            面向企业与事业单位的统一应用零信任门户：业务系统无需改动代码与配置，内网应用按路径或域名接入、逐请求鉴权代访，
            公网应用统一登记、授权直达。浏览器、Windows 桌面端与 Android 客户端，一个入口安全访问全部已授权应用。
          </p>
          <div class="hero__actions">
            <t-button theme="primary" size="large" @click="goLogin">
              {{ loggedIn ? '进入应用门户' : '登录应用门户' }}
            </t-button>
            <t-button variant="outline" size="large" @click="scrollTo('features')">了解核心能力</t-button>
          </div>
          <div class="hero__meta">
            <span><b>零改造接入</b> 路径 / 域名双模式，现有系统不改文件与配置</span>
            <span><b>逐请求鉴权</b> 身份 · 权限 · 策略 · 时段 · 来源 IP</span>
            <span><b>全链路安全</b> MFA · 水印脱敏 · 限流 · 审计告警</span>
          </div>
        </div>

        <!-- 右侧示意图：用户 → 网关 → 内网应用 / 公网应用 -->
        <div class="hero__diagram" aria-hidden="true">
          <div class="node node--user">用户<br /><small>浏览器 / Windows / Android</small></div>
          <div class="flow-line"><span></span><span></span><span></span></div>
          <div class="node node--gate">
            <div class="gate-icon">盾</div>
            <strong>零界零信任WebVPN</strong>
            <small>鉴权 · 授权 · 策略 · 审计 · 跨域会话</small>
          </div>
          <div class="flow-line"><span></span><span></span><span></span></div>
          <div class="node node--apps">
            <div>内网应用 A<br /><small>路径代理</small></div>
            <div>内网应用 B<br /><small>域名接入</small></div>
            <div>公网应用 C<br /><small>授权直达</small></div>
          </div>
          <div class="hero__diagram-note">第三方回调 / 跨域预检 · 匿名白名单放行</div>
        </div>
      </section>

      <!-- 核心能力 -->
      <section class="features" id="features">
        <div class="section-head">
          <h2>核心能力</h2>
          <p>围绕「谁能访问什么、如何访问、访问是否安全」的一整套零信任应用接入能力</p>
        </div>
        <div class="feature-grid">
          <article v-for="f in features" :key="f.title" class="feature-card">
            <div class="feature-card__icon">{{ f.icon }}</div>
            <h3>{{ f.title }}</h3>
            <p>{{ f.desc }}</p>
          </article>
        </div>
      </section>

      <!-- 两种接入方式 -->
      <section class="modes" id="modes">
        <div class="section-head">
          <h2>两种接入方式，业务系统零改造</h2>
          <p>按业务现状选择路径模式或域名模式，同一套账号、授权与访问策略体系覆盖两类接入</p>
        </div>
        <div class="mode-grid">
          <article class="mode-card">
            <div class="mode-card__head">
              <span class="mode-card__badge">路径模式</span>
              <span class="mode-card__code">/p/{应用ID}/</span>
            </div>
            <h3>统一前缀代理，快速上线</h3>
            <p>在门户内以统一路径访问内网应用，网关自动改写页面链接、重定向与 Cookie，适合内部系统快速接入。</p>
            <ul>
              <li>自动改写 HTML、Location 与 Set-Cookie，业务系统无需感知网关</li>
              <li>支持页面水印、敏感数据脱敏与登录表单 SSO 代填</li>
              <li>HTTP 与 WebSocket 统一经网关鉴权转发</li>
            </ul>
          </article>
          <article class="mode-card mode-card--featured">
            <div class="mode-card__head">
              <span class="mode-card__badge">域名模式</span>
              <span class="mode-card__code">原域名直连网关</span>
            </div>
            <h3>保留原域名与 Host，生产系统零改造</h3>
            <p>将原域名解析指向网关，网关按请求 Host 命中应用并原样转发；原始 Host、路径、查询串、CORS 与 Cookie Domain 全部保留。</p>
            <ul>
              <li>登录后跨域会话逐域同步，不要求业务系统与网关同父域</li>
              <li>A 系统前端以原域名调用 B，B 原有 CORS 配置不变，浏览器自动携带 B 域会话</li>
              <li>第三方回调（企业微信等）按匿名白名单放行，回调 URL 保持不变</li>
            </ul>
          </article>
        </div>
      </section>

      <!-- 多端接入 -->
      <section class="terminals" id="terminals">
        <div class="section-head">
          <h2>多端接入，随处可用</h2>
          <p>同一套账号与授权策略，覆盖浏览器、Windows 桌面与 Android 移动端</p>
        </div>
        <div class="terminal-grid">
          <article v-for="t in terminals" :key="t.title" class="terminal-card">
            <div class="terminal-card__badge">{{ t.badge }}</div>
            <h3>{{ t.title }}</h3>
            <p>{{ t.desc }}</p>
          </article>
        </div>
      </section>

      <!-- 访问流程 -->
      <section class="steps">
        <div class="section-head">
          <h2>如何访问应用</h2>
          <p>四步完成一次受控访问，全过程留痕可审计</p>
        </div>
        <div class="step-grid">
          <div v-for="(s, i) in steps" :key="s.title" class="step">
            <span class="step__no">0{{ i + 1 }}</span>
            <h3>{{ s.title }}</h3>
            <p>{{ s.desc }}</p>
          </div>
        </div>
      </section>

      <!-- 结尾 CTA -->
      <section class="cta">
        <div class="cta__copy">
          <h2>准备好统一管理应用访问了吗？</h2>
          <p>使用单位分配的账号登录，即可查看您被授权的内网与公网应用。</p>
          <div class="cta__points">
            <span>一次登录</span>
            <span>逐请求鉴权</span>
            <span>全程审计</span>
          </div>
        </div>
        <t-button class="cta__btn" size="large" @click="goLogin">
          {{ loggedIn ? '进入应用门户' : '前往登录' }}
          <span class="cta__arrow" aria-hidden="true">→</span>
        </t-button>
      </section>
    </main>

    <AppFooter />
  </div>
</template>

<script setup>
/**
 * 产品功能介绍首页
 * - 公开访问，不要求登录；作为软件的“门面”，说明零信任 WebVPN 门户的用途。
 * - 通过 session 判断访客是否已登录，已登录时 CTA 直接指向 /portal。
 */
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import BrandLogo from '../components/BrandLogo.vue';
import ThemeSwitcher from '../components/ThemeSwitcher.vue';
import AppFooter from '../components/AppFooter.vue';
import { api } from '../api';

const router = useRouter();
const loggedIn = ref(false);
const features = [
  { icon: '门', title: '统一应用门户', desc: '内网与公网应用集中登记、分类展示，按账号与分组授权，一个入口查看全部已授权应用。' },
  { icon: '盾', title: '零信任逐请求鉴权', desc: '每次请求都校验会话、应用启用状态、授权关系与访问策略，默认不信任任何网络位置。' },
  { icon: '接', title: '路径 / 域名双模式接入', desc: '路径模式自动改写链接、跳转与 Cookie；域名模式保留原域名、原路径与 Host，业务系统零改造。' },
  { icon: '跨', title: '跨域会话与匿名回调', desc: '登录后一次性票据逐域同步会话，不要求同父域；第三方回调按路径、方法与来源 IP 白名单匿名放行，回调 URL 保持不变。' },
  { icon: '达', title: '公网应用直达', desc: '公网系统无需代理即可登记到门户，与内网应用统一授权、统一展示，点击直达。' },
  { icon: '钥', title: '多因素身份认证', desc: '图形验证码、失败锁定、TOTP 动态口令、邮箱验证码、恢复码与可信设备，支持首次登录强制改密。' },
  { icon: '规', title: '访问策略控制', desc: '按账号 / 角色、应用、星期、时段与来源 IP/CIDR 设置放行、拒绝或要求 MFA，支持策略预演。' },
  { icon: '密', title: '应用层数据防护', desc: '可为代理应用开启页面水印、敏感数据脱敏与登录表单 SSO 代填，并按规则统一加固响应头。' },
  { icon: '录', title: '全程审计与告警', desc: '登录、应用访问与运行日志分类记录，异常登录与高频访问实时告警，支持检索过滤与 CSV 导出。' },
];
const terminals = [
  { badge: 'WEB', title: '浏览器访问', desc: '服务端部署后直接访问，无需安装客户端；支持电脑与手机浏览器，管理后台已适配窄屏。' },
  { badge: 'WIN', title: 'Windows 桌面客户端', desc: '内置运行环境，无需单独安装 Node；提供安装包、绿色版与单文件 EXE，支持托盘常驻与独立应用窗口。' },
  { badge: 'APK', title: 'Android 客户端', desc: '安装 APK 后填入服务端对外地址即可连接，登录、访问应用、上传下载与桌面端体验一致。' },
];
const steps = [
  { title: '打开入口', desc: '浏览器访问门户，或启动 Windows / Android 客户端。' },
  { title: '身份验证', desc: '输入账号密码与验证码，按策略完成动态口令或邮箱二次验证。' },
  { title: '选择应用', desc: '在分类中找到已授权的内网应用或公网应用，点击卡片。' },
  { title: '安全访问', desc: '内网应用经网关逐请求鉴权代访；公网应用新窗口直达；跨域会话自动同步，全程留痕可审计。' },
];

function goLogin() {
  router.push(loggedIn.value ? '/portal' : '/login');
}
function scrollTo(id) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
onMounted(async () => {
  try {
    const s = await api.session();
    loggedIn.value = Boolean(s.user);
  } catch { /* 未登录访客忽略 */ }
});
</script>

<style scoped>
.home-page { min-height: 100vh; background: var(--bg-app); color: var(--text-primary); }
.home-header {
  height: 72px; padding: 0 5vw; display: flex; align-items: center; justify-content: space-between;
  border-bottom: 1px solid var(--border-subtle); background: var(--bg-surface);
  position: sticky; top: 0; z-index: 20;
}
.home-brand { display: flex; align-items: center; gap: 18px; }
.home-brand__tag {
  font-size: 12px; color: var(--text-secondary); padding-left: 18px;
  border-left: 1px solid var(--border);
}
.home-header__tools { display: flex; align-items: center; gap: 12px; }

.hero {
  max-width: 1240px; margin: 0 auto; padding: 88px 5vw 72px;
  display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(320px, .85fr);
  gap: 64px; align-items: center;
}
.hero__eyebrow {
  font-size: 11px; letter-spacing: 2.4px; font-weight: 700;
  color: var(--brand-500); margin-bottom: 18px;
}
.hero h1 { font-size: 46px; line-height: 1.2; margin: 0 0 20px; letter-spacing: -.6px; }
.hero h1 span { display: block; font-size: 24px; margin-top: 10px; color: var(--text-secondary); font-weight: 550; letter-spacing: 0; }
.hero__lead { font-size: 15px; line-height: 1.9; color: var(--text-secondary); max-width: 640px; margin: 0 0 30px; }
.hero__actions { display: flex; gap: 12px; flex-wrap: wrap; }
.hero__meta { display: flex; gap: 12px 22px; flex-wrap: wrap; margin-top: 30px; font-size: 12px; color: var(--text-tertiary); }
.hero__meta b { color: var(--text-primary); font-weight: 600; margin-right: 5px; }

.hero__diagram {
  border: 1px solid var(--border); border-radius: 20px; background: var(--bg-surface);
  box-shadow: var(--shadow-2); padding: 30px 24px; display: flex; flex-direction: column;
  align-items: center; gap: 14px;
}
.node { border: 1px solid var(--border); border-radius: 12px; padding: 14px 20px; text-align: center; font-size: 13px; background: var(--bg-surface-2); }
.node small { color: var(--text-tertiary); font-size: 11px; }
.node--gate { background: var(--brand-50); border-color: var(--brand-200); color: var(--brand-700); padding: 22px 34px; }
.gate-icon {
  width: 44px; height: 44px; border-radius: 50%; margin: 0 auto 10px;
  background: var(--brand-500); color: var(--text-on-brand); display: grid; place-items: center; font-weight: 700;
}
.node--gate strong { display: block; font-size: 15px; }
.node--gate small { display: block; margin-top: 4px; color: var(--brand-600); }
.node--apps { display: flex; gap: 8px; padding: 10px; flex-wrap: wrap; justify-content: center; }
.node--apps div { padding: 8px 12px; border: 1px dashed var(--border); border-radius: 8px; font-size: 12px; text-align: center; }
.node--apps small { display: block; margin-top: 2px; font-size: 10px; color: var(--text-tertiary); }
.flow-line { display: flex; flex-direction: column; gap: 4px; align-items: center; }
.flow-line span { width: 2px; height: 6px; background: var(--brand-300); border-radius: 2px; }
.hero__diagram-note {
  font-size: 11px; color: var(--text-tertiary); border: 1px dashed var(--border);
  border-radius: 999px; padding: 5px 14px; text-align: center;
}

.features, .modes, .terminals, .steps { max-width: 1240px; margin: 0 auto; padding: 48px 5vw; }
.section-head { margin-bottom: 28px; }
.section-head h2 { font-size: 26px; margin: 0 0 8px; }
.section-head p { color: var(--text-secondary); margin: 0; font-size: 14px; }
.feature-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; }
.feature-card {
  background: var(--bg-surface); border: 1px solid var(--border); border-radius: var(--radius-md);
  padding: 24px; box-shadow: var(--shadow-1);
}
.feature-card__icon {
  width: 40px; height: 40px; border-radius: 10px; display: grid; place-items: center;
  background: var(--brand-50); color: var(--brand-600); font-weight: 700; margin-bottom: 16px;
}
.feature-card h3 { font-size: 16px; margin: 0 0 8px; }
.feature-card p { margin: 0; font-size: 13px; line-height: 1.75; color: var(--text-secondary); }

.mode-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; }
.mode-card {
  background: var(--bg-surface); border: 1px solid var(--border); border-radius: var(--radius-md);
  padding: 26px; box-shadow: var(--shadow-1);
}
.mode-card--featured {
  border-color: var(--brand-200);
  background: linear-gradient(180deg, var(--brand-50), var(--bg-surface) 58%);
}
.mode-card__head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; flex-wrap: wrap; }
.mode-card__badge {
  display: inline-flex; align-items: center; height: 26px; padding: 0 11px; border-radius: 999px;
  background: var(--brand-600); color: var(--text-on-brand); font-size: 11px; font-weight: 700; letter-spacing: 1px;
}
.mode-card__code { font-size: 12px; color: var(--text-tertiary); font-family: ui-monospace, Consolas, monospace; }
.mode-card h3 { font-size: 17px; margin: 0 0 8px; }
.mode-card p { margin: 0 0 14px; font-size: 13px; line-height: 1.8; color: var(--text-secondary); }
.mode-card ul { margin: 0; padding: 0; list-style: none; display: grid; gap: 8px; }
.mode-card li { position: relative; padding-left: 18px; font-size: 12.5px; line-height: 1.7; color: var(--text-secondary); }
.mode-card li::before {
  content: ''; position: absolute; left: 2px; top: 7px; width: 6px; height: 6px; border-radius: 50%;
  background: var(--brand-500);
}

.terminal-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
.terminal-card {
  position: relative; overflow: hidden;
  background: var(--bg-surface); border: 1px solid var(--border); border-radius: var(--radius-md);
  padding: 26px 24px 24px; box-shadow: var(--shadow-1);
}
.terminal-card::after {
  content: ''; position: absolute; right: -30px; top: -30px; width: 96px; height: 96px; border-radius: 50%;
  background: var(--brand-50); opacity: .8;
}
.terminal-card__badge {
  position: relative; z-index: 1; display: inline-flex; align-items: center; justify-content: center;
  min-width: 48px; height: 28px; padding: 0 10px; border-radius: 8px; margin-bottom: 16px;
  background: var(--brand-600); color: var(--text-on-brand); font-size: 11px; font-weight: 700; letter-spacing: 1.2px;
}
.terminal-card h3 { position: relative; z-index: 1; font-size: 16px; margin: 0 0 8px; }
.terminal-card p { position: relative; z-index: 1; margin: 0; font-size: 13px; line-height: 1.75; color: var(--text-secondary); }

.step-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 20px; }
.step { background: var(--bg-surface); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 22px; }
.step__no { font-size: 24px; font-weight: 700; color: var(--brand-400); }
.step h3 { font-size: 15px; margin: 8px 0; }
.step p { margin: 0; font-size: 12px; color: var(--text-secondary); line-height: 1.7; }

.cta {
  position: relative; overflow: hidden;
  width: calc(100% - 8vw); max-width: 1120px; margin: 20px auto 80px; padding: 36px 44px; border-radius: 18px;
  background: linear-gradient(120deg, #223360 0%, #34509c 54%, #4062b8 100%);
  color: #fff;
  display: flex; align-items: center; justify-content: space-between; gap: 24px; flex-wrap: wrap;
  box-shadow: 0 18px 40px rgba(34, 51, 96, .22);
}
.cta::before {
  content: ''; position: absolute; right: -90px; top: -140px; width: 340px; height: 340px; border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 255, 255, .18), rgba(255, 255, 255, 0) 68%); pointer-events: none;
}
.cta::after {
  content: ''; position: absolute; left: 38%; bottom: -120px; width: 260px; height: 260px; border-radius: 50%;
  background: radial-gradient(circle, rgba(140, 180, 255, .16), rgba(140, 180, 255, 0) 70%); pointer-events: none;
}
.cta > * { position: relative; z-index: 1; }
.cta__copy { min-width: 0; }
.cta h2 { margin: 0 0 8px; font-size: 22px; }
.cta p { margin: 0; opacity: .86; font-size: 13px; line-height: 1.7; max-width: 560px; }
.cta__points { display: flex; gap: 16px; flex-wrap: wrap; margin-top: 14px; font-size: 12px; color: rgba(255, 255, 255, .78); }
.cta__points span::before { content: '✓'; margin-right: 5px; color: #a9c6ff; font-weight: 700; }
.cta .cta__btn {
  background: #fff !important;
  border-color: #fff !important;
  color: #223360 !important;
  height: 46px; padding: 0 28px;
  font-weight: 650; letter-spacing: .5px;
  box-shadow: 0 8px 20px rgba(10, 20, 45, .25);
  transition: transform .18s ease, box-shadow .18s ease, background-color .18s ease;
}
.cta .cta__btn:hover {
  background: #eef2fb !important;
  border-color: #eef2fb !important;
  transform: translateY(-1px);
  box-shadow: 0 10px 24px rgba(10, 20, 45, .3);
}
.cta .cta__btn:active { background: #dce5f7 !important; transform: translateY(0); }
.cta__arrow { display: inline-block; margin-left: 6px; transition: transform .18s ease; }
.cta .cta__btn:hover .cta__arrow { transform: translateX(3px); }
.app-footer { margin-top: 0; }

@media (max-width: 900px) {
  .hero { grid-template-columns: 1fr; padding-top: 48px; gap: 36px; }
  .hero h1 { font-size: 34px; }
  .home-brand__tag { display: none; }
}
@media (max-width: 720px) {
  .cta { padding: 28px 24px; margin-bottom: 48px; }
  .cta .cta__btn { width: 100%; }
}
@media (max-width: 560px) {
  .home-header { height: 64px; padding: 0 16px; }
  .home-brand { gap: 10px; min-width: 0; }
  .home-brand :deep(.brand-logo__mark) { width: 38px; height: 38px; }
  .home-brand :deep(.brand-logo__text strong) { font-size: 17px; letter-spacing: .3px; white-space: nowrap; }
  .home-brand :deep(.brand-logo__en) { display: none; }
  .home-header__tools { gap: 8px; flex: none; }
}
</style>
