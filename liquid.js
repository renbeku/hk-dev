(function(){
  const root=document.documentElement;
  const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
  const calm=matchMedia('(prefers-reduced-motion:reduce)').matches;

  /* Свет на стекле стоит на месте (сверху слева): без гироскопа, пальца и «живого» движения бликов по экрану. */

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
  // нижнее меню — без «капли»: выбранная вкладка отмечена синим значком
  /* обводка нижнего меню с бликами — отдельный слой по краю 1 px (иначе блики просвечивают сквозь прозрачное меню) */
  (()=>{const n=document.querySelector('.bottom-nav');if(n&&!n.querySelector('.nav-rim')){const r=document.createElement('span');r.className='nav-rim';r.setAttribute('aria-hidden','true');n.append(r)}})();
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
})();
