import { defineMiddleware } from 'astro:middleware';
import { readSettings } from './lib/settings';
import { takeFlash } from './lib/flash';
import { withSecurityHeaders } from './lib/security-headers';
import { VIEW_COOKIE, viewParams } from './lib/view-state';

export const onRequest = defineMiddleware(async (context, next) => {
  context.locals.settings = readSettings(context.cookies);
  context.locals.flash = takeFlash(context.cookies);
  // Filtros de la página: de la URL o, si va limpia, de la cookie de vista (lib/view-state.ts)
  context.locals.query = viewParams(context.url, context.cookies.get(VIEW_COOKIE, { decode: (v) => v })?.value);
  return withSecurityHeaders(await next());
});
