import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir();
const profile = path.join(TMP, 'regions-' + Date.now());
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
try {
  chrome = await launchChrome({ port: await freePort(), profile });
  page = await newPage(chrome.port);
  await page.goto(server.base);
  await page.waitFor('window.RegionConditions');
  await page.evaluate(`(() => {
    window.testNode = { values: {}, graph: {
      box: { class_type: 'CreateBoundingBoxes', inputs: { width: 896, height: 1152, editor_state: { __value__: [{ x: 10, y: 20, width: 300, height: 400, metadata: { type: 'obj', desc: '人物', text: '', palette: ['#ff0000'] } }] } } },
      array: { class_type: 'ConvertArrayToString', inputs: { array: ['box', 2] } },
      seed: { class_type: 'CreateList', inputs: { 'inputs.input1': ['array', 0] } },
      loop: { class_type: 'StartLoop', inputs: { mode: 'For', initial_iteration_value: ['seed', 0], 'mode.max_iteration': 12 } },
      aspect: { class_type: 'StartLoop', inputs: { mode: 'simple', 'mode.num_iterations': 20 } }
    } };
    window.testSlot = { node: 'box', key: 'box.editor_state' };
    const host = document.createElement('div'); host.id = 'region-test-host';
    host.style.cssText = 'position:fixed;inset:0;z-index:99999;overflow:auto;background:#222';
    host.append(RegionConditions.editor(testNode, testSlot, () => {})); document.body.append(host);
  })()`);
  const click = (label) => page.evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(label)}).click()`);
  await click('新增区域');
  assert.equal(await page.evaluate('testNode.graph.loop.inputs["mode.max_iteration"]'), 2);
  await page.evaluate(`(() => {
    const input = [...document.querySelectorAll('label')].find(l => l.firstChild.textContent === '区域描述').querySelector('textarea');
    input.value = '蓝色长裙'; input.dispatchEvent(new Event('change'));
  })()`);
  await click('添加颜色');
  await page.evaluate(`(() => { const c = document.querySelector('input[type=color]'); c.value = '#123456'; c.dispatchEvent(new Event('change')); })()`);
  assert.equal(await page.evaluate('testNode.values["box.editor_state"].__value__[1].metadata.desc'), '蓝色长裙');
  assert.equal(await page.evaluate('testNode.graph.box.inputs.editor_state.__value__[1].metadata.palette[0]'), '#123456');
  await click('删除区域');
  assert.equal(await page.evaluate('testNode.graph.loop.inputs["mode.max_iteration"]'), 1);
  assert.equal(await page.evaluate('testNode.graph.aspect.inputs["mode.num_iterations"]'), 20);
  // 真实指针事件验证移动和缩放，而非只改字段。
  const rect = await page.evaluate(`(() => { const r = document.querySelector('.region-box').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  const drag = async (x, y, dx, dy) => {
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + dx, y: y + dy, button: 'left', buttons: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y: y + dy, button: 'left', clickCount: 1 });
  };
  await drag(rect.x + 20, rect.y + 20, 30, 30);
  assert.ok(await page.evaluate('testNode.graph.box.inputs.editor_state.__value__[0].x > 10'));
  const handle = await page.evaluate(`(() => { const r = document.querySelector('.region-resize').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await drag(handle.x, handle.y, 30, 20);
  assert.ok(await page.evaluate('testNode.graph.box.inputs.editor_state.__value__[0].width > 300'));
  // 持久化后重建编辑器，区域与配色不能丢。
  await page.evaluate(`testNode = JSON.parse(JSON.stringify(testNode)); document.querySelector('#region-test-host').replaceChildren(RegionConditions.editor(testNode, testSlot, () => {}))`);
  assert.equal(await page.evaluate('document.querySelectorAll(".region-box").length'), 1);
  for (const width of [1440, 768, 320]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
    assert.ok(await page.evaluate('document.querySelector(".region-editor").getBoundingClientRect().width <= innerWidth'));
  }
  await click('删除区域');
  assert.equal(await page.evaluate('testNode.graph.loop.inputs["mode.max_iteration"]'), 0);
  await click('新增区域');
  const savedNode = await page.evaluate('testNode');
  fs.writeFileSync(path.join(dataDir, 'projects', 'regions.json'), JSON.stringify({
    version: 2, name: '区域编辑验证', seq: 2, groups: [], links: [], view: { x: 0, y: 0, k: 1 },
    nodes: [{ ...savedNode, id: 'n1', type: 'wf', title: '区域条件工作流', x: 200, y: 100, slots: [], outputs: [], nodeCount: 6 }],
  }));
  await page.evaluate(`localStorage.setItem('infisheet-project', 'regions')`);
  await page.goto(server.base);
  await page.waitFor(`document.querySelector('.wf-foot')`);
  await page.evaluate(`[...document.querySelectorAll('.wf-foot button')].find(b => b.textContent === '设置').click()`);
  await page.waitFor(`document.querySelector('#slotSheet .region-editor')`);
  assert.equal(await page.evaluate('document.querySelectorAll("#slotSheet .region-box").length'), 1);
  await page.screenshot(path.join(TMP, 'regions-editor.png'));
  // 普通生成面板不再提供独立区域入口；已有区域参数仍能保存和提交。
  const imageGraph = structuredClone(savedNode.graph);
  const regionState = structuredClone(imageGraph.box.inputs.editor_state);
  regionState.__value__.push({ x: 20, y: 30, width: 100, height: 100, metadata: { type: 'obj', desc: '保存到图片节点', text: '', palette: [] } });
  imageGraph.builder = { class_type: 'BuildJsonPromptIdeogram', inputs: { high_level_description: '原始整体描述', element: ['box', 2] } };
  imageGraph.format = { class_type: 'StringFormat', inputs: { f_string: '{description}', 'values.description': ['builder', 0] } };
  fs.writeFileSync(path.join(dataDir, 'library', 'regions.json'), JSON.stringify({ name: 'regions', title: '区域条件编辑', graph: imageGraph }));
  fs.writeFileSync(path.join(dataDir, 'projects', 'regions-image.json'), JSON.stringify({
    version: 2, name: '图片区域编辑验证', seq: 2, groups: [], links: [], view: { x: 0, y: 0, k: 1 },
    nodes: [{ id: 'i1', type: 'image', title: '图片', x: 200, y: 100, gen: { wf: 'lib:regions', prompt: '', regionConditions: { 'lib:regions': { box: regionState } } } }],
  }));
  await page.evaluate(`localStorage.setItem('infisheet-project', 'regions-image')`);
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await page.goto(server.base + '?regions=1#canvas');
  await page.waitFor(`document.querySelector('.node[data-id="i1"] .node-title')`);
  await page.click('.node[data-id="i1"] .node-title');
  await page.waitFor(`document.querySelector('.gen-panel')`);
  assert.equal(await page.evaluate('document.querySelectorAll(".gen-regions").length'), 0);
  await page.screenshot(path.join(TMP, 'regions-image-entry.png'));
  await page.waitFor(`document.getElementById('saveState').textContent === '已保存'`);
  const savedImage = (await (await fetch(server.base + 'api/projects/regions-image')).json()).canvas.nodes[0];
  assert.equal(savedImage.gen.regionConditions['lib:regions'].box.__value__[1].metadata.desc, '保存到图片节点');
  await page.goto(server.base + '?regions=2#canvas');
  await page.waitFor(`document.querySelector('.node[data-id="i1"] .node-title')`);
  await page.click('.node[data-id="i1"] .node-title');
  await page.waitFor(`document.querySelector('.gen-panel')`);
  assert.equal(await page.evaluate('document.querySelectorAll(".gen-regions").length'), 0);
  // 截住提交请求，不启动真正的 ComfyUI 任务。
  await page.evaluate(`(() => {
    const original = window.fetch;
    window.fetch = async (url, init) => {
      const pathname = new URL(String(url), location.href).pathname;
      const json = (data) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
      if (pathname === '/api/analyze') return json({ ok: true, slots: [
        { key: 'format.f_string', node: 'format', input: 'f_string', kind: 'text', value: '{description}' },
        { key: 'builder.high_level_description', node: 'builder', input: 'high_level_description', kind: 'text', value: '原始整体描述' },
        { key: 'box.width', node: 'box', input: 'width', class_type: 'CreateBoundingBoxes', kind: 'number' }
      ], autogrow: [] });
      if (pathname === '/api/run') { window.submittedRegionGraph = JSON.parse(init.body).graph; return json({ ok: false, error: '测试已拦截，不出图' }); }
      return original(url, init);
    };
  })()`);
  await page.click('.gen-run');
  await page.waitFor('window.submittedRegionGraph');
  assert.equal(await page.evaluate('submittedRegionGraph.loop.inputs["mode.max_iteration"]'), 2);
  assert.equal(await page.evaluate('submittedRegionGraph.builder.inputs.high_level_description'), '原始整体描述');
  assert.equal(await page.evaluate('submittedRegionGraph.format.inputs.f_string'), '{description}');
  assert.equal(await page.evaluate('submittedRegionGraph.box.inputs.width'), 896);
  assert.equal(await page.evaluate('submittedRegionGraph.box.inputs.editor_state.__value__[1].metadata.desc'), '保存到图片节点');
  await page.waitFor(`!document.querySelector('.gen-run').classList.contains('busy')`);
  await page.evaluate(`(() => { window.submittedRegionGraph = null; const prompt = document.querySelector('.gen-prompt'); prompt.textContent = '新的整体描述'; prompt.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await page.click('.gen-run');
  await page.waitFor('window.submittedRegionGraph');
  assert.equal(await page.evaluate('submittedRegionGraph.builder.inputs.high_level_description'), '新的整体描述');
  assert.equal(await page.evaluate('submittedRegionGraph.format.inputs.f_string'), '{description}');
  assert.deepEqual(page.errors.filter(e => e.kind === 'exception'), []);
  console.log('PASS regions: add/delete, description, palette, persistence, loop isolation, empty and responsive states');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop(); rmDir(dataDir); rmDir(profile);
}
