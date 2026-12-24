import { simulateSecond, trainerProfile, resistanceGrade, smoothGrade } from "./ride-physics.js";
import { averageGrade, climbStops, alignClimbStops, climbs, climbFor, climbProfile, ridingSegment, mountRide, drawClimbProfile } from "./lab/climbs.js?v=10";
import { MAX_GHOSTS, KITS, ghostTrack, standings, rideStep, rideClock, finishSeconds } from "./lab/ghost-track.js?v=2";
import { TYPICAL_FTP } from "./lab/stance.js?v=1";
import { fullView, FULL_ICON, EXIT_ICON } from "./lab/fullscreen.js?v=1";
import { powerZones, estimateFtp, rampExhausted, zoneFor, recentPower, raisesFtp } from "./ftp.js";
import { FtmsTrainer } from "./ftms-trainer.js";
import { loadBlog } from "./blog.js";

const app = document.querySelector("#app");
const navButtons = document.querySelectorAll("[data-view]");
const MESSAGE_DURATION_MS = 4600;
const SESSION_STORAGE_KEY = "cycling-app-supabase-session";
const STRAVA_OAUTH_STATE_KEY = "cycling-app-strava-oauth-state";
const FTP_TEST_HISTORY_LIMIT = 12;
let messageTimer = null;
let stopObserver;
let trainerClient = null;
const diagnostics = { drops: 0, recovered: 0, offline: 0, since: null, timeouts: 0, reason: "" };
let recovery = null;
let wakeLock = null;
let requestingLock = false;


let targetPowerCommandPending = false;

const state = {
  config: null,
  session: null,
  authMode: "login",
  authMessage: "",
  passwordRecovery: false,
  view: "routes",
  routes: [],
  personalOpen: false,
  activities: [],
  blogPage: null,
  settings: null,
  strava: null,
  selectedRoute: null,
  selectedActivity: null,
  draft: emptyDraft(),
  message: "",
  training: null,
  // Leaderboard and chosen ghosts of each climb, by climb id.
  records: {},
  ghosts: {},
  trainer: {
    connected: false,
    connecting: false,
    status: "Rodillo no conectado",
    metrics: emptyTrainerMetrics(),
    lastDataAt: null,
    features: null,
    deviceInfo: null
  },
  calibration: emptyCalibrationState(),
  profileTest: emptyProfileTestState(),
  ftpSuggestion: null,
  resumeActivity: null,
  routeModalOpen: false,
  activityModalOpen: false,
  routeDirty: false,
  busyText: "",
  savingActivity: false
};

navButtons.forEach((button) => {
  button.addEventListener("click", (event) => {
    // The blog entry is a link: with a modifier key it opens its public page.
    if (button.href && (event.ctrlKey || event.metaKey || event.shiftKey)) return;
    event.preventDefault();
    navigateToView(button.dataset.view);
  });
});

const climbOnScreen = () => state.view === "training" && Boolean(state.selectedRoute?.reconstruction && state.training);
const fullRide = fullView(() => climbOnScreen() && !state.routeModalOpen && !state.calibration.open, () => render());

await initialize();
render();

window.addEventListener("hashchange", () => {
  if (state.config?.auth_enabled && !state.session) render();
});

async function initialize() {
  state.config = await fetch("/api/config").then((response) => response.json());
  if (state.config.config_error) {
    state.authMessage = "El despliegue no tiene configuradas las variables de Supabase.";
    return;
  }
  if (!state.config.auth_enabled) {
    await completeStravaOAuthFromUrl();
    await refresh();
    return;
  }
  state.session = loadSession();
  if (state.session && tokenExpiresSoon(state.session)) {
    await refreshSession();
  }
  if (state.session) {
    try {
      await completeStravaOAuthFromUrl();
      await refresh();
    } catch (error) {
      clearSession();
    }
  }
}

async function api(path, options = {}, responseType = "json") {
  const headers = options.body instanceof FormData ? {} : { "Content-Type": "application/json" };
  if (state.session?.access_token) headers.Authorization = `Bearer ${state.session.access_token}`;
  const response = await fetch(path, {
    headers,
    ...options
  });
  if (response.status === 401 && state.session?.refresh_token && await refreshSession()) {
    return api(path, options, responseType);
  }
  if (!response.ok) {
    const error = await response.json().catch(() => ({ detail: "Error inesperado." }));
    const apiError = new Error(error.detail || "Error inesperado.");
    apiError.status = response.status;
    throw apiError;
  }
  if (response.status === 204) return null;
  return responseType === "blob" ? response.blob() : response.json();
}

async function completeStravaOAuthFromUrl() {
  const url = new URL(window.location.href);
  const oauthState = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  const oauthError = url.searchParams.get("error");
  if (!oauthState || (!code && !oauthError)) return false;

  state.view = "settings";
  navButtons.forEach((button) => button.classList.toggle("active", button.dataset.view === "settings"));
  try {
    if (oauthError) throw new Error("Has cancelado la conexión con Strava.");
    const expectedState = sessionStorage.getItem(STRAVA_OAUTH_STATE_KEY);
    if (expectedState && expectedState !== oauthState) {
      throw new Error("La respuesta de Strava no coincide con esta sesión.");
    }
    state.strava = await api("/api/integrations/strava/callback", {
      method: "POST",
      body: JSON.stringify({ code, state: oauthState })
    });
    showMessage("Cuenta de Strava conectada.");
  } catch (error) {
    showMessage(error.message || "No se ha podido conectar con Strava.");
  } finally {
    sessionStorage.removeItem(STRAVA_OAUTH_STATE_KEY);
    ["code", "state", "scope", "error"].forEach((name) => url.searchParams.delete(name));
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }
  return true;
}

async function refresh() {
  const [routes, activities, settings, stravaConnection] = await Promise.all([
    api("/api/routes"),
    api("/api/activities"),
    api("/api/settings"),
    api("/api/integrations/strava")
  ]);
  state.routes = routes;
  state.activities = activities;
  state.settings = settings;
  state.strava = stravaConnection;
  loadFtpSuggestion();
}

function ftpSeenKey() {
  return `cycling-app-ftp-seen:${state.session?.user?.id ?? "local"}`;
}

function ftpSuggestionSince() {
  return Math.max(Date.parse(state.settings?.ftp_updated_at) || 0, Number(localStorage.getItem(ftpSeenKey())) || 0);
}

// Optional extra: it must neither delay nor break loading the app.
async function loadFtpSuggestion() {
  const key = ftpSeenKey();
  const since = ftpSuggestionSince();
  const effort = await api(`/api/ride-effort?since=${since}`).catch(() => null);
  if (!state.settings || key !== ftpSeenKey() || since !== ftpSuggestionSince()) return;
  const previous = state.ftpSuggestion;
  state.ftpSuggestion = raisesFtp(effort, currentFtp()) ? effort : null;
  if (!previous && !state.ftpSuggestion) return;
  if (["activities", "profile"].includes(state.view) && !state.busyText && !state.profileTest.running
    && !app.querySelector(".profile-form :focus")) render();
}

function renderFtpSuggestion() {
  const effort = state.ftpSuggestion;
  if (!effort) return "";
  const ftp = currentFtp();
  const date = new Date(effort.ended_ms).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
  return `
    <div class="integration-result ftp-result success">
      <div>
        <strong>Tu FTP es de al menos ${effort.ftp_w} W${ftp ? ` · ${formatChange(effort.ftp_w - ftp)}` : ""}</strong>
        <p>Mantuviste ${effort.power_w} W durante ${effort.minutes} min en ${escapeHtml(effort.route_name)}, el ${date}.${ftp ? "" : " Úsalo como punto de partida hasta que hagas un test."}</p>
      </div>
      <div class="actions">
        <button data-action="dismiss-ftp-suggestion">Descartar</button>
        <button class="primary" data-action="use-ftp-suggestion">Usar ${effort.ftp_w} W</button>
      </div>
    </div>
  `;
}

// Marked with the current time: the same ride holds other efforts just below the best.
function markFtpSuggestionSeen() {
  localStorage.setItem(ftpSeenKey(), String(Date.now()));
  state.ftpSuggestion = null;
}

async function applyFtpSuggestion() {
  const effort = state.ftpSuggestion;
  await withLoading("Guardando FTP...", async () => {
    await saveFtpResult({
      method: "ride",
      ftp_w: effort.ftp_w,
      source_power_w: effort.power_w,
      duration_seconds: effort.minutes * 60,
      completed_at: new Date(effort.ended_ms).toISOString(),
      reason: "ride",
      sample_count: 0
    });
    markFtpSuggestionSeen();
    state.profileTest.result = null;
    showMessage(`FTP actualizado a ${effort.ftp_w} W.`);
  });
}

function setView(view) {
  const previousView = state.view;
  if (view === "import") {
    if (location.hash === "#3d") history.replaceState(null, "", location.pathname + location.search);
    state.draft = emptyDraft();
    state.routeModalOpen = false;
    state.activityModalOpen = false;
    state.routeDirty = false;
  }
  if (view !== "training" && previousView === "training") {
    if (recovery) disconnectTrainer();
    if (state.training?.running) neutralizeTrainer();
    stopRideTimer();
    state.resumeActivity = state.training = null;
    state.routeModalOpen = false;
  }
  state.view = view;
  clearMessage();
  const section = ["import", "training"].includes(view) ? "routes" : view;
  navButtons.forEach((button) => button.classList.toggle("active", button.dataset.view === section));
  render();
}

async function navigateToView(view, personalOpen = false) {
  if (state.view === "training") {
    const t = state.training;
    const saved = state.resumeActivity?.samples.length ?? 0;
    if (t?.samples.length > saved && !confirm("Si sales ahora perderás el progreso sin guardar. ¿Quieres salir?")) return;
    if (t?.running) await toggleTraining();
  }
  if (view === "routes") {
    // refresh() already loads personal routes on sign-in and after writes.
    state.personalOpen = personalOpen;
  }
  if (view === "blog") return openBlog("/blog");
  setView(view);
}

function openBlog(path) {
  return withLoading("Cargando blog...", async () => {
    state.blogPage = await loadBlog(path, { open: openBlog, leave: () => navigateToView("routes") });
    setView("blog");
    window.scrollTo(0, 0);
  });
}

function render() {
  if (fullRide.on && !climbOnScreen()) fullRide.leave();
  syncScreenLock();
  app.setAttribute("aria-busy", state.busyText ? "true" : "false");
  if (state.config?.config_error) {
    document.body.classList.add("auth-screen");
    app.innerHTML = `
      <section class="auth-card">
        <span class="eyebrow">Configuración incompleta</span>
        <h2>Aplicación no disponible</h2>
        <p>${escapeHtml(state.authMessage)}</p>
      </section>
    `;
    return;
  }
  document.body.classList.toggle("auth-screen", Boolean(state.config?.auth_enabled && !state.session));
  document.querySelectorAll("[data-user-account]").forEach((account) => {
    account.hidden = !state.session;
    const email = account.querySelector("[data-user-email]");
    if (email) email.textContent = state.session?.user?.email || "";
  });
  if (state.config?.auth_enabled && !state.session) {
    if (location.hash === "#3d" && state.authMode === "login") {
      app.innerHTML = `<section class="page-section guest-climbs">
        <div class="guest-heading"><strong>Climber</strong><a href="/">Iniciar sesión ↗</a></div>
        ${renderClimbCatalog(true)}
      </section>`;
      return;
    }
    app.innerHTML = renderAuth();
    if (state.busyText) app.insertAdjacentHTML("beforeend", renderBusyOverlay());
    bindAuthEvents();
    return;
  }

  if (state.view === "routes") app.innerHTML = renderRoutes();
  if (state.view === "import") app.innerHTML = renderImport();
  if (state.view === "training") app.innerHTML = renderTraining();
  if (state.view === "activities") app.innerHTML = renderActivities();
  if (state.view === "profile") app.innerHTML = renderProfile();
  if (state.view === "settings") app.innerHTML = renderSettings();
  if (state.view === "blog") app.replaceChildren(state.blogPage);

  if (state.routeModalOpen && state.selectedRoute) app.insertAdjacentHTML("beforeend", renderRouteModal());
  if (state.activityModalOpen && state.selectedActivity) app.insertAdjacentHTML("beforeend", renderActivityModal());
  if (state.calibration.open) app.insertAdjacentHTML("beforeend", renderCalibrationModal());
  if (state.busyText) app.insertAdjacentHTML("beforeend", renderBusyOverlay());
  if (state.message) app.insertAdjacentHTML("beforeend", renderToast());

  mountRide(app.querySelector("[data-climb-stage]"), state.training, state.selectedRoute?.reconstruction,
    rideEffort);
  if (state.view === "profile") updateProfileLive();
  bindEvents();
  drawCharts();
}

function renderAuth() {
  const signingUp = state.authMode === "signup";
  const recovering = state.authMode === "recovery";
  return `
    <section class="auth-layout">
      <div class="auth-visual">
        <div class="auth-visual-brand">
          <span class="auth-logo" aria-hidden="true"><img src="/static/logo.svg" alt="" /></span>
          <span><strong>Climber</strong><small>Indoor cycling studio</small></span>
        </div>
        <div class="auth-visual-copy">
          <span class="eyebrow">Entrena con intención</span>
          <h1>Tu próxima cima empieza aquí.</h1>
          <p>Crea rutas, controla tu rodillo y convierte cada pedalada en progreso.</p>
          <div class="auth-benefits"><span>Rutas a medida</span><span>Datos reales</span><span>Tu ritmo</span></div>
        </div>
      </div>
      <div class="auth-card">
        <div class="auth-heading">
          <span class="eyebrow">${recovering ? "Vuelve a tu cuenta" : signingUp ? "Empieza tu viaje" : "Bienvenido de nuevo"}</span>
          <h2>${recovering ? "Recuperar contraseña" : signingUp ? "Crear cuenta" : "Iniciar sesión"}</h2>
          <p>${recovering ? "Te enviaremos un enlace para elegir una nueva contraseña." : signingUp ? "Tus rutas, actividades y ajustes serán privados." : "Accede a tus rutas y entrenamientos."}</p>
        </div>
        <form data-auth-form>
          <label>Correo electrónico<input type="email" name="email" autocomplete="email" placeholder="tu@email.com" required /></label>
          ${recovering ? "" : `<label>Contraseña<input type="password" name="password" autocomplete="${signingUp ? "new-password" : "current-password"}" minlength="8" placeholder="Mínimo 8 caracteres" required /></label>`}
          <button class="primary auth-submit" type="submit">${recovering ? "Enviar enlace" : signingUp ? "Crear mi cuenta" : "Entrar a Climber"}</button>
        </form>
        ${state.authMessage ? `<p class="auth-message">${escapeHtml(state.authMessage)}</p>` : ""}
        ${!recovering ? '<a class="explore-climbs" href="#3d">Explorar puertos 3D sin iniciar sesión ↗</a>' : ""}
        <a class="read-blog" href="/blog">Leer el blog</a>
        <div class="auth-links">
          <button data-action="toggle-auth">${signingUp || recovering ? "Volver a iniciar sesión" : "Crear una cuenta"}</button>
          ${!signingUp && !recovering ? `<button data-action="recover-password">He olvidado mi contraseña</button>` : ""}
        </div>
      </div>
    </section>
  `;
}

function bindAuthEvents() {
  document.querySelector("[data-auth-form]")?.addEventListener("submit", submitAuth);
  document.querySelector("[data-action='toggle-auth']")?.addEventListener("click", () => {
    state.authMode = state.authMode === "login" ? "signup" : "login";
    state.authMessage = "";
    render();
  });
  document.querySelector("[data-action='recover-password']")?.addEventListener("click", () => {
    state.authMode = "recovery";
    state.authMessage = "";
    render();
  });
}

async function submitAuth(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const email = String(form.get("email") || "").trim();
  const password = String(form.get("password") || "");
  if (state.authMode === "recovery") {
    await withLoading("Enviando enlace de recuperación...", async () => {
      const response = await fetch(`${state.config.supabase_url}/auth/v1/recover`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: state.config.supabase_publishable_key
        },
        body: JSON.stringify({ email, redirect_to: window.location.origin })
      });
      state.authMessage = response.ok
        ? "Revisa tu correo para continuar."
        : "No se ha podido enviar el enlace de recuperación.";
    }, showAuthError);
    return;
  }
  const signup = state.authMode === "signup";
  await withLoading(signup ? "Creando tu cuenta..." : "Iniciando sesión...", async () => {
    const path = signup ? "/auth/v1/signup" : "/auth/v1/token?grant_type=password";
    const response = await fetch(`${state.config.supabase_url}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: state.config.supabase_publishable_key
      },
      body: JSON.stringify({ email, password })
    });
    const result = await response.json();
    if (!response.ok) {
      state.authMessage = result.msg || result.error_description || "No se ha podido completar la autenticación.";
      return;
    }
    const session = result.access_token ? result : result.session;
    if (!session?.access_token) {
      state.authMode = "login";
      state.authMessage = "Cuenta creada. Confirma el correo recibido y después inicia sesión.";
      return;
    }
    saveSession(session);
    state.authMessage = "";
    await completeStravaOAuthFromUrl();
    await refresh();
  }, showAuthError);
}

function loadSession() {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  if (hash.get("access_token")) {
    const session = {
      access_token: hash.get("access_token"),
      refresh_token: hash.get("refresh_token"),
      expires_at: Math.floor(Date.now() / 1000) + Number(hash.get("expires_in") || 3600),
      token_type: hash.get("token_type") || "bearer",
      user: null
    };
    state.passwordRecovery = hash.get("type") === "recovery";
    history.replaceState(null, "", window.location.pathname);
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    return session;
  }
  try {
    return JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY));
  } catch {
    return null;
  }
}

function saveSession(session) {
  state.session = session;
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

function clearSession() {
  state.session = null;
  localStorage.removeItem(SESSION_STORAGE_KEY);
}

function tokenExpiresSoon(session) {
  return !session.expires_at || session.expires_at * 1000 < Date.now() + 30000;
}

async function refreshSession() {
  if (!state.session?.refresh_token) return false;
  const response = await fetch(`${state.config.supabase_url}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: state.config.supabase_publishable_key
    },
    body: JSON.stringify({ refresh_token: state.session.refresh_token })
  });
  if (!response.ok) {
    clearSession();
    return false;
  }
  saveSession(await response.json());
  return true;
}

async function logout() {
  await withLoading("Cerrando sesión...", async () => {
    if (state.session?.access_token) {
      await fetch(`${state.config.supabase_url}/auth/v1/logout`, {
        method: "POST",
        headers: {
          apikey: state.config.supabase_publishable_key,
          Authorization: `Bearer ${state.session.access_token}`
        }
      }).catch(() => {});
    }
    clearSession();
    state.routes = [];
    state.activities = [];
    state.settings = null;
    state.ftpSuggestion = null;
    state.selectedRoute = null;
    state.selectedActivity = null;
    state.authMode = "login";
  });
}

async function withLoading(text, operation, onError = showOperationError) {
  if (state.busyText) return undefined;
  state.busyText = text;
  render();
  try {
    return await operation();
  } catch (error) {
    onError(error);
    return undefined;
  } finally {
    state.busyText = "";
    render();
  }
}

function showOperationError(error) {
  showMessage(error?.message || "No se ha podido completar la operación.");
}

function showAuthError(error) {
  state.authMessage = error?.message || "No se ha podido completar la autenticación.";
}

function showMessage(message, duration = MESSAGE_DURATION_MS) {
  state.message = message;
  state.messageDuration = duration;
  if (messageTimer) clearTimeout(messageTimer);
  messageTimer = setTimeout(() => {
    state.message = "";
    messageTimer = null;
    if (["settings", "profile"].includes(state.view)) app.querySelector(".toast")?.remove();
    else render();
  }, duration);
}

function clearMessage() {
  state.message = "";
  if (messageTimer) clearTimeout(messageTimer);
  messageTimer = null;
}

function renderToast() {
  return `
    <div class="toast" role="status" aria-live="polite">
      <span>${escapeHtml(state.message)}</span>
      <div class="toast-progress" style="--toast-duration: ${state.messageDuration}ms"></div>
    </div>
  `;
}

function renderClimbCatalog(guest) {
  return `<section class="route-section" aria-labelledby="fixed-climbs">
    <header class="section-header"><div><span class="section-kicker">Recorridos fijos</span>
      <h3 id="fixed-climbs">Puertos 3D <span class="route-count">${climbs.length}</span></h3>
      <p>${guest ? "Prueba la demo o conecta tu rodillo. Inicia sesión para guardar tus entrenamientos." : "Explora la subida o entrena con el rodillo. Las sesiones se guardan en Actividades."}</p>
    </div></header>
    <div class="fixed-grid">${climbs.map(c => {
      const content = `<img src="/static/lab/assets/${c.id}-preview.jpg" alt="">
        <span class="grade-badge">Media ${averageGrade(c)}</span>
        <span class="climb-name"><strong>${c.name}</strong><small>Desde ${c.from}</small></span>
        <b>${c.stats.distance_km.toFixed(2)} km · +${c.stats.elevation_gain_m} m ↗</b>`;
      return guest
        ? `<a class="fixed-card" href="/static/puerto.html?id=${c.id}">${content}</a>`
        : `<button type="button" class="fixed-card" data-climb="${c.id}">${content}</button>`;
    }).join("")}</div>
  </section>`;
}

function renderRoutes() {
  const ownRoutes = state.routes.filter(route => route.is_owner && !climbFor(route));
  return `
    <section class="page-section routes-page">
      <details class="personal-routes" ${state.personalOpen ? "open" : ""}>
        <summary>Mis rutas <span class="route-count">${ownRoutes.length}</span></summary>
        <div class="personal-actions">
          <span>Solo tú puedes ver y editar estas rutas.</span>
          <button class="primary" data-view-action="import">+ Crear ruta</button>
        </div>
        ${ownRoutes.length ? `<div class="grid-list">${ownRoutes.map(renderRouteCard).join("")}</div>` : ""}
      </details>
      ${renderClimbCatalog(false)}
    </section>
  `;
}

function renderRouteCard(route) {
  return `
    <article class="card route-card owned" data-open-route="${route.id}" role="button" tabindex="0">
      <div class="route-card-visual" aria-hidden="true">
        <span class="route-symbol"><svg viewBox="0 0 32 32"><path d="M3 25 10 14l6 7 5-10 8 14"/><path d="M4 28h24"/></svg></span>
        <svg class="route-profile" viewBox="0 0 240 72" preserveAspectRatio="none"><path d="M0 63c22-3 31-21 50-20 17 1 23 13 39 9 20-5 27-36 48-33 14 2 20 26 36 25 24-2 30-30 67-34V72H0Z"/></svg>
        <span class="route-ribbon">${route.max_grade_percent.toFixed(1)}% max</span>
      </div>
      <div class="card-top">
        <div>
          <h3>${escapeHtml(route.name)}</h3>
          <p>${new Date(route.created_at).toLocaleDateString("es-ES")}</p>
        </div>
        <span class="card-arrow" aria-hidden="true">↗</span>
      </div>
      <div class="route-stats">
        ${statPill("Distancia", `${route.distance_km.toFixed(2)} km`)}
        ${statPill("Desnivel", `${Math.round(route.elevation_gain_m)} m+`)}
        ${statPill("Media", `${route.avg_grade_percent.toFixed(1)}%`)}
        ${statPill("Final", `${Math.round(route.end_altitude_m)} m`)}
      </div>
    </article>
  `;
}

function renderImport() {
  return `
    <section class="page-section editor-page">
      <header class="page-header editor-hero">
        <div><span class="eyebrow">Diseña tu próximo reto</span><h2>Crear ruta</h2><p>${state.draft.name ? escapeHtml(state.draft.name) : "Importa una altimetría o construye el recorrido tramo a tramo."}</p></div>
        <button data-action="close-route">Cerrar</button>
      </header>
      <div class="upload-panel">
        <label class="dropzone" data-dropzone for="image-file">
          <input type="file" id="image-file" accept="image/png,image/jpeg,image/webp" />
          <span class="upload-icon">+</span>
          <strong data-upload-name>Arrastra una imagen aquí</strong>
          <span>o haz click para seleccionar un perfil de altimetría</span>
          <small>PNG, JPG o WebP</small>
        </label>
        <button data-action="analyze-image" ${state.busyText ? "disabled" : ""}>Analizar imagen</button>
      </div>
      ${renderRouteForm(state.draft)}
      <div class="chart-shell"><canvas class="chart" data-chart="draft"></canvas></div>
      <div class="bottom-actions">
        <button class="primary large-action" data-action="save-draft" ${state.busyText ? "disabled" : ""}>Guardar ruta</button>
      </div>
    </section>
  `;
}

function renderRouteModal() {
  const route = state.selectedRoute;
  return `
    <div class="modal-backdrop" data-action="close-route-modal">
      <section class="modal" role="dialog" aria-modal="true" aria-label="Editar ruta" data-modal-panel>
        <header class="page-header modal-header">
          <div>
            <span class="eyebrow">Editar ruta</span>
            <h2>${escapeHtml(route.name)}</h2>
            <p>${route.distance_km.toFixed(2)} km · ${Math.round(route.elevation_gain_m)} m+ · ${route.avg_grade_percent.toFixed(1)}% media · ${route.max_grade_percent.toFixed(1)}% máx.</p>
          </div>
          <div class="actions">
            <button data-action="duplicate-route">Duplicar</button>
            ${route.is_owner ? `<button data-action="delete-route">Eliminar</button>
            <button class="${state.routeDirty ? "" : "hidden"}" data-action="update-route">Guardar cambios</button>` : ""}
            <button data-action="close-route-modal">Cerrar</button>
          </div>
        </header>
        ${renderRouteForm(state.draft)}
        <div class="chart-shell"><canvas class="chart" data-chart="selected"></canvas></div>
      </section>
    </div>
  `;
}

function renderBusyOverlay() {
  return `
    <div class="busy-overlay" role="status" aria-live="polite" aria-modal="true">
      <div class="busy-dialog">
        <div class="spinner" aria-hidden="true"></div>
        <strong>${escapeHtml(state.busyText)}</strong>
        <span>No cierres esta pantalla hasta que termine.</span>
      </div>
    </div>
  `;
}

function renderTraining() {
  const route = state.selectedRoute;
  if (!route) return `<div class="empty-state">Selecciona una ruta.</div>`;
  if (!state.training) resetTraining();
  const t = state.training;
  const segment = trainingSegment(route, t.km);
  const realGrade = segment?.grade_percent ?? 0;
  const trainerGrade = trainerClient?.lastGrade;
  const gradeText = trainerGrade == null ? "—" : trainerGrade.toFixed(1) + "%";
  const altitude = interpolateAltitude(segment, t.km, route.start_altitude_m);
  const paused = !hasLiveTrainerData() || t.speed < 0.05;
  const progress = route.distance_km > 0 ? Math.min(100, (t.km / route.distance_km) * 100) : 0;
  const cadence = paused ? 0 : Math.round(state.trainer.metrics.cadence_rpm);
  const power = paused || !hasFreshPower() ? 0 : Math.round(state.trainer.metrics.power_w);
  const connectDisabled = state.trainer.connecting || state.trainer.connected;
  const saveDisabled = t.samples.length ? "" : "disabled";
  let rideStatus = t.activityId ? "Continuando actividad parcial" : "Preparada";
  if (t.samples.length > (state.resumeActivity?.samples.length ?? 0)) rideStatus = "En pausa";
  if (t.running) rideStatus = paused ? "Pausada" : "En marcha";
  if (t.running && !hasLiveTrainerData()) rideStatus = "Esperando datos del rodillo";
  if (t.ramp === 0) rideStatus = "Pedalea para continuar";
  if (recovery) rideStatus = state.trainer.status;
  return `
    <section class="page-section training-page">
      <header class="page-header training-hero">
        <div><span class="eyebrow">Entrenamiento</span><h2>${escapeHtml(route.name)}</h2><p>${rideStatus} · real ${realGrade.toFixed(1)}% · rodillo <span data-trainer-grade>${gradeText}</span></p></div>
        <div class="actions">
          ${!route.reconstruction && route.is_owner ? `<button data-action="edit-route" ${t.running || t.samples.length ? "disabled" : ""}>Editar</button>` : ""}
          <button data-action="close-route">Cerrar</button>
          <button data-action="connect-trainer" ${connectDisabled ? "disabled" : ""}>${state.trainer.connecting ? "Conectando..." : state.trainer.connected ? "Rodillo conectado" : "Conectar rodillo"}</button>
          <button data-action="toggle-training" ${state.trainer.connected || t.running ? "" : "disabled"}>${t.running ? "Pausar manual" : "Iniciar"}</button>
          <button data-action="save-partial" ${saveDisabled}>Guardar parcial</button>
          <button class="primary" data-action="save-completed" ${saveDisabled}>Terminar</button>
        </div>
      </header>
      <div class="training-layout">
        <div class="training-main">
          ${route.reconstruction ? "" : `<div class="training-status">
            <div class="progress-header"><span>${t.km.toFixed(2)} / ${route.distance_km.toFixed(2)} km</span><strong>${progress.toFixed(0)}%</strong></div>
            <div class="progress-track"><div class="progress-fill" style="--progress: ${progress}%"></div></div>
          </div>`}
          ${route.reconstruction ? renderClimb(route, t, cadence, power, rideStatus) : `
            <section class="ride-panel">
              <div class="chart-shell"><canvas class="chart" data-chart="training"></canvas></div>
              <div class="ride-controls">
                <div><strong>${route.distance_km.toFixed(2)} km · +${Math.round(route.elevation_gain_m)} m</strong><span>${route.segments.length} tramos</span></div>
                <div class="grade-summary">Pendiente media <strong>${averageGrade({stats:route})}</strong></div>
              </div>
            </section>`}
          <div class="metrics">
            ${metric("Tiempo activo", formatSeconds(t.activeSeconds))}
            ${metric("Tiempo total", formatSeconds(t.elapsed))}
            ${metric("Altitud virtual", `${Math.round(altitude)} m`)}
            ${metric("Desnivel", `${Math.max(0, Math.round(altitude - route.start_altitude_m))} m`)}
          </div>
        </div>
        <aside class="training-side">
          ${route.reconstruction ? renderRecords(route.reconstruction.climb.id, t) : ""}
          <div class="panel trainer-panel">
            <span class="eyebrow">Conexion FTMS</span>
            <strong>${escapeHtml(state.trainer.status)}</strong>
            <p>${state.trainer.connected ? trainerControlSummary() : "Usa Chrome o Edge y conecta un rodillo Bluetooth FTMS."}</p>
            ${state.trainer.connected || recovery ? `<button data-action="disconnect-trainer">${recovery ? "Cancelar reconexión" : "Desconectar"}</button>` : ""}
          </div>
          <div class="metrics">
            ${metric("Velocidad", `${t.speed.toFixed(1)} km/h`)}
            ${metric("Cadencia", `${cadence} rpm`)}
            ${metric("Potencia", `${power} W`)}
            ${currentFtp() ? metric("Zona", t.zone ? `${t.zone.code} ${t.zone.label}` : "—") : ""}
            ${metric("Pendiente del rodillo", `<span data-trainer-grade>${gradeText}</span>`)}
          </div>
        </aside>
      </div>
    </section>
  `;
}

function renderActivities() {
  const totalKm = state.activities.reduce((sum, activity) => sum + activity.distance_km, 0);
  const totalElevation = state.activities.reduce((sum, activity) => sum + activity.completed_elevation_m, 0);
  const maxPower = state.activities.reduce((max, activity) => Math.max(max, activity.max_power_w), 0);
  const cards = state.activities.map((activity) => `
    <article class="card activity-card" data-open-activity="${activity.id}" role="button" tabindex="0">
      <div class="activity-card-accent" aria-hidden="true"></div>
      <div class="card-top">
        <div>
          <span class="eyebrow">${new Date(activity.started_at).toLocaleDateString("es-ES")}</span>
          <h3>${escapeHtml(activity.route_name)}</h3>
          <p>${formatSeconds(activity.active_seconds)} activo · ${formatSeconds(activity.total_seconds)} total</p>
        </div>
        <div class="activity-statuses">
          <span class="status-chip ${activity.status === "partial" ? "partial" : ""}">${activity.status === "completed" ? "Completada" : "Parcial"}</span>
          ${renderStravaActivityBadge(activity)}
        </div>
      </div>
      <div class="activity-stats">
        ${statPill("Distancia", `${activity.distance_km.toFixed(2)} km`)}
        ${statPill("Potencia", `${activity.avg_power_w} W`)}
        ${statPill("Pendiente", formatActivityGrade(activity))}
        ${statPill("Velocidad", `${activity.avg_speed_kph.toFixed(1)} km/h`)}
      </div>
    </article>
  `).join("");
  return `
    <section class="page-section activities-page">
      <header class="page-header activities-hero">
        <div><span class="eyebrow">Cada kilómetro cuenta</span><h2>Actividades</h2><p>${state.activities.length} entrenamientos guardados · Revive tus sesiones y descarga todos sus datos.</p></div>
        <span class="header-illustration activity-illustration" aria-hidden="true"><svg viewBox="0 0 220 100"><path d="M9 74h31l12-30 18 42 19-58 23 46h42l15-31 19 31h24"/><circle cx="190" cy="27" r="7"/></svg></span>
      </header>
      <div class="dashboard-strip">
        ${metric("Actividades", state.activities.length)}
        ${metric("Kilometros", `${totalKm.toFixed(1)} km`)}
        ${metric("Desnivel", `${Math.round(totalElevation)} m+`)}
        ${metric("Mayor potencia", `${maxPower} W`)}
      </div>
      ${renderFtpSuggestion()}
      <div class="grid-list">${cards}</div>
      ${state.activities.length ? "" : `<div class="empty-state"><strong>No hay actividades guardadas</strong><button class="primary" data-view-action="routes">Ver rutas</button></div>`}
    </section>
  `;
}

function renderActivityModal() {
  const detail = state.selectedActivity;
  const activity = detail.activity;
  return `
    <div class="modal-backdrop" data-action="close-activity-modal">
      <section class="modal" role="dialog" aria-modal="true" aria-label="Detalle de actividad" data-modal-panel>
      <header class="page-header modal-header">
        <div><span class="eyebrow">Detalle de actividad</span><h2>${escapeHtml(activity.route_name)}</h2><p>${activity.status === "completed" ? "Completada" : "Parcial"} · ${activity.distance_km.toFixed(2)} km · ${formatSeconds(activity.active_seconds)}</p></div>
        <div class="actions">
          ${activity.status === "partial" && state.selectedRoute ? `<button class="primary" data-action="resume-activity">${state.selectedRoute.reconstruction ? "Continuar en 3D" : "Continuar"}</button>` : ""}
          <button class="danger" data-action="delete-current-activity">Eliminar</button>
          <button data-action="close-activity-modal">Cerrar</button>
        </div>
      </header>
      ${state.selectedRoute ? `<div class="chart-shell"><canvas class="chart" data-chart="activity"></canvas></div>` : `<p class="notice">La ruta original ya no está disponible. Tu actividad y todos sus datos se conservan y puedes descargarlos.</p>`}
      <div class="metrics">
        ${metric("Potencia media", `${activity.avg_power_w} W`)}
        ${metric("Potencia máxima", `${activity.max_power_w} W`)}
        ${metric("Cadencia media", `${activity.avg_cadence_rpm} rpm`)}
        ${metric("Velocidad media", `${activity.avg_speed_kph.toFixed(1)} km/h`)}
        ${metric("Tiempo total", formatSeconds(activity.total_seconds))}
        ${metric("Desnivel virtual", `${Math.round(activity.completed_elevation_m)} m`)}
      </div>
      ${renderStravaActivityMessage(activity)}
      <div class="integration-result activity-export">
        <div>
          <strong>Descarga de datos</strong>
          <p>${detail.samples.length ? "Archivo TCX con tiempo, distancia, velocidad, cadencia, potencia y altitud virtual. No necesitas conectar Strava para descargarlo." : "Esta actividad no tiene datos registrados para exportar."}</p>
          <a href="https://www.strava.com/upload/select" target="_blank" rel="noopener noreferrer">Importar archivo en Strava</a>
        </div>
        <button class="primary" data-action="download-activity-tcx" ${detail.samples.length ? "" : "disabled"}>Descargar TCX</button>
      </div>
      </section>
    </div>
  `;
}

function renderSettings() {
  const s = state.settings;
  const keyStatus = s.openai_api_key_configured ? "Hay una clave guardada. Escribe otra solo para reemplazarla." : "No hay ninguna clave guardada.";
  return `
    <section class="page-section settings-page">
      <header class="page-header settings-hero">
        <div><span class="eyebrow">Tu experiencia, a tu medida</span><h2>Ajustes</h2><p>Configura el rodillo, las integraciones y el comportamiento de la simulación.</p></div>
        <button class="primary" data-action="save-settings">Guardar ajustes</button>
      </header>
      ${renderTrainerSettingsPanel()}
      ${renderStravaSettingsPanel()}
      <div class="panel form-grid settings-panel">
        ${s.can_manage_import_key ? `<label class="wide">Clave de OpenAI para todos los usuarios<input type="password" name="openai_api_key" value="" autocomplete="off" placeholder="${s.openai_api_key_configured ? "Clave guardada" : "sk-..."}" /><small>${keyStatus}</small></label>
        <label class="check wide"><input type="checkbox" name="clear_openai_api_key" /> Eliminar la clave compartida de OpenAI</label>` : ""}
        <div class="wide"><span class="eyebrow">Simulación de ruta</span><p>La velocidad virtual depende de los vatios, el peso y la pendiente real. La dificultad y los límites solo cambian la resistencia en los pedales.</p></div>
        <label>Peso ciclista (kg)<input type="number" required min="20" max="300" step="0.1" name="rider_weight_kg" value="${s.rider_weight_kg}" /><small>También se utiliza en el cálculo de W/kg.</small></label>
        <label>Peso de la bici (kg)<input type="number" required min="1" max="80" step="0.1" name="bike_weight_kg" value="${s.bike_weight_kg}" /><small>Incluye el equipo que llevas en la bici.</small></label>
        <label>Dificultad · <output data-difficulty>${s.trainer_difficulty} %</output><input type="range" min="0" max="100" step="1" name="trainer_difficulty" value="${s.trainer_difficulty}" /><small>Al 50 %, una subida del 12 % se siente como un 6 %.</small></label>
        <label>Máximo de subida (%)<input type="number" min="0" max="50" step="0.1" name="trainer_max_grade" placeholder="Automático" value="${s.trainer_max_grade || ""}" /><small>Déjalo vacío para usar el perfil detectado. Si no se reconoce, indica el máximo de tu modelo.</small></label>
        <label>Máximo de bajada (%)<input type="number" min="0" max="50" step="0.1" name="trainer_descent_limit" placeholder="Automático" value="${s.trainer_descent_limit || ""}" /><small>Vacío para ajustar al rodillo. Usa 5 para limitar la orden al −5 %. La gravedad se mantiene.</small></label>
        <label class="check settings-row-start"><input type="checkbox" name="enable_negative_grades" ${s.enable_negative_grades ? "checked" : ""} /> Enviar pendientes negativas al rodillo</label>
      </div>
      ${state.config.auth_enabled ? `
        <div class="panel form-grid password-panel">
          <label class="wide">${state.passwordRecovery ? "Elige tu nueva contraseña" : "Nueva contraseña"}<input type="password" name="new_password" minlength="8" autocomplete="new-password" /></label>
          <button data-action="change-password">Cambiar contraseña</button>
        </div>
      ` : ""}
    </section>
  `;
}

function renderStravaSettingsPanel() {
  const connection = state.strava || { configured: false, connected: false };
  if (!connection.configured) return "";
  if (connection.connected) {
    return `
      <div class="panel integration-panel">
        <div>
          <span class="eyebrow">Strava</span>
          <h3>${escapeHtml(connection.athlete_name || "Cuenta conectada")}</h3>
          <p>Las actividades completadas se subirán automáticamente como bici estática con los datos registrados por el rodillo.</p>
        </div>
        <div class="integration-actions">
          <span class="status-chip">Conectado</span>
          <button data-action="disconnect-strava">Desconectar</button>
        </div>
      </div>
    `;
  }
  return `
    <div class="panel integration-panel">
      <div>
        <span class="eyebrow">Strava</span>
        <h3>Publica tus actividades automáticamente</h3>
        <p>Se enviarán distancia, velocidad, cadencia, potencia y altitud virtual cuando marques una actividad como completada.</p>
      </div>
      <button class="primary" data-action="connect-strava">Conectar con Strava</button>
    </div>
  `;
}

function renderStravaActivityBadge(activity) {
  if (activity.strava_status === "ready") return `<span class="status-chip strava-ready">En Strava</span>`;
  if (activity.strava_status === "pending") return `<span class="status-chip partial">Enviando a Strava</span>`;
  if (activity.strava_status === "error") return `<span class="status-chip strava-error">Error Strava</span>`;
  return "";
}

function renderStravaActivityMessage(activity) {
  if (activity.strava_status === "ready" && activity.strava_activity_id) {
    return `<div class="integration-result success"><strong>Publicada en Strava</strong><a href="https://www.strava.com/activities/${encodeURIComponent(activity.strava_activity_id)}" target="_blank" rel="noreferrer">Abrir actividad</a></div>`;
  }
  if (activity.strava_status === "pending") {
    return `<div class="integration-result"><strong>Enviada a Strava</strong><span>Strava está terminando de procesarla.</span></div>`;
  }
  if (activity.strava_status === "error") {
    return `<div class="integration-result error"><strong>No se ha podido publicar en Strava</strong><span>${escapeHtml(activity.strava_error || "Error desconocido.")}</span></div>`;
  }
  return "";
}

function renderProfile() {
  const t = state.profileTest;
  if (t.running) return `<section class="page-section profile-page">${renderRunningTest(t)}</section>`;
  const ftp = currentFtp();
  const s = state.settings;
  const details = [`${(ftp / s.rider_weight_kg).toFixed(2)} W/kg`, formatFtpMethod(s.ftp_method), s.ftp_updated_at && formatAge(s.ftp_updated_at)];
  return `
    <section class="page-section profile-page">
      <header class="page-header profile-hero">
        <div>
          <span class="eyebrow">Tu FTP</span>
          <h2>${ftp ? `${ftp} W` : "Sin medir"}</h2>
          <p>${ftp ? details.filter(Boolean).map(escapeHtml).join(" · ") : "Haz un test o escribe tu FTP si ya lo conoces. Con él se calculan tus zonas."}</p>
        </div>
        <form class="profile-form" novalidate>
          <label class="profile-name">Nombre público<input type="text" maxlength="24" autocomplete="nickname" name="profile_name" value="${escapeHtml(s.display_name)}" placeholder="Ej. Ana G." /><small>Se ve en los mejores tiempos de cada puerto.</small></label>
          <label>FTP (W)<input type="number" inputmode="numeric" ${ftp ? "required" : ""} min="1" max="999" step="1" name="profile_ftp" value="${ftp || ""}" placeholder="Ej. 220" /></label>
          <label>Peso (kg)<input type="number" inputmode="decimal" required min="20" max="300" step="0.1" name="profile_weight" value="${s.rider_weight_kg}" /></label>
          <button>Guardar</button>
        </form>
      </header>
      ${t.result ? renderFtpResult(t) : ""}
      ${renderFtpSuggestion()}
      ${ftp ? `<div class="profile-layout">${renderPowerZones(ftp)}${renderFtpHistory()}</div>` : ""}
      ${renderFtpTestPanel(t)}
    </section>
  `;
}

function renderFtpTestPanel(t) {
  const { connected, connecting, features } = state.trainer;
  const start = rampStartPower();
  const option = (mode, title, duration, text) => `
    <button class="test-option" aria-pressed="${t.mode === mode}" data-action="select-ftp-test" data-test-mode="${mode}">
      <span><strong>${title}</strong><small>${duration}</small></span>
      <span>${text}</span>
    </button>`;
  return `
    <div class="panel ftp-test-panel">
      <div class="panel-heading">
        <h3>Medir tu FTP</h3>
        <p>${escapeHtml(t.message || "Repite siempre el mismo test para poder comparar resultados.")}</p>
      </div>
      <div class="test-options">
        ${option("ramp", "Ramp test", "Unos 20 min", `5 min de calentamiento. Después ${start} W y ${rampStepPower()} W más cada minuto, hasta que no puedas seguir. Tu FTP es el 75 % del mejor minuto.`)}
        ${option("twenty", "20 minutos", "30 min", "10 min de calentamiento y 20 min a la potencia más alta que puedas mantener, sin objetivo del rodillo. Tu FTP es el 95 % de la media.")}
      </div>
      <div class="test-footer">
        <p>${connected
          ? `${escapeHtml(connectedTrainerName())} · <span data-live="power"></span> · <span data-live="cadence"></span>${features?.targetPower === false ? "<br>No anuncia modo ERG. Tendrás que ajustar tú la potencia al objetivo." : ""}`
          : escapeHtml(connecting ? state.trainer.status : "Conecta el rodillo para empezar.")}</p>
        <div class="actions">
          ${connected || recovery ? `<button data-action="disconnect-trainer">Desconectar</button>` : ""}
          ${connected
            ? `<button class="primary" data-action="start-ftp-test">Iniciar ${formatFtpMethod(t.mode)}</button>`
            : `<button class="primary" data-action="connect-trainer" ${connecting ? "disabled" : ""}>${connecting ? "Conectando..." : "Conectar rodillo"}</button>`}
        </div>
      </div>
    </div>
  `;
}

function renderRunningTest(t) {
  return `
    <div class="panel running-test">
      <div class="panel-heading">
        <h3>${formatFtpMethod(t.mode)}${t.phase === "warmup" ? " · Calentamiento" : ""}</h3>
        <p data-live="message"></p>
      </div>
      <div class="running-power">
        <div><span>Potencia</span><strong data-live="power"></strong></div>
        <div><span>Objetivo</span><strong data-live="target"></strong></div>
        <div><span>Cadencia</span><strong data-live="cadence"></strong></div>
      </div>
      <div class="running-progress">
        <strong data-live="next"></strong>
        <div class="progress-track"><div class="progress-fill" data-live-progress></div></div>
      </div>
      <div class="test-footer">
        <p>Total <span data-live="elapsed"></span> · FTP estimado <span data-live="estimate"></span></p>
        <div class="actions">
          <button class="danger" data-action="cancel-ftp-test">Cancelar test</button>
          ${t.mode === "ramp" && t.phase === "test" ? `<button class="primary" data-action="finish-ftp-test">No puedo más</button>` : ""}
        </div>
      </div>
    </div>
  `;
}

// Trainer data arrives several times a second. Replacing the page each time
// would swallow clicks and wipe the fields being edited, so only change text.
function updateProfileLive() {
  const t = state.profileTest;
  const { power_w, cadence_rpm } = state.trainer.metrics;
  const ramp = t.mode === "ramp" && t.phase === "test";
  const length = ramp ? 60 : t.phase === "test" ? 1200 : t.mode === "ramp" ? 300 : 600;
  const done = t.phaseElapsed % length;
  const left = formatSeconds(length - done);
  const estimate = estimateFtp(t.mode, t.samples).ftp;
  const values = {
    power: `${Math.round(hasFreshPower() ? Math.max(0, power_w) : 0)} W`,
    cadence: `${Math.round(cadence_rpm)} rpm`,
    target: t.targetPowerW ? `${t.targetPowerW} W` : "Libre",
    message: t.waiting ? "Esperando datos del rodillo. El tiempo está en pausa." : t.message,
    next: ramp ? `${t.targetPowerW + rampStepPower()} W en ${left}` : t.phase === "test" ? `Quedan ${left}` : `El test empieza en ${left}`,
    elapsed: formatSeconds(t.elapsed),
    estimate: estimate ? `${estimate} W` : "—"
  };
  app.querySelectorAll("[data-live]").forEach((node) => {
    const text = values[node.dataset.live];
    if (node.textContent !== text) node.textContent = text;
  });
  app.querySelector("[data-live-progress]")?.style.setProperty("--progress", `${done / length * 100}%`);
}

function renderFtpResult(t) {
  const { result, previousFtp, saved } = t;
  const change = result.ftp_w - previousFtp;
  const source = result.method === "ramp" ? "en tu mejor minuto" : "de media en 20 min";
  return `
    <div class="integration-result ftp-result ${saved ? "success" : "error"}">
      <div>
        <strong>${result.ftp_w} W de FTP${previousFtp && change ? ` · ${formatChange(change)}` : ""}</strong>
        <p>${formatFtpMethod(result.method)} · ${result.source_power_w} W ${source}. ${saved ? "Tus zonas ya usan este valor." : "No se ha podido guardar."}</p>
      </div>
      ${saved
        ? `<button data-remove-ftp="${escapeAttr(result.completed_at)}">Descartar</button>`
        : `<button class="primary" data-action="retry-ftp-save">Reintentar</button>`}
    </div>
  `;
}

function renderPowerZones(ftp) {
  const scale = 1.5;
  const rows = powerZones(ftp).map((zone) => {
    const last = zone.to === Infinity;
    const percent = value => Math.round(value * 100);
    const range = last ? `Más de ${percent(zone.from)} %` : `${zone.from ? `${percent(zone.from) + 1}–` : "Hasta "}${percent(zone.to)} %`;
    const watts = last ? `${zone.low} W o más` : zone.low ? `${zone.low}–${zone.high} W` : `Hasta ${zone.high} W`;
    return `
      <li>
        <strong>${zone.code}</strong>
        <span>${zone.label}<small>${range}</small></span>
        <i aria-hidden="true" style="--from:${zone.from / scale};--to:${Math.min(1, zone.to / scale)}"></i>
        <b>${watts}</b>
      </li>`;
  }).join("");
  return `
    <div class="panel zones-panel">
      <div class="panel-heading"><h3>Zonas de potencia</h3></div>
      <ul class="zone-list">${rows}</ul>
    </div>
  `;
}

function renderFtpHistory() {
  const history = state.settings.ftp_test_history;
  const rows = history.map((item, i) => {
    const older = history[i + 1];
    const change = older ? item.ftp_w - older.ftp_w : 0;
    const date = item.completed_at ? new Date(item.completed_at).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" }) : "";
    return `
      <li>
        <strong>${Number(item.ftp_w)} W</strong>
        <span>${change ? formatChange(change) : ""}</span>
        <small>${escapeHtml([formatFtpMethod(String(item.method || "")), date].filter(Boolean).join(" · "))}</small>
        <button data-remove-ftp="${escapeAttr(item.completed_at)}" aria-label="Eliminar ${Number(item.ftp_w)} W${date ? ` del ${date}` : ""}" title="Eliminar">×</button>
      </li>`;
  }).join("");
  return `
    <div class="panel history-panel">
      <div class="panel-heading"><h3>Evolución</h3></div>
      ${rows ? `<ul class="ftp-history">${rows}</ul>` : `<p>Aquí verás cada cambio de tu FTP.</p>`}
    </div>
  `;
}

function formatChange(watts) {
  return `${watts > 0 ? "+" : "−"}${Math.abs(watts)} W`;
}

function formatAge(date) {
  const days = Math.max(0, Math.floor((Date.now() - new Date(date)) / 86400000));
  if (days < 1) return "hoy";
  if (days < 14) return `hace ${days} ${days === 1 ? "día" : "días"}`;
  if (days < 90) return `hace ${Math.floor(days / 7)} semanas`;
  return `hace ${Math.floor(days / 30)} meses`;
}

function renderTrainerSettingsPanel() {
  const profile = trainerProfile(state.trainer.deviceInfo, state.settings);
  const limit = Math.min(profile.max, state.trainer.learnedMax ?? Infinity);
  const descent = Math.max(profile.min, state.trainer.learnedMin ?? -Infinity);
  const metrics = state.trainer.metrics;
  const calibrationDisabled = !state.trainer.connected || state.trainer.features?.spinDownControl === false;
  const features = state.trainer.features;
  return `
    <div class="panel trainer-settings-panel">
      <div>
        <span class="eyebrow">Rodillo</span>
        <h3>${escapeHtml(connectedTrainerName())}</h3>
        <p>${escapeHtml(state.trainer.status)}</p>
        ${state.trainer.connected ? `<p>Subida · ${Number.isFinite(limit) ? limit + " % máximo" : "Límite desconocido"} · Bajada · ${Number.isFinite(descent) ? descent + " %" : "Automática"} · Descenso motorizado · ${profile.motor == null ? "Sin identificar" : profile.motor ? "Sí" : "No"}</p>` : ""}
        <p data-connection-stats>${escapeHtml(diagnosticText())}</p>
      </div>
      <div class="trainer-settings-actions">
        <button data-action="connect-trainer" ${state.trainer.connecting || state.trainer.connected ? "disabled" : ""}>${state.trainer.connecting ? "Conectando..." : state.trainer.connected ? "Conectado" : "Conectar rodillo"}</button>
        <button data-action="disconnect-trainer" ${state.trainer.connected || recovery ? "" : "disabled"}>Desconectar</button>
        <button class="primary" data-action="start-calibration" ${calibrationDisabled ? "disabled" : ""}>Calibrar ahora</button>
      </div>
      <div class="metrics" data-live-metrics>
        ${metric("Velocidad", `${Number(metrics.speed_kph || 0).toFixed(1)} km/h`)}
        ${metric("Cadencia", `${Math.round(metrics.cadence_rpm || 0)} rpm`)}
        ${metric("Potencia", `${Math.round(metrics.power_w || 0)} W`)}
        ${metric("Pendiente", formatCapability(features?.simulationParameters))}
        ${metric("ERG", formatCapability(features?.targetPower))}
        ${metric("Calibración", formatCapability(features?.spinDownControl))}
      </div>
    </div>
  `;
}

function renderCalibrationModal() {
  const c = state.calibration;
  const targetSpeedLabel = formatCalibrationSpeedTarget(c);
  const currentSpeed = Number(state.trainer.metrics.speed_kph || 0).toFixed(1);
  return `
    <div class="modal-backdrop" data-action="close-calibration">
      <section class="modal calibration-modal" role="dialog" aria-modal="true" aria-label="Calibrar rodillo" data-modal-panel>
        <header class="page-header">
          <div>
            <span class="eyebrow">Calibracion</span>
            <h2>${escapeHtml(connectedTrainerName())}</h2>
            <p>${escapeHtml(c.message)}</p>
          </div>
          <button data-action="close-calibration">Cerrar</button>
        </header>
        <div class="calibration-steps">
          ${calibrationStep("1", "Acelera progresivamente", `Lleva la bici hasta ${targetSpeedLabel}.`, c.step === "accelerate")}
          ${calibrationStep("2", "Deja de pedalear", "Cuando la app lo indique, deja que el rodillo se pare solo.", c.step === "coast")}
          ${calibrationStep("3", "Espera el resultado", "No toques el freno ni vuelvas a pedalear hasta que termine.", c.step === "waiting")}
        </div>
        <div class="metrics">
          ${metric("Velocidad actual", `${currentSpeed} km/h`)}
          ${metric("Velocidad objetivo", targetSpeedLabel)}
          ${metric("Estado", escapeHtml(c.status))}
          ${metric("Resultado", escapeHtml(c.result || "Pendiente"))}
        </div>
        <div class="bottom-actions">
          <button class="primary" data-action="start-calibration-command" ${c.running ? "disabled" : ""}>${c.running ? "Calibrando..." : "Iniciar secuencia"}</button>
        </div>
      </section>
    </div>
  `;
}

function calibrationStep(number, title, description, active) {
  return `
    <div class="calibration-step ${active ? "active" : ""}">
      <span>${number}</span>
      <div><strong>${title}</strong><p>${description}</p></div>
    </div>
  `;
}

function renderRouteForm(draft) {
  const calculated = calculateRouteFromSegments(draft);
  const rows = draft.segments.map((segment, index) => `
    <div class="segment-row" data-segment="${index}">
      ${numberInput("Del km", "start_km", segment.start_km)}
      ${numberInput("Al km", "end_km", segment.end_km)}
      ${numberInput("Altitud inicial (m)", "start_altitude_m", segment.start_altitude_m)}
      ${numberInput("Altitud final (m)", "end_altitude_m", segment.end_altitude_m)}
      <div class="readonly-field"><span>Pendiente</span><strong data-segment-grade="${index}">${calculateSegmentGrade(segment).toFixed(1)}%</strong></div>
      <button class="danger small" data-delete-segment="${index}" type="button">Eliminar</button>
    </div>
  `).join("");
  return `
    <fieldset class="panel route-editor" id="route-form">
      <legend class="sr-only">Editar ruta</legend>
      <div class="form-grid">
        <label class="wide">Nombre<input name="name" value="${escapeAttr(draft.name)}" /></label>
      </div>
      <div class="summary-grid">
        ${readonlyNumber("Distancia total", `${calculated.distance_km.toFixed(2)} km`)}
        ${readonlyNumber("Desnivel positivo", `${Math.round(calculated.elevation_gain_m)} m`)}
        ${readonlyNumber("Altitud inicial", `${Math.round(calculated.start_altitude_m)} m`)}
        ${readonlyNumber("Altitud final", `${Math.round(calculated.end_altitude_m)} m`)}
        ${readonlyNumber("Pendiente media", `${calculated.avg_grade_percent.toFixed(1)}%`)}
        ${readonlyNumber("Pendiente máxima", `${calculated.max_grade_percent.toFixed(1)}%`)}
      </div>
      <div class="segments-header">
        <div>
          <h3>Segmentos</h3>
          <p>${draft.segments.length} tramos</p>
        </div>
        <button data-action="add-segment" type="button">Añadir segmento</button>
      </div>
      <div class="segments-table">${rows}</div>
    </fieldset>
  `;
}

function bindEvents() {
  document.querySelector("[name=trainer_difficulty]")?.addEventListener("input", event => {
    document.querySelector("[data-difficulty]").textContent = event.target.value + " %";
  });
  document.querySelectorAll("[data-action='logout']").forEach((button) => button.addEventListener("click", logout));
  document.querySelectorAll("[data-view-action]").forEach((el) => el.addEventListener("click", () => navigateToView(el.dataset.viewAction)));
  document.querySelectorAll("[data-open-route]").forEach((el) => el.addEventListener("click", async () => {
    await withLoading("Cargando ruta...", async () => {
      state.selectedRoute = await api(`/api/routes/${el.dataset.openRoute}`);
      beginTraining();
    });
  }));
  document.querySelectorAll("[data-open-route]").forEach((el) => el.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    el.click();
  }));
  document.querySelectorAll("[data-open-activity]").forEach((el) => el.addEventListener("click", async () => {
    await withLoading("Cargando actividad...", async () => {
      state.selectedActivity = await api(`/api/activities/${el.dataset.openActivity}`);
      state.selectedRoute = null;
      if (state.selectedActivity.activity.route_id) {
        try {
          state.selectedRoute = await api(`/api/routes/${state.selectedActivity.activity.route_id}`);
          const climb = climbFor(state.selectedRoute);
          if (climb) {
            const reconstruction = await climbProfile(climb);
            state.selectedRoute = { ...state.selectedRoute, reconstruction };
          }
        } catch (error) {
          if (error.status !== 404) throw error;
        }
      }
      state.activityModalOpen = true;
    });
  }));
  document.querySelectorAll("[data-open-activity]").forEach((el) => el.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    el.click();
  }));
  document.querySelectorAll("#route-form input").forEach((input) => input.addEventListener("input", syncDraftFromForm));
  document.querySelectorAll("[data-delete-segment]").forEach((el) => el.addEventListener("click", () => {
    deleteSegment(Number(el.dataset.deleteSegment));
  }));
  document.querySelector("[data-action='add-segment']")?.addEventListener("click", () => {
    const draft = currentDraft();
    const last = draft.segments.at(-1);
    draft.segments.push({
      start_km: last?.end_km ?? 0,
      end_km: last?.end_km ?? 0,
      grade_percent: 0,
      start_altitude_m: last?.end_altitude_m ?? 0,
      end_altitude_m: last?.end_altitude_m ?? 0
    });
    if (state.routeModalOpen) state.routeDirty = true;
    render();
  });
  document.querySelector("[data-action='save-draft']")?.addEventListener("click", saveDraft);
  document.querySelector("[data-action='analyze-image']")?.addEventListener("click", analyzeImage);
  bindDropzone();
  document.querySelector("[data-action='update-route']")?.addEventListener("click", updateRoute);
  document.querySelector("[data-action='duplicate-route']")?.addEventListener("click", duplicateRoute);
  document.querySelector("[data-action='delete-route']")?.addEventListener("click", deleteRoute);
  const personal = app.querySelector(".personal-routes");
  personal?.addEventListener("toggle", () => {
    if (personal.isConnected) state.personalOpen = personal.open;
  });
  document.querySelectorAll("[data-climb]").forEach(button => button.onclick = () =>
    withLoading("Cargando puerto 3D…", async () => {
      const climb = climbs.find(c => c.id === button.dataset.climb);
      const reconstruction = await climbProfile(climb);
      state.selectedRoute = { ...climb.stats, name: climb.name, start_altitude_m: reconstruction.points[0][2], reconstruction };
      loadRecords(climb.id);
      beginTraining();
    }));
  document.querySelector("[data-action='close-route']")?.addEventListener("click", () => {
    const personal = state.view === "import" || !state.selectedRoute?.reconstruction;
    navigateToView(state.resumeActivity ? "activities" : "routes", personal);
  });
  document.querySelector("[data-action='edit-route']")?.addEventListener("click", () => {
    state.draft = routeToDraft(state.selectedRoute);
    state.routeDirty = false;
    state.routeModalOpen = true;
    render();
  });
  bindClimbPreview();
  document.querySelectorAll("[data-ghost]").forEach((button) => button.addEventListener("click", () => {
    toggleGhost(Number(button.dataset.ghost));
  }));
  document.querySelector("[data-action='retry-records']")?.addEventListener("click", () => {
    loadRecords(state.selectedRoute.reconstruction.climb.id);
    render();
  });
  document.querySelector("[data-action='all-records']")?.addEventListener("click", () => {
    state.allRecords = !state.allRecords;
    render();
  });
  document.querySelector("[data-action='choose-name']")?.addEventListener("click", () => navigateToView("profile"));
  document.querySelectorAll("[data-action='close-route-modal']").forEach((el) => el.addEventListener("click", (event) => {
    if (event.currentTarget.classList.contains("modal-backdrop") && event.target.closest("[data-modal-panel]")) return;
    state.routeModalOpen = false;
    state.routeDirty = false;
    render();
  }));
  document.querySelectorAll("[data-action='close-activity-modal']").forEach((el) => el.addEventListener("click", (event) => {
    if (event.currentTarget.classList.contains("modal-backdrop") && event.target.closest("[data-modal-panel]")) return;
    state.activityModalOpen = false;
    render();
  }));
  document.querySelectorAll("[data-action='toggle-training']").forEach((el) => el.addEventListener("click", toggleTraining));
  document.querySelector("[data-action='full-ride']")?.addEventListener("click", () => fullRide.toggle());
  document.querySelectorAll("[data-action='connect-trainer']").forEach((el) => el.addEventListener("click", connectTrainer));
  document.querySelector("[data-action='disconnect-trainer']")?.addEventListener("click", disconnectTrainer);
  document.querySelector("[data-action='start-calibration']")?.addEventListener("click", openCalibrationModal);
  document.querySelector("[data-action='start-calibration-command']")?.addEventListener("click", startCalibrationCommand);
  document.querySelectorAll("[data-action='close-calibration']").forEach((el) => el.addEventListener("click", (event) => {
    if (event.currentTarget.classList.contains("modal-backdrop") && event.target.closest("[data-modal-panel]")) return;
    state.calibration.open = false;
    render();
  }));
  document.querySelector("[data-action='save-partial']")?.addEventListener("click", () => saveActivity("partial"));
  document.querySelector("[data-action='save-completed']")?.addEventListener("click", () => saveActivity("completed"));
  document.querySelector("[data-action='resume-activity']")?.addEventListener("click", resumeActivity);
  document.querySelector("[data-action='download-activity-tcx']")?.addEventListener("click", downloadActivityTcx);
  document.querySelector("[data-action='delete-current-activity']")?.addEventListener("click", async () => {
    if (state.selectedActivity) await deleteActivity(state.selectedActivity.activity.id);
  });
  document.querySelectorAll("[data-action='select-ftp-test']").forEach((el) => el.addEventListener("click", () => {
    if (state.profileTest.running) return;
    state.profileTest.mode = el.dataset.testMode;
    render();
  }));
  document.querySelector("[data-action='start-ftp-test']")?.addEventListener("click", startFtpTest);
  document.querySelector("[data-action='finish-ftp-test']")?.addEventListener("click", () => finishFtpTest("manual"));
  document.querySelector("[data-action='cancel-ftp-test']")?.addEventListener("click", cancelFtpTest);
  document.querySelector("[data-action='retry-ftp-save']")?.addEventListener("click", saveTestResult);
  document.querySelector("[data-action='use-ftp-suggestion']")?.addEventListener("click", applyFtpSuggestion);
  document.querySelector("[data-action='dismiss-ftp-suggestion']")?.addEventListener("click", () => {
    markFtpSuggestionSeen();
    render();
  });
  document.querySelectorAll("[data-remove-ftp]").forEach((el) => el.addEventListener("click", () => removeFtpEntry(el.dataset.removeFtp)));
  document.querySelector(".profile-form")?.addEventListener("submit", saveProfile);
  document.querySelector("[data-action='save-settings']")?.addEventListener("click", saveSettings);
  document.querySelector("[data-action='connect-strava']")?.addEventListener("click", connectStrava);
  document.querySelector("[data-action='disconnect-strava']")?.addEventListener("click", disconnectStrava);
  document.querySelector("[data-action='change-password']")?.addEventListener("click", changePassword);
}

function bindDropzone() {
  const dropzone = document.querySelector("[data-dropzone]");
  const fileInput = document.querySelector("#image-file");
  const fileName = document.querySelector("[data-upload-name]");
  if (!dropzone || !fileInput || !fileName) return;

  const updateFileName = () => {
    const file = fileInput.files?.[0];
    fileName.textContent = file ? file.name : "Arrastra una imagen aquí";
    dropzone.classList.toggle("has-file", Boolean(file));
  };

  fileInput.addEventListener("change", updateFileName);

  ["dragenter", "dragover"].forEach((eventName) => {
    dropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropzone.classList.add("dragging");
    });
  });

  ["dragleave", "dragend"].forEach((eventName) => {
    dropzone.addEventListener(eventName, () => {
      dropzone.classList.remove("dragging");
    });
  });

  dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropzone.classList.remove("dragging");
    if (!event.dataTransfer?.files?.length) return;
    fileInput.files = event.dataTransfer.files;
    updateFileName();
  });
}

function syncDraftFromForm() {
  const form = document.querySelector("#route-form");
  if (!form) return;
  const target = currentDraft();
  const nameInput = form.querySelector(`[name="name"]`);
  if (nameInput) target.name = nameInput.value;
  form.querySelectorAll("[data-segment]").forEach((row) => {
    const index = Number(row.dataset.segment);
    ["start_km", "end_km", "start_altitude_m", "end_altitude_m"].forEach((name) => {
      target.segments[index][name] = Number(row.querySelector(`[name="${name}"]`).value);
    });
    target.segments[index].grade_percent = calculateSegmentGrade(target.segments[index]);
  });
  applyRouteCalculations(target);
  if (state.routeModalOpen) {
    state.routeDirty = true;
    document.querySelector("[data-action='update-route']")?.classList.remove("hidden");
  }
  updateCalculatedFields(target);
  drawCharts();
}

function currentDraft() {
  return state.draft;
}

function deleteSegment(index) {
  const draft = currentDraft();
  if (draft.segments.length <= 1) {
    showMessage("La ruta necesita al menos un segmento.");
    render();
    return;
  }
  draft.segments.splice(index, 1);
  applyRouteCalculations(draft);
  if (state.routeModalOpen) state.routeDirty = true;
  render();
}

function calculateSegmentGrade(segment) {
  const distanceKm = segment.end_km - segment.start_km;
  if (distanceKm <= 0) return 0;
  return ((segment.end_altitude_m - segment.start_altitude_m) / (distanceKm * 1000)) * 100;
}

function calculateRouteFromSegments(draft) {
  const segments = draft.segments.map((segment) => ({
    ...segment,
    grade_percent: calculateSegmentGrade(segment)
  }));
  const ordered = [...segments].sort((a, b) => a.start_km - b.start_km);
  const valid = ordered.filter((segment) => segment.end_km > segment.start_km);
  const distanceKm = valid.length ? Math.max(...valid.map((segment) => segment.end_km)) : 0;
  const elevationGainM = valid.reduce((sum, segment) => sum + Math.max(0, segment.end_altitude_m - segment.start_altitude_m), 0);
  const startAltitudeM = ordered[0]?.start_altitude_m ?? 0;
  const endAltitudeM = ordered.length ? ordered[ordered.length - 1].end_altitude_m : 0;
  const avgGradePercent = distanceKm > 0 ? (elevationGainM / (distanceKm * 1000)) * 100 : 0;
  const maxGradePercent = valid.length ? Math.max(...valid.map((segment) => segment.grade_percent), 0) : 0;
  return {
    ...draft,
    distance_km: round(distanceKm, 2),
    elevation_gain_m: Math.round(elevationGainM),
    start_altitude_m: Math.round(startAltitudeM),
    end_altitude_m: Math.round(endAltitudeM),
    avg_grade_percent: round(avgGradePercent, 2),
    max_grade_percent: round(maxGradePercent, 1),
    segments
  };
}

function applyRouteCalculations(draft) {
  Object.assign(draft, calculateRouteFromSegments(draft));
}

function updateCalculatedFields(draft) {
  document.querySelector("[data-summary='distance_km']")?.replaceChildren(`${draft.distance_km.toFixed(2)} km`);
  document.querySelector("[data-summary='elevation_gain_m']")?.replaceChildren(`${Math.round(draft.elevation_gain_m)} m`);
  document.querySelector("[data-summary='start_altitude_m']")?.replaceChildren(`${Math.round(draft.start_altitude_m)} m`);
  document.querySelector("[data-summary='end_altitude_m']")?.replaceChildren(`${Math.round(draft.end_altitude_m)} m`);
  document.querySelector("[data-summary='avg_grade_percent']")?.replaceChildren(`${draft.avg_grade_percent.toFixed(1)}%`);
  document.querySelector("[data-summary='max_grade_percent']")?.replaceChildren(`${draft.max_grade_percent.toFixed(1)}%`);
  draft.segments.forEach((segment, index) => {
    document.querySelector(`[data-segment-grade="${index}"]`)?.replaceChildren(`${segment.grade_percent.toFixed(1)}%`);
  });
}

function validateRouteDraft(draft) {
  applyRouteCalculations(draft);
  if (!draft.name.trim()) {
    showMessage("Pon un nombre a la ruta antes de guardar.");
    render();
    return false;
  }
  const invalidSegment = draft.segments.find((segment) => segment.end_km <= segment.start_km);
  if (invalidSegment || draft.distance_km <= 0) {
    showMessage("Cada segmento debe tener un km final mayor que el km inicial.");
    render();
    return false;
  }
  return true;
}

async function saveDraft() {
  syncDraftFromForm();
  if (!validateRouteDraft(state.draft)) return;
  await withLoading("Guardando ruta...", async () => {
    state.selectedRoute = await api("/api/routes", { method: "POST", body: JSON.stringify(state.draft) });
    await refresh();
    beginTraining();
  });
}

async function updateRoute() {
  if (!state.selectedRoute?.is_owner) return;
  syncDraftFromForm();
  if (!validateRouteDraft(state.draft)) return;
  await withLoading("Guardando cambios...", async () => {
    state.selectedRoute = await api(`/api/routes/${state.selectedRoute.id}`, { method: "PUT", body: JSON.stringify(state.draft) });
    state.draft = routeToDraft(state.selectedRoute);
    state.routeDirty = false;
    state.routeModalOpen = false;
    await refresh();
  });
}

async function duplicateRoute() {
  await withLoading("Duplicando ruta...", async () => {
    state.selectedRoute = await api(`/api/routes/${state.selectedRoute.id}/duplicate`, { method: "POST" });
    await refresh();
    beginTraining();
  });
}

async function deleteRoute() {
  if (!state.selectedRoute?.is_owner) return;
  await withLoading("Eliminando ruta...", async () => {
    await api(`/api/routes/${state.selectedRoute.id}`, { method: "DELETE" });
    state.selectedRoute = null;
    state.routeModalOpen = false;
    state.routeDirty = false;
    await refresh();
    state.personalOpen = true;
    setView("routes");
  });
}

async function deleteActivity(activityId) {
  await withLoading("Eliminando actividad...", async () => {
    await api(`/api/activities/${activityId}`, { method: "DELETE" });
    if (state.selectedActivity?.activity.id === activityId) {
      state.selectedActivity = null;
      state.selectedRoute = null;
      state.activityModalOpen = false;
    }
    await refresh();
    setView("activities");
  });
}

async function analyzeImage() {
  const file = document.querySelector("#image-file")?.files?.[0];
  if (!file) {
    showMessage("Selecciona primero una imagen.");
    render();
    return;
  }
  const formData = new FormData();
  formData.append("file", file);
  await withLoading("Analizando imagen con OpenAI...", async () => {
    const result = await api("/api/import/image", { method: "POST", body: formData });
    state.draft = result.draft;
    showMessage("Imagen analizada. Revisa los datos antes de guardar.");
  });
}

function beginTraining() {
  state.resumeActivity = state.training = null;
  state.activityModalOpen = state.routeModalOpen = state.routeDirty = false;
  setView("training");
  app.scrollTop = 0;
  window.scrollTo(0, 0);
}

function renderClimb(route, t, cadence, power, rideStatus) {
  const { climb, points } = route.reconstruction;
  const end = (points.length - 1) * 5;
  const m = t.preview ?? t.km * 1000;
  const stops = climbStops(climb, points);
  return `<section class="ride-panel">
    <div class="ride-view">
      <div data-climb-stage></div>
      <div class="ride-title"><small>DESDE ${climb.from.toUpperCase()}</small><strong>${climb.name}</strong></div>
      <div class="ride-badges">
        <div class="ride-badge"><strong data-grade></strong><small>PENDIENTE</small></div>
        ${t.zone ? `<div class="ride-badge"><strong>${t.zone.code}</strong><small>${t.zone.label.toUpperCase()}</small></div>` : ""}
      </div>
      <div class="ride-hud">${t.speed.toFixed(1)} km/h · ${cadence} rpm · ${power} W · <span data-alt></span></div>
      ${fullRide.on ? renderFullRide(t, cadence, power, rideStatus) : `<button class="ride-expand" data-action="full-ride" aria-label="Pantalla completa" title="Pantalla completa (F)">${FULL_ICON}</button>`}
    </div>
    ${renderGaps(t)}
    <div class="ride-controls">
      <div><strong data-position></strong><span class="ride-length">${route.distance_km.toFixed(2)} km · +${climb.stats.elevation_gain_m} m</span><span class="ride-left" data-left></span></div>
      <div class="grade-summary">Pendiente media del puerto <strong>${averageGrade(climb)}</strong></div>
      <div class="ride-profile"><canvas data-chart="training"></canvas>
        <input aria-label="Explorar el puerto en metros" type="range" min="0" max="${end}" step="5" value="${m}" ${t.running?"disabled":""}></div>
      <div class="profile-stops">${stops.map(([d,label])=>`<button data-preview="${d}" ${t.running?"disabled":""}>${label}</button>`).join("")}</div>
      <div><select aria-label="Luz y tiempo" data-light>${[["morning","Mañana"],["evening","Tarde"],["mist","Niebla"]].map(([id,label])=>`<option value="${id}" ${t.weather===id?"selected":""}>${label}</option>`).join("")}</select>
      <a href="/static/puerto.html?id=${climb.id}" target="_blank" rel="noopener">Demo sin guardar ↗</a></div>
      <small data-preview-note>La vista previa no cambia la distancia entrenada.</small>
      <button data-return-position hidden>Volver a mi posición</button>
    </div>
  </section>`;
}

// Figures around the edges of the full screen view, clear of the road and the riders.
function renderFullRide(t, cadence, power, rideStatus) {
  const figure = (label, value, unit = "", extra = "") => `<div ${extra}><small>${label}</small><b>${value}${unit && `<i>${unit}</i>`}</b></div>`;
  const connected = state.trainer.connected || t.running;
  return `
    <div class="ride-figures ride-effort">
      ${figure("POTENCIA", power, "W")}${figure("CADENCIA", cadence, "rpm")}${figure("VELOCIDAD", t.speed.toFixed(1).replace(".", ","), "km/h")}
    </div>
    <div class="ride-figures ride-progress">
      ${figure("TIEMPO", formatSeconds(Math.floor(t.clock)))}${figure("POR SUBIR", "<span data-climb-left></span>", "m")}
    </div>
    <div class="ride-top">
      ${rideStatus === "En marcha" ? "" : `<span class="ride-status" role="status">${escapeHtml(rideStatus)}</span>`}
      <div class="ride-buttons ${t.running ? "" : "stay"}">
        ${connected ? `<button data-action="toggle-training">${t.running ? "Pausar" : "Iniciar"}</button>`
          : `<button data-action="connect-trainer" ${state.trainer.connecting ? "disabled" : ""}>${state.trainer.connecting ? "Conectando..." : "Conectar rodillo"}</button>`}
        <button data-action="full-ride" aria-label="Salir de pantalla completa" title="Salir de pantalla completa (F o Esc)">${EXIT_ICON}</button>
      </div>
    </div>`;
}

function bindClimbPreview() {
  stopObserver?.disconnect();
  const panel = app.querySelector(".ride-panel");
  if (!panel || !state.selectedRoute?.reconstruction) return;
  const t = state.training;
  const { points } = state.selectedRoute.reconstruction;
  const slider = panel.querySelector("input");
  stopObserver = alignClimbStops(panel.querySelector(".profile-stops"), Number(slider.max));
  const back = panel.querySelector("[data-return-position]");
  back.onclick = () => {
    delete t.preview;
    slider.value = t.km * 1000;
    paint(t.km * 1000);
  };
  function paint(m) {
    back.hidden = t.preview == null;
    const point = points[Math.min(points.length-1, Math.floor(m/5))];
    panel.querySelector("[data-grade]").textContent = point[3].toFixed(1) + "%";
    panel.querySelector("[data-alt]").textContent = Math.round(point[2]) + " m";
    panel.querySelector("[data-position]").textContent = (m/1000).toFixed(2) + (t.preview == null ? " km recorridos" : " km · Vista previa");
    const end = Number(slider.max), rest = panel.querySelector("[data-climb-left]");
    panel.querySelector("[data-left]").textContent = "Faltan " + ((end - m) / 1000).toFixed(2).replace(".", ",") + " km";
    if (rest) rest.textContent = Math.max(0, Math.round(points.at(-1)[2] - point[2]));
    drawClimbProfile(panel.querySelector(".ride-profile canvas"),points,m,ghostMarkers(t));
  }
  slider.oninput = () => {
    if (t.running) return;
    t.preview = Number(slider.value);
    paint(t.preview);
  };
  panel.querySelectorAll("[data-preview]").forEach(b=>b.onclick=()=>{slider.value=b.dataset.preview; slider.oninput();});
  panel.querySelector("[data-light]").onchange = e => t.weather = e.target.value;
  paint(t.preview ?? t.km*1000);
}

// Extra content: a failure must not get in the way of the ride itself.
async function loadRecords(id) {
  const entry = state.records[id] = { ...state.records[id], loading: true, failed: false };
  try {
    entry.rows = await api(`/api/climbs/${id}/leaderboard`);
  } catch {
    entry.failed = true;
  }
  entry.loading = false;
  if (state.records[id] !== entry) return;
  if (entry.rows && !state.training?.running) {
    // A ghost whose time was deleted or beaten by its owner is no longer listed.
    setGhosts(id, (state.ghosts[id] ?? []).filter((ghost) => entry.rows.some((row) => row.activity_id === ghost.id)));
  }
  if (state.view === "training") render();
}

function setGhosts(id, ghosts) {
  state.ghosts[id] = ghosts;
  if (state.training && state.selectedRoute?.reconstruction?.climb.id === id) state.training.ghosts = ghosts;
}

async function toggleGhost(activityId) {
  const { climb, points } = state.selectedRoute.reconstruction;
  const chosen = () => state.ghosts[climb.id] ?? [];
  const entry = state.records[climb.id];
  if (chosen().some((ghost) => ghost.id === activityId)) {
    setGhosts(climb.id, chosen().filter((ghost) => ghost.id !== activityId));
    render();
    return;
  }
  if (entry.adding || chosen().length >= MAX_GHOSTS) return;
  const row = entry.rows.find((item) => item.activity_id === activityId);
  entry.adding = activityId;
  render();
  try {
    const record = await api(`/api/climbs/${climb.id}/ghosts/${activityId}`);
    const track = ghostTrack(record, (points.length - 1) * 5);
    const kit = KITS.find((option) => !chosen().some((ghost) => ghost.kit === option));
    setGhosts(climb.id, [...chosen(), { id: activityId, name: row.is_me ? "Tu récord" : row.name, place: row.place, kit, track }]);
  } catch (error) {
    showMessage(error.message);
  } finally {
    // The leaderboard may have been reloaded meanwhile.
    state.records[climb.id].adding = null;
    render();
  }
}

function renderRecords(id, t) {
  const entry = state.records[id] ?? {};
  const rows = entry.rows ?? [];
  const ghosts = t.ghosts ?? [];
  const full = ghosts.length >= MAX_GHOSTS;
  const shown = state.allRecords ? rows : rows.filter((row) => row.place <= 10 || row.is_me);
  const mine = rows.find((row) => row.is_me);
  let body = "";
  if (rows.length) {
    body = `<ol class="record-list">${shown.map((row) => {
      const ghost = ghosts.find((item) => item.id === row.activity_id);
      const name = `${escapeHtml(row.name)}${row.is_me ? " <em>Tú</em>" : ""}`;
      const date = new Date(row.finished_on).toLocaleDateString("es-ES", {
        timeZone: "UTC", day: "numeric", month: "short", ...(row.finished_on.slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: "2-digit" })
      });
      return `<li class="${row.is_me ? "own" : ""}">
        <b>${row.place}</b>
        <span><strong>${name}</strong><small><time>${formatTenths(row.seconds)}</time> · ${date}</small></span>
        <button class="small ghost-toggle" data-ghost="${row.activity_id}" aria-pressed="${Boolean(ghost)}"
          aria-label="Fantasma de ${escapeHtml(row.name)}" ${ghost ? `style="--kit: ${ghost.kit.jersey}"` : full || entry.adding ? "disabled" : ""}>${
          entry.adding === row.activity_id ? "Cargando" : "Fantasma"}</button>
      </li>`;
    }).join("")}</ol>`;
    if (rows.some((row) => row.place > 10 && !row.is_me)) {
      body += `<button class="small" data-action="all-records">${state.allRecords ? "Ver menos" : "Ver todos"}</button>`;
    }
  } else if (entry.failed) {
    body = `<p>No se ha podido cargar la clasificación.</p><button class="small" data-action="retry-records">Reintentar</button>`;
  } else {
    body = `<p>${entry.loading ? "Cargando clasificación..." : "Nadie ha completado este puerto todavía. El primer tiempo puede ser el tuyo."}</p>`;
  }
  const unnamed = mine && !state.settings.display_name && !t.samples.length;
  return `
    <div class="panel records-panel">
      <div class="panel-heading">
        <h3>Mejores tiempos</h3>
        ${rows.length ? `<p>${ghosts.length ? `${ghosts.length} de ${MAX_GHOSTS} fantasmas suben contigo.` : `Elige hasta ${MAX_GHOSTS} fantasmas para subir con ellos.`}</p>` : ""}
      </div>
      ${body}
      ${!t.running && t.samples.length ? "<p>El cronómetro del puerto no se detiene en las pausas.</p>" : ""}
      ${unnamed ? `<p class="record-name">Los demás te ven como ${escapeHtml(mine.name)}. <button data-action="choose-name">Elegir nombre</button></p>` : ""}
    </div>
  `;
}

function ghostStandings(t) {
  return t?.ghosts?.length ? standings(t.ghosts, t.clock, t.km * 1000) : [];
}

function ghostMarkers(t) {
  if (t.preview != null) return [];
  return ghostStandings(t).map(({ ghost, distance }) => ({ meters: t.km * 1000 + distance, color: ghost.kit.jersey }));
}

function formatGap(seconds) {
  const whole = Math.round(Math.abs(seconds));
  return whole < 60 ? `${whole} s` : `${formatSeconds(whole)} min`;
}

function formatTenths(seconds) {
  const tenths = Math.round(seconds * 10);
  return `${formatSeconds(Math.floor(tenths / 10))},${tenths % 10}`;
}

function formatMargin(seconds) {
  const margin = Math.abs(seconds);
  return margin < 60 ? `${margin.toFixed(1).replace(".", ",")} s` : formatGap(seconds);
}

function formatDistance(meters) {
  const m = Math.abs(meters);
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toLocaleString("es-ES", { maximumFractionDigits: 1 })} km`;
}

// Everybody in road order, with the time between passing the same point.
function renderGaps(t) {
  const riders = ghostStandings(t);
  if (!riders.length || t.preview != null) return "";
  const row = ({ ghost, distance, seconds, finished }) => `<li style="--kit: ${ghost.kit.jersey}">
    <span>${escapeHtml(ghost.name)}</span>
    <b>${finished ? "En la cima" : formatGap(seconds)}</b>
    <small>${finished ? formatTenths(ghost.track.seconds) : `${formatDistance(distance)} ${distance > 0 ? "delante" : "detrás"}`}</small></li>`;
  const split = riders.findIndex(({ distance }) => distance <= 0);
  const index = split < 0 ? riders.length : split;
  const list = riders.map(row);
  list.splice(index, 0, `<li class="me"><span>Tú</span><b>${formatSeconds(Math.floor(t.clock))}</b><small>${index + 1}.º en la carretera</small></li>`);
  return `<ol class="ride-gaps" aria-label="Diferencias con los fantasmas">${list.join("")}</ol>`;
}

// Read before the training is discarded: the ghosts were on its clock.
function finishSummary(route, t) {
  if (!route.reconstruction || t.km < route.distance_km) return null;
  const seconds = Math.round(finishSeconds(t.clock, t.samples.at(-1), route.distance_km) * 10) / 10;
  const rivals = (t.ghosts ?? []).map((ghost) => ({ ghost, margin: ghost.track.seconds - seconds }));
  const beaten = rivals.filter(({ margin }) => margin > 0);
  let duel = "";
  if (rivals.length === 1) {
    const [{ ghost, margin }] = rivals;
    const name = ghost.name === "Tu récord" ? "tu récord" : ghost.name;
    duel = Math.abs(margin) < 0.05 ? ` Empate con ${name}.`
      : margin > 0 ? ` Has ganado a ${name} por ${formatMargin(margin)}.` : ` Has llegado ${formatMargin(margin)} después de ${name}.`;
  } else if (rivals.length) duel = ` Has ganado a ${beaten.length} de ${rivals.length} fantasmas.`;
  return { climb: route.reconstruction.climb, seconds, duel };
}

async function announceFinish({ climb, seconds, duel }) {
  let text = `${climb.name} en ${formatTenths(seconds)}.`;
  try {
    const rows = await api(`/api/climbs/${climb.id}/leaderboard`);
    const mine = rows.find((row) => row.is_me);
    text += Math.abs(mine?.seconds - seconds) < 0.05
      ? ` Es tu mejor tiempo, ${mine.place}.º en la clasificación.`
      : mine ? ` Tu mejor tiempo sigue siendo ${formatTenths(mine.seconds)}.` : "";
  } catch {
    // The ride is saved. The place in the leaderboard is only a bonus.
  }
  showMessage(text + duel, 12000);
}

function trainingSegment(route, km) {
  return route.reconstruction ? ridingSegment(route, km) : getSegmentAtKm(route.segments, km);
}

function resetTraining() {
  const ghosts = state.ghosts[state.selectedRoute?.reconstruction?.climb.id] ?? [];
  if (state.resumeActivity) {
    const activity = state.resumeActivity.activity;
    state.training = {
      running: false,
      timer: null,
      elapsed: activity.total_seconds,
      activeSeconds: activity.active_seconds,
      km: activity.distance_km,
      speed: 0,
      samples: state.resumeActivity.samples.map(({ id, activity_id, ...sample }) => sample),
      activityId: activity.id,
      startedAt: activity.started_at,
      clock: rideClock(state.resumeActivity.samples),
      ghosts
    };
    return;
  }
  state.training = { running: false, timer: null, elapsed: 0, activeSeconds: 0, km: 0, speed: 0, samples: [], activityId: null, startedAt: null, clock: 0, ghosts };
}

function resumeActivity() {
  if (!state.selectedRoute || !state.selectedActivity || state.selectedActivity.activity.status !== "partial") return;
  state.resumeActivity = state.selectedActivity;
  if (state.selectedRoute.reconstruction) loadRecords(state.selectedRoute.reconstruction.climb.id);
  state.activityModalOpen = false;
  state.training = null;
  setView("training");
  app.scrollTop = 0;
  window.scrollTo(0, 0);
}

function wantsScreen() {
  return document.visibilityState === "visible" && (state.training?.running || state.profileTest.running);
}

async function syncScreenLock() {
  if (!navigator.wakeLock || requestingLock) return;
  if (!wantsScreen()) {
    const lock = wakeLock;
    wakeLock = null;
    await lock?.release().catch(() => {});
    return;
  }
  if (wakeLock) return;
  requestingLock = true;
  try {
    const lock = await navigator.wakeLock.request("screen");
    wakeLock = lock;
    lock.addEventListener("release", () => {
      if (wakeLock === lock) wakeLock = null;
    });
    if (!wantsScreen()) await lock.release();
  } catch {
    // The browser may refuse, for example in battery saver mode.
  } finally {
    requestingLock = false;
  }
}
document.addEventListener("visibilitychange", syncScreenLock);

function diagnosticText() {
  const age = state.trainer.lastDataAt;
  const offline = diagnostics.offline + (diagnostics.since ? Date.now() - diagnostics.since : 0);
  return [
    "Bluetooth FTMS · Esta pestaña",
    age ? `Último dato hace ${((Date.now() - age) / 1000).toFixed(1)} s` : "Sin datos recientes",
    `Cortes: ${diagnostics.drops}`,
    `Reconexiones automáticas: ${diagnostics.recovered}`,
    `Tiempo sin conexión: ${(offline / 1000).toFixed(1)} s`,
    `Órdenes sin confirmar: ${diagnostics.timeouts}`,
    diagnostics.reason && `Último corte: ${diagnostics.reason}`,
    !diagnostics.since && diagnostics.lastDuration && `${(diagnostics.lastDuration / 1000).toFixed(1)} s`
  ].filter(Boolean).join(" · ");
}

function clearTrainer() {
  Object.assign(state.trainer, {
    connected: false, connecting: false, hasCadence: false, powerAt: null, metrics: emptyTrainerMetrics(),
    lastDataAt: null, features: null, deviceInfo: null, status: "Rodillo desconectado"
  });
  state.calibration = emptyCalibrationState();
  if (state.profileTest.running) {
    clearInterval(state.profileTest.timer);
    Object.assign(state.profileTest, {
      running: false, timer: null, message: "El rodillo se ha desconectado y el test se ha detenido."
    });
  }
}

function stopRideTimer() {
  const t = state.training;
  if (!t) return;
  clearInterval(t.timer);
  Object.assign(t, { running: false, timer: null, ramp: null, speed: 0, zone: null });
}

function endOutage() {
  if (diagnostics.since) {
    diagnostics.lastDuration = Date.now() - diagnostics.since;
    diagnostics.offline += diagnostics.lastDuration;
  }
  diagnostics.since = null;
  recovery = null;
}

function makeClient() {
  const client = new FtmsTrainer({
    onData: metrics => {
      if (trainerClient === client) handleTrainerData(metrics);
    },
    onStatus: status => {
      if (trainerClient === client && !recovery) state.trainer.status = status;
    },
    onTimeout: () => diagnostics.timeouts++,
    onMachineStatus: handleTrainerMachineStatus,
    onDisconnect: () => {
      if (trainerClient === client && state.trainer.connected) recoverTrainer("Bluetooth desconectado");
    }
  });
  return client;
}

function markConnected(client) {
  Object.assign(state.trainer, {
    connected: true, connecting: false, features: client.features, deviceInfo: client.deviceInfo,
    status: `Conectado a ${client.device.name || "rodillo FTMS"}`
  });
  endOutage();
}

async function connectTrainer() {
  if (state.trainer.connecting || state.trainer.connected) return;
  state.trainer.connecting = true;
  state.trainer.status = "Preparando Bluetooth...";
  await withLoading("Conectando con el rodillo...", async () => {
    const client = trainerClient = makeClient();
    try {
      await client.connect();
      if (!client.connected) throw new Error("Rodillo desconectado");
      state.trainer.learnedMax = null;
      state.trainer.learnedMin = null;
      markConnected(client);
      showMessage(state.trainer.features?.simulationParameters === false
        ? "Rodillo conectado. Registra datos y ERG si está disponible, pero no anuncia control FTMS de pendiente."
        : "Rodillo conectado. Ya puedes iniciar el entrenamiento.");
    } catch (error) {
      trainerClient = null;
      await client.disconnect();
      clearTrainer();
      showMessage(error.message);
    }
  });
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function recoverTrainer(reason) {
  if (recovery || !state.trainer.connected) return;
  const previous = trainerClient;
  const device = previous.device;
  const ride = state.training?.running ? state.training : null;
  const token = recovery = {};
  diagnostics.drops++;
  diagnostics.reason = reason;
  diagnostics.since = Date.now();
  trainerClient = null;
  clearTrainer();
  if (ride) ride.speed = 0;
  state.trainer.connecting = true;
  previous.disconnect();
  for (const [index, seconds] of [1, 2, 4, 8].entries()) {
    state.trainer.status = `Reconectando con el rodillo… ${index + 1}/4`;
    render();
    await delay(seconds * 1000);
    if (recovery !== token) return;
    const client = trainerClient = makeClient();
    let timeout;
    try {
      const restore = async () => {
        await client.connect(device);
        if (trainerClient !== client || recovery !== token || !client.connected) throw new Error("Conexión interrumpida");
        if (ride && ride === state.training && ride.running) {
          await client.start();
          if (client.features.simulationParameters !== false) await client.setGrade(0, { force: true });
          // A connected GATT server alone doesn't mean notifications are flowing.
          while (trainerClient === client && client.connected && !state.trainer.lastDataAt) await delay(200);
        }
      };
      await Promise.race([restore(), new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Sin respuesta del rodillo")), 12000);
      })]);
      if (recovery !== token) return;
      if (!client.connected) throw new Error("Rodillo desconectado");
      if (ride && ride === state.training && ride.running) ride.ramp = 0;
      diagnostics.recovered++;
      markConnected(client);
      showMessage("Rodillo reconectado.");
      render();
      return;
    } catch (error) {
      if (recovery !== token) return;
      trainerClient = null;
      client.disconnect();
      state.trainer.lastDataAt = null;
      state.trainer.hasCadence = false;
      state.trainer.powerAt = null;
      state.trainer.metrics = emptyTrainerMetrics();
      diagnostics.reason = reason + " · " + error.message;
    } finally {
      clearTimeout(timeout);
    }
  }
  endOutage();
  clearTrainer();
  stopRideTimer();
  state.trainer.status = "No se pudo reconectar. Pulsa Conectar rodillo para volver a intentarlo.";
  render();
}

async function disconnectTrainer() {
  const client = trainerClient;
  trainerClient = null;
  endOutage();
  stopRideTimer();
  clearTrainer();
  await client?.disconnect();
  render();
}

setInterval(() => {
  const panel = document.querySelector("[data-connection-stats]");
  if (panel) panel.textContent = diagnosticText();
  const t = state.training;
  const last = state.trainer.lastDataAt;
  if (state.trainer.connected && state.profileTest.running && state.trainer.metrics.speed_kph > 0.2 && Date.now() - last >= 8000) {
    recoverTrainer("Sin datos durante 8 s");
  }
  if (!state.trainer.connected || !t?.running || document.hidden) return;
  // Silence after movement, not a series of valid samples at zero speed.
  if (Date.now() - Math.max(last || 0, t.monitorSince) >= 8000 && (!last || t.speed > 0.2 || state.trainer.metrics.speed_kph > 0.2)) {
    recoverTrainer("Sin datos durante 8 s");
  }
}, 1000);

function handleTrainerData(metrics) {
  if (metrics.power_w != null) state.trainer.powerAt = Date.now();
  if (metrics.cadence_rpm != null) state.trainer.hasCadence = true;
  state.trainer.metrics = {
    ...state.trainer.metrics,
    ...metrics
  };
  state.trainer.lastDataAt = Date.now();
  updateCalibrationFromSpeed();
  if (state.view === "settings") {
    const m = state.trainer.metrics;
    const values = [m.speed_kph.toFixed(1) + " km/h", Math.round(m.cadence_rpm) + " rpm", Math.round(m.power_w) + " W"];
    document.querySelectorAll("[data-live-metrics] strong").forEach((node, i) => {
      if (i < values.length) node.textContent = values[i];
    });
  }
  if (state.view === "profile") updateProfileLive();
  if (state.calibration.open && !state.message) render();
}

function handleTrainerMachineStatus(status) {
  if (status.type !== "spin_down") return;
  state.calibration.status = status.label;
  if (status.spinDownStatus === 0x02) {
    state.calibration.step = "done";
    state.calibration.running = false;
    state.calibration.result = "Completada";
    state.calibration.message = "Calibracion completada correctamente.";
  } else if (status.spinDownStatus === 0x03) {
    state.calibration.step = "error";
    state.calibration.running = false;
    state.calibration.result = "Fallida";
    state.calibration.message = "El rodillo ha rechazado o fallado el calibrado. Prueba de nuevo con el rodillo caliente.";
  } else if (status.spinDownStatus === 0x04) {
    state.calibration.step = "coast";
    state.calibration.message = "Deja de pedalear y espera a que el rodillo se detenga.";
  }
  if (state.calibration.open) render();
}

function openCalibrationModal() {
  if (!state.trainer.connected) {
    showMessage("Conecta el rodillo antes de calibrar.");
    return;
  }
  if (state.trainer.features?.spinDownControl === false) {
    showMessage("Este rodillo no anuncia calibracion por FTMS.");
    return;
  }
  state.calibration = {
    ...emptyCalibrationState(),
    open: true,
    status: state.trainer.features?.spinDownControl === false ? "No anunciado por FTMS" : "Listo",
    message: "La secuencia FTMS pide acelerar hasta la velocidad objetivo y dejar de pedalear."
  };
  render();
}

async function startCalibrationCommand() {
  if (!trainerClient?.connected) {
    showMessage("Conecta el rodillo antes de calibrar.");
    return;
  }
  state.calibration.running = true;
  state.calibration.step = "accelerate";
  state.calibration.status = "Solicitando calibracion";
  state.calibration.message = "Acelera suavemente hasta la velocidad objetivo.";
  state.calibration.result = "";
  render();
  await withLoading("Iniciando calibración...", async () => {
    try {
      const result = await trainerClient.startSpinDownCalibration();
      state.calibration.targetSpeedKph = result.targetSpeedKph || 30;
      state.calibration.lowSpeedKph = result.lowSpeedKph;
      state.calibration.highSpeedKph = result.highSpeedKph;
      state.calibration.status = "Acelerando";
      state.calibration.message = `Acelera hasta entrar en ${formatCalibrationSpeedTarget(state.calibration)} y despues deja de pedalear cuando se indique.`;
    } catch (error) {
      state.calibration.running = false;
      state.calibration.step = "error";
      state.calibration.status = "No disponible";
      state.calibration.result = "No iniciada";
      state.calibration.message = error.message;
    }
  });
}

function updateCalibrationFromSpeed() {
  const c = state.calibration;
  if (!c.open || !c.running || c.step !== "accelerate") return;
  const currentSpeed = Number(state.trainer.metrics.speed_kph || 0);
  const minimumTargetSpeed = c.lowSpeedKph || c.targetSpeedKph;
  if (currentSpeed >= minimumTargetSpeed) {
    c.step = "waiting";
    c.status = "Velocidad alcanzada";
    c.message = "Mantente atento: el rodillo debe indicar cuando dejar de pedalear.";
  }
}

function formatCalibrationSpeedTarget(calibration) {
  const low = calibration.lowSpeedKph;
  const high = calibration.highSpeedKph;
  if (low && high && Math.abs(high - low) >= 0.1) return `${low.toFixed(1)}-${high.toFixed(1)} km/h`;
  return `${Number(calibration.targetSpeedKph || 30).toFixed(1)} km/h`;
}

async function toggleTraining() {
  if (recovery && state.training.running) return disconnectTrainer();
  if (!state.trainer.connected) {
    showMessage("Conecta un rodillo Bluetooth FTMS antes de iniciar.");
    return;
  }
  if (!state.training.running) {
    if (state.profileTest.running) {
      showMessage("Termina el test FTP antes de iniciar la ruta.");
      render();
      return;
    }
    await withLoading("Iniciando entrenamiento...", async () => {
      const client = trainerClient;
      await client.start();
      await sendCurrentGradeToTrainer(true);
      if (client !== trainerClient || !client.connected) return;
      delete state.training.preview;
      state.training.running = true;
      state.training.monitorSince = Date.now();
      state.training.timer = setInterval(() => {
        tickTraining();
      }, 1000);
    });
  } else {
    stopRideTimer();
    neutralizeTrainer().catch((error) => showMessage(error.message));
    render();
  }
}

function tickTraining() {
  if (!state.training?.running || recovery || !state.trainer.connected) return;
  const route = state.selectedRoute;
  const t = state.training;
  if (!hasLiveTrainerData()) {
    t.zone = null;
    render();
    return;
  }
  const segment = trainingSegment(route, t.km);
  const grade = segment?.grade_percent ?? 0;
  const { metrics, powerAt, hasCadence } = state.trainer;
  const watts = powerAt == null ? null : hasFreshPower() ? Math.max(0, metrics.power_w) : 0;
  const pedaling = hasCadence ? metrics.cadence_rpm > 0 : (watts ?? metrics.speed_kph) > 0;
  const altitude = interpolateAltitude(segment, t.km, route.start_altitude_m);
  if (t.ramp != null) {
    if (!pedaling) {
      t.zone = null;
      render();
      return;
    }
    t.ramp = Math.min(1, t.ramp + 0.2);
  }
  // At descent speeds a single second can span several 5 m profile points.
  const gradeAt = meters => trainingSegment(route, t.km + meters / 1000)?.grade_percent ?? grade;
  const motion = simulateSecond(t.speed, watts, gradeAt, state.settings, metrics.speed_kph);
  t.speed = motion.speed;
  const paused = motion.meters < 0.01 && t.speed < 0.05;
  // Recording and rendering must not wait on Bluetooth I/O.
  sendCurrentGradeToTrainer();
  const sample = {
    timestamp_ms: Date.now(),
    elapsed_seconds: t.elapsed + 1,
    km: t.km,
    speed_kph: paused ? 0 : motion.meters * 3.6,
    cadence_rpm: paused ? 0 : Math.round(state.trainer.metrics.cadence_rpm),
    power_w: paused ? 0 : Math.round(watts ?? 0),
    grade_percent: grade,
    altitude_m: altitude,
    paused
  };
  if (t.ramp === 1) t.ramp = null;
  const previous = t.samples.at(-1);
  t.samples.push(sample);
  t.clock += previous ? rideStep(previous.timestamp_ms, sample.timestamp_ms) : 1;
  // Once per sample, not per render: the margin depends on the previous zone.
  t.zone = watts == null ? null : zoneFor(currentFtp(), recentPower(t.samples), t.zone);
  t.elapsed += 1;
  if (!paused) {
    t.activeSeconds += 1;
    t.km = Math.min(route.distance_km, t.km + motion.meters / 1000);
  }
  if (t.km >= route.distance_km) {
    saveActivity("completed");
  } else {
    render();
  }
}

// What the 3D rider does with their legs. Without a cadence sensor, watts still turn them.
function rideEffort() {
  const { metrics, hasCadence } = state.trainer;
  const watts = hasFreshPower() ? Math.max(0, metrics.power_w) : 0;
  const weight = Number(state.settings?.rider_weight_kg) || 75;
  return {
    cadence: hasCadence ? Number(metrics.cadence_rpm) || 0 : watts > 0 ? 75 : 0,
    load: watts / (currentFtp() || TYPICAL_FTP * weight)
  };
}

function hasFreshPower() {
  return state.trainer.powerAt && Date.now() - state.trainer.powerAt < 4000;
}

function hasLiveTrainerData() {
  return Boolean(state.trainer.connected && state.trainer.lastDataAt && Date.now() - state.trainer.lastDataAt < 4000);
}

async function sendCurrentGradeToTrainer(force = false) {
  if (!trainerClient?.connected || !state.selectedRoute || !state.training) return;
  if (state.trainer.features?.simulationParameters === false) return;
  const client = trainerClient;
  const segment = trainingSegment(state.selectedRoute, state.training.km);
  const t = state.training;
  const trainer = state.trainer;
  const profile = trainerProfile(trainer.deviceInfo, state.settings);
  profile.max = Math.min(profile.max, trainer.learnedMax ?? Infinity);
  profile.min = Math.max(profile.min, trainer.learnedMin ?? -Infinity);
  const target = resistanceGrade(segment?.grade_percent ?? 0, state.settings, profile, trainer.metrics, t.speed);
  const grade = Math.max(profile.min, Math.min(profile.max, smoothGrade(client.lastGrade ?? 0, target * (t.ramp ?? 1))));
  try {
    await client.setGrade(grade, { force });
    if (client === trainerClient && state.training === t && state.view === "training") {
      const confirmed = client.lastGrade;
      for (const label of document.querySelectorAll("[data-trainer-grade]")) {
        label.textContent = confirmed == null ? "—" : confirmed.toFixed(1) + "%";
      }
    }
  } catch (error) {
    if (trainerClient !== client || t !== state.training || (!force && !t.running)) return;
    if (error.ftmsResult === 3 && grade !== 0) {
      // Invalid parameter, not a radio timeout. Back off for this device only.
      if (grade < 0) trainer.learnedMin = Math.min(0, Math.floor(grade) + 1);
      else trainer.learnedMax = Math.max(0, Math.ceil(grade) - 1);
      showMessage("El rodillo ha rechazado la pendiente. Ajustando el límite de esta conexión.");
    } else showMessage(error.message);
  }
}

async function saveActivity(status) {
  const route = state.selectedRoute;
  const t = state.training;
  if (!t?.samples.length || state.savingActivity) return;
  state.savingActivity = true;
  state.busyText = status === "completed" ? "Guardando actividad completada..." : "Guardando actividad parcial...";
  render();
  try {
    if (recovery) await disconnectTrainer();
    stopRideTimer();
    syncScreenLock();
    await neutralizeTrainer();
    const activeSamples = t.samples.filter((sample) => !sample.paused);
    const averages = calculateAverages(activeSamples);
    const lastAltitude = t.samples.at(-1)?.altitude_m ?? route.start_altitude_m;
    if (route.reconstruction && !route.id) {
      const saved = await api(`/api/climbs/${route.reconstruction.climb.id}`, {method:"POST"});
      route.id = saved.id;
    }
    const payload = {
      route_id: route.id,
      started_at: t.startedAt ?? new Date(Date.now() - t.elapsed * 1000).toISOString(),
      ended_at: new Date().toISOString(),
      status,
      active_seconds: t.activeSeconds,
      total_seconds: t.elapsed,
      distance_km: t.km,
      completed_elevation_m: Math.max(0, lastAltitude - route.start_altitude_m),
      samples: t.samples,
      ...averages
    };
    const finish = status === "completed" ? finishSummary(route, t) : null;
    const path = t.activityId ? `/api/activities/${t.activityId}` : "/api/activities";
    await api(path, { method: t.activityId ? "PUT" : "POST", body: JSON.stringify(payload) });
    state.training = null;
    state.resumeActivity = null;
    state.selectedActivity = null;
    state.savingActivity = false;
    state.busyText = "";
    await refresh();
    setView("activities");
    if (finish) {
      await announceFinish(finish);
      render();
    }
  } catch (error) {
    state.savingActivity = false;
    state.busyText = "";
    showMessage(error.message);
    render();
  }
}

async function downloadActivityTcx() {
  const activityId = state.selectedActivity?.activity.id;
  if (!activityId) return;
  await withLoading("Preparando descarga TCX...", async () => {
    const blob = await api(`/api/activities/${activityId}/export.tcx`, {}, "blob");
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = `cycling-activity-${activityId}.tcx`;
    link.hidden = true;
    document.body.appendChild(link);
    try {
      link.click();
      showMessage("Descarga iniciada. Puedes importar el archivo TCX en Strava.");
    } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
    }
  });
}

async function neutralizeTrainer() {
  if (!trainerClient?.connected) return;
  try {
    await trainerClient.neutralize();
  } catch (error) {
    showMessage(error.message);
  }
}

async function startFtpTest() {
  const { mode, running } = state.profileTest;
  if (!state.trainer.connected || !trainerClient?.connected) {
    showMessage("Conecta el rodillo antes de iniciar el test.");
    render();
    return;
  }
  if (state.training?.running) {
    showMessage("Termina el entrenamiento de ruta antes de iniciar un test FTP.");
    render();
    return;
  }
  if (running) return;

  state.profileTest = {
    ...emptyProfileTestState(),
    mode,
    running: true,
    phase: "warmup",
    message: mode === "ramp"
      ? "Pedalea suave. Después el objetivo subirá cada minuto."
      : "Pedalea suave. En el test el rodillo quedará libre y la potencia la pondrás tú."
  };
  // Without simulation there is no way back from ERG for the free 20 minutes.
  if (mode === "ramp" || state.trainer.features?.simulationParameters !== false) {
    state.profileTest.targetPowerW = warmupTargetPower();
  }

  const started = await withLoading("Preparando test FTP...", async () => {
    const test = state.profileTest;
    await trainerClient.start();
    await sendTargetPowerToTrainer(test.targetPowerW, true);
    if (state.profileTest !== test || !test.running) return false;
    test.timer = setInterval(() => {
      tickFtpTest().catch((error) => {
        showMessage(error.message);
        render();
      });
    }, 1000);
    return true;
  });
  if (!started) {
    state.profileTest = { ...emptyProfileTestState(), mode, message: "No se ha podido iniciar el test." };
    render();
  }
  window.scrollTo(0, 0);
}

async function tickFtpTest() {
  const t = state.profileTest;
  if (!t.running) return;
  // A trainer that goes quiet while moving is a lost signal, not a stop. The
  // connection monitor ends the test if it lasts.
  t.waiting = !hasLiveTrainerData() && (t.phase === "warmup" || state.trainer.metrics.speed_kph > 0.2);
  if (!t.waiting) {
    const phase = t.phase;
    t.elapsed += 1;
    t.phaseElapsed += 1;

    if (t.mode === "ramp") {
      await tickRampTest(t);
    } else {
      await tickTwentyMinuteTest(t);
    }
    if (!t.running) return;

    t.samples.push(profileTestSample(t));
    if (t.mode === "ramp" && t.phase === "test" && t.phaseElapsed >= 75 && rampExhausted(t.samples, t.targetPowerW)) {
      await finishFtpTest("auto");
      return;
    }
    if (state.view === "profile" && t.phase !== phase) render();
  }
  if (state.view === "profile") updateProfileLive();
}

async function tickRampTest(t) {
  if (t.phase === "warmup" && t.phaseElapsed >= 300) {
    t.phase = "test";
    t.phaseElapsed = 0;
    t.targetPowerW = rampStartPower();
    t.message = "Mantente sentado y sigue el objetivo hasta que no puedas sostenerlo.";
    await sendTargetPowerToTrainer(t.targetPowerW, true);
    return;
  }
  if (t.phase !== "test") return;
  const stepPower = rampStartPower() + Math.floor(t.phaseElapsed / 60) * rampStepPower();
  if (stepPower !== t.targetPowerW) {
    t.targetPowerW = stepPower;
    await sendTargetPowerToTrainer(t.targetPowerW);
  }
}

async function tickTwentyMinuteTest(t) {
  if (t.phase === "warmup" && t.phaseElapsed >= 600) {
    t.phase = "test";
    t.phaseElapsed = 0;
    t.targetPowerW = 0;
    t.message = "Regula con el desarrollo y la cadencia para sacar tu mejor media.";
    if (state.trainer.features?.simulationParameters !== false) await trainerClient?.setGrade(0, { force: true });
    return;
  }
  if (t.phase === "test" && t.phaseElapsed >= 1200) {
    await finishFtpTest("complete");
  }
}

function profileTestSample(t) {
  const { power_w, cadence_rpm, heart_rate_bpm } = state.trainer.metrics;
  return {
    elapsed_seconds: t.elapsed,
    phase: t.phase,
    power_w: hasFreshPower() ? Math.max(0, Math.round(power_w)) : 0,
    cadence_rpm: Math.max(0, Math.round(cadence_rpm || 0)),
    heart_rate_bpm: heart_rate_bpm ?? null,
    target_power_w: t.targetPowerW || null
  };
}

async function finishFtpTest(reason) {
  const t = state.profileTest;
  if (!t.running) return;
  clearInterval(t.timer);
  t.running = false;
  t.timer = null;
  await neutralizeTrainer();

  const { ftp, source, seconds } = estimateFtp(t.mode, t.samples);
  t.message = "";
  if (!ftp || (t.mode === "twenty" && seconds < 1140)) {
    t.message = "El test ha terminado sin datos suficientes para calcular tu FTP.";
    render();
    return;
  }
  t.previousFtp = currentFtp();
  t.result = {
    method: t.mode,
    ftp_w: ftp,
    source_power_w: source,
    duration_seconds: t.elapsed,
    completed_at: new Date().toISOString(),
    reason,
    sample_count: t.samples.length
  };
  await saveTestResult();
}

async function saveTestResult() {
  const t = state.profileTest;
  await withLoading("Guardando resultado...", async () => {
    await saveFtpResult(t.result);
    t.saved = true;
  });
}

async function cancelFtpTest() {
  const t = state.profileTest;
  if (t.phase === "test" && !confirm("Perderás los datos de este test. ¿Quieres cancelarlo?")) return;
  if (!t.running) return;
  clearInterval(t.timer);
  t.running = false;
  await neutralizeTrainer();
  state.profileTest = { ...emptyProfileTestState(), mode: t.mode, message: "Test cancelado." };
  render();
}

async function saveFtpHistory(history, overrides = {}) {
  const [latest] = history;
  await saveSettingsPayload({
    ftp_w: latest?.ftp_w ?? 0,
    ftp_updated_at: latest?.completed_at ?? "",
    ftp_method: latest?.method ?? "",
    ftp_test_history: history.slice(0, FTP_TEST_HISTORY_LIMIT),
    ...overrides
  });
  state.ftpSuggestion = null;
}

async function saveFtpResult(result, overrides) {
  await saveFtpHistory([result, ...state.settings.ftp_test_history], overrides);
}

async function removeFtpEntry(completedAt) {
  const history = state.settings.ftp_test_history;
  const index = history.findIndex((item) => String(item.completed_at ?? "") === completedAt);
  if (index < 0) return;
  const next = history[1]?.ftp_w;
  const effect = index ? "" : next ? ` Tu FTP volverá a ser ${next} W.` : " Te quedarás sin FTP guardado.";
  if (!confirm(`¿Eliminar ${history[index].ftp_w} W?${effect}`)) return;
  await withLoading("Eliminando...", async () => {
    await saveFtpHistory(history.filter((_, i) => i !== index));
    if (state.profileTest.result?.completed_at === completedAt) state.profileTest.result = null;
  });
}

async function saveProfile(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const ftp = Number(form.elements.profile_ftp.value);
  const personal = {
    display_name: form.elements.profile_name.value,
    rider_weight_kg: Number(form.elements.profile_weight.value)
  };
  await withLoading("Guardando perfil...", async () => {
    if (ftp === currentFtp()) await saveSettingsPayload(personal);
    else {
      await saveFtpResult({
        method: "manual",
        ftp_w: ftp,
        source_power_w: ftp,
        duration_seconds: 0,
        completed_at: new Date().toISOString(),
        reason: "manual",
        sample_count: 0
      }, personal);
      state.profileTest.result = null;
    }
    showMessage("Perfil guardado.");
  });
}

async function sendTargetPowerToTrainer(powerWatts, force = false) {
  if (!trainerClient?.connected || !powerWatts || targetPowerCommandPending) return;
  targetPowerCommandPending = true;
  try {
    await trainerClient.setTargetPower(powerWatts, { force });
  } catch (error) {
    state.profileTest.message = `El rodillo no ha aceptado el modo ERG. Sigue el objetivo con tus cambios. ${error.message}`;
    try {
      await trainerClient.setGrade(0, { force: true });
    } catch {
      // Keep the test running even when the trainer also rejects simulation reset.
    }
  } finally {
    targetPowerCommandPending = false;
  }
}

async function saveSettingsPayload(overrides = {}) {
  const s = state.settings;
  const payload = {
    display_name: s.display_name,
    bike_weight_kg: s.bike_weight_kg,
    trainer_difficulty: s.trainer_difficulty,
    trainer_max_grade: s.trainer_max_grade,
    trainer_descent_limit: s.trainer_descent_limit,
    enable_negative_grades: s.enable_negative_grades,
    rider_weight_kg: s.rider_weight_kg,
    ftp_w: s.ftp_w || 0,
    ftp_updated_at: s.ftp_updated_at || "",
    ftp_method: s.ftp_method || "",
    ftp_test_history: s.ftp_test_history || [],
    ...overrides
  };
  state.settings = await api("/api/settings", { method: "PUT", body: JSON.stringify(payload) });
}

async function saveSettings() {
  const root = document.querySelector(".settings-panel");
  for (const field of root.querySelectorAll("input[type=number]")) {
    if (!field.reportValidity()) return;
  }
  const settings = {
    bike_weight_kg: Number(root.querySelector("[name=bike_weight_kg]").value),
    trainer_difficulty: Number(root.querySelector("[name=trainer_difficulty]").value),
    trainer_max_grade: Number(root.querySelector("[name=trainer_max_grade]").value),
    trainer_descent_limit: Number(root.querySelector("[name=trainer_descent_limit]").value),
    ...(state.settings.can_manage_import_key ? {
      openai_api_key: root.querySelector("[name='openai_api_key']").value,
      clear_openai_api_key: root.querySelector("[name='clear_openai_api_key']").checked
    } : {}),
    enable_negative_grades: root.querySelector("[name='enable_negative_grades']").checked,
    rider_weight_kg: Number(root.querySelector("[name='rider_weight_kg']").value)
  };
  await withLoading("Guardando ajustes...", async () => {
    await saveSettingsPayload(settings);
    showMessage("Ajustes guardados.");
  });
}

async function connectStrava() {
  await withLoading("Preparando la conexión con Strava...", async () => {
    const authorization = await api("/api/integrations/strava/authorize", { method: "POST" });
    sessionStorage.setItem(STRAVA_OAUTH_STATE_KEY, authorization.state);
    window.location.assign(authorization.authorization_url);
  });
}

async function disconnectStrava() {
  await withLoading("Desconectando Strava...", async () => {
    await api("/api/integrations/strava", { method: "DELETE" });
    state.strava = await api("/api/integrations/strava");
    showMessage("Cuenta de Strava desconectada.");
  });
}

async function changePassword() {
  const password = document.querySelector("[name='new_password']")?.value || "";
  if (password.length < 8) {
    showMessage("La nueva contraseña debe tener al menos 8 caracteres.");
    render();
    return;
  }
  await withLoading("Actualizando contraseña...", async () => {
    const response = await fetch(`${state.config.supabase_url}/auth/v1/user`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        apikey: state.config.supabase_publishable_key,
        Authorization: `Bearer ${state.session.access_token}`
      },
      body: JSON.stringify({ password })
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.msg || result.error_description || "No se ha podido cambiar la contraseña.");
    }
    showMessage("Contraseña actualizada.");
    state.passwordRecovery = false;
  });
}

function drawCharts() {
  document.querySelectorAll("canvas[data-chart]").forEach((canvas) => {
    const kind = canvas.dataset.chart;
    let route = null;
    let currentKm = null;
    let completedKm = null;
    if (kind === "draft") route = draftToRoute(state.draft);
    if (kind === "selected") route = draftToRoute(state.draft);
    if (kind === "training") {
      route = state.selectedRoute;
      currentKm = state.training?.km ?? 0;
    }
    if (kind === "activity") {
      route = state.selectedRoute;
      completedKm = state.selectedActivity?.activity.distance_km;
    }
    if (route?.reconstruction) {
      const m = kind === "activity" ? completedKm * 1000 : state.training.preview ?? currentKm * 1000;
      drawClimbProfile(canvas,route.reconstruction.points,m,kind === "training" ? ghostMarkers(state.training) : []);
    } else if (route) drawProfile(canvas, route.segments, currentKm, completedKm);
  });
}

function drawProfile(canvas, segments, currentKm = null, completedKm = null) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  ctx.clearRect(0, 0, width, height);
  const padding = { left: 58, right: 26, top: 48, bottom: 46 };
  const points = segments.flatMap((s) => [
    { km: s.start_km, altitude: s.start_altitude_m },
    { km: s.end_km, altitude: s.end_altitude_m }
  ]);
  const maxKm = Math.max(...points.map((p) => p.km), 1);
  const minAlt = Math.min(...points.map((p) => p.altitude));
  const maxAlt = Math.max(...points.map((p) => p.altitude));
  const altitudeSpan = Math.max(1, maxAlt - minAlt);
  const x = (km) => padding.left + (km / maxKm) * (width - padding.left - padding.right);
  const y = (alt) => height - padding.bottom - ((alt - minAlt) / altitudeSpan) * (height - padding.top - padding.bottom);

  ctx.strokeStyle = "#dbe9e2";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 5; i++) {
    const gy = padding.top + i * ((height - padding.top - padding.bottom) / 5);
    const altitudeLabel = maxAlt - (i * altitudeSpan) / 5;
    ctx.beginPath();
    ctx.moveTo(padding.left, gy);
    ctx.lineTo(width - padding.right, gy);
    ctx.stroke();
    ctx.fillStyle = "#6d7f78";
    ctx.font = "600 11px ui-sans-serif, system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(`${Math.round(altitudeLabel)} m`, padding.left - 8, gy);
  }

  for (let km = 0; km <= Math.ceil(maxKm); km += chooseKmTickStep(maxKm)) {
    const gx = x(Math.min(km, maxKm));
    ctx.beginPath();
    ctx.moveTo(gx, padding.top);
    ctx.lineTo(gx, height - padding.bottom);
    ctx.strokeStyle = "#edf3ee";
    ctx.stroke();
    ctx.fillStyle = "#6d7f78";
    ctx.font = "600 11px ui-sans-serif, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(`${km}`, gx, height - padding.bottom + 10);
  }

  ctx.beginPath();
  points.forEach((point, index) => {
    const px = x(point.km);
    const py = y(point.altitude);
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.lineTo(x(maxKm), height - padding.bottom);
  ctx.lineTo(x(0), height - padding.bottom);
  ctx.closePath();
  ctx.fillStyle = "rgba(23, 130, 118, 0.16)";
  ctx.fill();

  ctx.beginPath();
  points.forEach((point, index) => {
    const px = x(point.km);
    const py = y(point.altitude);
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.strokeStyle = "#178276";
  ctx.lineWidth = 3;
  ctx.stroke();

  let lastGradeLabelRight = -Infinity;
  segments.forEach((segment) => {
    if (segment.end_km <= segment.start_km) return;
    const startX = x(segment.start_km);
    const endX = x(segment.end_km);
    const labelX = startX + (endX - startX) / 2;
    const grade = Number(segment.grade_percent ?? calculateSegmentGrade(segment));
    const gradeLabel = `${grade.toFixed(1)}%`;
    ctx.fillStyle = grade >= 8 ? "#d9543d" : grade >= 5 ? "#d98524" : "#178276";
    ctx.font = "700 12px ui-sans-serif, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const labelWidth = ctx.measureText(gradeLabel).width;
    const labelLeft = labelX - labelWidth / 2;
    const labelRight = labelX + labelWidth / 2;
    const segmentHasRoom = endX - startX >= labelWidth + 14;
    const labelDoesNotCollide = labelLeft >= lastGradeLabelRight + 8;
    const labelFitsPlot = labelLeft >= padding.left && labelRight <= width - padding.right;
    if (segmentHasRoom && labelDoesNotCollide && labelFitsPlot) {
      ctx.fillText(gradeLabel, labelX, 18);
      lastGradeLabelRight = labelRight;
    }
    ctx.beginPath();
    ctx.moveTo(startX, padding.top - 8);
    ctx.lineTo(endX, padding.top - 8);
    ctx.strokeStyle = "rgba(23, 130, 118, 0.28)";
    ctx.lineWidth = 2;
    ctx.stroke();
  });

  if (completedKm !== null) drawMarker(ctx, x(completedKm), padding.top, height - padding.bottom, "#178276");
  if (currentKm !== null) drawMarker(ctx, x(currentKm), padding.top, height - padding.bottom, "#ff7657");

  ctx.fillStyle = "#6d7f78";
  ctx.font = "600 12px ui-sans-serif, system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText("km", width - padding.right - 14, height - 12);
  ctx.fillText("Altitud", 12, 16);
}

function chooseKmTickStep(maxKm) {
  if (maxKm <= 12) return 1;
  if (maxKm <= 30) return 2;
  if (maxKm <= 60) return 5;
  return 10;
}

function drawMarker(ctx, x, top, bottom, color) {
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.lineTo(x, bottom);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
}

function getSegmentAtKm(segments, km) {
  return segments.find((segment) => km >= segment.start_km && km < segment.end_km) ?? segments.find((segment) => km <= segment.end_km) ?? segments.at(-1);
}

function connectedTrainerName() {
  const info = state.trainer.deviceInfo;
  if (!state.trainer.connected) return "Rodillo inteligente";
  const manufacturerAndModel = [info?.manufacturer, info?.model].filter(Boolean).join(" ");
  return manufacturerAndModel || info?.name || "Rodillo FTMS";
}

function formatCapability(value) {
  if (!state.trainer.connected || value === null || value === undefined) return "No anunciado";
  return value ? "Compatible" : "No compatible";
}

function trainerControlSummary() {
  if (state.trainer.features?.simulationParameters === false) {
    return "Leyendo los datos del rodillo; este modelo no anuncia control FTMS de pendiente.";
  }
  return state.trainer.powerAt
    ? "Velocidad virtual según potencia, peso y pendiente real."
    : "Sin potencia detectada. Se usa la velocidad del rodillo y se simulan las bajadas.";
}

function interpolateAltitude(segment, km, fallback) {
  if (!segment) return fallback;
  const span = Math.max(0.001, segment.end_km - segment.start_km);
  const ratio = Math.min(1, Math.max(0, (km - segment.start_km) / span));
  return segment.start_altitude_m + (segment.end_altitude_m - segment.start_altitude_m) * ratio;
}

function calculateAverages(samples) {
  if (!samples.length) return { avg_power_w: 0, max_power_w: 0, avg_cadence_rpm: 0, avg_speed_kph: 0 };
  return {
    avg_power_w: Math.round(samples.reduce((sum, sample) => sum + sample.power_w, 0) / samples.length),
    max_power_w: Math.max(...samples.map((sample) => sample.power_w)),
    avg_cadence_rpm: Math.round(samples.reduce((sum, sample) => sum + sample.cadence_rpm, 0) / samples.length),
    avg_speed_kph: Number((samples.reduce((sum, sample) => sum + sample.speed_kph, 0) / samples.length).toFixed(1))
  };
}

function draftToRoute(draft) {
  const calculated = calculateRouteFromSegments(draft);
  return { ...calculated, id: 0, created_at: new Date().toISOString(), segments: calculated.segments.map((s, i) => ({ ...s, id: i + 1, route_id: 0 })) };
}

function routeToDraft(route) {
  return calculateRouteFromSegments({
    name: route.name,
    distance_km: route.distance_km,
    elevation_gain_m: route.elevation_gain_m,
    start_altitude_m: route.start_altitude_m,
    end_altitude_m: route.end_altitude_m,
    avg_grade_percent: route.avg_grade_percent,
    max_grade_percent: route.max_grade_percent,
    original_image_path: route.original_image_path,
    segments: route.segments.map(({ start_km, end_km, grade_percent, start_altitude_m, end_altitude_m }) => ({
      start_km,
      end_km,
      grade_percent,
      start_altitude_m,
      end_altitude_m
    }))
  });
}

function emptyDraft() {
  return {
    name: "",
    distance_km: 0,
    elevation_gain_m: 0,
    start_altitude_m: 0,
    end_altitude_m: 0,
    avg_grade_percent: 0,
    max_grade_percent: 0,
    original_image_path: null,
    segments: [
      { start_km: 0, end_km: 0, grade_percent: 0, start_altitude_m: 0, end_altitude_m: 0 }
    ]
  };
}

function emptyTrainerMetrics() {
  return {
    speed_kph: 0,
    cadence_rpm: 0,
    power_w: 0,
    heart_rate_bpm: null
  };
}

function emptyCalibrationState() {
  return {
    open: false,
    running: false,
    step: "accelerate",
    status: "Pendiente",
    message: "Conecta el rodillo para iniciar la calibracion.",
    targetSpeedKph: 30,
    lowSpeedKph: null,
    highSpeedKph: null,
    result: ""
  };
}

function emptyProfileTestState() {
  return {
    mode: "ramp",
    running: false,
    timer: null,
    phase: "ready",
    elapsed: 0,
    phaseElapsed: 0,
    targetPowerW: 0,
    samples: [],
    result: null,
    message: ""
  };
}

function metric(label, value) {
  return `<div class="metric"><span>${label}</span><strong>${value}</strong></div>`;
}

function statPill(label, value) {
  return `<div class="stat-pill"><span>${label}</span><strong>${value}</strong></div>`;
}

function currentFtp() {
  return Math.max(0, Math.round(Number(state.settings?.ftp_w || 0)));
}

function warmupTargetPower() {
  const ftp = currentFtp();
  return roundToNearest(ftp ? Math.max(75, ftp * 0.5) : 100, 5);
}

function rampStartPower() {
  const ftp = currentFtp();
  return roundToNearest(ftp ? Math.max(60, ftp * 0.46) : 100, 5);
}

function rampStepPower() {
  const ftp = currentFtp();
  return roundToNearest(ftp ? Math.max(10, ftp * 0.06) : 20, 5);
}

function roundToNearest(value, step) {
  return Math.round(value / step) * step;
}

function formatFtpMethod(method) {
  if (method === "ramp") return "Ramp test";
  if (method === "twenty") return "20 min";
  if (method === "manual") return "Manual";
  if (method === "ride") return "Actividad";
  return method;
}

function formatActivityGrade(activity) {
  if (!activity.distance_km) return "0.0%";
  return `${(activity.completed_elevation_m / (activity.distance_km * 10)).toFixed(1)}%`;
}

function numberInput(label, name, value) {
  return `<label>${label}<input type="number" step="0.1" inputmode="decimal" name="${name}" value="${value}" /></label>`;
}

function readonlyNumber(label, value) {
  const key = {
    "Distancia total": "distance_km",
    "Desnivel positivo": "elevation_gain_m",
    "Altitud inicial": "start_altitude_m",
    "Altitud final": "end_altitude_m",
    "Pendiente media": "avg_grade_percent",
    "Pendiente máxima": "max_grade_percent"
  }[label];
  return `<div class="readonly-field"><span>${label}</span><strong ${key ? `data-summary="${key}"` : ""}>${value}</strong></div>`;
}

function round(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function formatSeconds(total) {
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#039;" })[char]);
}

function escapeAttr(value) {
  return escapeHtml(value ?? "");
}
