import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChartSpec } from '../lib/chart-spec';
import { buildOptions, CHART_CURSOR_EVENT, type ChartCursorDetail, fmt, type ChartEnv } from './chart-options';

const env: ChartEnv = { css: (n) => `var(${n})`, width: 900, viewportWidth: 1280 };
const cats = (n: number) => Array.from({ length: n }, (_, i) => `d${i}`);

describe('fmt', () => {
  it('formatos en español', () => {
    expect(fmt('pace', 305)).toBe('5:05 /km');
    expect(fmt('pace100', 95)).toBe('1:35 /100 m');
    expect(fmt('hm', 5400)).toBe('1 h 30');
    expect(fmt('hm', 0)).toBe('0');
    expect(fmt('km', 12.34)).toBe('12,3 km');
    expect(fmt('dec2', 1.2)).toBe('1,20');
    expect(fmt('int', null)).toBe('—');
    // Minutos desde las 12:00: 660 = 23:00, 780 = 01:00 del día siguiente, 1140 = 07:00
    expect(fmt('clock', 660)).toBe('23:00');
    expect(fmt('clock', 780)).toBe('01:00');
    expect(fmt('clock', 1140)).toBe('07:00');
  });
});

describe('buildOptions', () => {
  it('zoom solo si se pide, con el botón de restablecer y sin descargas', () => {
    const base: ChartSpec = {
      type: 'line',
      categories: cats(5),
      series: [{ name: 'A', data: [1, 2, 3, 4, 5] }],
      format: 'int',
    };
    expect(buildOptions(base, env).chart?.zoom?.enabled).toBe(false);
    expect(buildOptions(base, env).chart?.toolbar?.show).toBe(false);
    const z = buildOptions({ ...base, zoom: true, group: 'g' }, env).chart!;
    expect(z.zoom?.enabled).toBe(true);
    expect(z.zoom?.type).toBe('x');
    expect(z.toolbar?.show).toBe(true);
    expect(z.toolbar?.tools?.reset).toBe(true);
    expect(z.toolbar?.tools?.download).toBe(false);
    expect(buildOptions({ ...base, zoom: true, zoomControls: false }, env).chart?.toolbar?.show).toBe(false);
  });

  it('con banda: rangeArea, leyenda visible y la banda sin puntos ni trazo', () => {
    const spec: ChartSpec = {
      type: 'line',
      categories: cats(10),
      band: { name: 'Rango', data: cats(10).map(() => [1, 2]) },
      series: [{ name: 'Valor', data: cats(10).map(() => 1.5) }],
      format: 'int',
    };
    const o = buildOptions(spec, env);
    expect(o.chart?.type).toBe('rangeArea');
    expect(o.legend?.show).toBe(true);
    expect((o.markers as { size: number[] }).size[0]).toBe(0);
    expect((o.stroke as { width: number[] }).width[0]).toBe(0);
    expect(o.xaxis?.categories).toBeUndefined();
  });

  it('ritmo: eje invertido con pasos redondos', () => {
    const spec: ChartSpec = {
      type: 'line',
      categories: cats(3),
      series: [{ name: 'R', data: [301, 322, 338] }],
      format: 'pace',
      reversed: true,
    };
    const y = buildOptions(spec, env).yaxis as { reversed: boolean; min: number; max: number; forceNiceScale: boolean };
    expect(y.reversed).toBe(true);
    expect([y.min, y.max]).toEqual([300, 345]);
    expect(y.forceNiceScale).toBe(false);
  });

  it('series tenues: color translúcido y sin puntos', () => {
    const spec: ChartSpec = {
      type: 'line',
      categories: cats(5),
      series: [
        { name: 'A', data: [1, 2, 3, 4, 5], color: 1 },
        { name: 'B', data: [1, 2, 3, 4, 5], color: 1, faint: true },
      ],
      format: 'int',
    };
    const o = buildOptions(spec, env);
    expect(o.colors).toEqual(['var(--viz-1)', 'var(--viz-1)cc']);
    expect((o.markers as { size: number[] }).size).toEqual([3, 0]);
    expect((o.stroke as { dashArray: number[] }).dashArray).toEqual([0, 4]);
    expect((o.legend as { markers: { shape: string[] } }).markers.shape).toEqual(['circle', 'line']);
  });

  it('points: puntos en la serie medida y no en la media', () => {
    const spec: ChartSpec = {
      type: 'line',
      categories: cats(5),
      series: [
        { name: 'Media', data: [1, 2, 3, 4, 5], color: 1, points: false },
        { name: 'Cada rodaje', data: [1, 2, 3, 4, 5], color: 1, faint: true, points: true },
      ],
      format: 'int',
    };
    expect((buildOptions(spec, env).markers as { size: number[] }).size).toEqual([0, 3]);
  });

  it('amplitud mínima del eje: datos estables no parecen grandes cambios', () => {
    const spec: ChartSpec = {
      type: 'line',
      categories: cats(3),
      series: [{ name: 'FC', data: [41, 42, 43] }],
      format: 'bpm',
      minSpan: 10,
    };
    const y = buildOptions(spec, env).yaxis as { min: number; max: number };
    expect(y.max - y.min).toBe(10);
    expect(y.min).toBe(35);
  });

  it('etiquetas del eje x según el ancho real cuando hay muchas categorías', () => {
    const spec: ChartSpec = {
      type: 'bar',
      categories: cats(30),
      series: [{ name: 'A', data: cats(30).map(() => 1) }],
      format: 'int',
    };
    expect(buildOptions(spec, { ...env, width: 900 }).xaxis?.tickAmount).toBe(8);
    expect(buildOptions(spec, { ...env, width: 300 }).xaxis?.tickAmount).toBe(3);
  });
});

describe('cursor del grupo', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('las gráficas de un grupo avisan del punto bajo el cursor y de la salida (-1); sin grupo, nada', () => {
    const sent: ChartCursorDetail[] = [];
    vi.stubGlobal('document', {
      dispatchEvent: (e: CustomEvent<ChartCursorDetail>) => {
        expect(e.type).toBe(CHART_CURSOR_EVENT);
        sent.push(e.detail);
        return true;
      },
    });
    const base: ChartSpec = {
      type: 'line',
      categories: cats(3),
      series: [{ name: 'A', data: [1, 2, 3] }],
      format: 'int',
    };
    expect(buildOptions(base, env).chart?.events).toBeUndefined();
    type Handler = (e: unknown, chart: unknown, opts?: { dataPointIndex?: number | string }) => void;
    const events = buildOptions({ ...base, group: 'actividad' }, env).chart!.events as {
      mouseMove: Handler;
      mouseLeave: Handler;
    };
    events.mouseMove(null, null, { dataPointIndex: 2 });
    events.mouseMove(null, null, { dataPointIndex: '1' });
    events.mouseMove(null, null, {});
    events.mouseLeave(null, null);
    expect(sent).toEqual([
      { group: 'actividad', index: 2 },
      { group: 'actividad', index: 1 },
      { group: 'actividad', index: -1 },
      { group: 'actividad', index: -1 },
    ]);
  });
});

describe('series solo de puntos', () => {
  it('line: false quita el trazo, deja los puntos aunque haya muchas categorías y usa un círculo en la leyenda', () => {
    const spec: ChartSpec = {
      type: 'line',
      categories: cats(60),
      series: [
        { name: 'Media', data: cats(60).map(() => 1) },
        { name: 'Cada carrera', data: cats(60).map(() => 2), faint: true, line: false },
      ],
      format: 'int',
    };
    const o = buildOptions(spec, env);
    expect((o.stroke as { width: number[] }).width).toEqual([2, 0]);
    expect(o.markers?.size).toEqual([0, 4]);
    expect(o.legend?.markers?.shape).toEqual(['circle', 'circle']);
  });
});

describe('estilo «cuaderno de laboratorio»', () => {
  it('highlightLast: la historia en gris y la última categoría en su color; la leyenda, en su color', () => {
    const spec: ChartSpec = {
      type: 'bar',
      categories: cats(4),
      series: [{ name: 'Pasos', data: [1, 2, 3, 4], color: 1, highlightLast: true }],
      format: 'int',
    };
    const o = buildOptions(spec, env);
    const color = o.colors![0] as (x: { dataPointIndex: number }) => string;
    expect(color({ dataPointIndex: 3 })).toBe('var(--viz-1)');
    expect(color({ dataPointIndex: 2 })).toBe('var(--viz-muted)66');
    expect(o.legend?.markers?.fillColors).toEqual(['var(--viz-1)']);
  });

  it('highlightLabels: la leyenda explica los dos tonos y deja de alternar series', () => {
    const spec: ChartSpec = {
      type: 'bar',
      categories: cats(4),
      series: [
        {
          name: 'Sueño',
          data: [1, 2, 3, 4],
          color: 1,
          highlightLast: true,
          highlightLabels: ['Anoche', 'Noches anteriores'],
        },
        { name: 'Alerta', data: [null, null, 1, null], color: 4 },
      ],
      format: 'hm',
    };
    const o = buildOptions(spec, env);
    expect(o.legend?.customLegendItems).toEqual(['Anoche', 'Noches anteriores', 'Alerta']);
    expect(o.legend?.markers?.fillColors).toEqual(['var(--viz-1)', 'var(--viz-muted)66', 'var(--viz-4)']);
    expect(o.legend?.show).toBe(true);
    expect(o.legend?.onItemClick?.toggleDataSeries).toBe(false);
  });

  it('endLabel: el último valor en la leyenda; nada sin el flag', () => {
    const spec: ChartSpec = {
      type: 'line',
      categories: cats(3),
      series: [
        { name: 'Media', data: [50, 52, null], color: 1, endLabel: true },
        { name: 'Cada noche', data: [48, 55, 51], faint: true },
      ],
      format: 'ms',
    };
    const legend = buildOptions(spec, env).legend;
    const opts = { seriesIndex: 0, w: { config: {}, globals: {} } } as never;
    expect(legend?.formatter?.('Media', opts)).toBe(`Media · ${fmt('ms', 52)}`);
    expect(legend?.formatter?.('Cada noche', opts)).toBe('Cada noche');
    expect(buildOptions(spec, env).annotations).toBeUndefined();
    expect(buildOptions({ ...spec, series: [spec.series[1]] }, env).legend?.formatter).toBeUndefined();
  });
});
