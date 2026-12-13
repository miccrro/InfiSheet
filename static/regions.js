/* 区域条件编辑器：保留 ComfyUI 的原生 BOUNDING_BOXES 数据格式。 */
(() => {
  'use strict';
  const unwrap = (value) => Array.isArray(value) ? value : value?.__value__ || [];
  const source = (graph, link) => Array.isArray(link) ? graph[String(link[0])] : null;
  const FRAME_COLORS = ['#22d3ee', '#ffc857', '#ff7bac', '#a3e635', '#fb923c', '#c4a5ff'];

  function syncLoops(graph, validate = false) {
    for (const loop of Object.values(graph)) {
      if (loop.class_type !== 'StartLoop' || loop.inputs.mode !== 'For') continue;
      const seed = source(graph, loop.inputs.initial_iteration_value);
      if (seed?.class_type !== 'CreateList') continue;
      const queue = source(graph, seed.inputs['inputs.input1']);
      if (queue?.class_type !== 'ConvertArrayToString') continue;
      const boxes = source(graph, queue.inputs.array);
      if (boxes?.class_type !== 'CreateBoundingBoxes' || queue.inputs.array[1] !== 2) continue;
      const count = unwrap(boxes.inputs.editor_state).length;
      if (validate && !count) throw new Error('请至少添加一个区域后再生成');
      loop.inputs['mode.max_iteration'] = count;
    }
  }

  function editor(node, slot, changed, preview, stageTarget, binding) {
    const graph = node.graph;
    const target = graph[slot.node];
    const root = document.createElement('section');
    root.className = 'region-editor';
    root.setAttribute('aria-label', '区域条件编辑器');
    root.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    root.addEventListener('click', (ev) => ev.stopPropagation());
    root.addEventListener('keydown', (ev) => {
      if (ev.key === 'Delete' && !ev.target.closest('input, textarea, select, [contenteditable="true"]')) {
        ev.preventDefault(); deleteSelected();
      }
      ev.stopPropagation();
    });
    root.addEventListener('wheel', (ev) => ev.stopPropagation(), { passive: true });
    if (stageTarget && !binding) root.classList.add('region-inplace');
    const boxes = structuredClone(unwrap(node.values?.[slot.key] ?? target.inputs.editor_state));
    const frameColors = boxes.map((_, i) => binding?.colors?.[i] || FRAME_COLORS[i % FRAME_COLORS.length]);
    let selected = boxes.length ? 0 : -1;
    if (binding && Number.isInteger(binding.selected)) selected = Math.max(-1, Math.min(boxes.length - 1, binding.selected));
    const size = (name) => Math.max(1, Number(node.values?.[`${slot.node}.${name}`] ?? target.inputs[name]) || 1024);
    const width = size('width'), height = size('height');
    const toolbar = document.createElement('div');
    toolbar.className = 'region-toolbar';
    const count = document.createElement('span');
    const thumbnails = document.createElement('div');
    thumbnails.className = 'region-thumbnails';
    thumbnails.setAttribute('role', 'group');
    thumbnails.setAttribute('aria-label', '选择区域缩略图');
    thumbnails.addEventListener('wheel', (ev) => {
      if (thumbnails.scrollWidth <= thumbnails.clientWidth) return;
      ev.preventDefault(); ev.stopPropagation();
      thumbnails.scrollLeft += ev.deltaX || ev.deltaY;
    }, { passive: false });
    const thumbnailImage = binding && preview ? new Image() : null;
    if (thumbnailImage) {
      thumbnailImage.onload = () => renderThumbnails();
      thumbnailImage.src = preview;
    }
    const stage = document.createElement('div');
    stage.className = 'region-stage';
    stage.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    stage.addEventListener('dblclick', (ev) => ev.stopPropagation());
    stage.style.aspectRatio = `${width} / ${height}`;
    const bg = source(graph, target.inputs.background);
    if (preview || bg?.class_type === 'LoadImage') {
      const image = document.createElement('img');
      const bgId = target.inputs.background?.[0];
      const filename = node.values?.[`${bgId}.image`] ?? bg?.inputs.image;
      image.src = preview || `/api/view?filename=${encodeURIComponent(filename)}&type=input`;
      image.alt = '区域布局参考图';
      image.draggable = false;
      image.onerror = () => { image.hidden = true; hint.textContent = '参考图无法加载，仍可编辑区域坐标。'; };
      stage.append(image);
    }
    const overlay = document.createElement('div');
    overlay.className = 'region-overlay';
    stage.append(overlay);
    const hint = document.createElement('p');
    hint.textContent = '点“新增区域”或在空白处拖出框。拖动框移动，拖右下角缩放；列表顺序为从底层到上层。';
    const list = document.createElement('select');
    list.setAttribute('aria-label', '选择区域');
    list.onchange = () => { selected = Number(list.value); render(); };
    const fields = document.createElement('div');
    fields.className = 'region-fields';
    function button(text, action) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = text; b.onclick = action;
      return b;
    }
    function persist() {
      binding?.onColors?.(frameColors.slice());
      node.values ||= {};
      node.values[slot.key] = { __value__: structuredClone(boxes) };
      target.inputs.editor_state = structuredClone(node.values[slot.key]);
      // 本地修改优先，避免上游旧的初始化状态覆盖编辑结果。
      syncLoops(graph);
      for (const [id, item] of Object.entries(graph)) {
        if (item.class_type === 'StartLoop' && typeof item.inputs['mode.max_iteration'] === 'number') {
          const key = `${id}.mode.max_iteration`;
          if (key in node.values) node.values[key] = item.inputs['mode.max_iteration'];
        }
      }
      changed();
    }
    function add(box = { x: width / 4, y: height / 4, width: width / 2, height: height / 2 }) {
      frameColors.push(FRAME_COLORS.find((color) => !frameColors.includes(color)) || FRAME_COLORS[boxes.length % FRAME_COLORS.length]);
      boxes.push({ ...box, metadata: { type: 'obj', text: '', desc: '', palette: [] } });
      selected = boxes.length - 1; persist(); render();
    }
    toolbar.append(binding ? thumbnails : count);
    if (!stageTarget) toolbar.append(button('新增区域', () => add()));
    function focusSelected() {
      if (binding) overlay.querySelector('.region-box.selected')?.focus({ preventScroll: true });
    }
    function deleteSelected() {
      if (selected < 0) return false;
      boxes.splice(selected, 1); frameColors.splice(selected, 1); selected = Math.min(selected, boxes.length - 1);
      render(); persist(); focusSelected(); return true;
    }
    root.deleteSelected = deleteSelected;
    if (!binding) toolbar.append(button('删除区域', deleteSelected));
    if (stageTarget && !binding) {
      const close = button('×', () => { root.hidden = true; });
      close.setAttribute('aria-label', '收起区域编辑'); toolbar.append(close);
    }
    function placeEditor() {
      if (!stageTarget || binding || selected < 0) return;
      const box = boxes[selected];
      const w = stageTarget.clientWidth || 320, h = stageTarget.clientHeight || 320;
      const ew = Math.max(1, Math.min(280, w - 16)), eh = Math.max(1, Math.min(300, h - 16));
      const x = box.x / width * w, y = box.y / height * h;
      root.style.setProperty('--region-editor-width', `${ew}px`);
      root.style.setProperty('--region-editor-height', `${eh}px`);
      root.style.left = `${Math.max(8, Math.min(w - ew - 8, x)) - x}px`;
      root.style.top = `${Math.max(8, Math.min(h - eh - 8, y + 20)) - y}px`;
    }
    function paint() {
      if (stageTarget && !binding) root.remove();
      overlay.replaceChildren();
      boxes.forEach((box, i) => {
        const el = document.createElement(stageTarget ? 'div' : 'button');
        if (stageTarget) { el.tabIndex = 0; el.setAttribute('role', 'group'); }
        else el.type = 'button';
        el.className = `region-box${i === selected ? ' selected' : ''}`;
        el.setAttribute('aria-label', `区域 ${i + 1}`);
        el.style.cssText = `left:${box.x / width * 100}%;top:${box.y / height * 100}%;width:${box.width / width * 100}%;height:${box.height / height * 100}%`;
        if (binding) el.style.setProperty('--region-color', frameColors[i]);
        el.textContent = String(i + 1);
        el.onclick = (ev) => { ev.stopPropagation(); selected = i; render(); focusSelected(); };
        el.onkeydown = (ev) => {
          if (ev.key === 'Enter') { ev.stopPropagation(); selected = i; render(); focusSelected(); }
        };
        const handle = document.createElement('span'); handle.className = 'region-resize';
        el.append(handle);
        if (binding) {
          const close = button('×', (ev) => { ev.stopPropagation(); selected = i; deleteSelected(); });
          close.className = 'region-close';
          close.innerHTML = icon('close');
          close.title = '删除此区域（Del）';
          close.setAttribute('aria-label', `删除区域 ${i + 1}`);
          close.onpointerdown = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
          close.onkeydown = (ev) => {
            ev.stopPropagation();
            if (ev.key === 'Delete') { ev.preventDefault(); selected = i; deleteSelected(); }
          };
          el.append(close);
        }
        if (stageTarget && !binding && i === selected) el.append(root);
        el.onpointerdown = (ev) => gesture(ev, i, ev.target === handle ? 'resize' : 'move');
        overlay.append(el);
      });
      count.textContent = binding ? (selected < 0 ? '整体要求' : `区域 ${selected + 1} / ${boxes.length}`)
        : stageTarget ? `区域 ${selected + 1}` : `${boxes.length} 个区域 · 循环自动跟随`;
      count.title = `${boxes.length} 个区域，循环自动跟随`;
      placeEditor();
    }
    function field(label, input) {
      const wrap = document.createElement('label'); wrap.textContent = label; wrap.append(input); fields.append(wrap);
      return input;
    }
    function render() {
      paint(); list.replaceChildren(); fields.replaceChildren();
      if (binding) renderThumbnails();
      if (stageTarget && !binding) root.hidden = selected < 0;
      if (binding) binding.onSelect(selected, boxes[selected]);
      boxes.forEach((box, i) => {
        const opt = document.createElement('option'); opt.value = String(i);
        opt.textContent = `区域 ${i + 1} · ${box.metadata?.text || box.metadata?.desc || '未填写描述'}`;
        opt.selected = i === selected; list.append(opt);
      });
      list.disabled = !boxes.length;
      if (selected < 0) { if (!binding) fields.textContent = '还没有区域，添加一个框开始编辑。'; return; }
      const box = boxes[selected]; box.metadata ||= { type: 'obj', text: '', desc: '', palette: [] };
      if (binding) return; // 智能编辑只使用底部描述输入框。
      const type = field('区域类型', document.createElement('select'));
      for (const [value, label] of [['obj', '画面元素'], ['text', '文字']]) {
        const option = document.createElement('option'); option.value = value; option.textContent = label; type.append(option);
      }
      type.value = box.metadata.type;
      type.onchange = () => { box.metadata.type = type.value; persist(); };
      for (const [key, label] of [['desc', '区域描述'], ['text', '画面中的文字']]) {
        if (binding && key === 'desc') continue;
        const input = field(label, document.createElement('textarea')); input.value = box.metadata[key] || '';
        input.onchange = () => { box.metadata[key] = input.value; persist(); };
      }
      for (const [key, label] of [['x', '左侧位置'], ['y', '顶部位置'], ['width', '宽度'], ['height', '高度']]) {
        if (stageTarget) continue;
        const input = field(label, document.createElement('input')); input.type = 'number'; input.value = Math.round(box[key]); input.min = key === 'width' || key === 'height' ? 1 : 0;
        input.max = key === 'x' || key === 'width' ? width : height;
        input.onchange = () => {
          box[key] = Math.round(Number(input.value) || Number(input.min));
          clamp(box); persist(); render();
        };
      }
      const palette = document.createElement('div'); palette.className = 'region-palette';
      field('配色', palette);
      (box.metadata.palette || []).forEach((color, i) => {
        const input = document.createElement('input'); input.type = 'color'; input.value = color;
        input.setAttribute('aria-label', `颜色 ${i + 1}`);
        input.onchange = () => { box.metadata.palette[i] = input.value; persist(); };
        palette.append(input, button(`删除颜色 ${i + 1}`, () => { box.metadata.palette.splice(i, 1); persist(); render(); }));
      });
      palette.append(button('添加颜色', () => { (box.metadata.palette ||= []).push('#ffffff'); persist(); render(); }));
      for (const [label, delta] of [['下移一层', -1], ['上移一层', 1]]) {
        if (stageTarget) continue;
        const b = button(label, () => {
          const other = selected + delta;
          [boxes[selected], boxes[other]] = [boxes[other], boxes[selected]];
          [frameColors[selected], frameColors[other]] = [frameColors[other], frameColors[selected]];
          selected = other; persist(); render();
        });
        b.disabled = selected + delta < 0 || selected + delta >= boxes.length; fields.append(b);
      }
    }
    function renderThumbnails() {
      const previousScroll = thumbnails.scrollLeft;
      thumbnails.replaceChildren();
      for (const [i, box] of boxes.entries()) {
        const item = document.createElement('div');
        item.className = 'region-thumbnail-item';
        const b = button('', () => { selected = i; render(); });
        b.className = 'region-thumbnail';
        b.style.setProperty('--region-color', frameColors[i]);
        b.setAttribute('aria-label', `编辑区域 ${i + 1} 的提示词`);
        b.setAttribute('aria-pressed', String(selected === i));
        b.title = `区域 ${i + 1}`;
        const canvas = document.createElement('canvas');
        canvas.width = 144; canvas.height = 104;
        if (thumbnailImage?.complete && thumbnailImage.naturalWidth) {
          const scale = Math.min(canvas.width / box.width, canvas.height / box.height);
          const w = box.width * scale, h = box.height * scale;
          canvas.getContext('2d').drawImage(thumbnailImage,
            box.x / width * thumbnailImage.naturalWidth, box.y / height * thumbnailImage.naturalHeight,
            box.width / width * thumbnailImage.naturalWidth, box.height / height * thumbnailImage.naturalHeight,
            (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
        }
        const number = document.createElement('span');
        number.textContent = String(i + 1);
        const close = button('×', (ev) => {
          ev.stopPropagation(); selected = i; deleteSelected();
        });
        close.className = 'region-thumbnail-close';
        close.innerHTML = icon('close');
        close.title = `删除区域 ${i + 1}`;
        close.setAttribute('aria-label', close.title);
        b.append(canvas, number); item.append(b, close); thumbnails.append(item);
      }
      thumbnails.scrollLeft = previousScroll;
      requestAnimationFrame(() => {
        const active = thumbnails.children[selected];
        if (!active || !thumbnails.isConnected) return;
        const left = active.offsetLeft - thumbnails.offsetLeft;
        if (left < thumbnails.scrollLeft) thumbnails.scrollLeft = left;
        else if (left + active.offsetWidth > thumbnails.scrollLeft + thumbnails.clientWidth) {
          thumbnails.scrollLeft = left + active.offsetWidth - thumbnails.clientWidth;
        }
      });
    }
    function clamp(box) {
      box.x = Math.max(0, Math.min(width - 1, Math.round(box.x)));
      box.y = Math.max(0, Math.min(height - 1, Math.round(box.y)));
      box.width = Math.max(1, Math.min(width - box.x, Math.round(box.width)));
      box.height = Math.max(1, Math.min(height - box.y, Math.round(box.height)));
    }
    function gesture(ev, index, mode) {
      if (ev.button !== 0) return;
      ev.preventDefault(); ev.stopPropagation(); selected = index;
      if (stageTarget && !binding) root.hidden = true;
      const bounds = stage.getBoundingClientRect();
      const start = { x: (ev.clientX - bounds.left) / bounds.width * width, y: (ev.clientY - bounds.top) / bounds.height * height };
      const initial = { ...boxes[index] };
      const capture = stage; capture.setPointerCapture(ev.pointerId);
      const move = (e) => {
        const dx = (e.clientX - ev.clientX) / bounds.width * width;
        const dy = (e.clientY - ev.clientY) / bounds.height * height;
        const box = boxes[index];
        if (mode === 'move') {
          box.width = initial.width; box.height = initial.height;
          box.x = Math.max(0, Math.min(width - box.width, Math.round(initial.x + dx)));
          box.y = Math.max(0, Math.min(height - box.height, Math.round(initial.y + dy)));
        }
        else if (mode === 'draw') { box.x = Math.min(start.x, start.x + dx); box.y = Math.min(start.y, start.y + dy); box.width = Math.abs(dx); box.height = Math.abs(dy); }
        else { box.width = initial.width + dx; box.height = initial.height + dy; }
        clamp(box); paint();
      };
      const finish = () => {
        capture.removeEventListener('pointermove', move);
        capture.removeEventListener('pointerup', finish);
        capture.removeEventListener('pointercancel', finish);
        if (capture.hasPointerCapture(ev.pointerId)) capture.releasePointerCapture(ev.pointerId);
        persist(); render(); focusSelected();
      };
      capture.addEventListener('pointermove', move); capture.addEventListener('pointerup', finish); capture.addEventListener('pointercancel', finish);
    }
    overlay.onpointerdown = (ev) => {
      if (ev.target !== overlay || ev.button !== 0) return;
      const r = stage.getBoundingClientRect();
      add({ x: (ev.clientX - r.left) / r.width * width, y: (ev.clientY - r.top) / r.height * height, width: 1, height: 1 });
      gesture(ev, selected, 'draw');
    };
    root.append(toolbar);
    if (!stageTarget) root.append(hint);
    if (stageTarget) stageTarget.append(stage);
    else root.append(stage);
    if (!stageTarget) root.append(list);
    if (binding) {
      root.setDescription = (value) => {
        if (selected < 0) return;
        boxes[selected].metadata ||= { type: 'obj', text: '', desc: '', palette: [] };
        boxes[selected].metadata.desc = value; persist();
      };
    } else root.append(fields);
    render();
    if (stageTarget && !binding) {
      requestAnimationFrame(placeEditor);
      const resize = new ResizeObserver(() => {
        if (!stage.isConnected) { resize.disconnect(); return; }
        placeEditor();
      });
      resize.observe(stageTarget);
    }
    return root;
  }
  function capture(graph) {
    return Object.fromEntries(Object.entries(graph).filter(([, n]) => n.class_type === 'CreateBoundingBoxes')
      .map(([id, n]) => [id, structuredClone(n.inputs.editor_state)]));
  }
  function apply(graph, saved, dimensions) {
    for (const [id, value] of Object.entries(saved || {})) {
      if (graph[id]?.class_type === 'CreateBoundingBoxes') graph[id].inputs.editor_state = structuredClone(value);
      if (graph[id]?.class_type === 'CreateBoundingBoxes' && dimensions) {
        graph[id].inputs.width = dimensions.w;
        graph[id].inputs.height = dimensions.h;
      }
    }
  }
  function prepareSmart(graph) {
    for (const node of Object.values(graph)) {
      if (node.class_type !== 'BuildJsonPromptIdeogram') continue;
      Object.assign(node.inputs, {
        high_level_description: 'Edit the reference image according to the region descriptions. Preserve its identity, composition and all areas without requested changes.',
        background: 'Preserve the background of the reference image unless a region explicitly requests a change.',
        style: 'art_style', 'style.art_style': 'Match the visual style and materials of the reference image.',
        aesthetics: 'Match the reference image.', lighting: 'Preserve the reference lighting unless explicitly requested otherwise.',
        medium: 'Match the reference image.', color_palette: { __value__: [] },
      });
    }
  }
  // Match the patch's boundary colors to the original with a smooth harmonic
  // correction, preserving the generated detail instead of fading the subject.
  function harmonize(base, patch, mask, width, height) {
    const build = (w, h, diff, inside) => {
      let values = new Float32Array(diff);
      if (w > 24 && h > 24) {
        const cw = Math.ceil(w / 2), ch = Math.ceil(h / 2);
        const small = new Float32Array(cw * ch * 3), domain = new Uint8Array(cw * ch);
        for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
          const p = y * cw + x;
          let count = 0, all = 1;
          for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
            if (x * 2 + dx >= w || y * 2 + dy >= h) continue;
            const q = (y * 2 + dy) * w + x * 2 + dx;
            all &= inside[q]; count++;
            for (let c = 0; c < 3; c++) small[p * 3 + c] += diff[q * 3 + c];
          }
          domain[p] = all;
          for (let c = 0; c < 3; c++) small[p * 3 + c] /= count;
        }
        const coarse = build(cw, ch, small, domain);
        for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
          const p = y * w + x;
          if (!inside[p]) continue;
          const fx = x / 2, fy = y / 2, x0 = Math.floor(fx), y0 = Math.floor(fy);
          const x1 = Math.min(cw - 1, x0 + 1), y1 = Math.min(ch - 1, y0 + 1);
          const tx = fx - x0, ty = fy - y0;
          for (let c = 0; c < 3; c++) {
            values[p * 3 + c] = (1 - ty) * ((1 - tx) * coarse[(y0 * cw + x0) * 3 + c] + tx * coarse[(y0 * cw + x1) * 3 + c])
              + ty * ((1 - tx) * coarse[(y1 * cw + x0) * 3 + c] + tx * coarse[(y1 * cw + x1) * 3 + c]);
          }
        }
      }
      const steps = w <= 24 || h <= 24 ? 160 : 40;
      for (let step = 0; step < steps; step++) {
        for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
          const p = y * w + x;
          if (!inside[p]) continue;
          for (let c = 0; c < 3; c++) {
            const k = p * 3 + c;
            values[k] = (values[k - 3] + values[k + 3] + values[k - w * 3] + values[k + w * 3]) / 4;
          }
        }
      }
      return values;
    };
    const diff = new Float32Array(width * height * 3), inside = new Uint8Array(width * height);
    for (let p = 0; p < inside.length; p++) {
      inside[p] = mask[p * 4 + 3] > 127 ? 1 : 0;
      for (let c = 0; c < 3; c++) diff[p * 3 + c] = base[p * 4 + c] - patch[p * 4 + c];
    }
    const correction = build(width, height, diff, inside);
    for (let p = 0; p < inside.length; p++) {
      if (!inside[p]) continue;
      for (let c = 0; c < 3; c++) patch[p * 4 + c] += correction[p * 3 + c];
    }
  }
  window.RegionConditions = { editor, syncLoops, capture, apply, prepareSmart, harmonize };
})();
