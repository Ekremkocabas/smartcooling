/**
 * Plaatsing: a split airco being placed. A wall stands at the back with the
 * indoor unit hung on it; the outdoor unit stands on two feet in front, and
 * the copper lines run between them along the wall. The unit under the
 * pointer lifts off its mounting, the wall bracket (dashed) or its feet, to
 * show how it is fixed; the other unit follows a little. The slider is the lift.
 */
const {
  Cam, fit, proj, facing, rings, prism, open, poly, seg, rad,
  tween, tset, tval, tdone, register, pointer, disposer, solid, put, mk, flatDot, place,
} = HL;

const WALL = [0, 0, 124, 4, 0, 92];
const IN = [14, 4, 86, 20, 62, 79];
const OUT = [90, 42, 142, 66, 5, 40];
const NAMES = ["binnenunit", "buitenunit"], STEP = 60;

const box = (P, front, x0, y0, x1, y1, z0, z1, r, b) => {
  const [ring, inner] = rings(x0, y0, x1, y1, r, b);
  return prism(P, front, ring, inner, z0, z1);
};

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  let lift = value;

  const C = Cam(45, 0.5, 1.55);
  fit(C, [[0, 0, 0], [124, 0, 0], [0, 4, 92], [124, 4, 92], [142, 66, 0], [90, 66, 0], [142, 66, 40 + 26], [14, 46, 79]], 200, 166);
  const P = proj(C), front = facing(C);
  const g = mk("g", {}, svg);

  { const w = solid(g); put(w, box(P, front, ...WALL.slice(0, 4), WALL[4], WALL[5], 2, 1.2)); w.sil.classList.add("sc-wall"); }
  // the wall bracket the indoor unit hangs on, a guide behind it
  mk("path", { class: "dash nf", d: poly([P(24, 4, 66), P(76, 4, 66), P(76, 4, 75), P(24, 4, 75)]) }, g);
  const inS = solid(g); inS.sil.classList.add("sc-unit"); const louvre = mk("path", { class: "nf lo" }, inS.g), led = flatDot(inS.g, C, 1.3, "dot m");
  const pipe = mk("path", { class: "nf sc-pipe" }, g);
  const feet = [0, 1].map(() => solid(g));
  feet.forEach((f, k) => f.sil.classList.add("sc-feet"));
  feet.forEach((f, k) => put(f, box(P, front, OUT[0] + 4 + k * 34, OUT[1] + 3, OUT[0] + 14 + k * 34, OUT[3] - 3, 0, OUT[4], 1.5, 0.6)));
  const outS = solid(g); outS.sil.classList.add("sc-unit-out"); const fan = mk("path", { class: "nf sc-fan" }, outS.g), grille = mk("path", { class: "nf lo" }, outS.g);

  const units = [{ i: 0, t: tween(0), last: null }, { i: 1, t: tween(0), last: null }];

  function drawIn(d) {
    const [x0, y0, x1, y1, z0, z1] = IN;
    put(inS, box(P, front, x0, y0 + d, x1, y1 + d, z0, z1, 5, 1.6));
    louvre.setAttribute("d", seg(P(x0 + 5, y1 + d, z0 + 4), P(x1 - 5, y1 + d, z0 + 4)) + seg(P(x0 + 5, y1 + d, z0 + 7), P(x1 - 5, y1 + d, z0 + 7)));
    place(led, P(x1 - 8, y1 + d, z1 - 5));
  }
  function drawOut(h) {
    const [x0, y0, x1, y1, z0, z1] = OUT, cx = x0 + 22, cz = (z0 + z1) / 2 + h, R = 12;
    put(outS, box(P, front, x0, y0, x1, y1, z0 + h, z1 + h, 3, 1.4));
    const ring = (r) => { const pts = []; for (let k = 0; k < 24; k++) { const t = rad(k * 15); pts.push(P(cx + r * Math.cos(t), y1, cz + r * Math.sin(t))); } return poly(pts); };
    fan.setAttribute("d", ring(R) + ring(2.5));
    let gr = ring(8);
    for (let k = 0; k < 4; k++) gr += seg(P(x1 - 12, y1, z0 + h + 6 + k * 7), P(x1 - 5, y1, z0 + h + 6 + k * 7));
    grille.setAttribute("d", gr);
  }
  function drawPipe(d, h) {
    // two copper lines: out of the indoor unit, along the wall, down, and across to the outdoor unit's back
    let s = "";
    for (const o of [0, 3]) s += open([P(IN[2], IN[1] + 7 + d, 67 + o), P(104 + o, 6, 67 + o), P(104 + o, 6, 22 + o + h * 0.5), P(104 + o, OUT[1], 22 + o + h)]);
    pipe.setAttribute("d", s);
  }

  const loop = register(stage, (_dt, now) => {
    const d = tval(units[0].t, now), h = tval(units[1].t, now);
    if (units[0].last !== d) { units[0].last = d; drawIn(d); }
    if (units[1].last !== h) { units[1].last = h; drawOut(h); }
    drawPipe(d, h);
    return !tdone(units[0].t, now) || !tdone(units[1].t, now);
  });
  bag.add(loop.unregister);

  // rule 01: two units, picked by their resting middles on screen
  const mids = [P(50, 12, 70), P(116, 54, 22)];
  function hit([sx, sy]) {
    if (sx < 40 || sx > 370 || sy < 30 || sy > 300) return -1;
    const d0 = Math.hypot(sx - mids[0][0], sy - mids[0][1]), d1 = Math.hypot(sx - mids[1][0], sy - mids[1][1]);
    return Math.min(d0, d1) > 110 ? -1 : d0 < d1 ? 0 : 1;
  }

  let act = -2;
  function setActive(a) {
    if (a === act) return;
    const now = performance.now();
    act = a;
    units.forEach((u) => {
      const target = a < 0 ? 0 : u.i === a ? lift : lift * 0.15;
      tset(u.t, target, now, a >= 0 && u.i !== a ? STEP : 0);
    });
    inS.sil.classList.toggle("hi", a <= 0);
    outS.sil.classList.toggle("hi", a === 1);
    led.setAttribute("class", "dot " + (a < 0 ? "" : "m"));
    read.textContent = a < 0 ? "rest" : NAMES[a];
    loop.wake();
  }
  setActive(-1);

  bag.add(pointer(stage, { move: (p) => setActive(hit(p)), leave: () => setActive(-1) }));
  bag.add(() => svg.replaceChildren());
  return { set: (v) => { lift = v; if (act >= 0) { const a = act; act = -2; setActive(a); } }, destroy: bag.dispose };
}

hairline({
  name: "plaatsing",
  means: "A split airco on a wall: the unit under the pointer lifts off its bracket or its feet, to show how it is placed.",
  rules: [1, 4, 6, 9],
  range: [10, 18, 26],
  tour: [[191, 110], [218, 233], null],
  mount,
});
