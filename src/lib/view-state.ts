/**
 * Estado de la vista (filtros, periodo, página…) fuera de la URL. Los enlaces siguen llevando sus parámetros
 * (`?semanas=12`), que es lo que funciona sin JavaScript. Con JavaScript, `scripts/view-state.ts` los guarda en la
 * cookie `gcs_vista` (un objeto ruta → parámetros) y navega a la URL limpia. El servidor usa los parámetros de la
 * URL si los hay y, si no, los de la cookie para esa ruta.
 *
 * No guarda nada personal: solo la elección de cada página (qué periodo, qué tipo, qué página de la tabla).
 */
export const VIEW_COOKIE = 'gcs_vista';
/** Tope de la cookie, para que un valor manipulado no crezca sin límite. */
const MAX_COOKIE = 2000;
const MAX_VALUE = 300;

/** Quita las barras finales de una ruta sin usar regex con backtracking. */
function trimTrailingSlashes(pathname: string): string {
  let end = pathname.length;
  while (end > 0 && pathname[end - 1] === '/') end--;
  return pathname.slice(0, end);
}

/** Clave de una ruta: todas las fichas de actividad comparten la suya (el contexto de la lista de la que vienes). */
export function viewKey(pathname: string): string {
  const path = trimTrailingSlashes(pathname) || '/';
  return /^\/actividades\/\d+$/.test(path) ? '/actividades/:id' : path;
}

/** Lee la cookie con tolerancia: cualquier cosa rara se ignora. */
export function parseViewCookie(raw: string | undefined): Record<string, string> {
  if (!raw || raw.length > MAX_COOKIE) return {};
  try {
    const data: unknown = JSON.parse(decodeURIComponent(raw));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(data)) {
      if (/^\/[a-z0-9/:_-]*$/i.test(k) && typeof v === 'string' && v.length <= MAX_VALUE) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** Parámetros con los que se pinta la página: los de la URL o, si no trae, los guardados para esa ruta. */
export function viewParams(url: URL, cookie: string | undefined): URLSearchParams {
  if (url.search.length > 1) return new URLSearchParams(url.search);
  const saved = parseViewCookie(cookie)[viewKey(url.pathname)];
  return new URLSearchParams(saved ?? '');
}
