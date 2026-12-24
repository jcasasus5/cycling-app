import {
  averageGrade,
  climbs,
  climbStops,
  alignClimbStops,
  climbProfile,
  drawClimbProfile,
} from "./lab/climbs.js?v=10";
import { Legs, Stance, TYPICAL_FTP, climbingEffort } from "./lab/stance.js?v=1";
import { FtmsTrainer } from "./ftms-trainer.js";
import { fullView, FULL_ICON, EXIT_ICON } from "./lab/fullscreen.js?v=1";
const $ = (id) => document.getElementById(id);
const status = (text) => ($("status").textContent = text);
const id = new URLSearchParams(location.search).get("id");
const climb = climbs.find((c) => c.id === id);
if (!climb) location.replace("/#3d");
else startDemo(climb).catch((error) => status(error.message));

async function startDemo(climb) {
  document.title = climb.name + " · Climber";
  document.querySelector("h1").textContent = climb.name;
  document.querySelector(".title small").textContent = climb.from.toUpperCase();
  $("meanGrade").textContent = "Pendiente media · " + averageGrade(climb);
  const { points } = await climbProfile(climb);
  const end = (points.length - 1) * 5;
  $("seek").max = end;
  $("summary").textContent =
    climb.stats.distance_km + " km · +" + climb.stats.elevation_gain_m + " m";
  for (const [distance, label] of climbStops(climb, points)) {
    const button = document.createElement("button");
    button.dataset.m = distance;
    button.textContent = label;
    $("stops").append(button);
  }
  alignClimbStops($("stops"), end);
  let m = 0,
    running = false,
    busy = false,
    last = 0,
    data = {},
    fresh = 0,
    draw,
    building = false;
  const grade = () => points[Math.round(m / 5)][3];
  const target = () => Math.min(8, Math.max(0, grade() / 2));
  const bike = new FtmsTrainer({
    onData: (sample) => {
      data = { ...data, ...sample };
      if (Number.isFinite(sample.speed_kph)) fresh = performance.now();
    },
    onDisconnect: () => {
      running = false;
      fresh = 0;
      data = {};
      controls();
      status("Rodillo desconectado. Demo disponible.");
    },
  });
  function controls() {
    $("play").disabled = busy;
    $("play").textContent = running
      ? "Pausar"
      : m >= end
        ? "Repetir"
        : bike.connected
          ? "Pedalear"
          : "Iniciar demo";
    $("fullPlay").disabled = busy;
    $("fullPlay").textContent = $("play").textContent;
    document.body.classList.toggle("riding", running);
    $("pair").disabled = busy || running;
    $("pair").textContent = bike.connected ? "Desconectar" : "Conectar rodillo";
    $("pace").hidden = bike.connected;
    for (const el of document.querySelectorAll("[data-m],input"))
      el.disabled = busy || running;
  }
  function ready() {
    status(
      bike.connected
        ? "Rodillo al 50 % · límite 8 %"
        : "Demo sin rodillo · Elige un tramo o mueve el perfil.",
    );
  }
  let queue = Promise.resolve();
  function command(fn) {
    queue = queue.catch(() => {}).then(fn);
    return queue;
  }
  async function stop(message) {
    running = false;
    busy = true;
    controls();
    try {
      if (bike.connected) await command(() => bike.neutralize());
      status(message);
    } catch (e) {
      status("Comprueba la resistencia del rodillo. " + e.message);
    } finally {
      busy = false;
      controls();
    }
  }
  $("pair").onclick = async () => {
    busy = true;
    controls();
    try {
      if (bike.connected) await bike.disconnect();
      else {
        await bike.connect();
        ready();
      }
    } catch (e) {
      await bike.disconnect();
      status(e.message);
    } finally {
      busy = false;
      controls();
    }
  };
  $("play").onclick = async () => {
    if (running) return stop("En pausa");
    if (m >= end) m = 0;
    busy = true;
    controls();
    try {
      if (bike.connected) {
        await command(() => bike.start());
        if (!bike.connected) return stop("Rodillo desconectado");
      }
      if (document.hidden) return stop("En pausa");
      running = true;
      last = performance.now();
      ready();
    } catch (e) {
      return stop(e.message);
    }
    busy = false;
    controls();
  };
  for (const button of document.querySelectorAll("[data-m]"))
    button.onclick = () => {
      m = +button.dataset.m;
      controls();
    };
  $("seek").oninput = (e) => {
    m = +e.target.value;
    controls();
  };
  function suspend() {
    if (running) stop("En pausa");
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) suspend();
  });
  window.addEventListener("pagehide", suspend);
  let pending = false;
  setInterval(async () => {
    if (!running || !bike.connected || pending) return;
    pending = true;
    try {
      const value =
        performance.now() - fresh < 4000 && data.speed_kph > 0.2 ? target() : 0;
      await command(() => bike.setGrade(value));
      status(
        value
          ? "Rodillo · " + value.toFixed(1) + " %"
          : "Esperando pedaleo · 0 %",
      );
    } catch (e) {
      await stop(e.message);
    } finally {
      pending = false;
    }
  }, 1000);
  const chart = $("chart");
  $("fullPlay").onclick = () => $("play").click();
  const full = fullView(() => true, expanded);
  function expanded() {
    const label = full.on ? "Salir de pantalla completa" : "Pantalla completa";
    $("expand").innerHTML = full.on ? EXIT_ICON : FULL_ICON;
    $("expand").ariaLabel = label;
    $("expand").title = label + " (F)";
    $("fullPlay").hidden = !full.on;
  }
  expanded();
  $("expand").onclick = () => full.toggle();
  function profile() {
    drawClimbProfile(chart, points, m);
  }
  let painted = -1;
  const legs = new Legs(), stance = new Stance();
  const average = Math.max(0.01, (points.at(-1)[2] - points[0][2]) / end);
  $("weather").onchange = () => (painted = -1);
  function frame(now) {
    const dt = Math.min(1, Math.max(0, (now - last) / 1000));
    last = now;
    const live = now - fresh < 4000 && data.speed_kph > 0.2;
    const speed = running
      ? bike.connected
        ? live
          ? data.speed_kph
          : 0
        : +$("pace").value
      : 0;
    const rpm = running
      ? bike.connected
        ? live
          ? data.cadence_rpm || 0
          : 0
        : 82
      : 0;
    m = Math.min(end, m + (speed * dt) / 3.6);
    legs.update(dt, rpm);
    if (running) {
      // Without a trainer, whoever is steeper than usual makes the rider work harder.
      const slope = grade() / 100;
      const load = bike.connected
        ? (live ? data.power_w || 0 : 0) / (TYPICAL_FTP * 75)
        : climbingEffort(speed / 3.6, slope) / climbingEffort(speed / 3.6, average);
      stance.update(dt, { load, cadence: rpm, slope });
    }
    if (m >= end && running) stop("¡Has llegado a la meta!");
    if (painted !== m) {
      $("seek").value = m;
      $("distance").textContent = (m / 1000).toFixed(2) + " km recorridos";
      $("alt").textContent = Math.round(points[Math.round(m / 5)][2]);
      $("percent").textContent = grade().toFixed(1) + " %";
      if (painted < 0 || Math.floor(m / 5) !== Math.floor(painted / 5))
        profile();
    }
    $("speed").textContent = speed.toFixed(1);
    $("rpm").textContent = Math.round(rpm);
    $("watts").textContent = running && live ? (data.power_w ?? "—") : "—";
    if (draw && (running || building || painted !== m)) {
      try {
        // True while the scenery around a new position is still arriving.
        building = draw(m, legs.phase, null, { stand: stance.standing, effort: stance.load });
      } catch (error) {
        draw = null;
        $("fallback").textContent =
          "Vista 3D no disponible. El perfil sigue activo.";
        console.warn(error);
      }
    }
    painted = m;
    requestAnimationFrame(frame);
  }
  controls();
  ready();
  requestAnimationFrame(frame);
  new ResizeObserver(() => (painted = -1)).observe(chart);
  const host = $("sky");
  host.classList.add("preparing");
  try {
    const { scene } = await import("./lab/alpine.js?v=10");
    draw = await scene(host, points, climb, $("weather"));
    painted = -1;
  } catch (error) {
    $("fallback").textContent =
      "Vista 3D no disponible. El perfil sigue activo.";
    console.warn(error);
  } finally {
    host.classList.remove("preparing");
  }
}
