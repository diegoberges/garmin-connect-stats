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

export type IssueKind = 'duplicate' | 'gps' | 'hr';
export const ISSUE_LABELS: Record<IssueKind, string> = {
  duplicate: 'Posible duplicada',
  gps: 'Posible error de GPS',
  hr: 'FC imposible',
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
/** Velocidad máxima creíble (km/h) por grupo de deporte. */
export const MAX_KMH: Record<string, number> = { run: 25, walk: 12, cycling: 80 };
export const ZERO_DISTANCE_MIN = 10;
export const MAX_HR = 220;

/** Qué hacer en Garmin Connect con cada aviso (la app solo lee: se corrige allí). */
export const ISSUE_ACTIONS: Record<IssueKind, string> = {
  duplicate: 'Borra una de las dos en Garmin Connect.',
  gps: 'Corrige la distancia o el tipo de deporte en Garmin Connect.',
  hr: 'Suele ser el sensor: revisa la gráfica de FC y recorta la sesión o desactiva la FC en Garmin Connect.',
};

/** Enlace a la actividad en Garmin Connect (la propia web de Garmin, con una actividad que ya es tuya allí). */
export const garminActivityUrl = (id: number) => `https://connect.garmin.com/modern/activity/${id}`;

const dec = (x: number) => x.toFixed(1).replace('.', ',');
const INDOOR = /treadmill|indoor|virtual|trainer|elliptical/;

const startSeconds = (a: Activity) => Date.parse(a.startLocal.replace(' ', 'T')) / 1000;

function duplicates(activities: Activity[]): DataIssue[] {
  const sorted = activities.toSorted((a, b) => a.startLocal.localeCompare(b.startLocal));
  const out: DataIssue[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i];
    for (let j = i - 1; j >= 0 && startSeconds(a) - startSeconds(sorted[j]) <= DUP_START_S; j--) {
      const b = sorted[j];
      if (sportGroup(a.typeKey) !== sportGroup(b.typeKey)) continue;
      const maxKm = Math.max(a.distanceKm, b.distanceKm);
      if (maxKm > 0 && Math.abs(a.distanceKm - b.distanceKm) / maxKm > DUP_DISTANCE) continue;
      const gapMin = Math.round((startSeconds(a) - startSeconds(b)) / 60);
      const km = (x: number) => `${dec(x)} km`;
      out.push({
        activity: a,
        other: b,
        kind: 'duplicate',
        detail:
          `Empieza ${gapMin ? `${gapMin} min después que` : 'a la vez que'} otra del mismo deporte` +
          (maxKm > 0
            ? `, con ${km(a.distanceKm)} frente a ${km(b.distanceKm)} (umbral: 5 min y 5 %)`
            : ' (umbral: 5 min)'),
      });
      break;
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

export function dataIssues(activities: Activity[]): DataIssue[] {
  const out = duplicates(activities);
  for (const a of activities) {
    const gps = gpsIssue(a);
    if (gps) out.push(gps);
    const hr = hrIssue(a);
    if (hr) out.push(hr);
  }
  return out.sort((x, y) => y.activity.startLocal.localeCompare(x.activity.startLocal));
}
