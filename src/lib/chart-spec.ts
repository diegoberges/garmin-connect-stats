/**
 * Especificación serializable de una gráfica: la página la genera en el servidor y
 * src/scripts/charts.ts la convierte en opciones de ApexCharts en el navegador.
 */
/** `clock`: hora del día en minutos desde las 12:00 (así una noche no se parte en la medianoche). */
export type ValueFormat =
  | 'int'
  | 'dec1'
  | 'dec2'
  | 'km'
  | 'pace'
  | 'pace100'
  | 'kmh'
  | 'hm'
  | 'bpm'
  | 'ms'
  | 'pct'
  | 'clock';

export type ColorSlot = 1 | 2 | 3 | 4 | 'seq-light';

export interface ChartSeries {
  name: string;
  /** Para 'rangeBar': [min, max] por categoría */
  data: (number | [number, number] | null)[];
  color?: ColorSlot;
  /** Línea fina y translúcida (p. ej. el valor diario detrás de la media de 7 días). */
  faint?: boolean;
  /** Puntos en cada valor: por defecto en las series normales sí y en las tenues no. `true` en una tenue los pone
   * (p. ej. cada rodaje, que es el dato medido) y `false` en una normal los quita (p. ej. la media). */
  points?: boolean;
  /** `false`: solo puntos, sin unirlos (medidas sueltas y ruidosas, p. ej. el VO2máx estimado de cada carrera).
   * Los puntos se ven siempre, aunque el eje tenga muchas categorías. */
  line?: boolean;
  /** «Cuaderno de laboratorio» en barras: la historia en gris y solo el último valor (hoy, anoche) en su color. */
  highlightLast?: boolean;
  /** Con `highlightLast`, la leyenda explica los dos tonos: [la última, las anteriores] (p. ej. «Anoche»,
   * «Noches anteriores»). Sin esto, la leyenda pondría el nombre de la serie en su color y las barras grises
   * quedarían sin explicar. */
  highlightLabels?: [string, string];
  /** «Cuaderno de laboratorio» en líneas: el último valor escrito al final de la línea, en el color de la serie. */
  endLabel?: boolean;
}

export interface ChartSpec {
  type: 'bar' | 'line' | 'area' | 'rangeBar';
  categories: string[];
  series: ChartSeries[];
  format: ValueFormat;
  stacked?: boolean;
  /** Para ritmo: más rápido arriba. */
  reversed?: boolean;
  yMin?: number;
  yMax?: number;
  /** Eje x de fechas reales (categorías en ISO, "2026-11-21"): la distancia entre puntos respeta el tiempo que
   * pasa entre ellos (p. ej. una ruta repetida con meses de diferencia). */
  timeAxis?: boolean;
  /** Número de intervalos del eje Y (p. ej. 3 para no llenar de decimales un eje estrecho). */
  yTicks?: number;
  /** Amplitud mínima del eje Y: con datos muy estables, que ±1 no parezca un gran cambio. */
  minSpan?: number;
  height?: number;
  /** Línea vertical en una categoría del eje x (p. ej. "hoy" en un acumulado anual). */
  xMarker?: { category: string; label: string };
  /** Línea horizontal de referencia (p. ej. objetivo de pasos). */
  reference?: { value: number; label: string };
  /** Banda sombreada de rango normal detrás de las series ([mín, máx] por categoría). */
  band?: { name: string; data: ([number, number] | null)[] };
  /** Gráficas con el mismo grupo comparten el cursor (mismo eje x). */
  group?: string;
  /** Oculta las etiquetas del eje x (en gráficas apiladas solo la de abajo las muestra). */
  hideXLabels?: boolean;
  /** Zoom por selección en el eje x (arrastrando), con botón para restablecer; se sincroniza en el grupo. */
  zoom?: boolean;
  /** Con zoom: muestra los botones (lupa y restablecer). En un grupo basta con mostrarlos en una gráfica. */
  zoomControls?: boolean;
}
