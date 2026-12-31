// netlify/functions/lib/lead.js  (v13, 29/12/2026: leads gaan rechtstreeks naar AircoFlowPro, zonder Odoo)
// Gebruikt door submission-created.js (relay), lead-process-background.js (tot 15 min) en meta-leads-sync.js.
// Volgorde per aanvraag (offerte, aircocheck): 1) lead naar AircoFlowPro (lib/afp.js), 2) lead-mail naar info@smartcooling.be via Brevo
//   met een link naar de kaart, 3) adviesrapport-mail naar de klant (lib/klantrapport.js).
// Lukt AircoFlowPro niet, dan vertrekken de mails toch en staat "NIET IN AIRCOFLOWPRO" in het onderwerp: er gaat nooit een aanvraag stil verloren.
// Aircocheck: score op de server (kW per ruimte, multisplit, merk-kader, prijsband, leadtemperatuur, bron), enkel voor kantoor.
// "Opnieuw ingevuld, bel dringend" en "geen tweede adviesrapport binnen 24 u": lib/geheugen.js (Netlify Blobs, versleutelde sleutels).
//
// Netlify environment variables (in de Netlify-UI, NOOIT in dit bestand): AFP_LEADS_URL, AFP_LEADS_KEY (zie lib/afp.js), BREVO_API_KEY,
//   KLANTRAPPORT_MODE (zie lib/klantrapport.js), optioneel LEAD_MAIL_TO / LEAD_MAIL_FROM.

const kras = require("./kras.js");
let sendKlantRapport = async function () { return { skipped: 'module niet geladen' }; };
try { sendKlantRapport = require('./klantrapport').sendKlantRapport; } catch (e) { console.error('klantrapport module niet geladen: ' + e.message); }
const afp = require("./afp.js");
const geheugen = require("./geheugen.js");

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const nl = (n) => Number(n).toFixed(1).replace(".", ",");

// ---------- Aircocheck scoring ----------
function score(d) {
  let rooms = [];
  try { rooms = JSON.parse(d.ruimtes_json || "[]"); } catch (e) { rooms = []; }
  const kws = rooms.map((r) => Number(r.kw) || 0);
  const total = kws.reduce((a, b) => a + b, 0);
  const mono = /monoblock/i.test(d.systeem || "");
  const wensen = (d.wensen || "").split(",").map((s) => s.trim()).filter(Boolean);
  const has = (w) => wensen.some((x) => x.toLowerCase().startsWith(w.toLowerCase()));

  // systeem-advies (intern)
  let systeem;
  if (mono) systeem = "Monoblock (Nuova Polar)" + (kws.some((k) => k > 4) ? " – LET OP: ruimte > 4 kW, ter plaatse bekijken" : "");
  else if (rooms.length >= 2 && ["1", "Adviseer mij", ""].includes(d.buitenunits || "")) systeem = `Multisplit (${rooms.length} binnenunits, totaal ± ${nl(total)} kW)`;
  else if (kws.some((k) => k > 5)) systeem = "Single split, maar ruimte > 5 kW: multisplit/2 units overwegen";
  else systeem = rooms.length >= 2 ? `${rooms.length} x single split (klant wil ${d.buitenunits} buitenunits)` : "Single split";
  const multiIndex = rooms.length >= 2 ? `${rooms.length} units / ± ${nl(total)} kW` : "-";

  // merk-kader
  const merken = [];
  if (has("Stil") && has("Zuivere lucht")) merken.push("Mitsubishi Electric MSZ-AY / Daikin");
  else if (has("Stil")) merken.push("Mitsubishi Heavy Premium");
  if (has("Zuivere lucht") && !has("Stil")) merken.push("Mitsubishi Electric MSZ-AY / LG ARTCOOL");
  if (has("Hoogste kwaliteit") || has("Laag verbruik")) merken.push("Mitsubishi Heavy Diamond Hyper");
  if (has("Design")) merken.push("LG ARTCOOL Mirror / ME MSZ-LN");
  if (has("Bediening via app") || has("AI-sturing")) merken.push("LG (ThinQ) / Nuova Infinity");
  if (has("Scherpe prijs")) merken.push("Nuova Infinity / LG DUALCOOL WZ");
  if (!merken.length) merken.push("LG Standard Plus / Nuova Infinity (standaard)");
  // verwarming: hoofdverwarming -> toestellen met sterke verwarmingscapaciteit, bijverwarmen -> instapreeksen
  const verw = d.verwarming || "";
  if (/hoofd/i.test(verw)) merken.unshift("HOOFDVERWARMING: Daikin Perfera / Mitsubishi Electric MSZ-AY");
  else if (/bij/i.test(verw)) merken.unshift("BIJVERWARMEN: Mitsubishi Heavy ZR / Daikin Sensira / LG Standard Plus");
  // multisplit: enkel binnenunits die op een multi passen (DUALCOOL WZ is enkel single split)
  if (/^Multisplit/.test(systeem)) {
    for (let i = 0; i < merken.length; i++) merken[i] = merken[i].replace("LG DUALCOOL WZ", "LG Standard Plus");
    if (total > 8.5 || kws.some((k) => k > 5.5)) systeem += " – LET OP: groot vermogen op 1 buitenunit (bv. Nuova 4P-CINF-MS100 of LG MU5R36, ± 10,5 kW); 2 single splits overwegen";
  }
  let tier = 1.0;
  if (has("Hoogste kwaliteit") || has("Laag verbruik") || has("Design")) tier = 1.35;
  else if (has("Stil") || has("Zuivere lucht") || has("AI-sturing")) tier = 1.15;
  if (has("Scherpe prijs") && tier > 1.0) tier -= 0.1;
  if (/hoofd/i.test(d.verwarming || "")) tier += 0.1;

  // prijsband (intern, incl. plaatsing, ruwe schatting)
  let base = 0;
  if (mono) base = kws.length * 1900;
  else kws.forEach((k) => { base += k <= 3.5 ? 1250 : k <= 5 ? 1550 : 1950; });
  if (rooms.length >= 2 && !mono && /Multisplit/.test(systeem)) base *= 0.92;
  if (wensen.length > 3) base *= 1.1;
  base *= tier;
  const lo = Math.round((base * 0.9) / 50) * 50, hi = Math.round((base * 1.2) / 50) * 50;
  const band = base ? `€ ${lo.toLocaleString("nl-BE")} – € ${hi.toLocaleString("nl-BE")}` : "-";

  // leadtemperatuur
  let pts = 0;
  if (rooms.length >= 2) pts += 2;
  if (has("Hoogste kwaliteit") || has("Laag verbruik")) pts += 1;
  if (d.dagdeel && d.dagdeel !== "Maakt niet uit") pts += 1;
  if (d.locatie === "Bedrijf") pts += 1;
  const dur = Number(d.duur_sec) || 0;
  if (dur > 0 && dur < 600) pts += 1;
  const temp = pts >= 4 ? "HEET" : pts >= 2 ? "WARM" : "LAUW";
  const priority = pts >= 4 ? "3" : pts >= 2 ? "2" : "1";

  // bron / gemeente
  const land = d.landingspagina || "";
  const m = land.match(/^\/airco\/([^/]+)\//);
  const gemeentePagina = m ? m[1] : "-";

  return { rooms, kws, total, systeem, multiIndex, merken, band, temp, priority, gemeentePagina, dur, wensen, mono };
}

function reportHtml(d, s) {
  const td = 'style="padding:9px 12px;border-bottom:1px solid #e3eaf0;vertical-align:top"';
  const th = 'style="padding:9px 12px;border-bottom:1px solid #e3eaf0;vertical-align:top;color:#5B6F80;width:38%"';
  const rows = s.rooms.map((r, i) =>
    `<tr><td ${td}>Ruimte ${i + 1}: ${esc(r.type)} (${esc(r.m2)})</td><td ${td} align="right"><b>&#177; ${nl(r.kw)} kW</b></td></tr>`).join("");
  const info = [
    ["Systeem", d.systeem], ["Waar", d.locatie + (d.bedrijf_type ? " (" + d.bedrijf_type + ")" : "")],
    ["Wensen", d.wensen || "Geen specifieke wensen"], ["Voorkeur dagdeel", d.dagdeel],
    ["Adres", [d.straat, [d.postcode, d.gemeente].filter(Boolean).join(" ")].filter(Boolean).join(", ")],
  ].map(([k, v]) => `<tr><td ${th}>${esc(k)}</td><td ${td}>${esc(v || "-")}</td></tr>`).join("");
  return `<h3 style="font-family:Arial,sans-serif;font-size:17px;margin:0 0 8px;color:#0A1622">Vermogen per ruimte</h3>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:15px;color:#0A1622">${rows}</table>
<p style="font-family:Arial,sans-serif;font-size:13px;color:#5B6F80;margin:8px 0 22px">Eerste inschatting op basis van oppervlakte, ori&#235;ntatie, glas en isolatie. Onze techniekers controleren dit aan de hand van uw foto&#39;s.</p>
<h3 style="font-family:Arial,sans-serif;font-size:17px;margin:0 0 8px;color:#0A1622">Uw gegevens</h3>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:15px;color:#0A1622">${info}</table>`;
}

// ---------- Monoblock (richtprijs is al aan de klant getoond) ----------
function parseMono(d) {
  try { const m = JSON.parse(d.mono_json || ""); if (m && Array.isArray(m.units)) return m; } catch (e) {}
  return null;
}
const eur = (n) => "€ " + Number(n || 0).toLocaleString("nl-BE", { minimumFractionDigits: Number(n || 0) % 1 ? 2 : 0, maximumFractionDigits: 2 });
// Monoblock sinds 01/12/2026: toestellen getoond incl. 6 % btw en plaatsing (l.pi), extra's excl. btw (l.p); totaal_excl blijft de som zonder btw.
const monoTot = (m) => (m && m.totaal_incl != null ? `${eur(m.totaal_incl)} incl. 6 % btw` : `${eur(m && m.totaal_excl)} excl. btw`);
const monoRegel = (l) => (l.pi != null ? `${eur(l.pi)} incl. 6 % btw` : l.p == null ? (l.txt || "—") : `${eur(l.p)} excl. btw`);
function monoReportHtml(d, m) {
  const td = 'style="padding:9px 12px;border-bottom:1px solid #e3eaf0;vertical-align:top"';
  const tdr = 'style="padding:9px 12px;border-bottom:1px solid #e3eaf0;vertical-align:top;white-space:nowrap"';
  const rows = (m.lines || []).map((l) => `<tr><td ${td}>${esc(l.t)}</td><td ${tdr} align="right"><b>${esc(monoRegel(l))}</b></td></tr>`).join("");
  const info = [
    ["Systeem", "Monoblock zonder buitenunit (Nuova Polar)"], ["Aantal toestellen", String((m.units || []).filter((u) => u.actief).length)],
    ["Voorkeur dagdeel", d.dagdeel],
    ["Adres", [d.straat, [d.postcode, d.gemeente].filter(Boolean).join(" ")].filter(Boolean).join(", ")],
  ].map(([k, v]) => `<tr><td style="padding:9px 12px;border-bottom:1px solid #e3eaf0;vertical-align:top;color:#5B6F80;width:38%">${esc(k)}</td><td ${td}>${esc(v || "-")}</td></tr>`).join("");
  return `<h3 style="font-family:Arial,sans-serif;font-size:17px;margin:0 0 8px;color:#0A1622">Uw richtprijs</h3>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:15px;color:#0A1622">${rows}
<tr><td style="padding:12px;background:#FFF4E8;font-weight:bold">Richtprijs ${m.totaal_incl != null ? "incl. 6 %" : "excl."} btw</td><td style="padding:12px;background:#FFF4E8;font-weight:bold;font-size:20px;color:#C2691E;white-space:nowrap" align="right">${eur(m.totaal_incl != null ? m.totaal_incl : m.totaal_excl)}</td></tr></table>
<p style="font-family:Arial,sans-serif;font-size:13px;color:#5B6F80;margin:8px 0 22px">Standaardplaatsing per toestel: boringen, condensafvoer, standaard roosters, aansluiting op het stopcontact, testen en uitleg. Diamantboring droog met stofafzuiging. Toestelprijzen incl. 6&nbsp;% btw en standaardplaatsing (particulier, woning); extra's excl. btw. Bedrijven: 21&nbsp;% btw. Definitieve prijs na gratis plaatsbezoek. Geplaatst ongeveer 2 weken na uw akkoord.</p>
<h3 style="font-family:Arial,sans-serif;font-size:17px;margin:0 0 8px;color:#0A1622">Uw gegevens</h3>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:15px;color:#0A1622">${info}</table>`;
}

// ---------- Lead-mail naar Smart Cooling via Brevo (v10) ----------
// Env: BREVO_API_KEY (verplicht voor de mail), LEAD_MAIL_TO (default info@smartcooling.be),
//      LEAD_MAIL_FROM (default info@smartcooling.be). Zonder BREVO_API_KEY wordt de mail overgeslagen.
const SITE = "https://smartcooling.be";
const MAIL_TO = () => process.env.LEAD_MAIL_TO || "info@smartcooling.be";
const MAIL_FROM = () => process.env.LEAD_MAIL_FROM || "info@smartcooling.be";
const telHref = (t) => "tel:" + String(t || "").replace(/[^\d+]/g, "");
const mrow = (k, v) => `<tr><td style="padding:7px 14px 7px 0;color:#5B6F80;font-size:14px;white-space:nowrap;vertical-align:top;width:34%">${k}</td><td style="padding:7px 0;font-size:15px;color:#0A1622;vertical-align:top">${v}</td></tr>`;
// alleen ingevulde velden tonen
const mrows = (pairs) => pairs.filter(([, v]) => v != null && String(v).trim() !== "" && String(v) !== "-").map(([k, v, raw]) => mrow(k, raw ? v : esc(v))).join("");
const mblock = (title, rowsHtml, accent) => rowsHtml ? `<tr><td style="padding:18px 28px 6px"><div style="font-family:Arial,sans-serif;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:${accent || "#1B6FB3"};font-weight:bold;border-bottom:2px solid ${accent || "#1B6FB3"};padding-bottom:4px;margin-bottom:6px">${title}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-family:Arial,sans-serif">${rowsHtml}</table></td></tr>` : "";

// Bel / WhatsApp / Mail-knoppen (WhatsApp met vooraf ingevuld bericht)
const waNumber = (t) => { let n = String(t || "").replace(/[^\d+]/g, ""); if (n.startsWith("00")) n = n.slice(2); else if (n.startsWith("+")) n = n.slice(1); else if (n.startsWith("0")) n = "32" + n.slice(1); return n; };
// Leadtemperatuur voor het korte formulier (geen Aircocheck-data)
function shortTemp(d) {
  let pts = 0;
  const n = parseInt(d.aantal, 10); if (n >= 2) pts += 2; else if (n === 1) pts += 1;
  if (d.belmoment) pts += 1;
  if ((d.bericht || "").trim().length > 40) pts += 1;
  if (/monoblock/i.test(d.systeem || "")) pts += 1;
  return pts >= 4 ? "HEET" : pts >= 2 ? "WARM" : "LAUW";
}
function actionsHtml(d, naam) {
  const tel = d.gsm || d.telefoon; if (!tel && !d.email) return "";
  // tabel-knoppen: Outlook negeert padding op <a>, dus de cel krijgt de kleur en de padding
  const btn = (bg, href, txt) => `<td style="padding:0 8px 0 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="${bg}" style="background:${bg};border-radius:8px;padding:12px 20px"><a href="${href}" style="color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;font-family:Arial,sans-serif;display:inline-block">${txt}</a></td></tr></table></td>`;
  const voornaam = d.voornaam || (naam || "").split(" ")[0] || "";
  const waText = `Dag ${voornaam}, bedankt voor uw aanvraag via ${isMetaLead(d) ? "onze advertentie op Facebook/Instagram" : "smartcooling.be"}. Wanneer past het u om kort te bellen voor een gratis plaatsbezoek? Mvg, Smart Cooling`;
  return `<tr><td style="padding:16px 28px 2px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>` +
    (tel ? btn("#1B6FB3", telHref(tel), "&#9742; Bel") + btn("#25D366", "https://wa.me/" + waNumber(tel) + "?text=" + encodeURIComponent(waText), "WhatsApp") : "") +
    (d.email ? btn("#5B6F80", "mailto:" + esc(d.email), "&#9993; Mail") : "") + `</tr></table></td></tr>`;
}
// Voorgestelde volgende stap (intern)
function nextStep(ctx) {
  const { d, mono, s } = ctx;
  const wanneer = d.dagdeel && d.dagdeel !== "Maakt niet uit" ? ` (klant is best bereikbaar: ${d.dagdeel.toLowerCase()})` : d.belmoment ? ` (gewenst belmoment: ${d.belmoment.toLowerCase()})` : "";
  if (mono) return `richtprijs is al getoond – bel voor het plaatsbezoek en bevestig de offerte${wanneer}.`;
  if (s && s.temp === "HEET") return `warme lead – vandaag nog bellen${wanneer}.`;
  if (s && s.temp === "WARM") return `binnen 24 u bellen${wanneer}.`;
  return `bellen of mailen binnen 1–2 werkdagen${wanneer}.`;
}

// Meta-lead (via meta-leads-sync) of website-aanvraag? Meta zet bron_pagina "Meta-advertentie – …"
const isMetaLead = (d) => /^Meta-advertentie/i.test((d && d.bron_pagina) || "");
function leadMailHtml(ctx) {
  const { d, form, naam, mono, s } = ctx;
  const isMonoSys = !!mono || /monoblock/i.test(d.systeem || "");
  const typeLabel = isMonoSys ? "Monoblock" : "Airco met buitenunit";
  const meta = isMetaLead(d);
  const bronLabel = meta ? "Meta-leadformulier" + (d.systeem ? " · " + d.systeem : "") : form === "aircocheck" ? "Aircocheck" : form === "kras" ? "Kraskaart-actie" : "kort formulier";
  const adres = [d.straat ? [d.straat, d.huisnr].filter(Boolean).join(" ") : "", [d.postcode, d.gemeente].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const klant = mrows([
    ...(ctx.kras && ctx.kras.korting ? [["🎟 Kraskaart", `<span style="font-size:18px;color:#C2691E;font-weight:bold">€ ${esc(ctx.kras.korting)} gewonnen</span> · code <b>${esc(ctx.kras.code)}</b> · nr. ${esc(ctx.kras.nummer)}${ctx.kras.nieuw ? "" : " · <b>al eerder deelgenomen</b>"}`, true]] : ctx.kras && ctx.kras.fout ? [["🎟 Kraskaart", "niet toegekend: " + esc(ctx.kras.fout), true]] : []),
    ["Naam", "<b>" + esc(naam || "-") + "</b>", true],
    ["GSM", d.gsm || d.telefoon ? `<a href="${telHref(d.gsm || d.telefoon)}" style="color:#1B6FB3;text-decoration:none"><b>${esc(d.gsm || d.telefoon)}</b></a>` : "", true],
    ["E-mail", d.email ? `<a href="mailto:${esc(d.email)}" style="color:#1B6FB3;text-decoration:none">${esc(d.email)}</a>` : "", true],
    ["Adres", adres ? esc(adres) + `<br><span style="font-size:13px"><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(adres)}" style="color:#1B6FB3">Street View / kaart</a> &nbsp;·&nbsp; <a href="${esc((ctx.afstand && ctx.afstand.maps) || ("https://www.google.com/maps/dir/?api=1&origin=" + encodeURIComponent(HQ.label) + "&destination=" + encodeURIComponent(adres)))}" style="color:#1B6FB3">Route vanaf Heusden-Zolder</a></span>` : "", true],
    ["Afstand", ctx.afstand ? (ctx.afstand.km != null
        ? `<b>± ${Math.round(ctx.afstand.km)} km</b> rijden · ± ${Math.round(ctx.afstand.min)} min`
        : `± ${Math.round(ctx.afstand.vogel)} km (vogelvlucht)`) + ((ctx.afstand.km || ctx.afstand.vogel) > 40 ? ` &nbsp;<span style="background:#FFF4E8;color:#C2691E;border-radius:10px;padding:2px 8px;font-size:12px;font-weight:bold">ver &gt; 40 km</span>` : "") : "", true],
    ["Best bereikbaar", d.dagdeel || d.belmoment],
  ]);
  let aanvraag = "", intern = "", monoHtml = "";
  if (mono) {
    const units = (mono.units || []).map((u) => `Monoblock ${u.nr}: ${esc(u.model)} (${esc(u.m2)}, ${esc(u.kw)}) – ${u.actief ? "<b>" + (u.prijs_incl != null ? eur(u.prijs_incl) + " incl. 6 % btw" : eur(u.prijs)) + "</b>" : "<b style=\"color:#B42318\">niet mogelijk: " + esc(u.reden) + "</b>"}`).join("<br>");
    const lines = (mono.lines || []).map((l) => `${esc(l.t)}: <b>${esc(monoRegel(l))}</b>`).join("<br>");
    monoHtml = mrows([
      ["Toestellen", units, true],
      ["Offerteregels", lines, true],
      ["Richtprijs getoond", `<span style="font-size:20px;color:#C2691E;font-weight:bold">${esc(monoTot(mono))}</span>${mono.totaal_incl != null ? " (= " + eur(mono.totaal_excl) + " excl. btw)" : ""}`, true],
      ["Extra's", d.mono_extras],
      ["Controles", esc(d.mono_checks || "").replace(/ \| /g, "<br>"), true],
    ]);
  } else if (form === "kras") {
    aanvraag = mrows([
      ["Kraskaart", `<span style="font-size:20px;color:#C2691E;font-weight:bold">€ ${esc(d.korting || "?")} extra korting</span>`, true],
      ["Code", "<b>" + esc(d.code || "") + "</b>", true],
      ["Geldig tot", d.geldig_tot],
      ["Deelnemer nr.", d.nummer],
      ["Stap", d.stap === "start" ? "<b>1/2 · gegevens gegeven, gekrast</b> (aantal/m² volgt als de klant verder gaat)" : d.stap === "klaar" ? "<b>2/2 · aangevuld ✅</b>" : ""],
      ["Aantal airco's", d.aantal],
      ["Grootte per ruimte", esc(d.ruimtes_m2 || "").replace(/\n/g, "<br>"), true],
      ["Voorkeur merk", d.merk],
      ["Interesse", d.interesse],
      ["Wanneer", d.wanneer],
    ]);
  } else if (form === "aircocheck") {
    let rooms = []; try { rooms = JSON.parse(d.ruimtes_json || "[]"); } catch (e) { rooms = []; }
    const ruimtes = rooms.length
      ? rooms.map((r, i) => `Ruimte ${i + 1}: <b>${esc(r.type)}</b> · ${esc(r.m2)} · ± ${esc(nl(r.kw))} kW`).join("<br>")
      : (d.ruimtes || "").split(" | ").filter(Boolean).map(esc).join("<br>");
    const locatie = (d.locatie || "") + (d.locatie === "Bedrijf" ? ` (${[d.bedrijf_type, d.bedrijf_m2 && d.bedrijf_m2 + " m²", d.bedrijf_personen && d.bedrijf_personen + " pers.", d.bedrijf_apparatuur && "apparatuur: " + d.bedrijf_apparatuur].filter(Boolean).join(", ")})` : "");
    aanvraag = mrows([
      ["Systeem", "<b>" + esc(d.systeem || "") + "</b>", true],
      ["Locatie", locatie],
      ["Ruimtes", ruimtes, true],
      ["Totaal vermogen", s ? "<b>± " + nl(s.total) + " kW</b>" : "", true],
      ["Buitenunits", d.buitenunits],
      ["Top 3 wensen", (d.wensen || "").split(", ").filter((w) => w && w !== d.prioriteit).join(", ")],
      ["Weegt het zwaarst", d.prioriteit],
      ["Verwarming", d.verwarming],
    ]);
    if (s) intern = mrows([
      ["Advies systeem", "<b>" + esc(s.systeem) + "</b>", true],
      ["Merk-kader", s.merken.join(" / ")],
      ["Prijsband", "<b>" + esc(s.band) + "</b> incl. plaatsing (ruwe schatting)", true],
      ["Leadtemperatuur", "<b>" + esc(s.temp) + "</b>", true],
    ]);
  } else {
    const ruimte = Array.isArray(d.ruimte) ? d.ruimte.join(", ") : (d.ruimte || "");
    aanvraag = mrows([
      ["Type", "<b>" + esc(d.systeem || "") + "</b>", true],
      ["Aantal airco('s)", d.aantal], ["Grootte per ruimte", esc(d.ruimtes_m2 || "").replace(/\n/g, "<br>"), true], ["Type ruimte", ruimte], ["Gewenste plaatsing", d.plaatsingsdatum],
      ["Bericht", esc(d.bericht || "").replace(/\n/g, "<br>"), true],
    ]);
  }
  const herkomst = mrows([
    ["Pagina", (() => { const v = (d.landingspagina && d.landingspagina !== "/" ? d.landingspagina : d.bron_pagina) || ""; return !v || v === "/" ? "Homepagina" : v.charAt(0) === "/" ? SITE + v : v; })()],
    ["Apparaat", d.apparaat && d.apparaat !== "mobiel" && d.apparaat !== "desktop" ? d.apparaat : ""],
  ]);
  const a = ctx.afp || {}, link = afp.kaartLink(a.kaart_id);
  const afpHtml = a.ok
    ? `<span style="display:inline-block;background:#E6F4EA;color:#1E7B34;border-radius:14px;padding:5px 14px;font-weight:bold">&#10004; Lead in AircoFlowPro</span>${link ? ` &nbsp;<a href="${esc(link)}" style="color:#1B6FB3;font-weight:bold">Open de kaart</a>` : a.bestond ? ` <span style="color:#5B6F80">(de kaart staat in het Archief)</span>` : ""}${a.pogingen > 1 ? ` <span style="color:#5B6F80">(na ${a.pogingen} pogingen)</span>` : ""}`
    : `<span style="display:inline-block;background:#FDECEC;color:#B42318;border-radius:14px;padding:5px 14px;font-weight:bold">&#10008; NIET in AircoFlowPro gezet</span> &nbsp;<span style="color:#B42318">${ctx.opnieuwProberen ? "Wordt tot 48 uur na de aanvraag elke 10 minuten opnieuw geprobeerd." : "Lead handmatig invoeren."}</span><br><span style="font-size:12px;color:#5B6F80">${esc(a.fout || a.overgeslagen || "onbekende fout")}</span>`;
  const temp = s ? s.temp : mono ? "HEET" : shortTemp(d);
  const tempKleur = /HEET/.test(temp) ? "#C0392B" : /WARM/.test(temp) ? "#D68910" : "#1B6FB3";
  return `<!doctype html><html><body style="margin:0;padding:0;background:#EEF3F7">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EEF3F7"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="620" cellpadding="0" cellspacing="0" style="max-width:620px;width:100%;background:#fff;border-radius:14px;overflow:hidden;font-family:Arial,sans-serif">
<tr><td style="padding:24px 28px 10px;border-bottom:1px solid #E3EAF0"><img src="${SITE}/assets/logo.png" width="170" alt="Smart Cooling" style="display:block;width:170px;height:auto;border:0"></td></tr>
<tr><td style="padding:22px 28px 4px">${meta ? `<div style="display:inline-block;background:#1877F2;color:#fff;border-radius:6px;padding:4px 10px;font-size:13px;font-weight:bold;letter-spacing:1px">📣 META-ADVERTENTIE (Facebook / Instagram)</div>` : `<div style="display:inline-block;background:#0A1622;color:#fff;border-radius:6px;padding:4px 10px;font-size:13px;font-weight:bold;letter-spacing:1px">🌐 WEBSITE smartcooling.be</div>`}
<div style="font-size:24px;font-weight:bold;color:#0A1622;margin:6px 0 10px">${esc(naam || "Onbekend")}${d.gemeente ? ` <span style="font-weight:normal;color:#5B6F80">· ${esc(d.gemeente)}</span>` : ""}</div>
<span style="display:inline-block;background:${tempKleur};color:#fff;border-radius:14px;padding:5px 14px;font-size:13px;font-weight:bold">${esc(temp)}</span> <span style="display:inline-block;background:${isMonoSys ? "#C2691E" : "#1B6FB3"};color:#fff;border-radius:14px;padding:5px 14px;font-size:13px;font-weight:bold">${esc(typeLabel)}</span> <span style="font-size:12px;color:#5B6F80">via ${esc(bronLabel)}</span></td></tr>
${actionsHtml(d, naam)}
${ctx.eerder ? `<tr><td style="padding:12px 28px 0"><div style="background:#FDECEC;border-left:6px solid #C0392B;border-radius:6px;padding:12px 14px;font-size:14px;color:#0A1622"><div style="font-size:18px;font-weight:bold;color:#C0392B;margin-bottom:4px">&#128222; OPNIEUW INGEVULD &ndash; BEL DRINGEND</div>Deze klant vulde al eerder in op <b>${esc(ctx.eerder.datum)}${ctx.eerder.uur ? " om " + esc(ctx.eerder.uur) : ""}</b>${ctx.eerder.aantal > 1 ? ` (al <b>${ctx.eerder.aantal}×</b> eerder)` : ""} en heeft nog interesse.${ctx.rapportOvergeslagen ? `<br><span style="font-size:13px;color:#5B6F80">Adviesrapport niet opnieuw naar de klant gestuurd (al een aanvraag in de laatste 24 u).</span>` : ""}</div></td></tr>` : ctx.alBekend ? `<tr><td style="padding:12px 28px 0"><div style="background:#FDECEC;border-left:6px solid #C0392B;border-radius:6px;padding:12px 14px;font-size:14px;color:#0A1622"><div style="font-size:18px;font-weight:bold;color:#C0392B;margin-bottom:4px">&#128222; BESTAANDE KLANT VROEG OPNIEUW &ndash; BEL DRINGEND</div>${ctx.alBekend === "nieuwe kaart" ? "Deze klant stond al in AircoFlowPro. De aanvraag staat als nieuwe kaart in Nieuwe lead." : "Deze klant had al een kaart in AircoFlowPro. De nieuwe aanvraag staat erbij."}</div></td></tr>` : ""}
${nextStep(ctx) ? `<tr><td style="padding:12px 28px 0"><div style="background:#E8F1FA;border-left:4px solid #1B6FB3;border-radius:6px;padding:10px 14px;font-size:14px;color:#0A1622">&#10148; <b>Volgende stap:</b> ${nextStep(ctx)}</div></td></tr>` : ""}
${mblock("Klant", klant)}
${mblock("Aanvraag", aanvraag)}
${mblock("Monoblock – richtprijs zoals getoond aan de klant", monoHtml, "#C2691E")}
${mblock("Intern advies (niet voor de klant)", intern, "#5B6F80")}
${mblock("Herkomst", herkomst, "#5B6F80")}
<tr><td style="padding:20px 28px 26px"><div style="background:#F6F9FC;border-radius:10px;padding:14px 16px;font-size:14px">${afpHtml}</div></td></tr>
<tr><td style="padding:14px 28px;background:#0A1622;color:#9FB3C4;font-size:12px">Smart Cooling · automatische lead-melding · beantwoord deze mail om de klant rechtstreeks te mailen</td></tr>
</table></td></tr></table></body></html>`;
}

async function sendLeadMail(ctx) {
  const key = process.env.BREVO_API_KEY;
  if (!key) { console.warn("BREVO_API_KEY ontbreekt – lead-mail overgeslagen"); return false; }
  const { d, naam, mono, form } = ctx;
  const type = (mono || /monoblock/i.test(d.systeem || "")) ? "Monoblock" : "Airco";
  const ok = ctx.afp && ctx.afp.ok;
  const temp = ctx.s ? ctx.s.temp : mono ? "HEET" : shortTemp(d);
  const meta = isMetaLead(d);
  // Meta (11/12/2026, Ekrem): merk + model bovenaan in het onderwerp, bv. "📣 META · 🔥 HEET · Toshiba Shorai Curve · naam · gemeente · km"
  const typeOnderwerp = meta && d.systeem && type !== "Monoblock" ? d.systeem : type;
  const prefix = (meta ? "📣 META · " : "🌐 SITE · ") + (!ok ? "⚠ NIET IN AIRCOFLOWPRO · " + typeOnderwerp : (temp === "HEET" ? "🔥 HEET" : temp === "WARM" ? "🟠 WARM" : "🔵 LAUW") + " · " + typeOnderwerp);
  const extra = ctx.kras && ctx.kras.korting ? "🎟 Kraskaart € " + ctx.kras.korting + " · " + ctx.kras.code : form === "kras" ? "🎟 Kraskaart € " + (d.korting || "?") + " · " + (d.code || "") : mono ? eur(mono.totaal_excl) : ctx.s && ctx.s.rooms.length ? ctx.s.rooms.length + (ctx.s.rooms.length === 1 ? " ruimte" : " ruimtes") : "";
  const herhaal = ctx.eerder ? "🔁 OPNIEUW INGEVULD (eerder " + ctx.eerder.datum + ") – BEL DRINGEND · " : ctx.alBekend ? "🔁 BESTAANDE KLANT VROEG OPNIEUW – BEL DRINGEND · " : "";
  const subject = [herhaal + prefix, d.naam || naam || "onbekend", d.gemeente, extra, ctx.afstand && ctx.afstand.km != null ? Math.round(ctx.afstand.km) + " km" : ""].filter(Boolean).join(" · ");
  const body = {
    sender: { name: meta ? "Smart Cooling META" : "Smart Cooling website", email: MAIL_FROM() },
    ...(ctx.eerder || ctx.alBekend ? { headers: { "X-Priority": "1", "Importance": "high" } } : {}),
    to: [{ email: MAIL_TO() }],
    subject, htmlContent: leadMailHtml(ctx),
    tags: ["lead", form],
  };
  if (d.email && /@/.test(d.email)) body.replyTo = { email: d.email, name: naam || d.email };
  const res = await fetch("https://api.brevo.com/v3/smtp/email", { method: "POST", headers: { "api-key": key, "Content-Type": "application/json", "Accept": "application/json" }, body: JSON.stringify(body) });
  const txt = await res.text();
  if (!res.ok) throw new Error("Brevo " + res.status + ": " + txt.slice(0, 300));
  console.log("lead-mail sent:", txt.slice(0, 120));
  return true;
}
// Rijafstand vanaf Smart Cooling (Lochtemanweg 96, Heusden-Zolder) – OpenStreetMap/OSRM, gratis, geen key.
const HQ = { lat: 51.0314063, lon: 5.2314989, label: "Lochtemanweg 96, 3550 Heusden-Zolder" };
async function afstand(d) {
  const adres = [d.straat ? [d.straat, d.huisnr].filter(Boolean).join(" ") : "", d.postcode, d.gemeente].filter(Boolean).join(", ");
  if (!d.gemeente && !d.postcode) return null;
  const ua = { "User-Agent": "smartcooling.be lead-mail (info@smartcooling.be)", "Accept": "application/json" };
  const geo = async (q) => { const r = await fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=be&q=" + encodeURIComponent(q), { headers: ua }); const j = await r.json(); return j && j[0] ? { lat: +j[0].lat, lon: +j[0].lon } : null; };
  let p = await geo(adres + ", België");
  if (!p && d.gemeente) p = await geo([d.postcode, d.gemeente].filter(Boolean).join(" ") + ", België");
  if (!p) return null;
  const toRad = (x) => x * Math.PI / 180, R = 6371;
  const dLat = toRad(p.lat - HQ.lat), dLon = toRad(p.lon - HQ.lon);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(HQ.lat)) * Math.cos(toRad(p.lat)) * Math.sin(dLon / 2) ** 2;
  const vogel = 2 * R * Math.asin(Math.sqrt(a));
  let km = null, min = null;
  try {
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${HQ.lon},${HQ.lat};${p.lon},${p.lat}?overview=false`, { headers: ua });
    const j = await r.json();
    if (j && j.code === "Ok" && j.routes && j.routes[0]) { km = j.routes[0].distance / 1000; min = j.routes[0].duration / 60; }
  } catch (e) {}
  const maps = "https://www.google.com/maps/dir/?api=1&origin=" + encodeURIComponent(HQ.label) + "&destination=" + encodeURIComponent(adres || (p.lat + "," + p.lon));
  return { km, min, vogel, maps };
}
const withTimeout = (p, ms, label) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + " duurde langer dan " + ms / 1000 + " s")), ms))]);

// ---- HTML helpers voor de beschrijving van de aanvraag (wordt de tekst in Notities van de kaart, zie lib/afp.js) ----
const ed = (v) => String(v == null || v === "" ? "-" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const row = (k, v) => `<tr><td style="padding:3px 14px 3px 0;color:#5b6b7a;white-space:nowrap;vertical-align:top">${k}</td><td style="padding:3px 0;vertical-align:top">${v}</td></tr>`;
const block = (title, rows) => `<h4 style="margin:14px 0 4px;color:#0A1622">${title}</h4><table style="border-collapse:collapse;font-size:14px">${rows.join("")}</table>`;
// Klantmail kraskaart: enkel het bedrag (NOOIT de code) + voorwaarden
async function sendKrasKlantMail(ctx) {
  const key = process.env.BREVO_API_KEY; if (!key) return false;
  const { d, naam } = ctx; if (!d.email || !/@/.test(d.email)) return false;
  const k = ctx.kras.korting, vn = esc(d.voornaam || naam || "");
  const html = `<!doctype html><html><body style="margin:0;background:#EEF3F7;font-family:Arial,Helvetica,sans-serif;color:#0A1622">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<tr><td style="background:#fff;text-align:center;padding:22px 0 16px;border-bottom:6px solid #8FD6F2;border-radius:12px 12px 0 0"><img src="https://smartcooling.be/assets/logo.png" alt="Smart Cooling" width="190" style="display:inline-block"></td></tr>
<tr><td style="padding:16px 0 0"><table role="presentation" width="100%" style="background:#fff;border-radius:14px"><tr><td style="padding:24px 26px">
<p style="font-size:24px;font-weight:bold;margin:0 0 8px">Dag ${vn}, proficiat!</p>
<p style="font-size:15px;line-height:1.55;margin:0 0 14px">${ctx.form === "kras" ? "Bedankt voor uw deelname aan onze kraskaart-actie. Uw korting is vastgelegd:" : "Bedankt voor uw Aircocheck. Uw persoonlijk adviesrapport krijgt u in een aparte mail. Uw kraskaart-korting is vastgelegd:"}</p>
<div style="background:#FFF8E1;border:3px dashed #C9A227;border-radius:16px;text-align:center;padding:20px 16px">
<div style="display:inline-block;background:#0A1622;color:#F3C845;font-size:12px;font-weight:bold;letter-spacing:2px;border-radius:999px;padding:5px 12px;margin-bottom:8px">KRASKAART · ACTIE NOV &amp; DEC</div>
<div style="font-size:16px;font-weight:bold;color:#5B6F80">U hebt gewonnen</div>
<div style="font-size:56px;font-weight:bold;line-height:1.1;margin:4px 0">€ ${k}</div>
<div style="font-size:17px;font-weight:bold;color:#1E8FC6">EXTRA KORTING op uw airco met plaatsing</div>
<div style="font-size:13px;color:#5B6F80;margin-top:10px">Deze korting staat al bij uw aanvraag. U hoeft niets te bewaren of te vermelden.</div></div>
<table role="presentation" width="100%" style="margin-top:14px;background:#EAF4FA;border-radius:12px;font-size:14px" cellpadding="0" cellspacing="0"><tr><td style="padding:12px 16px">
<b>Zo krijgt u uw € ${k}:</b>
<table role="presentation" width="100%" style="font-size:14px;margin-top:6px" cellpadding="4" cellspacing="0">
<tr><td style="color:#5B6F80;border-bottom:1px solid #D6E4EE">Offerte boven € 2.000</td><td align="right" style="border-bottom:1px solid #D6E4EE"><b>volledig als korting</b></td></tr>
<tr><td style="color:#5B6F80;border-bottom:1px solid #D6E4EE">t/m € 2.000</td><td align="right" style="border-bottom:1px solid #D6E4EE"><b>€ ${Math.min(k,100)} korting</b></td></tr>
<tr><td style="color:#5B6F80;border-bottom:1px solid #D6E4EE">t/m € 1.750</td><td align="right" style="border-bottom:1px solid #D6E4EE"><b>€ ${Math.min(k,75)} korting</b></td></tr>
<tr><td style="color:#5B6F80">t/m € 1.500</td><td align="right"><b>€ 50 korting</b></td></tr></table>
<p style="margin:8px 0 0;font-size:13px">Het verschil krijgt u als <b>tegoed op uw eerste jaarlijkse onderhoud</b> (geldig t/m ${kras.TEGOED_TOT}). U verliest dus niets. Bedragen excl. btw, vóór korting.</p>
</td></tr></table>
</td></tr></table></td></tr>
<tr><td style="padding:16px 0 0"><table role="presentation" width="100%" style="background:#fff;border-radius:14px"><tr><td style="padding:22px 26px">
<p style="font-size:19px;font-weight:bold;margin:0 0 10px">Zo gaat het verder</p>
<ol style="padding-left:20px;margin:0;font-size:14.5px;line-height:1.6">${ctx.form === "kras" ? "<li><b>Binnen 2 werkdagen</b> bellen wij u om uw wensen kort te overlopen. Daarna krijgt u uw gratis offerte, met uw korting al verrekend.</li>" : "<li><b>Binnen 3 dagen</b> sturen wij uw richtprijs-offerte, met uw korting al verrekend.</li>"}
<li>Stuur ons <b>een paar foto's</b> (plaats binnenunit, buitenunit, stopcontact) via WhatsApp of als antwoord op deze mail.</li>
<li>Daarna uw <b>definitieve offerte</b> via uw foto's of een gratis plaatsbezoek. Ook daarin staat uw korting.</li></ol>
<p style="margin:16px 0 0;text-align:center"><a href="https://wa.me/32470961121" style="display:inline-block;background:#46B4E8;color:#0A1622;text-decoration:none;font-weight:bold;border-radius:999px;padding:13px 26px">Foto's sturen via WhatsApp</a></p>
<p style="margin:10px 0 0;text-align:center"><a href="https://www.instagram.com/smartcooling.be/" style="color:#1E8FC6;font-weight:bold;text-decoration:none">Volg ons op Instagram</a></p>
</td></tr></table></td></tr>
<tr><td style="padding:14px 6px;font-size:11.5px;color:#5B6F80;line-height:1.5"><b>Actievoorwaarden kraskaart:</b> ${esc(kras.VOORWAARDEN_KORT)}</td></tr>
<tr><td style="background:#0A1622;color:#9FB3C4;font-size:12px;padding:14px 26px;border-radius:0 0 12px 12px">Smart Cooling · Lochtemanweg 96, 3550 Heusden-Zolder · erkend koeltechnisch bedrijf ENREF/03568 · De offerte is gratis.</td></tr>
</table></td></tr></table></body></html>`;
  const res = await fetch("https://api.brevo.com/v3/smtp/email", { method: "POST", headers: { "api-key": key, "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({ sender: { name: "Smart Cooling", email: MAIL_FROM() }, to: [{ email: d.email, name: naam || d.email }], replyTo: { email: MAIL_FROM() }, subject: `Proficiat ${d.voornaam || ""}: € ${k} extra korting op uw airco`.replace("  ", " "), htmlContent: html, tags: ["kras"] }) });
  if (!res.ok) throw new Error("Brevo " + res.status + ": " + (await res.text()).slice(0, 200));
  return true;
}

const FORMULIEREN = ["offerte", "aircocheck", "kras"];
// Leest de aanvraag: score/richtprijs, titel en beschrijving (die twee worden de Notities van de kaart in AircoFlowPro). Gooit nooit.
async function maakLead(payload, opts) {
  opts = opts || {};
  const form = payload.form_name || "offerte";
  const d = payload.data || {};
  const naam = [d.voornaam, d.naam].filter(Boolean).join(" ").trim();
  const ctx = { d, form, naam, mono: null, s: null, afp: null, titel: "", beschrijving: "", op: payload.created_at || "" };
  let titel = "", beschrijving = "";
  try {
    const isMono = /monoblock/i.test(d.systeem || "");
    const mono = ctx.mono = form === "aircocheck" ? parseMono(d) : null;
    if (form === "aircocheck" && mono) {
      const units = (mono.units || []).map((u) => `Monoblock ${u.nr}: ${esc(u.model)} (${esc(u.m2)}, ${esc(u.kw)}) – ${u.actief ? (u.prijs_incl != null ? eur(u.prijs_incl) + " incl. 6 % btw" : eur(u.prijs)) : "<b style=\"color:#B42318\">NIET MOGELIJK: " + esc(u.reden) + "</b>"}`).join("<br>");
      const lines = (mono.lines || []).map((l) => `${esc(l.t)}: <b>${esc(monoRegel(l))}</b>`).join("<br>");
      beschrijving =
        `<p style="font-size:15px;margin:0 0 6px"><b>AIRCOCHECK MONOBLOCK via smartcooling.be</b> &nbsp; <span style="background:#2471a3;color:#fff;border-radius:10px;padding:2px 10px;font-weight:700">RICHTPRIJS GETOOND</span></p>` +
        block("Klant", [row("Naam", ed(naam)), row("Gemeente", ed(d.gemeente)), row("GSM", ed(d.gsm)), row("E-mail", ed(d.email)), row("Best bereikbaar", "<b>" + ed(d.dagdeel) + "</b>")]) +
        block("Toestellen", [row("Monoblocks", units || "-"), row("Controles", ed(d.mono_checks).replace(/ \| /g, "<br>"))]) +
        block("Offerte (zoals getoond aan de klant)", [row("Regels", lines || "-"), row("Richtprijs", "<b>" + esc(monoTot(mono)) + "</b>" + (mono.totaal_incl != null ? " (= " + eur(mono.totaal_excl) + " excl. btw; toestellen incl. 6 %, extra's excl. btw)" : " (6 % particulier / 21 % bedrijf)")), row("Extra's", ed(d.mono_extras))]) +
        block("Herkomst", [row("Bronpagina", ed(d.bron_pagina)), row("Landingspagina", ed(d.landingspagina)), row("Apparaat / duur", ed(d.apparaat) + " · " + (Number(d.duur_sec) ? Math.round(Number(d.duur_sec) / 60) + " min" : "-"))]);
      titel = `Aircocheck monoblock - ${naam || "onbekend"} - ${d.gemeente || ""}`.replace(/ - $/, "");
    } else if (form === "aircocheck") {
      const s = score(d); ctx.s = s;
      // Kraskaart (enkel airco met buitenunit): token controleren, deelname vastleggen, interne code
      if (d.kras_token) {
        if (isMono) ctx.kras = { fout: "monoblock gekozen: kraskaart geldt enkel voor airco met buitenunit" };
        else if (!opts.krasStore) ctx.kras = { fout: "opslag niet beschikbaar" };
        else { try { ctx.kras = await kras.claim(opts.krasStore, d.kras_token, d.email, d.gsm); } catch (e) { ctx.kras = { fout: e.message }; } }
        console.log("kraskaart:", JSON.stringify(ctx.kras));
      }
      const tempKleur = /HEET/i.test(s.temp) ? "#c0392b" : /WARM/i.test(s.temp) ? "#d68910" : "#2471a3";
      const ruimtes = (d.ruimtes || "").split(" | ").filter(Boolean).map(esc).join("<br>") || "-";
      const locatie = ed(d.locatie) + (d.locatie === "Bedrijf" ? ` (${ed(d.bedrijf_type)}, ${ed(d.bedrijf_m2)} m², ${ed(d.bedrijf_personen)} pers., apparatuur ${ed(d.bedrijf_apparatuur)})` : "");
      beschrijving =
        `<p style="font-size:15px;margin:0 0 6px"><b>AIRCOCHECK via smartcooling.be</b> &nbsp; <span style="background:${tempKleur};color:#fff;border-radius:10px;padding:2px 10px;font-weight:700">${ed(s.temp)}</span></p>` +
        block("Klant", [
          row("Naam", ed(naam)), row("Gemeente", ed(d.gemeente)), row("GSM", ed(d.gsm)), row("E-mail", ed(d.email)),
          row("Best bereikbaar", "<b>" + ed(d.dagdeel) + "</b>"),
        ]) +
        block("Wat wil de klant?", [
          row("Systeem", "<b>" + ed(d.systeem) + "</b>"), row("Locatie", locatie), row("Ruimtes", ruimtes),
          row("Totaal vermogen", "<b>± " + ed(nl(s.total)) + " kW</b>"), row("Buitenunits", ed(d.buitenunits)), row("Wensen", ed(d.wensen)), row("Verwarming", ed(d.verwarming)),
        ]) +
        block("Advies (intern, niet voor klant)", [
          row("Advies systeem", "<b>" + ed(s.systeem) + "</b>"), row("Multisplit-index", ed(s.multiIndex)),
          row("Merk-kader", ed(s.merken.join(" / "))), row("Prijsband", "<b>" + ed(s.band) + "</b> (incl. plaatsing)"),
        ]) +
        block("Herkomst", [
          row("Bronpagina", ed(d.bron_pagina)), row("Landingspagina", ed(d.landingspagina)), row("Gemeentepagina", ed(s.gemeentePagina)),
          row("Apparaat / duur", ed(d.apparaat) + " · " + (s.dur ? Math.round(s.dur / 60) + " min " + (s.dur % 60) + " s" : "-")),
        ]);
      titel = (ctx.kras && ctx.kras.korting ? `🎟 Kraskaart €${ctx.kras.korting} · ` : "") + `Aircocheck - ${naam || "onbekend"} - ${d.gemeente || ""}`.replace(/ - $/, "");
      if (ctx.kras && ctx.kras.korting) {
        beschrijving = `<p style="font-size:15px;margin:0 0 6px"><b>🎟 KRASKAART-ACTIE</b> &nbsp; <span style="background:#C9A227;color:#0A1622;border-radius:10px;padding:2px 10px;font-weight:700">€ ${ed(ctx.kras.korting)} gewonnen</span></p>` +
          block("Kraskaart (intern – code niet aan de klant geven)", [row("Gewonnen", "<b>€ " + ed(ctx.kras.korting) + "</b>"), row("Code", "<b>" + ed(ctx.kras.code) + "</b>"), row("Deelnemer nr.", ed(ctx.kras.nummer)), row("Geldig tot", ed(ctx.kras.geldig_tot)), row("Eerder deelgenomen", ctx.kras.nieuw ? "nee" : "<b>ja – zelfde code</b>"), row("Toepassen", "Offerte → ⚙ Actie → Kraskaart-korting toepassen (plafond volgens offertebedrag; rest wordt onderhoudstegoed bij de klant)")]) + beschrijving;
      } else if (ctx.kras && ctx.kras.fout) {
        beschrijving = `<p style="color:#B42318"><b>Kraskaart niet toegekend:</b> ${ed(ctx.kras.fout)}</p>` + beschrijving;
      }
    } else if (form === "kras" && (d.stap === "start" || d.stap === "klaar")) {
      // Kraskaart v3 (14/11): stap 1 = gegevens (kras-start, nieuwe lead), stap 2 = aantal/m²/merk (kras-finish, lead bijwerken)
      const kr = { korting: Number(d.korting) || d.korting, code: d.code, nummer: Number(d.nummer) || d.nummer, geldig_tot: d.geldig_tot };
      const aantalTxt = d.aantal ? (d.aantal === "meer" ? "meer dan 3 airco's" : d.aantal + (d.aantal === "1" ? " airco" : " airco's")) : "";
      const kop = `<p style="font-size:15px;margin:0 0 6px"><b>🎟 KRASKAART-ACTIE via smartcooling.be/kras</b> &nbsp; <span style="background:#C9A227;color:#0A1622;border-radius:10px;padding:2px 10px;font-weight:700">€ ${ed(kr.korting)} gewonnen</span></p>`;
      const krBlock = block("Kraskaart (intern – code niet aan de klant geven)", [row("Gewonnen", "<b>€ " + ed(kr.korting) + "</b>"), row("Code", "<b>" + ed(kr.code) + "</b>"), row("Deelnemer nr.", ed(kr.nummer)), row("Geldig tot", ed(kr.geldig_tot)), row("Toepassen", "Offerte → ⚙ Actie → Kraskaart-korting toepassen (plafond volgens offertebedrag; rest wordt onderhoudstegoed bij de klant)")]);
      if (d.stap === "start") {
        ctx.kras = Object.assign({ nieuw: true }, kr);
        titel = `🎟 Kraskaart €${kr.korting} · gegevens - ${naam || "onbekend"} - ${d.postcode || ""}`.replace(/ - $/, "");
        beschrijving = kop + `<p style="margin:0 0 8px;color:#C2691E"><b>Stap 1/2:</b> klant gaf gegevens en kraste. Vult hij aantal/m² niet aan: gewoon bellen.</p>` +
            block("Klant", [row("Voornaam", ed(naam)), row("Postcode", ed(d.postcode)), row("GSM", ed(d.gsm)), row("E-mail", ed(d.email))]) + krBlock +
            block("Herkomst", [row("Bronpagina", ed(d.bron_pagina)), row("UTM", ed(d.utm)), row("Apparaat", ed(d.apparaat))]);
      } else {
        beschrijving = `<p style="font-size:15px;margin:0 0 6px"><b>✅ Stap 2/2 aangevuld</b></p>` +
            block("Wat wil de klant?", [row("Aantal airco's", "<b>" + ed(aantalTxt) + "</b>"), row("Grootte per ruimte", d.aantal === "meer" ? "niet gevraagd (meer dan 3) – bellen" : ed(d.ruimtes_m2).replace(/\n/g, "<br>")), row("Voorkeur merk", ed(d.merk || "geen antwoord"))]);
      }
    } else if (form === "kras") {
      // Kraskaart-actie (/kras/): korting + unieke code, toegekend door kras-claim.js
      beschrijving =
        `<p style="font-size:15px;margin:0 0 6px"><b>KRASKAART-ACTIE via smartcooling.be</b> &nbsp; <span style="background:#C9A227;color:#0A1622;border-radius:10px;padding:2px 10px;font-weight:700">€ ${ed(d.korting)} KORTING</span></p>` +
        block("Kraskaart", [row("Gewonnen korting", "<b>€ " + ed(d.korting) + " extra korting</b> (op offerte, niet cumuleerbaar)"), row("Code", "<b style=\"font-size:16px\">" + ed(d.code) + "</b>"), row("Geldig tot", ed(d.geldig_tot)), row("Deelnemer nr.", ed(d.nummer))]) +
        block("Klant", [row("Naam", ed(naam)), row("Gemeente", ed([d.postcode, d.gemeente].filter(Boolean).join(" "))), row("GSM", ed(d.gsm)), row("E-mail", ed(d.email))]) +
        block("Interesse", [row("Wat zoekt de klant", ed(d.interesse)), row("Wanneer", ed(d.wanneer))]) +
        block("Herkomst", [row("Bronpagina", ed(d.bron_pagina)), row("UTM", ed(d.utm))]);
      titel = `Kraskaart €${d.korting || "?"} - ${naam || "onbekend"} - ${d.gemeente || ""}`.replace(/ - $/, "");
    } else {
      const straat = [d.straat, d.huisnr].filter(Boolean).join(" ").trim();
      const ruimte = Array.isArray(d.ruimte) ? d.ruimte.join(", ") : (d.ruimte || "");
      titel = `Website aanvraag - ${naam || "onbekend"}`;
      beschrijving = `<p style="font-size:15px;margin:0 0 6px"><b>${isMetaLead(d) ? "AANVRAAG via META-advertentie (Facebook / Instagram)" : "AANVRAAG via smartcooling.be (website)"}</b></p>` +
          block("Klant", [row("Naam", ed(naam)), row("Adres", ed([straat, d.postcode, d.gemeente].filter(Boolean).join(", "))), row("Telefoon", ed(d.telefoon)), row("E-mail", ed(d.email)), row("Gewenst belmoment", "<b>" + ed(d.belmoment) + "</b>")]) +
          block("Aanvraag", [row("Type", "<b>" + ed(d.systeem) + "</b>"), row("Aantal airco('s)", ed(d.aantal)), ...(d.ruimtes_m2 ? [row("Grootte per ruimte", ed(d.ruimtes_m2).replace(/\n/g, "<br>"))] : []), row("Type ruimte", ed(ruimte)), row("Gewenste plaatsing", ed(d.plaatsingsdatum)), row("Bericht", ed(d.bericht).replace(/\n/g, "<br>"))]) +
          block("Herkomst", [row("Bronpagina", ed(d.bron_pagina))]);
    }

  } catch (e) { console.error("lead lezen:", e); } // de aanvraag gaat toch door: AircoFlowPro en de mail krijgen dan de gewone velden
  ctx.titel = d.lead_titel || titel; ctx.beschrijving = beschrijving;
  return ctx;
}

// De twee mails: lead-mail naar kantoor en adviesrapport naar de klant. Vooraf ctx.afp invullen (antwoord van lib/afp.js). Gooit nooit.
// opts.geheugen = opslag voor lib/geheugen.js (zonder opslag: geen "opnieuw ingevuld"), opts.afstandMs = max. wachten op de rijafstand.
async function verstuurMails(ctx, opts) {
  opts = opts || {};
  const [km, eerder] = await Promise.all([
    withTimeout(afstand(ctx.d), opts.afstandMs || 8000, "Afstand").catch((e) => { console.warn("afstand niet berekend:", e.message); return null; }),
    geheugen.onthoud(opts.geheugen, ctx.d, ctx.op),
  ]);
  ctx.afstand = km; ctx.eerder = eerder;
  // Bekende klant van wie de vorige kaart al op Gewonnen of Verloren staat: AircoFlowPro maakte een nieuwe kaart.
  if (ctx.afp && ctx.afp.ok && ctx.afp.nieuw && ctx.afp.bestaandeKlant) ctx.alBekend = "nieuwe kaart";
  // Zelfde klant (e-mail of gsm) al een aanvraag in de laatste 24 u? Dan geen tweede adviesrapport naar de klant (Ekrem 22/11/2026).
  if (eerder && Date.now() - eerder.ts < 24 * 3600 * 1000) ctx.rapportOvergeslagen = true;
  try { await sendLeadMail(ctx); } catch (e) { console.error("lead-mail failed:", e.message); }
  if (ctx.rapportOvergeslagen) console.log("klantrapport: overgeslagen – klant vroeg al aan in de laatste 24 u");
  else if (ctx.form !== 'kras') { try { console.log('klantrapport: ' + JSON.stringify(await sendKlantRapport(ctx, { mailFrom: MAIL_FROM(), mailTo: MAIL_TO() }))); } catch (e) { console.error('klantrapport failed: ' + e.message); } }
  if (ctx.kras && ctx.kras.korting && ctx.kras.nieuw) { try { await sendKrasKlantMail(ctx); console.log("kras klantmail verstuurd"); } catch (e) { console.error("kras klantmail fout:", e.message); } }
}

// Verwerkt één website-inzending: AircoFlowPro (met pogingen), daarna de mails. Gooit nooit.
// opts: attempts, afpTimeout, waitMs, afpDeadline (tijdstip waarna AircoFlowPro niets nieuws meer start), afstandMs, geheugen, krasStore
async function processLead(payload, opts) {
  opts = Object.assign({ attempts: 4, afpTimeout: 15000, waitMs: [5000, 30000, 120000], afpDeadline: 0 }, opts || {});
  if (!FORMULIEREN.includes(payload.form_name || "offerte")) return { ignored: true };
  const ctx = await maakLead(payload, opts);
  ctx.afp = await afp.stuurWebsiteLead(payload, { titel: ctx.titel, beschrijving: ctx.beschrijving, attempts: opts.attempts, timeoutMs: opts.afpTimeout, waitMs: opts.waitMs, deadline: opts.afpDeadline, score });
  // Eerste poging en toch "bestond": geen dubbele inzending, maar een klant die al een kaart had (de aanvraag staat er dan bij).
  if (ctx.afp.ok && ctx.afp.bestond && ctx.afp.pogingen === 1 && ctx.afp.kaart_id) ctx.alBekend = "zelfde kaart";
  await verstuurMails(ctx, opts);
  return { afp: ctx.afp };
}
module.exports = { processLead, maakLead, verstuurMails, score, withTimeout };
