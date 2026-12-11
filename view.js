"use strict";

(() => {
  const { format } = globalThis.JointspaceModels;
  const colors = ["#c2fa81", "#78d8d9", "#f3ba76", "#c2a4f4"];
  const grid = "#2b3c34";
  const labels = "#afc1b4";

  function surface(canvas) {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return null;
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    const pixels = [Math.round(width * ratio), Math.round(height * ratio)];
    if (canvas.width !== pixels[0] || canvas.height !== pixels[1]) {
      canvas.width = pixels[0];
      canvas.height = pixels[1];
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.font = "12px Consolas, monospace";
    return { ctx, width, height };
  }

  function line(ctx, points, color, width = 1, dash = []) {
    ctx.beginPath();
    let connected = false;
    for (const point of points) {
      if (!point) { connected = false; continue; }
      if (connected) ctx.lineTo(...point);
      else ctx.moveTo(...point);
      connected = true;
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function circle(ctx, center, radius, fill, stroke) {
    ctx.beginPath();
    ctx.arc(...center, radius, 0, 2 * Math.PI);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
  }

  function niceStep(span, ticks = 5) {
    const tentative = span / ticks;
    const magnitude = 10 ** Math.floor(Math.log10(tentative));
    return ([1, 2, 2.5, 5, 10].find((factor) => factor * magnitude >= tentative) || 10) * magnitude;
  }

  function eachTick(start, end, step, visit) {
    const lower = Math.ceil(start / step);
    const upper = Math.floor(end / step + 1e-9);
    for (let index = lower; index <= upper; index += 1) visit(index === 0 ? 0 : index * step);
  }

  function scene(canvas, result, model, values, index) {
    const screen = surface(canvas);
    if (!screen) return;
    const { ctx, width, height } = screen;
    const { frames, target, extent } = result;
    const frame = frames[index];
    const omni = model === "omni";
    const vehicle = model === "bicycle" || model === "differential";
    const locations = frames.flatMap((item) => item.points || [item]).filter(Boolean);
    const geometry = result.geometry;
    const padding = omni ? Math.max(.1, ...geometry.wheels.map(({ x, y }) => Math.hypot(x, y) * 1.25 + values.radius),
      Math.hypot(geometry.length || 0, geometry.width || 0) / 2)
      : vehicle ? Math.max(values.base || values.track, .1) * .8 : extent * .12;
    const xMin = Math.min(0, ...locations.map(({ x }) => x), target?.x ?? 0) - padding;
    const xMax = Math.max(0, ...locations.map(({ x }) => x), target?.x ?? 0) + padding;
    const yMin = Math.min(0, ...locations.map(({ y }) => y), target?.y ?? 0) - padding;
    const yMax = Math.max(0, ...locations.map(({ y }) => y), target?.y ?? 0) + padding;
    const scale = Math.min((width - 55) / (xMax - xMin), (height - 55) / (yMax - yMin));
    const centerX = (xMin + xMax) / 2;
    const centerY = (yMin + yMax) / 2;
    const map = (p) => [width / 2 + (p.x - centerX) * scale, height / 2 - (p.y - centerY) * scale];
    const step = niceStep(70 / scale, 1);
    ctx.fillStyle = labels;
    ctx.textAlign = "left";
    eachTick(centerX - width / (2 * scale), centerX + width / (2 * scale), step, (x) => {
      const [px] = map({ x, y: 0 });
      line(ctx, [[px, 0], [px, height]], x === 0 ? "#516556" : grid);
      if (px > 28 && px < width - 28) ctx.fillText(format(x, 3), px + 4, height - 8);
    });
    eachTick(centerY - height / (2 * scale), centerY + height / (2 * scale), step, (y) => {
      const [, py] = map({ x: 0, y });
      line(ctx, [[0, py], [width, py]], y === 0 ? "#516556" : grid);
      if (py > 18 && py < height - 18) ctx.fillText(format(y, 3), 6, py - 4);
    });
    line(ctx, frames.map((item) => item.x === null ? null : map(item)), "#55794c", 1.5, [4, 5]);
    line(ctx, frames.slice(0, index + 1).map((item) => item.x === null ? null : map(item)), colors[0], 2);
    if (target) {
      const [x, y] = map(target);
      circle(ctx, [x, y], 10, "#172922", colors[1]);
      line(ctx, [[x - 4, y], [x + 4, y]], colors[1]);
      line(ctx, [[x, y - 4], [x, y + 4]], colors[1]);
    }
    if (omni) {
      const heading = frame.heading * Math.PI / 180;
      const bodyToWorld = ({ x, y }) => ({
        x: frame.x + x * Math.cos(heading) - y * Math.sin(heading),
        y: frame.y + x * Math.sin(heading) + y * Math.cos(heading),
      });
      const center = map(frame);
      const body = geometry.length
        ? [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]].map(([x, y]) => ({ x: x * geometry.length, y: y * geometry.width }))
        : geometry.wheels.map(({ x, y }) => ({ x: x * .86, y: y * .86 }));
      const chassis = body.map((corner) => map(bodyToWorld(corner)));
      ctx.beginPath();
      ctx.moveTo(...chassis[0]);
      chassis.slice(1).forEach((corner) => ctx.lineTo(...corner));
      ctx.closePath();
      ctx.fillStyle = "#283f28";
      ctx.fill();
      line(ctx, [...chassis, chassis[0]], colors[0], 2);
      line(ctx, [center, map(bodyToWorld({ x: geometry.length ? geometry.length * .35 : values.mount * .67, y: 0 }))], colors[0], 2);
      circle(ctx, center, 4, colors[0]);
      geometry.wheels.forEach((wheel, i) => {
        const [x, y] = map(bodyToWorld(wheel));
        const angle = wheel.angle + heading;
        const size = Math.max(7, Math.min(20, scale * values.radius));
        const tangent = [Math.cos(angle), -Math.sin(angle)];
        const start = [x - tangent[0] * size, y - tangent[1] * size];
        const end = [x + tangent[0] * size, y + tangent[1] * size];
        line(ctx, [start, end], colors[i], 5);
        circle(ctx, end, 3, "#eef4ed");
        const radial = Math.max(Math.hypot(x - center[0], y - center[1]), 1);
        const labelX = x + (x - center[0]) * 16 / radial;
        const labelY = y + (y - center[1]) * 16 / radial;
        ctx.textAlign = "center";
        ctx.fillStyle = colors[i];
        ctx.fillText("W" + (i + 1), labelX, labelY + 4);
      });
      return;
    }
    if (vehicle) {
      const theta = frame.heading * Math.PI / 180;
      const body = values.base || values.track;
      const widthM = values.track || body * .65;
      const offset = (forward, lateral) => map({
        x: frame.x + forward * Math.cos(theta) - lateral * Math.sin(theta),
        y: frame.y + forward * Math.sin(theta) + lateral * Math.cos(theta),
      });
      const front = values.base || body * .55;
      const rear = values.base ? -body * .18 : -body * .45;
      const outline = [offset(rear, -widthM / 2), offset(front, -widthM / 2), offset(front, widthM / 2), offset(rear, widthM / 2)];
      ctx.beginPath();
      ctx.moveTo(...outline[0]);
      outline.slice(1).forEach((corner) => ctx.lineTo(...corner));
      ctx.closePath();
      ctx.fillStyle = "#283f28";
      ctx.fill();
      line(ctx, [...outline, outline[0]], colors[0], 2);
      line(ctx, [offset(0, 0), offset(front, 0)], colors[0], 2);
      circle(ctx, offset(0, 0), 4, colors[1]);
      if (values.base) {
        const steering = theta + frame.steer * Math.PI / 180;
        const [x, y] = offset(values.base, 0);
        const dx = Math.cos(steering) * body * scale * .17;
        const dy = -Math.sin(steering) * body * scale * .17;
        line(ctx, [[x - dx, y - dy], [x + dx, y + dy]], colors[1], 4);
      }
      return;
    }
    const joints = frame.points.map((item) => item ? map(item) : null);
    if (model === "linkage") {
      line(ctx, [joints[0], joints[3]], "#7b9582", 4);
      line(ctx, joints.slice(1, 3), colors[1], 5);
      line(ctx, joints.slice(2, 4), colors[2], 5);
    } else {
      line(ctx, joints.slice(1, 3), colors[1], 7);
    }
    line(ctx, joints.slice(0, 2), colors[0], 7);
    joints.filter(Boolean).forEach((joint, i) => circle(ctx, joint, i === 0 ? 8 : 6, "#171f1a", i === 0 ? colors[0] : "#e8f5eb"));
  }

  function plot(canvas, spec, frames, cursor, milliseconds) {
    const screen = surface(canvas);
    if (!screen) return;
    const { ctx, width, height } = screen;
    const values = spec.series.flatMap(([key]) => frames.map((frame) => frame[key])).filter(Number.isFinite);
    const min = Math.min(0, ...values);
    const max = Math.max(0, ...values);
    const scaleY = niceStep(max - min || 1);
    const low = Math.floor(min / scaleY) * scaleY;
    const high = Math.max(low + scaleY, Math.ceil(max / scaleY) * scaleY);
    const multiplier = milliseconds ? 1000 : 1;
    const endTime = frames.at(-1).t * multiplier;
    const left = Math.max(57, ctx.measureText(format(high, 3)).width + 20, ctx.measureText(format(low, 3)).width + 20);
    const right = width - 26;
    const bottom = height - 36;
    const top = 24;
    const x = (t) => left + t / endTime * (right - left);
    const y = (v) => bottom - (v - low) * (bottom - top) / (high - low);
    ctx.fillStyle = labels;
    ctx.textAlign = "right";
    eachTick(low, high, scaleY, (value) => {
      const py = y(value);
      line(ctx, [[left, py], [right, py]], value === 0 ? "#597260" : grid);
      ctx.fillText(format(value, 3), left - 9, py + 4);
    });
    ctx.textAlign = "center";
    eachTick(0, endTime, niceStep(endTime, width < 420 ? 4 : 6), (time) => {
      const px = x(time);
      line(ctx, [[px, top], [px, bottom]], grid);
      ctx.fillText(format(time, 3), px, bottom + 17);
    });
    ctx.textAlign = "left";
    ctx.fillText(spec.unit, 10, 16);
    ctx.textAlign = "right";
    ctx.fillText(milliseconds ? "ms" : "s", width - 7, bottom + 31);
    spec.series.forEach(([key], series) => {
      line(ctx, frames.map((frame) => Number.isFinite(frame[key]) ? [x(frame.t * multiplier), y(frame[key])] : null),
        colors[series], 1.9, series === 2 ? [5, 4] : []);
    });
    if (cursor !== null) {
      const px = x(frames[cursor].t * multiplier);
      line(ctx, [[px, top], [px, bottom]], "#d6e5d9", 1, [4, 4]);
      spec.series.forEach(([key], series) => {
        const value = frames[cursor][key];
        if (Number.isFinite(value)) circle(ctx, [px, y(value)], 3, colors[series]);
      });
    }
  }

  function circuit(canvas) {
    const screen = surface(canvas);
    if (!screen) return;
    const { ctx, width, height } = screen;
    const left = width * .12;
    const right = width * .88;
    const bus = width * .62;
    const top = 31;
    const bottom = height - 31;
    const center = (top + bottom) / 2;
    const resistorStart = width * .24;
    const resistorEnd = width * .48;
    const wire = "#93aa9a";
    const accent = colors[0];
    line(ctx, [[left, center - 15], [left, top], [resistorStart, top]], wire, 1.5);
    const zigzag = Array.from({ length: 9 }, (_, i) => [
      resistorStart + i / 8 * (resistorEnd - resistorStart), top + (i === 0 || i === 8 ? 0 : i % 2 ? -6 : 6),
    ]);
    line(ctx, zigzag, accent, 1.8);
    line(ctx, [[resistorEnd, top], [right, top], [right, center - 15]], wire, 1.5);
    line(ctx, [[left, center + 15], [left, bottom], [right, bottom], [right, center + 15]], wire, 1.5);
    line(ctx, [[bus, top], [bus, center - 4]], wire, 1.5);
    line(ctx, [[bus, center + 4], [bus, bottom]], wire, 1.5);
    line(ctx, [[bus - 13, center - 4], [bus + 13, center - 4]], accent, 1.8);
    line(ctx, [[bus - 13, center + 4], [bus + 13, center + 4]], accent, 1.8);
    circle(ctx, [left, center], 15, null, accent);
    circle(ctx, [right, center], 15, null, accent);
    circle(ctx, [bus, top], 3, accent);
    circle(ctx, [bus, bottom], 3, accent);
    line(ctx, [[right, center - 7], [right, center + 7]], accent, 1.5);
    line(ctx, [[right - 4, center + 3], [right, center + 7], [right + 4, center + 3]], accent, 1.5);
    line(ctx, [[left - 3, center - 5], [left + 3, center - 5]], accent);
    line(ctx, [[left, center - 8], [left, center - 2]], accent);
    line(ctx, [[left - 3, center + 6], [left + 3, center + 6]], accent);
    ctx.fillStyle = labels;
    ctx.textAlign = "center";
    ctx.fillText("Rseries", (resistorStart + resistorEnd) / 2, top - 13);
    ctx.fillText("Vsupply", left, bottom + 20);
    ctx.fillText("Cbus", bus, bottom + 20);
    ctx.fillText("Iload", right, bottom + 20);
    ctx.fillText("DC bus", bus, top - 13);
  }

  globalThis.JointspaceView = { scene, plot, circuit, colors };
})();
