import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir(), profile = path.join(TMP, 'reference-thumbnails-' + Date.now());
const images = ['qwen', 'minimax', 'wan'].map((name) =>
  'data:image/png;base64,' + fs.readFileSync(`static/logos/${name}.png`).toString('base64'));
const graph = {
  text: { class_type: 'Text', inputs: { text: '' } },
  a: { class_type: 'LoadImage', inputs: { image: '' } },
  b: { class_type: 'LoadImage', inputs: { image: '' } },
  c: { class_type: 'LoadImage', inputs: { image: '' } },
};
const slots = [
  { kind: 'text', key: 'text.text', node: 'text', input: 'text', value: '' },
  ...['a', 'b', 'c'].map((node) => ({ kind: 'image', key: node + '.image', node, input: 'image', value: '' })),
];
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
fs.writeFileSync(path.join(dataDir, 'projects', 'thumbnail-test.json'), JSON.stringify({
  version: 2, name: '缩略图交互测试', seq: 10, groups: [], view: { x: 0, y: 0, k: 1 },
  nodes: [
    ...['a', 'b', 'c'].map((id, i) => ({ id, type: 'image', plain: true, title: i === 2 ? '角色' : '图片',
      x: -1200, y: i * 300, w: 200, dataURL: images[i] })),
    { id: 't', type: 'text', title: '文本', x: -800, y: 300, value: '上游输入' },
    { id: 'v', type: 'video', title: '视频', x: 240, y: 50, w: 480,
      gen: { wf: 'lib:thumbnail-test', videoType: 'omni', prompt: '开头 @[角色] 结尾', extras: ['c'] } },
  ],
  links: [{ id: 'la', from: 'a', to: 'v', toKey: 'in' },
    { id: 'lb', from: 'b', to: 't', toKey: 'in' }, { id: 'lt', from: 't', to: 'v', toKey: 'in' }],
}));
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
const row = '.node[data-id="v"] .gen-refs';
try {
  chrome = await launchChrome({ port: await freePort(), profile });
  page = await newPage(chrome.port);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const original=window.fetch,json=body=>Promise.resolve(new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}}));
    window.thumbnailGraphs=[];window.thumbnailUploads=[];
    window.fetch=async(url,init={})=>{
      const endpoint=String(url);
      if(endpoint==='/api/library')return json({ok:true,items:[{name:'thumbnail-test',title:'参考图测试',kinds:['video'],category:'video',video_type:'omni'}],categories:[],defaults:{}});
      if(endpoint.startsWith('/api/wf/resolve?'))return json({ok:true,graph:${JSON.stringify(graph)}});
      if(endpoint==='/api/analyze')return json({ok:true,slots:${JSON.stringify(slots)}});
      if(endpoint==='/api/upload'){
        const file=init.body.get('image'),bytes=await file.arrayBuffer();
        const index=${JSON.stringify(images)}.findIndex(url=>url.endsWith(btoa(String.fromCharCode(...new Uint8Array(bytes)))));
        window.thumbnailUploads.push(index);return json({ok:true,image:'source-'+index+'.png',subfolder:'',type:'input'});
      }
      if(endpoint==='/api/run'){window.thumbnailGraphs.push(JSON.parse(init.body).graph);return json({ok:true,prompt_id:'thumbnail-job'});}
      if(endpoint.startsWith('/api/job?pid=thumbnail-job'))return json({ok:true,status:'success',completed:true,artifacts:[{kind:'video',filename:'test.mp4',url:'data:video/mp4;base64,AAAA'}]});
      return original(url,init);
    };
  })()` });
  let visit = 0;
  const open = async () => {
    await page.goto(server.base + '?thumbnails=' + (++visit) + '#canvas');
    await page.waitFor(`document.querySelector('#projectName')?.value==='缩略图交互测试'`);
    await page.click('.node[data-id="v"] .node-title');
    await page.waitFor(`document.querySelectorAll('${row} .gen-ref:not(.gen-ref-text)').length===3`);
    await page.waitFor(`document.querySelectorAll('${row} .ref-interactive.primary').length===3`);
  };
  await page.goto(server.base);
  await page.evaluate(`localStorage.setItem('infisheet-project','thumbnail-test')`);
  await open();
  assert.equal(await page.evaluate(`document.querySelector('${row} .gen-ref:not(.gen-ref-text)').draggable`), true,
    '参考图缩略图必须可以拖动');
  const order = () => page.evaluate(`Array.from(document.querySelectorAll('${row} [data-source-id]:not(.gen-ref-text)')).map(el=>el.dataset.sourceId)`);
  assert.deepEqual(await order(), ['c', 'a', 'b'], '未设置顺序的旧项目保留原来的引用优先顺序');
  const point = (id, side = 0.5) => page.evaluate(`(() => {
    const r=document.querySelector('${row} [data-source-id="${id}"]').getBoundingClientRect();
    return {x:r.left+r.width*${side},y:r.top+r.height*0.4};
  })()`);
  const drag = async (from, to) => {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...from });
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 12; i++) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved',
      x: from.x + (to.x - from.x) * i / 12, y: from.y + (to.y - from.y) * i / 12, button: 'left', buttons: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...to, button: 'left', buttons: 0, clickCount: 1 });
  };
  const beforePrompt = await page.evaluate(`document.querySelector('.node[data-id="v"] .gen-prompt').textContent`);
  await page.evaluate(`window.thumbnailDragEvents=[];['dragstart','drop'].forEach(type=>document.addEventListener(type,event=>window.thumbnailDragEvents.push({type,target:event.target.closest('.gen-ref')?.dataset.sourceId}),true))`);
  await drag(await point('b'), await point('c', 0.2));
  assert.deepEqual(await page.evaluate('thumbnailDragEvents.map(event=>event.type)'), ['dragstart', 'drop']);
  await page.waitFor(`document.querySelector('${row} [data-source-id]:not(.gen-ref-text)')?.dataset.sourceId==='b'`);
  assert.deepEqual(await order(), ['b', 'c', 'a']);
  assert.equal(await page.evaluate(`document.querySelector('.node[data-id="v"] .gen-prompt').textContent`), beforePrompt,
    '拖动不能误插入 @ 引用');
  await drag(await point('a'), { x: 1100, y: 750 });
  assert.deepEqual(await order(), ['b', 'c', 'a'], '拖出缩略图区域取消排序');
  assert.equal(await page.evaluate(`document.querySelectorAll('#nodes .node').length`), 5, '拖出不新增节点');
  const imagePoint = await point('a', 0.35);
  await page.clickAt(imagePoint.x, imagePoint.y);
  assert.equal(await page.evaluate(`document.querySelector('.node[data-id="v"] .gen-prompt').textContent`), beforePrompt,
    '单击图片不再插入引用');
  assert.ok(await page.evaluate(`(() => {const item=document.querySelector('${row} [data-source-id="a"]'),button=item.querySelector('.gen-ref-at');if(!button)return false;const r=item.getBoundingClientRect(),b=button.getBoundingClientRect();return r.right-b.right>=1&&r.right-b.right<=5&&r.bottom-b.bottom>=1&&r.bottom-b.bottom<=5;})()`),
    '@ 按钮位于缩略图右下角');
  await page.evaluate(`(() => {
    const el=document.querySelector('.node[data-id="v"] .gen-prompt');el.focus();
    const r=document.createRange();r.setStart(el.firstChild,3);r.collapse(true);
    const s=getSelection();s.removeAllRanges();s.addRange(r);
  })()`);
  await page.click(`${row} [data-source-id="a"] .gen-ref-at`);
  assert.equal(await page.evaluate(`document.querySelector('.node[data-id="v"] .gen-prompt .gen-chip')?.dataset.node`), 'a');
  assert.match(await page.evaluate(`document.querySelector('.node[data-id="v"] .gen-prompt').textContent`), /^开头 图片 #1/);
  assert.deepEqual(await order(), ['b', 'c', 'a'], '点击引用不改变手动顺序');
  await page.evaluate(`document.querySelector('${row} [data-source-id="a"]').focus()`);
  await page.key('ArrowLeft', { code: 'ArrowLeft', keyCode: 37, modifiers: 1 });
  assert.deepEqual(await order(), ['b', 'a', 'c'], 'Alt+方向键可调整顺序');
  await page.key('z', { code: 'KeyZ', keyCode: 90, modifiers: 2 });
  assert.deepEqual(await order(), ['b', 'c', 'a'], '排序支持撤销');
  await page.key('s', { code: 'KeyS', keyCode: 83, modifiers: 2 });
  await page.waitFor(`document.querySelector('#saveState').textContent==='已保存'`);
  const saved = (await (await fetch(server.base + 'api/projects/thumbnail-test')).json()).canvas;
  const video = saved.nodes.find((n) => n.id === 'v');
  assert.deepEqual(video.gen.refOrder, ['b', 'c', 'a']);
  assert.ok(video.gen.prompt.includes('@[图片 #1]'));
  assert.equal(saved.links.length, 3, '重排不修改连线');
  await open();
  assert.deepEqual(await order(), ['b', 'c', 'a'], '保存重开后顺序保持');
  await page.click('.node[data-id="v"] .gen-run');
  await page.waitFor('thumbnailGraphs.length===1');
  const sent = await page.evaluate('thumbnailGraphs[0]');
  assert.equal(await page.evaluate(`document.querySelector('${row} .ref-interactive').draggable`), true,
    '已提交任务期间仍可调整下一次使用的参考图');
  assert.deepEqual(await page.evaluate('thumbnailUploads'), [1, 2, 0]);
  assert.deepEqual([sent.a.inputs.image, sent.b.inputs.image, sent.c.inputs.image], ['source-1.png', 'source-2.png', 'source-0.png']);
  assert.match(sent.text.inputs.text, /开头 图3 图2 结尾/);
  await page.waitFor(`document.querySelector('.node[data-id="v"] .gen-run')
    && !document.querySelector('.node[data-id="v"] .gen-run.busy')
    && document.querySelectorAll('${row} .ref-interactive').length===3`);
  await page.click(`${row} [data-source-id="c"] .gen-ref-x`);
  assert.deepEqual(await order(), ['b', 'a'], '删除按钮仍然只移除参考图');
  assert.equal(await page.evaluate(`!!document.querySelector('.node[data-id="v"] .gen-prompt .gen-chip[data-node="c"]')`), false);
  await page.click('.node[data-id="v"] .gen-expand');
  await page.waitFor(`document.querySelector('.be-mask .ref-interactive')`);
  await page.evaluate(`document.querySelector('.be-mask [data-source-id="a"]').focus()`);
  await page.key('ArrowLeft', { code: 'ArrowLeft', keyCode: 37, modifiers: 1 });
  assert.deepEqual(await page.evaluate(`Array.from(document.querySelectorAll('.be-mask .ref-interactive')).map(el=>el.dataset.sourceId)`), ['a', 'b']);
  await page.key('Enter', { code: 'Enter', keyCode: 13 });
  assert.equal(await page.evaluate(`document.querySelectorAll('.be-mask .gen-chip[data-node="a"]').length`), 1,
    '缩略图本身的 Enter 不插入引用');
  await page.evaluate(`document.querySelector('.be-mask [data-source-id="a"] .gen-ref-at').focus()`);
  await page.key('Enter', { code: 'Enter', keyCode: 13, text: '\r' });
  assert.equal(await page.evaluate(`document.querySelectorAll('.be-mask .gen-chip[data-node="a"]').length`), 2,
    '放大面板内也可插入重复引用');
  assert.ok(await page.evaluate(`(() => {const el=document.querySelector('.be-mask .gen-prompt'),chip=el.querySelectorAll('.gen-chip[data-node="a"]')[1],range=getSelection().getRangeAt(0);return range.startContainer===chip.nextSibling&&range.startOffset===1;})()`), '重复引用后光标跟随新插入的胶囊');
  await page.click('.be-done');
  assert.deepEqual(await order(), ['a', 'b'], '关闭放大面板保留顺序');
  for (const backwards of [false, true]) {
    await page.evaluate(`(() => {
      const el=document.querySelector('.node[data-id="v"] .gen-prompt');
      el.textContent='前文{{Mixed 1}}后文';el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();
      const text=el.firstChild,end=text.textContent.indexOf('后文');
      getSelection().setBaseAndExtent(text,${backwards}?end:2,text,${backwards}?2:end);
    })()`);
    await page.click(`${row} [data-source-id="a"] .gen-ref-at`);
    assert.equal(await page.evaluate(`document.querySelector('.node[data-id="v"] .gen-prompt').textContent`),
      '前文图片 #1 后文', '点击 @ 用引用替换选中文字，保留前后内容（含反向选区）');
  }
  await page.click('.node[data-id="v"] .gen-expand');
  await page.evaluate(`(() => {
    const el=document.querySelector('.be-mask .gen-prompt');el.focus();
    const r=document.createRange();r.selectNodeContents(el);getSelection().removeAllRanges();getSelection().addRange(r);
  })()`);
  await page.click('.be-mask [data-source-id="b"] .gen-ref-at');
  assert.equal(await page.evaluate(`document.querySelector('.be-mask .gen-prompt').textContent.trim()`),
    '图片 #2', '放大面板全选时替换整段文字及已有引用');
  await page.click('.be-done');
  await page.screenshot(path.join(TMP, 'reference-thumbnails.png'), { selector: '.node[data-id="v"] .gen-panel' });
  for (const [mode, tab] of [['image', 2], ['text', 1]]) {
    await page.click(`.node[data-id="v"] .generation-tabs .tab:nth-child(${tab})`);
    await page.waitFor(`document.querySelectorAll('${row} .gen-ref:not(.gen-ref-text)').length===2`);
    assert.equal(await page.evaluate(`document.querySelectorAll('${row} .gen-ref-at').length`), 2,
      `${mode} 模块的每张参考图都有 @ 按钮`);
    await page.evaluate(`(() => {
      const el=document.querySelector('.node[data-id="v"] .gen-prompt');el.textContent='前文待替换后文';
      el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();
      getSelection().setBaseAndExtent(el.firstChild,2,el.firstChild,5);
    })()`);
    await page.click(`${row} [data-source-id="a"] .gen-ref-at`);
    assert.equal(await page.evaluate(`document.querySelector('.node[data-id="v"] .gen-prompt').textContent`), '前文图片 #1 后文');
    assert.equal(await page.evaluate(`document.querySelector('.node[data-id="v"] .gen-chip img')?.getAttribute('src')`),
      await page.evaluate(`document.querySelector('${row} [data-source-id="a"] > img').getAttribute('src')`));
    if (mode === 'image') {
      await page.click('.node[data-id="v"] .gen-expand');
      await page.click('.be-mask [data-source-id="b"] .gen-ref-at');
      assert.equal(await page.evaluate(`document.querySelectorAll('.be-mask .gen-chip').length`), 2, '图片放大面板也可引用');
      await page.click('.be-done');
    }
    await page.key('s', { code: 'KeyS', keyCode: 83, modifiers: 2 });
    await page.waitFor(`document.querySelector('#saveState').textContent==='已保存'`);
    const canvas = (await (await fetch(server.base + 'api/projects/thumbnail-test')).json()).canvas;
    assert.ok(canvas.nodes.find(node => node.id === 'v').gen.prompt.includes('@[图片 #1]'), `${mode} 保存引用标记`);
    await page.screenshot(path.join(TMP, `reference-thumbnails-${mode}.png`), { selector: '.node[data-id="v"] .gen-panel' });
  }
  await page.click('.node[data-id="v"] .generation-tabs .tab:nth-child(3)');
  await page.key('s', { code: 'KeyS', keyCode: 83, modifiers: 2 });
  await page.waitFor(`document.querySelector('#saveState').textContent==='已保存'`);
  const manual = (await (await fetch(server.base + 'api/projects/thumbnail-test')).json()).canvas;
  const uploadedVideo = manual.nodes.find(node => node.id === 'v');
  uploadedVideo.gen.reference = manual.nodes.find(node => node.id === 'a').dataURL;
  uploadedVideo.gen.prompt = '前文待替换后文'; uploadedVideo.artifacts = [];
  fs.writeFileSync(path.join(dataDir, 'projects', 'thumbnail-test.json'), JSON.stringify(manual));
  await page.goto(server.base + '?thumbnails=' + (++visit) + '#canvas');
  await page.waitFor(`document.querySelector('#projectName')?.value==='缩略图交互测试'`);
  await page.waitFor(`document.querySelector('.node[data-id="v"] .n-genon')`);
  await page.click('.node[data-id="v"] .node-card');
  if (await page.evaluate(`document.querySelector('.node[data-id="v"] .n-genon').getAttribute('aria-expanded')==='false'`))
    await page.click('.node[data-id="v"] .n-genon');
  await page.waitFor(`document.querySelector('.node[data-id="v"] .video-reference img')`);
  await page.evaluate(`document.querySelector('[data-zoom="fit"]').click()`);
  assert.equal(await page.evaluate(`!!document.querySelector('.node[data-id="v"] .video-reference .gen-ref-at')`), true,
    '视频单独上传的参考图也有 @ 按钮');
  await page.evaluate(`(() => {
    const el=document.querySelector('.node[data-id="v"] .gen-prompt');el.focus();
    getSelection().setBaseAndExtent(el.firstChild,2,el.firstChild,5);
  })()`);
  await page.click('.node[data-id="v"] .video-reference .gen-ref-at');
  assert.equal(await page.evaluate(`document.querySelector('.node[data-id="v"] .gen-chip img')?.getAttribute('src')`),
    await page.evaluate(`document.querySelector('.node[data-id="v"] .video-reference > img').getAttribute('src')`));
  await page.click(`${row} [data-source-id="a"] .gen-ref-at`);
  await page.click('.node[data-id="v"] .gen-run');
  await page.waitFor('thumbnailGraphs.length===1');
  assert.match(await page.evaluate('thumbnailGraphs[0].text.inputs.text'), /前文图1 图1 后文/,
    '上传参考图及同一张连线图片的引用都映射到实际的图1');
  await page.waitFor(`document.querySelector('.node[data-id="v"] .gen-run')
    && !document.querySelector('.node[data-id="v"] .gen-run.busy')`);
  await page.click('.node[data-id="v"] .video-reference .gen-ref-x');
  assert.equal(await page.evaluate(`document.querySelector('.node[data-id="v"] .video-reference').classList.contains('hidden')`), true);
  assert.equal(await page.evaluate(`!!document.querySelector('.node[data-id="v"] .gen-chip[data-name="上传参考图"]')`), false,
    '移除上传参考图时同步移除它的引用');
  assert.deepEqual(page.errors.filter((error) => error.kind === 'exception'), []);
  console.log('PASS 文本/图片/视频参考图 @ 按钮、上传参考图、替换选区、放大、保存、拖动及实际工作流引用');
} catch (error) {
  if (page) {
    console.log(await page.evaluate(`JSON.stringify({events:window.thumbnailDragEvents,refs:Array.from(document.querySelectorAll('${row} .gen-ref')).map(el=>({id:el.dataset.sourceId,cls:el.className})),errors:window.thumbnailGraphs?.length, panel:document.querySelector('.node[data-id="v"] .gen-panel')?.textContent, flash:document.querySelector('#queueBadge')?.textContent})`));
    await page.screenshot(path.join(TMP, 'reference-thumbnails-failure.png'));
  }
  throw error;
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop(); rmDir(dataDir); rmDir(profile);
}
