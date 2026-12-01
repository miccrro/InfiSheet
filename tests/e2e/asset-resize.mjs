import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir(), profile = path.join(TMP, 'asset-resize-' + Date.now());
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
fs.writeFileSync(path.join(dataDir, 'projects', 'resize.json'), JSON.stringify({ version: 2, name: 'resize', nodes: [], links: [], groups: [], seq: 1 }));
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
try {
  chrome = await launchChrome({ port: await freePort(), profile, headless: true });
  page = await newPage(chrome.port);
  await page.goto(server.base);
  await page.evaluate(`localStorage.setItem('infisheet-project','resize'); location.hash='#canvas'; location.reload()`);
  await page.waitFor(`document.querySelector('#projectName').value==='resize'`, 10000);
  await page.evaluate(`document.querySelector('[data-act="assets"]').click()`);
  await page.waitFor(`!!document.querySelector('#assetPane .asset-pane')`, 3000);
  await page.evaluate(`(() => {
    const bar = document.querySelector('#assetPane .asset-dragbar');
    bar.dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: 1100, clientY: 100 }));
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 900, clientY: 100 }));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 900, clientY: 100 }));
  })()`);
  const bounds = () => page.evaluate(`(() => {
    const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; };
    return { box: rect(document.querySelector('#assetPane')), pane: rect(document.querySelector('#assetPane .asset-pane')), grip: rect(document.querySelector('#assetPane .asset-grip')) };
  })()`);
  const before = await bounds();
  assert.equal(before.box.width, before.pane.width, '外层宽度紧贴可见面板');
  for (const delta of [-100, 60]) {
    const start = await bounds();
    await page.evaluate(`(() => {
      document.querySelector('#assetPane .asset-grip').dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: ${start.pane.left}, clientY: 200 }));
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: ${start.pane.left + delta}, clientY: 200 }));
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: ${start.pane.left + delta}, clientY: 200 }));
    })()`);
    const after = await bounds();
    assert.equal(after.pane.width, start.pane.width - delta);
    assert.equal(after.pane.right, start.pane.right, '拖动左边缘时右边缘不动');
    assert.equal(after.box.width, after.pane.width);
    assert.ok(Math.abs(after.grip.left + after.grip.width / 2 - after.pane.left) < 2, '缩放把手跟随可见左边缘');
  }
  await page.evaluate(`document.querySelector('#assetPane .x').click(); document.querySelector('[data-act="assets"]').click()`);
  const restored = await bounds();
  assert.equal(restored.box.width, restored.pane.width);
  const collapsed = await bounds();
  await page.click('#assetPane .asset-expand');
  const expanded = await bounds();
  assert.ok(expanded.pane.left >= 0, '展开后左侧不能越出屏幕');
  assert.ok(expanded.pane.right <= await page.evaluate('innerWidth'), '展开后右侧不能越出屏幕');
  assert.ok(expanded.pane.width >= collapsed.pane.width);
  await page.click('#assetPane .asset-expand');
  assert.deepEqual(await bounds(), collapsed, '收起后恢复原尺寸、位置和把手');
  await page.click('#assetPane .asset-expand');
  await page.click('#assetPane .asset-reset');
  assert.equal(await page.evaluate(`document.querySelector('#assetPane .asset-expand').getAttribute('aria-expanded')`), 'false', '复位同步清除展开状态');
  console.log('asset resize after drag: wrapper, visible panel and grip stay aligned; right edge and saved position preserved');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop(); rmDir(dataDir);
  if (path.resolve(profile).startsWith(path.resolve(TMP) + path.sep)) rmDir(profile);
}
