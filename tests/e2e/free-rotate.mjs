import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { freePort, TMP } from './lib/server.mjs';

const source = fs.readFileSync(new URL('../../static/app.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../../static/style.css', import.meta.url), 'utf8');
const start = source.indexOf('  function canvasOf(');
const end = source.indexOf('  // 编辑产物（旋转 / 调色 / 裁剪）先落盘', start);
const profile = path.join(TMP, `free-rotate-${Date.now()}`);
let chrome;
try {
  chrome = await launchChrome({ port: await freePort(), profile });
  const page = await newPage(chrome.port);
  await page.evaluate(`document.head.innerHTML = '<style>' + ${JSON.stringify(css)} + '</style>';`);
  await page.evaluate(`${source.slice(start, end)}
    var applied = [];
    var applyRotate = async (node, angle, flip) => { applied.push({ angle, flip }); };
    var loadImageEl = src => new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = reject; im.src = src; });
    var original = { dataURL: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="red"/></svg>') };
    (async () => { await openRotateMenu(original); })();
  `);
  const sizes = await page.evaluate(`(() => {
    const im = document.querySelector('.rotate-frame img');
    return [0, 90, 180, 45, -90].map(angle => { const cv = rotateCanvas(im, angle); return [cv.width, cv.height]; });
  })()`);
  assert.deepEqual(sizes, [[80, 40], [40, 80], [80, 40], [85, 85], [40, 80]]);
  assert.equal(await page.evaluate(`rotateCanvas(document.querySelector('.rotate-frame img'), 45).getContext('2d').getImageData(0, 0, 1, 1).data[3]`), 0, 'expanded corners stay transparent');
  for (const corner of ['nw', 'ne', 'sw', 'se']) {
    await page.evaluate('document.querySelector("[data-reset]").click()');
    const point = await page.evaluate(`(() => {
      const stage = document.querySelector('.rotate-stage').getBoundingClientRect();
      const handle = document.querySelector('.rotate-corner.${corner}').getBoundingClientRect();
      return { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2, cx: stage.x + stage.width / 2, cy: stage.y + stage.height / 2 };
    })()`);
    const target = { x: point.cx - (point.y - point.cy), y: point.cy + (point.x - point.cx) };
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...target, button: 'left', buttons: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...target, button: 'left', clickCount: 1 });
    assert.equal(await page.evaluate('document.querySelector(".rotate-options input").valueAsNumber'), 90, corner);
  }
  await page.evaluate('document.querySelector("[data-flip=h]").click()');
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await page.waitFor('!document.querySelector(".rotate-editor")');
  assert.deepEqual(await page.evaluate('applied'), [{ angle: 90, flip: 'h' }]);
  await page.evaluate('openRotateMenu(original)');
  for (const width of [320, 768, 1440]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    assert.equal(await page.evaluate('document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth'), true);
  }
  await page.screenshot(path.join(TMP, 'free-rotate.png'));
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.waitFor('!document.querySelector(".rotate-editor")');
  assert.equal(await page.evaluate('applied.length'), 1, 'Escape creates no output');
  assert.deepEqual(page.errors, []);
  console.log('PASS free rotate: four corners, canvas bounds, transparency, flip, Enter, Escape, responsive layout');
} finally {
  await stopChrome(chrome);
  fs.rmSync(profile, { recursive: true, force: true });
}
