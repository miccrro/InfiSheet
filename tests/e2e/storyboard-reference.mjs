import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir();
const id = 'storyboard-reference';
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
fs.writeFileSync(path.join(dataDir, 'projects', id + '.json'), JSON.stringify({ version: 2, name: '全局参考图测试', nodes: [], links: [], groups: [], seq: 1 }));
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==';
const file = path.join(dataDir, 'reference.png'); fs.writeFileSync(file, Buffer.from(png, 'base64'));
const server = await startServer({ port: await freePort(), dataDir });
const profile = path.join(TMP, 'storyboard-reference-' + Date.now());
let chrome, page;
try {
  chrome = await launchChrome({ port: await freePort(), profile, headless: true });
  page = await newPage(chrome.port);
  await page.goto(server.base);
  await page.evaluate(`localStorage.setItem('infisheet-project', '${id}'); location.hash = '#canvas'; location.reload()`);
  await page.waitFor(`document.querySelector('#projectName').value === '全局参考图测试'`, 10000);
  await page.evaluate(`document.querySelector('#storyboardEntry').click()`);
  await page.setFiles('.storyboard-global-file', [file]);
  await page.waitFor(`!document.querySelector('.storyboard-global-image').hidden`, 3000);
  await page.evaluate(`document.querySelector('[data-sb="add"]').click(); document.querySelector('[data-sb="add"]').click(); document.querySelector('[data-sb="close"]').click(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`);
  await page.waitFor(`document.getElementById('saveState').textContent === '已保存'`, 10000);
  const saved = await (await fetch(server.base + 'api/projects/' + id)).json();
  assert.match(saved.canvas.storyboardReference.dataURL, /^\/api\/edit-image/);
  assert.equal(saved.canvas.nodes.length, 0);
  await page.evaluate(`location.reload()`);
  await page.waitFor(`document.querySelector('#projectName').value === '全局参考图测试'`, 10000);
  await page.evaluate(`document.querySelector('#storyboardEntry').click()`);
  assert.equal(await page.evaluate(`document.querySelector('.storyboard-global-image').getAttribute('src')`), saved.canvas.storyboardReference.dataURL);
  await page.evaluate(`(() => {
    window.__refFetch = window.fetch; window.__refGraphs = []; window.__refAcceptImages = true;
    const graph = { '1': { class_type: 'LoadImage', inputs: { image: '' } }, '2': { class_type: 'CLIPTextEncode', inputs: { text: '' } }, '3': { class_type: 'SaveImage', inputs: { images: ['1', 0] } } };
    window.fetch = async (url, init) => {
      const pathname = new URL(String(url), location.href).pathname;
      let result;
      if (pathname === '/api/wf/resolve') result = { ok: true, graph };
      if (pathname === '/api/analyze') result = { ok: true, slots: [...(window.__refAcceptImages ? [{ key: '1.image', kind: 'image' }] : []), { key: '2.text', kind: 'text' }] };
      if (pathname === '/api/upload') result = { ok: true, image: init.body.get('image').name.includes('sbref') ? 'shared-reference.png' : 'shot-image.png', type: 'input' };
      if (pathname === '/api/run') { window.__refGraphs.push(JSON.parse(init.body).graph); result = { ok: true, prompt_id: 'shared-' + window.__refGraphs.length }; }
      if (pathname === '/api/job') result = { ok: true, status: 'done', artifacts: [{ kind: 'image', url: ${JSON.stringify(saved.canvas.storyboardReference.dataURL)}, filename: 'result.png' }] };
      if (pathname === '/api/view') return window.__refFetch(${JSON.stringify(saved.canvas.storyboardReference.dataURL)});
      return result ? new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } }) : window.__refFetch(url, init);
    };
  })()`);
  for (let i = 0; i < 2; i++) {
    await page.evaluate(`(() => { const prompt = document.querySelectorAll('.storyboard-shot textarea')[${i}]; prompt.value = '镜头 ${i} 使用共同角色'; prompt.dispatchEvent(new Event('input')); document.querySelectorAll('.storyboard-workflow')[${i}].click(); })()`);
    await page.evaluate(`[...document.querySelectorAll('.popmenu > button')].find((button) => button.textContent.includes('图像编辑')).click()`);
    await page.evaluate(`document.querySelectorAll('.storyboard-generate')[${i}].click()`);
    await page.waitFor(`document.querySelectorAll('.storyboard-status')[${i}].textContent.includes('完成')`, 10000);
  }
  const graphs = await page.evaluate(`window.__refGraphs`);
  assert.equal(graphs.length, 2);
  assert.equal(graphs[0]['1'].inputs.image, 'shared-reference.png');
  assert.equal(graphs[1]['1'].inputs.image, 'shared-reference.png');
  await page.evaluate(`document.querySelector('.storyboard-generate').click()`);
  await page.waitFor(`window.__refGraphs.length === 3 && document.querySelector('.storyboard-status').textContent.includes('完成')`, 10000);
  assert.equal(await page.evaluate(`window.__refGraphs[2]['1'].inputs.image`), 'shared-reference.png', '再次生成时仍优先使用全局参考图');
  await page.evaluate(`window.__refAcceptImages = false; document.querySelector('.storyboard-generate').click()`);
  await page.waitFor(`document.querySelector('.storyboard-status').textContent.includes('当前工作流没有图片输入')`, 5000);
  assert.equal(await page.evaluate(`window.__refGraphs.length`), 3, '不支持参考图时明确报错，不静默生成');
  assert.equal(await page.evaluate(`document.querySelectorAll('#nodes .node').length`), 0);
  await page.evaluate(`document.querySelector('[data-sb="reference-clear"]').click()`);
  assert.equal(await page.evaluate(`document.querySelector('.storyboard-global-image').hidden`), true);
  await page.evaluate(`document.querySelector('#storyboardPage').dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
  assert.equal(await page.evaluate(`document.querySelector('.storyboard-global-image').hidden`), false);
  assert.deepEqual(page.errors.filter((error) => error.kind === 'exception'), []);
  console.log('storyboard shared reference: upload, save/reload, two-shot graph binding, remove and undo passed');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  if (path.resolve(profile).startsWith(path.resolve(TMP) + path.sep)) rmDir(profile);
  await server.stop(); rmDir(dataDir);
}
