/* Voorbeeldberekeningen airco premie 2027 (Vlaanderen) en btw.
   Alles gebeurt in de browser: geen antwoord gaat naar een server, de URL, cookies of de statistieken.
   Regels nagekeken op vlaanderen.be op 25 december 2026. */
(function(){
"use strict";
var GRENS={                                   /* belastbaar inkomen: bovengrens van categorie 4, 3 en 2 */
  2026:{alleen:[24750,43240,55020],koppel:[37110,60520,78610],extra:4420},
  2027:{alleen:[25870,45200,57510],koppel:[38790,63260,82170],extra:4620}
};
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
function btw(net){ return {zes:cent(net*1.06),eenentwintig:cent(net*1.21),verschil:cent(net*.15)}; }

/* jaar 2026/2027, gezin "alleen"/"koppel", ten = personen ten laste */
function categorie(jaar,gezin,ten,inkomen){
  var g=GRENS[jaar], koppel=gezin==="koppel"||ten>0;
  var plus=g.extra*(gezin==="koppel"?ten:Math.max(0,ten-1));
  var b=koppel?g.koppel:g.alleen;
  for(var i=0;i<3;i++) if(inkomen<=b[i]+plus) return 4-i;
  return 1;
}

/* a: antwoorden. Geeft {status:"nee"|"open"|"voorbeeld", redenen, open, cat, basis, plafond, bedrag} */
function premie(a){
  var nee=[], open=[], cat=null, r={};
  if(a.eigenaar==="nee") nee.push("Deze berekening geldt enkel voor eigenaar-bewoners. Voor verhuurders en andere eigenaars gelden aparte regels.");
  else if(a.eigenaar!=="ja") open.push("of u de eigenaar bent en er zelf woont");

  if(a.woning==="nee") nee.push("De woning moet vóór 2014 op het elektriciteitsnet aangesloten zijn, of een vergunning hebben die meer dan 5 jaar vóór de eindfactuur verleend werd en aan de EPB-regels voldoen.");
  else if(a.woning!=="ja") open.push("of uw woning oud genoeg is");

  if(a.koelen!=="uit"){                        /* koelfunctie niet onomkeerbaar uitgeschakeld */
    if(a.koelen!=="ja") open.push("of de airco kan koelen");
    var streng=a.koelen==="ja";
    if(a.enige==="nee"&&streng) nee.push("Een airco die kan koelen, moet de enige centrale verwarming van de woning zijn.");
    else if(a.enige!=="ja") open.push("of de airco de enige centrale verwarming is");
    if(a.fossielvrij==="nee"&&streng) nee.push("Bij een airco die kan koelen, moet de woning volledig fossielvrij zijn: geen gas, stookolie of propaan voor verwarming, warm water of koken.");
    else if(a.fossielvrij!=="ja") open.push("of uw woning volledig fossielvrij is");
  }
  if(a.toestel==="nee") nee.push("Het toestel moet nieuw zijn, minstens energielabel A+ hebben en door een RESCert-installateur geplaatst of gevalideerd worden.");
  else if(a.toestel!=="ja") open.push("of het toestel en de installateur aan de technische voorwaarden voldoen");

  if(a.eerder==="ja") nee.push("U kreeg de voorbije 10 jaar al een premie voor een warmtepomp in deze woning.");
  else if(a.eerder!=="nee") open.push("of u de voorbije 10 jaar al een premie voor een warmtepomp kreeg");

  if(a.factuur==null) open.push("het bedrag van uw factuur zonder btw");
  else if(a.factuur<MIN) nee.push("Het factuurbedrag moet minstens "+euro(MIN)+" zonder btw zijn.");

  if(a.jaar===2026||a.jaar===2027){
    if(a.eigendom==="ja") cat=1;
    else{
      if(a.gezin&&a.ten!=null&&a.inkomen!=null) cat=categorie(a.jaar,a.gezin,a.ten,a.inkomen);
      else open.push("uw gezinssituatie en belastbaar inkomen");
      if(a.eigendom!=="nee"&&cat!==1){ open.push("of u nog een andere woning, een appartement of bouwgrond volledig in volle eigendom heeft"); }
    }
  }else if(a.jaar==="later") open.push("de inkomensgrenzen na 2027. Volgens de huidige regels kunnen categorie 1 en 2 na 31 december 2027 geen premie meer aanvragen");
  else open.push("wanneer u de premie aanvraagt");

  if(cat){
    var p=PREMIE[cat]; r.cat=cat; r.pct=p.p; r.basis=p.b;
    if(p.v){
      if(a.verhoogd==="ja"){ r.basis=p.v; r.verhoogd=true; }
      else if(a.verhoogd!=="nee") open.push("of u recht heeft op het verhoogde bedrag. Wij rekenen hier met het gewone bedrag");
    }
    if(a.factuur!=null&&a.factuur>=MIN){ r.plafond=cent(a.factuur*p.p/100); r.bedrag=Math.min(r.basis,r.plafond); }
  }
  r.redenen=nee; r.open=open;
  r.status=nee.length?"nee":open.length?"open":"voorbeeld";
  if(nee.length) delete r.bedrag;
  return r;
}

if(typeof module==="object"&&module.exports){ module.exports={getal:getal,euro:euro,btw:btw,categorie:categorie,premie:premie}; return; }

/* ---------- pagina ---------- */
var LINK="https://www.vlaanderen.be/bouwen-wonen-en-energie/bouwen-en-verbouwen/premies-voor-renovatie/mijn-verbouwpremie/mijn-verbouwpremie-voor-warmtepomp";
function el(t,c,x){ var e=document.createElement(t); if(c) e.className=c; if(x!=null) e.textContent=x; return e; }
function fout(inp,tekst){
  var m=document.getElementById(inp.id+"-fout");
  m.textContent=tekst||""; m.hidden=!tekst;
  if(tekst) inp.setAttribute("aria-invalid","true"); else inp.removeAttribute("aria-invalid");
}
function lees(inp,tekst){
  var n=getal(inp.value);
  if(n!==n){ fout(inp,tekst); return NaN; }
  fout(inp,""); return n;
}

var b=document.getElementById("btw-hulp");
if(b){
  var inp=b.querySelector("input"), start=inp.value;
  var toon=function(){
    var n=lees(inp,"Vul een bedrag in, bijvoorbeeld 1.000 of 1.000,50."), ok=n>0, r=ok?btw(n):null;
    if(n===0) fout(inp,"Vul een bedrag in dat hoger is dan 0.");
    b.querySelector("[data-u=zes]").textContent=ok?euro(r.zes):"–";
    b.querySelector("[data-u=een]").textContent=ok?euro(r.eenentwintig):"–";
    b.querySelector("[data-u=ver]").textContent=ok?euro(r.verschil):"–";
  };
  inp.addEventListener("input",toon);
  b.querySelector(".rk-wis").addEventListener("click",function(){ inp.value=start; toon(); inp.focus(); });
  b.hidden=false; toon();
}

var h=document.getElementById("premie-hulp");
if(h){
  var uit=h.querySelector(".rk-uit"), leeg=uit.innerHTML, getoond=false;
  var ten=h.querySelector("#rk-ten"), ink=h.querySelector("#rk-ink"), fac=h.querySelector("#rk-fac");
  var keuze=function(n){ var e=h.querySelector("input[name="+n+"]:checked"); return e?e.value:""; };
  var lijst=function(titel,items,cls){
    uit.appendChild(el("p","rk-t",titel)); var u=el("ul",cls);
    items.forEach(function(x){ u.appendChild(el("li","",x.charAt(0).toUpperCase()+x.slice(1)+(/[.]$/.test(x)?"":"."))); });
    uit.appendChild(u);
  };
  var reken=function(focus){
    var t=lees(ten,"Vul een heel getal in van 0 tot 20."), i=lees(ink,"Vul een bedrag in, bijvoorbeeld 45.000."), f=lees(fac,"Vul een bedrag in, bijvoorbeeld 2.000.");
    if(t!=null&&t===t&&(t%1||t>20)){ fout(ten,"Vul een heel getal in van 0 tot 20."); t=NaN; }
    if(t!==t||i!==i||f!==f){
      uit.textContent=""; uit.className="rk-uit"; uit.appendChild(el("p","rk-kop","Kijk de rood gemarkeerde velden na."));
      if(focus) h.querySelector("[aria-invalid]").focus();
      return;
    }
    var j=keuze("rk-jaar");
    var r=premie({jaar:j==="2026"||j==="2027"?+j:j,eigenaar:keuze("rk-eigenaar"),woning:keuze("rk-woning"),gezin:keuze("rk-gezin"),ten:t,inkomen:i,
      eigendom:keuze("rk-eigendom"),koelen:keuze("rk-koelen"),enige:keuze("rk-enige"),fossielvrij:keuze("rk-fossiel"),
      toestel:keuze("rk-toestel"),eerder:keuze("rk-eerder"),verhoogd:keuze("rk-verhoogd"),factuur:f});
    uit.textContent=""; uit.className="rk-uit is-"+r.status;
    uit.appendChild(el("p","rk-stempel","Voorbeeldberekening"));
    if(r.status==="nee"){
      uit.appendChild(el("p","rk-kop","Met deze antwoorden is er geen premie"));
      lijst("Waarom niet?",r.redenen,"rk-l nee");
    }else{
      if(r.bedrag!=null){
        uit.appendChild(el("p","rk-kop",r.status==="open"?"Mogelijk, als alles klopt":"Mogelijke premie"));
        uit.appendChild(el("p","rk-bedrag",euro(r.bedrag)));
        uit.appendChild(el("p","rk-uitleg","Categorie "+r.cat+": "+(r.verhoogd?"verhoogd bedrag ":"bedrag ")+euro(r.basis)+", maximum "+r.pct+"\u00a0% van uw factuur = "+euro(r.plafond)+". Het laagste bedrag telt."));
      }else{
        uit.appendChild(el("p","rk-kop","Nog te controleren"));
        if(r.cat) uit.appendChild(el("p","rk-uitleg","Met deze antwoorden valt u in categorie "+r.cat+"."));
      }
      if(r.open.length) lijst("Dit moet u nog controleren:",r.open,"rk-l open");
    }
    var w=el("p","rk-let"); w.appendChild(el("b","","Let op: dit is enkel een voorbeeld."));
    w.appendChild(document.createTextNode(" U kunt hieraan geen recht op een premie ontlenen. Niet alle voorwaarden zitten in deze berekening. Alleen de Vlaamse overheid beslist. "));
    var a=el("a","","Controleer de officiële voorwaarden"); a.href=LINK; a.target="_blank"; a.rel="noopener"; w.appendChild(a); w.appendChild(document.createTextNode("."));
    uit.appendChild(w); getoond=true;
    if(focus&&window.matchMedia("(max-width:959px)").matches) uit.scrollIntoView({block:"start",behavior:window.matchMedia("(prefers-reduced-motion:reduce)").matches?"auto":"smooth"});
  };
  h.querySelector(".rk-ga").addEventListener("click",function(){ reken(true); });
  h.addEventListener("change",function(){ if(getoond) reken(false); });
  h.querySelector(".rk-wis").addEventListener("click",function(){
    h.querySelectorAll("input[type=radio]").forEach(function(x){ x.checked=x.defaultChecked; });
    [ten,ink,fac].forEach(function(x){ x.value=x.defaultValue; fout(x,""); });
    uit.className="rk-uit"; uit.innerHTML=leeg; getoond=false;
    h.querySelector("input").focus();
  });
  h.hidden=false;
}
})();
