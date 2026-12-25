/* Voorbeeldberekening airco premie 2027 (Vlaanderen): één vraag per keer, in één kader.
   Alles gebeurt in de browser: geen antwoord gaat naar een server, de URL, cookies of de statistieken.
   Regels nagekeken op vlaanderen.be op 25 december 2026, voor een aanvraag in 2027. */
(function(){
"use strict";
var GRENS={alleen:[25870,45200,57510],koppel:[38790,63260,82170],extra:4620};   /* bovengrens categorie 4, 3 en 2 */
var PREMIE={4:{b:600,v:900,p:50},3:{b:450,v:675,p:35},2:{b:300,p:25},1:{b:300,p:20}};
var MIN=1000, MAX=1e8;

/* "3.000", "3000,50" of "€ 3 000" naar een getal; null = leeg, NaN = ongeldig */
function getal(s){
  s=String(s==null?"":s).replace(/[€\s\u00a0]/g,"");
  if(!s) return null;
  if(/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s=s.replace(/\./g,"");
  s=s.replace(",",".");
  if(!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  var n=Number(s); return n<=MAX?n:NaN;
}
function cent(n){ return Math.round(n*100+1e-6)/100; }
function euro(n){
  var d=cent(n).toFixed(2).split("."), h=d[0].replace(/\B(?=(\d{3})+$)/g,".");
  return "€\u00a0"+h+(d[1]==="00"?"":","+d[1]);
}
/* inkomensgrenzen van categorie 4, 3 en 2 voor dit gezin; ten = personen ten laste */
function grenzen(gezin,ten){
  var k=gezin==="koppel", b=k||ten>0?GRENS.koppel:GRENS.alleen, plus=GRENS.extra*(k?ten:Math.max(0,ten-1));
  return b.map(function(x){ return x+plus; });
}
/* welke vragen zijn nodig met deze antwoorden? Bij een uitsluiting stopt het meteen. */
var STOP={eigenaar:"nee",enige:"nee",fossiel:"nee",woning:"nee",eerder:"ja"};
function pad(a){
  var p=[], v=["eigenaar","enige","fossiel","woning","eerder"];
  for(var i=0;i<v.length;i++){ p.push(v[i]); if(a[v[i]]===STOP[v[i]]) return p; }
  p.push("eigendom");
  if(a.eigendom!=="ja") p.push("gezin","inkomen");
  if(a.eigendom!=="ja"&&(a.inkomen==="4"||a.inkomen==="3")) p.push("verhoogd");
  p.push("factuur");
  return p;
}
var REDEN={
  eigenaar:"Dit voorbeeld geldt enkel voor eigenaars die er zelf wonen. Voor verhuurders gelden aparte regels.",
  enige:"Een airco die kan koelen, moet de enige centrale verwarming van de woning zijn.",
  fossiel:"De woning moet volledig fossielvrij zijn: geen gas, stookolie of propaan voor verwarming, warm water of koken.",
  woning:"De woning moet vóór 2014 op het elektriciteitsnet aangesloten zijn, of een vergunning hebben die meer dan 5 jaar vóór de eindfactuur verleend werd en aan de EPB-regels voldoen.",
  eerder:"U kreeg de voorbije 10 jaar al een premie voor een warmtepomp in deze woning."
};
var OPEN={
  eigenaar:"Bent u eigenaar en woont u er zelf?",
  enige:"Wordt de airco de enige centrale verwarming?",
  fossiel:"Is uw woning volledig fossielvrij?",
  woning:"Is uw woning oud genoeg?",
  eerder:"Kreeg u de voorbije 10 jaar al een premie voor een warmtepomp?",
  eigendom:"Heeft u nog een andere woning of bouwgrond volledig in volle eigendom? Dan valt u in categorie 1.",
  inkomen:"Wat is uw belastbaar inkomen op uw laatste aanslagbiljet?",
  verhoogd:"Heeft u recht op het verhoogde bedrag?",
  factuur:"Hoeveel bedraagt uw factuur zonder btw?"
};
/* a: antwoorden (inkomen = categorie "4".."1", factuur = getal of "?").
   Geeft {status:"nee"|"open"|"voorbeeld", reden, open, cat, pct, basis, plafond, bedrag} */
function premie(a){
  var p=pad(a), r={open:[]};
  for(var i=0;i<p.length;i++){
    if(a[p[i]]===STOP[p[i]]&&STOP[p[i]]) return {status:"nee",reden:REDEN[p[i]],open:[]};
    if(p[i]!=="gezin"&&(a[p[i]]==null||a[p[i]]==="?"||a[p[i]]==="")) r.open.push(OPEN[p[i]]);
  }
  if(typeof a.factuur==="number"&&a.factuur<MIN) return {status:"nee",reden:"Het factuurbedrag moet minstens "+euro(MIN)+" zonder btw zijn.",open:[]};
  r.cat=a.eigendom==="ja"?1:{4:4,3:3,2:2,1:1}[a.inkomen];
  if(r.cat){
    var t=PREMIE[r.cat]; r.pct=t.p; r.verhoogd=!!t.v&&a.verhoogd==="ja"; r.basis=r.verhoogd?t.v:t.b;
    if(typeof a.factuur==="number"){ r.plafond=cent(a.factuur*t.p/100); r.bedrag=Math.min(r.basis,r.plafond); }
  }
  r.status=r.open.length?"open":"voorbeeld";
  return r;
}
if(typeof module==="object"&&module.exports){ module.exports={getal:getal,euro:euro,grenzen:grenzen,pad:pad,premie:premie}; return; }

/* ---------- pagina ---------- */
var h=document.getElementById("premie-hulp"); if(!h) return;
var a={}, ten=0, nu=0, uit=h.querySelector(".rk-uit"), balk=h.querySelector(".rk-balk i"), teller=h.querySelector(".rk-tel");
var terug=h.querySelector(".rk-terug"), wis=h.querySelector(".rk-wis"), fac=h.querySelector("#rk-fac"), fout=h.querySelector("#rk-fac-fout");
function stap(n){ return h.querySelector('.rk-s[data-v="'+n+'"]'); }
function el(t,c,x){ var e=document.createElement(t); if(c) e.className=c; if(x!=null) e.textContent=x; return e; }
function inkomens(){
  var g=grenzen(a.gezin||"alleen",ten), s=stap("inkomen").querySelectorAll("[data-a]");
  s[0].textContent="Tot en met "+euro(g[0]); s[1].textContent="Tot en met "+euro(g[1]);
  s[2].textContent="Tot en met "+euro(g[2]); s[3].textContent="Meer dan "+euro(g[2]);
  h.querySelector("#rk-ten").textContent=ten;
  h.querySelector("[data-ten='-1']").disabled=ten===0; h.querySelector("[data-ten='1']").disabled=ten===12;
}
function toon(focus){
  var p=pad(a), klaar=nu>=p.length, s;
  h.querySelectorAll(".rk-s").forEach(function(x){ x.hidden=true; });
  uit.hidden=!klaar; terug.hidden=nu===0; wis.hidden=!klaar;
  balk.style.width=(klaar?100:Math.max(4,nu/p.length*100))+"%";
  teller.textContent=klaar?"Klaar":"Vraag "+(nu+1);
  if(klaar){ resultaat(premie(a)); s=uit; }
  else{
    inkomens(); s=stap(p[nu]); s.hidden=false;
    s.querySelectorAll("[data-a]").forEach(function(b){ b.setAttribute("aria-pressed",a[p[nu]]===b.dataset.a); });
  }
  if(focus){
    s.querySelector(".rk-q").focus({preventScroll:true});
    var top=h.getBoundingClientRect().top;
    if(top<70||top>innerHeight*.6) h.scrollIntoView({block:"start",behavior:"auto"});
  }
}
function resultaat(r){
  uit.textContent=""; uit.className="rk-uit is-"+r.status;
  var q=el("p","rk-q",r.status==="nee"?"Met deze antwoorden is er geen premie":r.bedrag!=null?(r.open.length?"Mogelijk, als alles klopt":"Mogelijke premie"):"Nog te controleren");
  q.tabIndex=-1; uit.appendChild(q);
  if(r.bedrag!=null){
    uit.appendChild(el("p","rk-bedrag",euro(r.bedrag)));
    uit.appendChild(el("p","rk-uitleg","Categorie "+r.cat+": "+(r.verhoogd?"verhoogd bedrag ":"bedrag ")+euro(r.basis)+", maximum "+r.pct+"\u00a0% van uw factuur = "+euro(r.plafond)+". Het laagste bedrag telt."));
  }else if(r.cat) uit.appendChild(el("p","rk-uitleg","U valt in categorie "+r.cat+": hoogstens "+euro(r.basis)+" en nooit meer dan "+r.pct+"\u00a0% van uw factuur, zonder btw."));
  if(r.reden) uit.appendChild(el("p","rk-uitleg",r.reden));
  if(r.open.length){
    uit.appendChild(el("p","rk-t","Dit moet u nog nakijken:"));
    var u=el("ul","rk-l"); r.open.forEach(function(x){ u.appendChild(el("li","",x)); }); uit.appendChild(u);
  }
  if(r.status!=="nee") uit.appendChild(el("p","rk-uitleg","Het toestel moet ook nieuw zijn, minstens label A+ hebben en door een RESCert-installateur geplaatst of gevalideerd worden."));
}
h.addEventListener("click",function(e){
  var b=e.target.closest("button"); if(!b||!h.contains(b)) return;
  var v=pad(a)[nu];
  if(b.dataset.a){
    a[v]=b.dataset.a; nu++; toon(true);
  }else if(b.dataset.ten){ ten=Math.min(12,Math.max(0,ten+Number(b.dataset.ten))); inkomens(); }
  else if(b.classList.contains("rk-ok")){
    var n=getal(fac.value);
    fout.hidden=n>0; fac.toggleAttribute("aria-invalid",!(n>0));
    if(n>0){ a.factuur=n; nu++; toon(true); } else fac.focus();
  }
  else if(b===terug){ nu=Math.min(nu,pad(a).length)-1; toon(true); }
  else if(b===wis){ a={}; ten=0; nu=0; fac.value=""; fout.hidden=true; fac.removeAttribute("aria-invalid"); toon(true); }
});
fac.addEventListener("input",function(){ fout.hidden=true; fac.removeAttribute("aria-invalid"); });
fac.addEventListener("keydown",function(e){ if(e.key==="Enter"){ e.preventDefault(); h.querySelector(".rk-ok").click(); } });
h.hidden=false; toon(false);
})();
