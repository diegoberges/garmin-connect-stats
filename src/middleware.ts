import { defineMiddleware } from 'astro:middleware';
import { readSettings } from './lib/settings';
import { takeFlash } from './lib/flash';
import { withSecurityHeaders } from './lib/security-headers';
import { VIEW_COOKIE, viewParams } from './lib/view-state';
import { ensureToken } from './lib/garmin/token-cookie';
import { fixturesEnabled } from './lib/garmin/fixtures';
import { readRefresh } from './lib/garmin/refresh';

/** Rutas que no piden datos a Garmin: no hace falta preparar el token (ajustes valida la key por su cuenta). */
const needsToken = (pathname: string) => pathname !== '/' && !pathname.startsWith('/api/');

export const onRequest = defineMiddleware(async (context, next) => {
  context.locals.settings = readSettings(context.cookies);
  context.locals.flash = takeFlash(context.cookies);
  context.locals.activitiesSince = readRefresh(context.cookies);
  // Filtros de la página: de la URL o, si va limpia, de la cookie de vista (lib/view-state.ts)
  context.locals.query = viewParams(context.url, context.cookies.get(VIEW_COOKIE, { decode: (v) => v })?.value);
  // Token de Garmin desde la cookie (o uno nuevo, una sola vez) antes de que la página empiece a pedir datos
  const apiKey = context.locals.settings.garminApiKey;
  if (apiKey && !fixturesEnabled() && needsToken(context.url.pathname)) {
    await ensureToken(context.cookies, apiKey, context.url.protocol === 'https:');
  }
  return withSecurityHeaders(await next());
});
