import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, newPage, stopChrome } from './cdp.mjs';
import { TMP, freePort, makeDataDir, startServer, rmDir } from './lib/server.mjs';

const dataDir = makeDataDir(),
  profile = path.join(TMP, 'workflow-label-' + Date.now());
const longName = 'pi-H3-1_5-Spark-SM89-参考生视频-超长工作流名称测试';
const shortName = '短工作流';
const items = ['image', 'video'].flatMap((type) =>
  [false, true].map((short) => ({
    name: type + (short ? '-short' : '-label'),
    title: short ? shortName : longName,
    category: type === 'image' ? 'txt2img' : 'video',
    kinds: [type],
    video_type: 'omni',
  }))
);
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ setup_done: true }));
for (const type of ['image', 'video'])
  fs.writeFileSync(
    path.join(dataDir, 'projects', type + '.json'),
    JSON.stringify({
      version: 2,
      name: type,
      seq: 2,
      groups: [],
      links: [],
      view: { x: 0, y: 0, k: 1 },
      nodes: [
        {
          id: 'n1',
          type,
          title: type,
          x: 300,
          y: 100,
          gen: { prompt: '', wf: 'lib:' + type + '-label', videoType: 'omni' },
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
    window.fetch = (url, ...args) => String(url) === '/api/library'
      ? Promise.resolve(new Response(JSON.stringify({ ok: true, items: ${JSON.stringify(items)}, categories: [], defaults: {} }), { headers: { 'Content-Type': 'application/json' } }))
      : original(url, ...args);
  })()`,
  });
  await page.goto(server.base);
  const widths = {};
  for (const type of ['image', 'video']) {
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.evaluate(`localStorage.setItem('infisheet-project', '${type}')`);
    await page.goto(server.base + '?workflow-label=' + type + '#canvas');
    await page.waitFor(`document.querySelector('.wfsel .gm-btn')?.title.includes(${JSON.stringify(longName)})`);
    await page.click('.node-title');
    for (const width of [1440, 768, 390]) {
      await page.send('Emulation.setDeviceMetricsOverride', {
        width,
        height: 1000,
        deviceScaleFactor: 1,
        mobile: false,
      });
      const measured = await page.evaluate(`(() => {
        const box = document.querySelector('.wfsel'), button = box.querySelector('.gm-btn');
        const label = button.querySelector(':scope > span:not(.gensel-icon)'), s = getComputedStyle(label);
        return { width: box.getBoundingClientRect().width, bar: box.closest('.gen-bar').getBoundingClientRect().width,
          clipped: label.scrollWidth > label.clientWidth, ellipsis: s.textOverflow, nowrap: s.whiteSpace,
          title: button.title, icon: box.querySelector('.gensel-icon').getBoundingClientRect().width,
          caret: box.querySelector('.gm-caret').getBoundingClientRect().width };
      })()`);
      assert.ok(
        measured.width <= 181 && measured.width <= measured.bar * 0.35 + 1,
        type + '/' + width + ': 工作流占用与图片一致 ' + JSON.stringify(measured)
      );
      assert.ok(
        measured.clipped && measured.ellipsis === 'ellipsis' && measured.nowrap === 'nowrap',
        type + '/' + width + ': 长名称省略'
      );
      assert.equal(measured.title, longName, '完整名称仍能悬停查看');
      assert.ok(
        measured.icon >= 17 && measured.caret >= 6,
        type + '/' + width + ': 图标和箭头不被挤掉 ' + JSON.stringify(measured)
      );
      widths[type + '/' + width] = measured.width;
    }
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.screenshot(path.join(TMP, 'workflow-label-' + type + '.png'), { selector: '.gen-panel .gen-bar', scale: 2 });
    await page.click('.wfsel .gm-btn');
    await page.waitFor(`document.querySelector('.popmenu')`);
    assert.ok(
      await page.evaluate(`document.querySelector('.popmenu').textContent.includes(${JSON.stringify(longName)})`),
      '菜单保留完整工作流名称'
    );
    await page.evaluate(
      `[...document.querySelectorAll('.popmenu button')].find(el => el.textContent.trim() === ${JSON.stringify(shortName)}).click()`
    );
    await page.waitFor(`document.querySelector('.wfsel .gm-btn').title === ${JSON.stringify(shortName)}`);
  }
  for (const width of [1440, 768, 390])
    assert.ok(Math.abs(widths['image/' + width] - widths['video/' + width]) <= 1, width + ': 图像和视频选项等宽');
  assert.deepEqual(
    page.errors.filter((e) => e.kind === 'exception'),
    []
  );
  console.log(
    'PASS workflow labels: image/video widths match, ellipsis, full tooltip/menu, icons, short-name selection and responsive layout'
  );
} finally {
  if (page) await page.close();
  if (chrome) await stopChrome(chrome);
  await server.stop();
  rmDir(dataDir);
  rmDir(profile);
}
