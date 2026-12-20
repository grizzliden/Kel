/* Голосовая «сфера» из дизайн-системы Кэла: проекция волнистой сферической сетки
   и облака точек, раскрашенная градиентом акцента. Перенесено из прототипа без изменений формы. */
const { sin, cos, sqrt, PI, floor } = Math;
const resolution = 560, zoom = resolution / 300, total = resolution * resolution;
let geo: Float32Array | null = null;

function makeMesh() {
  const rings = 278, steps = 710, dust = 35000, n = rings * steps + dust;
  const v = new Float32Array(n * 17);
  let seed = 783026;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const jitter = () => random() + random() + random() - 1.5;
  let k = 0;
  for (let i = 0; i < n; i++) {
    const p = i < rings * steps;
    const u = p ? floor(i / steps) * PI * 2 / rings : random() * 2 * PI;
    const x = p ? cos((i % steps) * PI / steps) : random() * 2 - 1;
    const f = sqrt(1 - x * x), y = f * cos(u), z = f * sin(u), w = 1 - x * x;
    const a = 1.48 * cos(2.3 * y + 2.3 * x + z);
    const q = x * cos(a) - y * sin(a), e = x * sin(a) + y * cos(a);
    const A = q * 4 + z * 5 + e * 1.4, B = 3 * x + z * 2 - y * 1.2, C = 4 * x + 1.25 * z + 1;
    const D = 2.7 * x, E = x * 4 + z, j = random() > .78 ? 20 : 6;
    v[k++] = x; v[k++] = y; v[k++] = z;
    v[k++] = 9.6 * cos(A); v[k++] = -9.6 * sin(A);
    v[k++] = 3.6 * sin(B); v[k++] = -3.6 * cos(B);
    v[k++] = .35 * cos(C); v[k++] = -.35 * sin(C);
    v[k++] = 9 * sin(D); v[k++] = 9 * cos(D);
    v[k++] = 16 * sin(E) * w; v[k++] = 16 * cos(E) * w;
    v[k++] = p ? 0 : jitter() * j; v[k++] = p ? 0 : jitter() * j;
    v[k++] = p ? (.23 + .105 * sin(u) + (floor(i / steps) % 4 === 0 ? .16 : 0)) * (.55 + .85 * f) : (.34 + random() * 1.23) * (.84 + .32 * z);
    v[k++] = p ? 0 : random() * PI * 2;
  }
  return v;
}

function shade(palette: string[]) {
  const tmp = document.createElement('canvas'); tmp.width = tmp.height = resolution;
  const c = tmp.getContext('2d', { willReadFrequently: true })!;
  const g = c.createLinearGradient(zoom * 99, zoom * 91, zoom * 203, zoom * 224);
  palette.forEach((v, k) => g.addColorStop(k / (palette.length - 1), v));
  c.fillStyle = g; c.fillRect(0, 0, resolution, resolution);
  return c.getImageData(0, 0, resolution, resolution);
}

/** Запускает анимацию на canvas. level — функция громкости 0…1 (дыхание сферы). Возвращает стоп. */
export function runOrb(canvas: HTMLCanvasElement, palette: string[], opts: { still?: boolean; level?: () => number } = {}) {
  canvas.width = canvas.height = resolution;
  const ctx = canvas.getContext('2d')!;
  const im = shade(palette);
  const field = new Float32Array(total);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let raf = 0, stamp = 0, phase = 0, stopped = false;

  const frame = (t: number) => {
    if (!geo) geo = makeMesh();
    const a = geo, m = resolution;
    const cs = cos(t), sn = sin(t), ca = cos(.3 * t), sa = sin(.3 * t), ce = cos(.6 * t), se = sin(.6 * t);
    const lvl = opts.level ? Math.min(1, opts.level()) : 0;
    const breath = zoom * (.992 + .021 * sin(t * 1.8) + .05 * lvl), mid = m / 2;
    field.fill(0);
    for (let i = 0; i < a.length; i += 17) {
      const x = a[i], y = a[i + 1], z = a[i + 2];
      const R = 106 + a[i + 3] * ca + a[i + 4] * sa + a[i + 5] * cs + a[i + 6] * sn;
      const h = a[i + 7] * cs + a[i + 8] * sn;
      const e = a[i + 9] * cs + a[i + 10] * sn;
      const w = a[i + 11] * ce + a[i + 12] * se;
      let X = x * R + a[i + 13], Y = y * (R + e) * (1 - .49 * h * h) + z * R * h * (1 - h * h * .1666) + w + a[i + 14];
      if (a[i + 16]) { X += 1.8 * sin(t * 1.6 + a[i + 16]); Y += 1.9 * cos(t * 2 + a[i + 16]); }
      X = mid + X * breath; Y = mid + Y * breath;
      const xi = X | 0, yi = Y | 0;
      if (xi < 0 || xi >= m - 1 || yi < 0 || yi >= m - 1) continue;
      const k = yi * m + xi, dx = X - xi, dy = Y - yi, d = a[i + 15];
      field[k] += (1 - dx) * (1 - dy) * d; field[k + 1] += dx * (1 - dy) * d;
      field[k + m] += (1 - dx) * dy * d; field[k + m + 1] += dx * dy * d;
    }
    const data = im.data;
    for (let i = 0, k = 3; i < total; i++, k += 4) { const v = field[i]; data[k] = Math.min(255, 330 * v / (1 + .85 * v)); }
    ctx.putImageData(im, 0, 0);
  };
  const tick = (now: number) => {
    raf = 0;
    if (stopped || document.hidden) return;
    if (now - stamp > 35) {
      const speed = 1 + 2.2 * (opts.level ? Math.min(1, opts.level()) : 0);
      phase += Math.min(50, now - stamp) * .00038 * speed; stamp = now;
      frame(.46 + sin(phase) * .93);
    }
    raf = requestAnimationFrame(tick);
  };
  frame(.46);
  const wake = () => { if (!raf && !stopped && !opts.still && !reduced) raf = requestAnimationFrame(tick); };
  wake();
  document.addEventListener('visibilitychange', wake);
  return () => { stopped = true; cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', wake); };
}
