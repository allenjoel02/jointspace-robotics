"use strict";

(() => {
  const tau = 2 * Math.PI;
  const rad = (degrees) => degrees * Math.PI / 180;
  const deg = (radians) => radians * 180 / Math.PI;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const point = (x, y) => ({ x, y });
  const tip = (origin, length, angle) => point(origin.x + length * Math.cos(angle), origin.y + length * Math.sin(angle));
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const format = (value, digits = 2) => {
    if (!Number.isFinite(value)) return "—";
    if (value !== 0 && Math.abs(value) < .5 * 10 ** -digits) return value.toExponential(2);
    return value.toLocaleString("en", { maximumFractionDigits: digits });
  };
  const metric = (label, value, unit = "", digits) => [label, format(value, digits) + (unit && Number.isFinite(value) ? " " + unit : "")];
  const group = (label, ...fields) => ({ label, fields });
  const n = (key, label, initial, min, max, step = "any") => ({ key, label, initial, min, max, step });
  const choice = (key, label, initial, options) => ({ key, label, initial, options });
  const duration = n("duration", "Duration (s)", 6, .1, 60);
  const plots = (...items) => items.map(([label, unit, ...series]) => ({ label, unit, series }));
  const timeSeries = (duration, evaluate, count = 480) =>
    Array.from({ length: count + 1 }, (_, index) => evaluate(duration * index / count, index / count));

  function armJoints(p, x, y, branch) {
    const cosine = (x * x + y * y - p.a * p.a - p.b * p.b) / (2 * p.a * p.b);
    if (Math.abs(cosine) > 1 + 1e-10) throw new Error("The target is outside the arm's reachable annulus. Change target X/Y or link lengths.");
    if (Math.hypot(x, y) < 1e-12) throw new Error("The target at the base gives no unique shoulder angle. Enter a target away from the base.");
    const elbow = Number(branch) * Math.acos(clamp(cosine, -1, 1));
    return [Math.atan2(y, x) - Math.atan2(p.b * Math.sin(elbow), p.a + p.b * Math.cos(elbow)), elbow];
  }

  function arm(p) {
    const origin = point(0, 0);
    const start = [rad(p.q1), rad(p.q2)];
    const target = p.goal === "cartesian" ? point(p.x, p.y) : null;
    const end = target ? armJoints(p, target.x, target.y, p.branch) : [rad(p.end1), rad(p.end2)];
    const delta = end.map((endAngle, index) => {
      const difference = endAngle - start[index];
      return target ? Math.atan2(Math.sin(difference), Math.cos(difference)) : difference;
    });
    const frames = timeSeries(p.duration, (t, u) => {
      const blend = u ** 3 * (10 + u * (-15 + 6 * u));
      const rate = 30 * u ** 2 * (1 - u) ** 2 / p.duration;
      const q1 = start[0] + blend * delta[0];
      const q2 = start[1] + blend * delta[1];
      const joint = tip(origin, p.a, q1);
      const endEffector = tip(joint, p.b, q1 + q2);
      return { t, x: endEffector.x, y: endEffector.y, q1: deg(q1), q2: deg(q2),
        dq1: deg(delta[0] * rate), dq2: deg(delta[1] * rate), points: [origin, joint, endEffector] };
    });
    const final = frames.at(-1);
    return { frames, target, extent: p.a + p.b, metrics: [
      metric("Final X", final.x, "m", 3), metric("Final Y", final.y, "m", 3),
      metric("Max reach", p.a + p.b, "m", 3),
      metric("Peak joint speed", Math.max(...delta.map((angle) => Math.abs(deg(angle * 1.875 / p.duration)))), "°/s"),
    ], notice: Math.abs(Math.sin(rad(final.q2))) < .025 ? "The final pose is near an arm singularity." : "" };
  }

  function linkage(p) {
    const origin = point(0, 0);
    const ground = point(p.g, 0);
    const frames = timeSeries(p.duration, (t, u) => {
      const crank = p.start + u * p.sweep;
      const pin = tip(origin, p.a, rad(crank));
      const span = distance(pin, ground);
      const frame = { t, crank, x: null, y: null, rocker: null, transmission: null, points: [origin, pin, null, ground] };
      if (span < 1e-10 || span > p.b + p.c + 1e-10 || span < Math.abs(p.b - p.c) - 1e-10) return frame;
      const ux = (ground.x - pin.x) / span;
      const uy = (ground.y - pin.y) / span;
      const offset = (p.b * p.b - p.c * p.c + span * span) / (2 * span);
      const height = Number(p.branch) * Math.sqrt(Math.max(0, p.b * p.b - offset * offset));
      const coupler = point(pin.x + offset * ux - height * uy, pin.y + offset * uy + height * ux);
      const rockerRaw = Math.atan2(coupler.y - ground.y, coupler.x - ground.x);
      const transmission = deg(Math.acos(clamp((p.b * p.b + p.c * p.c - span * span) / (2 * p.b * p.c), -1, 1)));
      return { ...frame, x: coupler.x, y: coupler.y, rocker: deg(rockerRaw),
        transmission: Math.min(transmission, 180 - transmission), points: [origin, pin, coupler, ground] };
    });
    const valid = frames.filter((frame) => frame.x !== null);
    const angles = [];
    let previous = null;
    frames.forEach((frame) => {
      if (frame.rocker === null) { previous = null; return; }
      const delta = previous === null ? 0 : ((frame.rocker - previous + 180) % 360 + 360) % 360 - 180;
      frame.rocker = previous === null ? frame.rocker : previous + delta;
      angles.push(frame.rocker);
      previous = frame.rocker;
    });
    const ratio = valid.length / frames.length;
    const minimum = valid.length ? Math.min(...valid.map((frame) => frame.transmission)) : NaN;
    return { frames, extent: Math.max(p.a, p.g + p.c), metrics: [
      metric("Valid samples", ratio * 100, "%", 1),
      metric("Rocker travel", angles.length && ratio === 1 ? Math.max(...angles) - Math.min(...angles) : NaN, "°"),
      metric("Min. transmission angle", minimum, "°"), metric("Crank speed", Math.abs(p.sweep / p.duration), "°/s"),
    ], notice: ratio < 1 ? "The linkage cannot close at every crank angle. Gaps show invalid configurations."
      : minimum < 5 ? "The sampled motion approaches a toggle position." : "" };
  }

  function motionVehicle(p, differential) {
    let x = 0, y = 0, heading = 0, travel = 0, previousTime = 0;
    const command = (u) => {
      const phase = u < p.switch / 100 ? 1 : 2;
      if (differential) {
        const left = p["left" + phase];
        const right = p["right" + phase];
        return { left, right, speed: p.radius * (left + right) / 2, yaw: p.radius * (right - left) / p.track };
      }
      const speed = p["speed" + phase];
      const steer = p["steer" + phase];
      return { speed, steer, yaw: speed * Math.tan(rad(steer)) / p.base };
    };
    const transition = p.duration * p.switch / 100;
    const move = (dt, input) => {
      if (dt <= 0) return;
      const angle = input.yaw * dt / 2;
      const arc = input.speed * dt * (Math.abs(angle) < 1e-9 ? 1 : Math.sin(angle) / angle);
      x += arc * Math.cos(heading + angle);
      y += arc * Math.sin(heading + angle);
      heading += 2 * angle;
      travel += Math.abs(input.speed) * dt;
    };
    const frames = timeSeries(p.duration, (t, u) => {
      move(Math.min(t, transition) - previousTime, command(0));
      move(t - Math.max(previousTime, transition), command(1));
      previousTime = t;
      const input = command(u);
      return { t, x, y, heading: deg(heading), ...input, yaw: deg(input.yaw) };
    });
    const final = frames.at(-1);
    const rates = [command(0), command(1)];
    const radii = rates.filter(({ speed, yaw }) => Math.abs(speed) + Math.abs(yaw) > 1e-9 && Math.abs(yaw) > 1e-9)
      .map(({ speed, yaw }) => Math.abs(speed / yaw));
    return { frames, metrics: [metric("Path length", travel, "m"), metric("Final heading", final.heading, "°"),
      metric("Peak speed", Math.max(...rates.map(({ speed }) => Math.abs(speed))), "m/s"),
      radii.length ? metric("Tightest turn", Math.min(...radii), "m") : ["Tightest turn", "—"]] };
  }

  function omniWheelAngles(layout) {
    const count = Number(layout);
    const start = count === 3 ? 0 : Math.PI / 4;
    return Array.from({ length: count }, (_, index) => start + tau * index / count);
  }

  function sketchTemplate(layout, mountMm) {
    return {
      length: Math.round(mountMm * 1.4), width: Math.round(mountMm * 1.4), wheelWidth: 19,
      wheels: omniWheelAngles(layout).map((angle) => ({
        x: Math.round(mountMm * Math.cos(angle) * 1000) / 1000,
        y: Math.round(mountMm * Math.sin(angle) * 1000) / 1000,
        angle: (deg(angle) + 90) % 360,
      })),
    };
  }

  function validateSketch(sketch) {
    const inRange = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
    if (!sketch || !inRange(sketch.length, 20, 20000) || !inRange(sketch.width, 20, 20000)
        || !inRange(sketch.wheelWidth, 1, 500)
        || !Array.isArray(sketch.wheels) || ![3, 4].includes(sketch.wheels.length)) {
      throw new Error("Check the chassis size, wheel width, and wheel count. A sketch needs three or four wheels.");
    }
    const wheels = sketch.wheels.map((wheel) => {
      if (!wheel || !inRange(wheel.x, -10000, 10000) || !inRange(wheel.y, -10000, 10000)
          || !inRange(wheel.angle, -360, 360)) {
        throw new Error("Check wheel X, Y and direction. Coordinates must be within ±10,000 mm and direction within ±360°.");
      }
      return { x: wheel.x, y: wheel.y, angle: wheel.angle };
    });
    if (wheels.some((wheel, index) => wheels.slice(0, index).some((other) => distance(wheel, other) < 1))) {
      throw new Error("Separate the wheel centers before testing the sketch.");
    }
    return { length: sketch.length, width: sketch.width, wheelWidth: sketch.wheelWidth, wheels };
  }

  function omniGeometry(p) {
    if (p.layout === "custom") {
      const sketch = validateSketch(p.sketch);
      return {
        length: sketch.length / 1000, width: sketch.width / 1000,
        wheels: sketch.wheels.map(({ x, y, angle }) => ({ x: x / 1000, y: y / 1000, angle: rad(angle) })),
      };
    }
    return {
      wheels: omniWheelAngles(p.layout).map((angle) =>
        ({ x: p.mount * Math.cos(angle), y: p.mount * Math.sin(angle), angle: angle + Math.PI / 2 })),
    };
  }

  function omniDriveRows(wheels) {
    const rows = wheels.map(({ x, y, angle }) => {
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      return [dx, dy, x * dy - y * dx];
    });
    const scale = Math.max(.001, ...wheels.map(({ x, y }) => Math.hypot(x, y)));
    const normalized = rows.map(([x, y, yaw]) => [x, y, yaw / scale]);
    const count = rows.length;
    let largestDet = 0;
    // At least one set of three wheel constraints must span forward, sideways, and yaw.
    for (let skip = 0; skip < count; skip += 1) {
      const [a, b, c] = count === 3 ? normalized : normalized.filter((_, index) => index !== skip);
      const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
      largestDet = Math.max(largestDet, Math.abs(det));
      if (count === 3) break;
    }
    if (largestDet < 1e-5) throw new Error("These wheel directions cannot produce independent forward, sideways, and turning motion. Rotate or move a wheel before testing.");
    return { rows, nearSingular: largestDet < .1 };
  }

  function omni(p) {
    const geometry = omniGeometry(p);
    const { rows, nearSingular } = omniDriveRows(geometry.wheels);
    const phase = (number) => {
      const forward = p["forward" + number];
      const lateral = p["lateral" + number];
      const yaw = p["yaw" + number];
      const wheels = rows.map(([dx, dy, lever]) =>
        (dx * forward + dy * lateral + lever * rad(yaw)) / p.radius * 60 / tau);
      return { forward, lateral, yaw, wheels };
    };
    const first = phase(1);
    const second = phase(2);
    const transition = p.duration * p.switch / 100;
    const advance = (pose, input, dt) => {
      const halfTurn = rad(input.yaw) * dt / 2;
      const factor = dt * (Math.abs(halfTurn) < 1e-9 ? 1 : Math.sin(halfTurn) / halfTurn);
      const mid = rad(pose.heading) + halfTurn;
      return {
        x: pose.x + factor * (input.forward * Math.cos(mid) - input.lateral * Math.sin(mid)),
        y: pose.y + factor * (input.forward * Math.sin(mid) + input.lateral * Math.cos(mid)),
        heading: pose.heading + input.yaw * dt,
      };
    };
    const start = { x: 0, y: 0, heading: 0 };
    const boundary = advance(start, first, transition);
    const frames = timeSeries(p.duration, (t) => {
      const initialPhase = t < transition;
      const { wheels, ...input } = initialPhase ? first : second;
      const pose = initialPhase ? advance(start, first, t) : advance(boundary, second, t - transition);
      return { t, ...pose, ...input, ...Object.fromEntries(wheels.map((rpm, i) => ["wheel" + (i + 1), rpm])) };
    });
    const peakWheel = Math.max(...[...first.wheels, ...second.wheels].map(Math.abs));
    const motorRpm = peakWheel * p.ratio;
    const travel = Math.hypot(first.forward, first.lateral) * transition
      + Math.hypot(second.forward, second.lateral) * (p.duration - transition);
    const notices = [];
    if (motorRpm > p.motorLimit) notices.push("The requested motion exceeds the motor RPM limit you entered. Reduce speed or change the gear ratio.");
    if (nearSingular) notices.push("This layout is close to losing a direction of motion. Try varying the wheel angles or positions.");
    return { frames, geometry, details: { motorRpm }, metrics: [
      metric("Path length", travel, "m"), metric("Final heading", frames.at(-1).heading, "°"),
      metric("Peak wheel speed", peakWheel, "RPM"), metric("Peak motor speed", motorRpm, "RPM"),
    ], notice: notices.join(" ") };
  }

  const catalogSource = "https://docs.odriverobotics.com/v/latest/hardware/odrive-motors.html#";
  const catalog = {
    d5065: { name: "ODrive D5065 270KV", kv: 270, kt: .031, poles: 7, rMilliohm: 39, lMicrohenry: 16, freeAir: 45, peak: 85, anchor: "d5065-270kv" },
    d5312s: { name: "ODrive D5312s 330KV", kv: 330, kt: .025, poles: 7, rMilliohm: 37, lMicrohenry: 23, freeAir: 30, peak: 60, anchor: "d5312s-330kv" },
    d6374: { name: "ODrive D6374 150KV", kv: 150, kt: .055, poles: 7, rMilliohm: 39, lMicrohenry: 24, freeAir: 50, peak: 90, anchor: "d6374-150kv" },
    m8325s: { name: "ODrive M8325s 100KV", kv: 100, kt: .083, poles: 20, rMilliohm: 24, lMicrohenry: 9.9, freeAir: 40, peak: 80, anchor: "m8325s-100kv" },
  };
  for (const entry of Object.values(catalog)) entry.source = catalogSource + entry.anchor;

  function loadCatalogMotor(entry, prior) {
    const current = entry.freeAir / 10;
    const inductance = entry.lMicrohenry / 1000;
    return {
      ...prior, resistance: entry.rMilliohm / 1000, ld: inductance, lq: inductance,
      poles: entry.poles, flux: entry.kt / (1.5 * entry.poles),
      current, rpm: 150, torque: current * entry.kt / 4, bandwidth: Math.min(400, prior.pwm * 25),
    };
  }

  const presets = {
    compact: { resistance: .18, ld: .17, lq: .17, flux: .008, poles: 7, bus: 24, current: 18, rpm: 1200, torque: .95, pwm: 20, bandwidth: 700 },
    servo: { resistance: .35, ld: .65, lq: .65, flux: .024, poles: 4, bus: 48, current: 16, rpm: 1500, torque: 1.5, pwm: 20, bandwidth: 550 },
    ipm: { resistance: .14, ld: .28, lq: .55, flux: .018, poles: 5, bus: 48, current: 25, rpm: 2200, torque: 2.2, pwm: 25, bandwidth: 850 },
  };

  function motor(p) {
    const { resistance: r, flux, poles, current, rpm, torque, bus } = p;
    const ld = p.ld / 1000;
    const lq = p.lq / 1000;
    const omega = tau * rpm / 60;
    const electrical = poles * omega;
    const voltageLimit = bus / Math.sqrt(3);
    const kt = 1.5 * poles * flux;
    const requested = torque / kt;
    const iCommand = clamp(requested, -current, current);
    const vd = -electrical * lq * requested;
    const vq = r * requested + electrical * flux;
    const volts = Math.hypot(vd, vq);
    const copper = 1.5 * r * requested ** 2;
    const output = torque * omega;
    const power = output + copper;
    const bandwidth = Math.min(p.bandwidth, p.pwm * 100);
    const crossover = tau * bandwidth;
    const kpD = ld * crossover;
    const kpQ = lq * crossover;
    const ki = r * crossover;
    const dt = 1 / (p.pwm * 1000);
    const stepAt = .002;
    const end = Math.min(.5, Math.max(.025, stepAt + 8 / (bandwidth * tau)));
    const interval = Math.max(1, Math.ceil(end / dt / 550));
    let id = 0, iq = 0, integratorD = 0, integratorQ = 0;
    const frames = [];
    const ad = 1 + dt * r / ld;
    const aq = 1 + dt * r / lq;
    const bd = -dt * electrical * lq / ld;
    const bq = dt * electrical * ld / lq;
    const determinant = ad * aq - bd * bq;
    for (let i = 0; i <= Math.ceil(end / dt); i += 1) {
      const t = i * dt;
      const reference = t < stepAt ? 0 : iCommand;
      const errorD = -id;
      const errorQ = reference - iq;
      const rawD = kpD * errorD + integratorD - electrical * lq * iq;
      const rawQ = kpQ * errorQ + integratorQ + electrical * (ld * id + flux);
      const voltage = Math.hypot(rawD, rawQ);
      const scale = voltage > voltageLimit ? voltageLimit / voltage : 1;
      const appliedD = rawD * scale;
      const appliedQ = rawQ * scale;
      const actualTorque = 1.5 * poles * (flux + (ld - lq) * id) * iq;
      if (i % interval === 0 || i === Math.ceil(end / dt)) frames.push({
        t, id, iq, reference, torque: actualTorque, setTorque: kt * reference,
        voltage: voltage * scale, limit: voltageLimit,
      });
      integratorD += dt * (ki * errorD + crossover * (appliedD - rawD));
      integratorQ += dt * (ki * errorQ + crossover * (appliedQ - rawQ));
      const rhsD = id + dt * appliedD / ld;
      const rhsQ = iq + dt * (appliedQ - electrical * flux) / lq;
      id = (rhsD * aq - bd * rhsQ) / determinant;
      iq = (ad * rhsQ - bq * rhsD) / determinant;
    }
    const notices = [];
    if (Math.abs(requested) > current) notices.push("The requested torque exceeds the configured phase-current limit.");
    if (volts > voltageLimit) notices.push("The requested operating point exceeds the ideal SVPWM voltage limit.");
    if (bandwidth < p.bandwidth) notices.push("The suggested bandwidth is capped at one tenth of the PWM frequency.");
    if (power < 0) notices.push("The requested operating point returns energy to the DC bus.");
    return { frames, metrics: [
      metric("Requested Iq peak", requested, "A"), metric("Voltage headroom", (1 - volts / voltageLimit) * 100, "%", 1),
      metric("Ideal bus current", power / bus, "A"), metric("Copper loss", copper, "W"),
    ], notice: notices.join(" "), details: {
      kt, voltageLimit, volts, output, power, copper, bandwidth, kpD, kpQ, ki,
      busCurrent: power / bus, finalId: frames.at(-1).id, finalIq: frames.at(-1).iq,
    } };
  }

  function bus(p) {
    const capacitance = p.cap * 1e-6;
    const rc = p.resistance * capacitance;
    const step = p.step / 1000;
    const load = p.load;
    const initialInrush = p.supply / p.resistance;
    const steady = p.supply - p.resistance * load;
    const rise90 = -Math.log(.1) * rc;
    const end = Math.max(step * 2, step + rc * 6);
    const sample = (t) => {
      const charge = p.supply * -Math.expm1(-t / rc);
      const sag = t > step ? p.resistance * load * -Math.expm1(-(t - step) / rc) : 0;
      const voltage = charge - sag;
      return { t, voltage, source: (p.supply - voltage) / p.resistance, load: t >= step ? load : 0 };
    };
    const times = [...new Set([
      ...timeSeries(end, (t) => t), ...timeSeries(Math.min(end, rc * 6), (t) => t, 120),
      ...timeSeries(Math.min(end - step, rc * 6), (t) => step + t, 120), step * (1 - 1e-9),
    ])].sort((a, b) => a - b);
    const frames = times.map(sample);
    const notices = [];
    if (steady <= 0) notices.push("The constant-current load collapses the bus in this ideal model.");
    if (steady > 0 && steady < p.minimum) notices.push("The steady bus voltage falls below the configured minimum.");
    if (load < 0) notices.push("Regeneration drives the bus above the supply. The ideal supply can absorb reverse current.");
    if (step < rise90) notices.push("The load starts before the unloaded capacitor reaches 90% charge.");
    return { frames, metrics: [metric("Initial inrush", initialInrush, "A"), metric("Steady bus", steady, "V"),
      metric("90% charge time", rise90 * 1000, "ms"), metric("Steady series loss", load ** 2 * p.resistance, "W")],
    notice: notices.join(" "), details: { rc, end, capacitance, rise90, energy: .5 * capacitance * p.supply ** 2 } };
  }

  function spice(p, result) {
    const { end } = result.details;
    const stepTime = p.step / 1000;
    const edge = Math.min(stepTime / 1000, 1e-6);
    return [
      "* Jointspace DC-link inrush and load-step approximation",
      "Vsupply source 0 DC " + p.supply,
      "Rseries source bus " + p.resistance,
      "Cbus bus 0 " + p.cap + "u IC=0",
      "Iload bus 0 PULSE(0 " + p.load + " " + stepTime + " " + edge + " " + edge + " " + (2 * end) + " " + (4 * end) + ")",
      ".tran " + (end / 1000) + " " + end + " UIC",
      ".print tran V(bus) I(Vsupply)",
      "* Current into the supply's positive pin uses the SPICE sign convention.",
      ".end",
    ].join("\n") + "\n";
  }

  const models = {
    arm: {
      name: "Planar arm", description: "Plan a joint move or solve for an end-effector target.",
      groups: [
        group("Geometry", n("a", "Link 1 (m)", .65, .01, 20), n("b", "Link 2 (m)", .48, .01, 20)),
        group("Starting pose", n("q1", "Shoulder (°)", 25, -720, 720), n("q2", "Elbow (°)", 65, -720, 720)),
        group("Goal", choice("goal", "Goal type", "cartesian", [["cartesian", "Cartesian target"], ["joint", "Joint angles"]]),
          { ...n("x", "Target X (m)", .72, -40, 40), when: ["goal", "cartesian"] }, { ...n("y", "Target Y (m)", .52, -40, 40), when: ["goal", "cartesian"] },
          { ...choice("branch", "Elbow branch", "1", [["1", "Positive elbow"], ["-1", "Negative elbow"]]), when: ["goal", "cartesian"] },
          { ...n("end1", "Final shoulder (°)", 75, -720, 720), when: ["goal", "joint"] }, { ...n("end2", "Final elbow (°)", -35, -720, 720), when: ["goal", "joint"] }, duration),
      ],
      note: "X points right, Y points up. Angles are positive counterclockwise.",
      assumptions: "The arm moves in one plane with rigid links. A quintic joint move starts and ends at zero joint speed and acceleration. Cartesian goals use closed-form inverse kinematics and the selected elbow branch. The tip follows the resulting joint-space path. Joint limits, loads, and collision geometry are outside this model.",
      plots: plots(["Tip position", "m", ["x", "X"], ["y", "Y"]], ["Joint angles", "°", ["q1", "Shoulder"], ["q2", "Elbow"]],
        ["Joint speeds", "°/s", ["dq1", "Shoulder"], ["dq2", "Elbow"]]), run: arm,
    },
    linkage: {
      name: "Four-bar linkage", description: "Sweep the crank and check closure and transmission angle.",
      groups: [
        group("Geometry", n("g", "Ground (m)", .70, .01, 20), n("a", "Crank (m)", .25, .01, 20), n("b", "Coupler (m)", .65, .01, 20), n("c", "Rocker (m)", .48, .01, 20)),
        group("Crank motion", choice("branch", "Assembly side", "1", [["1", "Left of crank-to-ground line"], ["-1", "Right of crank-to-ground line"]]),
          n("start", "Start angle (°)", 30, -720, 720), n("sweep", "Sweep (°)", 360, -1080, 1080), duration),
      ],
      note: "The plot reports the acute transmission angle at the coupler-rocker joint.",
      assumptions: "The ground pivots lie on the X axis. The coupler-rocker joint is the selected intersection of two circles. Closure and toggle proximity are evaluated at sampled crank angles. The model does not calculate interference, forces, or bearing loads.",
      plots: plots(["Joint angles", "°", ["crank", "Crank"], ["rocker", "Rocker"]], ["Transmission angle", "°", ["transmission", "Transmission"]],
        ["Coupler pin position", "m", ["x", "X"], ["y", "Y"]]), run: linkage,
    },
    differential: {
      name: "Differential drive", description: "Design a two-phase maneuver from the left and right wheel speeds.",
      groups: [
        group("Chassis", n("track", "Track width (m)", .48, .02, 20), n("radius", "Wheel radius (m)", .09, .005, 5)),
        group("Phase 1", n("left1", "Left wheel (rad/s)", 4.2, -100, 100), n("right1", "Right wheel (rad/s)", 7.1, -100, 100)),
        group("Phase 2", n("left2", "Left wheel (rad/s)", 7.2, -100, 100), n("right2", "Right wheel (rad/s)", 5.2, -100, 100)),
        group("Timeline", n("switch", "Phase change (%)", 55, 1, 99), duration),
      ],
      note: "Use negative wheel speeds for reverse. Opposite wheel speeds turn the chassis in place.",
      assumptions: "The pose is measured at the axle midpoint. Rolling is ideal with zero lateral slip. Each phase uses constant wheel speeds and exact circular-arc integration. Motor torque, traction, and acceleration limits are outside this model.",
      source: ["WPILib differential-drive kinematics", "https://docs.wpilib.org/en/stable/docs/software/kinematics-and-odometry/differential-drive-kinematics.html"],
      plots: plots(["Position", "m", ["x", "X"], ["y", "Y"]], ["Wheel speeds", "rad/s", ["left", "Left"], ["right", "Right"]],
        ["Heading", "°", ["heading", "Heading"]], ["Yaw rate", "°/s", ["yaw", "Yaw rate"]]), run: (p) => motionVehicle(p, true),
    },
    bicycle: {
      name: "Ackermann vehicle", description: "Plan a car-like maneuver using the bicycle steering model.",
      groups: [
        group("Chassis", n("base", "Wheelbase (m)", .64, .04, 20)),
        group("Phase 1", n("speed1", "Speed (m/s)", .62, -20, 20), n("steer1", "Steering (°)", 22, -75, 75)),
        group("Phase 2", n("speed2", "Speed (m/s)", .72, -20, 20), n("steer2", "Steering (°)", -14, -75, 75)),
        group("Timeline", n("switch", "Phase change (%)", 48, 1, 99), duration),
      ],
      note: "Steering is the virtual front-wheel angle. Positive steering turns left while driving forward.",
      assumptions: "The model reports pose at the rear axle midpoint. The virtual wheels roll without slip. Speed and steering are constant within each phase. Separate inner and outer wheel angles and suspension motion are outside this model.",
      source: ["Cornell robotics kinematics notes", "https://rpal.cs.cornell.edu/foundations/kinematics.pdf#page=18"],
      plots: plots(["Position", "m", ["x", "X"], ["y", "Y"]], ["Heading and steering", "°", ["heading", "Heading"], ["steer", "Steering"]],
        ["Speed", "m/s", ["speed", "Vehicle speed"]], ["Yaw rate", "°/s", ["yaw", "Yaw rate"]]), run: (p) => motionVehicle(p, false),
    },
    omni: {
      name: "Omniwheel drive", description: "Drive forward, slide sideways, and turn using independently powered omniwheels.",
      groups: [
        group("Chassis", choice("layout", "Wheel layout", "3", [["3", "3 wheels · Kiwi drive"], ["4", "4 wheels · square X-drive"], ["custom", "Custom sketch"]]),
          { ...n("mount", "Center to wheel (m)", .18, .025, 10), hiddenWhen: ["layout", "custom"] }, n("radius", "Wheel radius (m)", .05, .01, 3),
          n("ratio", "Motor turns per wheel turn", 5, .1, 200), n("motorLimit", "Motor speed limit (RPM)", 3000, 1, 30000)),
        group("Phase 1", n("forward1", "Forward (m/s)", 0, -10, 10), n("lateral1", "Left (m/s)", .25, -10, 10),
          n("yaw1", "Turn left (°/s)", 0, -540, 540)),
        group("Phase 2", n("forward2", "Forward (m/s)", .25, -10, 10), n("lateral2", "Left (m/s)", 0, -10, 10),
          n("yaw2", "Turn left (°/s)", 25, -540, 540)),
        group("Timeline", n("switch", "Phase change (%)", 50, 1, 99), duration),
      ],
      note: "Positive commands move forward, left, or counterclockwise relative to the robot. Run the default move to see a sideways slide followed by a turn.",
      assumptions: "Preset wheel drive directions are tangent to the circle through the wheel centers. Custom sketches use the drawn wheel centers and drive directions. Positive RPM follows the arrow on each wheel. Ideal geometry excludes traction, acceleration limits, and torque. The RPM estimate alone cannot size a motor.",
      source: ["Modern Robotics omniwheel kinematics", "https://modernrobotics.northwestern.edu/nu-gm-book-resource/13-2-omnidirectional-wheeled-mobile-robots-part-1-of-2/"],
      plots: plots(["Wheel speeds", "RPM", ["wheel1", "Wheel 1"], ["wheel2", "Wheel 2"], ["wheel3", "Wheel 3"], ["wheel4", "Wheel 4"]],
        ["Position", "m", ["x", "X"], ["y", "Y"]], ["Body velocity", "m/s", ["forward", "Forward"], ["lateral", "Left"]],
        ["Heading", "°", ["heading", "Heading"]]), run: omni,
    },
    motor: {
      name: "Motor & FOC", description: "Size a three-phase motor drive and simulate its current response.",
      groups: [
        group("Motor parameters", { ...choice("library", "Library motor", "custom",
          [["custom", "Custom"], ...Object.entries(catalog).map(([key, entry]) => [key, entry.name])]), stored: true },
          n("resistance", "Phase Rs (Ω)", .18, .001, 20), n("poles", "Pole pairs", 7, 1, 50, 1),
          n("ld", "Ld (mH)", .17, .001, 100), n("lq", "Lq (mH)", .17, .001, 100), n("flux", "PM flux (Wb)", .008, .0001, 1)),
        group("Operating point", n("bus", "DC bus (V)", 24, 1, 500), n("current", "Phase peak limit (A)", 18, .1, 500),
          n("rpm", "Motor speed (RPM)", 1200, -30000, 30000), n("torque", "Torque (N·m)", .95, -500, 500)),
        group("Current controller", n("pwm", "PWM (kHz)", 20, 2, 100), n("bandwidth", "Target BW (Hz)", 700, 10, 10000)),
      ],
      note: "Use per-phase resistance and peak-current conventions. Templates are illustrative. Enter your motor’s datasheet or measured values.",
      assumptions: "The model holds shaft speed fixed and commands Id = 0 with d-q feedforward decoupling and a circular ideal SVPWM voltage limit. The suggested starting gains use Kp = L × 2π × bandwidth and Ki = Rs × 2π × bandwidth. Transient simulation uses PWM-period sampling and an averaged inverter. The phase peak limit clips the Iq reference. Validate switching, delays, thermal behavior, and hardware protection separately.",
      source: ["MathWorks PMSM d-q model", "https://www.mathworks.com/help/simscape-electrical/ref/pmsmdq0.html"],
      plots: plots(["Current response", "A", ["iq", "Iq"], ["id", "Id"], ["reference", "Iq command"]], ["Electromagnetic torque", "N·m", ["torque", "Torque"], ["setTorque", "Command"]],
        ["Voltage demand", "V", ["voltage", "Applied magnitude"], ["limit", "SVPWM limit"]]), run: motor,
    },
    bus: {
      name: "DC power circuit", description: "Estimate DC-link inrush, voltage sag, and series loss.",
      groups: [
        group("Supply and filter", n("supply", "Supply (V)", 24, 1, 500), n("resistance", "Series R (Ω)", .24, .001, 20),
          n("cap", "DC-link C (µF)", 2200, 1, 100000)),
        group("Load step", n("load", "DC load (A)", 5, -500, 500), n("step", "Load delay (ms)", 10, .001, 5000), n("minimum", "Minimum bus (V)", 18, 0, 500)),
      ],
      note: "Series R represents the effective resistance of the source path. A negative DC load represents regenerative current.",
      assumptions: "The export contains the same ideal series-R and DC-link capacitor circuit with a delayed constant-current load. The capacitor starts discharged. The ideal supply sources and sinks current. The circuit excludes ESR, switching, wiring inductance, precharge bypass, and protection devices. Peak inrush is set by the series resistance.",
      plots: plots(["DC-link voltage", "V", ["voltage", "Bus"]], ["Current", "A", ["source", "Supply"], ["load", "Load"]]), run: bus,
    },
  };

  const fields = (model) => models[model].groups.flatMap(({ fields }) => fields);
  const defaults = (model) => Object.fromEntries(fields(model).map(({ key, initial }) => [key, initial]));
  function validate(model, values) {
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("Model settings must be an object.");
    const settings = Object.fromEntries(fields(model).map((field) => {
      const value = Object.hasOwn(values, field.key) ? values[field.key] : field.initial;
      const valid = field.options ? field.options.some(([key]) => value === key)
        : Number.isFinite(value) && value >= field.min && value <= field.max && (field.step !== 1 || Number.isInteger(value));
      if (!valid) throw new Error("Check the value for " + field.label + ".");
      return [field.key, value];
    }));
    if (model === "omni" && (Object.hasOwn(values, "sketch") || settings.layout === "custom")) {
      settings.sketch = validateSketch(values.sketch);
    }
    return settings;
  }

  const api = { models, presets, catalog, defaults, validate, format, clamp, spice, loadCatalogMotor, omniWheelAngles,
    sketchTemplate, validateSketch, omniGeometry, omniDriveRows };
  if (typeof module !== "undefined") module.exports = api;
  else globalThis.JointspaceModels = api;
})();
