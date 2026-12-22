/**
 * Plaatsbezoek: our technician at the customer's wall with a yellow tape
 * measure, a window beside him. The pointer, read along the wall, sets how
 * far the tape runs out; the read-out gives the length in cm.
 */
const { Cam, fit, proj, facing, mk, seg, poly, unproj, clamp, spring, stepS, register, pointer, disposer } = HL;

const WX0 = 0, WX1 = 118, WH = 70, TZ = 34, HX = 34, REST = 40;

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  let reach = value;
  const C = Cam(45, 0.5, 2.05);
  fit(C, [[WX0, 0, 0], [WX1, 0, 0], [WX0, 0, WH], [WX1, 0, WH], [WX0, 36, 0], [WX1, 36, 0], [26, 22, 48]], 200, 160);
  const P = proj(C), front = facing(C);
  const g = mk("g", {}, svg);

  // the wall, a window in it, and the floor in front
  mk("path", { class: "sc-floor fo", d: poly([P(WX0, 0, 0), P(WX1, 0, 0), P(WX1, 40, 0), P(WX0, 40, 0)]) }, g);
  SC.part(g, P, front, WX0, -4, WX1, 0, 0, WH, 1.5, 0.6, "sc-wall");
  const win = (x0, x1, z0, z1) => poly([P(x0, 0, z0), P(x1, 0, z0), P(x1, 0, z1), P(x0, 0, z1)]);
  mk("path", { class: "sc-glass", d: win(78, 108, 30, 60) }, g);
  mk("path", { class: "nf lo", d: seg(P(93, 0, 30), P(93, 0, 60)) + seg(P(78, 0, 45), P(108, 0, 45)) }, g);

  // the tape: a yellow blade along the wall from the case to its hook
  const blade = mk("path", { class: "sc-tape" }, g), ticks = mk("path", { class: "nf sc-tick" }, g), hook = mk("path", { class: "sc-hook" }, g);
  SC.part(g, P, front, HX - 9, 1, HX, 9, TZ - 6, TZ + 3, 3.5, 1, "sc-tape-case");

  // the technician, both hands at the case
  const me = SC.person(g, P, front, 26, 22, "sc-shirt-blue");
  SC.arm(g, P, [[30, 20, 31], [32, 12, 28], [HX - 4, 8, TZ]], "sc-arm-blue");
  SC.arm(g, P, [[22, 19, 31], [24, 10, 27], [HX - 8, 8, TZ - 1]], "sc-arm-blue");

  const sp = spring(REST);
  let last = null;
  function draw(L) {
    if (L === last) return;
    last = L;
    const x1 = HX + L;
    blade.setAttribute("d", poly([P(HX, 1, TZ - 2), P(x1, 1, TZ - 2), P(x1, 1, TZ + 2), P(HX, 1, TZ + 2)]));
    let d = ""; for (let x = HX + 10; x < x1; x += 10) d += seg(P(x, 1, TZ + 2), P(x, 1, TZ + ((x - HX) % 50 === 0 ? -1.5 : 0.5)));
    ticks.setAttribute("d", d);
    hook.setAttribute("d", poly([P(x1, 1, TZ - 3), P(x1 + 1.5, 1, TZ - 3), P(x1 + 1.5, 1, TZ + 3), P(x1, 1, TZ + 3)]));
    read.textContent = Math.round(L * 2) + " cm";
  }
  const loop = register(stage, (dt) => { const m = stepS(sp, dt); draw(sp.x); return m; });
  bag.add(loop.unregister);

  bag.add(pointer(stage, {
    move: (p) => { const [x] = unproj(C, p[0], p[1], TZ); sp.t = clamp(x - HX, 14, reach); me.body.sil.classList.add("hi"); loop.wake(); },
    leave: () => { sp.t = REST; me.body.sil.classList.remove("hi"); loop.wake(); },
  }));
  bag.add(() => svg.replaceChildren());
  return { set: (v) => { reach = v; }, destroy: bag.dispose };
}

hairline({ name: "plaatsbezoek", means: "Onze technieker meet de muur op met een rolmeter.", rules: [1, 3, 8], range: [60, 76, 82], tour: [[220, 150], [300, 190], [250, 165], null], mount });
