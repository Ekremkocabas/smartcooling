/**
 * Onderhoud: the manifold gauges of the yearly check. Two round gauges stand
 * on a manifold bar with a valve knob at each end and three hoses hanging
 * from it. The gauge under the pointer reads: its needle follows the pointer
 * across the dial on a spring, the other settles back. At rest the needles sit
 * at two different pressures. The slider is how far a needle can swing.
 */
const {
  Cam, fit, proj, facing, rings, prism, open, poly, seg, hull, rad, clamp,
  spring, stepS, register, pointer, disposer, solid, put, mk, flatDot, place,
} = HL;

const BAR = [0, 0, 124, 18, 0, 16], R = 23, Y0 = 3, Y1 = 15;
const GAUGES = [{ n: "lage druk", cx: 31, rest: -40 }, { n: "hoge druk", cx: 93, rest: 35 }];
const CZ = 16 + R + 3;

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  let swing = value;

  const C = Cam(45, 0.5, 1.75);
  fit(C, [[-10, 0, 0], [134, 0, 0], [-10, 18, 0], [134, 18, 0], [0, 18, -40], [124, 18, -40], [8, Y0, CZ + R], [116, Y0, CZ + R]], 200, 166);
  const P = proj(C), front = facing(C);
  const g = mk("g", {}, svg);

  const box = (x0, y0, x1, y1, z0, z1, r, b) => { const [ring, inner] = rings(x0, y0, x1, y1, r, b); return prism(P, front, ring, inner, z0, z1); };
  const disc = (cx, y, r) => { const pts = []; for (let k = 0; k < 32; k++) { const t = rad(k * 11.25); pts.push(P(cx + r * Math.cos(t), y, CZ + r * Math.sin(t))); } return pts; };
  const at = (cx, a, r) => P(cx + r * Math.sin(rad(a)), Y1, CZ + r * Math.cos(rad(a)));

  // hoses first: they hang behind the bar's front face and below it
  ["sc-hose-b", "sc-hose-y", "sc-hose-r"].forEach((cls, k) => { const x = [24, 62, 100][k]; let hose = "";
    const pts = [];
    for (let s = 0; s <= 10; s++) { const t = s / 10; pts.push(P(x + Math.sin(t * 3 + k) * 6, 12 + t * 6, -t * (34 + k * 4))); }
    hose += open(pts);
    mk("path", { class: "nf sc-hose-o", d: hose }, g);
    mk("path", { class: "nf sc-hose " + cls, d: hose }, g);
  });
  { const k = solid(g); put(k, box(-9, 4, 1, 14, 3, 13, 4, 1)); k.sil.classList.add("sc-knob-b"); }
  { const b = solid(g); put(b, box(...BAR.slice(0, 4), BAR[4], BAR[5], 4, 1.4)); b.sil.classList.add("sc-bar"); }
  { const k = solid(g); put(k, box(123, 4, 133, 14, 3, 13, 4, 1)); k.sil.classList.add("sc-knob-r"); }

  const gauges = GAUGES.map((gg, i) => {
    // a stem from the bar into the case, then the case: two discs joined, and the dial's ticks
    put(solid(g), box(gg.cx - 3, 6, gg.cx + 3, 12, 14, CZ - R + 2, 1.5, 0.6));
    const s = solid(g); s.sil.classList.add(i ? "sc-gauge-r" : "sc-gauge-b");
    put(s, { sil: poly(hull(disc(gg.cx, Y0, R).concat(disc(gg.cx, Y1, R)))), crease: poly(disc(gg.cx, Y1, R - 2.5)) });
    let ticks = "";
    for (let a = -135; a <= 135; a += 27) ticks += seg(at(gg.cx, a, R - 5), at(gg.cx, a, R - (a % 54 === 0 ? 9 : 7)));
    mk("path", { class: "nf lo", d: ticks }, s.g);
    const needle = mk("path", { class: "nf" }, s.g);
    const hub = flatDot(s.g, C, 1.6, "dot m");
    place(hub, at(gg.cx, 0, 0));
    return { ...gg, i, s, needle, hub, sp: spring(gg.rest), last: null };
  });

  function draw(gg, a) {
    if (gg.last === a) return;
    gg.last = a;
    gg.needle.setAttribute("d", seg(at(gg.cx, a + 180, 4), at(gg.cx, a, R - 6)));
  }

  const loop = register(stage, (dt) => {
    let moving = false;
    for (const gg of gauges) { if (stepS(gg.sp, dt)) moving = true; draw(gg, gg.sp.x); }
    return moving;
  });
  bag.add(loop.unregister);

  // rule 01: the gauges never move; pick by their resting centres on screen
  const mids = gauges.map((gg) => at(gg.cx, 0, 0));
  function hit([sx, sy]) {
    if (sy < 20 || sy > 300) return -1;
    const d = mids.map((m) => Math.hypot(sx - m[0], sy - m[1]));
    const i = d[0] < d[1] ? 0 : 1;
    return d[i] > 90 ? -1 : i;
  }

  let act = -2;
  function move(p) {
    const a = hit(p);
    gauges.forEach((gg) => {
      gg.sp.t = gg.i === a ? clamp(gg.rest + ((p[0] - mids[gg.i][0]) / 50) * swing, -135, 135) : gg.rest;
    });
    if (a !== act) {
      act = a;
      gauges.forEach((gg) => {
        gg.s.sil.classList.toggle("hi", a < 0 ? gg.i === 0 : gg.i === a);
        gg.needle.classList.toggle("hi", gg.i === a);
      });
      read.textContent = a < 0 ? "rest" : gauges[a].n;
    }
    loop.wake();
  }
  move([-1000, -1000]);

  bag.add(pointer(stage, { move, leave: () => move([-1000, -1000]) }));
  bag.add(() => svg.replaceChildren());
  return { set: (v) => { swing = v; }, destroy: bag.dispose };
}

hairline({
  name: "onderhoud",
  means: "The gauges of a yearly check: the needle of the gauge under the pointer follows it across the dial.",
  rules: [1, 3, 8, 10],
  range: [40, 80, 120],
  tour: [[140, 102], [172, 111], [250, 141], null],
  mount,
});
