(() => {
  'use strict';
  window.mountFloatCover = function mountFloatCover({ hero, canvas, controls = null }) {
  const status = controls?.status;
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) return () => {};
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const manifest = window.FLOAT_ASSETS;
  const listeners = new AbortController();
  const on = (target, type, handler, options) => target.addEventListener(type, handler, { ...options, signal: listeners.signal });
  let disposed = false;
  const { Engine, Composite, Bodies, Body, Constraint, Vector } = Matter;
  const engine = Engine.create({ positionIterations: 8, velocityIterations: 8, constraintIterations: 3, enableSleeping: false });
  engine.gravity.x = 0; engine.gravity.y = 0;
  let width = 0, height = 0, dpr = 1, pieces = [], walls = [], images = [];
  let lastActivity = performance.now(), sink = 0, water = 0, clock = 0;
  let lastFrame = 0, accumulator = 0, frameId = 0, visible = false, ready = false;
  let drag = null, pending = null, lastScroll = scrollY, lastPointerWake = 0;
  const dialogs = controls?.dialogs ?? [];
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, f) => a + (b - a) * f;
  const random = (a, b) => a + Math.random() * (b - a);
  // Speed-only tuning: retain drag damping, collision response and the 5-second idle delay.
  const motion = { driftForce: 1.9, driftPace: 1.35, returnForce: 1.8, sinkForce: 2 };
  const blocked = () => disposed || document.hidden || !visible || dialogs.some(d => d.open);
  function pause() {
    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;
    lastFrame = 0;
    endDrag(); cancelPending();
  }
  function wake() { lastActivity = performance.now(); }
  function imageCenter(piece) {
    const offset = Vector.rotate(piece.offset, piece.body.angle);
    return { x: piece.body.position.x + offset.x, y: piece.body.position.y + offset.y };
  }
  function makePiece(spec, index, scale) {
    const w = spec.referenceWidth * scale;
    const h = w * spec.height / spec.width;
    const parts = spec.parts.map(part => {
      const vertices = part.map(([x, y]) => ({ x: (x - .5) * w, y: (y - .5) * h }));
      const center = Matter.Vertices.centre(vertices);
      return Body.create({ position: center, vertices, density: .001, friction: .45, frictionStatic: .65, restitution: .18 });
    });
    const body = Body.create({ parts, frictionAir: .025, friction: .4, frictionStatic: .7, restitution: .18, label: 'sticker-' + spec.id });
    const offset = { x: -body.position.x, y: -body.position.y };
    const mobile = width < 640;
    // Keep visible-size ratios intact; recompose rather than crop the nine stickers on phones.
    const mobileStarts = [[.22,.64],[.55,.80],[.79,.62],[.22,.21],[.47,.18],[.76,.22],[.13,.86],[.87,.35],[.72,.88]];
    const start = mobile ? mobileStarts[index] : spec.start;
    const x = width * start[0], y = height * start[1];
    Body.setPosition(body, { x: x - offset.x, y: y - offset.y });
    Body.setAngle(body, random(-.07, .07));
    Body.setVelocity(body, { x: random(-.35,.35) * motion.driftForce, y: random(-.2,.2) * motion.driftForce });
    const piece = { body, spec, image: images[index], w, h, offset, phase: random(0,Math.PI*2), targetY: y, targetX: x };
    body.floatPiece = piece;
    return piece;
  }
  function resize() {
    if (!images.length) return;
    endDrag(); cancelPending();
    const oldWidth = width, oldHeight = height;
    const previous = pieces.map(p => ({ center: imageCenter(p), angle: p.body.angle, velocity: p.body.velocity, targetY: p.targetY, targetX: p.targetX }));
    const rect = hero.getBoundingClientRect();
    width = Math.round(rect.width); height = Math.round(rect.height);
    if (!width || !height) return;
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width*dpr); canvas.height = Math.round(height*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);
    Composite.clear(engine.world, false); Engine.clear(engine);
    const widthScale = width / manifest.reference.width;
    const heightScale = height / manifest.reference.height;
    // In narrow frames, use both dimensions and cap the width of the largest stickers.
    const scale = height > width
      ? Math.min(Math.sqrt(widthScale * heightScale), widthScale * 1.4)
      : Math.min(widthScale, heightScale) * (width < 640 ? 1.07 : 1);
    pieces = manifest.items.map((spec,index) => makePiece(spec,index,scale));
    pieces.forEach((piece,index) => {
      const prev = previous[index];
      if (prev && oldWidth && oldHeight) {
        const x = prev.center.x/oldWidth*width, y = prev.center.y/oldHeight*height;
        Body.setAngle(piece.body, prev.angle);
        const offset = Vector.rotate(piece.offset, prev.angle);
        Body.setPosition(piece.body, { x: x-offset.x, y: y-offset.y });
        Body.setVelocity(piece.body, { x:prev.velocity.x, y:prev.velocity.y });
        piece.targetY=prev.targetY/oldHeight*height; piece.targetX=prev.targetX/oldWidth*width;
      }
      keepInside(piece, true);
    });
    const t = 180;
    const wallOptions = { isStatic:true, friction:.5, restitution:.18, label:'viewport-wall' };
    walls = [Bodies.rectangle(-t/2,height/2,t,height+t*2,wallOptions),Bodies.rectangle(width+t/2,height/2,t,height+t*2,wallOptions),Bodies.rectangle(width/2,-t/2,width+t*2,t,wallOptions),Bodies.rectangle(width/2,height+t/2,width+t*2,t,wallOptions)];
    Composite.add(engine.world, [...walls,...pieces.map(p=>p.body)]);
    if (controls?.hint) controls.hint.textContent = reduced ? '已开启减弱动态 · 可拖动贴纸 · 自动漂浮已暂停' : width < 640 ? '长按贴纸后拖动 · 上下滑动搅水 · 静置 5 秒沉底' : '拖动贴纸 · 松手有惯性 · 静置 5 秒缓慢沉底';
    draw();
  }
  function keepInside(piece, immediate = false) {
    const { body } = piece;
    const b = body.bounds;
    const dx = b.min.x < 2 ? 2-b.min.x : b.max.x > width-2 ? width-2-b.max.x : 0;
    const dy = b.min.y < 2 ? 2-b.min.y : b.max.y > height-2 ? height-2-b.max.y : 0;
    if ((dx || dy) && (immediate || b.min.x < -5 || b.max.x > width+5 || b.min.y < -5 || b.max.y > height+5)) {
      Body.translate(body,{x:dx,y:dy});
      if (!immediate) Body.setVelocity(body,{x:dx ? -body.velocity.x*.2 : body.velocity.x,y:dy ? -body.velocity.y*.2 : body.velocity.y});
    }
  }
  function step(dt = 1/60) {
    clock += dt;
    const idle = (performance.now()-lastActivity)/1000;
    const desiredSink = reduced ? 0 : clamp((idle-5)/2,0,1);
    sink = lerp(sink,desiredSink,1-Math.exp(-dt*2));
    water *= Math.exp(-dt*2.4);
    pieces.forEach(p => {
      const b=p.body;
      if (reduced) {
        b.frictionAir=.09;
      } else {
        b.frictionAir=.025 + sink*.016;
        const floatAx = Math.sin(clock*.42*motion.driftPace+p.phase)*.000008*motion.driftForce + (p.targetX-b.position.x)*.000000025*motion.returnForce;
        const floatAy = (p.targetY-b.position.y)*.00000014*motion.returnForce + Math.sin(clock*.66*motion.driftPace+p.phase)*.000006*motion.driftForce;
        const ax = floatAx*(1-sink) + Math.sin(p.phase)*water*.000002;
        const ay = floatAy*(1-sink) + .00006*motion.sinkForce*sink + water*.000012;
        Body.applyForce(b,b.position,{x:b.mass*ax,y:b.mass*ay});
        b.torque += b.inertia * Math.sin(clock*.38+p.phase)*.00000065*(1-sink);
      }
      if (drag?.piece!==p) {
        Body.setVelocity(b,{x:clamp(b.velocity.x,-13,13),y:clamp(b.velocity.y,-13,13)});
        Body.setAngularVelocity(b,clamp(b.angularVelocity,-.055,.055));
      }
    });
    Engine.update(engine,dt*1000);
    pieces.forEach(p=>keepInside(p));
  }
  function draw() {
    ctx.clearRect(0,0,width,height);
    const order = drag ? [...pieces.filter(p=>p!==drag.piece),drag.piece] : pieces;
    order.forEach(p => {
      ctx.save(); ctx.translate(p.body.position.x,p.body.position.y); ctx.rotate(p.body.angle);
      ctx.drawImage(p.image,p.offset.x-p.w/2,p.offset.y-p.h/2,p.w,p.h);
      ctx.restore();
    });
    const text = reduced ? '减弱动态模式' : drag ? '正在拖动 · 松手继续漂浮' : Math.abs(water)>.3 ? '水流正在搅动' : sink>.8 ? '缓慢沉底 · 移动或滚动唤醒' : sink>.12 ? '水流渐静 · 开始下沉' : '自由漂浮 · 彼此碰撞';
    if (status && status.textContent!==text) status.textContent=text;
    hero.dataset.state = drag ? 'dragging' : sink>.8 ? 'sinking' : 'floating';
  }
  function frame(now) {
    frameId=0;
    if (!ready || blocked()) { lastFrame=0; return; }
    if (lastFrame) accumulator += Math.min((now-lastFrame)/1000,.05);
    lastFrame=now;
    while (accumulator>=1/60) { step(); accumulator-=1/60; }
    draw(); frameId=requestAnimationFrame(frame);
  }
  function start() { if (!frameId && ready && !blocked()) { lastFrame=0; accumulator=0; frameId=requestAnimationFrame(frame); } }
  function point(e) {
    const r=canvas.getBoundingClientRect();
    return {x:(e.clientX-r.left)*width/r.width,y:(e.clientY-r.top)*height/r.height};
  }
  function pick(at) {
    for (let i=pieces.length-1;i>=0;i--) {
      const p=pieces[i];
      const local=Vector.rotate(Vector.sub(at,p.body.position),-p.body.angle);
      const u=(local.x-p.offset.x)/p.w+.5, v=(local.y-p.offset.y)/p.h+.5;
      if (u<0 || v<0 || u>=1 || v>=1) continue;
      const m=p.spec.mask;
      if (m.bits[Math.floor(v*m.height)*m.width+Math.floor(u*m.width)]==='1') return p;
    }
    return null;
  }
  function beginDrag(piece,at,pointerId) {
    wake();
    // Matter tracks subsequent angle deltas, so the initial anchor is world-oriented.
    const local=Vector.sub(at,piece.body.position);
    const constraint=Constraint.create({ pointA:at, bodyB:piece.body, pointB:local, stiffness:.16, damping:.14, length:0 });
    Composite.add(engine.world,constraint);
    drag={piece,constraint,pointerId,at,lastAt:performance.now(),velocity:{x:0,y:0}};
    try { canvas.setPointerCapture(pointerId); } catch { /* Keyboard or synthetic input has no capture. */ }
    canvas.style.cursor='grabbing'; canvas.style.touchAction='none';
  }
  function endDrag() {
    if (!drag) return;
    Composite.remove(engine.world,drag.constraint);
    // Use a bounded release impulse instead of teleporting objects through each other.
    const v=performance.now()-drag.lastAt>120 ? {x:0,y:0} : drag.velocity;
    Body.setVelocity(drag.piece.body,{x:clamp(v.x,-10,10),y:clamp(v.y,-10,10)});
    try { canvas.releasePointerCapture(drag.pointerId); } catch { /* Capture may already be cancelled. */ }
    drag=null; canvas.style.cursor=''; canvas.style.touchAction='pan-y'; wake();
  }
  function cancelPending() {
    if (!pending) return;
    clearTimeout(pending.timer); pending=null;
    if (!drag) canvas.style.touchAction='pan-y';
  }
  on(canvas,'pointerdown',e=>{
    if (e.button!==0 || drag || pending || !ready || blocked()) return;
    wake(); const at=point(e), piece=pick(at);
    if (!piece) return;
    if (e.pointerType==='touch') {
      // A stationary long press starts dragging. Moving first remains native page scrolling.
      pending={piece,at,pointerId:e.pointerId,clientX:e.clientX,clientY:e.clientY};
      pending.timer=setTimeout(()=>{
        if (!pending) return;
        const p=pending; pending=null; beginDrag(p.piece,p.at,p.pointerId);
      },300);
    } else { e.preventDefault(); beginDrag(piece,at,e.pointerId); }
  });
  on(canvas,'pointermove',e=>{
    if (!ready || blocked()) return;
    const at=point(e);
    if (pending && pending.pointerId===e.pointerId && Math.hypot(e.clientX-pending.clientX,e.clientY-pending.clientY)>8) cancelPending();
    if (drag && drag.pointerId===e.pointerId) {
      if (e.cancelable) e.preventDefault();
      const now=performance.now(), elapsed=Math.max(8,now-drag.lastAt);
      drag.velocity={x:lerp(drag.velocity.x,(at.x-drag.at.x)/elapsed*16.667,.45),y:lerp(drag.velocity.y,(at.y-drag.at.y)/elapsed*16.667,.45)};
      drag.at=at; drag.lastAt=now; drag.constraint.pointA=at; wake();
    } else if (e.pointerType!=='touch') canvas.style.cursor=pick(at)?'grab':'';
  },{passive:false});
  ['pointerup','pointercancel','lostpointercapture'].forEach(type=>on(canvas,type,e=>{
    if (pending?.pointerId===e.pointerId) cancelPending();
    if (drag?.pointerId===e.pointerId) endDrag();
  }));
  on(canvas,'contextmenu',e=>e.preventDefault());
  // Prevent native scrolling only after the stationary long press has armed a drag.
  on(canvas,'touchmove',e=>{if (drag && e.cancelable) e.preventDefault();},{passive:false});
  on(controls ? document : hero,'pointermove',()=>{
    const now=performance.now();
    if (now-lastPointerWake>120 && !blocked()) { lastPointerWake=now; wake(); }
  },{passive:true});
  function stir(delta) {
    if (reduced || !ready || blocked()) return;
    wake(); water=clamp(water-delta*.028,-5,5);
  }
  on(window,'scroll',()=>{const delta=scrollY-lastScroll; lastScroll=scrollY; if (delta) stir(delta);},{passive:true});
  on(controls ? window : hero,'wheel',e=>stir(e.deltaY*.22),{passive:true});
  on(window,'keydown',e=>{if (!blocked() && ['ArrowUp','ArrowDown','PageUp','PageDown',' '].includes(e.key)) wake();});
  if (controls) {
    on(controls.reset,'click',()=>{
      endDrag(); cancelPending(); lastActivity=performance.now(); sink=0; water=-1; clock=0;
      const old=pieces; pieces=[]; resize();
      if (!pieces.length) pieces=old;
      start();
    });
    function openDialog(dialog) { pause(); dialog.showModal(); }
    const [detail, reference] = dialogs;
    on(controls.details,'click',()=>openDialog(detail));
    on(controls.showReference,'click',()=>openDialog(reference));
    on(controls.resume,'click',()=>detail.close());
    dialogs.forEach(dialog=>{
      on(dialog.querySelector('.dialog-close'),'click',()=>dialog.close());
      on(dialog,'close',()=>{wake();start();});
      on(dialog,'click',e=>{const r=dialog.getBoundingClientRect(); if (e.target===dialog && (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)) dialog.close();});
    });
  }
  on(document,'visibilitychange',()=>{if (document.hidden) pause(); else {wake();start();}});
  const observer=new IntersectionObserver(entries=>{
    if (disposed) return;
    visible=entries[0].isIntersecting;
    if (visible) { lastScroll=scrollY; if (!controls) wake(); start(); }
    else pause();
  },{threshold:.01});
  observer.observe(hero);
  let resizeTimer;
  const resizeObserver=new ResizeObserver(()=>{
    if (disposed) return;
    clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{resize();start();},100);
  });
  resizeObserver.observe(hero);
  async function load() {
    try {
      const loaded=await Promise.all(manifest.items.map(spec=>new Promise((resolve,reject)=>{
        const image=new Image(); image.onload=()=>resolve(image); image.onerror=()=>reject(new Error('零件 '+spec.id+' 加载失败')); image.src=spec.src;
      })));
      if (disposed) return;
      images=loaded; resize(); ready=true; wake(); start();
      // Deterministic hooks used only when explicitly running the local validation harness.
      if (window.__FLOAT_TEST__) window.__floatTest={engine,step,draw,pick,resize,wake,stir,beginDrag,endDrag,get pieces(){return pieces;},get size(){return{width,height};},get state(){return{sink,water,dragging:!!drag,running:!!frameId};},idle(seconds){lastActivity=performance.now()-seconds*1000;}};
    } catch (e) {
      if (disposed) return;
      if (controls?.error) { controls.error.hidden=false; controls.error.textContent='交互资源未能载入，请刷新页面重试。'+e.message; }
      if (status) status.textContent='资源载入失败';
      console.error(e);
    }
  }
  load();
  return () => {
    if (disposed) return;
    disposed=true; pause(); listeners.abort();
    observer.disconnect(); resizeObserver.disconnect(); clearTimeout(resizeTimer);
    Composite.clear(engine.world, false); Engine.clear(engine);
    pieces=[]; walls=[]; images=[];
  };
  };

  const demoHero = document.querySelector('#hero');
  if (demoHero) {
    const get = id => document.getElementById(id);
    window.mountFloatCover({ hero: demoHero, canvas: get('floatCanvas'), controls: {
      status: get('status'), error: get('loadError'), hint: get('inputHint'), reset: get('reset'),
      details: get('details'), showReference: get('showReference'), resume: get('resume'),
      dialogs: [get('detailDialog'), get('referenceDialog')],
    } });
  }
})();
