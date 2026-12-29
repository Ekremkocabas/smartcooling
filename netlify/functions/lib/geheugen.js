// netlify/functions/lib/geheugen.js  (v1, 29/12/2026)
// Onthoudt WANNEER een klant (e-mail of gsm) al een aanvraag deed, voor de lead-mail "OPNIEUW INGEVULD – BEL DRINGEND"
// en voor "geen tweede adviesrapport binnen 24 u" (lib/lead.js). Tot 29/12/2026 werd dat in Odoo opgezocht.
//
// Netlify Blobs-opslag "lead-geheugen", één blob per aanvraag: "e/<code van het e-mailadres>/<tijdstip>" en "g/<code van de gsm>/<tijdstip>".
// De code is een versleutelde afdruk (HMAC met AFP_LEADS_KEY): er staat geen naam, adres, nummer of e-mail in de opslag.
// Krijgt AFP_LEADS_KEY een nieuwe waarde, dan begint dit geheugen gewoon opnieuw.
// Bewaard: 2 jaar, zoals in de privacyverklaring (ruimOp, één keer per dag vanuit meta-leads-sync).
// Alles hier vangt zelf fouten op: zonder opslag is er enkel geen "opnieuw ingevuld".
const crypto = require("crypto");
const { connectLambda, getStore } = require("@netlify/blobs");

const BEWAREN_MS = 2 * 365 * 864e5;
const START = "start"; // bestaat zodra de vroegere Meta-aanvragen erin staan (meta-leads-sync)
const code = (s) => crypto.createHmac("sha256", "lead-geheugen:" + (process.env.AFP_LEADS_KEY || "").trim()).update(s).digest("hex").slice(0, 32);
const binnen = (p, ms) => { let t; return Promise.race([p, new Promise((_, nee) => { t = setTimeout(() => nee(new Error("geen antwoord binnen " + ms / 1000 + " s")), ms); })]).finally(() => clearTimeout(t)); };

function opslag(event, naam) {
  try { if (event) connectLambda(event); return getStore(naam || "lead-geheugen"); } catch (e) { console.warn("opslag niet beschikbaar:", e.message); return null; }
}
// De laatste 8 cijfers: "0470 12 34 56", "+32470123456" en "0032 470 12 34 56" zijn dezelfde klant
function plaatsen(d) {
  const mail = String((d && d.email) || "").trim().toLowerCase(), gsm = String((d && (d.telefoon || d.gsm)) || "").replace(/\D/g, "").slice(-8);
  return [mail.includes("@") ? `e/${code(mail)}/` : "", gsm.length === 8 ? `g/${code(gsm)}/` : ""].filter(Boolean);
}
const tijdVan = (iso) => { const t = Date.parse(iso || ""); return isNaN(t) ? Date.now() : t; };
const tijdUit = (sleutel) => Number(sleutel.slice(sleutel.lastIndexOf("/") + 1));

// Geeft de vroegere aanvraag van deze klant ({ts, datum, uur, aantal}) of null, en onthoudt deze aanvraag.
async function onthoud(store, d, op) {
  const pl = plaatsen(d), nu = tijdVan(op);
  if (!store || !pl.length) return null;
  try {
    const lijsten = await binnen(Promise.all(pl.map((prefix) => store.list({ prefix }))), 2000);
    const eerder = [...new Set(lijsten.flatMap((l) => (l.blobs || []).map((b) => tijdUit(b.key))))].filter((t) => t < nu && nu - t < BEWAREN_MS).sort((a, b) => a - b);
    await binnen(Promise.all(pl.map((p) => store.set(p + nu, "1"))), 2000);
    if (!eerder.length) return null;
    const ts = eerder[eerder.length - 1], dt = new Date(ts), tz = { timeZone: "Europe/Brussels" };
    return { ts, aantal: eerder.length, datum: dt.toLocaleDateString("nl-BE", tz), uur: dt.toLocaleTimeString("nl-BE", { ...tz, hour: "2-digit", minute: "2-digit" }) };
  } catch (e) { console.warn("lead-geheugen niet gebruikt:", e.message); return null; }
}

// Eénmalig bij de start: vroegere aanvragen toevoegen (lijst van {d, op}). Mag opnieuw: dezelfde aanvraag geeft dezelfde sleutel.
async function vulAan(store, aanvragen) {
  const sleutels = [...new Set(aanvragen.flatMap(({ d, op }) => (isNaN(Date.parse(op || "")) ? [] : plaatsen(d).map((p) => p + Date.parse(op)))))];
  for (let i = 0; i < sleutels.length; i += 20) await binnen(Promise.all(sleutels.slice(i, i + 20).map((s) => store.set(s, "1"))), 4000);
  await store.set(START, new Date().toISOString());
  return sleutels.length;
}
async function ruimOp(store) {
  const oud = ((await binnen(store.list(), 8000)).blobs || []).map((b) => b.key).filter((s) => s !== START && Date.now() - tijdUit(s) > BEWAREN_MS).slice(0, 100);
  await binnen(Promise.all(oud.map((s) => store.delete(s))), 8000);
  return oud.length;
}
module.exports = { opslag, onthoud, vulAan, ruimOp, binnen, START };
