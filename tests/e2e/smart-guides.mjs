import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir(), profile = path.join(TMP, 'smart-guides-' + Date.now());
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
for (const k of [0.5, 1, 2]) {
  fs.writeFileSync(path.join(dataDir, 'projects', `guide-${k*100}.json`), JSON.stringify({
    version: 2, name: `guide-${k}`, seq: 3, links: [], groups: [], view: { x: 0, y: 0, k },
    nodes: [{ id: 'a', type: 'text', x: 100, y: 100, w: 200, text: '目标' },
      { id: 'b', type: 'text', x: 500, y: 400, w: 200, text: '拖动' },
      { id: 'c', type: 'text', x: 850, y: 600, w: 200, text: '一起拖动' }],
  }));
}
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
try {
  chrome = await launchChrome({ port: await freePort(), profile, headless: true });
  page = await newPage(chrome.port);
  for (const k of [0.5, 1, 2]) {
    await page.goto(server.base);
    await page.evaluate(`localStorage.setItem('infisheet-project','guide-${k*100}');location.hash='#canvas';location.reload()`);
    await page.waitFor(`document.querySelectorAll('#nodes .node').length===3`, 10000);
    for (const offset of [13, 4]) {
      const result = await page.evaluate(`(() => {
        const node=document.querySelector('#nodes [data-id="b"]'), target=document.querySelector('#nodes [data-id="a"] .node-card');
        const r=node.querySelector('.node-card').getBoundingClientRect(), t=target.getBoundingClientRect();
        const x=r.left+20,y=r.top+10;
        node.querySelector('.node-title').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,clientX:x,clientY:y}));
        window.dispatchEvent(new PointerEvent('pointermove',{clientX:x+t.left-r.left+${offset},clientY:y+t.top-r.top+${offset}}));
        const after=node.querySelector('.node-card').getBoundingClientRect();
        return {dx:after.left-t.left,dy:after.top-t.top,guides:document.querySelectorAll('.smart-guide:not([hidden])').length};
      })()`);
      if (offset === 4) {
        assert.ok(Math.abs(result.dx)<0.1 && Math.abs(result.dy)<0.1, `吸附对齐 @ ${k}: ${JSON.stringify(result)}`);
        assert.equal(result.guides, 2);
      } else {
        assert.ok(Math.abs(result.dx-13)<0.1 && Math.abs(result.dy-13)<0.1, '超出距离不吸附');
        assert.equal(result.guides, 0);
      }
      await page.evaluate(`window.dispatchEvent(new PointerEvent('${offset===4 ? 'pointercancel' : 'pointerup'}'))`);
      assert.equal(await page.evaluate(`document.querySelectorAll('.smart-guide').length`), 0, '松手或取消后清理参考线');
    }
    const group = await page.evaluate(`(() => {
      const b=document.querySelector('#nodes [data-id="b"]'),c=document.querySelector('#nodes [data-id="c"]');
      const rect=n=>n.querySelector('.node-card').getBoundingClientRect();
      const before={x:rect(c).left-rect(b).left,y:rect(c).top-rect(b).top};
      c.querySelector('.node-title').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,shiftKey:true,clientX:rect(c).left+10,clientY:rect(c).top}));
      window.dispatchEvent(new PointerEvent('pointerup'));
      const r=rect(b),target=rect(document.querySelector('#nodes [data-id="a"]'));
      b.querySelector('.node-title').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,clientX:r.left+10,clientY:r.top}));
      window.dispatchEvent(new PointerEvent('pointermove',{clientX:target.right+14,clientY:r.top}));
      const after={x:rect(c).left-rect(b).left,y:rect(c).top-rect(b).top};
      const offset=rect(b).left-target.right;
      window.dispatchEvent(new PointerEvent('pointerup'));
      return {before,after,offset};
    })()`);
    assert.ok(Math.abs(group.offset)<0.1, '多选整体边缘吸附');
    assert.ok(Math.abs(group.before.x-group.after.x)<0.1 && Math.abs(group.before.y-group.after.y)<0.1, '多选节点相对间距不变');
  }
  console.log('PASS smart guides: edge snapping, distance threshold, zoom levels, release/cancel cleanup');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop(); rmDir(dataDir); rmDir(profile);
}
