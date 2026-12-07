import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir(), profile = path.join(TMP, 'group-membership-' + Date.now());
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
fs.writeFileSync(path.join(dataDir, 'projects', 'group-membership.json'), JSON.stringify({
  version: 2, name: 'group-membership', seq: 5, view: { x: 40, y: 80, k: 1 }, links: [],
  groups: [{ id: 'g1', name: '分组', nodeIds: ['i1', 'i2'] }],
  nodes: [
    { id: 'i1', type: 'image', x: 60, y: 80, w: 140, plain: true },
    { id: 'i2', type: 'image', x: 1050, y: 450, w: 140, plain: true },
    { id: 'v3', type: 'video', x: 300, y: 230, w: 180, plain: true },
    { id: 'v4', type: 'video', x: 1150, y: 230, w: 180, plain: true },
  ],
}));
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
const positions = () => page.evaluate(`Object.fromEntries([...document.querySelectorAll('#nodes .node')].map(el => {
  const r = el.getBoundingClientRect(); return [el.dataset.id, [r.x, r.y]];
}))`);
try {
  chrome = await launchChrome({ port: await freePort(), profile, headless: true });
  page = await newPage(chrome.port);
  await page.send('Page.navigate', { url: server.base });
  await page.waitFor(`document.readyState === 'complete'`);
  await page.evaluate(`localStorage.setItem('infisheet-project','group-membership');location.hash='#canvas';location.reload()`);
  await page.waitFor(`document.querySelector('.group')?.getBoundingClientRect().width > 0`);
  const before = await positions();
  const from = await page.evaluate(`(() => {const r=document.querySelector('.group').getBoundingClientRect();return {x:r.x+8,y:r.y+8}})()`);
  await page.drag(from, { x: from.x + 50, y: from.y + 35 });
  const after = await positions();
  for (const id of ['i1', 'i2', 'v3']) {
    assert.deepEqual(after[id].map((v, i) => Math.round(v - before[id][i])), [50, 35], `${id} 随组移动`);
  }
  assert.deepEqual(after.v4, before.v4, '仅部分重叠的组外节点不移动');
  await page.waitFor(`document.querySelector('.gname').textContent.includes('3 节点')`);
  await page.waitFor(`fetch('/api/projects/group-membership').then(r=>r.json()).then(r=>r.canvas.groups[0].nodeIds.includes('v3'))`);
  await page.send('Page.reload');
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await page.waitFor(`document.querySelector('.gname')?.textContent.includes('3 节点')`);
  const outside = await positions();
  await page.drag({ x: outside.v4[0] + 15, y: outside.v4[1] + 60 },
    { x: outside.v4[0] - 785, y: outside.v4[1] + 30 });
  await page.waitFor(`document.querySelector('.gname').textContent.includes('4 节点')`);
  await page.waitFor(`fetch('/api/projects/group-membership').then(r=>r.json()).then(r=>r.canvas.groups[0].nodeIds.includes('v4'))`);
  await page.click('.gname');
  assert.equal(await page.evaluate(`document.querySelectorAll('#nodes .node.selected').length`), 4, '点击组名选中全部成员');
  await page.screenshot(path.join(TMP, 'group-membership.png'));
  assert.deepEqual(page.errors, []);
  console.log('PASS: enclosed video moves with group, partial overlap stays outside, reload, drop into group, group selection');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop(); rmDir(dataDir); rmDir(profile);
}
