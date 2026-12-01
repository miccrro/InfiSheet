import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir(), profile = path.join(TMP, 'asset-projects-' + Date.now());
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=';
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
for (const [id, day] of [['alpha', 2], ['beta', 1]]) {
  const url = 'data:image/png;base64,' + Buffer.concat([Buffer.from(png.split(',')[1], 'base64'), Buffer.from([day])]).toString('base64');
  fs.writeFileSync(path.join(dataDir, 'projects', id + '.json'), JSON.stringify({
    version: 2, name: id, seq: 2, links: [], groups: [],
    nodes: [{ id: 'n1', type: 'image', title: id + '.png', dataURL: url, x: 0, y: 0, w: 200, h: 200,
      gen: { runs: [{ at: Date.UTC(2026, 10, day), items: [{ url, filename: id + '.png', kind: 'image' }] }] } }],
  }));
}
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
try {
  const projects = await (await fetch(server.base + 'api/assets/projects')).json();
  assert.deepEqual(projects.items.map((x) => x.projectId), ['alpha', 'beta']);
  const download = await fetch(server.base + 'api/assets/download', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: projects.items }) });
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'application/zip');
  assert.equal(Buffer.from(await download.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  chrome = await launchChrome({ port: await freePort(), profile, headless: true });
  page = await newPage(chrome.port);
  await page.goto(server.base);
  await page.evaluate(`localStorage.setItem('infisheet-project','alpha'); location.hash='#canvas'; location.reload()`);
  await page.waitFor(`document.querySelector('#projectName').value==='alpha'`, 10000);
  await page.evaluate(`(() => {
    const original = window.fetch;
    window.fetch = (url, ...args) => String(url).startsWith('/api/assets?')
      ? Promise.resolve(new Response(JSON.stringify({ok:true,items:[],groups:[],meta:{}}),{headers:{'Content-Type':'application/json'}}))
      : original(url,...args);
    document.querySelector('[data-act="assets"]').click();
  })()`);
  await page.waitFor(`document.querySelectorAll('#assetPane .asset-cell').length===2`, 10000);
  assert.deepEqual(await page.evaluate(`Array.from(document.querySelectorAll('#assetPane .asset-date'),x=>x.textContent)`), ['2026-11-02', '2026-11-01']);
  await page.click('#assetPane [data-scope="project"]');
  await page.waitFor(`document.querySelectorAll('#assetPane .asset-cell').length===1`, 3000);
  await page.click('#assetPane [data-scope="all"]');
  await page.waitFor(`document.querySelectorAll('#assetPane .asset-cell').length===2`, 3000);
  for (const tab of ['saved', 'uploaded']) {
    await page.click(`#assetPane [data-k="${tab}"]`);
    await page.waitFor(`document.querySelectorAll('#assetPane .asset-cell').length===0`, 3000);
  }
  await page.click('#assetPane [data-k="history"]');
  await page.waitFor(`document.querySelectorAll('#assetPane .asset-cell').length===2`, 3000);
  assert.equal(await page.evaluate(`document.querySelector('#projectName').value`), 'alpha');
  const thumbnail = await page.evaluate(`(() => {
    document.querySelector('#assetPane .asset-pane').style.width='350px';
    const r=document.querySelector('#assetPane .asset-cell').getBoundingClientRect();
    return {width:r.width,height:r.height};
  })()`);
  assert.ok(thumbnail.width <= 160, '窄面板缩略图应保持两列大小');
  assert.ok(Math.abs(thumbnail.width-thumbnail.height)<3, '缩略图保持正方形: '+JSON.stringify(thumbnail));
  await page.evaluate(`(() => {
    const original = window.fetch;
    window.fetch = (url, ...args) => String(url)==='/api/assets/choose-directory'
      ? Promise.resolve(new Response(JSON.stringify({ok:true,path:'D:/素材库'}),{headers:{'Content-Type':'application/json'}}))
      : original(url,...args);
    document.querySelector('#assetPane .asset-location').open=true;
  })()`);
  for (const selector of ['.asset-root', '.asset-comfy-btn']) {
    await page.click('#assetPane ' + selector);
    await page.evaluate(`Array.from(document.querySelectorAll('#assetPane .editing button')).find(b=>b.textContent==='选择文件夹').click()`);
    await page.waitFor(`document.querySelector('#assetPane .editing input').value==='D:/素材库'`, 3000);
    const layout = await page.evaluate(`(() => {
      const row=document.querySelector('#assetPane .editing'), input=row.querySelector('input'), button=row.querySelector('button');
      return {input:input.getBoundingClientRect().bottom,button:button.getBoundingClientRect().top};
    })()`);
    assert.ok(layout.button >= layout.input, '路径输入框与操作按钮分行，窄面板不挤压');
    await page.evaluate(`Array.from(document.querySelectorAll('#assetPane .editing button')).find(b=>b.textContent==='取消').click()`);
    assert.equal(await page.evaluate(`document.querySelectorAll('#assetPane .editing').length`), 0);
  }
  assert.equal(await page.evaluate(`document.querySelector('#assetPane .asset-pick').closest('.asset-filter-panel')`), null, '选择按钮直接显示在一级操作栏');
  await page.click('#assetPane .asset-pick');
  assert.equal(await page.evaluate(`document.querySelector('#assetPane .asset-zip').disabled`), true);
  await page.click('#assetPane .asset-all');
  assert.equal(await page.evaluate(`document.querySelector('#assetPane .asset-zip').disabled`), false);
  await page.evaluate(`(() => {
    const original = window.fetch;
    window.zipDownloadCount=0;
    window.fetch=async (url,...args)=>{
      const res=await original(url,...args);
      if(String(url)==='/api/assets/download' && res.ok) window.zipDownloadCount++;
      return res;
    };
  })()`);
  await page.click('#assetPane .asset-zip');
  await page.waitFor(`window.zipDownloadCount===1 && document.querySelector('#assetPane .asset-zip').textContent==='下载 ZIP'`, 10000);
  await page.evaluate(`document.querySelector('#assetPane .asset-date').click()`);
  assert.equal(await page.evaluate(`document.querySelectorAll('#assetPane .asset-cell.on').length`), 0, '点击空白取消已有勾选');
  assert.equal(await page.evaluate(`document.querySelector('#assetPane .asset-actions').classList.contains('on')`), false, '点击空白退出多选');
  await page.click('#assetPane .asset-pick');
  await page.click('#assetPane .asset-all');
  await page.evaluate(`document.querySelector('#stage').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0}))`);
  assert.equal(await page.evaluate(`document.querySelector('#assetPane .asset-actions').classList.contains('on')`), false, '点击画布空白也退出多选');
  await page.screenshot(path.join(TMP, 'asset-projects.png'));
  console.log('PASS: real project endpoint, date grouping, current/all project scope, source tabs, current project preserved');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop(); rmDir(dataDir); rmDir(profile);
}
