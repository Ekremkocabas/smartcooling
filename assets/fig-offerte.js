/**
 * Richtprijs-offerte: the quote lying on the desk, its title in green, rows of
 * lines, a total box with the euro sign and a signature line. The pointer on
 * the sheet makes the pen sign; once signed, a green check stamp appears.
 */
const { Cam, fit, proj, facing, mk, seg, open, poly, ringAt, rrect, clamp, tween, tset, tval, tdone, register, pointer, disposer } = HL;

const W = 76, D = 100, Z = 2.2;

function mount({ stage, svg, read }) {
  const bag = disposer();
  const C = Cam(45, 0.5, 1.95);
  fit(C, [[-6, -6, 0], [W + 26, -6, 0], [-6, D + 6, 0], [W + 26, D + 6, 0], [W + 20, D, 26]], 200, 166);
  const P = proj(C), front = facing(C);
  const g = mk("g", {}, svg);

  // a second sheet peeking out underneath, then the quote itself
  SC.part(g, P, front, 6, -4, W + 6, D - 4, 0, 1.2, 2, 0.5, "sc-paper2");
  const sheet = SC.part(g, P, front, 0, 0, W, D, 1.2, Z, 2, 0.5, "sc-paper");
  const X = [1, 0, 0], Y = [0, 1, 0];
  SC.text(g, P, "OFFERTE", [7, 15, Z], X, Y, 11.5, "sc-title");
  SC.text(g, P, "Smart Cooling", [7, 23, Z], X, Y, 4.6, "sc-small");
  let rows = "";
  for (let k = 0; k < 5; k++) { const y = 33 + k * 8; rows += seg(P(7, y, Z), P(46 - (k % 2) * 8, y, Z)) + seg(P(56, y, Z), P(W - 7, y, Z)); }
  mk("path", { class: "nf lo", d: rows }, g);
  mk("path", { class: "nf sc-total", d: poly(ringAt(P, rrect(40, 74, W - 6, 86, 2, 3), Z)) }, g);
  SC.text(g, P, "€", [43, 84, Z], X, Y, 9, "sc-euro");
  mk("path", { class: "nf lo", d: seg(P(46, 80, Z), P(W - 10, 80, Z)) }, g);
  mk("path", { class: "nf dash", d: seg(P(7, 94, Z), P(34, 94, Z)) }, g);

  // the signature: a loop drawn as the tween runs
  const sig = [];
  for (let k = 0; k <= 40; k++) { const t = k / 40; sig.push([8 + t * 25, 91 - Math.sin(t * 13) * 2.6 - (1 - t) * 1.5, Z]); }
  const sigPath = mk("path", { class: "nf sc-ink", d: open(sig.map((p) => P(...p))) }, g);
  const len = sigPath.getTotalLength ? sigPath.getTotalLength() : 100;
  sigPath.setAttribute("stroke-dasharray", len);

  // the stamp, and the pen on top of everything
  const stamp = mk("g", { class: "sc-stamp" }, g);
  const sc = P(24, 76, Z);
  mk("ellipse", { cx: sc[0], cy: sc[1], rx: 15, ry: 8.5, class: "nf sc-green" }, stamp);
  mk("path", { class: "nf sc-green", d: open([[sc[0] - 6, sc[1]], [sc[0] - 1.5, sc[1] + 3.5], [sc[0] + 7, sc[1] - 3.5]]) }, stamp);
  const penO = mk("path", { class: "nf sc-arm-o" }, g), penI = mk("path", { class: "nf sc-arm-i sc-pen" }, g);

  const tw = tween(0.25);
  let last = null;
  function draw(t) {
    if (t === last) return;
    last = t;
    sigPath.setAttribute("stroke-dashoffset", len * (1 - t));
    const tip = sig[Math.round(clamp(t, 0, 1) * 40)];
    const d = open([P(...tip), P(tip[0] + 14, tip[1] - 6, 18)]);
    penO.setAttribute("d", d); penI.setAttribute("d", d);
    stamp.style.opacity = t > 0.97 ? 1 : 0;
  }
  const loop = register(stage, (_dt, now) => { draw(tval(tw, now)); return !tdone(tw, now); });
  bag.add(loop.unregister);

  let on = null;
  function set(v) {
    if (v === on) return;
    on = v;
    tset(tw, v ? 1 : 0.25, performance.now(), 0);
    sheet.sil.classList.toggle("hi", v);
    read.textContent = v ? "getekend" : "offerte";
    loop.wake();
  }
  set(false);
  const c0 = P(W / 2, D / 2, Z);
  bag.add(pointer(stage, { move: (p) => set(Math.hypot(p[0] - c0[0], (p[1] - c0[1]) * 1.6) < 130), leave: () => set(false) }));
  bag.add(() => svg.replaceChildren());
  return { set: () => {}, destroy: bag.dispose };
}

hairline({ name: "offerte", means: "De offerte op tafel: de pen tekent en er komt een groene stempel op.", rules: [1, 5, 8], range: [0, 1, 2], tour: [[200, 170], [200, 175], null], mount });
