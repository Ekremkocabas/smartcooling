// Tests voor de koppeling met AircoFlowPro (lib/afp.js) — enkel fictieve gegevens. De hele weg (lead → kaart → mails): leads.test.js.
//   npm test                         → eenheidstests (geen netwerk)
//   + integratie als deze env bestaan (zie RAPPORT opdracht 139): AFP_TEST_BASE, AFP_TEST_TOKEN (aangemelde kantoorgebruiker),
//     AFP_TEST_WEBHOOK, AFP_TEST_KEY (lokale AFP e2e-server). Externe diensten (Brevo, OSM, Meta) worden
//     onderschept: er vertrekt niets naar buiten.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const FN = path.join(__dirname, "..", "functions");
const echteFetch = global.fetch;
const verkeer = [];
let graphLeads = [];
global.fetch = async (url, init) => {
  const u = String(url);
  verkeer.push({ url: u, headers: (init && init.headers) || {} });
  if (/api\.brevo\.com|nominatim|project-osrm/.test(u)) return new Response("[]", { status: 200 });
  if (u.startsWith("https://graph.facebook.com/")) {
    const p = u.slice("https://graph.facebook.com/v21.0/".length);
    if (/^\d+\?fields=access_token/.test(p)) return Response.json({ access_token: "nep-pagina" });
    if (/^\d+\?fields=name/.test(p)) return Response.json({ name: "Fictief | NL | Mitsubishi MSZ-HR" });
    if (/^\d+\/leads\?/.test(p)) return Response.json({ data: graphLeads });
    return Response.json({ error: { message: "onbekend in test: " + p } });
  }
  if (!/^http:\/\/127\.0\.0\.1:/.test(u)) throw new Error("test: geen extern verkeer toegestaan naar " + u);
  return echteFetch(url, init);
};
process.env.FAST_TEST = "1";
const fris = (m) => { delete require.cache[require.resolve(path.join(FN, m))]; return require(path.join(FN, m)); };
const afpUit = () => { delete process.env.AFP_LEADS_URL; delete process.env.AFP_LEADS_KEY; };

const WEB = (id, extra = {}) => ({
  id, number: 7, created_at: "2026-11-27T10:00:00.000Z", form_name: "offerte",
  data: Object.assign({ voornaam: "Fictief", naam: "Test Web " + id, telefoon: "0470 00 " + id.slice(-2) + " 11", email: `web${id}@voorbeeld.test`,
    straat: "Proefstraat", huisnr: "9", postcode: "3550", gemeente: "Heusden-Zolder", systeem: "Daikin Perfera", aantal: "2", ruimte: ["Living", "Slaapkamer"],
    plaatsingsdatum: "Binnen 1 maand", belmoment: "Na 17 u", bericht: "Graag een offerte.\nOok voor de zolder?", bron_pagina: "/daikin-airco/",
    "bot-field": "", ip: "203.0.113.9", user_agent: "Nep" }, extra),
});
const META = (id, extra = []) => ({
  id, created_time: "2026-11-27T09:00:00+0000", ad_name: "Fictieve advertentie", campaign_name: "Fictieve campagne najaar",
  field_data: [{ name: "volledige_naam", values: ["Fictief Meta " + id.slice(-3)] }, { name: "telefoonnummer", values: ["+32470" + id.slice(-6)] },
    { name: "e-mailadres", values: [`meta${id.slice(-10)}@voorbeeld.test`] }, { name: "postcode", values: ["3500"] },
    { name: "hoeveel_ruimtes_wilt_u_koelen?", values: ["2_ruimtes"] }, { name: "ruimte_1", values: ["Living"] }, { name: "ruimte_1_grootte", values: ["20_–_30_m²"] },
    { name: "wanneer_wilt_u_de_airco_laten_plaatsen?", values: ["zo_snel_mogelijk"] }, ...extra],
});

// ---------------- eenheidstests ----------------
test("zonder AFP_LEADS_URL/KEY: niets extra", async () => {
  afpUit();
  const afp = fris("lib/afp.js");
  assert.equal(afp.ingesteld(), false);
  const n = verkeer.length;
  const r = await afp.stuurWebsiteLead(WEB("aaaa01"), {});
  assert.ok(r.overgeslagen);
  assert.equal(verkeer.length, n, "geen netwerkverkeer");
});

test("website → webhook-inhoud: bron, externe_id, titel en alle velden", () => {
  const afp = fris("lib/afp.js");
  const b = afp.vanWebsite(WEB("sub-123"));
  assert.equal(b.bron, "Website");
  assert.equal(b.externe_id, "web:sub-123");
  assert.equal(b.naam, "Fictief Test Web sub-123");
  assert.equal(b.straat, "Proefstraat 9");
  assert.equal(b.toestemming, true);
  const lab = Object.fromEntries(b.aanvraag.map((x) => [x.label, x.waarde]));
  assert.equal(lab["Titel"], "Website aanvraag - Fictief Test Web sub-123");
  assert.equal(lab["Toestel / type"], "Daikin Perfera");
  assert.equal(lab["Type ruimte"], "Living, Slaapkamer");
  assert.equal(lab["Bericht"], "Graag een offerte.\nOok voor de zolder?");
  assert.equal(lab["Gewenst belmoment"], "Na 17 u");
  assert.equal(lab["Bronpagina"], "/daikin-airco/");
  for (const weg of ["Ip", "User agent", "Bot field"]) assert.ok(!(weg in lab), weg + " gaat niet mee");
  assert.ok(b.aanvraag.length <= 40 && b.aanvraag.every((x) => x.waarde.length <= 500 && x.label.length <= 80));
});

test("Meta-lead via website-flow (bron_pagina Meta-advertentie) → bron Meta + Meta-titel", () => {
  const afp = fris("lib/afp.js");
  const b = afp.vanWebsite(WEB("x1", { bron_pagina: "Meta-advertentie – Mitsubishi MSZ-HR", lead_titel: "Meta Mitsubishi MSZ-HR - Fictief X" }));
  assert.equal(b.bron, "Meta");
  assert.equal(b.aanvraag[0].waarde, "Meta Mitsubishi MSZ-HR - Fictief X");
});

test("aircocheck monoblock: monoblock + richtprijs + leesbare regels i.p.v. JSON", () => {
  const afp = fris("lib/afp.js");
  const mono = { units: [{ nr: 1, model: "Fictief Polar 2,5", m2: "20 m²", kw: "2,5 kW", actief: true, prijs: 1490 }], lines: [{ t: "Plaatsing", p: 250 }], totaal_excl: 1740 };
  const b = afp.vanWebsite({ id: "m1", form_name: "aircocheck", data: { voornaam: "Fictief", naam: "Mono", gsm: "0470 99 99 01", gemeente: "Genk", systeem: "Monoblock", mono_json: JSON.stringify(mono) } });
  assert.equal(b.monoblock, true);
  assert.equal(b.telefoon, "0470 99 99 01");
  assert.equal(b.richtprijs, "€ 1740 excl. btw");
  const t = b.aanvraag.map((x) => x.label + "=" + x.waarde).join("\n");
  assert.match(t, /Titel=Aircocheck monoblock - Fictief Mono - Genk/);
  assert.match(t, /Monoblock 1: Fictief Polar 2,5/);
  assert.doesNotMatch(t, /"units"/);
});

test("lange waarden worden gesplitst, max. 40 regels", () => {
  const afp = fris("lib/afp.js");
  const r = afp.regels([["Bericht", "x".repeat(1200)]]);
  assert.deepEqual(r.map((x) => x.label), ["Bericht", "Bericht (vervolg)", "Bericht (vervolg)"]);
  assert.equal(r.map((x) => x.waarde).join("").length, 1200);
  const veel = afp.regels(Array.from({ length: 60 }, (_, i) => ["Veld " + i, "w" + i]));
  assert.equal(veel.length, 40);
  assert.equal(veel[39].label, "Overige velden");
});

test("Meta-formulier → alle antwoorden, externe_id meta:<lead-ID>", () => {
  const afp = fris("lib/afp.js");
  const lead = META("900000000000777");
  const b = afp.vanMeta(lead, "Fictief | NL | Mitsubishi MSZ-HR", "123", { data: { naam_vol: "Fictief Meta 777", telefoon: "+32470000777", email: "m@voorbeeld.test",
    postcode: "3500", gemeente: "Hasselt", systeem: "Mitsubishi MSZ-HR", lead_titel: "Meta Mitsubishi MSZ-HR - Fictief Meta 777 (Hasselt)", aantal: "2 ruimtes" } });
  assert.equal(b.externe_id, "meta:900000000000777");
  assert.equal(b.bron, "Meta");
  const lab = Object.fromEntries(b.aanvraag.map((x) => [x.label, x.waarde]));
  assert.equal(lab["Titel"], "Meta Mitsubishi MSZ-HR - Fictief Meta 777 (Hasselt)");
  assert.equal(lab["Campagne"], "Fictieve campagne najaar");
  assert.equal(lab["Advertentie"], "Fictieve advertentie");
  assert.equal(lab["Formulier"], "Fictief | NL | Mitsubishi MSZ-HR");
  assert.equal(lab["Meta lead-ID"], "900000000000777");
  assert.equal(lab["Hoeveel ruimtes wilt u koelen"], "2 ruimtes");
  assert.equal(lab["Ruimte 1 grootte"], "20–30 m²");
  assert.equal(lab["Wanneer wilt u de airco laten plaatsen"], "zo snel mogelijk");
});

test("Meta-testlead gaat nooit naar AFP", async () => {
  process.env.AFP_LEADS_URL = "http://127.0.0.1:9/api/leads/webhook/xxxxxxxxxxxxxxxxxxxx"; process.env.AFP_LEADS_KEY = "lk_test";
  const afp = fris("lib/afp.js");
  const n = verkeer.length;
  const r = await afp.stuur({ naam: "<test lead: dummy data for full_name>", email: "test@meta.com", aanvraag: [], externe_id: "meta:1" }, {});
  assert.equal(r.overgeslagen, "Meta-testlead");
  assert.equal(verkeer.length, n);
  afpUit();
});

test("ongeldig e-mailadres of te lange naam: AircoFlowPro zou de lead weigeren, dus zonder dat adres en ingekort (alles blijft in de Notities)", async () => {
  const gezien = [];
  const s = await nepAfp((n, res) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end('{"ok":true,"nieuw":true,"kaart_id":"k1"}'); }, gezien);
  try {
    const afp = fris("lib/afp.js");
    await afp.stuurWebsiteLead(WEB("em-001", { email: "jan@gmail", naam: "N".repeat(200) }), { attempts: 1 });
    await afp.stuurWebsiteLead(WEB("em-002"), { attempts: 1 });
    assert.equal(gezien[0].email, ""); assert.equal(gezien[0].naam.length, 120); assert.match(gezien[0].notities, /E-mail: jan@gmail/);
    assert.equal(gezien[1].email, "webem-002@voorbeeld.test");
  } finally { await s.stop(); afpUit(); }
});

test("link naar de kaart en interne sleutel", () => {
  const afp = fris("lib/afp.js");
  afpUit();
  assert.equal(afp.interneSleutel(), "", "niet ingesteld → geen sleutel (en dus geen toegang)");
  assert.equal(afp.kaartLink("k1"), "");
  process.env.AFP_LEADS_URL = "https://app.voorbeeld.test/api/leads/webhook/geheim-token"; process.env.AFP_LEADS_KEY = "lk_a";
  assert.equal(afp.kaartLink("k 1"), "https://app.voorbeeld.test/leads/kaart/k%201");
  assert.equal(afp.kaartLink(null), "");
  const een = afp.interneSleutel(); process.env.AFP_LEADS_KEY = "lk_b";
  assert.match(een, /^[0-9a-f]{64}$/); assert.notEqual(een, afp.interneSleutel());
  afpUit();
});

// ---------------- tijdsgrenzen (controle 139): AFP mag een functie nooit tot aan haar time-out ophouden ----------------
const http = require("http");
async function nepAfp(antwoord, gezien) { // lokale nep-webhook; antwoord(n, res) beslist per aanvraag, gezien = lijst voor de ontvangen inhoud
  let n = 0;
  const open = new Set();
  const srv = http.createServer((req, res) => { open.add(res); let t = ""; req.on("data", (x) => { t += x; }); req.on("end", () => { if (gezien) gezien.push(JSON.parse(t)); antwoord(++n, res); }); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  process.env.AFP_LEADS_URL = `http://127.0.0.1:${srv.address().port}/api/leads/webhook/nep-token-abcdefghijklmnop`;
  process.env.AFP_LEADS_KEY = "lk_nep-sleutel-tijdsgrens";
  return { aantal: () => n, stop: () => new Promise((r) => { for (const x of open) x.destroy(); srv.closeAllConnections && srv.closeAllConnections(); srv.close(r); }) };
}

test("429 met een absurde Retry-After: wachttijd begrensd, daarna gewoon verder", async () => {
  const s = await nepAfp((n, res) => { if (n < 3) { res.writeHead(429, { "Retry-After": "86400" }); res.end("{}"); } else { res.writeHead(200, { "Content-Type": "application/json" }); res.end('{"ok":true,"nieuw":true,"kaart_id":"k1"}'); } });
  try {
    const afp = fris("lib/afp.js");
    const t = Date.now();
    const r = await afp.stuur(afp.vanWebsite(WEB("ra-001")), { attempts: 3, waitMs: [10, 10], maxWachtMs: 150 });
    assert.equal(r.ok, true); assert.equal(r.pogingen, 3);
    assert.ok(Date.now() - t < 3000, "wacht niet de gevraagde 24 u");
    assert.match(afp.stuur.toString() + require("fs").readFileSync(path.join(FN, "lib/afp.js"), "utf8"), /const MAX_WACHT = 65000/, "standaardgrens 65 s");
  } finally { await s.stop(); afpUit(); }
});

test("noodpad (10 s): AFP die niet antwoordt stopt vóór de grens; te weinig tijd → geen aanvraag", async () => {
  const s = await nepAfp(() => { /* antwoordt nooit */ });
  try {
    const afp = fris("lib/afp.js");
    let t = Date.now();
    let r = await afp.stuurWebsiteLead(WEB("dl-001"), { attempts: 1, timeoutMs: 3000, deadline: Date.now() + 2000 });
    assert.equal(r.ok, false); assert.equal(s.aantal(), 1);
    assert.ok(Date.now() - t < 1900, `afgebroken vóór de grens (${Date.now() - t} ms)`);
    t = Date.now();
    r = await afp.stuurWebsiteLead(WEB("dl-002"), { attempts: 1, timeoutMs: 3000, deadline: Date.now() + 1000 });
    assert.equal(r.ok, false); assert.equal(s.aantal(), 1, "geen nieuwe aanvraag meer");
    assert.ok(Date.now() - t < 200);
    // submission-created geeft de grens echt door
    assert.match(require("fs").readFileSync(path.join(FN, "submission-created.js"), "utf8"), /afpDeadline: start \+ 5000/);
    assert.match(require("fs").readFileSync(path.join(FN, "lib/lead.js"), "utf8"), /deadline: opts\.afpDeadline/);
  } finally { await s.stop(); afpUit(); }
});

// ---------------- integratie: lokale AFP e2e-server ----------------
const I = process.env.AFP_TEST_BASE && process.env.AFP_TEST_TOKEN && process.env.AFP_TEST_WEBHOOK && process.env.AFP_TEST_KEY;
// Let op: de webhook remt 12 aanvragen per minuut per IP (ook lokaal): start de AFP-testserver vers per run.
const afpGet = async (p) => (await echteFetch(process.env.AFP_TEST_BASE + "/api" + p, { headers: { Authorization: "Bearer " + process.env.AFP_TEST_TOKEN } })).json();
const kaartenVan = async (q) => (await afpGet("/leads/zoek?q=" + encodeURIComponent(q))).items || [];
const afpAan = () => { process.env.AFP_LEADS_URL = process.env.AFP_TEST_WEBHOOK; process.env.AFP_LEADS_KEY = process.env.AFP_TEST_KEY; delete process.env.BREVO_API_KEY; };

// ---------------- Notities: zelfde inhoud als de beschrijving van lib/lead.js ----------------
test("html van de beschrijving → platte tekst met dezelfde blokken en rijen", () => {
  const afp = fris("lib/afp.js");
  const t = afp.htmlNaarTekst('<p style="x"><b>KOP</b> &nbsp; <span style="y">HEET</span></p><h4 style="m">Klant</h4><table><tr><td style="p">Naam</td><td>Jan &amp; An</td></tr>' +
    '<tr><td>Grootte</td><td>Living: 20–30 m²<br>Slaapkamer: &lt; 20 m²</td></tr></table><h4>Herkomst</h4><table><tr><td>Bron</td><td>/x/</td></tr></table>');
  assert.equal(t, "KOP   HEET\n\n— Klant —\nNaam: Jan & An\nGrootte: Living: 20–30 m²\n  Slaapkamer: < 20 m²\n\n— Herkomst —\nBron: /x/");
});

// Onafhankelijke lezer van de html (voor de vergelijking): [{blok, label, waarde}]
const kaal = (h) => String(h).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
function rijenVan(html) {
  const uit = [];
  for (const b of String(html).matchAll(/<h4[^>]*>([\s\S]*?)<\/h4>\s*<table[^>]*>([\s\S]*?)<\/table>/g))
    for (const r of b[2].matchAll(/<tr>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/g)) uit.push({ blok: kaal(b[1]), label: kaal(r[1]), waarde: kaal(r[2]) });
  return uit;
}
// Zelfde rij in de AFP-notitie: binnen het blok "— blok —" de regel "label: waarde" (met vervolgregels)
function afpWaarde(notitie, blok, label) {
  const delen = notitie.split(/\n— (.+?) —\n/); // [kop, blok1, tekst1, blok2, tekst2, …]
  for (let i = 1; i < delen.length; i += 2) {
    if (delen[i] !== blok) continue;
    const regels = delen[i + 1].split("\n");
    const s = regels.findIndex((r) => r.startsWith(label + ": ") || r === label + ":");
    if (s < 0) continue;
    let w = regels[s].slice(label.length + 1);
    for (let j = s + 1; j < regels.length && /^ {2}/.test(regels[j]); j++) w += " " + regels[j];
    return w.replace(/\s+/g, " ").trim();
  }
  return null;
}
function naastElkaar(naam, html, notitie) {
  const rijen = rijenVan(html);
  assert.ok(rijen.length >= 5, naam + ": beschrijving heeft rijen (" + rijen.length + ")");
  for (const r of rijen) assert.equal(afpWaarde(notitie, r.blok, r.label), r.waarde, `${naam}: ${r.blok} › ${r.label}`);
  const kop = kaal((String(html).match(/^<p[^>]*>([\s\S]*?)<\/p>/) || [])[1] || "");
  assert.ok(kop && notitie.replace(/\s+/g, " ").includes(kop), naam + ": kop");
}
const uniek = () => "047" + String(Date.now()).slice(-7);

test("INTEGRATIE website (offerte, aircocheck, monoblock): kaart, Notities, klant op de klant, tweede keer geen tweede kaart", { skip: !I }, async () => {
  afpAan();
  const { processLead, maakLead } = fris("lib/lead.js");
  const gevallen = [
    ["Website-formulier offerte", (tel) => WEB("cmp-" + tel, { telefoon: tel, email: `cmp.${tel}@voorbeeld.test`, bericht: "Graag een offerte voor <2 ruimtes> & de zolder.\nBel na 17 u." })],
    ["Website Aircocheck (airco met buitenunit)", (tel) => ({ id: "ac-" + tel, created_at: "2026-11-27T10:00:00.000Z", form_name: "aircocheck", data: {
      voornaam: "Fictief", naam: "Check " + tel, gsm: tel, email: `ac.${tel}@voorbeeld.test`, straat: "Testlaan 4", postcode: "3500", gemeente: "Hasselt", dagdeel: "Voormiddag",
      systeem: "Airco met buitenunit", locatie: "Woning", ruimtes: "Living (30 m²) | Slaapkamer (14 m²)", ruimtes_json: JSON.stringify([{ type: "Living", m2: "30 m²", kw: 3.5 }, { type: "Slaapkamer", m2: "14 m²", kw: 2.0 }]),
      buitenunits: "1", wensen: "Stil, Bediening via app", verwarming: "Bijverwarmen", bron_pagina: "/aircocheck/", landingspagina: "/airco/hasselt/", apparaat: "mobiel", duur_sec: "185" } })],
    ["Website Aircocheck monoblock (richtprijs getoond)", (tel) => ({ id: "mo-" + tel, created_at: "2026-11-27T10:00:00.000Z", form_name: "aircocheck", data: {
      voornaam: "Fictief", naam: "Mono " + tel, gsm: tel, email: `mo.${tel}@voorbeeld.test`, straat: "Monoweg 2", postcode: "3600", gemeente: "Genk", dagdeel: "Avond", systeem: "Monoblock",
      mono_checks: "Buitenmuur: ja | Stopcontact: ja", mono_extras: "Wifi-module", bron_pagina: "/monoblock-airco/", landingspagina: "/monoblock-airco/", apparaat: "pc", duur_sec: "120",
      mono_json: JSON.stringify({ units: [{ nr: 1, model: "Fictief Polar 2,5", m2: "20 m²", kw: "2,5 kW", actief: true, prijs: 1490 }], lines: [{ t: "Toestel", p: 1490 }, { t: "Plaatsing", p: 250 }], totaal_excl: 1740 }) } })],
  ];
  for (const [naam, maak] of gevallen) {
    const tel = uniek(); const p = maak(tel);
    const r = await processLead(p, { attempts: 1 });
    assert.ok(r.afp && r.afp.nieuw, naam + ": nieuwe kaart " + JSON.stringify(r));
    const o = await maakLead(p);
    const d = await afpGet("/leads/kaarten/" + r.afp.kaart_id);
    assert.equal(d.notities.split("\n")[0], o.titel, naam + ": eerste regel van de notitie = titel");
    naastElkaar(naam, o.beschrijving, d.notities);
    const nog = await processLead(p, { attempts: 1 });
    assert.equal(nog.afp.bestond, true); assert.equal(nog.afp.kaart_id, r.afp.kaart_id); assert.equal((await kaartenVan(tel)).length, 1, naam + ": één kaart");
    // klantgegevens op de klant zelf (niet enkel in de notitie)
    const dd = p.data;
    assert.equal(d.klant.naam, [dd.voornaam, dd.naam].join(" "), naam + ": naam op de klant");
    assert.equal(d.klant.telefoon.replace(/\s/g, ""), "+32" + tel.slice(1), naam + ": telefoon +32 op de klant");
    assert.equal(d.klant.email, dd.email, naam + ": e-mail op de klant");
    assert.equal(d.klant.straat, [dd.straat, dd.huisnr].filter(Boolean).join(" "), naam + ": straat op de klant");
    assert.equal(d.klant.postcode, dd.postcode); assert.equal(d.klant.gemeente, dd.gemeente, naam + ": gemeente op de klant");
    const kl = await afpGet("/customers/" + d.klant.id);
    assert.equal(kl.gemeente, dd.gemeente, naam + ": ook op de klantkaart");
    await new Promise((x) => setTimeout(x, 3));
  }
});

test("INTEGRATIE Meta: kaart met alle antwoorden, testlead nergens", { skip: !I }, async () => {
  afpAan();
  Object.assign(process.env, { META_ACCESS_TOKEN: "nep", META_PAGE_ID: "111", META_FORM_IDS: "222" });
  const sync = fris("meta-leads-sync.js");
  const id = "6" + String(Date.now()).slice(-12) + "61", tel = "+32470" + id.slice(-6);
  graphLeads = [META(id, [{ name: "straat_en_nummer", values: ["Metaweg 7"] }, { name: "plaats", values: ["Hasselt"] }, { name: "wanneer_mogen_we_u_bellen?", values: ["na_17u"] }, { name: "opmerking", values: ["Fictieve vraag over premie"] }]),
    { id: "777", created_time: "2026-11-27T09:00:00+0000", field_data: [{ name: "full_name", values: ["<test lead: dummy data for full_name>"] }, { name: "email", values: ["test@meta.com"] }] }];
  assert.equal(JSON.parse((await sync.handler({})).body).nieuw, 1);
  const ks = await kaartenVan(tel); assert.equal(ks.length, 1);
  const d = await afpGet("/leads/kaarten/" + ks[0].id);
  assert.equal(d.bron, "Meta"); assert.match(d.notities.split("\n")[0], /^Meta Mitsubishi MSZ-HR - Fictief Meta/);
  for (const stuk of ["Campagne: Fictieve campagne najaar", "Advertentie: Fictieve advertentie", "Formulier: Fictief | NL | Mitsubishi MSZ-HR", "Meta lead-ID: " + id, "opmerking: Fictieve vraag over premie"])
    assert.ok(d.notities.replace(/\n {2}/g, "\n").includes(stuk), "notitie bevat: " + stuk);
  assert.equal(d.klant.telefoon.replace(/\s/g, ""), tel); assert.equal(d.klant.straat, "Metaweg 7"); assert.equal(d.klant.gemeente, "Hasselt");
  assert.equal((await kaartenVan("test@meta.com")).length, 0, "testlead niet in AircoFlowPro");
});
