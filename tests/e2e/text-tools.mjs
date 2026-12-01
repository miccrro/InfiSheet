import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir(), profile = path.join(TMP, 'text-tools-' + Date.now());
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
for (const [id, y, h] of [['top', 50, 260], ['middle', 250, 260], ['tall', 40, 900]]) {
  fs.writeFileSync(path.join(dataDir, 'projects', `${id}.json`), JSON.stringify({ version: 2, name: id, seq: 2,
    nodes: [{ id: 't1', type: 'text', title: '文本', x: 250, y, w: 640, h, value: '文本正文\n'.repeat(15) }], links: [], groups: [], view: { x: 0, y: 0, k: 1 } }));
}
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
try {
  chrome = await launchChrome({ port: await freePort(), profile, headless: true });
  page = await newPage(chrome.port);
  await page.goto(server.base);
  for (const id of ['top', 'middle', 'tall']) {
    await page.evaluate(`localStorage.setItem('infisheet-project', '${id}'); location.hash='#canvas'; location.reload()`);
    await page.waitFor(`document.querySelector('#projectName').value === '${id}' && !!document.querySelector('.node.text')`, 10000);
    await page.click('.node.text .node-title');
    const r = await page.evaluate(`(() => {
      const rect = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
      return { node: rect('.node.text'), bar: rect('#textTools'), header: rect('#topBar'), height: innerHeight };
    })()`);
    assert.ok(Math.abs(r.node.top - r.bar.bottom - 8) < 1, `${id}: 工具条始终固定在节点上方 8px`);
  }
  assert.deepEqual(page.errors.filter((error) => error.kind === 'exception'), []);
  console.log('text toolbar: stays 8px above top-edge, normal and tall nodes');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop(); rmDir(dataDir);
  if (path.resolve(profile).startsWith(path.resolve(TMP) + path.sep)) rmDir(profile);
}
