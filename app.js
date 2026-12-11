"use strict";

(() => {
  const { models, presets, catalog, defaults, validate, format, spice, loadCatalogMotor } = globalThis.JointspaceModels;
  const view = globalThis.JointspaceView;
  const get = (id) => document.getElementById(id);
  const form = get("settings");
  const toggles = [...document.querySelectorAll("[data-mode]")];
  const vehicleModes = ["arm", "linkage", "differential", "bicycle", "omni"];
  const storageKey = "jointspace:v1";
  let project = { version: 1, motion: "arm", mode: "motion", values: {} };
  let result, index = 0, playing = false, animationId, startedAt;
  let dirty = false;

  function node(tag, content, className) {
    const element = document.createElement(tag);
    if (content !== undefined) element.textContent = content;
    if (className) element.className = className;
    return element;
  }

  function readProject(raw) {
    if (!raw || raw.version !== 1 || !vehicleModes.includes(raw.motion)
      || !["motion", "motor", "bus"].includes(raw.mode) || !raw.values
      || typeof raw.values !== "object" || Array.isArray(raw.values)) {
      throw new Error("Choose a Jointspace version 1 project JSON.");
    }
    const values = {};
    for (const key of Object.keys(models)) {
      if (Object.hasOwn(raw.values, key)) values[key] = validate(key, raw.values[key]);
    }
    return { version: 1, motion: raw.motion, mode: raw.mode, values };
  }

  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) project = readProject(JSON.parse(saved));
  } catch {
    // Local storage is optional, including when opening the app as a local file.
  }

  const activeKey = () => project.mode === "motion" ? project.motion : project.mode;
  const valuesFor = (key) => project.values[key] || defaults(key);
  const configuration = () => models[activeKey()];

  function remember() {
    try { localStorage.setItem(storageKey, JSON.stringify(project)); } catch { /* Optional storage. */ }
  }

  function select(options, value) {
    const control = node("select");
    options.forEach(([key, label]) => {
      const option = node("option", label);
      option.value = key;
      control.append(option);
    });
    control.value = value;
    return control;
  }

  function selector(label, options, initial, onChange) {
    const caption = node("label", label);
    const control = select(options, initial);
    caption.className = "field-title";
    caption.htmlFor = "active-selector";
    control.id = caption.htmlFor;
    control.addEventListener("change", () => onChange(control.value));
    get("selector").replaceChildren(caption, control);
  }

  function notice(text) {
    get("notice").textContent = text;
    get("notice").hidden = !text;
  }

  function showSettings() {
    const key = activeKey();
    const config = configuration();
    const values = valuesFor(key);
    get("selector").replaceChildren();
    if (project.mode === "motion") selector("Model", vehicleModes.map((name) => [name, models[name].name]), key, (next) => {
      project.motion = next;
      loadWorkspace();
    });
    if (key === "motor") {
      const options = [["custom", "Custom motor"], ...Object.entries(catalog).map(([id, entry]) => [id, entry.name]),
        ["compact", "Example · compact outrunner"], ["servo", "Example · PMSM servo"], ["ipm", "Example · salient PMSM"]];
      selector("Motor library", options, values.library, (next) => {
        try {
          const prior = readValues(key);
          project.values.motor = Object.hasOwn(catalog, next)
            ? { ...loadCatalogMotor(catalog[next], prior), library: next }
            : { ...(presets[next] || prior), library: "custom" };
          showSettings();
          calculate();
          get("active-selector").value = next;
          get("active-selector").focus();
        } catch (error) {
          get("active-selector").value = values.library;
          notice(error.message);
        }
      });
      const entry = catalog[values.library];
      if (entry) {
        const summary = node("div", undefined, "catalog-card");
        const link = node("a", "Manufacturer specs");
        link.href = entry.source;
        link.target = "_blank";
        link.rel = "noopener";
        summary.append(node("strong", entry.name),
          node("p", entry.kv + " RPM/V · " + entry.kt + " N·m/A peak · " + entry.poles + " pole pairs"),
          node("p", entry.rMilliohm + " mΩ and " + entry.lMicrohenry + " µH phase-neutral"),
          node("p", entry.freeAir + " A continuous in free air · " + entry.peak + " A for 3 s"), link,
          node("p", "The model uses Ld = Lq and derives flux from the published torque constant. The input fields below are editable."));
        get("selector").append(summary);
      }
      if (project.values.omni) {
        const useSpeed = node("button", "Use peak omni motor RPM");
        useSpeed.type = "button";
        useSpeed.addEventListener("click", () => {
          try {
            const motorValues = readValues(key);
            const rpm = models.omni.run(project.values.omni).details.motorRpm;
            project.values.motor = validate(key, { ...motorValues, rpm: Math.round(rpm * 100) / 100 });
            showSettings();
            calculate();
            notice(["Peak speed transferred from the last omniwheel simulation. Enter the torque for your load separately.", result?.notice].filter(Boolean).join(" "));
            get("run").focus();
          } catch (error) { notice(error.message); }
        });
        get("selector").append(useSpeed);
      }
    }
    if (key === "bus") {
      const useMotor = node("button", "Use motor operating point");
      useMotor.type = "button";
      useMotor.addEventListener("click", () => {
        const motorInput = valuesFor("motor");
        const { busCurrent } = models.motor.run(motorInput).details;
        if (Math.abs(busCurrent) > 500) {
          notice("The requested operating point exceeds the power circuit’s ±500 A input range.");
          return;
        }
        project.values.bus = { ...valuesFor("bus"), supply: motorInput.bus, load: Math.round(busCurrent * 1e4) / 1e4 };
        showSettings();
        calculate();
        notice(["Load transferred from the requested motor operating point. Check current and voltage limits in Motor & FOC.", result?.notice].filter(Boolean).join(" "));
        get("run").focus();
      });
      get("selector").append(useMotor);
    }
    const fieldsets = config.groups.map(({ label, fields }) => {
      const fieldset = node("fieldset");
      const row = node("div", undefined, "fields");
      fieldset.append(node("legend", label), row);
      fields.filter((field) => !field.stored).forEach((field) => {
        const caption = node("label", field.label, field.options ? "wide" : "");
        let input;
        if (field.options) {
          const options = field.key === "layout" && !values.sketch
            ? field.options.filter(([value]) => value !== "custom") : field.options;
          input = select(options, values[field.key]);
        }
        else {
          input = node("input");
          input.type = "number";
          input.required = true;
          input.min = field.min;
          input.max = field.max;
          input.step = field.step;
          input.value = values[field.key];
        }
        input.name = field.key;
        caption.append(input);
        row.append(caption);
      });
      return fieldset;
    });
    get("fields").replaceChildren(...fieldsets);
    get("setup-note").textContent = config.note;
    syncConditionalFields();
  }

  function syncConditionalFields() {
    configuration().groups.flatMap(({ fields }) => fields).filter((field) => field.when || field.hiddenWhen)
      .forEach(({ key, when, hiddenWhen }) => {
      const input = form.elements.namedItem(key);
      const [control, value] = when || hiddenWhen;
      const match = form.elements.namedItem(control).value === value;
      const shown = when ? match : !match;
      input.disabled = !shown;
      input.closest("label").hidden = !shown;
    });
  }

  function readValues(key) {
    const values = { ...valuesFor(key) };
    for (const input of get("fields").querySelectorAll("input, select")) {
      if (!input.disabled) values[input.name] = input.type === "number" ? input.valueAsNumber : input.value;
    }
    return validate(key, values);
  }

  function loadWorkspace() {
    const config = configuration();
    toggles.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.mode === project.mode)));
    get("title").textContent = config.name;
    get("description").textContent = config.description;
    const options = config.plots.map(({ label }, index) => [String(index), label]);
    get("plot-choice").replaceChildren(...select(options, "0").children);
    get("plot-choice").value = "0";
    get("spice").hidden = activeKey() !== "bus";
    get("open-sketch").hidden = activeKey() !== "omni";
    get("model-notes").replaceChildren(node("p", config.assumptions));
    const guide = get("omni-guide");
    guide.hidden = activeKey() !== "omni";
    if (config.source) {
      const link = node("a", config.source[0]);
      link.href = config.source[1];
      link.target = "_blank";
      link.rel = "noopener";
      const reference = node("p");
      reference.append(link);
      get("model-notes").append(reference);
    }
    showSettings();
    calculate();
  }

  function metricCards(values) {
    get("metrics").replaceChildren(...values.map(([label, value]) => {
      const card = node("div", undefined, "metric");
      card.append(node("span", label), node("strong", value));
      return card;
    }));
  }

  function drawCircuit(key) {
    const destination = get("circuit");
    const values = result.inputs;
    const details = result.details;
    const wrap = node("div", undefined, "diagram");
    const blocks = node("div", undefined, "blocks");
    const components = key === "bus"
      ? [format(values.supply) + " V source", format(values.resistance, 4) + " Ω series R", "DC bus", format(values.load, 3) + " A step load"]
      : [format(values.bus) + " V DC bus", "3-phase inverter", "PMSM", "Current & rotor feedback"];
    components.forEach((component, i) => {
      if (i) blocks.append(node("span", "→", "wire"));
      blocks.append(node("span", component, "block"));
    });
    wrap.append(blocks);
    if (key === "bus") {
      const diagram = node("canvas");
      diagram.id = "power-schematic";
      diagram.setAttribute("role", "img");
      diagram.setAttribute("aria-label", "DC-link schematic with a series resistor, shunt capacitor, and current load");
      wrap.append(diagram,
        node("p", format(values.cap) + " µF connects from the DC bus to ground. The load step begins at " + format(values.step, 3) + " ms."),
        node("p", "Capacitor energy at supply voltage " + format(details.energy, 4) + " J. RC time constant " + format(details.rc * 1000, 4) + " ms."));
    } else {
      wrap.append(node("p", "Recommended starting gains at " + format(details.bandwidth) + " Hz. Kp d-axis " + format(details.kpD, 4)
        + " V/A · Kp q-axis " + format(details.kpQ, 4) + " V/A · Ki both axes " + format(details.ki, 3) + " V/(A·s)."),
      node("p", "Torque constant " + format(details.kt, 4) + " N·m/A peak · Requested voltage " + format(details.volts) + " V / " + format(details.voltageLimit) + " V limit."),
      node("p", "Requested shaft power " + format(details.output) + " W · Estimated DC input " + format(details.power) + " W."));
      if (Object.hasOwn(catalog, values.library)) {
        wrap.append(node("p", "Start in current control with Id = 0 A and rotor-position feedback. The library starts with a phase-peak ceiling of 10% of the published free-air rating and a 150 RPM simulation point. Check your controller’s current convention, hardware limits, and calibration procedure before running a motor."));
      }
    }
    destination.replaceChildren(wrap);
  }

  function stop() {
    playing = false;
    cancelAnimationFrame(animationId);
    get("play").textContent = "▶ Play";
    get("play").setAttribute("aria-label", "Play simulation");
  }

  function calculate() {
    stop();
    index = 0;
    const key = activeKey();
    try {
      const values = readValues(key);
      project.values[key] = values;
      remember();
      result = { ...models[key].run(values), inputs: values };
    } catch (error) {
      result = null;
      notice(error.message);
    }
    if (key === "omni") get("open-sketch").textContent = valuesFor(key).layout === "custom" ? "Edit sketch" : "Create sketch";
    dirty = false;
    get("run").textContent = "Run simulation";
    const motion = project.mode === "motion";
    get("view-heading").textContent = motion ? "Motion preview" : key === "motor" ? "Drive sizing" : "Circuit topology";
    get("view-units").textContent = motion ? "Top view · meters" : key === "motor" ? "Averaged inverter" : "DC link";
    get("view-panel").hidden = !result;
    get("scene").hidden = !motion;
    get("circuit").hidden = motion;
    get("transport").hidden = !motion;
    get("csv").disabled = !result;
    get("spice").disabled = !result;
    get("metrics").hidden = !result;
    get("plot-heading").closest("section").hidden = !result;
    if (!result) return;
    metricCards(result.metrics);
    notice(result.notice);
    get("scrub").max = result.frames.length - 1;
    if (!motion) drawCircuit(key);
    draw();
  }

  function draw() {
    if (!result) return;
    const motion = project.mode === "motion";
    const selectedPlot = configuration().plots[Number(get("plot-choice").value) || 0];
    const plot = { ...selectedPlot, series: selectedPlot.series.filter(([key]) => Object.hasOwn(result.frames[0], key)) };
    if (motion) {
      get("scrub").value = index;
      get("time").textContent = result.frames[index].t.toFixed(2) + " s";
      get("scrub").setAttribute("aria-valuetext", get("time").textContent);
      view.scene(get("scene"), result, activeKey(), result.inputs, index);
    }
    if (activeKey() === "bus") view.circuit(get("power-schematic"));
    view.plot(get("plot"), plot, result.frames, motion ? index : null, !motion);
    const legend = get("legend");
    legend.replaceChildren(...plot.series.map(([field, label], i) => {
      const entry = node("span");
      const swatch = node("i", undefined, "swatch");
      swatch.style.backgroundColor = view.colors[i];
      const value = motion ? result.frames[index][field] : null;
      entry.append(swatch, document.createTextNode(label + (motion ? "  " + format(value, 3) : "")));
      return entry;
    }));
  }

  function tick(now) {
    if (!startedAt) startedAt = now - result.frames[index].t * 1000;
    const elapsed = (now - startedAt) / 1000;
    const last = result.frames.length - 1;
    index = Math.min(last, Math.floor(elapsed / result.frames[last].t * last));
    draw();
    if (index === last) stop();
    else animationId = requestAnimationFrame(tick);
  }

  function download(name, text, mime) {
    const address = URL.createObjectURL(new Blob([text], { type: mime }));
    const link = node("a");
    link.href = address;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(address), 1000);
  }

  form.addEventListener("submit", (event) => { event.preventDefault(); calculate(); });
  form.addEventListener("input", (event) => {
    if (!get("fields").contains(event.target)) return;
    if (["goal", "layout"].includes(event.target.name)) syncConditionalFields();
    dirty = true;
    get("run").textContent = "Apply & run";
    notice(result ? "Settings changed. Plots and exports use the last simulation until you run again." : "Run the simulation to check the revised settings.");
  });
  toggles.forEach((button) => button.addEventListener("click", () => {
    if (project.mode === button.dataset.mode) return;
    project.mode = button.dataset.mode;
    loadWorkspace();
  }));
  get("open-sketch").addEventListener("click", () => {
    if (!form.reportValidity()) return;
    try {
      const initial = readValues("omni");
      globalThis.JointspaceSketch.open(initial, (sketch) => {
        project.values.omni = { ...initial, layout: "custom", sketch };
        loadWorkspace();
      });
    } catch (error) { notice(error.message); }
  });
  get("reset").addEventListener("click", () => {
    project.values[activeKey()] = defaults(activeKey());
    loadWorkspace();
  });
  get("play").addEventListener("click", () => {
    if (playing) { stop(); return; }
    if (!result) return;
    if (index === result.frames.length - 1) index = 0;
    playing = true;
    startedAt = null;
    get("play").textContent = "Ⅱ Pause";
    get("play").setAttribute("aria-label", "Pause simulation");
    animationId = requestAnimationFrame(tick);
  });
  get("scrub").addEventListener("input", () => { stop(); index = Number(get("scrub").value); draw(); });
  get("plot-choice").addEventListener("change", draw);
  get("csv").addEventListener("click", () => {
    if (!result) return;
    const keys = Object.keys(result.frames[0]).filter((key) => key !== "points");
    const units = { t: "s", x: "m", y: "m", q1: "deg", q2: "deg", dq1: "deg_s", dq2: "deg_s", crank: "deg",
      rocker: "deg", transmission: "deg", heading: "deg", steer: "deg", left: "rad_s", right: "rad_s", speed: "m_s",
      yaw: "deg_s", id: "A", iq: "A", reference: "A", torque: "Nm", setTorque: "Nm", voltage: "V", limit: "V",
      source: "A", load: "A", forward: "m_s", lateral: "m_s", wheel1: "rpm", wheel2: "rpm", wheel3: "rpm", wheel4: "rpm" };
    const header = keys.map((key) => (key === "t" ? "time" : key) + "_" + units[key]).join(",");
    const rows = result.frames.map((frame) => keys.map((key) => frame[key] ?? "").join(","));
    download("jointspace-" + activeKey() + ".csv", [header, ...rows].join("\n") + "\n", "text/csv");
  });
  get("spice").addEventListener("click", () => {
    if (result && activeKey() === "bus") download("jointspace-dc-link.cir", spice(result.inputs, result), "text/plain");
  });
  get("save").addEventListener("click", () => {
    try {
      const values = dirty || !result ? readValues(activeKey()) : result.inputs;
      download("jointspace-project.json", JSON.stringify({ ...project, values: { ...project.values, [activeKey()]: values } }, null, 2) + "\n", "application/json");
    } catch (error) { notice(error.message); }
  });
  get("import").addEventListener("click", () => get("file").click());
  get("file").addEventListener("change", async () => {
    const file = get("file").files[0];
    if (!file) return;
    try {
      if (file.size > 100000) throw new Error("Choose a Jointspace project file under 100 KB.");
      project = readProject(JSON.parse(await file.text()));
      loadWorkspace();
      if (result && !result.notice) notice("Project imported.");
    } catch (error) { notice("Import failed. " + error.message); }
    finally { get("file").value = ""; }
  });
  const resize = new ResizeObserver(draw);
  resize.observe(get("scene"));
  resize.observe(get("plot"));
  loadWorkspace();
})();
