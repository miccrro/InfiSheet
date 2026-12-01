import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir(), profile = path.join(TMP, 'panel-video-' + Date.now());
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
fs.writeFileSync(path.join(dataDir, 'projects', 'video-stable.json'), JSON.stringify({
  version: 2, name: 'video-stable', seq: 2, links: [], groups: [], nodes: [
    { id: 'v1', type: 'video', x: 50, y: 100, w: 320, plain: true,
      artifacts: [{ kind: 'video', url: 'data:video/mp4;base64,AAAA', filename: 'test.mp4' }] },
  ],
}));
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
try {
  chrome = await launchChrome({ port: await freePort(), profile, headless: true });
  page = await newPage(chrome.port);
  await page.goto(server.base);
  await page.evaluate(`localStorage.setItem('infisheet-project','video-stable');location.hash='#canvas';location.reload()`);
  await page.waitFor(`!!document.querySelector('#nodes video')`, 10000);
  await page.evaluate(`window.originalPlayer=document.querySelector('#nodes video');window.originalVideoNode=document.querySelector('#nodes .node')`);
  const before = await page.evaluate(`(() => {const r=window.originalVideoNode.getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()`);
  for (const panel of ['storyboard', 'assets', 'storyboard', 'assets']) {
    await page.evaluate(`document.querySelector('[data-act="${panel}"]').click()`);
    assert.equal(await page.evaluate(`window.originalPlayer===document.querySelector('#nodes video') && window.originalVideoNode===document.querySelector('#nodes .node')`), true, '打开面板不重建视频或节点');
    assert.deepEqual(await page.evaluate(`(() => {const r=window.originalVideoNode.getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()`), before, '视频节点位置和尺寸保持不变');
    if (panel === 'storyboard') await page.waitFor(`!document.querySelector('#storyboardPage') || document.querySelector('#storyboardPage').open`, 3000);
  }
  await page.waitFor(`!document.querySelector('#storyboardPage')`, 3000);
  for (const close of [
    `document.querySelector('#storyboardPage [data-sb="close"]').click()`,
    `document.querySelector('#storyboardPage').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`,
    `document.querySelector('[data-act="storyboard"]').click()`,
  ]) {
    await page.evaluate(`document.querySelector('[data-act="storyboard"]').click()`);
    await page.waitFor(`!!document.querySelector('#storyboardPage[open]')`, 3000);
    await page.evaluate(close);
    await page.waitFor(`!document.querySelector('#storyboardPage')`, 3000);
    assert.equal(await page.evaluate(`window.originalPlayer===document.querySelector('#nodes video')`), true, '关闭故事板保持同一播放器');
    assert.deepEqual(await page.evaluate(`(() => {const r=window.originalVideoNode.getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()`), before);
  }
  console.log('PASS panel toggles preserve video element, node identity, position and dimensions');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop(); rmDir(dataDir); rmDir(profile);
}
