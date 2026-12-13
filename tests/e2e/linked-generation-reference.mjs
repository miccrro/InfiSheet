import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../static/app.js', import.meta.url), 'utf8');
const start = source.indexOf('    // 普通图生图 / 高清：');
const end = source.indexOf('\n    }', source.indexOf('节点图片上传失败', start)) + '\n    }'.length;
const uploadCurrentImage = source.slice(start, end);

async function references(links, options = {}) {
  const picked = [];
  const context = {
    state: { links }, n: { id: 'generated' }, g: {}, picked,
    needMask: false, bake: null, srcURL: 'current.png',
    wfNow: { image: true, category: 'img2img' },
    ensureUploaded: async () => 'current.png',
    ensureRefUploaded: async () => 'current.png',
    canceled: () => false, labelOf: () => '当前图片',
    flash: (message) => { throw new Error(message); }, bail: () => {},
    ...options,
  };
  await vm.runInNewContext(`(async () => { ${uploadCurrentImage} })()`, context);
  return picked.map((ref) => ref.name);
}

assert.deepEqual(await references([{ from: 'image', to: 'generated', toKey: 'in' }]), [], '有图片连入时不自动上传自身图片');
assert.deepEqual(await references([{ from: 'text', to: 'generated', toKey: 'in' }]), [], '有文本连入时不自动上传自身图片');
assert.deepEqual(await references([]), ['current.png'], '没有连入节点时保留原来的图生图行为');
assert.deepEqual(await references([{ from: 'generated', to: 'other', toKey: 'in' }]), ['current.png'], '只有输出连线时不影响自身图生图');
assert.deepEqual(await references([], { wfNow: { image: false, category: 'txt2img' } }), [], '文生图仍不上传自身图片');
console.log('linked generation references: passed');
