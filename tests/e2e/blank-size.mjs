import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir();
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
const project = { version: 2, mediaDisplayScale: .7, name: '尺寸测试', rev: 0, seq: 5,
  groups: [], links: [], view: { x: 20, y: 20, k: 1 }, nodes: [
    { id: 'i1', type: 'image', title: '空白节点', x: 0, y: 0, w: 448, gen: {} },
    { id: 'v2', type: 'video', title: '视频', x: 500, y: 0, gen: {} },
    { id: 't3', type: 'text', generationMode: 'text', title: '文本', x: 0, y: 400, value: '', gen: {} },
    { id: 't4', type: 'text', generationMode: 'text', title: '手动尺寸', x: 500, y: 400, w: 520, h: 310, value: '', gen: {} },
    { id: 't5', type: 'text', title: '普通文本', x: 1000, y: 0, value: '' },
    { id: 'i6', type: 'image', title: '竖图', x: 1500, y: 0, dataURL: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACgAAABQCAIAAADk7aCWAAAAd0lEQVR4nO3NMQHDMADEQEf8CZht1zwBZaiOwD333vMFPllPsQgzeyvW4FWrWINXrWINXrWKNXjVKtbgVatYg1etYg1etYo1eNUq1uBVq1iDV61iDV61ijV41SrW4FWrWINXrWINXrWKNXjVKtbgVatYg1edP49/w8sCa42ci5UAAAAASUVORK5CYII=', gen: {} },
  ] };
fs.writeFileSync(path.join(dataDir, 'canvas.json'), JSON.stringify(project));
const server = await startServer({ port: await freePort(), dataDir });
const profile = path.join(TMP, 'blank-size-' + Date.now());
let chrome, page;
try {
  chrome = await launchChrome({ port: await freePort(), profile, headless: true });
  page = await newPage(chrome.port);
  await page.goto(server.base + '#canvas');
  await page.waitFor(`document.querySelector('.node[data-id="t4"] .text-body')`);
  await page.waitFor(`document.querySelector('.node[data-id="i6"] .thumb.has-media-size')`);
  const sizes = await page.evaluate(`['i1','v2','t3','t4','t5','i6'].map(id => {
    const n = document.querySelector('.node[data-id="'+id+'"]');
    const p = n.querySelector('.thumb, .video-frame, .text-body');
    const r = p.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)];
  })`);
  assert.deepEqual(sizes, [[620,349],[620,349],[620,349],[520,310],[620,349],[310,620]]);
  assert.deepEqual(page.errors.filter(e => e.kind === 'exception'), []);
  console.log('PASS node sizes: defaults 620px wide, loaded portrait keeps its aspect ratio, manual text dimensions preserved');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop(); rmDir(dataDir); rmDir(profile);
}
