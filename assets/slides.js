/* Fotoslides: kleuren op de toestelkaarten en alle foto's op een toestelpagina.
   Zonder JavaScript blijft de eerste foto gewoon staan. */
(function(){
  var calm=matchMedia('(prefers-reduced-motion:reduce)').matches;
  function ready(im){im.loading='eager';return im.decode?im.decode().catch(function(){}):Promise.resolve()}
  /* zet foto n in beeld; dir 1 = van rechts, -1 = van links */
  function slider(imgs,onshow){
    var cur=0,want=0,busy=0;
    imgs.forEach(function(im,i){im.hidden=false;im.classList.toggle('on',i===0);if(i)im.setAttribute('aria-hidden','true')});
    return{
      get cur(){return cur},get want(){return want},n:imgs.length,
      go:function(n,dir){
        n=(n+imgs.length)%imgs.length;want=n;
        var t=++busy;dir=dir||(n>cur?1:-1);
        ready(imgs[n]).then(function(){
          if(t!==busy||n===cur)return;
          var a=imgs[cur],b=imgs[n];
          imgs.forEach(function(im){im.classList.add('still')});
          b.style.setProperty('--x',dir*100+'%');void b.offsetWidth;
          b.classList.remove('still');a.classList.remove('still');
          a.style.setProperty('--x',-dir*100+'%');
          a.classList.remove('on');b.classList.add('on');
          a.setAttribute('aria-hidden','true');b.removeAttribute('aria-hidden');
          cur=n;onshow(n);ready(imgs[(n+1)%imgs.length]);
        });
      }
    };
  }
  /* speelt enkel als het in beeld is en niemand erover hangt */
  function auto(box,ms,step,delay){
    var seen=false,over=false,off=false,t;
    function plan(first){clearTimeout(t);if(seen&&!over&&!off&&!calm&&!document.hidden)t=setTimeout(function(){step();plan()},first?ms+(delay||0):ms)}
    new IntersectionObserver(function(e){seen=e[e.length-1].isIntersecting;plan(true)},{threshold:.5}).observe(box);
    box.addEventListener('pointerenter',function(e){if(e.pointerType==='mouse'){over=true;plan()}});
    box.addEventListener('pointerleave',function(){over=false;plan()});
    box.addEventListener('focusin',function(){over=true;plan()});
    box.addEventListener('focusout',function(){over=false;plan()});
    document.addEventListener('visibilitychange',function(){plan()});
    return{get off(){return off},set:function(v){off=v;plan()}};
  }
  var PLAY='<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M4 2.5v11l9-5.5z"/></svg>';
  var PAUSE='<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M4 2.5h3v11H4zM9 2.5h3v11H9z"/></svg>';
  function btn(cls,label,html){var b=document.createElement('button');b.type='button';b.className=cls;b.setAttribute('aria-label',label);b.innerHTML=html;return b}

  /* 1. kaarten met meerdere kleuren */
  var cards=[];
  document.querySelectorAll('.mimg[data-slides]').forEach(function(box,k){
    var first=box.querySelector('img'),sw=box.parentNode.querySelectorAll('.sws .sw');
    var imgs=[first];
    box.dataset.slides.split('|').forEach(function(src){
      var im=new Image();im.width=400;im.height=300;im.alt='';im.loading='lazy';im.src=src;box.appendChild(im);imgs.push(im);
    });
    box.classList.add('slides');
    function mark(n){sw.forEach(function(s,i){s.classList.toggle('nu',i===n)})}
    var s=slider(imgs,mark);mark(0);
    cards.push(auto(box.parentNode,3200,function(){s.go(s.cur+1,1)},(k%4)*450));
  });
  var chips=document.querySelector('.fchips');
  if(chips&&cards.length&&!calm){
    var p=btn('fchip fpause','Fotoslides pauzeren',PAUSE);
    p.addEventListener('click',function(){
      var v=!cards[0].off;cards.forEach(function(c){c.set(v)});
      p.innerHTML=v?PLAY:PAUSE;p.setAttribute('aria-label',v?'Fotoslides afspelen':'Fotoslides pauzeren');
    });
    chips.appendChild(p);
  }

  /* 2. fotogalerij op de toestelpagina */
  document.querySelectorAll('.gallery').forEach(function(g){
    var box=g.querySelector('.gimg'),imgs=[].slice.call(box.querySelectorAll('img'));
    if(imgs.length<2)return;
    var bs=[].slice.call(document.querySelectorAll('.cbtn[data-c]'));
    box.classList.add('slides');
    var s=slider(imgs,function(n){
      bs.forEach(function(b){var on=b.dataset.c===imgs[n].dataset.c;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)});
      num.textContent=(n+1)+' / '+imgs.length;tag();
    });
    var prev=btn('gnav gprev','Vorige foto','‹'),next=btn('gnav gnext','Volgende foto','›');
    var pp=btn('gplay','',''),num=document.createElement('span');
    num.className='gnum';num.textContent='1 / '+imgs.length;
    box.append(prev,next,num);if(!calm)box.append(pp);
    /* label met de generatie, bv. "Nieuw model" */
    var gm;
    function tag(){var m=imgs[s.cur].dataset.m;if(!m)return;if(!gm){gm=document.createElement('span');box.append(gm)}gm.className='gm'+(m==='Vorig model'?' oud':'');gm.textContent=m}
    tag();
    var a=auto(box,4000,function(){s.go(s.cur+1,1)});
    function set(v){a.set(v);pp.innerHTML=v?PLAY:PAUSE;pp.setAttribute('aria-label',v?'Fotoslides afspelen':'Fotoslides pauzeren')}
    set(false);
    pp.addEventListener('click',function(){var v=!a.off;set(v);if(!v)s.go(s.cur+1,1)});
    prev.addEventListener('click',function(){set(true);s.go(s.want-1,-1)});
    next.addEventListener('click',function(){set(true);s.go(s.want+1,1)});
    bs.forEach(function(b){b.addEventListener('click',function(){
      set(true);for(var i=0;i<imgs.length;i++)if(imgs[i].dataset.c===b.dataset.c)return s.go(i);
    })});
    var x0=null,y0;
    box.addEventListener('touchstart',function(e){x0=e.touches[0].clientX;y0=e.touches[0].clientY},{passive:true});
    box.addEventListener('touchend',function(e){
      if(x0===null)return;var dx=e.changedTouches[0].clientX-x0,dy=e.changedTouches[0].clientY-y0;x0=null;
      if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)){set(true);s.go(s.want+(dx<0?1:-1),dx<0?1:-1)}
    },{passive:true});
  });
})();
