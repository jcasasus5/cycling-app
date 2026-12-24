import catalog from "./catalog.json" with { type: "json" };
import { Playhead } from "./ghost-track.js?v=2";
import { Legs, Stance } from "./stance.js?v=1";
export const climbs = catalog;

export function climbStops(climb, points) {
  if (climb.stops) return climb.stops;
  const end = (points.length - 1) * 5;
  const peak = points.reduce((best, p, i) => p[3] > points[best][3] ? i : best, 0) * 5;
  return [[0, "Salida"], [Math.round(end / 10) * 5, "Mitad"], [peak, "Rampa máxima"], [end - 250, "Meta ↗"]];
}

// Both the marker and the labels use the distance along the entire profile.
export function profileFraction(meters, end) {
  return Math.max(0, Math.min(1, meters / end));
}

export function alignClimbStops(row, end) {
  const buttons = [...row.querySelectorAll("button")];
  for (const button of buttons) {
    const meters = Number(button.dataset.preview ?? button.dataset.m);
    button.style.left = `${100 * profileFraction(meters, end)}%`;
    button.title = `${button.textContent} · ${(meters / 1000).toLocaleString("es-ES")} km`;
  }
  // Hide collisions instead of moving a label away from its kilometre.
  function layout() {
    const bounds = row.parentElement.getBoundingClientRect();
    const boxes = buttons.map(button => button.getBoundingClientRect());
    const shown = [];
    boxes.forEach(({ left, right }, index) => {
      const fits = left >= bounds.left && right <= bounds.right &&
        shown.every(box => left >= box.right + 6 || right <= box.left - 6);
      buttons[index].style.visibility = fits ? "visible" : "hidden";
      if (fits) shown.push({ left, right });
    });
  }
  const observer = new ResizeObserver(layout);
  observer.observe(row);
  buttons.forEach(button => observer.observe(button));
  layout();
  return observer;
}

export function averageGrade(climb) {
  return climb.stats.avg_grade_percent.toFixed(2).replace(".", ",") + " %";
}

export function climbFor(route) {
  return climbs.find(
    (c) =>
      route?.original_image_path ===
      "/static/lab/assets/" + c.id + "-preview.jpg",
  );
}

export async function climbProfile(climb) {
  const response = await fetch("/static/lab/" + climb.id + ".json");
  if (!response.ok) throw Error("No se pudo cargar el puerto 3D.");
  const points = await response.json();
  if (points.length !== Math.round(climb.stats.distance_km * 200) + 1)
    throw Error("Perfil 3D incompleto.");
  return { points, climb };
}

// `others` marks more riders on the profile: [{ meters, color }].
export function drawClimbProfile(chart, points, m, others = []) {
  const ctx = chart.getContext("2d"),
    end = (points.length - 1) * 5;
  const heights = points.map((p) => p[2]),
    low = Math.min(...heights),
    span = Math.max(1, Math.max(...heights) - low);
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
  const ink = globalThis.getComputedStyle?.(chart).getPropertyValue("--chart-ink") || "#123e37";
  for (const { meters, color } of others) {
    const x = Math.max(9, Math.min(w - 9, profileFraction(meters, end) * w));
    ctx.fillStyle = ink;
    ctx.fillRect(x - 1, 18, 2, h);
    ctx.beginPath();
    ctx.arc(x, 11, 9, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, 11, 6.5, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.fillStyle = ink;
  ctx.fillRect(profileFraction(m, end) * w - 2.5, 0, 5, h);
}
export function ridingSegment(route, km) {
  const points = route.reconstruction.points;
  const i = Math.min(Math.floor(km * 200), points.length - 2);
  return {
    start_km: i / 200,
    end_km: (i + 1) / 200,
    start_altitude_m: points[i][2],
    end_altitude_m: points[i + 1][2],
    grade_percent: points[i][3],
  };
}

// Preserve the WebGL context across one-second UI refreshes.
let ride, recoveries = 0;
// effort() gives the live { cadence, load }, with the power as a share of the FTP.
export function mountRide(slot, training, profile, effort) {
  if (ride && (!slot || ride.training !== training)) {
    cancelAnimationFrame(ride.frame);
    ride.observer?.disconnect();
    ride.draw?.dispose();
    ride = null;
  }
  if (!slot) return;
  if (ride) {
    slot.append(ride.host);
    return;
  }
  const host = document.createElement("div");
  host.className = "climb-stage";
  const loading = document.createElement("div");
  loading.className = "climb-loading";
  loading.setAttribute("role", "status");
  loading.innerHTML = '<span class="spinner" aria-hidden="true"></span>Cargando ruta 3D…';
  host.append(loading);
  slot.append(host);
  const current = (ride = { host, training });
  function fallback() {
    if (ride === current)
      host.textContent =
        "3D no disponible. Puedes seguir entrenando con el perfil.";
  }
  import("./alpine.js?v=10")
    .then(async ({ scene, LOST }) => {
      if (ride !== current) return;
      const weather = {
        get value() {
          return training.weather || "morning";
        },
      };
      const draw = await scene(
        host,
        profile.points,
        profile.climb,
        weather,
      );
      if (ride !== current) return draw.dispose();
      current.draw = draw;
      loading.remove();
      const legs = new Legs(), stance = new Stance();
      let last = performance.now(),
        meters = training.km * 1000,
        dirty = true,
        ghosts,
        view,
        clock = training.clock,
        light;
      current.observer = new ResizeObserver(() => (dirty = true));
      current.observer.observe(host);
      function frame(now) {
        if (ride !== current) return;
        const dt = Math.min(0.25, (now - last) / 1000);
        last = now;
        const target = training.preview ?? training.km * 1000;
        if (light !== weather.value) {
          light = weather.value;
          dirty = true;
        }
        // Looking around the climb isn't riding it, so the ghosts stay out.
        const riding = training.preview == null ? training.ghosts : null;
        if (ghosts !== riding) {
          ghosts = riding;
          dirty = true;
        }
        // The rider and the ghosts move on one continuous clock.
        let next = target;
        const before = clock;
        if (training.running) view ??= new Playhead(training.clock, meters, now);
        // On a pause, finish the second still being shown instead of skipping it.
        else if (training.preview != null || clock >= training.clock) view = null;
        if (view) {
          view.push(training.clock, target, now);
          ({ clock, meters: next } = view.at(now));
        } else clock = training.clock;
        if (dirty || next !== meters || (ghosts?.length && clock !== before)) {
          if (view) {
            const { cadence, load } = next !== meters ? effort() : { cadence: 0, load: 0 };
            legs.update(dt, cadence);
            stance.update(dt, { cadence, load, slope: profile.points[Math.min(profile.points.length - 1, Math.round(next / 5))][3] / 100 });
          }
          meters = next;
          try {
            // True while the scenery around a new position is still arriving.
            dirty = draw(meters, legs.phase, ghosts?.length ? { ghosts, clock } : null, { stand: stance.standing, effort: stance.load });
          } catch (error) {
            // Phones take the graphics away from pages in the background.
            if (error.message === LOST && host.parentElement && recoveries++ < 3) {
              const parent = host.parentElement;
              host.remove();
              mountRide(null);
              mountRide(parent, training, profile, effort);
            } else fallback();
            return;
          }
        }
        current.frame = requestAnimationFrame(frame);
      }
      frame(last);
    })
    .catch(fallback);
}
