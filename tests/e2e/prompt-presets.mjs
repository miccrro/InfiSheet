import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir(), profile = path.join(TMP, 'prompt-presets-' + Date.now());
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
fs.writeFileSync(path.join(dataDir, 'canvas.json'), JSON.stringify({ version: 2, seq: 1,
  view: { x: 50, y: 50, k: 1 }, nodes: [{ id: 'i1', type: 'image', title: '空白节点',
    x: 100, y: 0, gen: { prompt: '原有提示词', extras: ['ref1'] } },
  { id: 'ref1', type: 'image', title: '参考图', x: 1200, y: 0, plain: true, dataURL: '/icon.svg' }], links: [], groups: [] }));
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
try {
  chrome = await launchChrome({ port: await freePort(), profile, headless: true });
  page = await newPage(chrome.port); await page.goto(server.base + '#canvas');
  await page.waitFor(`document.querySelector('.node .gen-preset')`);
  await page.click('.node .node-title');
  const open = async () => {
    await page.evaluate(`document.querySelector('.gen-preset').click()`);
    await page.waitFor(`document.querySelectorAll('.text-preset-pop .tpp-item').length >= 4`);
  };
  const apply = (name, replace = false) => page.evaluate(`(() => {
    const row = [...document.querySelectorAll('.tpp-item')].find(r => r.querySelector('.tpp-name').textContent === ${JSON.stringify(name)});
    ${replace ? "row.querySelector('.tpp-btn').click()" : 'row.click()'};
  })()`);
  const text = () => page.evaluate(`document.querySelector('.gen-prompt').textContent`);
  await open();
  assert.equal(await page.evaluate(`document.querySelectorAll('.tpp-del').length`), 0);
  assert.equal(await page.evaluate(`(() => {const r=document.querySelector('.text-preset-pop').getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight;})()`), true);
  await apply('角色三视图', true);
  assert.ok((await text()).includes('标准三视图')); assert.equal((await text()).includes('原有提示词'), false);
  assert.equal(await page.evaluate(`document.querySelectorAll('.gen-refs .gen-ref').length`), 1, '预设替换不能清除已选参考图');
  await page.evaluate(`(() => {
    const ed=document.querySelector('.gen-prompt');ed.textContent='前文后文';ed.dispatchEvent(new Event('input',{bubbles:true}));
    ed.focus();const r=document.createRange();r.setStart(ed.firstChild,2);r.collapse(true);
    const s=getSelection();s.removeAllRanges();s.addRange(r);
  })()`);
  await open(); await apply('局部修改');
  const inserted = await text();
  assert.ok(inserted.startsWith('前文仅将')); assert.ok(inserted.endsWith('后文'));
  await open();
  await page.evaluate(`window.prompt=()=> '我的常用修改';document.querySelector('.tpp-save').click()`);
  await page.waitFor(`[...document.querySelectorAll('.tpp-name')].some(e=>e.textContent==='我的常用修改')`);
  const saved = await (await fetch(server.base + 'api/prompts')).json();
  assert.equal(saved.items[0].text, inserted);
  await page.goto(server.base + '?presets=reload#canvas');
  await page.waitFor(`document.querySelector('.gen-preset')`); await page.click('.node-title');
  await open();
  await page.waitFor(`[...document.querySelectorAll('.tpp-name')].some(e=>e.textContent==='我的常用修改')`);
  await apply('我的常用修改', true); assert.equal(await text(), inserted);
  // 固定触发「打开时的旧读取晚于删除返回」，避免平台快慢掩盖列表竞争。
  await page.evaluate(`(() => {
    const original = window.fetch;
    window.fetch = async (url, init) => {
      const response = await original(url, init);
      if (String(url) !== '/api/prompts' || init?.method === 'POST') return response;
      const snapshot = await response.json();
      return new Promise(resolve => {
        window.releasePresetRead = () => resolve(new Response(JSON.stringify(snapshot),
          { headers: { 'Content-Type': 'application/json' } }));
      });
    };
  })()`);
  await open();
  await page.waitFor('window.releasePresetRead');
  await page.evaluate(`window.confirm=()=>true;document.querySelector('.tpp-del').click()`);
  await page.waitFor(`document.querySelectorAll('.tpp-item').length===4`);
  await page.evaluate('window.releasePresetRead()');
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(await page.evaluate(`document.querySelectorAll('.tpp-item').length`), 4,
    '删除后的旧读取不能把预设重新显示出来');
  assert.deepEqual((await (await fetch(server.base + 'api/prompts')).json()).items, []);
  assert.deepEqual(page.errors.filter(e => e.kind === 'exception'), []);
  console.log('PASS prompt presets: builtins, replace, caret insertion, custom save/reload/delete and bounded popup');
} finally {
  if (page) await page.close(); if (chrome) await stopChrome(chrome);
  await server.stop(); rmDir(dataDir); rmDir(profile);
}
