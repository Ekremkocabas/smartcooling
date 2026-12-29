// netlify/functions/lead-process-background.js  (v12, 29/12/2026: zonder Odoo)
// Background function (tot 15 min): lead naar AircoFlowPro met 4 pogingen, daarna de lead-mail en het adviesrapport via Brevo.
const { processLead } = require("./lib/lead.js");
const { interneSleutel } = require("./lib/afp.js");
const { opslag } = require("./lib/geheugen.js");

exports.handler = async (event) => {
  const h = event.headers || {}, sleutel = interneSleutel();
  if (!sleutel || (h["x-lead-token"] || h["X-Lead-Token"]) !== sleutel) { console.warn("lead-process: ongeldig token"); return { statusCode: 403, body: "forbidden" }; }
  let payload = {};
  try { payload = JSON.parse(event.body || "{}").payload || {}; } catch (e) { return { statusCode: 400, body: "bad json" }; }
  const out = await processLead(payload, { krasStore: opslag(event, "kras"), geheugen: opslag(event), ...(process.env.FAST_TEST ? { waitMs: [50] } : {}) });
  console.log("lead-process klaar:", JSON.stringify(out));
  return { statusCode: 200, body: JSON.stringify(out) };
};
