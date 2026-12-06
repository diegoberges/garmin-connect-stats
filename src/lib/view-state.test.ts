import { describe, expect, it } from 'vitest';
import { parseViewCookie, viewKey, viewParams } from './view-state';

const cookie = (o: unknown) => encodeURIComponent(JSON.stringify(o));

describe('viewKey', () => {
  it('agrupa todas las fichas de actividad y quita la barra final', () => {
    expect(viewKey('/actividades/123')).toBe('/actividades/:id');
    expect(viewKey('/actividades/')).toBe('/actividades');
    expect(viewKey('/actividades///')).toBe('/actividades');
    expect(viewKey('/')).toBe('/');
    expect(viewKey('/rendimiento')).toBe('/rendimiento');
  });
});

describe('parseViewCookie', () => {
  it('ignora lo que no es un objeto de cadenas o tiene claves raras', () => {
    expect(parseViewCookie(undefined)).toEqual({});
    expect(parseViewCookie('no-json')).toEqual({});
    expect(parseViewCookie(cookie([1, 2]))).toEqual({});
    expect(parseViewCookie(cookie({ '/salud': 'vfc=12m', '/x': 3, 'javascript:': 'a' }))).toEqual({
      '/salud': 'vfc=12m',
    });
  });
  it('descarta valores demasiado largos y cookies enormes', () => {
    expect(parseViewCookie(cookie({ '/salud': 'a'.repeat(301) }))).toEqual({});
    expect(parseViewCookie('x'.repeat(2001))).toEqual({});
  });
});

describe('viewParams', () => {
  const saved = cookie({ '/rendimiento': 'semanas=12&carga=carrera', '/actividades/:id': 'desde=competiciones' });
  it('usa la URL si trae parámetros', () => {
    expect(viewParams(new URL('https://x.es/rendimiento?semanas=26'), saved).get('semanas')).toBe('26');
  });
  it('sin parámetros en la URL, usa los guardados para esa ruta', () => {
    const p = viewParams(new URL('https://x.es/rendimiento'), saved);
    expect(p.get('semanas')).toBe('12');
    expect(p.get('carga')).toBe('carrera');
    expect(viewParams(new URL('https://x.es/actividades/987'), saved).get('desde')).toBe('competiciones');
    expect(viewParams(new URL('https://x.es/salud'), saved).size).toBe(0);
  });
  it('conserva los valores con comas (años del comparador)', () => {
    const c = cookie({ '/comparador': new URLSearchParams({ anios: '2024,2025' }).toString() });
    expect(viewParams(new URL('https://x.es/comparador'), c).get('anios')).toBe('2024,2025');
  });
});
