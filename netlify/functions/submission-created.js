// netlify/functions/submission-created.js  (v12, 29/12/2026: zonder Odoo)
// Draait automatisch bij elke Netlify-formulierinzending (max. 10 s). Geeft het werk door aan
// lead-process-background (tot 15 min, meerdere pogingen) en valt terug op directe verwerking als dat niet lukt.
const { processLead } = require("./lib/lead.js");
const { interneSleutel } = require("./lib/afp.js");
const { opslag } = require("./lib/geheugen.js");

exports.handler = async (event) => {
  const start = Date.now(); // de directe verwerking mag deze functie (max. 10 s) nooit over haar tijd duwen
  let payload = {};
  try { payload = JSON.parse(event.body || "{}").payload || {}; } catch (e) { return { statusCode: 200, body: "bad json" }; }
  const base = process.env.URL || "https://smartcooling.be";
  try {
    const r = await fetch(base + "/.netlify/functions/lead-process-background", {
      method: "POST", headers: { "Content-Type": "application/json", "x-lead-token": interneSleutel() }, body: JSON.stringify({ payload }),
    });
    if (r.status === 202 || r.status === 200) { console.log("lead doorgegeven aan background (" + r.status + ")"); return { statusCode: 200, body: "queued" }; }
    console.warn("background weigerde (" + r.status + "), directe verwerking");
  } catch (e) { console.warn("background niet bereikbaar, directe verwerking:", e.message); }
  const out = await processLead(payload, { krasStore: opslag(event, "kras"), geheugen: opslag(event), attempts: 1, afpTimeout: 3500, afpDeadline: start + 5000, afstandMs: 2000 });
  return { statusCode: 200, body: JSON.stringify(out) };
};
