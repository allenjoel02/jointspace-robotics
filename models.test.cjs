const assert = require("node:assert/strict");
const { test } = require("node:test");
const { models, presets, catalog, defaults, validate, spice, loadCatalogMotor, sketchTemplate } = require("./models");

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

test("all catalog motors load valid phase data and preserve the selected bus and PWM", () => {
  for (const [id, entry] of Object.entries(catalog)) {
    const prior = { ...defaults("motor"), bus: 36, pwm: 12 };
    const p = validate("motor", { ...loadCatalogMotor(entry, prior), library: id });
    near(p.resistance * 1000, entry.rMilliohm);
    near(p.ld * 1000, entry.lMicrohenry);
    near(p.ld, p.lq);
    near(p.current, entry.freeAir / 10);
    near(p.bus, 36);
    near(p.pwm, 12);
    near(p.bandwidth, 300);
    const { details, frames } = models.motor.run(p);
    near(details.kt, entry.kt);
    near(frames.at(-1).iq, p.torque / entry.kt, .04);
  }
});

test("Kiwi drive strafes with zero heading and signed tangential wheel RPM", () => {
  const p = { ...defaults("omni"), forward1: 0, forward2: 0, lateral1: .25, lateral2: .25, yaw1: 0, yaw2: 0 };
  const result = models.omni.run(p);
  const { x, y, heading, wheel1, wheel2, wheel3, wheel4 } = result.frames.at(-1);
  const rpm = .25 / p.radius * 60 / (2 * Math.PI);
  near(x, 0);
  near(y, p.duration * .25);
  near(heading, 0);
  near(wheel1, rpm);
  near(wheel2, -rpm / 2);
  near(wheel3, -rpm / 2);
  near(result.details.motorRpm, rpm * p.ratio);
  assert.equal(wheel4, undefined);
});

test("four-wheel X-drive rotates in place and reports when gearing exceeds the motor speed limit", () => {
  const p = { ...defaults("omni"), layout: "4", forward1: 0, forward2: 0, lateral1: 0, lateral2: 0,
    yaw1: 60, yaw2: 60, motorLimit: 50 };
  const result = models.omni.run(p);
  const frame = result.frames.at(-1);
  near(frame.x, 0);
  near(frame.y, 0);
  near(frame.heading, 360);
  for (const key of ["wheel1", "wheel2", "wheel3", "wheel4"]) near(frame[key], 10 * p.mount / p.radius);
  assert.match(result.notice, /exceeds the motor RPM limit/);
});

test("the custom sketch changes wheel commands using individual positions and angles", () => {
  const sketch = sketchTemplate("4", 90);
  sketch.wheels[0] = { x: 100, y: 50, angle: 90 };
  const p = validate("omni", { ...defaults("omni"), layout: "custom", sketch,
    forward1: .2, lateral1: .3, yaw1: 30, radius: .0175 });
  const { frames, geometry } = models.omni.run(p);
  near(frames[0].wheel1, (.3 + .1 * Math.PI / 6) / .0175 * 60 / (2 * Math.PI));
  near(geometry.wheels[0].x, .1);
  near(geometry.wheels[0].y, .05);
  assert.deepEqual(validate("omni", JSON.parse(JSON.stringify(p))), p);
});

test("parallel wheel sketches cannot produce three independent motions", () => {
  const p = { ...defaults("omni"), layout: "custom", sketch: sketchTemplate("3", 90) };
  p.sketch.wheels.forEach((wheel) => { wheel.angle = 0; });
  assert.throws(() => models.omni.run(p), /independent forward, sideways, and turning/);
  assert.throws(() => validate("omni", { layout: "custom" }), /three or four wheels/);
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
