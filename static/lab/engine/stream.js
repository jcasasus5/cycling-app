// Scenery is built a little ahead of the rider, in small slices of each frame.
export function scheduler() {
  let queue = [];
  return {
    push(...tasks) { queue.push(...tasks); },
    // Closest work first, as distances change while riding.
    sort() {
      for (const task of queue) task.distance = task.gap();
      queue.sort((a, b) => b.distance - a.distance);
    },
    // Works for some milliseconds, plus whatever it takes to finish what is closer than "urgent".
    // A task whose owner no longer needs it is skipped. Returns what is left.
    run(budget, urgent = 0) {
      const limit = performance.now() + budget;
      while (queue.length && (queue.at(-1).distance < urgent || performance.now() < limit)) {
        const task = queue.pop();
        if (task.wanted()) task.work();
      }
      return queue.length;
    },
    clear() { queue = []; },
  };
}

// Keeps alive the cells around the rider. Each cell has a fixed centre.
export function stream(tasks, { cells, radius, build, drop }) {
  const live = new Map(), waiting = new Set();
  let latest = [0, 0];
  const gap = (c) => Math.hypot(c.x - latest[0], c.z - latest[1]);
  return {
    live,
    update(x, z) {
      latest = [x, z];
      for (const [cell, item] of live)
        if (gap(cell) > radius * 1.2 + 60) {
          drop(item, cell);
          live.delete(cell);
        }
      const list = [];
      for (const cell of cells) {
        const distance = gap(cell);
        if (distance > radius || live.has(cell) || waiting.has(cell)) continue;
        waiting.add(cell);
        list.push({
          gap: () => gap(cell),
          wanted: () => {
            if (gap(cell) <= radius * 1.2 + 60) return true;
            waiting.delete(cell);
            return false;
          },
          work: () => {
            waiting.delete(cell);
            live.set(cell, build(cell));
          },
        });
      }
      if (list.length) tasks.push(...list);
    },
    clear() {
      for (const [cell, item] of live) drop(item, cell);
      live.clear();
      waiting.clear();
    },
  };
}
