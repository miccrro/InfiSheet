import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir();
const profile = path.join(TMP, 'video-options-' + Date.now());
const graph = {
  1: { class_type: 'Text', inputs: { text: '' } },
  2: { class_type: 'Sampler', inputs: { seed: 42 } },
  3: { class_type: 'Noise', inputs: { noise_seed: 42 } },
  4: { class_type: 'Sampler', inputs: { seed: ['3', 0] } },
};
const slots = [
  { kind: 'text', node: '1', input: 'text', value: '', key: '1.text' },
  ...['2.seed', '3.noise_seed', '4.seed'].map((key) => {
    const [node, input] = key.split('.');
    return { kind: 'seed', node, input, key, value: graph[node].inputs[input] };
  }),
];
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
fs.writeFileSync(
  path.join(dataDir, 'projects', 'video-options.json'),
  JSON.stringify({
    version: 2,
    name: 'video-options',
    seq: 2,
    groups: [],
    links: [],
    view: { x: 0, y: 0, k: 1 },
    nodes: [
      {
        id: 'v1',
        type: 'video',
        title: '视频',
        x: 250,
        y: 70,
        gen: { prompt: '测试视频种子', wf: 'lib:seed-video', videoType: 'text' },
      },
    ],
  })
);
const server = await startServer({ port: await freePort(), dataDir });
let chrome, page;
try {
  chrome = await launchChrome({ port: await freePort(), profile });
  page = await newPage(chrome.port);
  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
    const original = window.fetch;
    window.submittedGraphs = [];
    window.noSeedSlots = false;
    window.fetch = (url, init = {}) => {
      const endpoint = String(url), json = body => Promise.resolve(new Response(JSON.stringify(body),
        { headers: { 'Content-Type': 'application/json' } }));
      if (endpoint === '/api/library') return json({ ok: true, items: [{ name: 'seed-video',
        title: '种子测试视频', category: 'video', kinds: ['video'], video_type: 'text' }], categories: [], defaults: {} });
      if (endpoint.startsWith('/api/wf/resolve?')) return json({ ok: true, graph: ${JSON.stringify(graph)} });
      if (endpoint === '/api/analyze') return json({ ok: true,
        slots: ${JSON.stringify(slots)}.filter(s => !window.noSeedSlots || s.kind !== 'seed') });
      if (endpoint === '/api/run') {
        window.submittedGraphs.push(JSON.parse(init.body).graph);
        return json({ ok: true, prompt_id: 'seed-test-' + window.submittedGraphs.length });
      }
      if (endpoint.startsWith('/api/job?pid=seed-test-')) return json({ ok: true, status: 'success',
        completed: true, artifacts: [{ kind: 'video', filename: 'test.mp4', url: 'data:video/mp4;base64,AAAA' }] });
      return original(url, init);
    };
  })()`,
  });
  await page.goto(server.base);
  await page.evaluate(`localStorage.setItem('infisheet-project', 'video-options')`);
  await page.goto(server.base + '?video-options#canvas');
  await page.waitFor(`document.querySelector('.node.video .node-title')`);
  await page.click('.node.video .node-title');
  const openOptions = async () => {
    await page.click('.video-options-btn');
    await page.waitFor(`document.querySelector('.video-opts')`);
  };
  await openOptions();
  const surface = await page.evaluate(`getComputedStyle(document.querySelector('.video-opts')).backgroundColor`);
  assert.match(surface, /^rgb\(/, '画幅弹层必须是不透明的实色背景：' + surface);
  console.log('PASS 画幅弹层不透明');
  assert.equal(
    await page.evaluate(`document.querySelector('.video-opts [data-seed="random"]')?.classList.contains('on')`),
    true,
    '视频默认每次随机'
  );
  assert.equal(await page.evaluate(`document.querySelector('.video-opts [aria-label="固定种子"]')?.disabled`), true);
  await page.screenshot(path.join(TMP, 'video-options-random.png'), { selector: '.video-opts' });
  await page.click('.video-options-btn');
  const submit = async () => {
    const count = await page.evaluate('submittedGraphs.length');
    await page.click('.video-generator .gen-run');
    await page.waitFor(`submittedGraphs.length === ${count + 1}`);
    const sent = await page.evaluate(`submittedGraphs.at(-1)`);
    assert.deepEqual(sent['4'].inputs.seed, ['3', 0], '不能覆盖连线输入');
    await page.waitFor(`!document.querySelector('.video-generator .gen-run.busy')`);
    return sent;
  };
  const first = await submit(),
    second = await submit();
  for (const sent of [first, second]) {
    assert.ok(Number.isSafeInteger(sent['2'].inputs.seed) && sent['2'].inputs.seed >= 0);
    assert.equal(sent['2'].inputs.seed, sent['3'].inputs.noise_seed, '同一工作流所有种子一致');
  }
  assert.notEqual(first['2'].inputs.seed, second['2'].inputs.seed, '连续两次生成要换种子');
  await openOptions();
  await page.click('.video-opts [data-seed="fixed"]');
  assert.equal(
    await page.evaluate(`document.querySelector('.video-opts [aria-label="固定种子"]').value`),
    String(second['2'].inputs.seed),
    '切换固定时沿用上次实际提交的种子'
  );
  const setSeed = async (value) =>
    page.evaluate(`(() => {
    const input = document.querySelector('.video-opts [aria-label="固定种子"]');
    input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await setSeed('123456');
  await page.click('.video-options-btn');
  assert.equal((await submit())['2'].inputs.seed, 123456);
  assert.equal((await submit())['3'].inputs.noise_seed, 123456);
  await page.key('s', { code: 'KeyS', keyCode: 83, modifiers: 2 });
  await page.waitFor(`(async () => {
    const saved = await (await fetch('/api/projects/video-options')).json();
    return saved.canvas?.nodes?.[0]?.gen?.seedMode === 'fixed' && saved.canvas.nodes[0].gen.seed === 123456;
  })()`);
  await page.goto(server.base + '?reload-seed#canvas');
  await page.waitFor(`document.querySelector('.node.video .node-title')`);
  await page.click('.node.video .node-title');
  await openOptions();
  assert.equal(
    await page.evaluate(`document.querySelector('.video-opts [data-seed="fixed"]').classList.contains('on')`),
    true
  );
  assert.equal(await page.evaluate(`document.querySelector('.video-opts [aria-label="固定种子"]').value`), '123456');
  await setSeed('');
  await page.click('.video-options-btn');
  assert.equal((await submit())['2'].inputs.seed, 0, '固定种子留空按 0，不偷偷随机');
  await page.evaluate('window.noSeedSlots = true');
  assert.equal((await submit())['2'].inputs.seed, 42, '无种子插槽时保留原工作流');
  for (const width of [390, 1440]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 650, deviceScaleFactor: 1, mobile: false });
    // 缩小视口后节点可能留在画布屏外，这里单独验证弹层定位和滚动。
    await page.evaluate(`document.querySelector('.video-options-btn').click()`);
    await page.waitFor(`document.querySelector('.video-opts')`);
    const bounds = await page.evaluate(`(() => {
      const el = document.querySelector('.video-opts'), r = el.getBoundingClientRect();
      el.querySelector('[data-seed="fixed"]').scrollIntoView({ block: 'nearest' });
      return { x:r.x, right:r.right, y:r.y, bottom:r.bottom, overflow:el.scrollWidth-el.clientWidth };
    })()`);
    assert.ok(bounds.x >= 0 && bounds.right <= width && bounds.y >= 0 && bounds.bottom <= 650 && bounds.overflow <= 1);
    await page.screenshot(path.join(TMP, 'video-options-' + width + '.png'));
    await page.click('.video-opts [data-seed="fixed"]');
    await page.key('Escape', { code: 'Escape', keyCode: 27 });
  }
  assert.deepEqual(
    page.errors.filter((error) => error.kind === 'exception'),
    []
  );
  console.log('PASS 视频随机/固定种子、实际提交、多种子一致、连线保护、保存重开和窄屏滚动');
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop();
  rmDir(dataDir);
  rmDir(profile);
}
