/* ==========================================================================
   Silk + glass engine
   One WebGL canvas behind the page draws two things:
   1. a flowing silk wallpaper (rendered small, into a texture), and
   2. every large glass surface of the page on top of it: clear glass that
      refracts the silk at its bezel (with a little colour dispersion), a lit
      lip whose highlight turns towards the pointer, a soft glow inside the
      bezel and a light white tint that keeps the text readable.
   The panels themselves then carry no backdrop-filter at all, so nothing
   has to be re-blurred while the background moves. Without WebGL, or with
   reduced transparency, the page keeps its CSS glass.
   ========================================================================== */
(() => {
  const host = document.querySelector('.glass-wallpaper');
  if (!host) return;
  const root = document.documentElement;
  const canvas = document.createElement('canvas');
  canvas.className = 'silk-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
  if (!gl) return;

  const reducedGlass = matchMedia('(prefers-reduced-transparency: reduce)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const hp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
  const precision = hp && hp.precision > 0 ? 'highp' : 'mediump';
  const N = Math.max(0, Math.min(24, Math.floor((gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) - 12) / 3)));

  /* ---------- shaders ---------- */
  const vert = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  const silkFrag = `
precision ${precision} float;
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
  vec3 col=mix(sky,pink,smoothstep(.3,.7,w.x));
  col=mix(col,lilac,smoothstep(.45,.8,w.y)*.9);
  col=mix(col,mint,smoothstep(.45,.75,q.y)*.9);
  col=mix(col,peach,smoothstep(.58,.85,f)*.85);
  float band=w.x*2.1+w.y*1.3+f*.9;
  col+=pow(.5+.5*sin(band*10.+T*5.),8.)*.24;
  col+=pow(.5+.5*sin(band*4.-T*3.),12.)*.16;
  col*=.9+.16*smoothstep(.25,.75,f);
  col=mix(col,vec3(1.),.14);
  gl_FragColor=vec4(col,1.);
}`;
  const glassFrag = `
precision ${precision} float;
#define N ${Math.max(N, 1)}
uniform sampler2D uBg;
uniform vec2 uView;uniform float uDpr;uniform int uCount;
uniform vec4 uRect[N];   // x, y, w, h in CSS px from the top left
uniform vec4 uShape[N];  // top radius, bottom radius, bezel width, refraction px
uniform vec4 uLook[N];   // white tint, lip strength, selected, -
uniform vec3 uPtr;       // pointer x, y, presence
vec3 bgAt(vec2 p){vec2 uv=p/uView;return texture2D(uBg,vec2(uv.x,1.-uv.y)).rgb;}
float sdBox(vec2 p,vec2 b,float rt,float rb){
  float r=p.y<0.?rt:rb;
  vec2 q=abs(p)-b+r;
  return min(max(q.x,q.y),0.)+length(max(q,0.))-r;
}
void main(){
  vec2 p=vec2(gl_FragCoord.x,uView.y*uDpr-gl_FragCoord.y)/uDpr;
  vec3 col=bgAt(p);
  for(int i=0;i<N;i++){
    if(i>=uCount)break;
    vec4 R=uRect[i],S=uShape[i],K=uLook[i];
    vec2 hb=R.zw*.5,c=R.xy+hb,q=p-c;
    float m=min(hb.x,hb.y),rt=min(S.x,m),rb=min(S.y,m);
    float d=sdBox(q,hb,rt,rb);
    if(d>1.)continue;
    vec2 g=vec2(sdBox(q+vec2(.75,0.),hb,rt,rb)-sdBox(q-vec2(.75,0.),hb,rt,rb),
                sdBox(q+vec2(0.,.75),hb,rt,rb)-sdBox(q-vec2(0.,.75),hb,rt,rb));
    vec2 nrm=g/max(length(g),1e-4);                 // outward normal
    float B=min(S.z,m*.9);
    float t=clamp(-d/B,0.,1.);                      // 0 on the lip, 1 on the flat face
    float k=1.-t;
    float bend=k*k*(1.+k)*.5;                       // a rounded bezel bends most at its lip
    // the bezel pulls what lies just beyond the edge in towards the centre
    vec2 off=nrm*S.w*bend;
    vec3 gc=vec3(bgAt(p+off*1.16).r,bgAt(p+off).g,bgAt(p+off*.84).b);
    float lum=dot(gc,vec3(.299,.587,.114));
    gc=mix(vec3(lum),gc,1.3)*1.03;                  // a touch more vivid through the glass
    gc=mix(gc,vec3(1.),K.x);                        // white tint for readable type
    gc=mix(gc,vec3(1.,.82,.92),K.z*.16);            // a selected tile blushes pink
    // light comes from the upper left, and turns towards the pointer when it is near
    vec2 L=normalize(vec2(-.5,-.86));
    vec2 toP=uPtr.xy-c;
    float near=uPtr.z*(1.-smoothstep(m*1.2,m*1.2+520.,length(toP)-m));
    L=normalize(mix(L,toP/max(length(toP),1.),near*.85));
    float f=dot(nrm,L);
    float lip=smoothstep(2.4,.2,-d);                // the 1-2 px rim of the slab
    float lit=pow(max(f,0.),2.2),back=pow(max(-f,0.),3.);
    gc+=lip*K.y*(.16+.62*lit+.30*back);
    gc+=bend*bend*(.07+.16*lit+.05*back);           // light caught inside the bezel
    gc*=1.-.05*smoothstep(1.6,3.5,-d)*(1.-smoothstep(3.5,8.,-d))*(.4+.6*max(-f,0.)); // the slab's thickness just inside the lip
    float cover=clamp(.5-d*uDpr,0.,1.);
    col=mix(col,gc,cover);
  }
  gl_FragColor=vec4(col,1.);
}`;
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('silk shader:', gl.getShaderInfoLog(s)); return null; }
    return s;
  };
  const program = frag => {
    const v = compile(gl.VERTEX_SHADER, vert), f = compile(gl.FRAGMENT_SHADER, frag);
    if (!v || !f) return null;
    const pr = gl.createProgram();
    gl.attachShader(pr, v); gl.attachShader(pr, f);
    gl.bindAttribLocation(pr, 0, 'p');
    gl.linkProgram(pr);
    return gl.getProgramParameter(pr, gl.LINK_STATUS) ? pr : null;
  };
  const silk = program(silkFrag);
  if (!silk) return;
  const glass = N ? program(glassFrag) : null;
  if (!glass) return;
  const U = (pr, names) => Object.fromEntries(names.map(n => [n, gl.getUniformLocation(pr, n)]));
  const su = U(silk, ['uRes', 'uTime', 'uDrift']);
  const gu = U(glass, ['uBg', 'uView', 'uDpr', 'uCount', 'uRect', 'uShape', 'uLook', 'uPtr']);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const fbo = gl.createFramebuffer();

  /* ---------- the glass surfaces, read from the page every frame ---------- */
  const KINDS = [
    ['.cover', { tint: .12, bezel: 30, refr: 22, lip: 1 }],
    ['.case-list .case-tab', { tint: .16, bezel: 20, refr: 14, lip: 1 }],
    ['.file-tab', { tint: .26, bezel: 12, refr: 8, lip: .8 }],
    ['.desk .studio-card', { tint: .3, bezel: 24, refr: 16, lip: 1 }],
    ['.notes > .studio-card', { tint: .32, bezel: 30, refr: 20, lip: 1 }],
    ['.sectitle h2', { tint: .2, bezel: 16, refr: 10, lip: .9 }],
    ['.foot', { tint: .16, bezel: 22, refr: 14, lip: 1 }]
  ];
  let items = [];
  const collect = () => {
    items = [];
    for (const [sel, o] of KINDS) for (const el of document.querySelectorAll(sel)) {
      const cs = getComputedStyle(el);
      items.push({ el, o, rt: parseFloat(cs.borderTopLeftRadius) || 0, rb: parseFloat(cs.borderBottomLeftRadius) || 0 });
    }
  };
  const rects = new Float32Array(Math.max(N, 1) * 4), shapes = new Float32Array(Math.max(N, 1) * 4), looks = new Float32Array(Math.max(N, 1) * 4);

  host.prepend(canvas);
  host.classList.add('silk-on');
  const glassOn = () => !reducedGlass.matches;
  const syncClass = () => root.classList.toggle('gl-glass', glassOn());
  syncClass();
  reducedGlass.addEventListener && reducedGlass.addEventListener('change', () => { syncClass(); kick(); });

  /* ---------- sizes ---------- */
  const BG_SCALE = 0.33;
  let vw = 0, vh = 0, dpr = 1, bw = 0, bh = 0;
  const resize = () => {
    vw = innerWidth; vh = innerHeight; dpr = Math.min(devicePixelRatio || 1, 1.5);
    const cw = Math.round(vw * dpr), ch = Math.round(vh * dpr);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    const nbw = Math.max(2, Math.round(vw * BG_SCALE)), nbh = Math.max(2, Math.round(vh * BG_SCALE));
    if (nbw !== bw || nbh !== bh) {
      bw = nbw; bh = nbh;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, bw, bh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  };

  /* ---------- drawing ---------- */
  let time = 18, dx = 0, dy = 0, tx = 0, ty = 0;
  const ptr = { x: -9999, y: -9999, on: 0, target: 0 };
  function drawSilk() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, bw, bh);
    gl.useProgram(silk);
    gl.uniform2f(su.uRes, bw, bh);
    gl.uniform1f(su.uTime, time);
    gl.uniform2f(su.uDrift, dx, dy - scrollY * .00035);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  function drawGlass() {
    let n = 0;
    if (glassOn()) for (const it of items) {
      if (n >= N) break;
      const r = it.el.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom < -8 || r.top > vh + 8 || r.right < -8 || r.left > vw + 8) continue;
      const o = it.o, i = n * 4;
      rects[i] = r.left; rects[i + 1] = r.top; rects[i + 2] = r.width; rects[i + 3] = r.height;
      shapes[i] = it.rt; shapes[i + 1] = it.rb; shapes[i + 2] = o.bezel; shapes[i + 3] = o.refr;
      const sel = it.el.getAttribute('aria-pressed') === 'true' ? 1 : 0;
      looks[i] = o.tint + sel * .08; looks[i + 1] = o.lip; looks[i + 2] = sel; looks[i + 3] = 0;
      n++;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(glass);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(gu.uBg, 0);
    gl.uniform2f(gu.uView, vw, vh);
    gl.uniform1f(gu.uDpr, canvas.width / vw);
    gl.uniform1i(gu.uCount, n);
    gl.uniform4fv(gu.uRect, rects);
    gl.uniform4fv(gu.uShape, shapes);
    gl.uniform4fv(gu.uLook, looks);
    gl.uniform3f(gu.uPtr, ptr.x, ptr.y, ptr.on);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* ---------- loop: the silk flows at 30 fps; scrolling and the pointer redraw at once ---------- */
  const flowing = () => root.dataset.motion !== 'off' && !reducedMotion.matches && !document.hidden;
  let raf = 0, last = 0, silkDirty = true, glassDirty = true;
  function frame(now) {
    raf = 0;
    const flow = flowing();
    if (flow && now - last >= 33) {
      time += Math.min(now - last, 100) / 1000;
      last = now;
      dx += (tx - dx) * .08; dy += (ty - dy) * .08;
      silkDirty = true;
    }
    const easing = Math.abs(ptr.on - ptr.target) > .01;
    if (easing) { ptr.on += (ptr.target - ptr.on) * .15; glassDirty = true; }
    if (silkDirty) { drawSilk(); silkDirty = false; glassDirty = true; }
    if (glassDirty) { drawGlass(); glassDirty = false; }
    if (flow || easing) raf = requestAnimationFrame(frame);
  }
  function kick(silkToo) {
    if (silkToo) silkDirty = true;
    glassDirty = true;
    if (!raf) { if (!last) last = performance.now(); raf = requestAnimationFrame(frame); }
  }

  addEventListener('scroll', () => kick(true), { passive: true });
  addEventListener('resize', () => { resize(); collect(); kick(true); });
  addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') return;
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.target = 1;
    tx = (e.clientX / vw - .5) * .18; ty = -(e.clientY / vh - .5) * .18;
    kick();
  }, { passive: true });
  document.addEventListener('pointerleave', () => { ptr.target = 0; kick(); });
  new MutationObserver(() => { last = performance.now(); kick(true); }).observe(root, { attributes: true, attributeFilter: ['data-motion'] });
  document.addEventListener('visibilitychange', () => { last = performance.now(); kick(true); });
  reducedMotion.addEventListener && reducedMotion.addEventListener('change', () => kick(true));
  // anything that moves a panel without scrolling (a card growing, a font arriving) redraws too
  let ro = 0;
  const relayout = () => { if (ro) return; ro = requestAnimationFrame(() => { ro = 0; collect(); kick(); }); };
  const boot = () => {
    collect();
    const obs = new ResizeObserver(relayout);
    obs.observe(document.body);
    items.forEach(it => obs.observe(it.el));
    document.addEventListener('transitionend', () => kick(), true);
    document.addEventListener('click', () => setTimeout(() => kick(), 0), true);
    if (document.fonts) document.fonts.ready.then(relayout);
    kick(true);
  };
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault(); cancelAnimationFrame(raf); raf = 0;
    host.classList.remove('silk-on'); root.classList.remove('gl-glass'); canvas.remove();
  });

  resize();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
