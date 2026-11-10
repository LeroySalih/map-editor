import { DOMParser } from '@xmldom/xmldom';
import { describe, expect, it } from 'vitest';
import { genMap } from './generate';
import { newDoc, type Feature } from './model';
import { renderSvg } from './render';

/** The exported SVG is a standalone file, so it must be strict XML (browsers forgive an inline SVG, but not a .svg file or the PNG export). */
function parse(svg: string): { errors: string[]; root: Element } {
  const errors: string[] = [];
  const doc = new DOMParser({
    onError: (level: string, msg: string) => { if (level !== 'warning') errors.push(`${level}: ${msg}`); },
  }).parseFromString(svg, 'image/svg+xml');
  return { errors, root: doc.documentElement as unknown as Element };
}

/** A document that uses every piece the editor can draw. */
function everything() {
  const d = newDoc();
  d.title = 'Siege of "the" <Ridge> & co';
  d.rules = 'Hold the middle & the <ridge>.\nSecond line with "quotes"';
  d.features = genMap(9);
  const extra: Feature[] = [
    { id: 'w1', type: 'wall', points: [[50, 100], [120, 100], [120, 160], [60, 190]] },
    { id: 'b1', type: 'bridge', points: [[200, 120], [200, 150]] },
    { id: 'p1', type: 'port', points: [[300, 200], [340, 200]] },
    { id: 'r1', type: 'road', points: [[10, 250], [200, 240], [400, 260]] },
    { id: 'd1', type: 'desert', points: [[250, 40], [330, 50], [320, 100]] },
    { id: 's1', type: 'sea', points: [[300, 150], [400, 150], [400, 250], [300, 250]] },
  ];
  d.features.push(...extra);
  d.objectives.push({ id: 'o"1', x: 80, y: 80, label: '1' }, { id: 'o2', x: 340, y: 90, label: '<2>' });
  d.spawns.push({ id: 's"a', x: 60, y: 130, label: 'A' }, { id: 'sb', x: 360, y: 130, label: 'B&' });
  return d;
}

describe('exported SVG is well-formed XML', () => {
  it('for a map that uses every piece', () => {
    const { errors, root } = parse(renderSvg(everything(), true));
    expect(errors).toEqual([]);
    expect(root.nodeName).toBe('svg');
  });
  it('with the grid off, on a dark background, and with nothing on it', () => {
    const d = everything(); d.grid = false; d.background = '#1b2a3c';
    expect(parse(renderSvg(d, true)).errors).toEqual([]);
    expect(parse(renderSvg(newDoc(), true)).errors).toEqual([]);
  });
  it('for each kind of piece on its own', () => {
    for (const f of everything().features) {
      const d = newDoc(); d.features = [f];
      expect(parse(renderSvg(d, true)).errors, f.type).toEqual([]);
    }
  });
  it('no element repeats an attribute (the bug that broke wall exports)', () => {
    const svg = renderSvg(everything(), true);
    for (const tag of svg.match(/<[a-zA-Z][^>]*>/g) ?? []) {
      const names = [...tag.matchAll(/\s([a-zA-Z:-]+)=/g)].map((m) => m[1]);
      expect(names.length, tag.slice(0, 80)).toBe(new Set(names).size);
    }
  });
});
