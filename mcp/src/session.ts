// The working map and everything you can do to it: the editor's functions, without a browser. Pure logic, no MCP in here,
// so it is tested directly. It reuses the editor's own modules (model, generate, select, markers, render) so a map built here
// behaves exactly like one built by hand.
import { genBlobs, genMap, genRiver, genSea } from '../../src/generate';
import { nextObjectiveLabel, nextSpawnLabel } from '../../src/markers';
import {
  CLOSED, DEFAULT_BG, GRID_MM, MARGIN, SHEET, isHex, isStraight, minPoints, newDoc, uid, validate,
  type Feature, type MapDoc, type Pt, type Terrain,
} from '../../src/model';
import { renderSvg } from '../../src/render';
import { idsInRect, rectOf } from '../../src/select';

/** An error whose message is meant to be read by the AI (and the person): what went wrong and what to do instead. */
export class ToolError extends Error {}

export const TERRAIN_TYPES = ['hill', 'wood', 'desert', 'sea', 'river', 'road', 'wall', 'bridge', 'port'] as const;
export const LIMITS = { features: 5000, pointsPerFeature: 2000, objectives: 500, spawns: 100, history: 100 } as const;

const inSheet = (p: Pt) => p[0] >= 0 && p[0] <= SHEET.w && p[1] >= 0 && p[1] <= SHEET.h;
const num = (v: number) => Number.isFinite(v);

export interface Link { id: string; version: number }

export class MapSession {
  doc: MapDoc = newDoc();
  /** The saved map on the server this one is linked to (after account_open_map or account_save_map). */
  link: Link | null = null;
  private history: string[] = [];

  /** Remember the map as it is, so the next change can be undone. */
  private snapshot(): void {
    this.history.push(JSON.stringify(this.doc));
    if (this.history.length > LIMITS.history) this.history.shift();
  }

  // ---- the map as a whole ------------------------------------------------------------------------------
  summary() {
    const d = this.doc;
    return {
      title: d.title, background: d.background, grid: d.grid, seed: d.seed,
      terrain: d.features.length, objectives: d.objectives.length, spawns: d.spawns.length,
      undoSteps: this.history.length, linkedToSavedMap: this.link,
    };
  }

  newMap(): void {
    this.snapshot();
    this.doc = newDoc();
    this.link = null;
  }

  setProperties(p: { title?: string; rules?: string; background?: string; grid?: boolean }): string[] {
    const changed: string[] = [];
    if (p.title !== undefined && p.title.length > 200) throw new ToolError('The title can be at most 200 characters.');
    if (p.rules !== undefined && p.rules.length > 2000) throw new ToolError('The rules text can be at most 2000 characters.');
    if (p.background !== undefined && !isHex(p.background)) throw new ToolError(`The background must be a colour like ${DEFAULT_BG} (a # and 6 hex digits).`);
    this.snapshot();
    if (p.title !== undefined) { this.doc.title = p.title; changed.push('title'); }
    if (p.rules !== undefined) { this.doc.rules = p.rules; changed.push('rules'); }
    if (p.background !== undefined) { this.doc.background = p.background.toLowerCase(); changed.push('background'); }
    if (p.grid !== undefined) { this.doc.grid = p.grid; changed.push('grid'); }
    if (!changed.length) this.history.pop();   // nothing to undo
    return changed;
  }

  /** Remove every terrain piece, objective and spawn point. The title, rules, background and grid stay. */
  clear(): { removed: number } {
    const removed = this.doc.features.length + this.doc.objectives.length + this.doc.spawns.length;
    this.snapshot();
    this.doc.features = []; this.doc.objectives = []; this.doc.spawns = [];
    return { removed };
  }

  undo(steps = 1): number {
    let done = 0;
    while (done < steps && this.history.length) { this.doc = JSON.parse(this.history.pop()!) as MapDoc; done++; }
    if (!done) throw new ToolError('Nothing to undo.');
    return done;
  }

  /** Replace the working map with a map file's contents. Older versions are upgraded. */
  load(json: string, link: Link | null = null): void {
    let parsed: unknown;
    try { parsed = JSON.parse(json); } catch { throw new ToolError('That is not valid JSON.'); }
    let next: MapDoc;
    try { next = validate(parsed); } catch (e) { throw new ToolError(`That is not a map this editor can open: ${(e as Error).message}`); }
    this.snapshot();
    this.doc = next;
    this.link = link;
  }

  /** The map as JSON text, ready to save. */
  toJson(): string { return JSON.stringify(this.doc, null, 2); }

  // ---- terrain -----------------------------------------------------------------------------------------
  addTerrain(type: Terrain, points: Pt[], width?: number): string {
    const need = minPoints(type);
    if (points.length < need) throw new ToolError(`A ${type} needs at least ${need} points.`);
    if (isStraight(type) && points.length !== 2) {
      throw new ToolError(`A ${type} is a straight piece with exactly 2 points (${type === 'port' ? 'the land end first, then the sea end' : 'one bank, then the other'}).`);
    }
    if (points.length > LIMITS.pointsPerFeature) throw new ToolError(`A piece can have at most ${LIMITS.pointsPerFeature} points.`);
    if (this.doc.features.length >= LIMITS.features) throw new ToolError(`A map can have at most ${LIMITS.features} terrain pieces.`);
    points.forEach((p, i) => {
      if (!num(p[0]) || !num(p[1]) || !inSheet(p)) {
        throw new ToolError(`Point ${i + 1} (${p[0]}, ${p[1]}) is off the sheet. x must be 0 to ${SHEET.w} and y 0 to ${SHEET.h} (millimetres, origin top left, y down).`);
      }
    });
    this.snapshot();
    const f: Feature = { id: uid(), type, points: points.map((p) => [p[0], p[1]] as Pt) };
    if (type === 'river') f.width = Math.min(30, Math.max(1, width ?? 6));
    this.doc.features.push(f);
    return f.id;
  }

  /** Make terrain from a seed: the same seed always gives the same result. `all` replaces everything, like the editor's Generate map button. */
  generate(kind: 'all' | 'hill' | 'wood' | 'desert' | 'river' | 'sea', seed: number, count = 3): string[] {
    if (!Number.isInteger(seed) || seed < 0) throw new ToolError('The seed must be a whole number, 0 or more.');
    this.snapshot();
    let made: Feature[];
    if (kind === 'all') {
      made = genMap(seed);
      this.doc.features = made;
      this.doc.seed = seed;
    } else {
      if (kind === 'river') made = [genRiver(seed)];
      else if (kind === 'sea') made = [genSea(seed)];
      else made = genBlobs(kind, Math.min(20, Math.max(1, Math.floor(count))), seed);
      if (this.doc.features.length + made.length > LIMITS.features) { this.history.pop(); throw new ToolError(`That would pass ${LIMITS.features} terrain pieces.`); }
      this.doc.features.push(...made);
    }
    return made.map((f) => f.id);
  }

  // ---- markers -----------------------------------------------------------------------------------------
  private marker(kind: 'objective' | 'spawn', x: number, y: number, label?: string): string {
    const list = kind === 'objective' ? this.doc.objectives : this.doc.spawns;
    const limit = kind === 'objective' ? LIMITS.objectives : LIMITS.spawns;
    if (!num(x) || !num(y) || !inSheet([x, y])) throw new ToolError(`(${x}, ${y}) is off the sheet. x must be 0 to ${SHEET.w} and y 0 to ${SHEET.h}.`);
    if (label !== undefined && (label.length < 1 || label.length > 20)) throw new ToolError('A label is 1 to 20 characters.');
    if (list.length >= limit) throw new ToolError(`A map can have at most ${limit} ${kind === 'objective' ? 'objectives' : 'spawn points'}.`);
    this.snapshot();
    const id = uid();
    const given = label ?? (kind === 'objective' ? nextObjectiveLabel(list) : nextSpawnLabel(list));
    list.push({ id, x, y, label: given });
    return id;
  }
  addObjective(x: number, y: number, label?: string): string { return this.marker('objective', x, y, label); }
  addSpawn(x: number, y: number, label?: string): string { return this.marker('spawn', x, y, label); }

  // ---- looking at and removing things -------------------------------------------------------------------------
  list() {
    const bbox = (pts: Pt[]) => pts.length ? [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))].map((v) => Math.round(v * 10) / 10) : [];
    return {
      terrain: this.doc.features.map((f) => ({ id: f.id, type: f.type, points: f.points.length, width: f.width, bbox: bbox(f.points) })),
      objectives: this.doc.objectives.map((o) => ({ id: o.id, label: o.label, x: o.x, y: o.y })),
      spawns: this.doc.spawns.map((s) => ({ id: s.id, label: s.label, x: s.x, y: s.y })),
    };
  }

  /** Everything the rectangle touches, as the editor's drag box does. */
  findInBox(x0: number, y0: number, x1: number, y1: number): string[] {
    return idsInRect(this.doc.features, [...this.doc.objectives, ...this.doc.spawns], rectOf([x0, y0], [x1, y1]));
  }

  deleteItems(ids: string[]): { removed: number; unknown: string[] } {
    const want = new Set(ids);
    const have = new Set([...this.doc.features, ...this.doc.objectives, ...this.doc.spawns].map((i) => i.id));
    const unknown = ids.filter((i) => !have.has(i));
    if (unknown.length === ids.length) throw new ToolError(`None of those ids exist on this map: ${unknown.join(', ')}. Use items_list to see the ids.`);
    this.snapshot();
    const before = this.doc.features.length + this.doc.objectives.length + this.doc.spawns.length;
    this.doc.features = this.doc.features.filter((f) => !want.has(f.id));
    this.doc.objectives = this.doc.objectives.filter((o) => !want.has(o.id));
    this.doc.spawns = this.doc.spawns.filter((s) => !want.has(s.id));
    return { removed: before - (this.doc.features.length + this.doc.objectives.length + this.doc.spawns.length), unknown };
  }

  // ---- output ------------------------------------------------------------------------------------------
  svg(): string { return renderSvg(this.doc, true); }
}

/** Facts the AI needs to place things sensibly. */
export function sheetInfo() {
  const R = GRID_MM / Math.sqrt(3);
  return {
    units: 'millimetres',
    sheet: { width: SHEET.w, height: SHEET.h, note: 'A3 landscape. Origin is the top left, x grows right, y grows DOWN.' },
    frame: {
      margin: MARGIN,
      playArea: { x0: MARGIN, y0: MARGIN, x1: SHEET.w - MARGIN, y1: SHEET.h - MARGIN },
      titleBar: { y0: MARGIN, y1: MARGIN + 9, note: 'The title bar covers this strip: keep terrain and markers out of it.' },
      rulesPanel: { y0: SHEET.h - MARGIN - 18, y1: SHEET.h - MARGIN, note: 'The rules text sits in this strip at the bottom.' },
    },
    hexGrid: { acrossFlatsMm: GRID_MM, orientation: 'flat-top', circumradiusMm: Math.round(R * 100) / 100, columnSpacingMm: Math.round(1.5 * R * 100) / 100, rowSpacingMm: GRID_MM, anchor: `centre of the first hex is (${(MARGIN + R).toFixed(2)}, ${MARGIN + GRID_MM / 2})` },
    terrain: Object.fromEntries(TERRAIN_TYPES.map((t) => [t, {
      kind: CLOSED[t] ? 'area (closed outline, filled)' : isStraight(t) ? 'straight piece (exactly 2 points)' : 'line (open path)',
      minPoints: minPoints(t),
    }])),
    notes: {
      river: 'A line with a width in mm (default 6).',
      wall: 'Straight segments with sharp corners.',
      bridge: 'Click one bank, then the opposite bank: a 7 mm wide deck. Draw it over a river.',
      port: 'The land end first, then the sea end: a 5 mm wide pier with a wider head.',
      markers: 'Objectives are numbered 1, 2 ... and spawn points lettered A, B ...: the lowest free one is reused.',
    },
    limits: LIMITS,
  };
}
