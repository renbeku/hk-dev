(function(){
  const root=document.documentElement, nav=document.querySelector('.bottom-nav')||root, phone=document.getElementById('phone')||document.body;
  const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
  const calm=matchMedia('(prefers-reduced-motion:reduce)').matches;

  /* ---------- living light: tilt, finger, scroll and a slow idle drift move every highlight ---------- */
  const L={x:.28,y:.12,vx:0,vy:0};
  let ptr=null,ptrT=-1e9,tilt=null,wrote=0,px=-1,py=-1;
  addEventListener('pointermove',e=>{if(e.pointerType!=='mouse')return;const r=phone.getBoundingClientRect();
    ptr={x:clamp((e.clientX-r.left)/r.width,0,1),y:clamp((e.clientY-r.top)/r.height,0,1)};ptrT=performance.now()},{passive:true});
  addEventListener('deviceorientation',e=>{if(e.gamma==null||e.beta==null)return;
    tilt={x:clamp(.28+e.gamma/90,0,1),y:clamp(.12+(e.beta-45)/140,0,.6)}},{passive:true});
  // прокрутка «толкает» свет: блики на стекле слегка уплывают и пружинят обратно
  let sy=new WeakMap();
  addEventListener('scroll',e=>{const t=e.target===document?document.scrollingElement:e.target;if(!t||!root.classList.contains('lg27'))return;
    const p=sy.get(t);const y=t.scrollTop||0;sy.set(t,y);if(p==null)return;L.vy+=clamp((y-p)*.004,-.6,.6)},{passive:true,capture:true});
  const DOE=window.DeviceOrientationEvent;
  /* Доступ к наклону телефона (блик на стекле) спрашиваем один раз за всё время: ответ запоминается,
     больше окно не показывается. Без доступа блик двигается сам и от касаний. */
  let asked=false;try{asked=localStorage.getItem('hk_motion_asked')==='1'}catch(_){}
  if(DOE&&typeof DOE.requestPermission==='function'&&!asked)
    addEventListener('click',()=>{try{localStorage.setItem('hk_motion_asked','1')}catch(_){}try{DOE.requestPermission().catch(()=>{})}catch(_){}} ,{once:true});
  function light(now){
    const dt=Math.min(.05,(now-(light.t||now))/1000);light.t=now;
    let tx=.28,ty=.12;
    if(tilt){tx=tilt.x;ty=tilt.y}
    if(ptr&&now-ptrT<4000){tx=.28+(ptr.x-.5)*.3;ty=.12+(ptr.y-.5)*.2}
    L.vx+=((tx-L.x)*30-L.vx*11)*dt;L.vy+=((ty-L.y)*30-L.vy*11)*dt;L.x+=L.vx*dt;L.y+=L.vy*dt;
    const x=clamp(L.x,-.2,1.2),y=clamp(L.y,-.2,1.2);
    if(now-wrote>50&&(Math.abs(x-px)>.0015||Math.abs(y-py)>.0015)){
      wrote=now;px=x;py=y;
      const s=(root.classList.contains('lg27')?root:nav).style;   // Liquid Glass: живой блик на всех блоках, а не только в меню
      s.setProperty('--lx',(x*100).toFixed(2)+'%');s.setProperty('--ly',(y*100).toFixed(2)+'%');
      s.setProperty('--la',(Math.atan2((x-.5)*2.2,1.15-y)*180/Math.PI).toFixed(1)+'deg');
    }
    requestAnimationFrame(light);
  }
  requestAnimationFrame(light);

  /* ---------- spring-driven sliding drop (tab bar + profile tabs), draggable ---------- */
  class Spring{constructor(k,c){this.v=0;this.t=0;this.vel=0;this.k=k;this.c=c}
    step(dt){this.vel+=((this.t-this.v)*this.k-this.vel*this.c)*dt;this.v+=this.vel*dt}
    get rest(){return Math.abs(this.t-this.v)<.02&&Math.abs(this.vel)<.3}
    snap(v){this.v=this.t=v;this.vel=0}}
  let muteClick=0;
  addEventListener('click',e=>{if(e.isTrusted&&performance.now()<muteClick){e.stopPropagation();e.preventDefault()}},true);
  function makeLens(box,itemSel,activeCls,cls,size){
    if(!box)return;
    const lens=document.createElement('span');lens.className='lens '+cls;lens.setAttribute('aria-hidden','true');box.prepend(lens);
    const sx=new Spring(260,32),sw=new Spring(260,32),sp=new Spring(300,35);sp.snap(1);
    let y=0,h=0,ready=false,running=false,drag=false,down=null,last=0;
    const geom=el=>{if(!size)return{x:el.offsetLeft,y:el.offsetTop,w:el.offsetWidth,h:el.offsetHeight};
      const k=parseFloat(getComputedStyle(root).fontSize)/16,w=size.w*k,hh=size.h*k;
      return{x:el.offsetLeft+el.offsetWidth/2-w/2,y:el.offsetTop+el.offsetHeight/2-hh/2,w,h:hh}};
    function draw(){const st=clamp(Math.abs(sx.vel)/6000,0,.08);
      lens.style.width=sw.v.toFixed(2)+'px';lens.style.height=h+'px';
      lens.style.transform=`translate3d(${sx.v.toFixed(2)}px,${y}px,0) scale(${((1+st)*sp.v).toFixed(4)},${((1-st*.42)*sp.v).toFixed(4)})`}
    function frame(now){const dt=Math.min(.034,(now-last)/1000)/2;last=now;
      for(let i=0;i<2;i++){sx.step(dt);sw.step(dt);sp.step(dt)}
      draw();
      if(!drag&&sx.rest&&sw.rest&&sp.rest){sx.snap(sx.t);sw.snap(sw.t);sp.snap(sp.t);draw();running=false;return}
      requestAnimationFrame(frame)}
    function run(){if(running)return;running=true;last=performance.now();requestAnimationFrame(frame)}
    function sync(hard){if(drag)return;
      const a=box.querySelector(itemSel+'.'+activeCls);
      if(!a||!a.offsetWidth){lens.style.opacity=0;return}
      lens.style.opacity=1;const g=geom(a);y=g.y;h=g.h;
      if(!ready||hard||calm){sx.snap(g.x);sw.snap(g.w);ready=true;draw()}
      else{sx.t=g.x;sw.t=g.w;run()}}
    new MutationObserver(m=>{if(m.some(r=>r.target!==lens))sync()}).observe(box,{attributes:true,subtree:true,attributeFilter:['class']});
    addEventListener('resize',()=>sync(true));
    sync(true);setTimeout(()=>sync(true),120);setTimeout(()=>sync(true),700);
    if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>sync(true));
    /* drag the drop with a finger */
    box.addEventListener('pointerdown',e=>{if(e.button)return;down={x:e.clientX,id:e.pointerId}});
    box.addEventListener('pointermove',e=>{if(!down||e.pointerId!==down.id||!ready)return;
      if(!drag&&Math.abs(e.clientX-down.x)>8){drag=true;sp.t=1.05;try{box.setPointerCapture(e.pointerId)}catch(_){}}
      if(drag){const r=box.getBoundingClientRect();sx.t=clamp(e.clientX-r.left-sw.v/2,2,box.clientWidth-sw.v-2);run()}});
    function end(e){if(!down||e.pointerId!==down.id)return;const was=drag;down=null;drag=false;sp.t=1;
      if(was){const c=sx.t+sw.v/2;let best=null,bd=1e9;
        box.querySelectorAll(itemSel).forEach(b=>{const d=Math.abs(b.offsetLeft+b.offsetWidth/2-c);if(d<bd){bd=d;best=b}});
        muteClick=performance.now()+120;
        if(best&&!best.classList.contains(activeCls))best.click();
        sync()}
      run()}
    box.addEventListener('pointerup',end);box.addEventListener('pointercancel',end);
  }
  makeLens(document.querySelector('.bottom-nav'),'button','on','nav-lens',{w:74,h:62});
  makeLens(document.querySelector('.tabs'),'.tab','active','tab-lens');

  /* ---------- press: drop under the finger ---------- */
  const SEL='button,.row,.icon-btn,.chip,.tab,.pill,.round';
  document.addEventListener('pointerdown',e=>{
    const el=e.target.closest(SEL);if(!el)return;
    const r=el.getBoundingClientRect();
    el.style.setProperty('--x',((e.clientX-r.left)/r.width*100).toFixed(1)+'%');
    el.style.setProperty('--y',((e.clientY-r.top)/r.height*100).toFixed(1)+'%');
    el.classList.add('pressing');
    const off=()=>{removeEventListener('pointerup',off);removeEventListener('pointercancel',off);
      el.classList.remove('pressing')};
    addEventListener('pointerup',off);addEventListener('pointercancel',off);
  },{passive:true});

  /* ---------- heart ---------- */
  document.addEventListener('click',e=>{
    const l=e.target.closest('.like');if(!l)return;
    const on=l.classList.contains('liked');
    l.classList.remove('pop');if(on){l.offsetWidth;l.classList.add('pop')}
  });
  let last=0,lastEl=null;
  document.addEventListener('pointerup',e=>{
    const m=e.target.closest('.post .media');if(!m||e.target.closest('button,.media-head'))return;
    const t=Date.now();
    if(lastEl===m&&t-last<320){
      const h=document.createElement('div');h.className='bigheart';
      h.innerHTML='<svg viewBox="0 0 24 24"><path d="M12 20.5s-8-4.9-8-11A4.6 4.6 0 0 1 12 6.6a4.6 4.6 0 0 1 8 2.9c0 6.1-8 11-8 11z" stroke-linejoin="round"/></svg>';
      m.appendChild(h);setTimeout(()=>h.remove(),950);
      const btn=m.closest('.post').querySelector('.like');if(btn&&!btn.classList.contains('liked'))btn.click();
      last=0;
    }else{last=t;lastEl=m}
  });

  /* ---------- Liquid Glass: пружина при нажатии и свечение в точке касания; настоящее преломление там, где браузер умеет ---------- */
  const ua=navigator.userAgent;
  if(/Chrome\//.test(ua)&&!/CriOS|EdgiOS|FxiOS/.test(ua)&&!/iPhone|iPad/.test(ua)){
    root.classList.add('lg-refract');
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('width','0');svg.setAttribute('height','0');svg.setAttribute('aria-hidden','true');
    svg.style.position='absolute';
    svg.innerHTML='<filter id="lgRefract" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="0.008 0.012" numOctaves="2" seed="7" result="n"/><feGaussianBlur in="n" stdDeviation="2" result="nb"/><feDisplacementMap in="SourceGraphic" in2="nb" scale="18" xChannelSelector="R" yChannelSelector="G"/></filter>';
    document.body.appendChild(svg);
  }
  const HIT='.icon-btn,.pill,.chip,.round,.c-btn,.st-btn,.au-cta,.mp-btn,.set-row,.doc,.chat-item,.review,.appt,.ord,.fav-row,.ct-item,.rvo-open,.mp-add,.tab';
  const NOGLOW='.set-row,.post,.cart-fab,.tab';   // у них ::after уже занят (разделители, оформление)
  let down=null;
  const up=()=>{if(!down)return;const el=down;down=null;el.classList.remove('lg-down');setTimeout(()=>el.classList.remove('lg-glow'),480)};
  addEventListener('pointerdown',e=>{
    if(!root.classList.contains('lg27')||calm)return;
    const el=e.target.closest(HIT);if(!el||el.disabled)return;
    const r=el.getBoundingClientRect();
    el.style.setProperty('--tx',((e.clientX-r.left)/r.width*100).toFixed(1)+'%');el.style.setProperty('--ty',((e.clientY-r.top)/r.height*100).toFixed(1)+'%');
    // чем больше блок, тем меньше он «проседает»
    el.style.setProperty('--lg-press',r.width>260?'.985':r.width>120?'.97':'.93');
    el.classList.add('lg-hit','lg-down');
    if(!el.matches(NOGLOW)){if(getComputedStyle(el).position==='static')el.style.position='relative';el.classList.add('lg-glow')}
    down=el;
  },{passive:true});
  addEventListener('pointerup',up,{passive:true});addEventListener('pointercancel',up,{passive:true});
  addEventListener('pointermove',e=>{if(!down)return;const r=down.getBoundingClientRect();
    down.style.setProperty('--tx',((e.clientX-r.left)/r.width*100).toFixed(1)+'%');down.style.setProperty('--ty',((e.clientY-r.top)/r.height*100).toFixed(1)+'%');
    if(e.clientX<r.left-30||e.clientX>r.right+30||e.clientY<r.top-30||e.clientY>r.bottom+30)up()},{passive:true});
  const gPaint=()=>{const r=document.getElementById('glassRow');if(!r)return;const on=root.classList.contains('lg27');
    document.getElementById('glassSw').classList.toggle('on',on);r.setAttribute('aria-checked',on)};
  gPaint();
  document.addEventListener('click',e=>{if(!e.target.closest('#glassRow'))return;
    const on=!root.classList.contains('lg27');root.classList.toggle('lg27',on);try{localStorage.setItem('hk_lg27',on?'1':'0')}catch(_){}
    gPaint();try{window.hkHaptic&&window.hkHaptic('select')}catch(_){}
    if(typeof toast==='function')toast(on?'Liquid Glass включён — это проба, видно только на этом устройстве':'Вернули прежний вид')});
  window.hkGlass={on:()=>root.classList.contains('lg27'),set(v){root.classList.toggle('lg27',!!v);try{localStorage.setItem('hk_lg27',v?'1':'0')}catch(_){}}};
})();
