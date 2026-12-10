import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, seedProject, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir();
const profile = path.join(TMP, 'ui-alignment-' + Date.now());
const shots = path.join(TMP, 'ui-alignment');
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
seedProject(dataDir);
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
try {
  chrome = await launchChrome({ port: await freePort(), profile });
  page = await newPage(chrome.port);
  // 运行记录使用隔离样本，不依赖用户正在运行的 ComfyUI。
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const originalFetch = window.fetch;
    window.fetch = (url, ...args) => {
      if (String(url).includes('/api/history?limit=15')) return Promise.resolve(new Response(JSON.stringify({
        entries: Array.from({ length: 15 }, (_, i) => ({ prompt_id: 'settings-history-' + i,
          has_graph: true, node_count: 25 + i, artifacts: [] }))
      }), { headers: { 'Content-Type': 'application/json' } }));
      return originalFetch(url, ...args);
    };
  ` });
  await page.goto(server.base);
  await page.waitFor(`document.querySelector('#recentList .pm')`);
  await page.screenshot(path.join(shots, '01-home.png'));
  await page.click('#recentList .pm');
  await page.waitFor(`document.querySelector('#nodes .node')`);
  await page.screenshot(path.join(shots, '02-canvas.png'));
  await page.click('.node.image .node-title');
  await page.waitFor(`document.querySelector('.gen-panel')`);
  await page.screenshot(path.join(shots, '02-generation.png'));
  const cards = await page.evaluate(`(() => [...document.querySelectorAll('.gen-panel .gen-upload, .gen-panel .gen-material')].map(el => {
    const i = el.querySelector('.oi').getBoundingClientRect(), t = el.querySelector('span').getBoundingClientRect();
    return { dx: Math.abs(i.x + i.width / 2 - t.x - t.width / 2), below: t.top >= i.bottom };
  }))()`);
  assert.ok(cards.length >= 2 && cards.every(r => r.dx < 1 && r.below), '上下排列的素材卡保留图上字下，且视觉中线一致');
  await page.click('#projectBar [data-act="settings"]');
  await page.waitFor(`document.querySelector('#setTabs .tab')`);
  await page.screenshot(path.join(shots, '03-settings.png'));
  const sheet = await page.evaluate(`(() => {
    const el = document.querySelector('#appSettings .sheet'), r = el.getBoundingClientRect();
    const close = el.querySelector('header .x'), c = close.getBoundingClientRect();
    const svg = close.querySelector('.oi'), i = svg?.getBoundingClientRect();
    return { clipped: [[r.left + 3, r.top + 3], [r.right - 3, r.top + 3],
        [r.left + 3, r.bottom - 3], [r.right - 3, r.bottom - 3]]
        .every(([x, y]) => document.elementFromPoint(x, y)?.id === 'appSettings'),
      radius: getComputedStyle(el).borderRadius, label: close.getAttribute('aria-label'),
      w: c.width, h: c.height, centered: !!i && Math.abs(i.x + i.width / 2 - c.x - c.width / 2) < 1
        && Math.abs(i.y + i.height / 2 - c.y - c.height / 2) < 1 };
  })()`);
  assert.ok(sheet.clipped && sheet.radius === '22px', '设置内部背景必须沿四个 22px 圆角裁切，不能露出直角');
  assert.ok(sheet.label && sheet.w === 32 && sheet.h === 32 && sheet.centered,
    '设置关闭按钮应有可读标签与居中的 32px 图标热区 ' + JSON.stringify(sheet));

  // 固定一套同行文字：长名称、中文、拉丁字母、不同字形不能改变图标列的位置。
  const rows = await page.evaluate(`(() => {
    return [...document.querySelectorAll('#setTabs .tab')].map(el => {
      const svg = el.querySelector('.oi'), r = el.getBoundingClientRect();
      const i = svg.getBoundingClientRect(), s = getComputedStyle(el);
      return { x: i.x, y: i.y + i.height / 2 - (r.y + r.height / 2), gap: parseFloat(s.gap) };
    });
  })()`);
  assert.ok(rows.length > 3);
  assert.ok(rows.every(r => Math.abs(r.x - rows[0].x) < 0.5), '设置导航图标列必须对齐');
  assert.ok(rows.every(r => Math.abs(r.y) < 1), '设置导航图标必须垂直居中');

  const optical = await page.evaluate(`(() => {
    const box = document.createElement('div');
    box.id = 'alignment-probe';
    box.style.cssText = 'position:fixed;left:20px;top:20px;z-index:10000';
    box.innerHTML = [12, 16, 24].map(size =>
      '<button class="chip" style="font-size:' + size + 'px">' + icon('download') + '<span class="lbl">下载 Ag</span></button>'
    ).join('');
    document.body.append(box);
    return [...box.children].map(el => {
      const svg = el.querySelector('.oi'), label = el.querySelector('.lbl');
      const r = svg.getBoundingClientRect(), l = label.getBoundingClientRect();
      const before = el.getBoundingClientRect();
      el.disabled = true; el.classList.add('active');
      const after = el.getBoundingClientRect();
      return { font: parseFloat(getComputedStyle(el).fontSize), width: r.width,
        gap: l.left - r.right, translate: getComputedStyle(svg).translate,
        stable: before.x === after.x && before.y === after.y && before.width === after.width && before.height === after.height };
    });
  })()`);
  assert.ok(optical[2].width > optical[0].width, '图标必须随文字字号增长');
  assert.ok(optical.every(r => r.gap >= 3 && r.gap <= 16), '图文边距不能重叠或随字号失控');
  assert.ok(optical.every(r => r.translate !== 'none' && r.translate !== '0px'), '下载图标必须具有光学位置补偿');
  assert.ok(optical.every(r => r.stable), '切换按钮状态不能改变图文布局');
  await page.evaluate(`document.getElementById('alignment-probe').remove()`);
  console.log('PASS 设置列对齐、动态字号、图文边距、光学补偿');

  for (const tab of ['wf', 'history', 'look', 'conn', 'adv']) {
    await page.click('#setTabs [data-set="' + tab + '"]');
    if (tab === 'history') await page.waitFor(`document.querySelectorAll('#set-pane-history .run-cell').length === 15`);
    const controls = await page.evaluate(`(() => {
      const pane = document.querySelector('#appSettings .sheet-pane:not(.hidden)');
      return [...pane.querySelectorAll('input[type="text"], select, .set-toolbar button, .set-actions > button, .mcp-btn, .mcp-tab, .wf-media-tab')]
        .filter(el => el.getBoundingClientRect().width > 0).map(el => {
          const r = el.getBoundingClientRect(), s = getComputedStyle(el);
          return { id: el.id || el.className, h: r.height, radius: s.borderRadius };
        });
    })()`);
    assert.ok(controls.every(r => r.h === 32 && r.radius === '10px'),
      tab + ': 普通表单和操作按钮统一 32px 高度与 10px 圆角 ' + JSON.stringify(controls));
    await page.screenshot(path.join(shots, 'settings-' + tab + '.png'));
  }
  await page.click('#appSettings header .x');
  const addSpacing = await page.evaluate(`(() => {
    const button = document.querySelector('#bar [data-act="add-menu"]');
    const icon = button.querySelector('.oi'), label = button.querySelector('.lbl');
    const b = button.getBoundingClientRect(), i = icon.getBoundingClientRect(), t = label.getBoundingClientRect();
    const glyph = icon.getBBox(), stroke = parseFloat(getComputedStyle(icon).strokeWidth), font = getComputedStyle(label);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = font.fontStyle + ' ' + font.fontWeight + ' ' + font.fontSize + ' ' + font.fontFamily;
    return { left: i.left + (glyph.x - stroke / 2) * i.width / 24 - b.left,
      right: b.right - t.left - ctx.measureText(label.textContent).actualBoundingBoxRight };
  })()`);
  assert.ok(Math.abs(addSpacing.left - addSpacing.right) < 1.5, '添加按钮按可见图形边缘保持左右留白一致 ' + JSON.stringify(addSpacing));
  for (const density of ['comfortable', 'compact']) {
    for (const dock of ['bottom', 'left', 'right', 'top']) {
      const geometry = await page.evaluate(`(() => {
        document.body.dataset.density = '${density}';
        document.getElementById('dockWrap').dataset.dock = '${dock}';
        return [...document.querySelectorAll('#bar .icon:not(:has(.lbl)), #projectBar .icon:not(:has(.lbl)), #viewTools .vt:not(.zoom)')].map(el => {
          const r = el.getBoundingClientRect(), svg = el.querySelector('.oi');
          return { w: r.width, h: r.height, icon: svg?.getBoundingClientRect().width };
        });
      })()`);
      const size = density === 'compact' ? 28 : 32;
      assert.ok(geometry.length > 5);
      assert.ok(geometry.every(r => Math.abs(r.w - size) < 1 && Math.abs(r.h - size) < 1), density + '/' + dock + ': 无文字按钮保持同尺寸正方形 ' + JSON.stringify(geometry));
    }
  }
  await page.evaluate(`document.body.dataset.density='comfortable'; document.getElementById('dockWrap').dataset.dock='bottom'`);
  for (const [width, height] of [[1440, 900], [390, 320]]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    if (width === 1440) await page.click('#zoomBtn');
    else await page.waitFor(`(() => {
      const m = document.getElementById('zoomMenu').getBoundingClientRect(), b = document.getElementById('zoomBtn').getBoundingClientRect();
      return Math.abs(b.y - m.bottom - 8) <= 1;
    })()`);
    const zoomMenu = await page.evaluate(`(() => {
      const menu = document.getElementById('zoomMenu'), m = menu.getBoundingClientRect();
      const b = document.getElementById('zoomBtn').getBoundingClientRect();
      const first = menu.firstElementChild.getBoundingClientRect();
      return { dx: m.x + m.width / 2 - b.x - b.width / 2, gap: b.y - m.bottom,
        left:m.left, right:m.right, top:m.top, scroll:menu.scrollHeight > menu.clientHeight,
        onTop:menu.contains(document.elementFromPoint(first.x + first.width / 2, first.y + first.height / 2)),
        heights:[...menu.children].map(el => el.getBoundingClientRect().height) };
    })()`);
    assert.ok(Math.abs(zoomMenu.dx) <= 1 && Math.abs(zoomMenu.gap - 8) <= 1,
      '缩放菜单应在比例按钮正上方居中，间距 8px ' + JSON.stringify(zoomMenu));
    assert.ok(zoomMenu.left >= 0 && zoomMenu.right <= width && zoomMenu.top >= 0, '缩放菜单不能出屏');
    assert.ok(zoomMenu.heights.every(h => h >= 26), '矮窗口应滚动菜单，不能压扁选项');
    assert.ok(zoomMenu.onTop, '缩放菜单不能被顶部工具栏盖住');
    await page.screenshot(path.join(shots, 'zoom-menu-' + width + '.png'));
  }
  await page.click('#zoomBtn');
  await page.send('Emulation.clearDeviceMetricsOverride');
  await page.click('#bar [data-act="add-menu"]');
  await page.screenshot(path.join(shots, '04-menu.png'));
  await page.key('Escape', { code: 'Escape', keyCode: 27 });
  await page.click('#projectBar [data-act="assets"]');
  await page.waitFor(`document.querySelector('#assetPane .asset-pane')`);
  await page.screenshot(path.join(shots, '05-assets.png'));
  await page.click('#assetPane header .x');
  await page.click('#projectBar [data-act="storyboard"]');
  await page.waitFor(`document.querySelector('#storyboardPage[open]')`);
  await page.screenshot(path.join(shots, '06-storyboard.png'));
  await page.click('#storyboardPage [data-sb="close"]');

  const primary = await page.evaluate(`(() => {
    const el = document.querySelector('#bar .prime'), s = getComputedStyle(el);
    const luminance = color => {
      const rgb = color.match(/[\\d.]+/g).slice(0,3).map(Number).map(x => {
        x /= 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      });
      return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
    };
    return (luminance(s.color) + .05) / (luminance(s.backgroundColor) + .05);
  })()`);
  assert.ok(primary >= 4.5, '主按钮文字对比度达到 4.5:1，实际 ' + primary);

  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.click('#projectBar [data-act="settings"]');
    await page.waitFor(`document.querySelector('#setTabs [data-set="look"]')`, 3000);
    for (const tab of ['wf', 'history', 'look', 'conn', 'adv']) {
      await page.click('#setTabs [data-set="' + tab + '"]');
      assert.equal(await page.evaluate(`document.querySelector('#setTabs .tab.active')?.dataset.set`), tab,
        width + ': 设置导航必须能切换到 ' + tab);
      if (tab === 'history') await page.waitFor(`document.querySelectorAll('#set-pane-history .run-cell').length === 15`);
      const rect = await page.evaluate(`(() => {
        const r = document.querySelector('#appSettings .sheet').getBoundingClientRect();
        const tabs = document.getElementById('setTabs');
        const pane = document.querySelector('#appSettings .sheet-pane:not(.hidden)');
        const name = pane.querySelector('.wf-item b');
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom,
          overflow: document.querySelector('.sheet-panes').scrollWidth - document.querySelector('.sheet-panes').clientWidth,
          paneOverflow: pane.scrollWidth - pane.clientWidth,
          nameWidth: name?.getBoundingClientRect().width,
          tabsHeight: tabs.getBoundingClientRect().height };
      })()`);
      assert.ok(rect.left >= 0 && rect.right <= width && rect.top >= 0 && rect.bottom <= 900, width + ': 设置不出屏 ' + JSON.stringify(rect));
      assert.ok(rect.overflow <= 1 && rect.paneOverflow <= 1, width + '/' + tab + ': 设置内容不能横向溢出 ' + JSON.stringify(rect));
      assert.ok(rect.tabsHeight >= 56, width + '/' + tab + ': 多内容不能压扁导航');
      if (tab === 'wf') assert.ok(rect.nameWidth >= 100, width + ': 窄屏工作流名称仍有可读空间');
      await page.screenshot(path.join(shots, 'settings-' + width + '-' + tab + '.png'));
    }
    await page.click('#appSettings header .x');
  }
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const touch = await page.evaluate(`(() => {
    const el = document.querySelector('#bar .prime'), r = el.getBoundingClientRect();
    return { coarse: matchMedia('(pointer: coarse)').matches, w: r.width, h: r.height };
  })()`);
  assert.ok(touch.coarse && touch.w >= 44 && touch.h >= 44, '触屏操作热区至少 44px ' + JSON.stringify(touch));
  await page.click('#projectBar [data-act="settings"]');
  const closeTouch = await page.evaluate(`(() => {
    const r = document.querySelector('#appSettings header .x').getBoundingClientRect();
    return { w: r.width, h: r.height };
  })()`);
  assert.ok(closeTouch.w >= 44 && closeTouch.h >= 44, '设置关闭按钮触屏热区至少 44px');
  await page.click('#appSettings header .x');
  await page.waitFor(`!document.querySelector('#appSettings')`);
  assert.deepEqual(page.errors.filter(error => error.kind === 'exception'), []);
  console.log('PASS 两种密度、四方向 Dock、菜单、资产、故事板、320–1440px 布局、触屏热区、主按钮对比度、控制台');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop();
  rmDir(dataDir);
  rmDir(profile);
}
