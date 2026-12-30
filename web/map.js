const font = '"Geist","Microsoft YaHei",sans-serif';
const METRES_PER_DEGREE = 111320;
const ratio = Math.cos(26 * Math.PI / 180);
const canvas = document.querySelector('#map');
const frame = document.querySelector('#map-frame');
const ctx = canvas.getContext('2d');
const scaleLabel = document.querySelector('#map-scale');
const credit = document.querySelector('#map-credit');
const picker = document.querySelector('#map-picker');
let scene = { paths: [], points: [], vehicles: [] };
let visible = [];
let visibleLabels = [];
let bounds;
let viewport = { center: [119.38, 26.03], scale: 800 };
let width = 0, height = 0;
let amap;
let onPick;
let drag;
let animation = 0;
let lastPaintAt = 0;
let paintQueued = false;
let amapScriptPromise;
let amapLoadedKey;

export function mapView(next, options = {}) {
  scene = next;
  if (options.fit) fit();
  if (options.focus) {
    if (amap) amap.panTo(options.focus, true);
    else {
      const [x, y] = project(options.focus);
      if (x < 50 || x > width - 65 || y < 44 || y > height - 42) viewport.center = options.focus;
    }
  }
  repaint();
}

function closePicker() { picker.hidden = true; }

function choose(x, y) {
  const label = visibleLabels.find(l => x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + 17);
  if (label) { onPick(label.point.id, label.point.mode); return; }
  const candidates = visible.map(p => ({ p, d: Math.hypot(p.x - x, p.y - y) }))
    .filter(p => p.d <= 16).sort((a, b) => a.d - b.d);
  if (!candidates.length) return;
  if (candidates.length === 1 || candidates[1].d - candidates[0].d > 7) {
    const { p } = candidates[0]; onPick(p.id, p.mode); return;
  }
  picker.replaceChildren();
  for (const { p } of candidates.slice(0, 10)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = ({ metro: '地铁', bus: '公交', rail: '国铁' }[p.mode] || '站点') + ' · ' + p.name;
    b.onclick = () => { closePicker(); onPick(p.id, p.mode); };
    picker.append(b);
  }
  picker.hidden = false;
  picker.style.left = Math.max(4, Math.min(x, width - picker.offsetWidth - 4)) + 'px';
  picker.style.top = Math.max(4, Math.min(y, height - picker.offsetHeight - 4)) + 'px';
  picker.firstElementChild.focus({ preventScroll: true });
}

function points() {
  return [...scene.points.filter(p => !p.ignoreFit).map(p => p.point), ...scene.paths.flatMap(path => path.points)].filter(Boolean);
}
function fit() {
  closePicker();
  const all = points();
  if (!all.length || !width || !height) return;
  bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of all) {
    bounds[0] = Math.min(bounds[0], x); bounds[1] = Math.min(bounds[1], y);
    bounds[2] = Math.max(bounds[2], x); bounds[3] = Math.max(bounds[3], y);
  }
  const [a, b, c, d] = bounds;
  const center = [(a + c) / 2, (b + d) / 2];
  viewport = { center, scale: Math.min((width - 100) / Math.max(0.012, (c - a) * ratio),
    (height - 82) / Math.max(0.012, d - b), 9500) };
  if (amap) {
    if (Math.max(c - a, d - b) < 0.015) amap.setZoomAndCenter(14, center);
    else amap.setBounds(new window.AMap.Bounds([a, b], [c, d]), true, [45, 70, 50, 55]);
  }
  repaint();
}
function project(point) {
  if (amap) {
    const p = amap.lngLatToContainer(point);
    return [p.getX(), p.getY()];
  }
  return [width / 2 + (point[0] - viewport.center[0]) * viewport.scale * ratio,
    height / 2 - (point[1] - viewport.center[1]) * viewport.scale];
}
function repaint() {
  if (paintQueued) return;
  paintQueued = true;
  animation = requestAnimationFrame(now => {
    paintQueued = false;
    if (now - lastPaintAt < 32) { repaint(); return; }
    lastPaintAt = now;
    paint();
  });
}
function background() {
  if (amap) return;
  ctx.fillStyle = '#eaf2f4';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#d9e7ea';
  ctx.lineWidth = 0.65;
  ctx.beginPath();
  const gap = Math.max(33, Math.min(75, viewport.scale * 0.035));
  const [x, y] = project([119.3, 26]);
  for (let xx = ((x % gap) + gap) % gap; xx < width; xx += gap) {
    ctx.moveTo(xx, 0); ctx.lineTo(xx, height);
  }
  for (let yy = ((y % gap) + gap) % gap; yy < height; yy += gap) {
    ctx.moveTo(0, yy); ctx.lineTo(width, yy);
  }
  ctx.stroke();
  ctx.fillStyle = '#637f8c';
  ctx.font = '600 11px ' + font;
  ctx.fillText('北 ↑', 15, 23);
}
function paint() {
  const dpr = devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  background();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const path of scene.paths) {
    if (!path.points.length) continue;
    ctx.globalAlpha = path.background ? .48 : path.rail ? .75 : path.dim ? .28 : .95;
    ctx.beginPath();
    path.points.forEach((point, index) => {
      const [x, y] = project(point);
      if (index) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    });
    if (!path.background && !path.rail) {
      ctx.strokeStyle = '#faffff'; ctx.lineWidth = 7; ctx.stroke();
    }
    ctx.strokeStyle = path.color;
    ctx.lineWidth = path.background ? 1 : path.rail ? 1.65 : 3.8;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  visible = [];
  const labels = visibleLabels = [];
  const cells = new Set();
  const localBus = Math.abs(project([119.31, 26])[0] - project([119.30, 26])[0]) > 50;
  const active = scene.points.filter(p => p.point).map(p => {
    const [x, y] = project(p.point);
    return { ...p, x, y };
  }).filter(p => p.x > -10 && p.x < width + 10 && p.y > -10 && p.y < height + 10);
  active.sort((a, b) => Number(!!a.selected) - Number(!!b.selected) || Number(!!a.important) - Number(!!b.important));
  for (const p of active) {
    if (p.dense && !p.selected) {
      const gap = localBus ? 7 : 12;
      const cell = Math.round(p.x / gap) + '/' + Math.round(p.y / gap);
      if (cells.has(cell)) continue;
      cells.add(cell);
    }
    const radius = p.selected ? 6.5 : p.important ? 4.5 : 2.8;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = p.selected ? p.color : '#fcffff';
    ctx.fill();
    ctx.strokeStyle = p.selected ? '#fff' : p.color;
    ctx.lineWidth = p.selected ? 2 : 1.4;
    ctx.stroke();
    if (p.selected) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
    visible.push(p);
  }
  for (const v of scene.vehicles) {
    const [x, y] = project(v.point);
    if (x < -30 || x > width + 30 || y < -30 || y > height + 30) continue;
    const size = v.rail || v.bus ? 18 : 13;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(v.direction === 1 ? Math.PI : 0);
    ctx.beginPath();
    ctx.roundRect(-size / 2, -size / 2, size, size, 5);
    ctx.fillStyle = v.color;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(-5, 2); ctx.lineTo(0, -5); ctx.lineTo(5, 2); ctx.closePath(); ctx.fill();
    ctx.restore();
    if (v.rail && v.train && x > 0 && x < width && y > 0 && y < height) {
      ctx.font = '600 10px ' + font;
      ctx.fillStyle = '#fff';
      ctx.fillRect(x + 7, y - 14, ctx.measureText(v.train).width + 6, 14);
      ctx.fillStyle = v.color;
      ctx.fillText(v.train, x + 10, y - 4);
    }
  }
  for (const p of visible.slice().reverse()) {
    if (!p.selected && !p.important && !scene.detail && !(p.dense && localBus)) continue;
    ctx.font = (p.selected ? '700 12px ' : '600 10px ') + font;
    const labelWidth = ctx.measureText(p.name).width + 10;
    const x = Math.max(3, Math.min(width - labelWidth - 4, p.x + 8));
    const y = Math.max(8, p.y - (p.selected ? 24 : 12));
    if (!p.selected && labels.some(l => x < l.x + l.w + 4 && x + labelWidth + 4 > l.x && y < l.y + 16 && y + 16 > l.y)) continue;
    labels.push({ x, y, w: labelWidth, point: p });
    ctx.beginPath();
    ctx.roundRect(x, y, labelWidth, 17, 4);
    ctx.fillStyle = p.selected ? '#133845' : '#f8fcfbee';
    ctx.fill();
    ctx.fillStyle = p.selected ? '#fff' : '#244859';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.name, x + 5, y + 8.5);
    ctx.textBaseline = 'alphabetic';
  }
  const pixelsPerKm = Math.abs(project([119.31 + 1000 / (ratio * METRES_PER_DEGREE), 26])[0] - project([119.31, 26])[0]);
  const unit = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20].findLast(km => km * pixelsPerKm < 70) || 0.1;
  scaleLabel.style.setProperty('--scale-width', Math.max(5, unit * pixelsPerKm) + 'px');
  scaleLabel.textContent = unit < 1 ? unit * 1000 + ' m' : unit + ' km';
}
function zoom(factor, x = width / 2, y = height / 2) {
  closePicker();
  if (amap) {
    const anchor = new window.AMap.Pixel(x, y);
    const point = amap.containerToLngLat(anchor);
    amap.setZoom(Math.max(3, Math.min(20, amap.getZoom() + Math.log2(factor))), true);
    const offset = amap.lngLatToContainer(point);
    amap.panBy(x - offset.getX(), y - offset.getY(), 0);
    return;
  }
  const old = viewport.scale;
  const next = Math.max(300, Math.min(40000, old * factor));
  viewport.center = [
    viewport.center[0] + (x - width / 2) * (1 / old - 1 / next) / ratio,
    viewport.center[1] - (y - height / 2) * (1 / old - 1 / next),
  ];
  viewport.scale = next;
  repaint();
}
function pan(dx, dy) {
  closePicker();
  if (amap) amap.panBy(dx, dy, 0);
  else {
    viewport.center = [viewport.center[0] - dx / (viewport.scale * ratio), viewport.center[1] + dy / viewport.scale];
    repaint();
  }
}
export function attachMap(pick) {
  onPick = pick;
  new ResizeObserver(() => {
    width = frame.clientWidth; height = frame.clientHeight;
    canvas.width = width * devicePixelRatio; canvas.height = height * devicePixelRatio;
    if (amap) amap.resize();
    fit();
  }).observe(frame);
  document.querySelector('#zoom-in').onclick = () => zoom(1.35);
  document.querySelector('#zoom-out').onclick = () => zoom(0.74);
  document.querySelector('#fit').onclick = fit;
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1);
    if (delta) zoom(Math.exp(-Math.max(-180, Math.min(180, delta)) * .0025), e.offsetX, e.offsetY);
  }, { passive: false });
  canvas.onpointerdown = e => {
    if (e.button !== 0 || drag) return;
    e.preventDefault();
    closePicker();
    drag = { id: e.pointerId, x: e.offsetX, y: e.offsetY, distance: 0 };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = e => {
    if (!drag) {
      const { offsetX: x, offsetY: y } = e;
      const overLabel = visibleLabels.some(l => x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + 17);
      canvas.style.cursor = overLabel || visible.some(p => Math.hypot(p.x - x, p.y - y) <= 16) ? 'pointer' : '';
      return;
    }
    if (drag.id !== e.pointerId) return;
    const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
    drag = { ...drag, x: e.offsetX, y: e.offsetY, distance: drag.distance + Math.hypot(dx, dy) };
    if (drag.distance >= 5) pan(dx, dy);
  };
  canvas.onpointercancel = e => {
    if (drag?.id === e.pointerId) drag = null;
  };
  canvas.onlostpointercapture = e => { if (drag?.id === e.pointerId) drag = null; };
  canvas.onpointerup = e => {
    if (drag?.id !== e.pointerId) return;
    if (drag.distance < 5) choose(e.offsetX, e.offsetY);
    canvas.releasePointerCapture?.(e.pointerId);
    drag = null;
  };
  canvas.onkeydown = e => {
    const delta = { ArrowLeft: [55, 0], ArrowRight: [-55, 0], ArrowUp: [0, 55], ArrowDown: [0, -55] }[e.key];
    if (delta) { e.preventDefault(); pan(...delta); }
    if (['=', '+', '-'].includes(e.key)) { e.preventDefault(); zoom(e.key === '-' ? .74 : 1.35); }
  };
  picker.onkeydown = e => { if (e.key === 'Escape') { closePicker(); canvas.focus(); } };
}

export async function setupAmap(key, options = {}) {
  if (!key) return false;
  window._AMapSecurityConfig = options.securityCode
    ? { securityJsCode: options.securityCode }
    : { serviceHost: location.origin + '/_AMapService' };
  try {
    if (!window.AMap || amapLoadedKey !== key) {
      amapScriptPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const timer = setTimeout(() => { script.remove(); amapScriptPromise = null; reject(new Error('AMap timeout')); }, 12000);
        script.src = 'https://webapi.amap.com/maps?v=2.0&key=' + encodeURIComponent(key);
        script.onload = () => { clearTimeout(timer); if (window.AMap) { amapLoadedKey = key; resolve(); } else reject(new Error('AMap unavailable')); };
        script.onerror = () => { clearTimeout(timer); amapScriptPromise = null; reject(new Error('AMap load')); };
        document.head.append(script);
      });
      await amapScriptPromise;
    }
    if (amap) { amap.destroy(); amap = null; }
    const instance = new window.AMap.Map('amap', { viewMode: '2D', center: viewport.center,
      zoom: 10, mapStyle: 'amap://styles/whitesmoke', animateEnable: false, resizeEnable: true });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { instance.destroy(); reject(new Error('AMap timeout')); }, 9000);
      instance.on('complete', () => { clearTimeout(timer); resolve(); });
    });
    amap = instance;
    for (const event of ['mapmove', 'zoomchange', 'moveend', 'zoomend', 'resize']) amap.on(event, repaint);
    credit.textContent = '© 高德地图';
    fit();
    return true;
  } catch {
    return false;
  }
}
