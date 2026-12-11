"use strict";

(() => {
  const { sketchTemplate, omniGeometry, omniDriveRows, validateSketch, clamp } = globalThis.JointspaceModels;
  const get = (id) => document.getElementById(id);
  const dialog = get("sketch-dialog");
  const form = get("sketch-form");
  const canvas = get("sketch-canvas");
  const chooser = get("sketch-wheel");
  const feedback = get("sketch-feedback");
  const colors = globalThis.JointspaceView.colors;
  const toRad = Math.PI / 180;
  const dimensions = [["length", get("sketch-length")], ["width", get("sketch-width")], ["wheelWidth", get("sketch-wheel-width")]];
  const coordinates = [["x", get("wheel-x")], ["y", get("wheel-y")], ["angle", get("wheel-angle")]];
  let draft, wheelRadius, active, onTest, projection, drag;

  function refreshFields() {
    chooser.replaceChildren(...draft.wheels.map((_, index) => new Option("Wheel " + (index + 1), String(index))));
    chooser.value = active;
    dimensions.forEach(([key, input]) => { input.value = draft[key]; });
    coordinates.forEach(([key, input]) => { input.value = draft.wheels[active][key]; });
    get("add-wheel").disabled = draft.wheels.length === 4;
    get("remove-wheel").disabled = draft.wheels.length === 3;
  }

  function showStatus() {
    try {
      const geometry = omniGeometry({ layout: "custom", sketch: draft });
      const { nearSingular } = omniDriveRows(geometry.wheels);
      feedback.textContent = nearSingular ? "This layout is close to losing a direction of motion."
        : draft.wheels.length + " wheels ready to test · wheel diameter " + wheelRadius * 2 + " mm";
    } catch (error) { feedback.textContent = error.message; }
  }

  function paint() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!dialog.open || !width || !height) return;
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const margin = Math.max(wheelRadius, draft.wheelWidth / 2) + 14;
    const reach = (axis, dimension) => Math.max(dimension / 2, ...draft.wheels.map((wheel) => Math.abs(wheel[axis]))) + margin;
    const fitted = Math.min((width - 30) / (2 * reach("x", draft.length)), (height - 30) / (2 * reach("y", draft.width)));
    projection = drag ? drag.projection : { cx: width / 2, cy: height / 2, scale: fitted };
    const { cx, cy, scale } = projection;
    const targetGrid = 42 / scale;
    const magnitude = 10 ** Math.floor(Math.log10(targetGrid));
    const grid = [1, 2, 5, 10].map((factor) => factor * magnitude).find((step) => step >= targetGrid);
    const gridPixels = grid * scale;
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#293a31";
    ctx.beginPath();
    for (let x = cx % gridPixels; x < width; x += gridPixels) { ctx.moveTo(x, 0); ctx.lineTo(x, height); }
    for (let y = cy % gridPixels; y < height; y += gridPixels) { ctx.moveTo(0, y); ctx.lineTo(width, y); }
    ctx.stroke();
    ctx.fillStyle = "#20342a";
    ctx.strokeStyle = "#658170";
    ctx.fillRect(cx - draft.length * scale / 2, cy - draft.width * scale / 2, draft.length * scale, draft.width * scale);
    ctx.strokeRect(cx - draft.length * scale / 2, cy - draft.width * scale / 2, draft.length * scale, draft.width * scale);
    ctx.strokeStyle = "#789385";
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(0, cy); ctx.lineTo(width, cy);
    ctx.moveTo(cx, 0); ctx.lineTo(cx, height);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = "12px system-ui";
    ctx.fillStyle = "#becbc3";
    ctx.fillText("+X", width - 26, cy - 6);
    ctx.fillText("+Y", cx + 6, 15);
    ctx.fillText(grid + " mm grid", 9, height - 10);
    draft.wheels.forEach((wheel, index) => {
      const x = cx + wheel.x * scale;
      const y = cy - wheel.y * scale;
      const span = Math.max(11, wheelRadius * scale);
      const halfWidth = Math.max(5, draft.wheelWidth * scale / 2);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-wheel.angle * toRad);
      ctx.fillStyle = index === active ? "#314b39" : "#151f19";
      ctx.strokeStyle = colors[index];
      ctx.lineWidth = index === active ? 2.5 : 1.5;
      ctx.fillRect(-span, -halfWidth, 2 * span, 2 * halfWidth);
      ctx.strokeRect(-span, -halfWidth, 2 * span, 2 * halfWidth);
      ctx.beginPath();
      ctx.moveTo(-span * .56, 0); ctx.lineTo(span * .66, 0);
      ctx.lineTo(span * .66 - 5, -4); ctx.moveTo(span * .66, 0); ctx.lineTo(span * .66 - 5, 4);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = colors[index];
      ctx.fillText("W" + (index + 1), x + 8, y - Math.min(halfWidth + 8, 20));
    });
  }

  function refresh() {
    refreshFields();
    paint();
    showStatus();
  }

  function open(values, apply) {
    wheelRadius = Math.round(values.radius * 1e6) / 1000;
    const layout = values.layout === "4" ? "4" : "3";
    draft = values.layout === "custom" ? validateSketch(values.sketch) : sketchTemplate(layout, values.mount * 1000);
    active = 0;
    onTest = apply;
    drag = null;
    get("sketch-template").value = "";
    dialog.showModal();
    refresh();
  }

  get("close-sketch").addEventListener("click", () => dialog.close());
  get("sketch-template").addEventListener("change", (event) => {
    if (!event.target.value) return;
    draft = sketchTemplate(event.target.value, 90);
    active = 0;
    event.target.value = "";
    refresh();
  });
  chooser.addEventListener("change", () => { active = Number(chooser.value); refresh(); });
  [...dimensions, ...coordinates].forEach(([key, input]) => {
    input.addEventListener("input", () => {
      if (!input.validity.valid) return;
      const destination = dimensions.some(([name]) => name === key) ? draft : draft.wheels[active];
      destination[key] = input.valueAsNumber;
      paint();
      showStatus();
    });
  });
  get("tangent-wheel").addEventListener("click", () => {
    const wheel = draft.wheels[active];
    wheel.angle = Math.round((Math.atan2(wheel.y, wheel.x) / toRad + 90) * 10) / 10;
    refresh();
  });
  get("add-wheel").addEventListener("click", () => {
    const radius = Math.min(10000, Math.max(draft.length / 2, draft.width / 2, 40));
    const candidates = Array.from({ length: 8 }, (_, index) => {
      const angle = index * 45;
      return { x: Math.round(radius * Math.cos(angle * toRad)), y: Math.round(radius * Math.sin(angle * toRad)), angle: (angle + 90) % 360 };
    });
    const gap = ({ x, y }) => Math.min(...draft.wheels.map((wheel) => Math.hypot(x - wheel.x, y - wheel.y)));
    const next = candidates.reduce((best, item) => gap(item) > gap(best) ? item : best);
    active = draft.wheels.push(next) - 1;
    refresh();
  });
  get("remove-wheel").addEventListener("click", () => {
    draft.wheels.splice(active, 1);
    active = Math.min(active, draft.wheels.length - 1);
    refresh();
  });
  const canvasPoint = (event) => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || drag || !projection) return;
    const { x, y } = canvasPoint(event);
    const { cx, cy, scale } = projection;
    const hit = draft.wheels.map((wheel, index) => {
      const dx = x - (cx + wheel.x * scale);
      const dy = -(y - (cy - wheel.y * scale));
      const angle = wheel.angle * toRad;
      const along = dx * Math.cos(angle) + dy * Math.sin(angle);
      const across = -dx * Math.sin(angle) + dy * Math.cos(angle);
      return Math.abs(along) <= Math.max(14, wheelRadius * scale + 4)
        && Math.abs(across) <= Math.max(12, draft.wheelWidth * scale / 2 + 4)
        ? { index, distance: Math.hypot(dx, dy) } : null;
    }).filter(Boolean).sort((a, b) => a.distance - b.distance)[0];
    if (!hit) return;
    active = hit.index;
    const wheel = draft.wheels[active];
    drag = { pointer: event.pointerId, projection, x, y, startX: wheel.x, startY: wheel.y };
    canvas.setPointerCapture(event.pointerId);
    refresh();
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerId !== drag?.pointer) return;
    const { x, y } = canvasPoint(event);
    const wheel = draft.wheels[active];
    wheel.x = clamp(drag.startX + Math.round((x - drag.x) / drag.projection.scale), -10000, 10000);
    wheel.y = clamp(drag.startY - Math.round((y - drag.y) / drag.projection.scale), -10000, 10000);
    coordinates[0][1].value = wheel.x;
    coordinates[1][1].value = wheel.y;
    paint();
    showStatus();
  });
  canvas.addEventListener("lostpointercapture", () => {
    drag = null;
    paint();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const sketch = validateSketch(draft);
      omniDriveRows(omniGeometry({ layout: "custom", sketch }).wheels);
      onTest(sketch);
      dialog.close();
    } catch (error) { feedback.textContent = error.message; }
  });
  new ResizeObserver(paint).observe(canvas);
  globalThis.JointspaceSketch = { open };
})();
