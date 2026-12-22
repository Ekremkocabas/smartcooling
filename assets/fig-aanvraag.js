/**
 * Aanvraag: split down the middle. On the left the customer sends a request
 * from a phone; on the right a Smart Cooling colleague takes the call at the
 * desk. The pointer carries the request (an envelope) along its arc from one
 * to the other; when it lands, the phone on the desk rings.
 */
const { Cam, fit, proj, facing, mk, seg, open, clamp, spring, stepS, register, pointer, disposer } = HL;

const A = [14, 28], B = [100, 24], REST = 0.12;

function mount({ stage, svg, read }) {
  const bag = disposer();
  const C = Cam(45, 0.5, 2.25);
  fit(C, [[0, 10, 0], [116, 10, 0], [0, 50, 0], [116, 50, 0], [12, 24, 70], [108, 26, 50]], 200, 166);
  const P = proj(C), front = facing(C);
  const g = mk("g", {}, svg);

  // the frame, split on the diagonal: the customer's half and ours
  const half = (pts, r) => mk("path", { class: "fo", d: HL.poly(HL.fillet(pts, r, 5)) }, g);
  half([[6, 6], [262, 6], [138, 314], [6, 314]], [20, 0.1, 0.1, 20]).classList.add("sc-tile-a");
  half([[274, 6], [394, 6], [394, 314], [150, 314]], [0.1, 20, 20, 0.1]).classList.add("sc-tile-b");

  // the customer, phone held up in front
  const ca = SC.person(g, P, front, A[0], A[1], "sc-shirt-warm");
  SC.part(g, P, front, A[0] + 7, A[1] - 3, A[0] + 9, A[1] + 3, 28, 38, 0.8, 0.3, "sc-phone");
  SC.arm(g, P, [[A[0] + 5, A[1] + 1, 31], [A[0] + 8, A[1] + 3, 24], [A[0] + 8, A[1], 30]], "sc-arm-warm");

  // our side: the colleague with a headset, behind a desk with a phone on it
  const cb = SC.person(g, P, front, B[0], B[1], "sc-shirt-blue");
  [[-15, 7], [11, 7], [-15, 17], [11, 17]].forEach(([dx, dy]) => SC.part(g, P, front, B[0] + dx, B[1] + dy, B[0] + dx + 3, B[1] + dy + 3, 0, 19, 1, 0.4, "sc-feet"));
  SC.part(g, P, front, B[0] - 16, B[1] + 6, B[0] + 14, B[1] + 20, 19, 22, 2, 0.8, "sc-desk");
  const deskPhone = SC.part(g, P, front, B[0] - 10, B[1] + 9, B[0] - 1, B[1] + 16, 22, 26, 1.5, 0.5, "sc-phone");
  SC.part(g, P, front, B[0] + 3, B[1] + 8, B[0] + 11, B[1] + 9, 22, 30, 0.4, 0.15, "sc-phone");
  SC.arm(g, P, [[B[0] - 5, B[1] + 1, 31], [B[0] - 6, B[1] + 6, 26], [B[0] - 6, B[1] + 11, 23]], "sc-arm-blue");
  // headset: band over the head and a mouthpiece
  const h = cb.head, r = cb.r;
  mk("path", { class: "nf sc-headset", d: `M${h[0] - r * 1.05} ${h[1]}A${r * 1.05} ${r * 1.15} 0 0 1 ${h[0] + r * 1.05} ${h[1]}M${h[0] - r * 1.05} ${h[1]}q${r * 0.2} ${r * 0.9} ${r * 0.9} ${r * 0.95}` }, g);

  // the request: an envelope on an arc from the customer's phone to our desk
  const from = [A[0] + 9, A[1], 40], to = [B[0] - 5, B[1] + 12, 30];
  const arcAt = (t) => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t + Math.sin(Math.PI * t) * 26];
  const pts = []; for (let k = 0; k <= 24; k++) pts.push(P(...arcAt(k / 24)));
  mk("path", { class: "nf dash", d: open(pts) }, g);
  const env = mk("g", {}, g);
  const envBody = mk("path", { class: "sc-env" }, env), envFlap = mk("path", { class: "nf sc-env-flap" }, env);
  const rings = mk("path", { class: "nf sc-ring" }, g);

  const sp = spring(REST);
  let last = null, rang = null;
  function draw(t) {
    if (t === last) return;
    last = t;
    const [x, y, z] = arcAt(clamp(t, 0, 1));
    const c = (dx, dz) => P(x + dx, y, z + dz);
    envBody.setAttribute("d", HL.poly([c(-6, -4), c(6, -4), c(6, 4), c(-6, 4)]));
    envFlap.setAttribute("d", open([c(-6, 4), c(0, -0.5), c(6, 4)]));
    const on = t > 0.9;
    if (on !== rang) {
      rang = on;
      const p = P(B[0] - 5, B[1] + 12, 26);
      rings.setAttribute("d", on ? `M${p[0] + 10} ${p[1] - 14}a12 12 0 0 1 0 14M${p[0] + 15} ${p[1] - 19}a18 18 0 0 1 0 22M${p[0] - 10} ${p[1] - 14}a12 12 0 0 0 0 14M${p[0] - 15} ${p[1] - 19}a18 18 0 0 0 0 22` : "");
      deskPhone.sil.classList.toggle("hi", on);
      cb.body.sil.classList.toggle("hi", on);
      ca.body.sil.classList.toggle("hi", !on);
      read.textContent = on ? "aanvraag ontvangen" : "aanvraag";
    }
  }
  const loop = register(stage, (dt) => { const m = stepS(sp, dt); draw(sp.x); return m; });
  bag.add(loop.unregister);

  const xa = P(...from)[0], xb = P(...to)[0];
  bag.add(pointer(stage, {
    move: (p) => { sp.t = clamp((p[0] - xa) / (xb - xa), 0, 1); loop.wake(); },
    leave: () => { sp.t = REST; loop.wake(); },
  }));
  bag.add(() => svg.replaceChildren());
  return { set: () => {}, destroy: bag.dispose };
}

hairline({ name: "aanvraag", means: "Een klant stuurt een aanvraag; bij Smart Cooling gaat de telefoon.", rules: [1, 5, 8], range: [0, 1, 2], tour: [[120, 140], [220, 120], [320, 170], null], mount });
