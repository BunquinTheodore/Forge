/**
 * Liquid metal rims for every button. One small WebGL canvas renders flowing chrome; each visible
 * button copies it into its own 2D canvas and cuts out the middle, so the page keeps a single extra
 * GL context however many buttons it has. Without WebGL the CSS ring in base.css stays in place.
 */
const TARGETS = '.btn, .chrome__cta, .offer__go, .chrome__toggle-icon, .chrome__close-icon, .footer__totop-icon';
const SOURCE_W = 360;
const SOURCE_H = 160;
const RIM = 4;              // css px of solid liquid around a button
const ICON_RIM = 3;
const SHEEN = 0.84;         // how much of the liquid is removed from the glass face (1 = all)
const FRAME_MS = 1000 / 30;
const MAX_DPR = 1.5;
const LOOP_SECONDS = 20 * Math.PI; // every time factor in the shader repeats on this period
const ICONS = '.chrome__toggle-icon, .chrome__close-icon, .footer__totop-icon';

const VERT = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';
const FRAG = `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
  #else
  precision mediump float;
  #endif
  uniform float t;
  void main() {
    vec2 p = gl_FragCoord.xy / 62.0;
    for (float i = 1.0; i < 4.0; i += 1.0) {
      p.x += 0.62 / i * sin(i * 1.9 * p.y + t * 0.9);
      p.y += 0.52 / i * cos(i * 1.4 * p.x + t * 0.7);
    }
    float band = sin(p.x * 2.1 + p.y * 1.7);
    float light = smoothstep(-0.75, 0.95, band);
    vec3 col = mix(vec3(0.09, 0.11, 0.13), vec3(0.74, 0.78, 0.82), light);
    col += pow(max(0.0, sin(p.y * 3.1 - p.x * 1.3)), 8.0) * 0.7;
    float ember = smoothstep(0.35, 1.0, sin(p.x * 1.1 - p.y * 0.8 + t * 0.5));
    col = mix(col, vec3(0.91, 0.36, 0.13) * (0.45 + light), ember * 0.75);
    gl_FragColor = vec4(col, 1.0);
  }
`;

function createSource() {
  const canvas = document.createElement('canvas');
  canvas.width = SOURCE_W;
  canvas.height = SOURCE_H;
  const gl = canvas.getContext('webgl', { antialias: false, depth: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, code] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const attr = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(attr);
  gl.vertexAttribPointer(attr, 2, gl.FLOAT, false, 0, 0);
  const time = gl.getUniformLocation(program, 't');
  return {
    canvas,
    draw(seconds) {
      gl.uniform1f(time, seconds);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}

function pill(ctx, x, y, w, h) {
  const r = Math.min(w, h) / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function paint(item, source) {
  const { el, canvas, ctx } = item;
  if (canvas.parentNode !== el) el.prepend(canvas); // a form may rewrite the button's label
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  const w = Math.round(item.width * dpr);
  const h = Math.round(item.height * dpr);
  if (!w || !h) return;
  // a disabled button holds still
  if (el.disabled && canvas.width === w && canvas.height === h) return;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const sw = Math.min(SOURCE_W, w / dpr);
  const sh = Math.min(SOURCE_H, h / dpr);
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(source, item.offset % (SOURCE_W - sw || 1), (item.offset * 3) % (SOURCE_H - sh || 1), sw, sh, 0, 0, w, h);
  // keep only the rim of the pill, with a faint reflection left on the glass face
  ctx.globalCompositeOperation = 'destination-in';
  pill(ctx, 0, 0, w, h);
  ctx.fill();
  const rim = item.rim * dpr;
  ctx.globalCompositeOperation = 'destination-out';
  ctx.globalAlpha = SHEEN;
  pill(ctx, rim, rim, w - rim * 2, h - rim * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

export function liquidMetal(device) {
  const { reducedMotion } = device;
  if (device.tier === 'low') return; // weak or data saving devices keep the CSS ring
  const elements = Array.from(document.querySelectorAll(TARGETS));
  if (!elements.length || !('IntersectionObserver' in window)) return;
  const source = createSource();
  if (!source) return;

  const visible = new Set();
  const items = new Map(elements.map((el, i) => {
    const canvas = document.createElement('canvas');
    canvas.className = 'liquid-rim';
    canvas.setAttribute('aria-hidden', 'true');
    const rim = el.matches(ICONS) ? ICON_RIM : RIM;
    return [el, { el, canvas, ctx: canvas.getContext('2d'), offset: i * 67, rim, width: 0, height: 0 }];
  }));

  let frame = 0;
  let last = 0;
  const render = (now) => {
    source.draw(moving ? (now / 1000) % LOOP_SECONDS : 4);
    visible.forEach((item) => paint(item, source.canvas));
  };
  const loop = (now) => {
    frame = 0;
    if (device.tier === 'low') { stop(); return; } // the stage governor gave up on this GPU
    if (!visible.size) return;
    if (now - last >= FRAME_MS) {
      last = now;
      render(now);
    }
    if (moving) frame = requestAnimationFrame(loop);
  };
  const wake = () => { if (!frame) frame = requestAnimationFrame(loop); };
  // repaint after a resize or a rewritten label, which matters when nothing is animating
  const repaint = () => { last = 0; wake(); };
  const resized = new ResizeObserver((entries) => {
    for (const { target, borderBoxSize } of entries) {
      const item = items.get(target);
      item.width = borderBoxSize[0].inlineSize;
      item.height = borderBoxSize[0].blockSize;
    }
    repaint();
  });
  // Hold still until the visitor does something, so the animation costs nothing while the page loads.
  let moving = false;
  const start = () => { moving = !reducedMotion; repaint(); };
  for (const type of ['pointermove', 'pointerdown', 'touchstart', 'wheel', 'keydown', 'scroll']) {
    window.addEventListener(type, start, { once: true, passive: true });
  }
  const rewritten = new MutationObserver(repaint);

  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const item = items.get(entry.target);
      if (entry.isIntersecting) visible.add(item);
      else visible.delete(item);
    }
    last = 0;
    if (visible.size) wake();
  });
  items.forEach(({ el, canvas }) => {
    el.prepend(canvas);
    io.observe(el);
    resized.observe(el);
    rewritten.observe(el, { childList: true });
  });
  document.documentElement.classList.add('has-liquid');

  // If the GPU drops the context, fall back to the CSS ring.
  source.canvas.addEventListener('webglcontextlost', stop);

  function stop() {
    io.disconnect();
    resized.disconnect();
    rewritten.disconnect();
    visible.clear();
    items.forEach(({ canvas }) => canvas.remove());
    document.documentElement.classList.remove('has-liquid');
  }
}
