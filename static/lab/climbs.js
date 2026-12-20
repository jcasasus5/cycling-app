export const climbs = [
  {
    id: "angliru",
    name: "Angliru",
    from: "La Vega",
    stats: {
      distance_km: 12.28,
      elevation_gain_m: 1228,
      end_altitude_m: 1554.85,
      avg_grade_percent: 9.84,
      max_grade_percent: 22.8,
    },
    stops: [
      [0, "La Vega"],
      [5800, "Tramo duro"],
      [9925, "Rampa máxima"],
      [11900, "Meta ↗"],
    ],
  },
  {
    id: "portalet",
    name: "Portalet",
    from: "Laruns",
    fr: true,
    stats: {
      distance_km: 29.62,
      elevation_gain_m: 1302,
      end_altitude_m: 1793.45,
      avg_grade_percent: 4.29,
      max_grade_percent: 10.1,
    },
    stops: [
      [0, "Laruns"],
      [13930, "Gabas"],
      [18200, "Fabrèges"],
      [24325, "Galerías"],
      [29300, "Frontera"],
    ],
  },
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
    fr: true,
  },
];
export function climbStops(climb, points) {
  if (climb.stops) return climb.stops;
  const end = (points.length - 1) * 5;
  const peak = points.reduce((best, p, i) => p[3] > points[best][3] ? i : best, 0) * 5;
  return [[0, "Salida"], [Math.round(end / 10) * 5, "Mitad"], [peak, "Rampa máxima"], [end - 250, "Meta ↗"]];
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
  ctx.fillRect((m / end) * (w - 5), 0, 5, h);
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
