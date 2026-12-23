// Full window view of a climb. The whole document goes full screen and CSS makes the
// scene fill it, so it survives redrawing the page, and phones without the
// Fullscreen API still get a view that covers the window.
const IDLE = 3000;

// available(): whether there is a climb on screen. change(): redraw after entering or leaving.
export function fullView(available, change) {
  const { body, documentElement: root } = document;
  let on = false, timer;
  function awake() {
    body.classList.remove("ride-idle");
    clearTimeout(timer);
    if (on) timer = setTimeout(() => body.classList.add("ride-idle"), IDLE);
  }
  function set(next) {
    if (on === next) return;
    on = next;
    body.classList.toggle("ride-full", on);
    awake();
    if (on) root.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  const toggle = (next = !on) => {
    if (next && !available()) return;
    set(next);
    change();
  };
  document.addEventListener("fullscreenchange", () => {
    if (on && !document.fullscreenElement) toggle(false);
  });
  for (const type of ["pointermove", "pointerdown", "keydown"]) document.addEventListener(type, awake, { passive: true });
  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (event.target.closest?.("input:not([type=range]), textarea, select, [contenteditable]")) return;
    if (event.key === "Escape" && on) toggle(false);
    if (event.key.toLowerCase() === "f" && available()) toggle();
  });
  return {
    get on() { return on; },
    toggle,
    // Without redrawing, for use while drawing a page that has no climb.
    leave: () => set(false),
  };
}

export const FULL_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>`;
export const EXIT_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/></svg>`;
