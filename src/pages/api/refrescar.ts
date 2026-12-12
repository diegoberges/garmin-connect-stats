/**
 * "Volver a revisar las actividades" (Calidad de datos): guarda la hora en la cookie `gcs_refresco` para que lo
 * cacheado de actividades antes de ese momento no valga y se pida de nuevo a Garmin (ver lib/garmin/refresh.ts).
 * Solo POST (la precarga de enlaces nunca debe cambiar nada) y vuelta a la página de origen con un aviso.
 */
import type { APIRoute } from 'astro';
import { safeRedirectPath, setFlash, type Flash } from '../../lib/flash';
import { requestRefresh } from '../../lib/garmin/refresh';

export const POST: APIRoute = async ({ request, cookies, locals, url, redirect }) => {
  const form = await request.formData();
  const secure = url.protocol === 'https:';
  let flash: Flash;
  if (!locals.settings.garminApiKey) {
    flash = { type: 'error', text: 'Conecta tu cuenta de Garmin para revisar tus actividades.' };
  } else {
    const wait = requestRefresh(cookies, secure);
    flash = wait
      ? { type: 'error', text: `Acabas de revisarlas: espera ${wait} s para volver a pedirlas a Garmin.` }
      : { type: 'success', text: 'Actividades pedidas de nuevo a Garmin.' };
  }
  setFlash(cookies, flash, secure);
  return redirect(safeRedirectPath(form.get('redirect')), 303);
};
