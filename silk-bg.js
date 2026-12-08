/* ==========================================================================
   Flowing silk wallpaper
   A small WebGL shader paints slowly moving bands of colour with a satin
   sheen behind the glass. It renders at a fraction of screen resolution
   (the colours are soft, so nothing is lost when the browser scales it up),
   caps itself at 30 fps, stops when the tab is hidden or motion is off,
   and leaves the static CSS wallpaper in place when WebGL is unavailable.
   ========================================================================== */
(() => {
  const host = document.querySelector('.glass-wallpaper');
  if (!host) return;
  const root = document.documentElement;
  const canvas = document.createElement('canvas');
  canvas.className = 'silk-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
  if (!gl) return;

  const vert = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  const frag = `
precision mediump float;
uniform vec2 uRes;uniform float uTime;uniform vec2 uDrift;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h(i),h(i+vec2(1.,0.)),f.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<4;i++){v+=a*n(p);p=p*2.02+vec2(1.7,9.2);a*=.5;}return v;}
void main(){
  vec2 uv=gl_FragCoord.xy/uRes;
  vec2 p=(uv-.5)*vec2(uRes.x/uRes.y,1.)*1.35+uDrift;
  float T=uTime*.045;
  vec2 q=vec2(fbm(p+vec2(0.,T)),fbm(p+vec2(5.2,1.3)-T*.8));
  vec2 w=vec2(fbm(p+2.6*q+vec2(1.7,9.2)+T*1.2),fbm(p+2.6*q+vec2(8.3,2.8)-T));
  float f=fbm(p+2.4*w);
  vec3 pink=vec3(1.,.50,.76),peach=vec3(1.,.78,.50),lilac=vec3(.68,.56,1.),sky=vec3(.40,.70,1.),mint=vec3(.40,.90,.78);
  /* five hues, each owning a slice of the flow, so no one colour takes over */
  vec3 col=mix(sky,pink,smoothstep(.3,.7,w.x));
  col=mix(col,lilac,smoothstep(.45,.8,w.y)*.9);
  col=mix(col,mint,smoothstep(.45,.75,q.y)*.9);
  col=mix(col,peach,smoothstep(.58,.85,f)*.85);
  /* satin: thin bright folds running along the warped flow */
  float band=w.x*2.1+w.y*1.3+f*.9;
  float s=.5+.5*sin(band*10.+T*5.);
  col+=pow(s,8.)*.24;
  col+=pow(.5+.5*sin(band*4.-T*3.),12.)*.16;
  /* gentle shading in the folds gives the cloth depth */
  col*=.9+.16*smoothstep(.25,.75,f);
  col=mix(col,vec3(1.),.14);
  gl_FragColor=vec4(col,1.);
}`;
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, vert));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, frag));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const uRes = gl.getUniformLocation(prog, 'uRes');
  const uTime = gl.getUniformLocation(prog, 'uTime');
  const uDrift = gl.getUniformLocation(prog, 'uDrift');

  host.prepend(canvas);
  host.classList.add('silk-on');

  const SCALE = 0.33;
  const resize = () => {
    const w = Math.max(2, Math.round(innerWidth * SCALE)), h = Math.max(2, Math.round(innerHeight * SCALE));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
    gl.uniform2f(uRes, w, h);
  };
  resize();
  addEventListener('resize', () => { resize(); draw(); });

  /* the cloth drifts a little with the pointer and with scrolling */
  let tx = 0, ty = 0, dx = 0, dy = 0;
  addEventListener('pointermove', e => {
    tx = (e.clientX / innerWidth - .5) * .18;
    ty = -(e.clientY / innerHeight - .5) * .18;
  }, { passive: true });

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const moving = () => root.dataset.motion !== 'off' && !reduced.matches && !document.hidden;
  let time = 18, last = 0, raf = 0;
  const draw = () => {
    dx += (tx - dx) * .04; dy += (ty - dy) * .04;
    gl.uniform1f(uTime, time);
    gl.uniform2f(uDrift, dx, dy - scrollY * .00035);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const frame = now => {
    raf = 0;
    if (!moving()) return;
    if (now - last >= 33) {
      time += Math.min(now - last, 100) / 1000;
      last = now;
      draw();
    }
    raf = requestAnimationFrame(frame);
  };
  const start = () => {
    if (raf || !moving()) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  draw();
  start();
  new MutationObserver(() => { draw(); start(); }).observe(root, { attributes: true, attributeFilter: ['data-motion'] });
  document.addEventListener('visibilitychange', start);
  reduced.addEventListener && reduced.addEventListener('change', start);
  addEventListener('scroll', () => { if (!raf) draw(); }, { passive: true });
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; host.classList.remove('silk-on'); canvas.remove(); });
})();
