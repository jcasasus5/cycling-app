import { climbs } from "./climbs.js";
import { framing } from "./framing.js";
import { FtmsTrainer } from "../ftms-trainer.js";
const $ = (id) => document.getElementById(id);
const status = (text) => ($("status").textContent = text);
let mode = new URLSearchParams(location.search).get("mode") || "alpine";
const climb = climbs.find((c) => c.id === mode);
const portalet = mode === "portalet",
  alpine = !!climb || portalet || mode === "alpine";
const grimone = mode === "grimone";
let sample = mode === "video" || grimone;
const videoMode = sample || mode === "local";
const route = grimone ? "grimone" : "valdrome";
const title = grimone ? "Col de Grimone" : "Valdrôme";
const film = $("film");
let usingProfile = false;
let waitingSince = null;
const directVideo =
  "https://github.com/jcasasus5/cycling-app/releases/download/lab-grimone-v1/grimone.mp4";
const videoSource = grimone ? "/api/lab/grimone.mp4" : "assets/valdrome.mp4";
let alternate = false;
function videoError() {
  if (usingProfile) return;
  if (grimone && sample && !alternate) {
    alternate = true;
    waitingSince = null;
    film.src = directVideo;
    if (running) playVideo();
    return;
  }
  if (running) stop("Vídeo en pausa");
  $("fallback").textContent = sample
    ? "No se pudo cargar el vídeo. Puedes reintentarlo o elegir 3D."
    : "No se pudo abrir el vídeo. Prueba con MP4 H.264.";
  $("retry").hidden = $("profileMode").hidden = !sample;
  controls();
}

async function useProfile() {
  if (usingProfile || !sample) return;
  usingProfile = true;
  $("profileMode").hidden = true;
  film.pause();
  film.hidden = true;
  $("fallback").textContent =
    "No se pudo cargar el vídeo. Continúas en el mismo recorrido con el perfil GPS.";
  $("retry").hidden = false;
  $("sky").style.opacity = "";
  controls();
  await renderScene();
}

function playVideo() {
  film.play().catch((error) => {
    if (error.name === "AbortError" || !running || usingProfile) return;
    if (error.name === "NotAllowedError") {
      stop("Pulsa iniciar para autorizar el vídeo");
    } else if (!film.error) videoError();
  });
}
if (climb) {
  const link = document.createElement("a");
  link.href = "?mode=" + mode;
  link.textContent = climb.name + " 3D";
  document.querySelector("nav").prepend(link);
}
document
  .querySelector(
    'nav a[href="?mode=' +
      (videoMode ? "grimone" : alpine ? mode : "original") +
      '"]',
  )
  .setAttribute("aria-current", "page");
$("source").hidden = !videoMode;
film.hidden = !videoMode;
$("rides").hidden = !videoMode;
if (sample) {
  document
    .querySelector('#rides a[href="?mode=' + mode + '"]')
    .setAttribute("aria-current", "page");
  if (grimone) {
    const author = $("caption").querySelector("a");
    author.href =
      "https://cycling.vangestel.online/indoor/videos/france/col-de-grimone-2/";
    $("caption").firstChild.textContent = "45 min 38 s · ";
    author.nextSibling.textContent = " · Vídeo y GPS adaptados · ";
  }
  film.preload = grimone ? "metadata" : "auto";
  film.src = videoSource;
  document.querySelector("h1").textContent = title;
  document.querySelector(".title small").textContent = grimone
    ? "FRANCIA / DRÔME"
    : "FRANCIA / COL DU FAYS";
  $("pace").value = "12";
}
if (mode === "local") {
  $("caption").textContent =
    "Angliru · Vídeo local completo · Sincronización lineal aproximada";
}
const road = sample
  ? await fetch(route + "-road.json")
      .then((r) => r.json())
      .catch(() => null)
  : null;
if (sample && !road)
  $("fallback").textContent = "Sin trayectoria. Vista en primera persona.";
$("weather").hidden = !alpine;
if (climb) {
  document.title = climb.name + " · Climber";
  document.querySelector("h1").textContent = climb.name;
  document.querySelector(".title small").textContent = climb.from.toUpperCase();
}
if (portalet) {
  document.title = "Portalet · Climber Lab";
  document.querySelector("h1").textContent = "Portalet";
  document.querySelector(".title small").textContent = "FRANCIA / LARUNS";
}
let points = await fetch(
  climb
    ? mode + ".json"
    : sample
      ? route + ".json"
      : portalet
        ? "portalet.json"
        : "angliru.json",
)
  .then((r) => r.json())
  .catch(() => null);
if (!points?.length) {
  status("No se pudo cargar el puerto. Recarga la página.");
  throw Error("Falta el perfil de la ruta");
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
  if (climb) {
    const buttons = document.querySelectorAll("[data-m]");
    buttons[0].textContent = "Salida";
    buttons[1].textContent = "Mitad";
    buttons[1].dataset.m = Math.round(end / 10) * 5;
    buttons[3].dataset.m = end - 300;
  }
  if (portalet) {
    const buttons = document.querySelectorAll("[data-m]");
    [
      ["Laruns", 0],
      ["Gabas", 13930],
      ["Fabrèges", 18200],
      ["Galerías", 24325],
      ["Frontera", end - 320],
    ].forEach(([label, m], i) => {
      const button =
        buttons[i] ||
        buttons[3].parentNode.appendChild(document.createElement("button"));
      button.textContent = label;
      button.dataset.m = m;
    });
  }
  if (sample) {
    document.title = title + " · Climber Lab";
    const buttons = document.querySelectorAll("[data-m]");
    buttons[0].textContent = "Salida";
    buttons[1].textContent = "Mitad";
    buttons[1].dataset.m = Math.round(end / 10) * 5;
    buttons[3].dataset.m = end - (grimone ? 300 : 30);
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
    (end < 1000 ? end + " m" : (end / 1000).toFixed(2) + " km") +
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
    const restoreVideo = usingProfile;
    usingProfile = false;
    film.hidden = false;
    $("retry").hidden = $("profileMode").hidden = true;
    $("fallback").textContent = "";
    $("sky").style.opacity = "";
    $("rides").querySelector("[aria-current]")?.removeAttribute("aria-current");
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
    if (restoreVideo) await renderScene();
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
    busy ||
    (videoMode && !sample && (!Number.isFinite(film.duration) || !!film.error));
  $("retry").disabled = running || busy;
  $("profileMode").disabled = busy;
  document.querySelector("nav").inert = $("rides").inert =
    running || busy || bike.connected;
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
    waitingSince = null;
    // Some mobile browsers defer even the metadata until a user gesture.
    if (sample && !usingProfile && film.error) retryVideo();
    if (videoMode && !usingProfile && !bike.connected) playVideo();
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
$("weather").onchange = () => (painted = -1);
film.onloadedmetadata = () => {
  if (!usingProfile && $("fallback").textContent.startsWith("No se pudo"))
    $("fallback").textContent = "";
  controls();
  painted = -1;
};
film.onerror = videoError;
$("profileMode").onclick = useProfile;
$("retry").onclick = retryVideo;
function retryVideo() {
  const restore = usingProfile;
  usingProfile = alternate = false;
  waitingSince = null;
  $("retry").hidden = $("profileMode").hidden = true;
  $("fallback").textContent = "";
  film.hidden = false;
  film.src = videoSource;
  if (restore) renderScene();
}
function syncFilm(speed) {
  if (!Number.isFinite(film.duration) || film.error) return;
  const i = Math.min(points.length - 2, Math.floor(m / 5));
  const seconds = sample
    ? (points[i + 1][4] - points[i][4]) / 5
    : film.duration / end;
  const target = sample ? points[i][4] + (m - i * 5) * seconds : m * seconds;
  const drift = target - film.currentTime;
  const rate = (speed * seconds) / 3.6;
  if (!running || rate < 0.25 || rate > 8) {
    film.pause();
    if (!film.seeking && Math.abs(drift) > 0.08) film.currentTime = target;
  } else {
    if (!film.seeking && Math.abs(drift) > 0.65) film.currentTime = target;
    film.playbackRate = Math.max(0.25, Math.min(8, rate + drift * 0.25));
    if (film.paused) playVideo();
  }
}
// Use the presented frame rather than the playback clock during buffering.
let presented = null,
  filmTime = -1;
let pose = { center: 0.5, heading: 0 };
if (sample && film.requestVideoFrameCallback) {
  function onFrame(_, metadata) {
    presented = metadata.mediaTime;
    if (sample) film.requestVideoFrameCallback(onFrame);
  }
  film.requestVideoFrameCallback(onFrame);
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
  // Do not outrun a remote stream during a seek. The target must stay
  // stable until enough data arrives or repeated seek requests starve playback.
  const buffering =
    sample &&
    !usingProfile &&
    (film.seeking ||
      film.readyState < 2 ||
      (!film.paused && film.readyState < 3));
  if (!buffering) m = Math.min(end, m + (speed * dt) / 3.6);
  if (running && buffering) {
    waitingSince ??= now;
    if (now - waitingSince > 12000 && $("profileMode").hidden) {
      $("profileMode").hidden = false;
      $("buffering").textContent = "El vídeo sigue cargando…";
    }
  } else {
    waitingSince = null;
    if (!film.error) $("profileMode").hidden = true;
    if ($("buffering").textContent !== "Cargando vídeo…")
      $("buffering").textContent = "Cargando vídeo…";
  }
  if (videoMode && !usingProfile) syncFilm(speed);
  $("buffering").hidden =
    !sample || !!film.error || !buffering || (!running && !film.seeking);
  if (!buffering) phase += (dt * rpm * Math.PI) / 30;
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
  const displayed = presented ?? film.currentTime;
  const newFrame =
    sample && !usingProfile && road && !film.seeking && filmTime !== displayed;
  if (newFrame) {
    filmTime = displayed;
    pose = framing(road, displayed);
    // Finish in first person as the filming bike pans to the summit sign.
    if (grimone)
      $("sky").style.opacity = Math.max(0, Math.min(1, 2732 - displayed));
  }
  if (draw && ((running && !buffering) || painted !== m || newFrame)) {
    try {
      draw(m, phase, sample ? pose : undefined);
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
let sceneVersion = 0;
controls();
ready();
requestAnimationFrame(frame);
new ResizeObserver(() => (painted = -1)).observe(chart);
async function renderScene() {
  const version = ++sceneVersion;
  draw = null;
  const host = $("sky");
  host.classList.toggle("preparing", alpine);
  for (const canvas of host.querySelectorAll("canvas")) {
    canvas
      .getContext("webgl2")
      ?.getExtension("WEBGL_lose_context")
      ?.loseContext();
    canvas.remove();
  }
  try {
    if (sample && !road && !usingProfile) return;
    const original = usingProfile || (!videoMode && !alpine);
    const module = original
      ? await import("./scene.js")
      : await import("./alpine.js?v=4");
    if (version !== sceneVersion) return;
    const render = await module.scene(
      host,
      points,
      videoMode && !usingProfile,
      climb || portalet,
      $("weather"),
    );
    if (version !== sceneVersion) return;
    draw = render;
    painted = -1;
  } catch (e) {
    $("fallback").textContent =
      "Vista 3D no disponible. El perfil sigue activo.";
    console.warn(e);
  } finally {
    if (version === sceneVersion) host.classList.remove("preparing");
  }
}
if (film.error) videoError();
renderScene();
