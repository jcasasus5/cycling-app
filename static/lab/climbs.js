export const climbs = [
  {
    id: "navafria",
    stats: {
      distance_km: 11.47,
      elevation_gain_m: 661,
      end_altitude_m: 1770.97,
      avg_grade_percent: 5.74,
      max_grade_percent: 11.5,
    },
    name: "Navafría",
    from: "Lozoya",
    match: /\bnava ?fria\b/,
    exclude: /segovia|torrecaballeros/,
  },
  {
    id: "morcuera",
    stats: {
      distance_km: 9.365,
      elevation_gain_m: 633,
      end_altitude_m: 1773.09,
      avg_grade_percent: 6.65,
      max_grade_percent: 11.9,
    },
    name: "La Morcuera",
    from: "Miraflores de la Sierra",
    match: /\bmorcuera\b/,
    exclude: /rascafria|alameda/,
  },
  {
    id: "navacerrada",
    stats: {
      distance_km: 19.685,
      elevation_gain_m: 981,
      end_altitude_m: 1855.99,
      avg_grade_percent: 4.96,
      max_grade_percent: 10.6,
    },
    name: "Navacerrada",
    from: "Collado Villalba",
    match: /\bnavacerrada\b/,
    exclude: /granja|revueltas|segovia|cercedilla|valsain/,
  },
  {
    id: "aubisque",
    stats: {
      distance_km: 18.145,
      elevation_gain_m: 1204,
      end_altitude_m: 1707.47,
      avg_grade_percent: 6.53,
      max_grade_percent: 12.3,
    },
    name: "Aubisque",
    from: "Laruns",
    match: /\b(aubisque|aubisuqe)\b/,
    exclude: /soulor|argeles|arrens/,
    fr: true,
  },
  {
    id: "blanque",
    stats: {
      distance_km: 9.435,
      elevation_gain_m: 721,
      end_altitude_m: 1037.03,
      avg_grade_percent: 7.59,
      max_grade_percent: 14.6,
    },
    name: "Marie Blanque",
    from: "Escot",
    match: /\bmarie[ -]?blanque\b/,
    exclude: /bielle|bilheres|ossau/,
    fr: true,
  },
];
export function climbFor(route) {
  if (!route?.is_owner) return;
  const title = route.name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
  const found = climbs.filter(
    (c) => c.match.test(title) && !c.exclude.test(title),
  );
  if (found.length === 1) return found[0];
}
export async function climbProfile(climb) {
  const response = await fetch("/static/lab/" + climb.id + ".json");
  if (!response.ok) throw Error("No se pudo cargar el perfil 3D.");
  const points = await response.json();
  const distance_km = (points.length - 1) / 200;
  const start_altitude_m = points[0][2],
    end_altitude_m = points.at(-1)[2];
  const segments = [];
  // Store an editable summary. The trainer reads the finer samples directly.
  for (let i = 0; i < points.length - 1; i += 20) {
    const j = Math.min(i + 20, points.length - 1);
    segments.push({
      start_km: i / 200,
      end_km: j / 200,
      start_altitude_m: points[i][2],
      end_altitude_m: points[j][2],
      grade_percent: +(((points[j][2] - points[i][2]) * 20) / (j - i)).toFixed(
        2,
      ),
    });
  }
  const draft = {
    name: climb.name + " desde " + climb.from,
    is_public: false,
    distance_km,
    start_altitude_m,
    end_altitude_m,
    segments,
    elevation_gain_m: points
      .slice(1)
      .reduce((sum, p, i) => sum + Math.max(0, p[2] - points[i][2]), 0),
    avg_grade_percent: (end_altitude_m - start_altitude_m) / (10 * distance_km),
    max_grade_percent: Math.max(...points.map((p) => p[3])),
  };
  return { draft, points, climb };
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
  import("./alpine.js?v=4")
    .then(async ({ scene }) => {
      if (ride !== current) return;
      const draw = await scene(host, profile.points, false, profile.climb);
      if (ride !== current) return;
      host.firstChild.remove();
      let phase = 0,
        last = performance.now(),
        meters = training.km * 1000,
        dirty = true;
      current.observer = new ResizeObserver(() => (dirty = true));
      current.observer.observe(host);
      function frame(now) {
        if (ride !== current) return;
        const dt = Math.min(0.25, (now - last) / 1000);
        last = now;
        const target = training.km * 1000;
        const next = training.running
          ? Math.min(
              target,
              meters +
                Math.max(training.speed / 3.6, (target - meters) * 2) * dt,
            )
          : target;
        if (dirty || next !== meters) {
          if (next !== meters) phase += (dt * cadence() * Math.PI) / 30;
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
