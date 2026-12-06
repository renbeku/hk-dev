(function(){
  const $=(s,r=document)=>r.querySelector(s);
  /* pressed glow under finger */
  const SEL='button,.row,.att-row,.doc-item,.ag-item,.icon-btn,.chip,.tab,.pill,.ca';
  document.addEventListener('pointerdown',e=>{
    const el=e.target.closest(SEL); if(!el) return;
    const r=el.getBoundingClientRect();
    el.style.setProperty('--x',((e.clientX-r.left)/r.width*100)+'%');
    el.style.setProperty('--y',((e.clientY-r.top)/r.height*100)+'%');
    el.classList.add('pressing');
    const off=()=>{el.classList.remove('pressing');removeEventListener('pointerup',off);removeEventListener('pointercancel',off)};
    addEventListener('pointerup',off);addEventListener('pointercancel',off);
  },{passive:true});
  /* nav lens */
  const nav=$('.bottom-nav'); const lens=document.createElement('span'); lens.className='nav-lens'; nav.prepend(lens);
  let firstPlace=true;
  function place(){
    const b=nav.querySelector('button.on'); if(!b) return;
    const nr=nav.getBoundingClientRect(), r=b.getBoundingClientRect();
    if(!nr.width) return;
    const x=r.left-nr.left+r.width/2-30;
    if(firstPlace){lens.style.transition='none';}
    lens.style.transform=`translateX(${x}px)`;
    if(firstPlace){lens.offsetWidth;lens.style.transition='';firstPlace=false}
    else{lens.classList.add('moving');setTimeout(()=>lens.classList.remove('moving'),260)}
  }
  new MutationObserver(m=>{if(m.some(x=>x.target!==lens))place()}).observe(nav,{attributes:true,subtree:true,attributeFilter:['class']});
  addEventListener('resize',place); setTimeout(place,50); setTimeout(place,500);
  /* heart */
  function burst(el){
    const r=el.getBoundingClientRect(), host=el.closest('.phone')||document.body, pr=host.getBoundingClientRect();
    const b=document.createElement('div'); b.className='burst';
    b.style.left=(r.left-pr.left+18)+'px'; b.style.top=(r.top-pr.top+r.height/2)+'px';
    for(let i=0;i<10;i++){const p=document.createElement('i');const a=i/10*Math.PI*2+Math.random()*.4,d=22+Math.random()*20;
      p.style.setProperty('--dx',Math.cos(a)*d+'px');p.style.setProperty('--dy',Math.sin(a)*d+'px');p.style.setProperty('--d',Math.random()*.06+'s');b.appendChild(p)}
    host.appendChild(b); setTimeout(()=>b.remove(),900);
  }
  /* runs after app.js handler (capture=false, registered later) */
  document.addEventListener('click',e=>{
    const l=e.target.closest('.like'); if(!l) return;
    const on=l.classList.contains('liked');
    l.classList.remove('pop','unpop'); l.offsetWidth; l.classList.add(on?'pop':'unpop');
    if(on){burst(l); if(navigator.vibrate) navigator.vibrate(12)}
  });
  /* double tap on media = like */
  let last=0,lastEl=null;
  document.addEventListener('pointerup',e=>{
    const m=e.target.closest('.post .media'); if(!m||e.target.closest('button,.media-head')) return;
    const t=Date.now();
    if(lastEl===m&&t-last<320){
      const h=document.createElement('div'); h.className='bigheart';
      h.innerHTML='<svg viewBox="0 0 24 24"><path d="M12 20.5s-8-4.9-8-11A4.6 4.6 0 0 1 12 6.6a4.6 4.6 0 0 1 8 2.9c0 6.1-8 11-8 11z" stroke-linejoin="round"/></svg>';
      m.appendChild(h); setTimeout(()=>h.remove(),950);
      const btn=m.closest('.post').querySelector('.like'); if(btn&&!btn.classList.contains('liked')) btn.click();
      last=0;
    } else {last=t;lastEl=m}
  });
})();
