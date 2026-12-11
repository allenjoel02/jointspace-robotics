const assert = require("node:assert/strict");
const { test } = require("node:test");
const { models, presets, defaults, validate, spice } = require("./models");

function near(actual, expected, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `Expected ${actual} ≈ ${expected}`);
}

test("the arm reaches the Cartesian target on both elbow branches", () => {
  for (const branch of ["1", "-1"]) {
    const inputs = { ...defaults("arm"), branch };
    const { frames } = models.arm.run(inputs);
    const last = frames.at(-1);
    near(last.x, inputs.x);
    near(last.y, inputs.y);
    near(last.dq1, 0);
    near(last.dq2, 0);
    assert.equal(Math.sign(Math.sin(last.q2 * Math.PI / 180)), Number(branch));
  }
  assert.throws(() => models.arm.run({ ...defaults("arm"), x: 20 }), /outside/);
});

test("four-bar closure preserves link lengths and reports impossible samples", () => {
  const inputs = defaults("linkage");
  const { frames } = models.linkage.run(inputs);
  for (const { points: [a, b, c, d] } of frames) {
    const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
    near(distance(a, b), inputs.a);
    near(distance(b, c), inputs.b);
    near(distance(c, d), inputs.c);
  }
  const broken = models.linkage.run({ ...inputs, g: 8 });
  assert.ok(broken.frames.every((frame) => frame.x === null));
  assert.match(broken.notice, /cannot close/);
});

test("differential drive handles straight motion followed by a pivot turn", () => {
  const p = { ...defaults("differential"), duration: 4, switch: 37, left1: 5, right1: 5, left2: -2, right2: 2 };
  const result = models.differential.run(p).frames.at(-1);
  near(result.x, p.duration * .37 * p.radius * 5);
  near(result.y, 0);
  near(result.heading, p.duration * .63 * p.radius * 4 / p.track * 180 / Math.PI);
});

test("bicycle motion follows the expected circle", () => {
  const p = { ...defaults("bicycle"), speed1: 1, speed2: 1, steer1: 25, steer2: 25 };
  const radius = p.base / Math.tan(25 * Math.PI / 180);
  const angle = p.duration / radius;
  const result = models.bicycle.run(p).frames.at(-1);
  near(result.x, radius * Math.sin(angle));
  near(result.y, radius * (1 - Math.cos(angle)));
});

test("FOC estimates respect current command clipping, voltage saturation, and gain cap", () => {
  const p = validate("motor", presets.compact);
  const result = models.motor.run(p);
  const target = p.torque / (1.5 * p.poles * p.flux);
  near(result.details.finalIq, target, .02);
  near(result.details.finalId, 0, .02);
  const saturated = models.motor.run({ ...p, torque: 500, bandwidth: 10000 });
  assert.match(saturated.notice, /phase-current limit/);
  assert.match(saturated.notice, /SVPWM voltage limit/);
  near(saturated.details.bandwidth, p.pwm * 100);
  assert.ok(saturated.frames.every((frame) => frame.reference <= p.current && frame.voltage <= frame.limit + 1e-10));
});

test("DC-link model starts discharged, settles to the series drop, and exports component values", () => {
  const p = defaults("bus");
  const result = models.bus.run(p);
  near(result.frames[0].voltage, 0);
  near(result.frames[0].source, p.supply / p.resistance);
  near(result.frames.at(-1).voltage, p.supply - p.load * p.resistance, .001);
  const deck = spice(p, result);
  assert.match(deck, /Rseries source bus 0\.24/);
  assert.match(deck, /Cbus bus 0 2200u/);
  assert.match(deck, /PULSE\(0 5 0\.01/);
});

test("project values reject invalid numeric and choice fields", () => {
  assert.throws(() => validate("motor", { poles: 1.5 }), /Pole pairs/);
  assert.throws(() => validate("arm", { branch: "0" }), /Elbow branch/);
  assert.throws(() => validate("bus", { cap: "2200" }), /DC-link C/);
  assert.deepEqual(validate("bicycle", {}), defaults("bicycle"));
});
