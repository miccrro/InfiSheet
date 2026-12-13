import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir();
const profile = path.join(TMP, 'smart-regions-' + Date.now());
const image = '/icon.svg';
const graph = {
  image: { class_type: 'LoadImage', inputs: { image: 'demo.png' } },
  box: { class_type: 'CreateBoundingBoxes', inputs: { width: 896, height: 1152, background: ['image', 0], editor_state: { __value__: [] } } },
  array: { class_type: 'ConvertArrayToString', inputs: { array: ['box', 2] } },
  seed: { class_type: 'CreateList', inputs: { 'inputs.input1': ['array', 0] } },
  loop: { class_type: 'StartLoop', inputs: { mode: 'For', initial_iteration_value: ['seed', 0], 'mode.max_iteration': 12 } },
  builder: { class_type: 'BuildJsonPromptIdeogram', inputs: { high_level_description: 'POSTER_DEMO', background: 'POSTER_DEMO', style: 'art_style', 'style.art_style': 'POSTER_DEMO', aesthetics: 'POSTER_DEMO', lighting: 'POSTER_DEMO', medium: 'graphic_design', color_palette: { __value__: ['#ff0000'] }, element: ['box', 2] } },
  format: { class_type: 'StringFormat', inputs: { f_string: '{description}', 'values.description': ['builder', 0] } },
  encode: { class_type: 'TextEncodeMingImageEdit', inputs: { prompt: ['format', 0], 'images.image_1': ['image', 0] } },
  latent: { class_type: 'EmptyLatentImage', inputs: { width: 400, height: 300, batch_size: 1 } },
};
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
fs.mkdirSync(path.join(dataDir, 'library'), { recursive: true });
fs.writeFileSync(path.join(dataDir, 'library', 'regions.json'), JSON.stringify({ name: 'regions', graph, category: 'img2img' }));
fs.writeFileSync(path.join(dataDir, 'library', 'regional-two.json'), JSON.stringify({
  name: 'regional-two', title: '另一个区域编辑', category: 'img2img',
  graph: { ...structuredClone(graph), chosen: { class_type: 'PrimitiveInt', inputs: { value: 987 } } },
}));
fs.writeFileSync(path.join(dataDir, 'library', 'ordinary.json'), JSON.stringify({
  name: 'ordinary', title: '普通图片编辑', category: 'img2img', graph: { image: graph.image, encode: graph.encode },
}));
fs.writeFileSync(path.join(dataDir, 'library', 'text-only.json'), JSON.stringify({
  name: 'text-only', title: '纯文字生成', category: 'txt2img', graph: { latent: graph.latent },
}));
fs.writeFileSync(path.join(dataDir, 'projects', 'smart-regions.json'), JSON.stringify({
  version: 2, name: '智能区域编辑验证', seq: 2, groups: [], links: [], view: { x: 0, y: 0, k: 1 },
  nodes: [{ id: 'i1', type: 'image', title: '原图', x: 100, y: 80, w: 400, dataURL: image,
    gen: { wf: 'lib:regions', extras: ['reference'], prompt: '保持原图的光线', smart: { w: 1024, h: 1024,
      strokes: [{ kind: 'rect', rect: [20, 30, 60, 80] }, { kind: 'arrow', from: [200, 400], to: [350, 500], size: 48 }],
      regionBoxes: [{ x: 20, y: 30, width: 60, height: 80, metadata: { type: 'obj', desc: '', text: '', palette: ['#123456'] } }],
    } } }, { id: 'reference', type: 'image', title: '人物参考', x: 1600, y: 80, plain: true,
      dataURL: image, uploaded: 'character-reference.png', w: 200 }],
}));
// 本地假服务只返回测试图片，不加载模型，也不提交真实任务。
const comfy = http.createServer((req, res) => {
  if (req.url.startsWith('/view')) {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(fs.readFileSync(path.resolve('tests/fixtures/icon-sample.png')));
  } else {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ system: { comfyui_version: 'test' }, queue_running: [], queue_pending: [] }));
  }
});
await new Promise(resolve => comfy.listen(0, '127.0.0.1', resolve));
const server = await startServer({ port: await freePort(), dataDir,
  extraArgs: ['--comfy', `http://127.0.0.1:${comfy.address().port}`] });
let chrome, page;
try {
  chrome = await launchChrome({ port: await freePort(), profile });
  page = await newPage(chrome.port);
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1584, height: 1200, deviceScaleFactor: 1, mobile: false });
  await page.goto(server.base);
  await page.evaluate(`localStorage.setItem('infisheet-project', 'smart-regions')`);
  await page.goto(server.base + '?smart=1#canvas');
  await page.waitFor(`document.querySelector('.node[data-id="i1"] .node-title')`);
  await page.click('.node[data-id="i1"] .node-title');
  await page.waitFor(`document.querySelector('.thumb.sm-region-mode .region-stage')`);
  await page.waitFor(`document.querySelector('.wfsel .gm-btn') && !document.querySelector('.wfsel .gm-btn').disabled`);
  await page.evaluate(`document.querySelector('.wfsel .gm-btn').click()`);
  const filtered = await page.evaluate('[...document.querySelectorAll(".popmenu button")].map(b => b.textContent.trim())');
  assert.ok(filtered.includes('regions'), JSON.stringify({ filtered, errors: page.errors }));
  assert.ok(filtered.includes('另一个区域编辑'));
  assert.equal(filtered.includes('普通图片编辑'), false);
  assert.equal(filtered.includes('纯文字生成'), false);
  await page.evaluate(`[...document.querySelectorAll('.popmenu button')].find(b => b.textContent.trim() === '另一个区域编辑').click()`);
  assert.equal(await page.evaluate('document.querySelectorAll(".sm-region-toggle").length'), 0);
  assert.equal(await page.evaluate('document.querySelectorAll(".sm-bar button").length'), 5);
  assert.equal(await page.evaluate('document.querySelectorAll(".sm-size, .sm-color, .sm-palette").length'), 0);
  assert.equal(await page.evaluate('document.querySelectorAll(".sm-region-fields summary, .sm-region-fields .region-palette").length'), 0);
  assert.equal(await page.evaluate('document.querySelectorAll(".sm-region-fields .region-thumbnail").length'), 1);
  const frameStyle = await page.evaluate(`(() => { const s = getComputedStyle(document.querySelector('.region-box.selected')); return { border: s.borderTopStyle, width: s.borderTopWidth, outline: s.outlineStyle, shadow: s.boxShadow }; })()`);
  assert.deepEqual(frameStyle, { border: 'dotted', width: '1px', outline: 'none', shadow: 'none' });
  assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".thumb .region-stage")).backgroundColor'), 'rgba(0, 0, 0, 0)');
  assert.equal(await page.evaluate('document.querySelector(".sm-tools [data-tool=mark]").getAttribute("aria-pressed")'), 'true');
  assert.equal(await page.evaluate('document.querySelectorAll("#slotSheet").length'), 0);
  assert.equal(await page.evaluate('document.querySelectorAll(".thumb .region-box").length'), 1);
  assert.equal(await page.evaluate('document.querySelector(".sm-region-fields").closest(".gen-panel") !== null'), true);
  assert.equal(await page.evaluate('document.querySelectorAll(".thumb .region-editor").length'), 0);
  assert.equal(await page.evaluate('document.querySelectorAll(".sm-region-fields select[aria-label=选择区域]").length'), 0);
  const drag = async (x, y, dx, dy) => {
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + dx, y: y + dy, button: 'left', buttons: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y: y + dy, button: 'left', clickCount: 1 });
  };
  const pressDelete = async () => {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
  };
  const rect = await page.evaluate(`(() => { const r = document.querySelector('.region-stage').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  const setBottom = (value) => page.evaluate(`(() => { const input = document.querySelector('.gen-prompt'); input.textContent = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await page.click('.gen-prompt');
  assert.equal(await page.evaluate('document.activeElement.classList.contains("gen-prompt")'), true);
  await setBottom('保留原有形状');
  // 越过图片右下边缘时只限制位置，不能把框裁成一条线；也要能拖回来。
  const firstBox = await page.evaluate(`(() => { const r = document.querySelector('.region-box').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  await drag(firstBox.x + firstBox.w / 2, firstBox.y + firstBox.h / 2, rect.w * 1.5, rect.h * 1.3);
  await page.waitFor(`document.querySelector('#saveState').textContent === '已保存'`);
  const edgeState = (await (await fetch(server.base + 'api/projects/smart-regions')).json()).canvas.nodes[0].gen.smart.regionBoxes[0];
  assert.deepEqual([edgeState.x, edgeState.y, edgeState.width, edgeState.height], [964, 944, 60, 80]);
  const atEdge = await page.evaluate(`(() => { const r = document.querySelector('.region-box').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  await drag(atEdge.x + atEdge.w / 2, atEdge.y + atEdge.h / 2, -rect.w * 1.5, -rect.h * 1.3);
  const atStart = await page.evaluate(`(() => { const r = document.querySelector('.region-box').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  await drag(atStart.x + atStart.w / 2, atStart.y + atStart.h / 2, rect.w * 20 / 1024, rect.h * 30 / 1024);
  await drag(rect.x + rect.w * 0.55, rect.y + rect.h * 0.55, rect.w * 0.35, rect.h * 0.35);
  await page.waitFor(`document.querySelectorAll('.thumb .region-box').length === 2`);
  await setBottom('蓝色陶瓷花瓶');
  const frameColors = await page.evaluate('[...document.querySelectorAll(".region-box")].map(el => getComputedStyle(el).borderTopColor)');
  assert.notEqual(frameColors[0], frameColors[1], '新增区域自动使用不同虚线颜色');
  await page.moveTo(10, 10);
  await page.waitFor(`getComputedStyle(document.querySelector('.region-box.selected .region-close')).opacity === '0'`);
  assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".region-box.selected .region-close")).opacity'), '0');
  const hover = await page.evaluate(`(() => { const r = document.querySelector('.region-box.selected').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await page.moveTo(hover.x, hover.y);
  await page.waitFor(`getComputedStyle(document.querySelector('.region-box.selected .region-close')).opacity === '1'`);
  assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".region-box.selected .region-close")).opacity'), '1');
  await page.waitFor(`document.querySelector('#saveState').textContent === '已保存'`);
  let saved = (await (await fetch(server.base + 'api/projects/smart-regions')).json()).canvas;
  assert.equal(saved.nodes[0].gen.smart.regionBoxes.length, 2);
  assert.equal(saved.nodes[0].gen.smart.regionBoxes[1].metadata.desc, '蓝色陶瓷花瓶');
  assert.equal(saved.nodes[0].gen.smart.regionBoxes[0].metadata.palette[0], '#123456');
  await page.click('.region-thumbnail[aria-label="编辑区域 1 的提示词"]');
  assert.equal(await page.evaluate('document.querySelector(".gen-prompt").textContent'), '保留原有形状');
  await page.evaluate(`document.querySelector('.node[data-id="i1"] .gen-preset').click()`);
  await page.waitFor(`document.querySelector('.text-preset-pop .tpp-item')`);
  await page.evaluate(`(() => {
    const row=[...document.querySelectorAll('.tpp-item')].find(r=>r.querySelector('.tpp-name').textContent==='局部修改');
    row.querySelector('.tpp-btn').click();
  })()`);
  assert.ok((await page.evaluate('document.querySelector(".gen-prompt").textContent')).includes('仅将'));
  await setBottom('保留原有形状');
  await page.click('.region-thumbnail[aria-label="编辑区域 2 的提示词"]');
  assert.equal(await page.evaluate('document.querySelector(".gen-prompt").textContent'), '蓝色陶瓷花瓶');
  await page.evaluate(`[...document.querySelectorAll('.gen-panel button')].find(b => b.title === '清空下面的提示词').click()`);
  assert.equal(await page.evaluate('document.querySelector(".gen-prompt").textContent'), '');
  await setBottom('蓝色陶瓷花瓶');
  await page.waitFor(`document.querySelector('#saveState').textContent === '已保存'`);
  saved = (await (await fetch(server.base + 'api/projects/smart-regions')).json()).canvas;
  assert.equal(saved.nodes[0].gen.prompt, '保持原图的光线');
  // 刷新后直接恢复区域和描述，旧草稿的辅助标记仍能读取。
  await page.goto(server.base + '?smart=2#canvas');
  await page.waitFor(`document.querySelector('.node[data-id="i1"] .node-title')`);
  await page.click('.node[data-id="i1"] .node-title');
  await page.waitFor(`document.querySelectorAll('.thumb .region-box').length === 2`);
  assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".region-box")].map(el => getComputedStyle(el).borderTopColor)'), frameColors, '刷新后保留每个框的颜色');
  assert.equal(await page.evaluate('document.querySelector(".gen-prompt").textContent'), '蓝色陶瓷花瓶');
  assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".sm-cv")).pointerEvents'), 'none');
  await page.waitFor(`document.querySelectorAll('.thumb .region-box').length === 2`);
  // 直接在图片上拖出第三个框，选中后可编辑并删除。
  await drag(rect.x + rect.w * 0.82, rect.y + rect.h * 0.1, rect.w * 0.12, rect.h * 0.15);
  await page.waitFor(`document.querySelectorAll('.thumb .region-box').length === 3`);
  await pressDelete();
  await page.waitFor(`document.querySelectorAll('.thumb .region-box').length === 2`);
  assert.equal(await page.evaluate('document.querySelectorAll(".node.image").length'), 2, 'Del 只能删除区域框，不能删除图片节点');
  await page.click('.sm-bar [data-act="undo"]');
  await page.waitFor(`document.querySelectorAll('.thumb .region-box').length === 3`);
  assert.equal(await page.evaluate('document.querySelector(".sm-bar [data-act=redo]").disabled'), false);
  await page.click('.sm-bar [data-act="redo"]');
  await page.waitFor(`document.querySelectorAll('.thumb .region-box').length === 2`);
  assert.equal(await page.evaluate('document.querySelector(".sm-bar [data-act=redo]").disabled'), true);
  await page.click('.sm-bar [data-act="undo"]');
  await page.waitFor(`document.querySelectorAll('.thumb .region-box').length === 3`);
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Z', code: 'KeyZ', modifiers: 10, windowsVirtualKeyCode: 90 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Z', code: 'KeyZ', modifiers: 10, windowsVirtualKeyCode: 90 });
  await page.waitFor(`document.querySelectorAll('.thumb .region-box').length === 2`);
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', code: 'KeyZ', modifiers: 2, windowsVirtualKeyCode: 90 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', modifiers: 2, windowsVirtualKeyCode: 90 });
  await page.waitFor(`document.querySelectorAll('.thumb .region-box').length === 3`);
  await page.click('.region-box[aria-label="区域 3"]');
  const closePoint = await page.evaluate(`(() => { const r = document.querySelector('.region-box.selected .region-close').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await page.moveTo(closePoint.x, closePoint.y);
  await page.click('.region-box.selected .region-close');
  await page.waitFor(`document.querySelectorAll('.thumb .region-box').length === 2`);
  await page.click('.gen-prompt');
  await page.evaluate(`(() => { const input = document.querySelector('.gen-prompt'); const range = document.createRange(); range.selectNodeContents(input); range.collapse(false); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); })()`);
  await pressDelete();
  assert.equal(await page.evaluate('document.querySelectorAll(".thumb .region-box").length'), 2, '输入文字时 Del 不删除区域框');
  await page.click('.sm-bar [data-act="clear"]');
  await page.waitFor(`document.querySelector('.sm-region-fields') && !document.querySelector('.thumb .region-box')`);
  await page.click('.wfsel .gm-btn');
  const strokesOnly = await page.evaluate('[...document.querySelectorAll(".popmenu button")].map(b => b.textContent.trim())');
  assert.ok(strokesOnly.includes('普通图片编辑'));
  assert.equal(strokesOnly.includes('纯文字生成'), false);
  assert.equal(strokesOnly.includes('另一个区域编辑'), false);
  await page.click('#saveState');
  await page.click('.sm-bar [data-act="undo"]');
  await page.waitFor(`document.querySelectorAll('.thumb .region-box').length === 2`);
  await page.screenshot(path.join(TMP, 'smart-regions.png'));
  await setBottom('按 @[人物参考] 修改蓝色陶瓷花瓶');
  // 任务成功前不新增节点，完成后才新增一个；失败或取消不新增。
  await page.evaluate(`(() => {
    const original = window.fetch;
    window.smartOutcome = 'running';
    const json = (data) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    window.fetch = async (url, init) => {
      const p = new URL(String(url), location.href).pathname;
      if (p === '/api/upload') {
        const file = init.body.get('image');
        if (file?.name.includes('-stitch-')) {
          window.stitchedBlob = file;
          return json({ ok: true, image: 'smart-stitched.png', type: 'input' });
        }
        return json({ ok: true, image: 'clean-source.png', type: 'input' });
      }
      if (p === '/api/analyze') return json({ ok: true, slots: [{ key: 'image.image', node: 'image', input: 'image', kind: 'image' }],
        autogrow: [{node:'encode',prefix:'images.',names:['image_1','image_2'],used:['image_1']}] });
      if (p === '/api/run') { window.submitted = JSON.parse(init.body).graph; return json({ ok: true, prompt_id: 'smart-test' }); }
      if (p === '/api/job') {
        if (window.smartOutcome === 'running') return json({ ok: true, status: 'running', progress: 50 });
        if (window.smartOutcome === 'error') return json({ ok: true, status: 'error', error: '测试生成失败' });
        return json({ ok: true, status: 'success', artifacts: [{ kind: 'image', filename: 'smart-result.png', subfolder: '', type: 'output' }] });
      }
      if (p === '/api/queue/cancel') return json({ ok: true });
      if (p === '/api/assets/lib') return json({ ok: true, saved: [] });
      return original(url, init);
    };
  })()`);
  await page.evaluate(`document.querySelector('.node[data-id="i1"] .gen-run').click()`);
  try { await page.waitFor('window.submitted'); }
  catch (err) { console.error(await page.evaluate('document.body.innerText.slice(-3500)')); throw err; }
  assert.equal(await page.evaluate('submitted.loop.inputs["mode.max_iteration"]'), 2);
  assert.equal(await page.evaluate('submitted.chosen.inputs.value'), 987, '必须使用用户选择的区域工作流');
  assert.equal(await page.evaluate('submitted.box.inputs.width'), 1024);
  assert.equal(await page.evaluate('submitted.box.inputs.height'), 1024);
  assert.equal(await page.evaluate('submitted.box.inputs.editor_state.__value__[1].metadata.desc'), '按 图2 修改蓝色陶瓷花瓶');
  assert.equal(await page.evaluate('submitted[submitted.encode.inputs["images.image_1"][0]].inputs.image'), 'clean-source.png');
  assert.equal(await page.evaluate('submitted[submitted.encode.inputs["images.image_2"][0]].inputs.image'), 'character-reference.png');
  assert.equal(await page.evaluate('submitted.box.inputs.editor_state.__value__[0].metadata.palette[0]'), '#123456');
  assert.equal(await page.evaluate('JSON.stringify(submitted.builder).includes("POSTER_DEMO")'), false);
  assert.equal(await page.evaluate('submitted.format.inputs.f_string'), '{description}');
  assert.equal(await page.evaluate('submitted.builder.inputs.high_level_description.includes("箭头指向")'), true);
  assert.equal(await page.evaluate('submitted.builder.inputs.high_level_description.includes("保持原图的光线")'), true);
  assert.equal(await page.evaluate('submitted.builder.inputs.high_level_description.includes("蓝色陶瓷花瓶")'), false);
  assert.equal(await page.evaluate('document.querySelectorAll(".node.image").length'), 2);
  await page.waitFor(`document.querySelector('.node[data-id="i1"] .gen-run')?.classList.contains('busy')`);
  assert.equal(await page.evaluate('document.querySelector(".node[data-id=i1] .thumb img").getAttribute("src")'), image);
  await page.evaluate(`window.smartOutcome = 'success'`);
  await page.waitFor(`document.querySelectorAll('.node.image').length === 3`);
  const resultId = await page.evaluate('document.querySelector(".node.image:not([data-id=i1]):not([data-id=reference])").dataset.id');
  await page.waitFor(`document.querySelector('.node[data-id="${resultId}"] .thumb img')?.getAttribute('src')?.includes('smart-stitched.png')`);
  const pixelDiff = await page.evaluate(`(async () => {
    const base = new Image(); base.src = '/icon.svg'; await base.decode();
    const stitched = await createImageBitmap(window.stitchedBlob);
    const a = document.createElement('canvas'), b = document.createElement('canvas');
    a.width = b.width = base.naturalWidth; a.height = b.height = base.naturalHeight;
    const ac = a.getContext('2d'), bc = b.getContext('2d');
    ac.drawImage(base, 0, 0); bc.drawImage(stitched, 0, 0);
    const before = ac.getImageData(0, 0, a.width, a.height).data;
    const after = bc.getImageData(0, 0, b.width, b.height).data;
    const boxes = submitted.box.inputs.editor_state.__value__;
    let outside = 0, inside = 0;
    for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      if (![0, 1, 2, 3].some(k => before[i+k] !== after[i+k])) continue;
      if (boxes.some(r => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)) inside++;
      else outside++;
    }
    stitched.close(); return { outside, inside };
  })()`);
  assert.equal(pixelDiff.outside, 0, '框外像素必须完全保留原图');
  assert.ok(pixelDiff.inside > 0, '模型结果必须进入框内');
  await page.waitFor(`!document.querySelector('.node[data-id="${resultId}"] .gen-run')?.classList.contains('busy')`);
  assert.equal(await page.evaluate('document.querySelectorAll(".node.image").length'), 3);
  assert.equal(await page.evaluate('document.querySelector(".node.image:not([data-id=i1]):not([data-id=reference])").dataset.id'), resultId);
  assert.equal(await page.evaluate('document.querySelector(".node[data-id=i1] .thumb img").getAttribute("src")'), image);
  await page.waitFor(`!document.querySelector('.node[data-id="i1"] .gen-run').classList.contains('busy')`);
  await page.waitFor(`document.querySelector('#saveState').textContent === '已保存'`);
  const completed = (await (await fetch(server.base + 'api/projects/smart-regions')).json()).canvas.nodes.find(n => n.id === 'i1');
  assert.equal(completed.gen.prompt, '保持原图的光线');
  assert.deepEqual(completed.gen.extras, ['reference']);
  assert.equal(completed.gen.smartDraft.regionBoxes[1].metadata.desc, '按 @[人物参考] 修改蓝色陶瓷花瓶');
  assert.equal(completed.gen.wf, 'lib:regional-two');
  const retry = async (outcome) => {
    await page.evaluate(`window.smartOutcome = ${JSON.stringify(outcome)}; window.submitted = null`);
    await page.click('.node[data-id="i1"] .node-title');
    await page.click('#imgTools [data-tool="smart"]');
    await page.waitFor(`document.querySelector('.node[data-id="i1"] .region-box')`);
    await page.evaluate(`document.querySelector('.node[data-id="i1"] .gen-run').click()`);
    await page.waitFor('window.submitted');
    assert.equal(await page.evaluate('document.querySelectorAll(".node.image").length'), 3);
  };
  await retry('error');
  await page.waitFor(`!document.querySelector('.node[data-id="i1"] .gen-run').classList.contains('busy')`);
  assert.equal(await page.evaluate('document.querySelectorAll(".node.image").length'), 3);
  await retry('running');
  await page.evaluate(`document.querySelector('.node[data-id="i1"] .gen-run').click()`);
  await page.waitFor(`!document.querySelector('.node[data-id="i1"] .gen-run').classList.contains('busy')`);
  assert.equal(await page.evaluate('document.querySelectorAll(".node.image").length'), 3);
  assert.equal(await page.evaluate('document.querySelector(".node[data-id=i1] .thumb img").getAttribute("src")'), image);
  await page.click('.node[data-id="i1"] .wfsel .gm-btn');
  const normal = await page.evaluate('[...document.querySelectorAll(".popmenu button")].map(b => b.textContent.trim())');
  assert.ok(normal.includes('普通图片编辑'), '退出智能编辑后恢复普通工作流列表');
  assert.ok(normal.includes('纯文字生成'));
  // 大量区域仍限制在面板宽度内，自动滚到选中项，并允许滚回前面的缩略图。
  await page.evaluate(`(() => {
    const host = document.createElement('div'); host.className = 'sm-region-fields';
    host.style.cssText = 'position:fixed;left:0;top:0;width:320px'; document.body.append(host);
    const boxes = Array.from({length:24}, () => ({x:0,y:0,width:60,height:80,metadata:{desc:''}}));
    const editor = RegionConditions.editor({graph:{regions:{class_type:'CreateBoundingBoxes',inputs:{width:1024,height:1024,editor_state:boxes}}}},
      {node:'regions',key:'regions.editor_state'},()=>{},'/icon.svg',null,{selected:23,onSelect:()=>{}});
    editor.classList.add('sm-region-fields'); host.append(editor); window.thumbnailTestHost = host;
  })()`);
  await page.waitFor(`thumbnailTestHost.querySelector('.region-thumbnails').scrollLeft > 0`);
  assert.equal(await page.evaluate(`(() => {
    const list = thumbnailTestHost.querySelector('.region-thumbnails');
    const last = list.lastElementChild.getBoundingClientRect(), r = list.getBoundingClientRect();
    return list.clientWidth <= 320 && last.right <= r.right + 2 && last.left >= r.left - 2;
  })()`), true);
  await page.evaluate(`thumbnailTestHost.querySelector('.region-thumbnails').dispatchEvent(new WheelEvent('wheel',{deltaY:-10000,bubbles:true,cancelable:true}))`);
  assert.equal(await page.evaluate(`thumbnailTestHost.querySelector('.region-thumbnails').scrollLeft`), 0);
  await page.evaluate('thumbnailTestHost.remove()');
  assert.deepEqual(page.errors.filter(e => e.kind === 'exception'), []);
  console.log('PASS smart regions: inline image overlay, independent descriptions/colors, draft recovery, tool switching, clean source and dynamic loop submission');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop(); rmDir(dataDir); rmDir(profile);
  await new Promise(resolve => comfy.close(resolve));
}
