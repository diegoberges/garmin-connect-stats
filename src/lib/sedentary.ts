/**
 * Sedentarismo frente a actividad física moderada-vigorosa (AFMV):
 * Ekelund et al. (BJSM 2020, >44.000 personas con acelerómetro): permanecer ≥ 9,5 h/día sedentario
 * se asocia a mayor mortalidad, pero acumular ~30–40 min/día de AFMV atenúa drásticamente ese riesgo.
 * Aquí no se multiplican ×2 los minutos vigorosos porque Ekelund mide tiempo real de AFMV.
 */
import type { Activity, DayHealth, SedentaryDay } from './garmin/types';

export const SEDENTARY_HIGH_H = 9.5;
export const SEDENTARY_WATCH_H = 8;
export const MVPA_OFFSET_MIN = 35;
export const SEDENTARY_MIN_DAYS = 3;

export interface SedentaryPoint {
  date: string;
  sedentaryH: number;
  activeH: number;
  mvpaMin: number;
}

export interface SedentarySummary {
  days: SedentaryPoint[];
  avgSedentaryH: number;
  avgActiveH: number;
  avgMvpaMin: number;
  tone: 'ok' | 'warn';
  label: string;
  detail: string;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function classifySedentary(avgSedH: number, avgMvpaMin: number): Pick<SedentarySummary, 'tone' | 'label' | 'detail'> {
  if (avgSedH < SEDENTARY_WATCH_H) {
    return {
      tone: 'ok',
      label: 'Poco sedentarismo',
      detail: 'Por debajo de 8 h/día sentado de media.',
    };
  }
  if (avgSedH < SEDENTARY_HIGH_H) {
    return {
      tone: 'ok',
      label: 'Sedentarismo moderado',
      detail:
        avgMvpaMin >= MVPA_OFFSET_MIN
          ? 'Entre 8 y 9,5 h/día, bien compensado con tu actividad diaria.'
          : 'Entre 8 y 9,5 h/día; suma algo más de movimiento diario cuando puedas.',
    };
  }
  if (avgMvpaMin >= MVPA_OFFSET_MIN) {
    return {
      tone: 'ok',
      label: 'Muchas horas sentado, compensadas con ejercicio',
      detail: `Superas las ${SEDENTARY_HIGH_H.toLocaleString('es-ES')} h/día sentado, pero tus ≥ ${MVPA_OFFSET_MIN} min/día de actividad moderada-vigorosa atenúan el riesgo (Ekelund 2020).`,
    };
  }
  return {
    tone: 'warn',
    label: 'Sedentarismo alto sin suficiente actividad',
    detail: `Superas las ${SEDENTARY_HIGH_H.toLocaleString('es-ES')} h/día sentado con menos de ${MVPA_OFFSET_MIN} min/día de actividad moderada-vigorosa.`,
  };
}

/** Cruza las horas sedentarias diarias con la AFMV real (sin doble peso a vigorosos). */
export function analyzeSedentary(
  sedentary: SedentaryDay[],
  health: DayHealth[],
  activities: Pick<Activity, 'date' | 'hrZonesS'>[] = [],
): SedentarySummary | undefined {
  if (sedentary.length < SEDENTARY_MIN_DAYS) return undefined;
  const garminMvpa = new Map<string, number>();
  for (const d of health) {
    const m = (d.intensityModerate ?? 0) + (d.intensityVigorous ?? 0);
    if (m > 0) garminMvpa.set(d.date, m);
  }
  const actMvpa = new Map<string, number>();
  for (const a of activities) {
    const min = ((a.hrZonesS[1] ?? 0) + (a.hrZonesS[2] ?? 0) + (a.hrZonesS[3] ?? 0) + (a.hrZonesS[4] ?? 0)) / 60;
    if (min > 0) actMvpa.set(a.date, (actMvpa.get(a.date) ?? 0) + min);
  }

  const days = sedentary
    .toSorted((a, b) => a.date.localeCompare(b.date))
    .map((s) => ({
      date: s.date,
      sedentaryH: s.sedentaryS / 3600,
      activeH: (s.activeS + s.highlyActiveS) / 3600,
      mvpaMin: Math.round(Math.max(garminMvpa.get(s.date) ?? 0, actMvpa.get(s.date) ?? 0)),
    }));

  const avgSedentaryH = mean(days.map((d) => d.sedentaryH));
  const avgActiveH = mean(days.map((d) => d.activeH));
  const avgMvpaMin = mean(days.map((d) => d.mvpaMin));

  return {
    days,
    avgSedentaryH,
    avgActiveH,
    avgMvpaMin,
    ...classifySedentary(avgSedentaryH, avgMvpaMin),
  };
}
