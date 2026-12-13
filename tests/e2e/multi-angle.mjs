import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { freePort, TMP } from './lib/server.mjs';

const source = fs.readFileSync(new URL('../../static/app.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../../static/style.css', import.meta.url), 'utf8');
const start = source.indexOf('  function buildMultiAngleGraph(');
const helperEnd = source.indexOf('  function openMultiAngle(n) {', start);
const build = vm.runInNewContext(`(${source.slice(start, helperEnd).trim()})`);
const fixture = {
  camera: { class_type: 'QwenMultiangleCameraNode', inputs: { horizontal_angle: 181, vertical_angle: 0, zoom: 3.2, image: ['image', 0] } },
  image: { class_type: 'LoadImage', inputs: { image: '' } },
  sampler: { class_type: 'KSampler', inputs: { seed: 1, positive: ['camera', 0] } },
};
const built = build(fixture, { horizontal: 315, vertical: 30, zoom: 0 }, 'reference.png', 42);
assert.equal(built.camera.inputs.horizontal_angle, 315);
assert.equal(built.camera.inputs.vertical_angle, 30);
assert.equal(built.camera.inputs.zoom, 10, 'near end maps to close-up');
assert.equal(build(fixture, { horizontal: 360, vertical: -30, zoom: 100 }, 'reference.png', 2).camera.inputs.zoom, 0);
assert.equal(built.image.inputs.image, 'reference.png');
assert.equal(built.sampler.inputs.seed, 42);
assert.equal(fixture.camera.inputs.horizontal_angle, 181, 'library graph stays unchanged');
assert.throws(() => build(fixture, { horizontal: 0, vertical: 61, zoom: 50 }, 'ref.png', 1), /超出范围/);
assert.throws(() => build({}, { horizontal: 0, vertical: 0, zoom: 50 }, 'ref.png', 1), /多角度/);
assert.throws(() => build(fixture, { horizontal: 0, vertical: 0, zoom: 50 }, '', 1), /参考图/);
const submitStart = source.indexOf('      const angleSeed = g.multiAngle');
const submitEnd = source.indexOf('      g.job.poll = pollPrompt(', submitStart);
const regionContext = { window: {} };
vm.runInNewContext(fs.readFileSync(new URL('../../static/regions.js', import.meta.url), 'utf8'), regionContext);
const submission = {
  window: regionContext.window,
  graph: fixture, a: { slots: [{ kind: 'seed', key: 'sampler.seed' }] },
  g: { multiAngle: { horizontal: 315, vertical: 30, zoom: 50 }, batch: 1, job: {}, wf: 'lib:228-2511多角度' },
  n: {}, use: [{ name: 'ref.png' }], picked: [{}], dims: { width: 768, height: 1024 }, prompt: '多角度', rawPrompt: '多角度',
  wfNow: { category: 'upscale' }, bake: null, cropRect: null, regionalMask: null, styleEntry: null,
  buildMultiAngleGraph: build, planSeed: () => ({ value: 42, fixed: false }),
  postJson: async () => ({ ok: true, prompt_id: 'accepted-job' }), canceled: () => false,
  queueSave: () => {}, patchJob: () => {}, refreshGenPanel: () => {}, resetProgress: () => {}, wfLabel: () => '多角度',
};
await vm.runInNewContext(`(async () => { let stage; ${source.slice(submitStart, submitEnd)}; g.pollStarted = true; })()`, submission);
assert.equal(submission.g.pid, 'accepted-job');
assert.equal(submission.g.pollStarted, true, 'accepted job reaches polling instead of failing in status rendering');
assert.equal(submission.g.seed, 42);
assert.match(submission.g.status, /排队中/);
assert.ok(!submission.g.status.includes('768×1024'), 'multi-angle status must not show unapplied dimensions');
const sizeStart = source.indexOf('          const actualSize = g.multiAngle');
const sizeEnd = source.indexOf('          const born = hadImage', sizeStart);
assert.ok(sizeStart > 0);
const sizeContext = {
  g: { multiAngle: { horizontal: 0 }, aspect: '1:1', size: '1k' },
  resultSizes: [{ w: 1392, h: 752 }], inheritSnap: {}, nearestAspect: () => '16:9',
};
vm.runInNewContext(source.slice(sizeStart, sizeEnd), sizeContext);
assert.equal(sizeContext.g.aspect, '16:9');
assert.equal(sizeContext.g.size, 'custom');
assert.equal(sizeContext.g.custom.w, 1392);
assert.equal(sizeContext.inheritSnap.custom.h, 752);
const end = source.indexOf('  // ================= 提示词节点的格式条', start);
assert.ok(start > 0 && end > start);
assert.ok(source.includes("if (kind === 'multiangle') { openMultiAngle(n); return; }"));
const profile = path.join(TMP, `multi-angle-${Date.now()}`);
let chrome;
try {
  chrome = await launchChrome({ port: await freePort(), profile });
  const page = await newPage(chrome.port);
  await page.evaluate(`document.head.innerHTML = '<style>' + ${JSON.stringify(css)} + '</style>'; document.body.style.background = '#1a1a1a';`);
  await page.evaluate(`${source.slice(start, end)}; openMultiAngle({dataURL: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="104"><rect width="80" height="104" fill="tan"/><circle cx="40" cy="45" r="25" fill="sienna"/></svg>')});`);
  assert.equal(await page.evaluate('document.querySelectorAll("[data-preset]").length'), 9);
  assert.equal(await page.evaluate('document.querySelector(".ma-footer button").disabled'), false);
  assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".ma-scene")).transformStyle'), 'preserve-3d');
  const nearWidth = await page.evaluate('document.querySelector(".ma-back").getBoundingClientRect().width');
  await page.evaluate('document.querySelector("[name=horizontal]").value = 180; document.querySelector("[name=horizontal]").dispatchEvent(new Event("input"))');
  const farWidth = await page.evaluate('document.querySelector(".ma-back").getBoundingClientRect().width');
  assert.ok(nearWidth > farWidth, 'camera becomes smaller on the far side');
  assert.equal(await page.evaluate('new DOMMatrix(getComputedStyle(document.querySelector(".ma-camera-arm")).transform).m33'), -1, 'camera turns toward the image from behind');
  await page.evaluate('document.querySelector("[name=zoom]").value = 100; document.querySelector("[name=zoom]").dispatchEvent(new Event("input"))');
  assert.equal(await page.evaluate('new DOMMatrix(getComputedStyle(document.querySelector(".ma-camera")).transform).m43'), 155, 'far zoom increases camera distance');
  await page.evaluate('document.querySelector("[data-reset]").click()');
  await page.evaluate('document.querySelector("[data-preset=\\"0\\"]").click()');
  assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".ma-slider input")].map(x => x.value)'), ['315', '30', '50']);
  await page.evaluate('document.querySelector("[name=horizontal]").value = 360; document.querySelector("[name=vertical]").value = 0; document.querySelector("[name=horizontal]").dispatchEvent(new Event("input"))');
  assert.equal(await page.evaluate('document.querySelector("[data-preset=\\"4\\"]").getAttribute("aria-pressed")'), 'true');
  await page.evaluate('document.querySelector("[data-reset]").click()');
  assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".ma-slider input")].map(x => x.value)'), ['0', '0', '50']);
  await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const camera = await page.evaluate(`(() => {
    const orbit = document.querySelector('.ma-orbit').getBoundingClientRect();
    return { x: orbit.x + orbit.width / 2, y: orbit.y + orbit.height / 2, scale: orbit.width / 360 };
  })()`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: camera.x, y: camera.y });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: camera.x, y: camera.y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: camera.x + 45 * camera.scale, y: camera.y - 20 * camera.scale, button: 'left', buttons: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: camera.x + 45 * camera.scale, y: camera.y - 20 * camera.scale, button: 'left', clickCount: 1 });
  assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".ma-slider input")].map(x => x.value)'), ['45', '20', '50'], 'camera drag updates angles');
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: camera.x + 70, y: camera.y + 70 });
  assert.equal(await page.evaluate('document.querySelector("[name=horizontal]").value'), '45', 'release stops dragging');
  await page.evaluate('document.querySelector("[data-reset]").click()');
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: camera.x, y: camera.y });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: camera.x, y: camera.y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: camera.x + 400, y: camera.y - 300, button: 'left', buttons: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: camera.x + 400, y: camera.y - 300, button: 'left', clickCount: 1 });
  assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".ma-slider input")].map(x => x.value)'), ['40', '60', '50'], 'drag outside preview wraps horizontal and clamps vertical');
  assert.equal(await page.evaluate('document.querySelector(".ma-camera").classList.contains("dragging")'), false);
  await page.evaluate('document.querySelector("[data-reset]").click()');
  for (const width of [320, 768, 1024, 1440]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    assert.equal(await page.evaluate('document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth'), true, `overflow at ${width}`);
  }
  await page.screenshot(path.join(TMP, 'multi-angle-desktop.png'));
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.waitFor('!document.querySelector(".multi-angle")');
  await page.evaluate(`
    var original = { id: 'source', title: '原图', x: 0, y: 0, dataURL: '', gen: {} };
    var created = [];
    var generated = [];
    var selected;
    var refreshWorkflows = async () => {};
    var pickWorkflowByHint = () => 'lib:228-2511多角度';
    var loadGraphById = async () => (${JSON.stringify(fixture)});
    var getNode = () => original;
    var nodeWidth = () => 300;
    var imageSizeOf = () => ({ w: 1600, h: 900 });
    var nearestAspect = () => '16:9';
    var addImageNode = (x, y, extra) => { const n = { id: 'result', ...extra }; created.push(n); return n; };
    var selectOnly = id => { selected = id; };
    var generateImage = async n => { generated.push(n.id); };
    openMultiAngle(original);
    document.querySelector('[data-preset="0"]').click();
    document.querySelector('[data-generate]').click();
    document.querySelector('[data-generate]').click();
  `);
  await page.waitFor('generated.length === 1');
  assert.deepEqual(await page.evaluate('created[0].gen.multiAngle'), { horizontal: 315, vertical: 30, zoom: 50 });
  assert.deepEqual(await page.evaluate('created[0].gen.extras'), ['source']);
  assert.equal(await page.evaluate('created[0].gen.aspect'), '16:9', 'initial frame follows reference rather than square default');
  assert.equal(await page.evaluate('created.length'), 1, 'double click creates one result');
  assert.equal(await page.evaluate('selected'), 'result');
  await page.evaluate(`pickWorkflowByHint = () => ''; openMultiAngle(original); document.querySelector('[data-generate]').click()`);
  await page.waitFor('document.querySelector(".ma-footer > span").textContent.includes("导入")');
  assert.equal(await page.evaluate('created.length'), 1, 'missing workflow creates no node');
  assert.equal(await page.evaluate('document.querySelector("[data-generate]").disabled'), false);
  await page.evaluate('document.querySelector("[data-close]").click()');
  assert.deepEqual(page.errors, []);
  console.log('PASS multi-angle: 3D, drag, presets, graph parameters, generation, missing workflow, responsive layout, Escape, console');
} finally {
  await stopChrome(chrome);
  fs.rmSync(profile, { recursive: true, force: true });
}
