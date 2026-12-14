import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir(), profile = path.join(TMP, 'automatic-updates-' + Date.now());
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
try {
  chrome = await launchChrome({ port: await freePort(), profile });
  page = await newPage(chrome.port);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const originalFetch = window.fetch, originalInterval = window.setInterval, now = Date.now;
    window.testMode = localStorage.getItem('update-test-mode') || 'new';
    window.testLatest = localStorage.getItem('update-test-latest') || '9.0.0'; window.testChecks = 0; window.testInstalls = 0; window.testTime = 0;
    Date.now = () => now() + window.testTime;
    window.setInterval = (fn, delay, ...args) => {
      if (delay === 30 * 60 * 1000) { window.testUpdateTick = fn; return 0; }
      return originalInterval(fn, delay, ...args);
    };
    const json = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    window.fetch = async (url, init) => {
      if (String(url).startsWith('/api/update/check')) {
        window.testChecks++;
        if (window.testMode === 'offline') throw new Error('测试离线');
        return json({ ok: true, current: '1.11.0', latest: window.testLatest,
          hasUpdate: window.testMode !== 'latest', canInstall: window.testMode !== 'manual',
          installReason: '当前环境不支持自动安装', url: 'https://example.com/release', notes: '新增区域编辑\\n<img src=x onerror=alert(1)>' });
      }
      if (String(url) === '/api/update/install') {
        window.testInstalls++; return json({ ok: true, taskId: 'test-update' });
      }
      if (String(url) === '/api/update/status') return json({ taskId: 'test-update', status: 'complete' });
      return originalFetch(url, init);
    };
  })()` });
  await page.goto(server.base + '#canvas');
  await page.waitFor(`document.querySelector('#updateSheet #setUpdateInstall:not(.hidden)')`);
  assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('#bar [data-act]')].slice(-3).map(b => b.dataset.act)`), ['history', 'help', 'update']);
  assert.equal(await page.evaluate('testInstalls'), 0, '自动检测不能自动安装');
  assert.equal(await page.evaluate(`document.querySelector('[data-act="update"]').classList.contains('has-update')`), true);
  assert.equal(await page.evaluate(`document.querySelectorAll('.update-notes img').length`), 0, '更新说明按文本显示');
  await page.screenshot(path.join(TMP, 'automatic-updates-dialog.png'));
  await page.key('Tab', { code: 'Tab', keyCode: 9, modifiers: 8 });
  assert.equal(await page.evaluate('document.activeElement.id'), 'setUpdateGo');
  await page.key('Escape', { code: 'Escape', keyCode: 27 });
  assert.equal(await page.evaluate(`!!document.querySelector('#updateSheet')`), false);
  assert.equal(await page.evaluate('document.activeElement.dataset.act'), 'update');
  const tick = async () => {
    const checks = await page.evaluate('testChecks');
    await page.evaluate('testTime += 31 * 60 * 1000; testUpdateTick()');
    await page.waitFor('testChecks > ' + checks);
  };
  await tick();
  assert.equal(await page.evaluate(`!!document.querySelector('#updateSheet')`), false, '同一版本不重复打断');
  await page.evaluate(`testLatest = '9.1.0'; localStorage.setItem('update-test-latest', testLatest)`);
  await tick();
  await page.waitFor(`document.querySelector('#setUpdateHint')?.textContent.includes('9.1.0')`);
  await page.evaluate(`window.confirm = () => false; document.querySelector('#setUpdateInstall').click()`);
  assert.equal(await page.evaluate('testInstalls'), 0);
  await page.evaluate(`window.confirm = () => true; document.querySelector('#setUpdateInstall').click()`);
  await page.waitFor(`document.querySelector('#setUpdateInstall')?.textContent === '更新完成'`);
  assert.equal(await page.evaluate('testInstalls'), 1);
  await page.click('.update-close');
  await page.goto(server.base + '?update=dismissed#canvas');
  await page.waitFor('testChecks >= 1');
  assert.equal(await page.evaluate(`!!document.querySelector('#updateSheet')`), false, '刷新后同一会话不重复提醒');
  await page.click('[data-act="update"]');
  await page.waitFor(`document.querySelector('#updateSheet #setUpdateInstall:not(.hidden)')`);
  await page.click('.update-close');
  await page.evaluate(`document.querySelector('[data-act="settings"]').click()`);
  assert.equal(await page.evaluate(`!!document.querySelector('#appSettings #setCheckUpdate')`), true, '关于页面保留手动检查入口');
  await page.evaluate(`document.querySelector('#appSettings .x').click()`);
  for (const mode of ['latest', 'offline', 'manual']) {
    await page.evaluate(`localStorage.setItem('update-test-mode', ${JSON.stringify(mode)}); sessionStorage.removeItem('infisheet-update-dismissed')`);
    await page.goto(server.base + '?update=' + mode + '#canvas');
    await page.waitFor('testChecks >= 1');
    if (mode !== 'manual') {
      assert.equal(await page.evaluate(`!!document.querySelector('#updateSheet')`), false);
      await page.click('[data-act="update"]');
    }
    await page.waitFor(`document.querySelector('#setUpdateHint')?.textContent.includes(${JSON.stringify(mode === 'latest' ? '已是最新' : mode === 'offline' ? '测试离线' : '当前环境不支持自动安装')})`);
    assert.equal(await page.evaluate(`document.querySelector('#setUpdateInstall').classList.contains('hidden')`), true);
    if (mode === 'manual') {
      assert.equal(await page.evaluate(`document.querySelector('#setUpdateGo').classList.contains('hidden')`), false);
      await page.setViewport(360, 700);
      assert.equal(await page.evaluate(`(() => {const r=document.querySelector('#updateSheet .sheet').getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight;})()`), true);
    }
    await page.click('.update-close');
  }
  assert.deepEqual(page.errors.filter(e => e.kind === 'exception'), []);
  console.log('PASS automatic updates: dock entry, startup/periodic detection, per-version notification, offline/latest, focus, notes, install confirmation and narrow layout');
} catch (error) {
  if (page) console.log(await page.evaluate(`JSON.stringify({checks:window.testChecks, ready:document.readyState, dialog:document.querySelector('#updateSheet')?.textContent, errors:document.querySelector('#queueBadge')?.textContent})`), page.errors);
  throw error;
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop(); rmDir(dataDir); rmDir(profile);
}
