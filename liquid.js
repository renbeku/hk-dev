(function(){
  const root=document.documentElement, phone=document.getElementById('phone')||document.body;
  const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
  const calm=matchMedia('(prefers-reduced-motion:reduce)').matches;

  /* ---------- living light: tilt, finger, scroll and a slow idle drift move every highlight ---------- */
  const L={x:.28,y:.12,vx:0,vy:0};
  let ptr=null,ptrT=-1e9,tilt=null,wrote=0,px=-1,py=-1;
  addEventListener('pointermove',e=>{const r=phone.getBoundingClientRect();
    ptr={x:clamp((e.clientX-r.left)/r.width,0,1),y:clamp((e.clientY-r.top)/r.height,0,1)};ptrT=performance.now()},{passive:true});
  addEventListener('pointerdown',e=>{const r=phone.getBoundingClientRect();
    ptr={x:clamp((e.clientX-r.left)/r.width,0,1),y:clamp((e.clientY-r.top)/r.height,0,1)};ptrT=performance.now()},{passive:true});
  addEventListener('deviceorientation',e=>{if(e.gamma==null||e.beta==null)return;
    tilt={x:clamp(.5+e.gamma/50,0,1),y:clamp(.35+(e.beta-45)/70,0,1)}},{passive:true});
  const DOE=window.DeviceOrientationEvent;
  if(DOE&&typeof DOE.requestPermission==='function')
    addEventListener('click',()=>{try{DOE.requestPermission().catch(()=>{})}catch(_){}} ,{once:true});
  const tops=new WeakMap();
  document.addEventListener('scroll',e=>{const t=e.target;if(!t||t.scrollTop==null)return;
    const p=tops.get(t)||0,d=t.scrollTop-p;tops.set(t,t.scrollTop);L.vy+=clamp(d,-60,60)*.012},{capture:true,passive:true});
  function light(now){
    const dt=Math.min(.05,(now-(light.t||now))/1000);light.t=now;const t=now/1000;
    let tx=.28,ty=.12;
    if(tilt){tx=tilt.x;ty=tilt.y}
    if(!calm){tx+=.11*Math.sin(t*.55)+.04*Math.sin(t*1.31);ty+=.07*Math.cos(t*.43)}
    if(ptr&&now-ptrT<1600){tx=ptr.x;ty=ptr.y}
    L.vx+=((tx-L.x)*34-L.vx*8)*dt;L.vy+=((ty-L.y)*34-L.vy*8)*dt;L.x+=L.vx*dt;L.y+=L.vy*dt;
    const x=clamp(L.x,-.2,1.2),y=clamp(L.y,-.2,1.2);
    if(now-wrote>30&&(Math.abs(x-px)>.0015||Math.abs(y-py)>.0015)){
      wrote=now;px=x;py=y;
      const s=root.style;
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
    const sx=new Spring(300,21),sw=new Spring(300,26),sp=new Spring(420,19);sp.snap(1);
    let y=0,h=0,ready=false,running=false,drag=false,down=null,last=0;
    const geom=el=>size?{x:el.offsetLeft+el.offsetWidth/2-size.w/2,y:el.offsetTop+el.offsetHeight/2-size.h/2,w:size.w,h:size.h}
      :{x:el.offsetLeft,y:el.offsetTop,w:el.offsetWidth,h:el.offsetHeight};
    function draw(){const st=clamp(Math.abs(sx.vel)/1700,0,.5);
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
      else{sx.t=g.x;sw.t=g.w;sp.vel-=1.2;run()}}
    new MutationObserver(m=>{if(m.some(r=>r.target!==lens))sync()}).observe(box,{attributes:true,subtree:true,attributeFilter:['class']});
    addEventListener('resize',()=>sync(true));
    sync(true);setTimeout(()=>sync(true),120);setTimeout(()=>sync(true),700);
    if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>sync(true));
    /* drag the drop with a finger */
    box.addEventListener('pointerdown',e=>{if(e.button)return;down={x:e.clientX,id:e.pointerId}});
    box.addEventListener('pointermove',e=>{if(!down||e.pointerId!==down.id||!ready)return;
      if(!drag&&Math.abs(e.clientX-down.x)>8){drag=true;sp.t=1.16;try{box.setPointerCapture(e.pointerId)}catch(_){}}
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
  makeLens(document.querySelector('.bottom-nav'),'button','on','nav-lens',{w:64,h:52});
  makeLens(document.querySelector('.tabs'),'.tab','active','tab-lens');

  /* ---------- press: drop under the finger, jelly release ---------- */
  const SEL='button,.row,.icon-btn,.chip,.tab,.pill,.round';
  document.addEventListener('pointerdown',e=>{
    const el=e.target.closest(SEL);if(!el)return;
    const r=el.getBoundingClientRect();
    el.style.setProperty('--x',((e.clientX-r.left)/r.width*100).toFixed(1)+'%');
    el.style.setProperty('--y',((e.clientY-r.top)/r.height*100).toFixed(1)+'%');
    el.classList.remove('jelly');el.classList.add('pressing');
    const off=()=>{removeEventListener('pointerup',off);removeEventListener('pointercancel',off);
      el.classList.remove('pressing');
      if(!calm&&r.width<170&&!el.classList.contains('rec')){el.classList.add('jelly');
        el.addEventListener('animationend',function f(ev){if(ev.animationName==='jelly'){el.classList.remove('jelly');el.removeEventListener('animationend',f)}})}};
    addEventListener('pointerup',off);addEventListener('pointercancel',off);
  },{passive:true});

  /* ---------- heart ---------- */
  function burst(el){
    const svg=el.querySelector('svg')||el,r=svg.getBoundingClientRect(),pr=phone.getBoundingClientRect();
    const b=document.createElement('div');b.className='burst';
    b.style.left=(r.left-pr.left+r.width/2)+'px';b.style.top=(r.top-pr.top+r.height/2)+'px';
    for(let i=0;i<10;i++){const p=document.createElement('i'),a=i/10*Math.PI*2+Math.random()*.4,d=20+Math.random()*20;
      p.style.setProperty('--dx',Math.cos(a)*d+'px');p.style.setProperty('--dy',Math.sin(a)*d+'px');p.style.setProperty('--d',Math.random()*.06+'s');b.appendChild(p)}
    phone.appendChild(b);setTimeout(()=>b.remove(),900);
  }
  document.addEventListener('click',e=>{
    const l=e.target.closest('.like');if(!l)return;
    const on=l.classList.contains('liked');
    l.classList.remove('pop','unpop');l.offsetWidth;l.classList.add(on?'pop':'unpop');
    if(on){burst(l);if(navigator.vibrate)navigator.vibrate(12)}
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
})();
