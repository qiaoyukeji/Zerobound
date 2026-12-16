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
          <div class="hero__eyebrow">ZERO TRUST · WEBVPN · APPLICATION GATEWAY</div>
          <h1>零界零信任WebVPN<span>应用安全接入门户</span></h1>
          <p class="hero__lead">
            把分散在内网的应用收拢到一个安全入口。每一次访问都经过身份鉴别、权限判定与策略校验，
            无需公网暴露业务系统，也不用为每个应用单独配置 VPN。
          </p>
          <div class="hero__actions">
            <t-button theme="primary" size="large" @click="goLogin">
              {{ loggedIn ? '进入应用门户' : '登录应用门户' }}
            </t-button>
            <t-button variant="outline" size="large" @click="scrollTo('features')">了解核心能力</t-button>
          </div>
          <div class="hero__meta">
            <span><b>统一入口</b> 一次登录访问全部授权应用</span>
            <span><b>持续验证</b> 身份 · 设备 · 时间 · 位置</span>
            <span><b>无感接入</b> 浏览器即可访问内网业务</span>
          </div>
        </div>

        <!-- 右侧示意图：用户 → 网关 → 内网应用 -->
        <div class="hero__diagram" aria-hidden="true">
          <div class="node node--user">用户<br /><small>浏览器 / 客户端</small></div>
          <div class="flow-line"><span></span><span></span><span></span></div>
          <div class="node node--gate">
            <div class="gate-icon">盾</div>
            <strong>零界零信任WebVPN</strong>
            <small>鉴权 · 授权 · 审计</small>
          </div>
          <div class="flow-line"><span></span><span></span><span></span></div>
          <div class="node node--apps">
            <div>内网应用 A</div>
            <div>内网应用 B</div>
            <div>内网应用 C</div>
          </div>
        </div>
      </section>

      <!-- 核心能力 -->
      <section class="features" id="features">
        <div class="section-head">
          <h2>核心能力</h2>
          <p>面向内网应用访问的一整套零信任能力，开箱即用</p>
        </div>
        <div class="feature-grid">
          <article v-for="f in features" :key="f.title" class="feature-card">
            <div class="feature-card__icon">{{ f.icon }}</div>
            <h3>{{ f.title }}</h3>
            <p>{{ f.desc }}</p>
          </article>
        </div>
      </section>

      <!-- 访问流程 -->
      <section class="steps">
        <div class="section-head">
          <h2>如何访问内网应用</h2>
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
        <div>
          <h2>准备好接入内网应用了吗？</h2>
          <p>使用单位分配的账号登录，即可查看您被授权的全部应用。</p>
        </div>
        <t-button theme="primary" size="large" @click="goLogin">{{ loggedIn ? '进入门户' : '前往登录' }}</t-button>
      </section>
    </main>

    <footer class="home-footer">
      <VersionInfo variant="footer" />
    </footer>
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
import VersionInfo from '../components/VersionInfo.vue';
import { api } from '../api';

const router = useRouter();
const loggedIn = ref(false);
const features = [
  { icon: '门', title: '统一应用门户', desc: '所有内网 Web 应用集中登记、集中授权，一个入口访问全部业务。' },
  { icon: '盾', title: '零信任鉴权', desc: '每次访问都校验会话、角色与直接授权，默认不信任任何网络位置。' },
  { icon: '链', title: 'WebVPN 反向代理', desc: '路径级代理访问内网系统，自动改写页面链接、跳转与 Cookie。' },
  { icon: '钥', title: '双因素认证', desc: 'TOTP 动态口令、恢复码与可信设备，显著提升账号防盗能力。' },
  { icon: '规', title: '访问策略控制', desc: '按 IP/CIDR、访问时段与应用维度设置允许或拒绝规则。' },
  { icon: '录', title: '全程审计告警', desc: '登录、访问与运行日志分色记录，异常行为实时告警并通知。' },
];
const steps = [
  { title: '打开门户', desc: '访问统一入口，可选择浏览器或桌面客户端。' },
  { title: '身份验证', desc: '输入账号密码与验证码，按策略完成二次验证。' },
  { title: '选择应用', desc: '进入应用门户，点击已授权应用的卡片。' },
  { title: '安全访问', desc: '网关逐请求鉴权后代理到内网系统，全程留痕。' },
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
.hero__lead { font-size: 15px; line-height: 1.9; color: var(--text-secondary); max-width: 620px; margin: 0 0 30px; }
.hero__actions { display: flex; gap: 12px; flex-wrap: wrap; }
.hero__meta { display: flex; gap: 22px; flex-wrap: wrap; margin-top: 30px; font-size: 12px; color: var(--text-tertiary); }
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
  background: var(--brand-500); color: #fff; display: grid; place-items: center; font-weight: 700;
}
.node--gate strong { display: block; font-size: 15px; }
.node--gate small { display: block; margin-top: 4px; color: var(--brand-600); }
.node--apps { display: flex; gap: 8px; padding: 10px; }
.node--apps div { padding: 8px 12px; border: 1px dashed var(--border); border-radius: 8px; font-size: 12px; }
.flow-line { display: flex; flex-direction: column; gap: 4px; align-items: center; }
.flow-line span { width: 2px; height: 6px; background: var(--brand-300); border-radius: 2px; }

.features, .steps { max-width: 1240px; margin: 0 auto; padding: 56px 5vw; }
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

.step-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 20px; }
.step { background: var(--bg-surface); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 22px; }
.step__no { font-size: 24px; font-weight: 700; color: var(--brand-400); }
.step h3 { font-size: 15px; margin: 8px 0; }
.step p { margin: 0; font-size: 12px; color: var(--text-secondary); line-height: 1.7; }

.cta {
  max-width: 1120px; margin: 20px auto 80px; padding: 32px 40px; border-radius: 18px;
  background: linear-gradient(120deg, var(--brand-600), var(--brand-400)); color: #fff;
  display: flex; align-items: center; justify-content: space-between; gap: 24px; flex-wrap: wrap;
}
.cta h2 { margin: 0 0 8px; font-size: 22px; }
.cta p { margin: 0; opacity: .85; font-size: 13px; }
.cta :deep(.t-button--theme-primary) { --td-brand-color: #fff; }
.home-footer { border-top: 1px solid var(--border-subtle); }

@media (max-width: 900px) {
  .hero { grid-template-columns: 1fr; padding-top: 48px; gap: 36px; }
  .hero h1 { font-size: 34px; }
  .home-brand__tag { display: none; }
}
</style>
