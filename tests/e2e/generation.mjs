#!/usr/bin/env node
/** Generation modes share one node and survive a save/reload. */
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir();
const projectId = 'generation-test';
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIQAAACECAIAAADeJhTwAAABR0lEQVR4nO3RQQ0AIBDAsAP/nuGJBPZoFSzZOkPF/h3AY0aIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGSFmhJgRYkaIGdNxAVH7AgfQaOs8AAAAAElFTkSuQmCC';
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
// 扩写测试用：库里放一份名字带「扩写」的工作流，前端会自动挑它（设置里没指定时）
fs.mkdirSync(path.join(dataDir, 'library'), { recursive: true });
fs.writeFileSync(path.join(dataDir, 'library', '测试扩写.json'), JSON.stringify({
  name: '测试扩写', title: '测试扩写', saved_at: '2026-11-30 00:00:00', original_format: 'api',
  graph: { 1: { class_type: 'TextNode', inputs: { text: '' } } },
}));
const canvas = {
  version: 2, mediaDisplayScale: 0.7, name: '生成模式测试', rev: 0, seq: 2, groups: [], links: [],
  view: { x: 80, y: 80, k: 1 },
  nodes: [{ id: 'i1', type: 'image', title: '图片', x: 400, y: 100,
    w: 620, h: 620, plain: false, dataURL: png, gen: { prompt: '图片草稿', wf: '', aspect: '1:1', style: { cat: 'anime', i: 0, cn: '测试风格' } } }],
};
fs.writeFileSync(path.join(dataDir, 'projects', `${projectId}.json`), JSON.stringify(canvas));
fs.writeFileSync(path.join(dataDir, 'projects', 'generation-empty.json'), JSON.stringify({
  ...canvas, nodes: [{ ...canvas.nodes[0], x: 400, y: 100, w: 584, h: undefined, dataURL: null, gen: { prompt: '', wf: '' } }],
}));
const server = await startServer({ port: await freePort(), dataDir });
const profile = path.join(TMP, 'generation-chrome-' + Date.now());
let chrome = null;
let page = null;
try {
  chrome = await launchChrome({ port: await freePort(), profile, headless: true });
  page = await newPage(chrome.port);
  await page.setViewport(1600, 1200);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__imageHeights = [];
    new MutationObserver(() => {
      const frame = document.querySelector('#nodes .node[data-id="i1"] .thumb');
      if (frame?.querySelector('img')) window.__imageHeights.push(frame.getBoundingClientRect().height);
    }).observe(document, { childList: true, subtree: true });
  ` });

  await page.goto(server.base);
  await page.evaluate(`localStorage.setItem('infisheet-project', '${projectId}')`);
  await page.evaluate(`location.hash = '#canvas'; location.reload()`);
  await page.waitFor(`!!document.querySelector('#nodes .node[data-id="i1"]')`, 10000);
  const rightClick = await page.evaluate(`(() => {
    const blocked = (target) => {
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
      target.dispatchEvent(ev); return ev.defaultPrevented;
    };
    return { canvas: blocked(document.getElementById('stage')), image: blocked(document.querySelector('.thumb img')), prompt: blocked(document.querySelector('.gen-prompt')) };
  })()`);
  if (!rightClick.canvas || !rightClick.image || rightClick.prompt) {
    throw new Error('canvas native context menu must be blocked while preserving text editing: ' + JSON.stringify(rightClick));
  }
  const imageMenu = await page.evaluate(`[...document.querySelectorAll('#canvasContextMenu > button')].map((button) => button.textContent)`);
  if (!['放大查看', '下载图片', '复制节点', '收起生成面板', '删除节点'].every((label) => imageMenu.includes(label))) {
    throw new Error('image context actions missing: ' + JSON.stringify(imageMenu));
  }
  await page.evaluate(`[...document.querySelectorAll('#canvasContextMenu > button')].find((button) => button.textContent === '复制节点').click(); document.getElementById('stage').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 600, clientY: 400, button: 2 }))`);
  const blankMenu = await page.evaluate(`[...document.querySelectorAll('#canvasContextMenu > button')].map((button) => button.textContent)`);
  if (!['新增节点', '粘贴', '全选', '适应画布'].every((label) => blankMenu.includes(label))) {
    throw new Error('canvas context actions missing: ' + JSON.stringify(blankMenu));
  }
  await page.evaluate(`[...document.querySelectorAll('#canvasContextMenu > button')].find((button) => button.textContent === '粘贴').click()`);
  if (await page.evaluate(`document.querySelectorAll('#nodes .node').length`) !== 2) throw new Error('context paste did not create a copy');
  await page.evaluate(`document.querySelector('#nodes .node.selected .thumb').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })); [...document.querySelectorAll('#canvasContextMenu > button')].find((button) => button.textContent === '删除节点').click()`);
  if (await page.evaluate(`document.querySelectorAll('#nodes .node').length`) !== 1) throw new Error('context delete did not remove the copy');
  await page.evaluate(`document.querySelector('.n-genon').click()`);
  if (!await page.evaluate(`!document.querySelector('.node[data-id="i1"] .gen-panel') && document.querySelector('.n-genon').getAttribute('aria-expanded') === 'false'`)) {
    throw new Error('collapse must retain the toggle and hide the generator');
  }
  await page.evaluate(`document.querySelector('.n-genon').click()`);
  if (!await page.evaluate(`document.querySelector('.gen-prompt').textContent === '图片草稿' && document.querySelector('.n-genon').getAttribute('aria-expanded') === 'true'`)) {
    throw new Error('expansion must preserve the prompt and retain the toggle');
  }
  await page.waitFor(`Math.abs(document.querySelector('.thumb')?.getBoundingClientRect().width - 620) < 0.02
    && Math.abs(document.querySelector('.thumb')?.getBoundingClientRect().height - 620) < 0.02`);
  const initialHeights = await page.evaluate(`window.__imageHeights`);
  if (!initialHeights.length || initialHeights.some((height) => Math.abs(height - 620) >= 0.02)) {
    throw new Error('image rebuild must preserve known dimensions: ' + JSON.stringify(initialHeights));
  }
  const imageEdges = await page.evaluate(`(() => {
    const frame = document.querySelector('.thumb').getBoundingClientRect();
    const image = document.querySelector('.thumb > img').getBoundingClientRect();
    return ['left', 'top', 'right', 'bottom'].every((edge) => Math.abs(frame[edge] - image[edge]) < 0.1);
  })()`);
  if (!imageEdges) throw new Error('image must meet the frame on all four edges');
  await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`);
  await page.waitFor(`document.getElementById('saveState').textContent === '已保存'`, 10000);
  const scaledCanvas = await (await fetch(server.base + `api/projects/${projectId}`)).json();
  if (scaledCanvas.canvas.mediaDisplayScale !== 0.7) throw new Error('media display scale must be saved to prevent repeated shrinking');
  await page.evaluate(`location.reload()`);
  await page.waitFor(`Math.abs(document.querySelector('.thumb')?.getBoundingClientRect().width - 620) < 0.02`, 10000);
  await page.click('.node[data-id="i1"] .node-title');
  await page.waitFor(`document.querySelector('.generation-tabs')?.querySelectorAll('button[role="tab"]').length === 4`);
  await page.waitFor(`!!document.querySelector('.gen-ref-style')`);
  await page.moveTo(10, 100);
  const closeHidden = await page.evaluate(`getComputedStyle(document.querySelector('.gen-ref-style .gen-ref-x')).opacity === '0'`);
  if (!closeHidden) throw new Error('reference close button must be hidden by default');
  const hoverPoint = await page.evaluate(`(() => { const r = document.querySelector('.gen-ref-style').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await page.moveTo(hoverPoint.x, hoverPoint.y);
  await page.waitFor(`getComputedStyle(document.querySelector('.gen-ref-style .gen-ref-x')).opacity === '1'`);

  await page.moveTo(10, 100);
  await new Promise((resolve) => setTimeout(resolve, 160));
  const styleLayout = await page.evaluate(`(() => {
    const upload = document.querySelector('.gen-upload').getBoundingClientRect();
    const reference = document.querySelector('.gen-ref-style').getBoundingClientRect();
    const button = document.querySelector('.gen-bar .gen-style').getBoundingClientRect();
    const icon = document.querySelector('.gen-bar .gen-style .gs-ico svg');
    const image = document.querySelector('.gen-bar .gen-style img');
    const styleRadius = getComputedStyle(document.querySelector('.gen-ref-style')).borderRadius;
    const uploadRadius = getComputedStyle(document.querySelector('.gen-upload')).borderRadius;
    return { sameRow: Math.abs(upload.top - reference.top) < 2,
      fits: !!icon && !image && button.width > 0
        && upload.width === reference.width && upload.height === reference.height && styleRadius === uploadRadius };
  })()`);
  if (!styleLayout.sameRow || !styleLayout.fits) throw new Error(JSON.stringify(styleLayout));
  await page.screenshot(path.join(TMP, 'generation-style.png'));
  await page.moveTo(hoverPoint.x, hoverPoint.y);
  await new Promise((resolve) => setTimeout(resolve, 160));
  await page.click('.gen-ref-style .gen-ref-x');
  await page.waitFor(`!document.querySelector('.gen-ref-style') && !document.querySelector('.gen-style.has-thumb')`);
  await page.click('.generation-tabs button:nth-child(1)');
  await page.waitFor(`!!document.querySelector('.text-generator')`);
  const textFile = path.join(dataDir, 'upload.md');
  const uploadedText = '上传的文本\n第二行 <b>保留原文</b>';
  fs.writeFileSync(textFile, uploadedText);
  await page.setFiles('.text-file-picker', [textFile]);
  await page.waitFor(`document.querySelector('.text-generator .gen-prompt')?.textContent === ${JSON.stringify(uploadedText)}`);
  if (await page.evaluate(`!!document.querySelector('.text-generator .gen-prompt b')`)) {
    throw new Error('uploaded text must remain plain text');
  }

  await page.evaluate(`(() => {
    const prompt = document.querySelector('.gen-prompt');
    prompt.textContent = '文本草稿'; prompt.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await page.click('.generation-tabs button:nth-child(3)');
  await page.waitFor(`!!document.querySelector('.node.video[data-id="i1"]')`);
  await page.evaluate(`(() => {
    const prompt = document.querySelector('.gen-prompt');
    prompt.textContent = '视频草稿'; prompt.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await page.click('.generation-tabs button:nth-child(4)');
  await page.waitFor(`document.querySelector('.music-model')?.value === 'music'`);
  await page.evaluate(`(() => {
    const select = document.querySelector('.music-model');
    select.value = 'dialogue';
    select.dispatchEvent(new Event('change'));
  })()`);
  await page.waitFor(`!!document.querySelector('.music-fields textarea[aria-label="人物台词"]')`);
  await page.click('.generation-tabs button:nth-child(2)');
  await page.waitFor(`document.querySelector('.gen-prompt')?.textContent === '图片草稿'`);
  // 提示词扩写：结果替换提示词；进行中图标变 ×，再点一次取消。
  await page.evaluate(`(() => {
    window.__expandOrigFetch = window.fetch;
    window.__expandJobDone = true;
    window.fetch = async (url, init) => {
      const pathname = new URL(String(url), location.href).pathname;
      const json = (body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
      if (pathname === '/api/run') return json({ ok: true, prompt_id: 'expand-1' });
      if (pathname === '/api/job') {
        return json(window.__expandJobDone
          ? { ok: true, status: 'done', texts: [{ text: '扩写后的详细提示词' }] }
          : { ok: true, status: 'running' });
      }
      return window.__expandOrigFetch(url, init);
    };
  })()`);
  await page.waitFor(`!!document.querySelector('.gen-bar .gen-prompt-expand.icon-only')`);
  await page.click('.gen-prompt-expand');
  await page.waitFor(`document.querySelector('.gen-prompt')?.textContent === '扩写后的详细提示词'`, 10000);
  await page.evaluate(`window.__expandJobDone = false`);
  await page.click('.gen-prompt-expand');
  await page.waitFor(`document.querySelector('.gen-prompt-expand')?.classList.contains('busy')
    && document.querySelector('.gen-prompt-expand').title === '取消扩写'`, 3000);
  await page.click('.gen-prompt-expand');
  await page.waitFor(`!document.querySelector('.gen-prompt-expand').classList.contains('busy')`, 3000);
  await page.evaluate(`window.fetch = window.__expandOrigFetch`);
  await page.evaluate(`(() => { const p = document.querySelector('.gen-prompt'); p.textContent = '图片草稿'; p.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await page.click('.generation-tabs button:nth-child(3)');
  await page.waitFor(`document.querySelector('.gen-prompt')?.textContent === '视频草稿'`);
  const count = await page.evaluate(`document.querySelectorAll('#nodes .node').length`);
  if (count !== 1) throw new Error(`mode switch created extra nodes: ${count}`);
  await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`);
  await page.waitFor(`document.getElementById('saveState')?.textContent === '已保存'`, 10000);
  await page.evaluate(`location.reload()`);
  await page.waitFor(`!!document.querySelector('.node.video[data-id="i1"]')`, 10000);
  await page.click('.node[data-id="i1"] .video-frame');
  await page.click('.generation-tabs button:nth-child(2)');
  await page.waitFor(`document.querySelector('.gen-prompt')?.textContent === '图片草稿'`);
  await page.screenshot(path.join(TMP, 'generation-node.png'));
  await page.click('.generation-tabs button:nth-child(1)');
  await page.waitFor(`document.querySelector('.gen-prompt')?.textContent === '文本草稿'`);
  await page.evaluate(`localStorage.setItem('infisheet-project', 'generation-empty'); location.reload()`);
  await page.waitFor(`!!document.querySelector('.thumb.is-empty')`, 10000);
  const uploadClicks = await page.evaluate(`(() => {
    const original = HTMLInputElement.prototype.click;
    let opened = 0;
    HTMLInputElement.prototype.click = function () { if (this.type === 'file') opened++; else original.call(this); };
    try {
      const add = document.querySelector('.generation-add');
      add.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }));
      const single = opened;
      add.dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true }));
      add.dispatchEvent(new MouseEvent('dblclick', { detail: 2, bubbles: true }));
      const double = opened;
      add.click();
      return { single, double, keyboard: opened };
    } finally { HTMLInputElement.prototype.click = original; }
  })()`);
  if (uploadClicks.single !== 0 || uploadClicks.double !== 1 || uploadClicks.keyboard !== 2) {
    throw new Error('empty-node upload must require double click and retain keyboard activation: ' + JSON.stringify(uploadClicks));
  }
  await page.click('.node[data-id="i1"] .node-title');
  await page.screenshot(path.join(TMP, 'generation-framework.png'));
  const layout = await page.evaluate(`(() => {
    const preview = document.querySelector('.thumb').getBoundingClientRect();
    const panel = document.querySelector('.unified-generator').getBoundingClientRect();
    const hasTopUpload = !!document.querySelector('.generation-upload');
    return { ratio: preview.width / preview.height, gap: panel.top - preview.bottom, hasTopUpload, hasPanelUpload: !!document.querySelector('.generation-editor .gen-upload') };
  })()`);
  if (Math.abs(layout.ratio - 16/9) > 0.03 || layout.gap < 10 || layout.hasTopUpload || !layout.hasPanelUpload) {
    throw new Error(JSON.stringify(layout));
  }
  const geometry = [];
  for (const index of [2, 3, 1]) {
    await page.click(`.generation-tabs button:nth-child(${index})`);
    geometry.push(await page.evaluate(`(() => {
      const node = document.querySelector('#nodes .node.selected');
      const preview = node.querySelector('.thumb, .video-frame, .node-body > .text-body');
      const panel = node.querySelector('.unified-generator');
      const editor = panel.querySelector('.generation-editor');
      const send = panel.querySelector('.gen-run, .gen-send');
      const rect = (el) => { const r = el.getBoundingClientRect(); return [r.width, r.height]; };
      const style = getComputedStyle(preview);
      return { preview: rect(preview), panel: rect(panel), editor: rect(editor), send: rect(send),
        radius: style.borderRadius, border: style.border, panelRadius: getComputedStyle(panel).borderRadius,
        sendRadius: getComputedStyle(send).borderRadius,
        promptHeight: panel.querySelector('.gen-prompt').clientHeight,
        promptTop: panel.querySelector('.gen-prompt').getBoundingClientRect().top - editor.getBoundingClientRect().top,
        footerTop: panel.querySelector('.gen-bar').getBoundingClientRect().top - editor.getBoundingClientRect().top };
    })()`));
  }
  for (const index of [1, 2, 3]) {
    await page.click(`.generation-tabs button:nth-child(${index})`);
    const textSizing = await page.evaluate(`(() => {
      const prompt = document.querySelector('#nodes .node.selected .gen-prompt');
      return [1, 8, 9].map((lines) => {
        prompt.textContent = Array(lines).fill('一行文案').join('\\n');
        prompt.dispatchEvent(new Event('input', { bubbles: true }));
        return { height: prompt.clientHeight, scrolls: prompt.scrollHeight > prompt.clientHeight + 1 };
      });
    })()`);
    if (textSizing[0].height >= textSizing[1].height || textSizing[0].scrolls || textSizing[1].scrolls
      || textSizing[1].height !== textSizing[2].height || !textSizing[2].scrolls) {
      throw new Error('prompt must grow until eight lines: ' + JSON.stringify(textSizing));
    }
  }
  if (geometry.some((g) => g.preview[0] !== 620 || g.preview[1] !== 348.75
    || g.panel[0] !== 660 || g.promptHeight !== 58 || g.radius !== '16px'
    || g.panelRadius !== '16px' || g.send[0] !== 32 || g.send[1] !== 32 || g.sendRadius !== '50%'
    || g.border !== geometry[0].border || JSON.stringify(g.editor) !== JSON.stringify(geometry[0].editor)
    || g.panel[1] !== geometry[0].panel[1] || g.promptTop !== geometry[0].promptTop || g.footerTop !== geometry[0].footerTop)) {
    throw new Error('generation geometry differs: ' + JSON.stringify(geometry));
  }
  await page.evaluate(`document.getElementById('stage').dispatchEvent(new MouseEvent('dblclick', {
    clientX: 180, clientY: 180, bubbles: true,
  }))`);
  await page.waitFor(`!document.getElementById('addMenu').classList.contains('hidden')`);
  const entries = await page.evaluate(`[...document.querySelectorAll('#addMenu .am-label')].map((el) => el.textContent)`);
  if (!entries.includes('空白节点') || ['图片', '视频', '图片输出', '打开工作流…', '从 JSON 导入…'].some((label) => entries.includes(label))) {
    throw new Error(JSON.stringify(entries));
  }
  await page.evaluate(`[...document.querySelectorAll('#addMenu .am-item')].find((el) => el.textContent === '空白节点').click()`);
  await page.waitFor(`document.querySelectorAll('#nodes .node').length === 2`);
  const blank = await page.evaluate(`(() => {
    const node = document.querySelector('#nodes .node.selected');
    return node?.querySelector('.n-name')?.textContent === '空白节点'
      && !!node.querySelector('.thumb.is-empty')
      && node.querySelectorAll('.generation-tabs [role="tab"]').length === 4;
  })()`);
  if (!blank) throw new Error('blank node must open the shared generation panel');
  // Real video metadata must win over the selected output aspect ratio.
  const videoURL = await page.evaluate(`(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 480;
    canvas.getContext('2d').fillRect(0, 0, 320, 480);
    const stream = canvas.captureStream(10);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const chunks = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const done = new Promise((resolve) => { recorder.onstop = () => {
      const reader = new FileReader(); reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(new Blob(chunks, { type: 'video/webm' }));
    }; });
    recorder.start(); await new Promise((resolve) => setTimeout(resolve, 250)); recorder.stop();
    const url = await done; stream.getTracks().forEach((track) => track.stop()); return url;
  })()`);
  fs.writeFileSync(path.join(dataDir, 'projects', 'generation-video.json'), JSON.stringify({
    ...canvas, nodes: [{ id: 'v1', type: 'video', title: '上传视频', x: 400, y: 40,
      gen: { prompt: '', aspectSet: true, aspect: '16:9' },
      artifacts: [{ kind: 'video', filename: 'portrait.webm', url: videoURL }] },
      { id: 't1', type: 'text', title: '输入文本', x: 50, y: 60, value: '连接的文本预览' },
      { id: 'ref1', type: 'image', title: '选择首帧', x: 30, y: 400, plain: true, dataURL: png }],
    links: [{ id: 'text-link', from: 't1', to: 'v1', toKey: 'in' },
      { id: 'image-text-link', from: 'ref1', to: 't1', toKey: 'in' }],
  }));
  await page.evaluate(`localStorage.setItem('infisheet-project', 'generation-video'); location.reload()`);
  await page.waitFor(`document.querySelector('video')?.videoWidth === 320`, 10000);
  await page.waitFor(`Math.abs(document.querySelector('.video-frame')?.getBoundingClientRect().width - 620 * 2 / 3) < 0.02
    && document.querySelector('.video-frame')?.getBoundingClientRect().height === 620`, 10000);
  await page.waitFor(`document.querySelector('.node[data-id="v1"] .n-dim')?.textContent === '320 × 480'`, 3000);
  const videoPromptBeforeToggle = await page.evaluate(`document.querySelector('.video-generator .gen-prompt').textContent`);
  await page.evaluate(`document.querySelector('.node[data-id="v1"] .n-genon').click()`);
  if (!await page.evaluate(`!document.querySelector('.node[data-id="v1"] .gen-panel') && document.querySelector('.node[data-id="v1"] .n-genon').getAttribute('aria-expanded') === 'false'`)) {
    throw new Error('video header must retain its toggle when the generator is collapsed');
  }
  await page.waitFor(`document.querySelector('.node[data-id="v1"] .n-dim')?.textContent === '320 × 480'`, 3000);
  await page.evaluate(`document.querySelector('.node[data-id="v1"] .n-genon').click()`);
  if (await page.evaluate(`document.querySelector('.video-generator .gen-prompt').textContent`) !== videoPromptBeforeToggle) {
    throw new Error('video generator must preserve prompt when re-expanded');
  }
  await page.click('.node[data-id="v1"] .node-title');
  await page.waitFor(`!!document.querySelector('.gen-ref.via-text')`);
  const inheritedPoint = await page.evaluate(`(() => { const r = document.querySelector('.gen-ref.via-text').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await page.moveTo(inheritedPoint.x, inheritedPoint.y);
  await new Promise((resolve) => setTimeout(resolve, 160));
  await page.click('.gen-ref.via-text .gen-ref-x');
  await page.waitFor(`!document.querySelector('.gen-ref.via-text') && !!document.querySelector('.gen-ref-text')`);
  await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`);
  await page.waitFor(`document.getElementById('saveState')?.textContent === '已保存'`, 10000);
  const ignoredSaved = await (await fetch(server.base + 'api/projects/generation-video')).json();
  if (!ignoredSaved.canvas.nodes.find((node) => node.id === 'v1').gen.ignoredTextRefs.includes('ref1')
    || ignoredSaved.canvas.links.length !== 2 || ignoredSaved.canvas.nodes.length !== 3) {
    throw new Error('removing inherited reference must preserve source nodes and upstream links');
  }
  await page.evaluate(`location.reload()`);
  await page.waitFor(`document.querySelector('video')?.videoWidth === 320`, 10000);
  await page.click('.node[data-id="v1"] .node-title');
  await page.waitFor(`!!document.querySelector('.gen-ref-text') && !document.querySelector('.gen-ref.via-text')`);

  await page.click('.video-generator .gen-material');
  await page.waitFor(`!!document.querySelector('.material-menu .material-item img')`);
  const materialSize = await page.evaluate(`(() => {
    const image = document.querySelector('.material-menu .material-item img').getBoundingClientRect();
    return image.width <= 38 && image.height <= 38;
  })()`);
  if (!materialSize) throw new Error('video material thumbnails must stay compact');
  await page.click('.material-menu .material-item');
  await page.waitFor(`!!document.querySelector('.video-reference img') && !document.querySelector('.material-menu')`);
  const selectedReference = await page.evaluate(`(() => {
    const card = document.querySelector('.gen-chips-main > .video-reference');
    const rect = card?.getBoundingClientRect();
    const upload = document.querySelector('.video-generator .gen-upload').getBoundingClientRect();
    const previous = document.querySelector('.video-generator .gen-ref-text').getBoundingClientRect();
    return rect && rect.width === 46 && rect.height === 46
      && rect.top === upload.top && rect.left >= previous.right
      && getComputedStyle(card).borderRadius === '8px';
  })()`);
  if (!selectedReference) throw new Error('selected video reference must join the shared material row');
  const referencePoint = await page.evaluate(`(() => { const r = document.querySelector('.video-reference').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await page.moveTo(referencePoint.x, referencePoint.y);
  await page.waitFor(`document.querySelector('.reference-hover-preview img')?.naturalWidth === 132`);
  const hoverPreview = await page.evaluate(`(() => {
    const preview = document.querySelector('.reference-hover-preview'); const r = preview.getBoundingClientRect();
    return r.width > 40 && r.width <= 250 && r.height <= 250 && r.left >= 0 && r.right <= innerWidth
      && r.top >= 0 && r.bottom <= innerHeight && getComputedStyle(preview).pointerEvents === 'none';
  })()`);
  if (!hoverPreview) throw new Error('hover preview must enlarge the image within the viewport');
  await page.moveTo(10, 100);
  await page.waitFor(`!document.querySelector('.reference-hover-preview')`);



  await page.waitFor(`!!document.querySelector('.gen-ref-text .gen-text-preview svg') && document.querySelector('.gen-ref-text')?.title.includes('连接的文本预览')`);
  await page.evaluate(`(() => {
    const source = document.querySelector('.node[data-id="t1"] .text-body');
    source.textContent = '修改后的文本'; source.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await page.waitFor(`document.querySelector('.gen-ref-text')?.title.includes('修改后的文本')`);
  const rowAlignment = await page.evaluate(`(() => {
    const panel = document.querySelector('.video-generator');
    const labels = ['.gen-upload > span', '.gen-material > span', '.gen-ref-text .gen-ref-tag']
      .map((selector) => panel.querySelector(selector).getBoundingClientRect().top);
    const icons = ['.gen-upload > .oi', '.gen-material > .oi', '.gen-ref-text .gen-text-preview > .oi']
      .map((selector) => panel.querySelector(selector).getBoundingClientRect().top);
    return { labels, icons };
  })()`);
  if (Math.max(...rowAlignment.labels) - Math.min(...rowAlignment.labels) >= 0.1
    || Math.max(...rowAlignment.icons) - Math.min(...rowAlignment.icons) >= 0.1) throw new Error(JSON.stringify(rowAlignment));

  for (const index of [3, 2, 1]) {
    await page.click(`.generation-tabs button:nth-child(${index})`);
    await page.waitFor(`!!document.querySelector('.gen-ref-text')`);
    const card = await page.evaluate(`(() => {
      const card = document.querySelector('.gen-ref-text'); const rect = card.getBoundingClientRect();
      return { width: rect.width, height: rect.height, radius: getComputedStyle(card).borderRadius,
        text: card.title, icon: !!card.querySelector('.gen-text-preview svg') };
    })()`);
    if (card.width !== 46 || card.height !== 46 || card.radius !== '8px' || !card.icon || !card.text.includes('修改后的文本')) {
      throw new Error('text reference geometry: ' + JSON.stringify(card));
    }
  }
  const textClosePoint = await page.evaluate(`(() => { const r = document.querySelector('.gen-ref-text').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await page.moveTo(textClosePoint.x, textClosePoint.y);
  await new Promise((resolve) => setTimeout(resolve, 160));
  await page.click('.gen-ref-text .gen-ref-x');
  await page.waitFor(`!document.querySelector('.gen-ref-text')`);
  if (!await page.evaluate(`!!document.querySelector('.node[data-id="t1"]')`)) throw new Error('disconnect removed the source');
  fs.writeFileSync(path.join(dataDir, 'projects', 'generation-drop.json'), JSON.stringify({
    ...canvas, nodes: [{ id: 'i1', type: 'image', title: '空白节点', x: 400, y: 40, gen: { prompt: '', wf: '' } }],
  }));
  await page.evaluate(`localStorage.setItem('infisheet-project', 'generation-drop'); location.reload()`);
  await page.waitFor(`!!document.querySelector('.thumb.is-empty')`, 10000);
  const dropVideo = async (onNode) => page.evaluate(`(async () => {
    const blob = await (await fetch(${JSON.stringify(videoURL)})).blob();
    const transfer = new DataTransfer(); transfer.items.add(new File([blob], '拖入视频.webm', { type: 'video/webm' }));
    const frame = document.querySelector('.thumb');
    const rect = frame?.getBoundingClientRect();
    document.getElementById('stage').dispatchEvent(new DragEvent('drop', {
      bubbles: true, cancelable: true, dataTransfer: transfer,
      clientX: ${onNode} ? rect.left + 20 : 120,
      clientY: ${onNode} ? rect.top + 20 : 300,
    }));
  })()`);
  await dropVideo(true);
  await page.waitFor(`document.querySelector('video')?.videoWidth === 320`, 10000);
  const uploaded = await page.evaluate(`(() => {
    const video = document.querySelector('video');
    const frame = document.querySelector('.video-frame').getBoundingClientRect();
    const media = video.getBoundingClientRect();
    return document.querySelectorAll('#nodes .node').length === 1
      && video.getAttribute('src').startsWith('/api/assets/file?path=')
      && ['left', 'top', 'right', 'bottom'].every((edge) => Math.abs(frame[edge] - media[edge]) < 0.1);
  })()`);
  if (!uploaded) throw new Error('dropping video must fill the blank node and meet all frame edges');
  await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))`);
  await page.waitFor(`document.getElementById('saveState')?.textContent === '已保存'`, 10000);
  await page.evaluate(`location.reload()`);
  await page.waitFor(`document.querySelector('video')?.videoWidth === 320`, 10000);
  await dropVideo(false);
  await page.waitFor(`document.querySelectorAll('#nodes .node.video').length === 2`, 10000);
  await page.waitFor(`[...document.querySelectorAll('#nodes video')].every((video) => video.videoWidth === 320)`, 10000);
  const portrait = await page.evaluate(`(() => {
    const image = document.createElement('canvas'); image.width = 1536; image.height = 2048;
    image.getContext('2d').fillRect(0, 0, image.width, image.height); return image.toDataURL('image/png');
  })()`);
  fs.writeFileSync(path.join(dataDir, 'projects', 'generation-sizing.json'), JSON.stringify({
    ...canvas, nodes: [
      { id: 'original', type: 'image', title: '原图', x: 30, y: 40, dataURL: portrait, gen: {} },
      { id: 'generated', type: 'image', title: '生成结果', x: 800, y: 40, dataURL: portrait, plain: true, w: 400 },
    ],
  }));
  await page.evaluate(`localStorage.setItem('infisheet-project', 'generation-sizing'); location.reload()`);
  await page.waitFor(`document.querySelectorAll('#nodes .thumb.has-media-size').length === 2`, 10000);
  const sameSize = await page.evaluate(`(() => {
    const sizes = [...document.querySelectorAll('#nodes .thumb')].map((el) => el.getBoundingClientRect());
    return sizes[0].width === 465 && sizes[0].height === 620
      && sizes[0].width === sizes[1].width && sizes[0].height === sizes[1].height;
  })()`);
  if (!sameSize) throw new Error('original and generated images at 1536x2048 must both display at 465x620');
  const beforeWorkflowDrop = await page.evaluate(`document.querySelectorAll('#nodes .node').length`);
  await page.evaluate(`(() => {
    const data = new DataTransfer();
    data.items.add(new File(['{"1":{"class_type":"SaveImage","inputs":{}}}'], 'workflow.json', { type: 'application/json' }));
    document.getElementById('stage').dispatchEvent(new DragEvent('drop', {
      bubbles: true, cancelable: true, dataTransfer: data, clientX: 100, clientY: 400,
    }));
  })()`);
  const workflowDrop = await page.evaluate(`({ count: document.querySelectorAll('#nodes .node').length, standalone: !!document.querySelector('#nodes .node.wf') })`);
  if (workflowDrop.count !== beforeWorkflowDrop || workflowDrop.standalone) throw new Error('JSON drop must not create a workflow node');
  await page.click('[data-act="settings"]');
  await page.waitFor(`!!document.querySelector('#appSettings #setImportWf')`);
  if (await page.evaluate(`!!document.querySelector('#appSettings .wf-use')`)) throw new Error('workflow library must not offer standalone loading');
  if (page.errors.length) throw new Error(JSON.stringify(page.errors));
  console.log('generation tabs, sizing, media edges, video drop and save/reload: ok');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  if (path.resolve(profile).startsWith(path.resolve(TMP) + path.sep)) rmDir(profile);
  await server.stop();
  rmDir(dataDir);
}
