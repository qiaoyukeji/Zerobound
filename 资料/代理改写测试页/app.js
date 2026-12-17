/* 零界零信任WebVPN · 代理改写自检页 外链脚本
 * 负责：探测当前是否经 /p/<id>/ 代理、检查 HTML/CSS/JS 资源改写结果、
 *       验证接口 / Cookie / 存储 / Canvas / iframe / 水印 / 脱敏，并汇总成表格。
 */
(function () {
  'use strict';

  window.__PT_SCRIPT_LOADED__ = true;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var results = [];

  var proxyMatch = location.pathname.match(/^\/p\/(\d+)(?:\/|$)/);
  var proxyId = proxyMatch ? proxyMatch[1] : null;
  var basePrefix = proxyId ? '/p/' + proxyId : '';

  var icon = { pass: '✔ 通过', fail: '✘ 失败', info: 'ℹ 提示' };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function add(group, name, status, detail) {
    var item = { group: group, name: name, status: status, detail: detail || '' };
    results.push(item);
    return item;
  }

  function setText(id, text) {
    var el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  function render() {
    var tbody = $('#tbody');
    var html = '';
    var counts = { pass: 0, fail: 0, info: 0 };
    results.forEach(function (r) {
      counts[r.status] = (counts[r.status] || 0) + 1;
      html += '<tr>' +
        '<td>' + esc(r.group) + '</td>' +
        '<td>' + esc(r.name) + '</td>' +
        '<td class="st ' + r.status + '">' + icon[r.status] + '</td>' +
        '<td class="detail">' + r.detail + '</td>' +
        '</tr>';
    });
    tbody.innerHTML = html;

    var total = results.length || 1;
    var passRate = counts.pass / total;
    $('#cnt-pass').textContent = counts.pass;
    $('#cnt-fail').textContent = counts.fail;
    $('#cnt-info').textContent = counts.info;
    $('#bar-pass').style.width = Math.round(passRate * 100) + '%';
    $('#summary-text').textContent = '共 ' + results.length + ' 项：通过 ' + counts.pass +
      ' · 失败 ' + counts.fail + ' · 提示 ' + counts.info;
  }

  function fetchText(url, opt) {
    var started = performance.now();
    var options = Object.assign({ cache: 'no-store', credentials: 'same-origin' }, opt || {});
    return fetch(url, options).then(function (res) {
      return res.text().then(function (text) {
        return { ok: res.ok, status: res.status, text: text, ms: Math.round(performance.now() - started) };
      });
    }).catch(function (err) {
      return { ok: false, status: 0, text: String(err && err.message || err), ms: Math.round(performance.now() - started) };
    });
  }

  function short(s, n) {
    s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return s.length > (n || 110) ? s.slice(0, n || 110) + '…' : s;
  }

  // ---------- ① 资源与路径改写 ----------
  function checkResources() {
    setText('v-href', location.href);
    setText('v-prefix', basePrefix || '（无，直接访问）');

    var logo = $('#logo');
    var rawSrc = logo ? logo.getAttribute('src') : '';
    setText('v-logo-raw', rawSrc || '-');
    setText('v-logo-resolved', logo ? logo.src : '-');
    if (logo && logo.complete && logo.naturalWidth > 0) {
      add('资源', 'logo 图片加载', 'pass', 'naturalWidth=' + logo.naturalWidth + 'px，src=<code>' + esc(rawSrc) + '</code>');
    } else {
      add('资源', 'logo 图片加载', 'fail', '图片未成功加载，src=<code>' + esc(rawSrc) + '</code>');
    }

    var linkEl = $('link[rel="stylesheet"]');
    var cssRaw = linkEl ? linkEl.getAttribute('href') : '';
    setText('v-css-raw', cssRaw || '-');
    var probe = $('#css-probe');
    var probeColor = probe ? getComputedStyle(probe).color : '';
    if (probeColor === 'rgb(37, 99, 235)') {
      add('资源', '外链 CSS 生效', 'pass', '探针颜色命中 <code>rgb(37, 99, 235)</code>，href=<code>' + esc(cssRaw) + '</code>');
    } else {
      add('资源', '外链 CSS 生效', 'fail', '探针颜色为 <code>' + esc(probeColor || '空') + '</code>，外链样式可能未加载');
    }

    var scriptEl = $('script[src]');
    var jsRaw = scriptEl ? scriptEl.getAttribute('src') : '';
    setText('v-js-raw', jsRaw || '-');
    if (window.__PT_SCRIPT_LOADED__ === true) {
      add('资源', '外链 JS 执行', 'pass', '全局标记 <code>__PT_SCRIPT_LOADED__</code> 已置为 true，src=<code>' + esc(jsRaw) + '</code>');
    } else {
      add('资源', '外链 JS 执行', 'fail', '未检测到外链脚本执行标记');
    }
    if (window.__PT_INLINE_OK__ === true) {
      add('资源', '内联 JS 执行', 'pass', '<code>__PT_INLINE_OK__</code> 已置为 true');
    } else {
      add('资源', '内联 JS 执行', 'fail', '内联脚本未执行');
    }

    // 路径改写核对：HTML 属性中的根绝对路径在代理下应带 /p/<id> 前缀
    if (proxyId) {
      var expect = basePrefix + '/logo.svg';
      if (rawSrc === expect) {
        add('改写', 'HTML 属性路径改写', 'pass', '<code>/logo.svg</code> → <code>' + esc(rawSrc) + '</code>');
      } else {
        add('改写', 'HTML 属性路径改写', 'fail', '期望 <code>' + esc(expect) + '</code>，实际 <code>' + esc(rawSrc) + '</code>');
      }
      // 内联 CSS 的 url() 改写
      var inline = $('#inline-style');
      var inlineText = inline ? inline.textContent : '';
      if (inlineText.indexOf('url("' + basePrefix + '/bg.svg")') !== -1 ||
          inlineText.indexOf("url('" + basePrefix + "/bg.svg')") !== -1 ||
          inlineText.indexOf('url(' + basePrefix + '/bg.svg)') !== -1) {
        add('改写', '内联 CSS url() 改写', 'pass', '<code>url("/bg.svg")</code> → <code>url("' + esc(basePrefix) + '/bg.svg")</code>');
      } else {
        add('改写', '内联 CSS url() 改写', 'fail', '内联 style 中未找到带前缀的 <code>' + esc(basePrefix) + '/bg.svg</code>');
      }
      // 外链 CSS 中的绝对 url() 不会被改写（已知边界）
      add('改写', '外链 CSS 内 url()', 'info', '代理仅改写 HTML 文本，外链 CSS 文件按 <code>text/css</code> 透传；本页样式已避免在其中写绝对 url()');
    } else {
      add('环境', '代理模式', 'info', '当前为直连访问（路径不含 <code>/p/&lt;id&gt;/</code>），改写项以直连为基准：<code>' + esc(rawSrc) + '</code>');
    }
  }

  // ---------- ② 接口请求 ----------
  function checkApi() {
    var pingRel = basePrefix + '/api/ping';
    var echoRel = basePrefix + '/api/echo?msg=hello';

    return fetchText(pingRel).then(function (r) {
      setText('v-ping', r.status + ' · ' + short(r.text, 60));
      if (r.ok && r.text.indexOf('proxy-test-ok') !== -1) {
        add('接口', '相对前缀 /api/ping', 'pass', r.status + ' · ' + r.ms + 'ms · <code>' + esc(short(r.text, 80)) + '</code>');
      } else {
        add('接口', '相对前缀 /api/ping', 'fail', r.status + ' · <code>' + esc(short(r.text, 80)) + '</code>');
      }
      return fetchText(echoRel);
    }).then(function (r) {
      setText('v-echo', r.status + ' · ' + short(r.text, 60));
      var ok = r.ok && r.text.indexOf('"echo":"hello"') !== -1;
      if (ok) {
        add('接口', '相对前缀 /api/echo', 'pass', r.status + ' · <code>' + esc(short(r.text, 80)) + '</code>');
      } else {
        add('接口', '相对前缀 /api/echo', 'fail', r.status + ' · <code>' + esc(short(r.text, 80)) + '</code>');
      }
      return fetchText('/api/ping');
    }).then(function (r) {
      setText('v-root-ping', r.status + ' · ' + short(r.text, 60));
      if (r.ok && r.text.indexOf('proxy-test-ok') !== -1) {
        add('接口', '根路径 /api/ping', 'pass', r.status + ' · 落到本测试服务');
      } else if (proxyId) {
        add('接口', '根路径 /api/ping', 'info', r.status + ' · 经代理时根路径落到门户自身（非测试服务），属预期：JS 中请用相对路径');
      } else {
        add('接口', '根路径 /api/ping', 'fail', r.status + ' · 未命中测试服务，请确认通过 server.js 访问');
      }
    }).then(function () {
      return new Promise(function (resolve) {
        var xhr = new XMLHttpRequest();
        xhr.open('GET', basePrefix + '/api/ping');
        xhr.onload = function () {
          setText('v-xhr', xhr.status + ' · ' + short(xhr.responseText, 60));
          if (xhr.status === 200 && xhr.responseText.indexOf('proxy-test-ok') !== -1) {
            add('接口', 'XMLHttpRequest', 'pass', xhr.status + ' · <code>' + esc(short(xhr.responseText, 70)) + '</code>');
          } else {
            add('接口', 'XMLHttpRequest', 'fail', xhr.status + ' · <code>' + esc(short(xhr.responseText, 70)) + '</code>');
          }
          resolve();
        };
        xhr.onerror = function () {
          setText('v-xhr', '网络错误');
          add('接口', 'XMLHttpRequest', 'fail', '请求失败');
          resolve();
        };
        xhr.send();
      });
    });
  }

  // ---------- ③ Cookie 与本地存储 ----------
  function checkCookieAndStorage() {
    return fetchText(basePrefix + '/api/cookie/set').then(function (r) {
      setText('v-cookie-set', r.status + ' · ' + short(r.text, 60));
      if (r.ok && r.text.indexOf('setCookie') !== -1) {
        add('会话', '后端签发 Set-Cookie', 'pass', r.status + ' · <code>' + esc(short(r.text, 90)) + '</code>');
      } else {
        add('会话', '后端签发 Set-Cookie', 'fail', r.status + ' · <code>' + esc(short(r.text, 90)) + '</code>');
      }
      return fetchText(basePrefix + '/api/cookie/whoami');
    }).then(function (r) {
      setText('v-cookie-who', r.status + ' · ' + short(r.text, 60));
      if (r.ok && r.text.indexOf('pt_session=ok') !== -1) {
        add('会话', '后端读回 Cookie', 'pass', r.status + ' · 携带 <code>pt_session=ok</code>，Cookie Path 改写生效');
      } else {
        add('会话', '后端读回 Cookie', 'fail', r.status + ' · Cookie 未随请求携带：<code>' + esc(short(r.text, 90)) + '</code>');
      }
    }).then(function () {
      var lsOk = false;
      try {
        localStorage.setItem('pt_probe', 'v1');
        lsOk = localStorage.getItem('pt_probe') === 'v1';
      } catch (e) { lsOk = false; }
      setText('v-local', lsOk ? '写入并读回 v1' : '不可用');
      add('会话', 'localStorage 读写', lsOk ? 'pass' : 'fail', lsOk ? '键 <code>pt_probe</code> 读回 <code>v1</code>' : '读写失败或受限');

      var ssOk = false;
      try {
        sessionStorage.setItem('pt_probe', 'v2');
        ssOk = sessionStorage.getItem('pt_probe') === 'v2';
      } catch (e) { ssOk = false; }
      setText('v-session', ssOk ? '写入并读回 v2' : '不可用');
      add('会话', 'sessionStorage 读写', ssOk ? 'pass' : 'fail', ssOk ? '键 <code>pt_probe</code> 读回 <code>v2</code>' : '读写失败或受限');
    });
  }

  // ---------- ④ 交互与绘图 ----------
  function checkInteraction() {
    var cv = $('#cv');
    var ctx = cv && cv.getContext ? cv.getContext('2d') : null;
    if (ctx) {
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(8, 8, 60, 28);
      ctx.fillStyle = '#0e7490';
      ctx.fillRect(76, 12, 96, 20);
      var px = ctx.getImageData(20, 20, 1, 1).data;
      var painted = px[3] > 0 && px[0] === 37 && px[1] === 99 && px[2] === 235;
      setText('v-canvas', painted ? '绘制正常' : '像素异常');
      add('交互', 'Canvas 2D 绘图', painted ? 'pass' : 'fail', painted ? '采样像素 (20,20) = rgba(' + Array.prototype.join.call(px, ',') + ')' : '采样像素为空或颜色不符');
    } else {
      setText('v-canvas', '不支持');
      add('交互', 'Canvas 2D 绘图', 'fail', '当前浏览器不支持 Canvas 2D');
    }

    var input = $('#in-echo');
    var out = $('#v-echo-input');
    if (input && out && !input.__ptBound) {
      input.__ptBound = true;
      input.addEventListener('input', function () { out.textContent = input.value || '（空）'; });
    }
    if (input && out) {
      add('交互', 'DOM 事件绑定', 'pass', '输入框 <code>input</code> 事件已绑定，原始值=<code>' + esc(input.value) + '</code>');
    }

    var btn = $('#btn-counter');
    if (btn) {
      if (!btn.__ptBound) {
        btn.__ptBound = true;
        btn.addEventListener('click', function () {
          var v = parseInt($('#v-counter').textContent, 10) + 1 || 1;
          $('#v-counter').textContent = String(v);
          if (!results.some(function (r) { return r.name === '按钮点击事件'; })) {
            add('交互', '按钮点击事件', 'pass', '累计点击 ' + v + ' 次，计数显示正常');
            render();
          }
        });
      }
      add('交互', '按钮点击事件', 'info', '待手动点击「点我 +1」后记录结果');
    }
  }

  // ---------- ⑤ 敏感数据脱敏 ----------
  function checkMask() {
    var expect = [
      { sel: '.v-phone', label: '手机号', masked: '138****5678' },
      { sel: '.v-id', label: '身份证号', masked: '340104********1234' },
      { sel: '.v-bank', label: '银行卡号', masked: '6222****0123' }
    ];
    var allMasked = true;
    var anyMasked = false;
    var details = [];
    expect.forEach(function (it) {
      var el = document.querySelector('.sensitive ' + it.sel);
      var val = el ? el.textContent.trim() : '';
      var isMasked = val === it.masked;
      if (isMasked) anyMasked = true;
      else allMasked = false;
      details.push(it.label + '=<code>' + esc(val) + '</code>');
    });
    var summary = details.join('，');
    if (allMasked) {
      setText('v-mask', '已脱敏：' + summary);
      add('安全', '敏感数据脱敏', 'pass', '三类敏感文本均被替换为星号：' + summary);
    } else if (anyMasked) {
      setText('v-mask', '部分脱敏：' + summary);
      add('安全', '敏感数据脱敏', 'info', '部分字段已脱敏：' + summary);
    } else {
      setText('v-mask', '未脱敏（原值）：' + summary);
      add('安全', '敏感数据脱敏', 'info',
        proxyId ? '当前未脱敏，可在该应用的配置中开启「敏感数据脱敏」后刷新本页' : '直连访问不经过代理脱敏，开启代理并配置脱敏后验证');
    }
  }

  // ---------- ⑥ 水印 / iframe / 表单 / 提示 ----------
  function checkWatermarkAndFrame() {
    var wm = document.getElementById('__zt_wm');
    if (wm) {
      setText('v-watermark', '已注入 #__zt_wm（水印生效）');
      add('安全', '网页水印注入', 'pass', '检测到 <code>#__zt_wm</code> 覆盖层，文字示例：<code>' +
        esc(short((wm.textContent || '').slice(0, 60), 60)) + '</code>');
    } else {
      setText('v-watermark', '未检测到 #__zt_wm');
      add('安全', '网页水印注入', 'info', proxyId ? '未检测到水印，可在该应用配置中开启「网页水印」后刷新' : '直连访问不经过代理注入水印');
    }

    var actionEl = $('#form-test');
    var actionRaw = actionEl ? actionEl.getAttribute('action') : '';
    setText('v-action', actionRaw || '-');
    if (proxyId) {
      if (actionRaw === basePrefix + '/api/form') {
        add('改写', '表单 action 改写', 'pass', '<code>/api/form</code> → <code>' + esc(actionRaw) + '</code>');
      } else {
        add('改写', '表单 action 改写', 'fail', '期望 <code>' + esc(basePrefix) + '/api/form</code>，实际 <code>' + esc(actionRaw) + '</code>');
      }
    } else {
      add('改写', '表单 action', 'info', '直连模式：action=<code>' + esc(actionRaw) + '</code>');
    }

    return new Promise(function (resolve) {
      var tries = 0;
      (function poll() {
        var frame = $('#frame');
        var ok = false;
        try { ok = !!(frame && frame.contentWindow && frame.contentWindow.__PT_FRAME_LOADED__); } catch (e) { ok = false; }
        if (ok) {
          setText('v-frame', '已加载（src 改写为 ' + (frame.getAttribute('src') || '') + '）');
          add('资源', 'iframe 加载', 'pass', '内嵌页 <code>frame.html</code> 已加载并完成脚本执行');
          resolve();
          return;
        }
        if (++tries > 25) {
          setText('v-frame', '未加载或跨域受限');
          add('资源', 'iframe 加载', 'fail', '等待超时：内嵌页未加载，请检查 <code>/frame.html</code> 是否可访问');
          resolve();
          return;
        }
        setTimeout(poll, 100);
      })();
    });
  }

  // ---------- 总流程 ----------
  function run() {
    results = [];
    render();

    // 模式徽标
    var badge = $('#mode-badge');
    var proxyIdShow = proxyId;
    if (proxyIdShow) {
      badge.textContent = '代理模式 · /p/' + proxyIdShow + '/';
      badge.className = 'badge proxied';
      add('环境', '访问方式', 'pass', '经零界零信任WebVPN 代理访问，应用 ID=<code>' + esc(proxyIdShow) + '</code>');
    } else {
      badge.textContent = '直连模式';
      badge.className = 'badge direct';
      add('环境', '访问方式', 'info', '直连测试服务（未经过 /p/&lt;id&gt;/ 代理）');
    }
    add('环境', '页面地址', 'info', '<code>' + esc(location.href) + '</code>');

    try {
      checkResources();
    } catch (e) {
      add('资源', '资源检查异常', 'fail', esc(e && e.message || e));
    }

    checkWatermarkAndFrame()
      .then(checkCookieAndStorage)
      .then(checkApi)
      .then(function () {
        checkMask();
        checkInteraction();
        render();
        var failCount = results.filter(function (r) { return r.status === 'fail'; }).length;
        $('#summary-text').textContent = $('#summary-text').textContent + (failCount ? ' · 存在失败项请查看明细' : ' · 全部通过');
      })
      .catch(function (e) {
        add('运行', '自检流程异常', 'fail', esc(e && e.message || e));
        render();
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', run);
  } else {
    run();
  }

  var rerunBtn = $('#btn-rerun');
  if (rerunBtn) {
    rerunBtn.addEventListener('click', function () {
      if (document.readyState === 'loading') return;
      run();
    });
  }
})();
