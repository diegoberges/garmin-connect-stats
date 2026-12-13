/**
 * Calidad de datos (informe del dashboard, §3.5): actividades que conviene revisar en Garmin Connect
 * porque distorsionan las estadísticas. Son heurísticas sencillas; un aviso no significa que esté mal. Las carreras
 * sin FC no se avisan: no tienen arreglo en Garmin (simplemente no cuentan en la carga).
 *  - Duplicada: mismo tipo de deporte, empieza a menos de 5 min de otra y la distancia difiere < 5 %.
 *  - GPS: velocidad imposible para el deporte, o distancia 0 con más de 10 min en un deporte con GPS.
 *  - FC: máxima por encima de 220 ppm o media mayor que la máxima.
 */
import type { Activity } from './garmin/types';
import { sportGroup } from './volume';

export type IssueKind = 'duplicate' | 'gps' | 'hr' | 'cadence_lock';
export const ISSUE_LABELS: Record<IssueKind, string> = {
  duplicate: 'Posible duplicada',
  gps: 'Posible error de GPS',
  hr: 'FC imposible',
  cadence_lock: 'Posible bloqueo de cadencia',
};

export interface DataIssue {
  activity: Activity;
  kind: IssueKind;
  detail: string;
  /** Para duplicadas: la otra actividad. */
  other?: Activity;
}

export const DUP_START_S = 5 * 60;
export const DUP_DISTANCE = 0.05;
/** Sin distancia (fuerza, yoga…): la duración total no puede diferir más de un 10 % */
export const DUP_DURATION = 0.1;
/** Velocidad máxima creíble (km/h) por grupo de deporte. */
export const MAX_KMH: Record<string, number> = { run: 25, walk: 12, cycling: 80 };
export const ZERO_DISTANCE_MIN = 10;
export const MAX_HR = 220;
export const CADENCE_LOCK_DIFF_BPM = 2;
export const CADENCE_LOCK_MIN_HR = 155;
export const CADENCE_LOCK_MIN_S = 20 * 60;

/** Qué hacer en Garmin Connect con cada aviso (la app solo lee: se corrige allí). */
export const ISSUE_ACTIONS: Record<IssueKind, string> = {
  duplicate: 'Borra una de las dos en Garmin Connect.',
  gps: 'Corrige la distancia o el tipo de deporte en Garmin Connect.',
  hr: 'Suele ser el sensor (sobre todo al empezar). Garmin no deja quitar solo la FC: recorta el tramo malo o bórrala.',
  cadence_lock: 'Abre la actividad para confirmar en el FIT si el sensor óptico se enganchó a la cadencia.',
};

/**
 * Pasos en Garmin Connect para cada aviso: web (rueda dentada ⚙ de la actividad) y app (menú ⋮).
 * Garmin no permite borrar solo la FC de una actividad; «Recortar actividad» recalcula sus cifras y
 * también deja ajustar la distancia (solo en carrera, ciclismo, caminata, senderismo y elíptica).
 */
export const ISSUE_STEPS: Record<IssueKind, string[]> = {
  duplicate: [
    'Abre las dos y quédate con la más completa (la que tenga FC y GPS).',
    'En la otra, web: rueda dentada ⚙ (arriba a la derecha) → Eliminar. App: menú ⋮ → Eliminar actividad.',
    'Vuelve aquí y pulsa «Volver a revisar».',
  ],
  gps: [
    'Si el tipo está mal (p. ej. cinta guardada como carrera), web: pulsa el icono del tipo junto al título y elige el correcto. App: menú ⋮ → Editar → Tipo de actividad.',
    'Si la distancia está mal, web: rueda dentada ⚙ → Recortar actividad, ajusta la distancia y guarda. App: menú ⋮ → Editar → Recortar actividad.',
    'Vuelve aquí y pulsa «Volver a revisar».',
  ],
  hr: [
    'Abre la actividad y busca el pico en la gráfica de FC.',
    'Si está al principio o al final, web: rueda dentada ⚙ → Recortar actividad, deja el pico fuera y guarda. App: menú ⋮ → Editar → Recortar actividad.',
    'Si está en medio, no se puede quitar solo: déjala como está o, si te estropea las estadísticas, elimínala (⚙ → Eliminar).',
    'Vuelve aquí y pulsa «Volver a revisar».',
  ],
  cadence_lock: [
    'En el detalle de la actividad comprueba si se usó sensor óptico de muñeca y si FC y cadencia van paralelas en la gráfica.',
    'Si es un bloqueo de cadencia, no uses su FC media para comparar eficiencia ni zonas; una banda pectoral o ajustar más la correa evita el artefacto.',
    'Si recortas o eliminas la sesión en Garmin Connect, vuelve aquí y pulsa «Volver a revisar».',
  ],
};

/** Enlace a la actividad en Garmin Connect (la propia web de Garmin, con una actividad que ya es tuya allí). */
export const garminActivityUrl = (id: number) => `https://connect.garmin.com/modern/activity/${id}`;

const dec = (x: number) => x.toFixed(1).replace('.', ',');
const INDOOR = /treadmill|indoor|virtual|trainer|elliptical/;

const startSeconds = (a: Activity) => Date.parse(a.startLocal.replace(' ', 'T')) / 1000;

/** Mismo deporte: misma familia (carrera, caminata, ciclismo, fuerza); en el resto (yoga, natación, pádel…), el mismo tipo. */
function sameSport(a: Activity, b: Activity): boolean {
  const group = sportGroup(a.typeKey);
  if (group !== sportGroup(b.typeKey)) return false;
  return group !== 'other' || a.typeKey === b.typeKey;
}

function isDuplicatePair(a: Activity, b: Activity): boolean {
  if (!sameSport(a, b)) return false;
  const maxKm = Math.max(a.distanceKm, b.distanceKm);
  // Con distancia se compara la distancia; sin ella (fuerza y otras en sala), la duración
  if (maxKm > 0) return Math.abs(a.distanceKm - b.distanceKm) / maxKm <= DUP_DISTANCE;
  const maxS = Math.max(a.durationS, b.durationS);
  return maxS === 0 || Math.abs(a.durationS - b.durationS) / maxS <= DUP_DURATION;
}

function duplicateDetail(a: Activity, b: Activity): string {
  const gapMin = Math.round((startSeconds(a) - startSeconds(b)) / 60);
  const gap = gapMin ? `${gapMin} min después que` : 'a la vez que';
  const start = `Empieza ${gap} otra del mismo deporte`;
  const maxKm = Math.max(a.distanceKm, b.distanceKm);
  if (maxKm > 0) {
    return `${start}, con ${dec(a.distanceKm)} km frente a ${dec(b.distanceKm)} km (umbral: ${DUP_START_S / 60} min y ${DUP_DISTANCE * 100} %)`;
  }
  const minA = Math.round(a.durationS / 60);
  const minB = Math.round(b.durationS / 60);
  return `${start}, con ${minA} min frente a ${minB} min (umbral: ${DUP_START_S / 60} min y ${DUP_DURATION * 100} % de duración)`;
}

function duplicates(activities: Activity[]): DataIssue[] {
  const sorted = activities.toSorted((a, b) => a.startLocal.localeCompare(b.startLocal));
  const out: DataIssue[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i];
    for (let j = i - 1; j >= 0 && startSeconds(a) - startSeconds(sorted[j]) <= DUP_START_S; j--) {
      if (isDuplicatePair(a, sorted[j])) {
        out.push({ activity: a, other: sorted[j], kind: 'duplicate', detail: duplicateDetail(a, sorted[j]) });
        break;
      }
    }
  }
  return out;
}

function gpsIssue(a: Activity): DataIssue | undefined {
  const group = sportGroup(a.typeKey);
  const limit = MAX_KMH[group];
  if (limit === undefined || INDOOR.test(a.typeKey)) return undefined;
  if (a.distanceKm === 0 && a.movingS > ZERO_DISTANCE_MIN * 60) {
    return {
      activity: a,
      kind: 'gps',
      detail: `0 km en ${dec(a.movingS / 60)} min en movimiento (umbral: ${ZERO_DISTANCE_MIN} min): sin GPS o con el tipo de deporte equivocado`,
    };
  }
  const kmh = a.movingS > 0 ? a.distanceKm / (a.movingS / 3600) : 0;
  if (kmh > limit) {
    return { activity: a, kind: 'gps', detail: `${dec(kmh)} km/h de media (máximo creíble: ${limit} km/h)` };
  }
  return undefined;
}

function hrIssue(a: Activity): DataIssue | undefined {
  if (a.maxHr && a.maxHr > MAX_HR)
    return { activity: a, kind: 'hr', detail: `FC máxima de ${a.maxHr} ppm (límite: ${MAX_HR} ppm)` };
  if (a.avgHr && a.maxHr && a.avgHr > a.maxHr) {
    return { activity: a, kind: 'hr', detail: `FC media (${a.avgHr} ppm) mayor que la máxima (${a.maxHr} ppm)` };
  }
  return undefined;
}

function cadenceLockIssue(a: Activity): DataIssue | undefined {
  if (sportGroup(a.typeKey) !== 'run') return undefined;
  if (a.movingS < CADENCE_LOCK_MIN_S) return undefined;
  if (a.avgHr === undefined || a.cadenceSpm === undefined) return undefined;
  if (a.avgHr < CADENCE_LOCK_MIN_HR || a.cadenceSpm < 145) return undefined;
  if (Math.abs(a.avgHr - a.cadenceSpm) > CADENCE_LOCK_DIFF_BPM) return undefined;
  return {
    activity: a,
    kind: 'cadence_lock',
    detail: `FC media (${Math.round(a.avgHr)} ppm) casi idéntica a la cadencia (${Math.round(a.cadenceSpm)} pasos/min) en ${Math.round(a.movingS / 60)} min; abre la actividad para confirmarlo en el FIT`,
  };
}

export function dataIssues(activities: Activity[]): DataIssue[] {
  const out = duplicates(activities);
  for (const a of activities) {
    const gps = gpsIssue(a);
    if (gps) out.push(gps);
    const hr = hrIssue(a);
    if (hr) out.push(hr);
    const lock = cadenceLockIssue(a);
    if (lock) out.push(lock);
  }
  return out.sort((x, y) => y.activity.startLocal.localeCompare(x.activity.startLocal));
}
