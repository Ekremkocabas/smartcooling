// Tests voor de garantiefunctie (functions/garantie.js) — enkel fictieve gegevens, Brevo wordt onderschept: er vertrekt niets.
//   node --test netlify/tests/garantie.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const mails = [];
let brevoStatus = 201;
global.fetch = async (url, init) => {
  if (!/^https:\/\/api\.brevo\.com\/v3\/smtp\/email$/.test(String(url))) throw new Error("test: geen extern verkeer toegestaan naar " + url);
  if (brevoStatus !== 201) return new Response('{"message":"nep-storing"}', { status: brevoStatus });
  mails.push({ headers: init.headers, body: JSON.parse(init.body) });
  return new Response('{"messageId":"<nep@test>"}', { status: 201 });
};
process.env.BREVO_API_KEY = "nep-sleutel";
delete process.env.LEAD_MAIL_TO; delete process.env.LEAD_MAIL_FROM;
const g = require(path.join(__dirname, "..", "functions", "garantie.js"));

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 1)]).toString("base64");
const PDF = Buffer.from("%PDF-1.4\n" + "x".repeat(500) + "\n%%EOF").toString("base64");
const NU = new Date("2026-11-30T10:00:00Z");
const basis = (extra = {}) => Object.assign({
  naam: "Fictief Voorbeeld", email: "fictief@voorbeeld.test", telefoon: "0470 00 00 00", adres_installatie: "Proefstraat 9, 3550 Heusden-Zolder",
  merk: "LG", model: "Test-S12", serienummer: "000TEST000", datum: "2024-05-12", factuurnummer: "VB-2024-001", probleem: "Fictief: de unit stopt en toont E6.",
  foutcode: "E6", certificaatnummer: "TEST-CERT-0000", akkoord_privacy: "ja", "bot-field": "",
  bestanden: [{ rol: "foto", naam: "a.jpg", data: JPG }, { rol: "foto", naam: "b.jpg", data: JPG }, { rol: "onderhoudsfactuur", naam: "o.pdf", data: PDF }],
}, extra);
const post = (p, headers = {}) => g.handler({ httpMethod: "POST", headers, body: JSON.stringify(p) });
const vandaag = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Brussels" }).format(new Date());
const maandenGeleden = (n) => { const d = new Date(vandaag() + "T12:00:00Z"); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 10); };

test("12-maandenregel: minder dan 12 maanden geleden = nog geen onderhoud nodig", () => {
  assert.equal(g._onderhoudNogNietNodig("2025-12-01", "2026-11-30"), true);
  assert.equal(g._onderhoudNogNietNodig("2025-11-30", "2026-11-30"), false); // precies 12 maanden
  assert.equal(g._onderhoudNogNietNodig("2024-02-29", "2025-02-27"), true);
  assert.equal(g._onderhoudNogNietNodig("2024-02-29", "2025-02-28"), false);
  assert.equal(g._onderhoudNogNietNodig("geen datum", "2026-11-30"), false);
});

test("geldige aanvraag: mail naar kantoor met alle bijlagen, reply-to klant, onderwerp in hoofdletters", async () => {
  mails.length = 0;
  const r = await post(basis());
  assert.equal(r.statusCode, 200); assert.deepEqual(JSON.parse(r.body), { ok: true });
  assert.equal(mails.length, 2);
  const bev = mails[1].body; // bevestiging naar de aanvrager: zonder bijlagen, antwoord gaat naar het kantoor
  assert.equal(bev.to[0].email, "fictief@voorbeeld.test"); assert.equal(bev.replyTo.email, "info@smartcooling.be");
  assert.equal(bev.subject, "Wij hebben uw garantieaanvraag goed ontvangen"); assert.equal(bev.attachment, undefined);
  assert.ok(bev.htmlContent.includes("goed ontvangen") && bev.htmlContent.includes("zo snel mogelijk contact"));
  const m = mails[0].body;
  assert.equal(mails[0].headers["api-key"], "nep-sleutel");
  assert.deepEqual(m.to, [{ email: "info@smartcooling.be" }]);
  assert.deepEqual(m.replyTo, { email: "fictief@voorbeeld.test", name: "Fictief Voorbeeld" });
  assert.equal(m.subject, "GARANTIE AANVRAAG – FICTIEF VOORBEELD – LG TEST-S12");
  assert.deepEqual(m.attachment.map((a) => a.name), ["foto-1.jpg", "foto-2.jpg", "onderhoudsfactuur.pdf"]);
  assert.equal(m.attachment[0].content, JPG);
  for (const t of ["Fictief Voorbeeld", "Proefstraat 9", "000TEST000", "12/05/2024", "VB-2024-001", "TEST-CERT-0000", "E6"]) assert.ok(m.htmlContent.includes(t), "mail mist " + t);
});

test("LEAD_MAIL_TO / LEAD_MAIL_FROM worden gevolgd", async () => {
  mails.length = 0; process.env.LEAD_MAIL_TO = "kantoor@voorbeeld.test"; process.env.LEAD_MAIL_FROM = "site@voorbeeld.test";
  await post(basis());
  delete process.env.LEAD_MAIL_TO; delete process.env.LEAD_MAIL_FROM;
  assert.equal(mails[0].body.to[0].email, "kantoor@voorbeeld.test"); assert.equal(mails[0].body.sender.email, "site@voorbeeld.test");
});

test("verplichte velden worden op de server gecontroleerd", async () => {
  mails.length = 0;
  const r = await post({ naam: "x" });
  assert.equal(r.statusCode, 422);
  const v = JSON.parse(r.body).velden;
  for (const k of ["naam", "email", "telefoon", "adres_installatie", "merk", "model", "serienummer", "datum", "probleem", "akkoord_privacy", "fotos", "factuur"]) assert.ok(v[k], "geen fout voor " + k);
  assert.equal(mails.length, 0);
});

test("ouder toestel: onderhoudsfactuur en certificaatnummer verplicht; recent toestel: niet", async () => {
  mails.length = 0;
  const fotos = [{ rol: "foto", naam: "a.jpg", data: JPG }];
  let r = await post(basis({ datum: maandenGeleden(30), bestanden: fotos, certificaatnummer: "" }));
  assert.equal(r.statusCode, 422);
  assert.deepEqual(Object.keys(JSON.parse(r.body).velden).sort(), ["certificaatnummer", "onderhoudsfactuur"]);
  r = await post(basis({ datum: maandenGeleden(5), bestanden: fotos, certificaatnummer: "" }));
  assert.equal(r.statusCode, 200); assert.equal(mails.length, 2);
  assert.ok(mails[0].body.htmlContent.includes("minder dan 12 maanden geleden geplaatst"));
});

test("factuur: nummer of bestand, één van beide volstaat", async () => {
  const b = basis().bestanden;
  assert.ok(g._valideer(basis({ factuurnummer: "" }), NU).fouten.factuur);
  assert.equal(g._valideer(basis({ factuurnummer: "", bestanden: b.concat({ rol: "factuur", naam: "f.pdf", data: PDF }) }), NU).fouten.factuur, undefined);
});

test("bestandstypes en groottes", () => {
  const exe = Buffer.from("MZ" + "0".repeat(300)).toString("base64");
  assert.ok(g._valideer(basis({ bestanden: [{ rol: "foto", naam: "virus.jpg", data: exe }] }), NU).fouten.fotos);
  assert.ok(g._valideer(basis({ bestanden: [{ rol: "foto", naam: "f.pdf", data: PDF }] }), NU).fouten.fotos, "pdf mag geen foto zijn");
  assert.ok(g._valideer(basis({ bestanden: basis().bestanden.concat({ rol: "vreemd", naam: "x", data: JPG }) }), NU).fouten.bestanden);
  const grotePdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(1.6 * 1024 * 1024, 120)]).toString("base64");
  assert.match(g._valideer(basis({ bestanden: basis().bestanden.concat({ rol: "factuur", naam: "f.pdf", data: grotePdf }) }), NU).fouten.factuur, /1,5 MB/);
  const groteFoto = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1.1 * 1024 * 1024, 1)]).toString("base64");
  const vier = [1, 2, 3, 4].map(() => ({ rol: "foto", naam: "g.jpg", data: groteFoto }));
  assert.ok(g._valideer(basis({ bestanden: vier.concat(basis().bestanden[2]) }), NU).fouten.bestanden, "totaal boven 4 MB moet geweigerd worden");
  const zeven = [1, 2, 3, 4, 5, 6, 7].map(() => ({ rol: "foto", naam: "a.jpg", data: JPG }));
  assert.match(g._valideer(basis({ bestanden: zeven.concat(basis().bestanden[2]) }), NU).fouten.fotos, /maximaal 6/);
});

test("honeypot: stil aanvaard, niets verstuurd", async () => {
  mails.length = 0;
  const r = await post(basis({ "bot-field": "ik ben een bot" }));
  assert.equal(r.statusCode, 200); assert.equal(mails.length, 0);
});

test("onderwerp en afzender: geen regeleindes (header-injectie)", async () => {
  mails.length = 0;
  await post(basis({ naam: "Fictief\r\nBcc: kwaad@voorbeeld.test", model: "S12\nX" }));
  assert.ok(!/[\r\n]/.test(mails[0].body.subject)); assert.ok(!/[\r\n]/.test(mails[0].body.replyTo.name));
  assert.ok(!mails[0].body.htmlContent.includes("<script"));
});

test("html in velden wordt onschadelijk gemaakt", async () => {
  mails.length = 0;
  await post(basis({ probleem: "Fictief <script>alert(1)</script> probleem" }));
  assert.ok(!mails[0].body.htmlContent.includes("<script>")); assert.ok(mails[0].body.htmlContent.includes("&lt;script&gt;"));
});

test("andere herkomst, verkeerde methode, kapotte JSON, te grote body", async () => {
  assert.equal((await post(basis(), { origin: "https://kwaad.example", host: "smartcooling.be" })).statusCode, 403);
  assert.equal((await post(basis(), { origin: "https://smartcooling.be", host: "smartcooling.be" })).statusCode, 200);
  assert.equal((await g.handler({ httpMethod: "GET", headers: {} })).statusCode, 405);
  assert.equal((await g.handler({ httpMethod: "POST", headers: {}, body: "{kapot" })).statusCode, 400);
  assert.equal((await g.handler({ httpMethod: "POST", headers: {}, body: '{"x":"' + "a".repeat(6 * 1024 * 1024) + '"}' })).statusCode, 413);
});

test("storing bij Brevo of ontbrekende sleutel: Nederlandse foutmelding, geen 200", async () => {
  brevoStatus = 500;
  let r = await post(basis()); brevoStatus = 201;
  assert.equal(r.statusCode, 502); assert.match(JSON.parse(r.body).fout, /niet gelukt/);
  const k = process.env.BREVO_API_KEY; delete process.env.BREVO_API_KEY;
  r = await post(basis()); process.env.BREVO_API_KEY = k;
  assert.equal(r.statusCode, 502);
});
