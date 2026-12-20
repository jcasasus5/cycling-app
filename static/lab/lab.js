import { framing } from "./framing.js";
import { FtmsTrainer } from "../ftms-trainer.js";
const $ = (id) => document.getElementById(id);
const status = (text) => ($("status").textContent = text);
let mode = new URLSearchParams(location.search).get("mode") || "original";
const videoMode = mode === "video" || mode === "local";
let sample = mode === "video";
const film = $("film");
document
  .querySelector(
    'nav a[href="?mode=' +
      (videoMode ? "video" : mode === "alpine" ? "alpine" : "original") +
      '"]',
  )
  .setAttribute("aria-current", "page");
$("source").hidden = !videoMode;
film.hidden = !videoMode;
if (sample) {
  film.src = "assets/valdrome.mp4";
  document.querySelector("h1").textContent = "Valdrôme";
  document.querySelector(".title small").textContent = "FRANCIA / COL DU FAYS";
  $("pace").value = "12";
}
if (mode === "local") {
  $("caption").textContent =
    "Angliru · Vídeo local completo · Sincronización lineal aproximada";
}
let points = await fetch(sample ? "valdrome.json" : "angliru.json")
  .then((r) => r.json())
  .catch(() => null);
if (!points?.length) {
  status("No se pudo cargar el puerto. Recarga la página.");
  throw Error("Falta Angliru");
}
let end = (points.length - 1) * 5;
function configure() {
  end = (points.length - 1) * 5;
  const peak = points.reduce(
    (best, p, i) => (p[3] > points[best][3] ? i : best),
    0,
  );
  $("peak").dataset.m = peak * 5;
  $("seek").max = end;
  if (sample) {
    document.title = "Valdrôme · Climber Lab";
    const buttons = document.querySelectorAll("[data-m]");
    buttons[0].textContent = "Salida";
    buttons[1].textContent = "Mitad";
    buttons[1].dataset.m = Math.round(end / 10) * 5;
    buttons[3].dataset.m = end - 30;
  }
  low = Math.min(...points.map((p) => p[2]));
  span = Math.max(...points.map((p) => p[2])) - low;
  $("file").onchange = () => {
    const file = $("file").files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    // Change the dataset only while disconnected, retaining the selected Blob in memory.
    if (sample) {
      switchLocal(url);
    } else {
      URL.revokeObjectURL(film.src);
      film.src = url;
      controls();
    }
  };

  $("summary").textContent =
    (sample ? end + " m" : (end / 1000).toFixed(2) + " km") +
    " · +" +
    Math.round(
      points.reduce(
        (sum, p, i) => sum + Math.max(0, p[2] - points[Math.max(0, i - 1)][2]),
        0,
      ),
    ) +
    " m";
}
let low, span;
configure();
async function switchLocal(url) {
  busy = true;
  controls();
  try {
    const r = await fetch("angliru.json");
    if (!r.ok) throw Error("No se pudo cargar el Angliru");
    points = await r.json();
    sample = false;
    film.style.transform = "";
    film.style.objectPosition = "";
    mode = "local";
    document.title = "Angliru · Climber Lab";
    m = 0;
    painted = -1;
    configure();
    const buttons = document.querySelectorAll("[data-m]");
    buttons[0].textContent = "La Vega";
    buttons[1].textContent = "Tramo duro";
    buttons[1].dataset.m = 5800;
    buttons[3].dataset.m = 11900;
    document.querySelector("h1").textContent = "Angliru";
    document.querySelector(".title small").textContent = "ASTURIAS / LA VEGA";
    $("caption").textContent =
      "Angliru · Vídeo local · Sincronización lineal aproximada";
    film.src = url;
  } catch (e) {
    URL.revokeObjectURL(url);
    status(e.message);
  } finally {
    busy = false;
    controls();
  }
}
let m = 0,
  running = false,
  busy = false,
  last = 0,
  data = {},
  fresh = 0,
  draw,
  phase = 0;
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
  $("play").disabled =
    busy || (videoMode && (!Number.isFinite(film.duration) || !!film.error));
  document.querySelector("nav").inert = running || busy || bike.connected;
  $("upload").hidden = running || busy || bike.connected;
  $("play").textContent = running
    ? "Pausar"
    : m >= end
      ? "Repetir"
      : bike.connected
        ? "Pedalear"
        : "Iniciar demo";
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
  film.pause();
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
const chart = $("chart"),
  ctx = chart.getContext("2d");
function profile() {
  const w = (chart.width = chart.clientWidth * 2),
    h = (chart.height = chart.clientHeight * 2);
  points.forEach(([, , z, g], i) => {
    ctx.fillStyle =
      g >= 15
        ? "#ca4934"
        : g >= 10
          ? "#f28849"
          : g >= 6
            ? "#e9c14c"
            : "#55ac86";
    ctx.fillRect(
      ((i * 5) / end) * w,
      h - 12 - ((z - low) / span) * (h - 18),
      Math.ceil((w * 5) / end),
      h,
    );
  });
  ctx.fillStyle = "#123e37";
  ctx.fillRect((m / end) * (w - 5), 0, 5, h);
}
let painted = -1;
film.onloadedmetadata = () => {
  if ($("fallback").textContent.startsWith("No se pudo abrir"))
    $("fallback").textContent = "";
  controls();
  painted = -1;
};
film.onerror = () => {
  if (running) stop("Error de vídeo");
  $("fallback").textContent =
    "No se pudo abrir el vídeo. Prueba con MP4 H.264.";
  controls();
};
function syncFilm(speed) {
  if (!Number.isFinite(film.duration)) return;
  const i = Math.min(points.length - 2, Math.floor(m / 5));
  const seconds = sample
    ? (points[i + 1][4] - points[i][4]) / 5
    : film.duration / end;
  const target = sample ? points[i][4] + (m - i * 5) * seconds : m * seconds;
  const drift = target - film.currentTime;
  const rate = (speed * seconds) / 3.6;
  if (!running || rate < 0.25 || rate > 4) {
    film.pause();
    if (!film.seeking && Math.abs(drift) > 0.08) film.currentTime = target;
  } else {
    if (!film.seeking && Math.abs(drift) > 0.65) film.currentTime = target;
    film.playbackRate = Math.max(0.25, Math.min(4, rate + drift * 0.25));
    if (film.paused)
      film.play().catch((e) => {
        if (e.name !== "AbortError" && running)
          stop("El navegador bloqueó el vídeo");
      });
  }
}
// Pan the recording instead of sliding the avatar across the screen.
// Align the original image and the extra crop around the same road point.
let filmTime = -1;
let heading = 0;
function alignRoad(seconds) {
  const view = framing(seconds);
  const zoom = 1.28;
  film.style.objectPosition = view.center * 100 + "% 75%";
  film.style.transform =
    "translateX(" + (0.5 - view.center) * zoom * 100 + "%) scale(" + zoom + ")";
  heading = view.heading;
  filmTime = seconds;
}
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
  if (videoMode) syncFilm(speed);
  phase += (dt * rpm * Math.PI) / 30;
  if (m >= end && running) stop("¡Has llegado a la meta!");
  if (painted !== m) {
    $("seek").value = m;
    $("distance").textContent = (m / 1000).toFixed(2) + " km recorridos";
    $("alt").textContent = Math.round(points[Math.round(m / 5)][2]);
    $("percent").textContent = grade().toFixed(1) + " %";
    if (painted < 0 || Math.floor(m / 5) !== Math.floor(painted / 5)) profile();
  }
  $("speed").textContent = speed.toFixed(1);
  $("rpm").textContent = Math.round(rpm);
  $("watts").textContent = running && live ? (data.power_w ?? "—") : "—";
  const newFrame = sample && !film.seeking && filmTime !== film.currentTime;
  if (newFrame) alignRoad(film.currentTime);
  if (draw && (running || painted !== m || newFrame)) {
    try {
      draw(m, phase, sample ? heading : 0);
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
try {
  draw =
    mode === "alpine" || videoMode
      ? await (await import("./alpine.js")).scene($("sky"), points, videoMode)
      : (await import("./scene.js")).scene($("sky"), points);
  painted = -1;
} catch (e) {
  $("fallback").textContent = "Vista 3D no disponible. El perfil sigue activo.";
  console.warn(e);
}
