// Saved maps on the map server, with a personal access token (make one in the editor: Access tokens).
// It reuses the editor's own API client, so it speaks to the server exactly as the editor does.
import { ApiError, createMap, deleteMap, listMaps, openMap, saveMap, setApiBase, type MapRecord, type MapSummary, type Saved } from '../../src/api';
import { ToolError } from './session';

type Fetch = typeof fetch;

export class Account {
  constructor(readonly url = process.env.MAP_EDITOR_URL, private readonly token = process.env.MAP_EDITOR_TOKEN, private readonly f?: Fetch) {
    if (url) setApiBase(url);
  }

  get configured(): boolean { return Boolean(this.url && this.token); }
  get address(): string | undefined { return this.url; }

  private async call<T>(fn: (token: string, f?: Fetch) => Promise<T>): Promise<T> {
    if (!this.url || !this.token) {
      throw new ToolError('Saved maps are not set up. Make an access token in the editor (sign in, then "Access tokens"), then start this program with MAP_EDITOR_URL (for example https://map-editor.mr-salih.org) and MAP_EDITOR_TOKEN set.');
    }
    try {
      return await fn(this.token, this.f);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.status === 401) throw new ToolError('The server did not accept the access token. It may have expired or been revoked: make a new one in the editor ("Access tokens") and update MAP_EDITOR_TOKEN.');
      throw new ToolError(e.message);
    }
  }

  list(): Promise<MapSummary[]> { return this.call((t, f) => listMaps(t, f)); }
  open(id: string): Promise<MapRecord> { return this.call((t, f) => openMap(t, id, f)); }
  create(doc: unknown): Promise<Saved> { return this.call((t, f) => createMap(t, doc, f)); }
  update(id: string, doc: unknown, baseVersion: number): Promise<Saved> { return this.call((t, f) => saveMap(t, id, doc, baseVersion, f)); }
  remove(id: string): Promise<void> { return this.call((t, f) => deleteMap(t, id, f)); }
}
