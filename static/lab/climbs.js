import catalog from "./catalog.json" with { type: "json" };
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

export function drawClimbProfile(chart, points, m) {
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
  ctx.fillStyle = "#123e37";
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
let ride;
export function mountRide(slot, training, profile, cadence) {
  if (ride && (!slot || ride.training !== training)) {
    cancelAnimationFrame(ride.frame);
    ride.observer?.disconnect();
    ride.host
      .querySelector("canvas")
      ?.getContext("webgl2")
      ?.getExtension("WEBGL_lose_context")
      ?.loseContext();
    ride = null;
  }
  if (!slot) return;
  if (ride) {
    slot.append(ride.host);
    return;
  }
  const host = document.createElement("div");
  host.className = "climb-stage";
  host.textContent = "Cargando paisaje 3D…";
  slot.append(host);
  const current = (ride = { host, training });
  function fallback() {
    if (ride === current)
      host.textContent =
        "3D no disponible. Puedes seguir entrenando con el perfil.";
  }
  import("./alpine.js?v=7")
    .then(async ({ scene }) => {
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
      if (ride !== current) return;
      host.firstChild.remove();
      let phase = 0,
        last = performance.now(),
        meters = training.km * 1000,
        dirty = true,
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
        const next = training.running
          ? Math.min(
              target,
              meters +
                Math.max(training.speed / 3.6, (target - meters) * 2) * dt,
            )
          : target;
        if (dirty || next !== meters) {
          if (training.running && next !== meters)
            phase += (dt * cadence() * Math.PI) / 30;
          meters = next;
          try {
            draw(meters, phase);
          } catch {
            fallback();
            return;
          }
          dirty = false;
        }
        current.frame = requestAnimationFrame(frame);
      }
      frame(last);
    })
    .catch(fallback);
}
