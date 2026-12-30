// De hele weg van een lead: website-formulier of Meta-leadformulier → kaart in AircoFlowPro → lead-mail → adviesrapport naar de klant.
// Alles is nagebootst (AircoFlowPro, Brevo, Meta, Netlify Blobs) en alle gegevens zijn verzonnen: er vertrekt niets naar buiten.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const FN = path.join(__dirname, "..", "functions");

// ---------- nagebootste buitenwereld ----------
let log, mails, kaarten, afpStand, metaLeads, opslag, opslagStuk;
function leeg() { log = []; mails = []; kaarten = new Map(); afpStand = "ok"; metaLeads = []; opslag = { "afp-leads": new Map(), "lead-geheugen": new Map(), kras: new Map() }; opslagStuk = ""; }
const store = (naam) => ({
  list: async (o) => { if (opslagStuk === "lezen") throw new Error("opslag stuk"); return { blobs: [...opslag[naam].keys()].filter((k) => k.startsWith((o && o.prefix) || "")).map((key) => ({ key })) }; },
  get: async (k) => opslag[naam].get(k) || null,
  set: async (k, v) => { if (opslagStuk) throw new Error("opslag stuk"); opslag[naam].set(k, v); },
  delete: async (k) => { opslag[naam].delete(k); },
});
require.cache[require.resolve("@netlify/blobs")] = { exports: { connectLambda() {}, getStore: store } };

global.fetch = async (url, init) => {
  const u = String(url), b = init && init.body ? JSON.parse(init.body) : null;
  if (u.startsWith("https://app.voorbeeld.test/api/leads/webhook/")) {
    log.push("kaart " + b.externe_id);
    if (afpStand === "weg") throw new Error("fetch failed");
    if (typeof afpStand === "number") return new Response("{}", { status: afpStand });
    const oud = kaarten.get(b.externe_id) || [...kaarten.values()].find((k) => k.body.telefoon.slice(-8) === b.telefoon.slice(-8));
    if (!kaarten.has(b.externe_id)) kaarten.set(b.externe_id, { id: oud ? oud.id : "kaart" + (kaarten.size + 1), body: b });
    if (afpStand === "gewonnen") return Response.json({ ok: true, kaart_id: "nieuw-" + b.externe_id.replace(/\W/g, ""), nieuw: true, bestond: false, bestaande_klant: true });
    return Response.json({ ok: true, kaart_id: kaarten.get(b.externe_id).id, nieuw: !oud, bestond: Boolean(oud) });
  }
  if (u.startsWith("https://api.brevo.com/")) { const m = { naar: b.to[0].email, onderwerp: b.subject, html: b.htmlContent }; mails.push(m); log.push("mail " + m.naar); return Response.json({ messageId: "nep" }); }
  if (/nominatim|project-osrm/.test(u)) return Response.json([]);
  if (u.startsWith("https://graph.facebook.com/")) {
    if (u.includes("fields=access_token")) return Response.json({ access_token: "nep" });
    if (u.includes("?fields=name")) return Response.json({ name: "Fictief | NL | Mitsubishi MSZ-HR" });
    const sinds = JSON.parse(decodeURIComponent(u.match(/filtering=([^&]+)/)[1]))[0].value * 1000;
    return Response.json({ data: metaLeads.filter((l) => Date.parse(l.created_time) > sinds) });
  }
  if (u.startsWith("https://site.test/.netlify/functions/lead-process-background")) return naarBackground(init);
  throw new Error("onverwacht verkeer naar " + u);
};
let naarBackground = async () => new Response("", { status: 404 });

Object.assign(process.env, { FAST_TEST: "1", URL: "https://site.test", BREVO_API_KEY: "nep", KLANTRAPPORT_MODE: "live",
  META_ACCESS_TOKEN: "nep", META_PAGE_ID: "111", META_FORM_IDS: "222",
  ODOO_URL: "https://odoo.voorbeeld.test", ODOO_DB: "nep", ODOO_LOGIN: "nep", ODOO_API_KEY: "nep" }); // staan nog in Netlify: er mag toch niets naartoe
const afpAan = () => Object.assign(process.env, { AFP_LEADS_URL: "https://app.voorbeeld.test/api/leads/webhook/nep-token", AFP_LEADS_KEY: "lk_nep" });
const { processLead } = require(path.join(FN, "lib/lead.js"));
const geheugen = require(path.join(FN, "lib/geheugen.js"));
const inzending = require(path.join(FN, "submission-created.js")).handler;
const achtergrond = require(path.join(FN, "lead-process-background.js")).handler;
const sync = async () => JSON.parse((await require(path.join(FN, "meta-leads-sync.js")).handler({})).body);

const uren = (n) => new Date(Date.now() - n * 36e5).toISOString();
const WEB = (id, op, extra) => ({ id, created_at: op || new Date().toISOString(), form_name: "offerte", data: { voornaam: "Fictief", naam: "Persoon", telefoon: "0470 00 00 01", email: "fictief@voorbeeld.test", gemeente: "Genk", systeem: "Airco met buitenunit", ...extra } });
const META = (id, op, tel) => ({ id, created_time: op || new Date().toISOString(), ad_name: "Fictieve advertentie", campaign_name: "Fictieve campagne",
  field_data: [{ name: "full_name", values: ["Fictief Meta" + id] }, { name: "phone_number", values: [tel || "+3247000" + id.padStart(4, "0")] }, { name: "email", values: [`meta${id}@voorbeeld.test`] }] });
const web = (p) => processLead(p, { attempts: 2, waitMs: [5], geheugen: store("lead-geheugen") });
const kantoor = () => mails.filter((m) => m.naar === "info@smartcooling.be"), klant = () => mails.filter((m) => m.naar !== "info@smartcooling.be");
test.beforeEach(() => { leeg(); afpAan(); });

// ---------- website ----------
test("website: eerst de kaart, dan de lead-mail met link, dan het adviesrapport; niets naar Odoo", async () => {
  await web(WEB("w1"));
  assert.deepEqual(log, ["kaart web:w1", "mail info@smartcooling.be", "mail fictief@voorbeeld.test"]);
  assert.match(kantoor()[0].onderwerp, /^🌐 SITE · .*Airco · Persoon · Genk/);
  assert.ok(kantoor()[0].html.includes("https://app.voorbeeld.test/leads/kaart/kaart1"));
  for (const m of mails) assert.ok(!/odoo/i.test(m.html + m.onderwerp), "nergens Odoo in de mail aan " + m.naar);
  assert.ok(klant()[0].html.includes("https://smartcooling.be/assets/mail-kop.png"));
  assert.ok(require("fs").existsSync(path.join(FN, "../../assets/mail-kop.png")));
});

test("website: AircoFlowPro onbereikbaar → opnieuw geprobeerd, mails vertrekken toch en zeggen het", async () => {
  afpStand = "weg";
  await web(WEB("w1"));
  assert.deepEqual(log, ["kaart web:w1", "kaart web:w1", "mail info@smartcooling.be", "mail fictief@voorbeeld.test"]);
  assert.match(kantoor()[0].onderwerp, /⚠ NIET IN AIRCOFLOWPRO/);
  assert.match(kantoor()[0].html, /Lead handmatig invoeren/);
});

test("website: zelfde klant opnieuw (ander formaat van het nummer) → bel dringend, met datum en aantal; adviesrapport maar één keer per 24 u", async () => {
  await web(WEB("w1", uren(80)));
  await web(WEB("w2", uren(30), { telefoon: "+32470000001", email: "Fictief@Voorbeeld.test" }));
  assert.match(kantoor()[1].onderwerp, /^🔁 OPNIEUW INGEVULD \(eerder .+\) – BEL DRINGEND/);
  assert.equal(klant().length, 2, "vorige aanvraag langer dan 24 u geleden → wel een rapport");
  await web(WEB("w3", uren(2), { email: "" }));
  await web(WEB("w4", uren(1)));
  assert.match(kantoor()[2].html, /al <b>2×<\/b> eerder/);
  assert.match(kantoor()[3].html, /Adviesrapport niet opnieuw/);
  assert.equal(klant().length, 2);
  await web(WEB("w5", uren(1), { telefoon: "0470 99 99 99", email: "ander@voorbeeld.test" }));
  assert.doesNotMatch(kantoor()[4].onderwerp, /OPNIEUW/, "andere klant");
});

test("website: klant met een kaart die de site niet kent → BESTAANDE KLANT", async () => {
  kaarten.set("handmatig", { id: "kaart9", body: { telefoon: "0470 00 00 01" } });
  await web(WEB("w1"));
  assert.match(kantoor()[0].onderwerp, /^🔁 BESTAANDE KLANT VROEG OPNIEUW – BEL DRINGEND/);
  assert.ok(kantoor()[0].html.includes("/leads/kaart/kaart9"));
  assert.match(kantoor()[0].html, /had al een kaart in AircoFlowPro\. De nieuwe aanvraag staat erbij/);
  assert.doesNotMatch(kantoor()[0].html, /open kaart|nieuwe kaart in Nieuwe lead/, "of de kaart open is, zegt het antwoord niet");
});

test("bekende klant met een afgesloten kaart (nieuw + bestaande_klant) → mail wijst naar de nieuwe kaart, website en Meta", async () => {
  afpStand = "gewonnen";
  await web(WEB("w1"));
  metaLeads = [META("7")]; await sync();
  assert.equal(kantoor().length, 2);
  for (const [i, kaart] of ["nieuw-webw1", "nieuw-meta7"].entries()) {
    const m = kantoor()[i];
    assert.match(m.onderwerp, /^🔁 BESTAANDE KLANT VROEG OPNIEUW – BEL DRINGEND/);
    assert.match(m.html, /De aanvraag staat als nieuwe kaart in Nieuwe lead/);
    assert.doesNotMatch(m.html, /staat erbij|open kaart/);
    assert.ok(m.html.includes("/leads/kaart/" + kaart));
  }
});

test("nieuwe klant → geen BESTAANDE KLANT in de mail", async () => {
  await web(WEB("w1"));
  assert.doesNotMatch(kantoor()[0].onderwerp + kantoor()[0].html, /BESTAANDE KLANT/);
});

test("geheugen: niets leesbaar in de opslag, stuk of zonder opslag geen fout, ouder dan 2 jaar weg", async () => {
  const p = WEB("w1");
  await web(p);
  const alles = JSON.stringify([...opslag["lead-geheugen"]]);
  assert.equal(opslag["lead-geheugen"].size, 2); assert.doesNotMatch(alles, /fictief|voorbeeld|0470|70000001/i);
  opslagStuk = "lezen"; await web(WEB("w2")); await processLead(WEB("w3"), { geheugen: null });
  assert.equal(kantoor().length, 3); opslagStuk = "";
  opslag["lead-geheugen"].set("g/oud/" + (Date.now() - 800 * 864e5), "1"); opslag["lead-geheugen"].set("start", "x");
  assert.equal(await geheugen.ruimOp(store("lead-geheugen")), 1);
  assert.equal(opslag["lead-geheugen"].size, 3);
});

test("formulier → achtergrondfunctie: zelfde interne sleutel; zonder of met foute sleutel geweigerd; anders rechtstreeks verwerkt", async () => {
  const vraag = (kop) => achtergrond({ headers: kop, body: JSON.stringify({ payload: WEB("w1") }) });
  assert.equal((await vraag({})).statusCode, 403); assert.equal((await vraag({ "x-lead-token": "fout" })).statusCode, 403);
  naarBackground = async (init) => { const r = await achtergrond({ headers: init.headers, body: init.body }); return new Response("", { status: r.statusCode }); };
  assert.equal((await inzending({ body: JSON.stringify({ payload: WEB("w1") }) })).body, "queued");
  assert.deepEqual(log, ["kaart web:w1", "mail info@smartcooling.be", "mail fictief@voorbeeld.test"], "één keer verwerkt");
  naarBackground = async () => { throw new Error("weg"); };
  await inzending({ body: JSON.stringify({ payload: WEB("w2") }) });
  assert.equal(log[3], "kaart web:w2"); assert.equal(kantoor().length, 2);
  delete process.env.AFP_LEADS_KEY; // instelling weg: nooit stil verloren
  assert.equal((await vraag({ "x-lead-token": "" })).statusCode, 403);
  await inzending({ body: JSON.stringify({ payload: WEB("w3") }) });
  assert.match(kantoor()[2].onderwerp, /NIET IN AIRCOFLOWPRO/);
});

// ---------- Meta ----------
test("Meta: kaart + twee mails, tweede run niets, testlead nergens", async () => {
  metaLeads = [META("1"), { id: "9", created_time: uren(1), field_data: [{ name: "email", values: ["test@meta.com"] }] }];
  assert.equal((await sync()).nieuw, 1);
  assert.deepEqual(log, ["kaart meta:1", "mail info@smartcooling.be", "mail meta1@voorbeeld.test"]);
  assert.match(kantoor()[0].onderwerp, /^📣 META · /); assert.ok(kantoor()[0].html.includes("/leads/kaart/kaart1"));
  assert.match(kaarten.get("meta:1").body.notities, /^Meta Mitsubishi MSZ-HR - Fictief Meta1\nOntvangen: /);
  assert.equal((await sync()).klaar, 1); assert.equal(log.length, 3);
});

test("Meta, dag van de overstap: leads die de vorige versie al verwerkte krijgen geen tweede mail", async () => {
  metaLeads = [META("1", uren(3)), META("2", uren(30))];
  opslag["afp-leads"].set("meta-1", "{}"); opslag["afp-leads"].set("meta-2", "{}");
  assert.equal((await sync()).klaar, 2); assert.deepEqual(log, []);
});

test("Meta: AircoFlowPro onbereikbaar → mails één keer, de volgende runs enkel nog de kaart", async () => {
  metaLeads = [META("1"), META("2")]; afpStand = "weg";
  assert.equal((await sync()).fout, 2);
  assert.equal(log.filter((x) => x.startsWith("kaart")).length, 2, "lead 2 wacht niet nog eens op een onbereikbare app");
  assert.equal(mails.length, 4); assert.match(kantoor()[1].html, /elke 10 minuten opnieuw geprobeerd/);
  await sync(); assert.equal(mails.length, 4, "geen herhaling");
  afpStand = "ok"; assert.equal((await sync()).nieuw, 2);
  assert.equal(mails.length, 4); assert.equal(kaarten.size, 2); assert.equal((await sync()).klaar, 2);
});

test("Meta: geweigerde lead (422) → één keer gemeld, niet elke 10 minuten opnieuw", async () => {
  metaLeads = [META("1"), META("2")]; afpStand = 422;
  await sync(); assert.equal(log.filter((x) => x.startsWith("kaart")).length, 2, "een weigering houdt de volgende lead niet tegen");
  assert.match(kantoor()[0].html, /Lead handmatig invoeren/);
  await sync(); assert.equal(log.filter((x) => x.startsWith("kaart")).length, 2); assert.equal(kantoor().length, 2);
});

test("Meta: te veel aanvragen (429) → niets half, volgende run alles", async () => {
  metaLeads = [META("1"), META("2")]; afpStand = 429;
  assert.equal((await sync()).later, 2); assert.equal(mails.length, 0); assert.equal(opslag["afp-leads"].size, 0);
  afpStand = "ok"; assert.equal((await sync()).nieuw, 2); assert.equal(mails.length, 4);
});

test("Meta: de Facebook-knop in de app was eerst → geen tweede kaart, de mails vertrekken wel", async () => {
  metaLeads = [META("1")]; kaarten.set("meta:1", { id: "kaart5", body: { telefoon: "+32470000001" } });
  await sync();
  assert.equal(kaarten.size, 1); assert.equal(mails.length, 2);
  assert.doesNotMatch(kantoor()[0].onderwerp, /BESTAANDE|OPNIEUW/); assert.ok(kantoor()[0].html.includes("/leads/kaart/kaart5"));
});

for (const stuk of ["lezen", "schrijven"]) test(`Meta: opslag stuk (${stuk}) → AircoFlowPro beslist, nooit elke 10 minuten dezelfde mail`, async () => {
  metaLeads = [META("1")]; opslagStuk = stuk;
  await sync(); assert.equal(mails.length, 2);
  await sync(); await sync(); assert.equal(mails.length, 2); assert.equal(kaarten.size, 1);
});

test("Meta: eerste rustige run zet de vroegere aanvragen (90 dagen) in het geheugen → wie toen invulde, is 'opnieuw ingevuld'", async () => {
  metaLeads = [META("1", uren(24 * 40), "+32470111111")];
  await sync(); assert.equal(log.length, 0, "oude leads geven geen kaart of mail");
  assert.equal(opslag["lead-geheugen"].size, 3);
  metaLeads.push(META("2", uren(0.1), "0470 11 11 11"));
  await sync(); assert.match(kantoor()[0].onderwerp, /^🔁 OPNIEUW INGEVULD/); assert.equal(klant().length, 1);
});
