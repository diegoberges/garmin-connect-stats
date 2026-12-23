/**
 * URLs limpias: los filtros (periodo, tipo, página…) no se ven en la barra de direcciones.
 *
 * Los enlaces llevan sus parámetros (sin JavaScript funcionan tal cual). Al pulsar uno, se guardan en la cookie
 * `gcs_vista` para su ruta (lib/view-state.ts, que es lo que lee el servidor) y se navega a la ruta sin ellos. El
 * ancla tampoco va en la URL: se recuerda en sessionStorage y se baja a ella al cargar. Así recargar mantiene lo
 * elegido y la URL queda como la de una aplicación.
 *
 * - Un enlace sin parámetros a una página la deja en su estado por defecto (como antes), salvo `data-vista="keep"`.
 * - Cambiar un filtro de la misma página reemplaza la entrada del historial: atrás vuelve a la página anterior, no
 *   al filtro anterior.
 */
import { parseViewCookie, VIEW_COOKIE, viewKey } from '../lib/view-state';

const ANCHOR_KEY = 'gcs_ancla';
const MAX_AGE = 60 * 60 * 24 * 30;

function readCookie(): Record<string, string> {
  const raw = document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${VIEW_COOKIE}=`))
    ?.slice(VIEW_COOKIE.length + 1);
  return parseViewCookie(raw);
}

/** Guarda (o borra, si va vacío) el estado de una ruta. */
function remember(pathname: string, search: string) {
  const state = readCookie();
  const key = viewKey(pathname);
  const value = search.replace(/^\?/, '');
  if (value) state[key] = value;
  else delete state[key];
  const json = encodeURIComponent(JSON.stringify(state));
  // biome-ignore lint/suspicious/noDocumentCookie: cookie de preferencias sencilla; Cookie Store API no es Baseline
  document.cookie = `${VIEW_COOKIE}=${json}; Path=/; Max-Age=${MAX_AGE}; SameSite=Lax; Secure`;
}

/** ¿Es una página de la web (no la API, ni dev, ni un archivo)? */
function isPage(url: URL): boolean {
  return url.origin === location.origin && !/^\/(api|dev)\//.test(url.pathname) && !/\.\w+$/.test(url.pathname);
}

function saveAnchor(hash: string) {
  try {
    if (hash.length > 1) sessionStorage.setItem(ANCHOR_KEY, hash.slice(1));
    else sessionStorage.removeItem(ANCHOR_KEY);
  } catch {
    // Sin sessionStorage (modo privado estricto): se pierde solo el desplazamiento
  }
}

/** Baja a un elemento por id y le da el foco (como hace el navegador con un ancla), sin tocar la URL. */
function scrollToId(id: string) {
  const el = document.getElementById(decodeURIComponent(id));
  if (!el) return;
  // Las tarjetas plegadas (FoldCard) se abren al llegar a ellas
  if (el instanceof HTMLDetailsElement) el.open = true;
  el.scrollIntoView();
  if (!el.matches('a, button, input, select, textarea, [tabindex]')) el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: true });
}

/** Navega a `href` con la URL limpia. La usan los enlaces y las filas pulsables de las tablas. */
export function navigate(href: string) {
  const url = new URL(href, location.href);
  if (!isPage(url)) {
    location.assign(url);
    return;
  }
  remember(url.pathname, url.search);
  saveAnchor(url.hash);
  if (url.pathname === location.pathname) location.replace(url.pathname);
  else location.assign(url.pathname);
}

function onClick(ev: MouseEvent) {
  if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
  const a = (ev.target as Element).closest('a');
  if (!a || a.hasAttribute('download') || (a.target && a.target !== '_self')) return;
  const raw = a.getAttribute('href') ?? '';
  const url = new URL(a.href, location.href);
  if (!isPage(url)) return;

  // Ancla de la propia página ("Ir a", "Saltar al contenido"): bajar sin escribir el # en la URL
  if (raw.startsWith('#')) {
    if (raw.length < 2) return;
    ev.preventDefault();
    scrollToId(raw.slice(1));
    return;
  }
  if (a.dataset.vista === 'keep' && !url.search) return;
  // Sin parámetros ni ancla, la navegación normal sirve (y aprovecha la precarga); solo se olvida el estado
  if (!raw.includes('?') && !raw.includes('#')) {
    remember(url.pathname, '');
    return;
  }
  ev.preventDefault();
  navigate(url.href);
}

// En window (fase de burbuja): después del indicador de carga y de los que cancelan el clic (menú de perfil)
window.addEventListener('click', onClick);

// Con el # en la URL (enlace abierto en otra pestaña) el navegador ya baja, pero no abre una tarjeta plegada
const direct = location.hash.slice(1);
if (direct && document.getElementById(decodeURIComponent(direct)) instanceof HTMLDetailsElement) scrollToId(direct);

// Ancla pendiente de la navegación anterior: bajar a ella
try {
  const id = sessionStorage.getItem(ANCHOR_KEY);
  if (id) {
    sessionStorage.removeItem(ANCHOR_KEY);
    scrollToId(id);
  }
} catch {
  // Sin sessionStorage
}
