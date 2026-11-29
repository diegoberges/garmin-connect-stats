/**
 * Familias de actividad: deciden qué métricas tienen sentido (ritmo, velocidad, distancia…).
 * Los typeKey vienen de Garmin (/activity-service/activity/activityTypes/simple).
 */
import type { ColorSlot } from './chart-spec';

export type ActivityKind = 'foot' | 'cycling' | 'swim' | 'other';

export function kindOf(typeKey: string): ActivityKind {
  if (/swim/.test(typeKey)) return 'swim';
  if (/cycl|bik|ride|bmx|mtb/.test(typeKey)) return 'cycling';
  if (/run|walk|hik|rucking|mountaineering|canicross|snow_shoe/.test(typeKey)) return 'foot';
  return 'other';
}

/** Tiene sentido hablar de distancia (y de km por semana). */
export const hasDistance = (k: ActivityKind) => k !== 'other';

/** Ritmo o velocidad de una sesión en la unidad natural de su familia (undefined si no aplica). */
export function speedValue(k: ActivityKind, distanceKm: number, movingS: number): number | undefined {
  if (distanceKm <= 0.05 || movingS <= 0) return undefined;
  if (k === 'foot') return movingS / distanceKm; // s/km
  if (k === 'swim') return movingS / (distanceKm * 10); // s/100 m
  if (k === 'cycling') return distanceKm / (movingS / 3600); // km/h
  return undefined;
}

export const speedLabel = (k: ActivityKind) => (k === 'cycling' ? 'Velocidad media' : 'Ritmo medio');
const SPEED_UNIT: Record<ActivityKind, string> = { foot: '/km', cycling: 'km/h', swim: '/100 m', other: '/km' };
export const speedUnit = (k: ActivityKind) => SPEED_UNIT[k];

/** Mapa topográfico (curvas de nivel) para deportes de montaña; callejero para el resto. */
export const mapStyleFor = (typeKey: string): 'topo' | 'street' =>
  /trail|hik|mountain|backcountry|snow_shoe|enduro_mtb|cyclocross|gravel|ski/.test(typeKey) ? 'topo' : 'street';

/**
 * Color fijo de cada tipo en las gráficas por tipo (Actividades y Rendimiento), para que "azul = carrera" valga en
 * toda la web: carrera azul, caminar naranja, fuerza aqua y trail amarillo. Si dos tipos piden el mismo color, o el tipo
 * no tiene uno propio, toma el primero libre; "Otras" (OTHERS_KEY) se queda con el que sobre.
 */
export const OTHERS_KEY = '__otras';
function preferredSlot(typeKey: string): ColorSlot | undefined {
  if (/trail/.test(typeKey)) return 4;
  if (/run/.test(typeKey)) return 1;
  if (/walk|hik/.test(typeKey)) return 2;
  if (/strength|hiit|crossfit|indoor_cardio/.test(typeKey)) return 3;
  return undefined;
}
export function typeSlots(keys: string[]): Map<string, ColorSlot> {
  const slots = new Map<string, ColorSlot>();
  const free = new Set<ColorSlot>([1, 2, 3, 4]);
  for (const k of keys) {
    const s = preferredSlot(k);
    if (k !== OTHERS_KEY && s && free.has(s)) {
      slots.set(k, s);
      free.delete(s);
    }
  }
  for (const k of [...keys.filter((k) => k !== OTHERS_KEY), ...keys.filter((k) => k === OTHERS_KEY)]) {
    if (slots.has(k)) continue;
    const s = [...free][0] ?? 4;
    slots.set(k, s);
    free.delete(s);
  }
  return slots;
}
