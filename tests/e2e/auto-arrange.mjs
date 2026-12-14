import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const source = fs.readFileSync('static/app.js', 'utf8');
const start = source.indexOf('  function planNodeLayout(');
const end = source.indexOf('\n  function autoArrangeNodes(', start);
assert.ok(start >= 0 && end > start, '需要节点自动布局计算函数');
const plan = new Function(source.slice(start, end) + '\nreturn planNodeLayout;')();
const box = (id, x, y, w = 180, h = 100) => ({ id, x, y, w, h });
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
function verify(nodes, links, obstacles = []) {
  const before = JSON.stringify([nodes, links, obstacles]);
  const positions = plan(nodes, links, obstacles);
  assert.equal(positions.length, nodes.length);
  assert.equal(JSON.stringify([nodes, links, obstacles]), before, '只计算位置，不修改输入数据');
  const placed = nodes.map((n) => ({ ...n, ...positions.find((p) => p.id === n.id) }));
  for (const [i, n] of placed.entries()) {
    assert.ok(Number.isInteger(n.x) && Number.isInteger(n.y));
    for (const other of [...placed.slice(i + 1), ...obstacles])
      assert.ok(!overlaps(n, other), n.id + ' 不重叠 ' + other.id);
  }
  const byId = (positions) => Object.fromEntries(positions.map(({ id, x, y }) => [id, { x, y }]));
  assert.deepEqual(byId(plan(placed, links, obstacles)), byId(positions), '重复整理不继续漂移');
  return Object.fromEntries(placed.map((n) => [n.id, n]));
}
assert.deepEqual(plan([], []), []);
verify([box('only', -10, 25)], []);
const alignedChains = verify(
  [
    { ...box('left1', 0, 0, 200, 80), inY: 55, outY: 55 },
    { ...box('right1', 500, 900, 250, 320), inY: 175, outY: 175 },
    { ...box('left2', 0, 800, 300, 240), inY: 135, outY: 135 },
    { ...box('right2', 500, 10, 180, 100), inY: 65, outY: 65 },
  ],
  [
    { from: 'left1', to: 'right1' },
    { from: 'left2', to: 'right2' },
  ]
);
for (const suffix of ['1', '2']) {
  const a = alignedChains['left' + suffix],
    b = alignedChains['right' + suffix];
  assert.ok(Math.abs(a.y + a.outY - b.y - b.inY) <= 1, '不同尺寸的左右节点按实际连线端口等高');
}
assert.ok(
  alignedChains.left2.x > Math.max(alignedChains.left1.x + alignedChains.left1.w, alignedChains.right1.x + alignedChains.right1.w),
  '独立链路作为整组横向排布，不再强制逐组向下堆叠'
);
const fanNodes = [box('source', 0, 0, 620, 380),
  ...Array.from({ length: 12 }, (_, i) => box('result' + String(i).padStart(2, '0'), 900, i * 600, 620, 380))];
const fan = verify(fanNodes, fanNodes.slice(1).map(n => ({ from: 'source', to: n.id })));
const results = fanNodes.slice(1).map(n => fan[n.id]);
assert.ok(new Set(results.map(n => n.x)).size >= 2, '一对多结果自动分成多列');
assert.ok(Math.max(...results.map(n => n.y + n.h)) - Math.min(...results.map(n => n.y)) < 12 * 380, '分支不拉成长竖列');
for (const n of results) assert.ok(n.x >= fan.source.x + fan.source.w + 64, '分支仍排在输入节点右侧');
const manyChains = Array.from({ length: 9 }, (_, i) => [box('a' + i, 0, i * 700, 620, 380), box('b' + i, 800, i * 700, 620, 380)]).flat();
const packedChains = verify(manyChains, Array.from({ length: 9 }, (_, i) => ({ from: 'a' + i, to: 'b' + i })));
assert.ok(new Set(manyChains.filter(n => n.id.startsWith('a')).map(n => packedChains[n.id].x)).size > 1, '多个独立连线组自动排成多列');
const joined = verify(
  [
    box('s1', 0, 0, 200, 120),
    box('s2', 0, 500, 200, 120),
    box('t1', 500, 500, 200, 120),
    box('t2', 500, 0, 200, 120),
    box('join', 900, 200, 200, 120),
  ],
  [
    ['s1', 't1'],
    ['s2', 't2'],
    ['t1', 'join'],
    ['t2', 'join'],
  ].map(([from, to]) => ({ from, to }))
);
assert.equal(joined.s1.y, joined.t1.y, '汇合链路的左上节点连接右上节点');
assert.equal(joined.s2.y, joined.t2.y, '汇合链路的左下节点连接右下节点');
assert.ok((joined.s1.y - joined.s2.y) * (joined.t1.y - joined.t2.y) > 0, '左右两列上下顺序一致，不出现交叉');
const mergedInputs = verify(
  [
    ['a', 0, 2217, 448, 477, 253.390625],
    ['b', 1344, 1457, 448, 281, 155.390625],
    ['c', 0, 3942, 448, 281, 155.390625],
    ['d', 1888, 537, 448, 281, 155.046875],
    ['e', 0, 3103, 640, 191, 110.390625],
    ['f', 0, 3787, 640, 91, 60.390625],
    ['g', 1888, -482, 360, 331, 180.40625],
  ].map(([id, x, y, w, h, port]) => ({ ...box(id, x, y, w, h), inY: port, outY: port })),
  [
    ['a', 'b'],
    ['c', 'g'],
    ['b', 'g'],
    ['e', 'g'],
    ['f', 'g'],
    ['c', 'd'],
    ['b', 'd'],
  ].map(([from, to]) => ({ from, to }))
);
assert.ok(
  Math.abs(mergedInputs.a.y + mergedInputs.a.outY - mergedInputs.b.y - mergedInputs.b.inY) <= 1,
  '多输入汇合不能挤歪旁边的一对一链路'
);
const nodes = [
  box('a', 700, 110, 300, 240),
  box('b', 20, 180, 190, 160),
  box('c', 40, 90, 220, 360),
  box('d', 80, 50, 260, 150),
  box('e', 10, 120, 400, 180),
  box('f', 90, 130, 120, 300),
];
const links = [
  ['a', 'b'],
  ['a', 'c'],
  ['b', 'd'],
  ['c', 'd'],
].map(([from, to]) => ({ from, to }));
const placed = verify(nodes, [...links, links[0], { from: 'missing', to: 'a' }]);
assert.deepEqual(plan(nodes, links.slice().reverse()), plan(nodes, links), '连线保存顺序不影响布局');
for (const { from, to } of links) assert.ok(placed[to].x >= placed[from].x + placed[from].w + 64, '连线从左到右');
assert.ok(
  placed.e.y > Math.max(...['a', 'b', 'c', 'd'].map((id) => placed[id].y + placed[id].h)),
  '孤立节点放在连线区下方'
);
verify(
  Array.from({ length: 17 }, (_, i) => box(String(i), i * 3, i * 2, 100 + i * 11, 70 + i * 8)),
  []
);
verify(nodes.slice(0, 3), [
  { from: 'a', to: 'b' },
  { from: 'b', to: 'c' },
  { from: 'c', to: 'a' },
  { from: 'b', to: 'b' },
]);
verify(nodes.slice(0, 2), [], [box('blocked', 0, 0, 1200, 900), box('blocked2', 0, 920, 1200, 700)]);
const chain = Array.from({ length: 1000 }, (_, i) => box(String(i), 0, 0));
const longPlan = plan(
  chain,
  chain.slice(1).map((n, i) => ({ from: String(i), to: n.id }))
);
assert.ok(
  longPlan.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)),
  '长链无需递归'
);
console.log('PASS 分层、分支汇合、孤立网格、不同大小、循环、障碍避让、重复整理与长链');

const dataDir = makeDataDir();
const profile = path.join(TMP, 'auto-arrange-' + Date.now());
const fixture = {
  version: 2,
  name: 'auto-arrange',
  seq: 6,
  view: { x: 0, y: 0, k: 1 },
  links: [
    { id: 'l1', from: 'a', to: 'b', toKey: 'in' },
    { id: 'l2', from: 'b', to: 'c', toKey: 'in' },
  ],
  groups: [{ id: 'g1', name: '保留分组', nodeIds: ['a', 'b'] }],
  nodes: [
    { id: 'a', type: 'text', x: 650, y: 110, w: 220, value: '提示词 A' },
    { id: 'b', type: 'image', x: 120, y: 180, w: 200, plain: true },
    {
      id: 'c',
      type: 'video',
      x: 430,
      y: 90,
      w: 200,
      plain: true,
      artifacts: [{ kind: 'video', url: 'data:video/mp4;base64,AAAA', filename: 'test.mp4' }],
    },
    { id: 'd', type: 'text', x: 650, y: 600, w: 240, value: '独立 D' },
    { id: 'e', type: 'text', x: 670, y: 640, w: 280, value: '独立 E' },
  ],
};
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
fs.writeFileSync(path.join(dataDir, 'projects', 'auto-arrange.json'), JSON.stringify(fixture));
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
try {
  chrome = await launchChrome({ port: await freePort(), profile });
  page = await newPage(chrome.port);
  await page.goto(server.base);
  await page.evaluate(`localStorage.setItem('infisheet-project', 'auto-arrange')`);
  await page.goto(server.base + '?auto-arrange#canvas');
  await page.waitFor(`document.querySelectorAll('#nodes .node').length === 5`);
  const positions = () =>
    page.evaluate(`Object.fromEntries([...document.querySelectorAll('#nodes .node')].map(el => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    return [el.dataset.id, [matrix.m41, matrix.m42]];
  }))`);
  const before = await positions();
  await page.evaluate(`window.originalPlayer = document.querySelector('#nodes video')`);
  const arrange = async () => {
    await page.click('#bar [data-act="all-tools"]');
    assert.ok(
      await page.evaluate(
        `[...document.querySelectorAll('.popmenu button')].some(b => /整理.*节点/.test(b.textContent))`
      ),
      '更多菜单提供自动整理'
    );
    await page.evaluate(
      `[...document.querySelectorAll('.popmenu button')].find(b => /整理.*节点/.test(b.textContent)).click()`
    );
  };
  await arrange();
  const after = await positions();
  assert.ok(after.a[0] < after.b[0] && after.b[0] < after.c[0]);
  const endpoints = await page.evaluate(`(() => {
    const center = key => { const r = document.querySelector('[data-port="' + key + '"]').getBoundingClientRect();
      return { x:r.x+r.width/2, y:r.y+r.height/2 }; };
    return [['a:out','b:in'], ['b:out','c:in']].map(([from,to]) => ({ from:center(from), to:center(to) }));
  })()`);
  assert.ok(
    endpoints.every((e) => e.to.x > e.from.x && Math.abs(e.to.y - e.from.y) <= 1),
    '浏览器中左右连线端口实际等高 ' + JSON.stringify(endpoints)
  );
  assert.notDeepEqual(after, before);
  assert.equal(
    await page.evaluate(`window.originalPlayer === document.querySelector('#nodes video')`),
    true,
    '移动时不重建播放器'
  );
  await page.screenshot(path.join(TMP, 'auto-arrange-all.png'));
  await page.key('z', { code: 'KeyZ', keyCode: 90, modifiers: 2 });
  assert.deepEqual(await positions(), before, '一次撤销恢复所有位置');
  await page.key('z', { code: 'KeyZ', keyCode: 90, modifiers: 10 });
  assert.deepEqual(await positions(), after, '支持重做');
  await page.key('z', { code: 'KeyZ', keyCode: 90, modifiers: 2 });
  await page.click('[data-id="d"] .node-title');
  await page.evaluate(`(() => {
    const el = document.querySelector('[data-id="e"] .node-title'), r = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, shiftKey: true, clientX:r.x+8, clientY:r.y+8 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles:true, button:0 }));
  })()`);
  assert.equal(await page.evaluate(`document.querySelectorAll('.node.selected').length`), 2);
  await arrange();
  const selected = await positions();
  for (const id of ['a', 'b', 'c']) assert.deepEqual(selected[id], before[id], '不移动未选中节点 ' + id);
  assert.notDeepEqual([selected.d, selected.e], [before.d, before.e]);
  await page.key('s', { code: 'KeyS', keyCode: 83, modifiers: 2 });
  await page.waitFor(`document.getElementById('saveState')?.textContent === '已保存'`);
  const saved = (await (await fetch(server.base + 'api/projects/auto-arrange')).json()).canvas;
  assert.deepEqual(saved.links, fixture.links);
  assert.deepEqual(saved.groups[0].nodeIds, fixture.groups[0].nodeIds);
  await page.goto(server.base + '?auto-arrange-reload#canvas');
  await page.waitFor(`document.querySelectorAll('#nodes .node').length === 5`);
  assert.deepEqual(await positions(), selected, '位置随画布保存');
  await page.click('[data-id="a"] .node-title');
  await arrange();
  assert.deepEqual(await positions(), selected, '仅选中一个节点时不擅自整理全部');
  await page.evaluate(`document.getElementById('stage').dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, clientX: 60, clientY: 160, button: 2
  }))`);
  assert.ok(
    await page.evaluate(
      `[...document.querySelectorAll('#canvasContextMenu button')].some(b => /整理.*节点/.test(b.textContent))`
    ),
    '空白处右键菜单提供入口'
  );
  await page.key('Escape', { code: 'Escape', keyCode: 27 });
  await page.screenshot(path.join(TMP, 'auto-arrange.png'));
  assert.deepEqual(
    page.errors.filter((e) => e.kind === 'exception'),
    []
  );
  console.log('PASS 菜单入口、选中范围、撤销重做、连线分组保留、保存重开与播放器身份');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop();
  rmDir(dataDir);
  rmDir(profile);
}
