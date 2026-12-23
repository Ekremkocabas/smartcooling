// netlify/functions/garantie.js  (v1)
// Garantieaanvraag van /garantie/: controleert de inzending en mailt ze via Brevo naar het kantoor,
// met alle bestanden als echte bijlagen en reply-to = e-mail van de klant.
// Bewust GEEN Odoo-lead en geen koppeling met andere systemen.
// Env (dezelfde als de lead-mail in lib/lead.js): BREVO_API_KEY (verplicht), LEAD_MAIL_TO en LEAD_MAIL_FROM
// (beide default info@smartcooling.be).
// De pagina stuurt JSON: { velden…, bestanden: [{ rol, naam, data (base64) }] }. Foto's zijn in de browser al
// verkleind tot JPEG; de body van een Netlify Function mag ± 6 MB zijn, daarom de grenzen hieronder.

const MAIL_TO = () => process.env.LEAD_MAIL_TO || "info@smartcooling.be";
const MAIL_FROM = () => process.env.LEAD_MAIL_FROM || "info@smartcooling.be";

const MERKEN = ["Mitsubishi Heavy", "Mitsubishi Electric", "LG", "Daikin", "Panasonic", "Toshiba", "GREE", "Nuova", "Tosot", "Ander"];
const MAX_BODY = 5.7 * 1024 * 1024;      // tekens JSON (base64 inbegrepen)
const MAX_TOTAAL = 4 * 1024 * 1024;      // bytes van alle bestanden samen (de pagina mikt op 3,75 MB)
const MAX_PDF = 1.5 * 1024 * 1024;       // per pdf
const MAX_FOTOS = 6;
const ROLLEN = { foto: "foto", factuur: "factuur", onderhoudsfactuur: "onderhoudsfactuur" };

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// één regel, zonder stuurtekens (ook tegen header-injectie in onderwerp/afzender)
const lijn = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max || 200);
const tekst = (v, max) => String(v == null ? "" : v).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").trim().slice(0, max || 4000);
const vandaagBE = (nu) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Brussels" }).format(nu || new Date()); // JJJJ-MM-DD
const plusDagen = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const geldigeDatum = (iso) => /^\d{4}-\d{2}-\d{2}$/.test(iso) && !isNaN(new Date(iso + "T12:00:00Z")) && new Date(iso + "T12:00:00Z").toISOString().slice(0, 10) === iso;
const datumNL = (iso) => iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4);

// Minder dan 12 maanden geleden geplaatst → nog geen jaarlijks onderhoud mogelijk (zelfde regel als op de pagina).
function onderhoudNogNietNodig(datumIso, vandaagIso) {
  if (!geldigeDatum(datumIso)) return false;
  const d = new Date(datumIso + "T12:00:00Z");
  const dag = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 12);
  d.setUTCDate(Math.min(dag, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.toISOString().slice(0, 10) > vandaagIso;
}

// Bestandstype op basis van de inhoud (niet van de naam of het opgegeven type).
function soort(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: "jpg", foto: true };
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { ext: "png", foto: true };
  if (buf.length > 5 && buf.slice(0, 5).toString("latin1") === "%PDF-") return { ext: "pdf", foto: false };
  return null;
}

// Controleert alles. Geeft { fouten: {veld: melding}, d: opgeschoonde velden, bijlagen: [{name, content}] }.
function valideer(p, nu) {
  const fouten = {};
  const vandaag = vandaagBE(nu);
  const d = {
    naam: lijn(p.naam, 120), email: lijn(p.email, 160), telefoon: lijn(p.telefoon, 40), adres: lijn(p.adres_installatie, 250),
    merk: lijn(p.merk, 40), model: lijn(p.model, 120), serienummer: lijn(p.serienummer, 120), datum: lijn(p.datum, 10),
    factuurnummer: lijn(p.factuurnummer, 80), probleem: tekst(p.probleem, 4000), foutcode: lijn(p.foutcode, 60),
    certificaatnummer: lijn(p.certificaatnummer, 80),
  };
  if (d.naam.length < 2) fouten.naam = "Vul uw naam in.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email)) fouten.email = "Vul een geldig e-mailadres in.";
  if (d.telefoon.replace(/\D/g, "").length < 8 || /[^\d\s+().\/-]/.test(d.telefoon)) fouten.telefoon = "Vul een geldig telefoonnummer in.";
  if (d.adres.length < 5) fouten.adres_installatie = "Vul het adres in waar het toestel geplaatst is.";
  if (!MERKEN.includes(d.merk)) fouten.merk = "Kies het merk van uw toestel.";
  if (!d.model) fouten.model = "Vul het model in.";
  if (d.serienummer.length < 3) fouten.serienummer = "Vul het serienummer in.";
  if (!geldigeDatum(d.datum)) fouten.datum = "Vul de aankoop- of installatiedatum in.";
  else if (d.datum > plusDagen(vandaag, 1)) fouten.datum = "De datum kan niet in de toekomst liggen.";
  else if (d.datum < "1990-01-01") fouten.datum = "Kijk de datum na.";
  if (d.probleem.length < 10) fouten.probleem = "Omschrijf kort het probleem.";
  if (!(p.akkoord_privacy === true || p.akkoord_privacy === "ja")) fouten.akkoord_privacy = "Vink aan dat u akkoord gaat met de privacyverklaring.";

  // bestanden
  const lijst = Array.isArray(p.bestanden) ? p.bestanden : [];
  const bijlagen = []; const tel = { foto: 0, factuur: 0, onderhoudsfactuur: 0 }; let totaal = 0;
  if (lijst.length > MAX_FOTOS + 2) fouten.bestanden = "Er zijn te veel bestanden meegestuurd.";
  else for (const b of lijst) {
    const rol = b && ROLLEN[b.rol];
    if (!rol || typeof b.data !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(b.data)) { fouten.bestanden = "Een bestand kon niet gelezen worden. Kies het opnieuw."; break; }
    const buf = Buffer.from(b.data, "base64");
    const s = soort(buf);
    if (!s || (rol === "foto" && !s.foto)) { fouten[rol === "foto" ? "fotos" : rol] = rol === "foto" ? "Een foto moet een JPG- of PNG-bestand zijn." : "Dit bestand moet een pdf of een foto (JPG of PNG) zijn."; continue; }
    if (s.ext === "pdf" && buf.length > MAX_PDF) { fouten[rol] = "De pdf is te groot. Maximaal 1,5 MB per pdf."; continue; }
    tel[rol]++; totaal += buf.length;
    if (rol !== "foto" && tel[rol] > 1) { fouten[rol] = "Laad hier maar één bestand op."; continue; }
    bijlagen.push({ name: (rol === "foto" ? "foto-" + tel.foto : rol) + "." + s.ext, content: buf.toString("base64"), bytes: buf.length });
  }
  if (!fouten.fotos && tel.foto < 1) fouten.fotos = "Voeg minstens één foto toe: de foutcode of het defect, en het typeplaatje.";
  if (tel.foto > MAX_FOTOS) fouten.fotos = "U kunt maximaal " + MAX_FOTOS + " foto's toevoegen.";
  if (!fouten.factuur && !d.factuurnummer && tel.factuur < 1) fouten.factuur = "Vul het factuurnummer in of laad uw factuur op. Eén van beide volstaat.";
  d.onderhoudVrij = onderhoudNogNietNodig(d.datum, vandaag);
  if (!d.onderhoudVrij && !fouten.datum) {
    if (!fouten.onderhoudsfactuur && tel.onderhoudsfactuur < 1) fouten.onderhoudsfactuur = "Laad de factuur van het jaarlijks onderhoud op.";
    if (d.certificaatnummer.length < 3) fouten.certificaatnummer = "Vul het certificaatnummer in dat op de onderhoudsfactuur staat.";
  }
  if (totaal > MAX_TOTAAL) fouten.bestanden = "De bestanden zijn samen te groot. Verwijder een foto of laad de factuur op als foto in plaats van als pdf.";
  return { fouten, d, bijlagen, totaal };
}

const rij = (k, v, raw) => v == null || String(v).trim() === "" ? "" : `<tr><td style="padding:7px 14px 7px 0;color:#5B6F80;font-size:14px;white-space:nowrap;vertical-align:top;width:34%">${k}</td><td style="padding:7px 0;font-size:15px;color:#0A1622;vertical-align:top">${raw ? v : esc(v)}</td></tr>`;
const blok = (titel, rijen) => `<tr><td style="padding:18px 28px 6px"><div style="font-family:Arial,sans-serif;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#1B6FB3;font-weight:bold;border-bottom:2px solid #1B6FB3;padding-bottom:4px;margin-bottom:6px">${titel}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-family:Arial,sans-serif">${rijen}</table></td></tr>`;

function onderwerp(d) {
  return lijn("GARANTIE AANVRAAG – " + d.naam + " – " + d.merk + " " + d.model, 200).toLocaleUpperCase("nl-BE");
}
function mailHtml(d, bijlagen) {
  const tel = "tel:" + d.telefoon.replace(/[^\d+]/g, "");
  const onderhoud = d.onderhoudVrij
    ? rij("Onderhoud", "Toestel minder dan 12 maanden geleden geplaatst: nog geen onderhoudsfactuur vereist.") + rij("Certificaatnummer", d.certificaatnummer)
    : rij("Onderhoudsfactuur", bijlagen.some((b) => /^onderhoudsfactuur\./.test(b.name)) ? "in bijlage" : "ONTBREEKT") + rij("Certificaatnummer", d.certificaatnummer);
  return `<!DOCTYPE html><html lang="nl"><body style="margin:0;background:#EEF3F7">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EEF3F7"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#fff;border-radius:12px;overflow:hidden;font-family:Arial,sans-serif">
<tr><td style="padding:20px 28px;background:#0A1622;color:#fff"><div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#8FD6F2;font-weight:bold">Garantieaanvraag via smartcooling.be/garantie/</div><div style="font-size:20px;font-weight:bold;margin-top:6px">${esc(d.naam)} · ${esc(d.merk)} ${esc(d.model)}</div></td></tr>
${blok("Klant", rij("Naam", d.naam) + rij("E-mail", `<a href="mailto:${esc(d.email)}">${esc(d.email)}</a>`, true) + rij("Telefoon", `<a href="${esc(tel)}">${esc(d.telefoon)}</a>`, true) + rij("Adres van de installatie", d.adres))}
${blok("Toestel", rij("Merk", d.merk) + rij("Model", d.model) + rij("Serienummer", d.serienummer) + rij("Aankoop-/installatiedatum", datumNL(d.datum)))}
${blok("Factuur", rij("Factuurnummer", d.factuurnummer) + rij("Factuur", bijlagen.some((b) => /^factuur\./.test(b.name)) ? "in bijlage" : "niet opgeladen (opzoeken via factuurnummer)"))}
${blok("Jaarlijks onderhoud", onderhoud)}
${blok("Probleem", rij("Foutcode", d.foutcode) + rij("Omschrijving", esc(d.probleem).replace(/\n/g, "<br>"), true))}
${blok("Bijlagen (" + bijlagen.length + ")", bijlagen.map((b) => rij(b.name, Math.max(1, Math.round(b.bytes / 1024)) + " kB")).join(""))}
<tr><td style="padding:14px 28px;background:#0A1622;color:#9FB3C4;font-size:12px">Smart Cooling · automatische melding van het garantieformulier · beantwoord deze mail om de klant rechtstreeks te mailen</td></tr>
</table></td></tr></table></body></html>`;
}

async function stuurMail(d, bijlagen) {
  const key = process.env.BREVO_API_KEY;
  if (!key) throw new Error("BREVO_API_KEY ontbreekt");
  const body = {
    sender: { name: "Smart Cooling website", email: MAIL_FROM() },
    to: [{ email: MAIL_TO() }],
    replyTo: { email: d.email, name: d.naam },
    subject: onderwerp(d), htmlContent: mailHtml(d, bijlagen),
    attachment: bijlagen.map((b) => ({ name: b.name, content: b.content })),
    tags: ["garantie"],
  };
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST", headers: { "api-key": key, "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
  });
  const txt = await res.text();
  if (!res.ok) throw new Error("Brevo " + res.status + ": " + txt.slice(0, 300));
  return txt.slice(0, 120);
}

// Bevestiging naar de aanvrager (zonder bijlagen). Mislukt dit, dan blijft de aanvraag zelf geldig.
function bevestigingHtml(d) {
  return `<!DOCTYPE html><html lang="nl"><body style="margin:0;background:#EEF3F7">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EEF3F7"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#fff;border-radius:12px;overflow:hidden;font-family:Arial,sans-serif">
<tr><td style="padding:20px 28px;background:#0A1622;color:#fff"><div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#8FD6F2;font-weight:bold">Smart Cooling · garantie</div><div style="font-size:20px;font-weight:bold;margin-top:6px">Wij hebben uw aanvraag goed ontvangen</div></td></tr>
<tr><td style="padding:22px 28px 6px;font-size:15px;line-height:1.6;color:#0A1622">
<p style="margin:0 0 12px">Beste ${esc(d.naam)},</p>
<p style="margin:0 0 12px">Bedankt voor uw garantieaanvraag. Wij hebben uw gegevens, foto's en documenten goed ontvangen.</p>
<p style="margin:0 0 12px">Onze technische dienst bekijkt uw dossier en neemt zo snel mogelijk contact met u op. U hoeft intussen niets te doen.</p>
</td></tr>
${blok("Uw aanvraag", rij("Toestel", d.merk + " " + d.model) + rij("Serienummer", d.serienummer) + rij("Aankoop-/installatiedatum", datumNL(d.datum)) + rij("Adres van de installatie", d.adres))}
<tr><td style="padding:14px 28px 22px;font-size:15px;line-height:1.6;color:#0A1622"><p style="margin:0 0 12px">Wilt u nog iets toevoegen? Beantwoord dan gewoon deze mail.</p><p style="margin:0">Met vriendelijke groeten,<br>Smart Cooling</p></td></tr>
<tr><td style="padding:14px 28px;background:#0A1622;color:#9FB3C4;font-size:12px">Smart Cooling · info@smartcooling.be · www.smartcooling.be</td></tr>
</table></td></tr></table></body></html>`;
}
async function stuurBevestiging(d) {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST", headers: { "api-key": process.env.BREVO_API_KEY, "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({
      sender: { name: "Smart Cooling", email: MAIL_FROM() }, to: [{ email: d.email, name: d.naam }], replyTo: { email: MAIL_TO() },
      subject: "Wij hebben uw garantieaanvraag goed ontvangen", htmlContent: bevestigingHtml(d), tags: ["garantie-bevestiging"],
    }), signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error("Brevo " + res.status + ": " + (await res.text()).slice(0, 300));
}

const antwoord = (statusCode, obj) => ({ statusCode, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, body: JSON.stringify(obj) });
const MISLUKT = "Het versturen is niet gelukt. Uw gegevens staan nog in het formulier: probeer het over enkele minuten opnieuw.";

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return antwoord(405, { ok: false, fout: "Alleen POST is toegestaan." });
  const h = event.headers || {};
  // enkel vanaf de eigen site (zelfde host)
  const origin = h.origin || h.Origin, host = h.host || h.Host;
  if (origin && host) { let oh = ""; try { oh = new URL(origin).host; } catch (e) {} if (oh !== host) return antwoord(403, { ok: false, fout: "Deze aanvraag komt niet van de website." }); }
  let raw = event.body || "";
  if (event.isBase64Encoded) raw = Buffer.from(raw, "base64").toString("utf8");
  if (raw.length > MAX_BODY) return antwoord(413, { ok: false, fout: "De bestanden zijn samen te groot. Verwijder een foto of laad de factuur op als foto in plaats van als pdf." });
  let p; try { p = JSON.parse(raw); } catch (e) { p = null; }
  if (!p || typeof p !== "object" || Array.isArray(p)) return antwoord(400, { ok: false, fout: "De aanvraag kon niet gelezen worden. Laad de pagina opnieuw en probeer nog eens." });
  // honeypot (zelfde veld als de andere formulieren): stil aanvaarden, niets versturen
  if (p["bot-field"]) { console.log("garantie: honeypot ingevuld, genegeerd"); return antwoord(200, { ok: true }); }
  const { fouten, d, bijlagen, totaal } = valideer(p);
  if (Object.keys(fouten).length) return antwoord(422, { ok: false, fout: "Kijk de aangeduide velden na.", velden: fouten });
  try {
    const r = await stuurMail(d, bijlagen);
    console.log("garantie-mail verstuurd (" + bijlagen.length + " bijlagen, " + Math.round(totaal / 1024) + " kB):", r);
    try { await stuurBevestiging(d); console.log("garantie-bevestiging naar aanvrager verstuurd"); }
    catch (e) { console.error("garantie-bevestiging mislukt:", e.message); }
    return antwoord(200, { ok: true });
  } catch (e) {
    console.error("garantie-mail mislukt:", e.message);
    return antwoord(502, { ok: false, fout: MISLUKT });
  }
};
exports._valideer = valideer;
exports._onderhoudNogNietNodig = onderhoudNogNietNodig;
exports._onderwerp = onderwerp;
