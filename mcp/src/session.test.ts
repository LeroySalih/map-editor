import { describe, expect, it } from 'vitest';
import { renderSvg } from '../../src/render';
import { LIMITS, MapSession, ToolError, sheetInfo } from './session';

const s = () => new MapSession();
const throws = (fn: () => unknown, re: RegExp) => { expect(fn).toThrow(ToolError); expect(fn).toThrow(re); };

describe('terrain', () => {
  it('adds each kind with its minimum points and returns an id', () => {
    const m = s();
    expect(m.addTerrain('hill', [[50, 50], [90, 50], [70, 90]])).toBeTruthy();
    expect(m.addTerrain('river', [[0, 100], [200, 120]], 9)).toBeTruthy();
    expect(m.addTerrain('wall', [[10, 10], [60, 10], [60, 60]])).toBeTruthy();
    expect(m.addTerrain('bridge', [[100, 100], [100, 130]])).toBeTruthy();
    expect(m.addTerrain('port', [[300, 200], [340, 200]])).toBeTruthy();
    expect(m.doc.features.map((f) => f.type)).toEqual(['hill', 'river', 'wall', 'bridge', 'port']);
    expect(m.doc.features[1].width).toBe(9);
  });
  it('explains what is wrong, so the AI can fix it', () => {
    const m = s();
    throws(() => m.addTerrain('hill', [[1, 1], [2, 2]]), /at least 3 points/);
    throws(() => m.addTerrain('river', [[1, 1]]), /at least 2 points/);
    throws(() => m.addTerrain('bridge', [[1, 1], [2, 2], [3, 3]]), /exactly 2 points/);
    throws(() => m.addTerrain('port', [[1, 1], [2, 2], [3, 3]]), /land end first/);
    throws(() => m.addTerrain('wall', [[1, 1], [500, 2]]), /off the sheet.*x must be 0 to 420/);
    throws(() => m.addTerrain('wall', [[1, 1], [5, -3]]), /off the sheet/);
    throws(() => m.addTerrain('wall', [[Number.NaN, 1], [5, 3]]), /off the sheet/);
    expect(m.doc.features).toHaveLength(0);   // a refused call changes nothing, not even the undo history
    expect(() => m.undo()).toThrow(/Nothing to undo/);
  });
  it('clamps a river width and ignores width on other pieces', () => {
    const m = s();
    m.addTerrain('river', [[0, 100], [200, 120]], 99);
    m.addTerrain('road', [[0, 100], [200, 120]], 5);
    expect(m.doc.features[0].width).toBe(30);
    expect(m.doc.features[1].width).toBeUndefined();
  });
  it('stops at the limits', () => {
    const m = s();
    m.doc.features = Array.from({ length: LIMITS.features }, (_, i) => ({ id: String(i), type: 'road' as const, points: [[1, 1], [2, 2]] as [number, number][] }));
    throws(() => m.addTerrain('road', [[1, 1], [2, 2]]), /at most 5000/);
  });
});

describe('generating', () => {
  it('is deterministic per seed, and "all" replaces the terrain but not the markers', () => {
    const a = s(), b = s();
    a.addObjective(100, 100); a.addSpawn(50, 50);
    a.generate('all', 7); b.generate('all', 7);
    const shape = (m: MapSession) => m.doc.features.map((f) => ({ ...f, id: '' }));
    expect(shape(a)).toEqual(shape(b));
    expect(a.doc.seed).toBe(7);
    expect(a.doc.objectives).toHaveLength(1);
    expect(a.doc.spawns).toHaveLength(1);
    const before = a.doc.features.length;
    a.generate('all', 8);
    expect(a.doc.features.length).not.toBe(0);
    expect(before).toBeGreaterThan(0);
  });
  it('adds one kind at a time without touching the rest', () => {
    const m = s();
    m.addTerrain('sea', [[300, 150], [400, 150], [400, 250]]);
    const ids = m.generate('wood', 3, 4);
    expect(ids).toHaveLength(4);
    expect(m.doc.features).toHaveLength(5);
    m.generate('river', 2); m.generate('sea', 2);
    expect(m.doc.features.map((f) => f.type).filter((t) => t === 'river')).toHaveLength(1);
    throws(() => m.generate('all', -1), /whole number/);
    throws(() => m.generate('all', 1.5), /whole number/);
  });
});

describe('markers', () => {
  it('numbers objectives and letters spawn points, reusing the lowest free one', () => {
    const m = s();
    const o1 = m.addObjective(100, 100), o2 = m.addObjective(120, 100), o3 = m.addObjective(140, 100);
    m.addSpawn(30, 100); const sb = m.addSpawn(390, 100);
    expect(m.doc.objectives.map((o) => o.label)).toEqual(['1', '2', '3']);
    expect(m.doc.spawns.map((x) => x.label)).toEqual(['A', 'B']);
    m.deleteItems([o2, sb]);
    m.addObjective(160, 100); m.addSpawn(200, 100);
    expect(m.doc.objectives.map((o) => o.label)).toEqual(['1', '3', '2']);
    expect(m.doc.spawns.map((x) => x.label)).toEqual(['A', 'B']);
    expect([o1, o3].every(Boolean)).toBe(true);
  });
  it('takes a given label, and refuses bad positions and labels', () => {
    const m = s();
    m.addSpawn(10, 10, 'Attacker');
    expect(m.doc.spawns[0].label).toBe('Attacker');
    throws(() => m.addObjective(500, 10), /off the sheet/);
    throws(() => m.addObjective(10, 10, ''), /1 to 20/);
    throws(() => m.addObjective(10, 10, 'x'.repeat(21)), /1 to 20/);
  });
});

describe('looking, selecting and removing', () => {
  it('finds items in a box like the editor does, and deletes them', () => {
    const m = s();
    const wall = m.addTerrain('wall', [[0, 0], [300, 300 * 0.99]]);
    m.addTerrain('wood', [[300, 40], [330, 40], [320, 70]]);
    const o = m.addObjective(150, 150);
    expect(m.findInBox(140, 140, 160, 160).sort()).toEqual([wall, o].sort());   // the diagonal wall crosses it
    expect(m.findInBox(250, 20, 290, 60)).toEqual([]);                          // inside the wall's bounding box, far from the wall
    expect(m.list().terrain).toHaveLength(2);
    expect(m.deleteItems([wall, 'nope'])).toEqual({ removed: 1, unknown: ['nope'] });
    expect(() => m.deleteItems(['nope'])).toThrow(/None of those ids/);
    expect(m.doc.features.map((f) => f.id)).not.toContain(wall);
  });
});

describe('map properties, undo, clear, load', () => {
  it('sets properties, validates them, and undoes', () => {
    const m = s();
    expect(m.setProperties({ title: 'Ridge', background: '#1B2A3C', grid: false })).toEqual(['title', 'background', 'grid']);
    expect(m.doc.background).toBe('#1b2a3c');
    expect(m.setProperties({})).toEqual([]);
    expect(() => m.undo(2)).not.toThrow();   // only one real change was recorded; the empty call left no step
    expect(m.doc.title).toBe('Untitled Mission');
    throws(() => m.setProperties({ background: 'red' }), /#rrggbb|# and 6 hex/);
    throws(() => m.setProperties({ title: 'x'.repeat(201) }), /200/);
  });
  it('clears pieces only, and clear/new/generate are all undoable', () => {
    const m = s();
    m.setProperties({ title: 'Keep me' });
    m.generate('all', 3); m.addObjective(100, 100); m.addSpawn(50, 50);
    expect(m.clear().removed).toBeGreaterThan(2);
    expect(m.doc.features).toHaveLength(0);
    expect(m.doc.title).toBe('Keep me');
    m.undo();
    expect(m.doc.features.length).toBeGreaterThan(0);
    m.newMap();
    expect(m.doc.title).toBe('Untitled Mission');
    m.undo();
    expect(m.doc.title).toBe('Keep me');
  });
  it('loads old files (upgrading them) and refuses bad ones', () => {
    const m = s();
    m.load(JSON.stringify({ version: 1, title: 'Old', rules: '', seed: 1, features: [], objectives: [] }), { id: 'x', version: 2 });
    expect(m.doc).toMatchObject({ version: 4, grid: true, background: '#e9dfc7', spawns: [] });
    expect(m.link).toEqual({ id: 'x', version: 2 });
    throws(() => m.load('not json'), /valid JSON/);
    throws(() => m.load(JSON.stringify({ version: 9 })), /not a map this editor can open/);
    expect(m.doc.title).toBe('Old');   // a refused load leaves the map alone
  });
  it('new map unlinks from a saved map', () => {
    const m = s(); m.link = { id: 'a', version: 1 }; m.newMap();
    expect(m.link).toBeNull();
  });
});

describe('output and facts', () => {
  it('renders the same SVG as the editor', () => {
    const m = s(); m.generate('all', 4); m.addSpawn(60, 100);
    expect(m.svg()).toBe(renderSvg(m.doc, true));
    expect(m.svg()).toContain('xmlns="http://www.w3.org/2000/svg"');
  });
  it('round-trips through JSON', () => {
    const m = s(); m.generate('all', 4); m.addObjective(100, 100);
    const n = s(); n.load(m.toJson());
    expect(n.doc).toEqual(m.doc);
  });
  it('tells the AI the sheet facts', () => {
    const f = sheetInfo();
    expect(f.sheet).toMatchObject({ width: 420, height: 297 });
    expect(f.frame.titleBar.y1).toBe(23);
    expect(f.frame.rulesPanel.y0).toBe(265);
    expect(f.hexGrid.acrossFlatsMm).toBe(20);
    expect(f.terrain.bridge.minPoints).toBe(2);
    expect(f.terrain.hill.kind).toMatch(/area/);
    expect(Object.keys(f.terrain)).toHaveLength(9);
  });
});
