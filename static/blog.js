// Shows the public blog pages inside the app, next to its menu.

// The session lives on this page and articles come from outside: only plain
// content passes. Scripts, forms, frames, handlers and data attributes do not.
const TAGS = new Set(("a article aside b blockquote br caption cite code dd del div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 " +
  "header hr i img li mark ol p pre s small span strong sub sup table tbody td tfoot th thead time tr u ul").split(" "));
const ATTRIBUTES = new Set("alt class colspan datetime height href id loading rowspan scope src start style title width".split(" "));
const PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);

export async function loadBlog(path, { open, leave }) {
  const response = await fetch(path);
  // A missing article has its own page.
  if (!response.ok && response.status !== 404) throw new Error("No se ha podido cargar el blog.");
  // Nothing runs or loads in a parsed document until its nodes are shown.
  const main = new DOMParser().parseFromString(await response.text(), "text/html").querySelector("main");
  if (!main) throw new Error("No se ha podido cargar el blog.");
  clean(main);
  main.querySelector(".try")?.remove(); // Invites visitors to the app.
  const page = document.createElement("section");
  page.className = "blog";
  page.append(...main.childNodes);
  page.addEventListener("click", (event) => followLink(event, page, open, leave));
  return page;
}

function clean(root) {
  for (const element of root.querySelectorAll("*")) {
    if (element.namespaceURI !== "http://www.w3.org/1999/xhtml" || !TAGS.has(element.localName)) {
      element.remove();
      continue;
    }
    for (const { name, value } of [...element.attributes]) {
      if (!ATTRIBUTES.has(name) || ((name === "href" || name === "src") && !safeUrl(value))) element.removeAttribute(name);
    }
    if (element.localName === "a" && element.hasAttribute("href") && !inApp(element)) {
      element.target = "_blank";
      element.rel = "noopener";
    }
  }
}

function safeUrl(value) {
  try {
    return PROTOCOLS.has(new URL(value, location.origin).protocol);
  } catch {
    return false;
  }
}

function inApp(link) {
  const url = new URL(link.getAttribute("href"), location.origin);
  return url.origin === location.origin && (url.pathname === "/" || /^\/blog(\/|$)/.test(url.pathname));
}

function followLink(event, page, open, leave) {
  const link = event.target.closest("a[href]");
  if (!link || !inApp(link) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  const target = link.getAttribute("href");
  if (target.startsWith("#")) {
    page.querySelector(`#${CSS.escape(decodeURIComponent(target.slice(1)))}`)?.scrollIntoView({ behavior: "smooth" });
    return;
  }
  const { pathname } = new URL(target, location.origin);
  if (pathname === "/") leave();
  else open(pathname);
}
