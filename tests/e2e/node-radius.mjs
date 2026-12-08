import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';
const dataDir = makeDataDir(),
  profile = path.join(TMP, 'node-radius-' + Date.now()),
  out = path.join(TMP, 'node-radius');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
const png = 'data:image/png;base64,' + fs.readFileSync('static/icon-256.png').toString('base64');
const gen = { prompt: '节点圆角检查', wf: '', aspect: '16:9', size: '1k', batch: 1, status: '', busy: false };
const cases = [
  { id: 'text-note', node: { type: 'text', value: '普通文本节点', gen: null } },
  { id: 'text-generation', node: { type: 'text', generationMode: 'text', value: '生成的文本内容', gen: { ...gen } } },
  { id: 'image-plain', node: { type: 'image', plain: true, dataURL: png, gen: null, w: 256, h: 256 } },
  { id: 'image-empty', node: { type: 'image', gen: { ...gen } } },
  { id: 'image-loaded', node: { type: 'image', dataURL: png, gen: { ...gen }, w: 256, h: 256 } },
  { id: 'video-empty', node: { type: 'video', gen: { ...gen } } },
  { id: 'video-reference', node: { type: 'video', gen: { ...gen, reference: png } } },
  { id: 'workflow', node: { type: 'wf', graph: {}, slots: [], artifacts: [], gen: null } },
  { id: 'audio-legacy', node: { type: 'wf', generationMode: 'audio', graph: {}, slots: [], artifacts: [], gen: null } },
  { id: 'output', node: { type: 'out', artifacts: [], gen: null } },
  { id: 'video-empty-50', zoom: 0.5, node: { type: 'video', gen: { ...gen } } },
  { id: 'video-empty-200', zoom: 2, node: { type: 'video', gen: { ...gen } } },
];
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
const results = [],
  failures = [];
try {
  chrome = await launchChrome({ port: await freePort(), profile });
  page = await newPage(chrome.port);
  const video = await page.evaluate(`(async()=>{
    const canvas=document.createElement('canvas');canvas.width=160;canvas.height=90;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#364b65';ctx.fillRect(0,0,160,90);
    const stream=canvas.captureStream(10),chunks=[],rec=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
    rec.ondataavailable=e=>chunks.push(e.data);const end=new Promise(r=>rec.onstop=r);
    rec.start();await new Promise(r=>setTimeout(r,180));rec.stop();await end;stream.getTracks().forEach(t=>t.stop());
    return await new Promise(r=>{const reader=new FileReader();reader.onload=()=>r(reader.result);reader.readAsDataURL(new Blob(chunks,{type:'video/webm'}));});
  })()`);
  cases.splice(7, 0, {
    id: 'video-loaded',
    node: { type: 'video', gen: { ...gen }, artifacts: [{ kind: 'video', url: video, filename: 'radius.webm' }] },
  });
  for (const item of cases)
    fs.writeFileSync(
      path.join(dataDir, 'projects', item.id + '.json'),
      JSON.stringify({
        version: 2,
        name: item.id,
        seq: 2,
        links: [],
        groups: [],
        view: { x: 0, y: 0, k: item.zoom || 1 },
        nodes: [{ id: 'n1', title: item.id, x: 100, y: 100, status: 'idle', ...item.node }],
      })
    );
  await page.goto(server.base);
  const measure = async () =>
    page.evaluate(`(()=>{
    const node=document.querySelector('#nodes .node');
    const list=[node,...node.querySelectorAll('.node-card,.node-body,.thumb,.video-frame,.text-body,.gen-panel,.generation-editor,.op-stage')];
    return list.map(el=>{const s=getComputedStyle(el),r=el.getBoundingClientRect();return{
      class:el.className,radius:s.borderRadius,corners:[s.borderTopLeftRadius,s.borderTopRightRadius,s.borderBottomRightRadius,s.borderBottomLeftRadius],
      border:s.border,shadow:s.boxShadow,outline:s.outline,offset:s.outlineOffset,background:s.backgroundColor,display:s.display,
      borderColor:s.borderTopColor,borderWidth:s.borderTopWidth,outlineColor:s.outlineColor,outlineWidth:s.outlineWidth,outlineStyle:s.outlineStyle,
      selected:node.classList.contains('selected'),
      rect:{x:r.x,y:r.y,w:r.width,h:r.height},layout:{w:el.offsetWidth,h:el.offsetHeight},scale:el.offsetWidth?r.width/el.offsetWidth:null
    };});
  })()`);
  for (const item of cases) {
    try {
      await page.evaluate(`localStorage.setItem('infisheet-project',${JSON.stringify(item.id)})`);
      await page.goto(server.base + '?node-audit=' + item.id + '#canvas');
      await page.waitFor(
        `document.querySelector('#projectName').value===${JSON.stringify(item.id)}&&document.querySelector('#nodes .node')`,
        12000
      );
      const before = await measure();
      await page.click('.node-title', { settle: 220 });
      const selected = await measure();
      assert.ok(Math.abs(before[0].scale - (item.zoom || 1)) < 0.02, item.id + ': 画布缩放生效');
      const result = { id: item.id, before, selected };
      results.push(result);
      const checkRadius = (rows, state) => {
        const frames = rows.filter(
          (r) =>
            r.class
              .split(' ')
              .some((c) =>
                ['node-card', 'thumb', 'video-frame', 'gen-panel', 'generation-editor', 'op-stage'].includes(c)
              ) ||
            (item.node.generationMode === 'text' && r.class === 'text-body')
        );
        assert.ok(frames.length > 0);
        for (const frame of frames)
          assert.deepEqual(frame.corners, ['16px', '16px', '16px', '16px'], item.id + '/' + state + '/' + frame.class);
        const preview = rows.filter(
          (r) =>
            r.class.split(' ').some((c) => ['node-card', 'thumb', 'video-frame', 'op-stage'].includes(c)) ||
            (item.node.generationMode === 'text' && r.class === 'text-body')
        );
        const lines = preview.filter((r) => parseFloat(r.outlineWidth) > 0 && r.outlineStyle !== 'none');
        assert.equal(lines.length, 1, item.id + '/' + state + ': 主体只画一条轮廓');
        assert.equal(lines[0].outlineWidth, '2px', item.id + '/' + state + ': 统一线宽');
        assert.equal(lines[0].outlineStyle, 'solid', item.id + '/' + state + ': 统一实线');
        assert.equal(lines[0].offset, '-2px', item.id + '/' + state + ': 轮廓贴在同一内缘');
        assert.equal(
          lines[0].outlineColor,
          lines[0].selected ? 'rgb(10, 132, 255)' : 'rgb(119, 119, 119)',
          item.id + '/' + state + ': 选中时原位变蓝'
        );
        for (const frame of preview) {
          assert.ok(
            parseFloat(frame.borderWidth) === 0 || frame.borderColor === 'rgba(0, 0, 0, 0)',
            item.id + '/' + state + '/' + frame.class + ': 不叠加实体边框'
          );
          assert.equal(frame.shadow, 'none', item.id + '/' + state + '/' + frame.class + ': 不叠加阴影描边');
        }
      };
      checkRadius(before, 'unselected');
      checkRadius(selected, 'selected');
      await page.screenshot(path.join(out, item.id + '.png'));
      if (['image-loaded', 'video-empty', 'video-loaded'].includes(item.id)) {
        await page.click('.n-genon', { settle: 220 });
        result.collapsed = await measure();
        await page.click('.n-genon', { settle: 220 });
        result.reopened = await measure();
        checkRadius(result.collapsed, 'collapsed');
        checkRadius(result.reopened, 'reopened');
      }
      if (item.id === 'image-loaded') {
        await page.click('#imgTools [data-tool="outpaint"]', { settle: 220 });
        await page.waitFor(`document.querySelector('.op-stage')`);
        result.outpaint = await measure();
        checkRadius(result.outpaint, 'outpaint');
        await page.screenshot(path.join(out, 'outpaint.png'));
        await page.click('#imgTools [data-tool="outpaint"]', { settle: 220 });
      }
      console.log('PASS node radius:', item.id);
    } catch (e) {
      failures.push({ id: item.id, error: e.message });
      console.log('ERROR', item.id, e.message);
    }
  }
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ results, failures, errors: page.errors }, null, 2));
  assert.deepEqual(failures, []);
  assert.deepEqual(
    page.errors.filter((e) => e.kind === 'exception'),
    []
  );
  console.log(
    'PASS all node frames: one 2px outline, 16px corners, selected/unselected, panel toggles and 50%/100%/200% zoom'
  );
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop();
  rmDir(dataDir);
  rmDir(profile);
}
