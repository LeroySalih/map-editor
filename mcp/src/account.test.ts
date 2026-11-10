import { describe, expect, it } from 'vitest';
import { Account } from './account';
import { ToolError } from './session';

const reply = (body: unknown, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status });
function fake(res: Response | ((url: string) => Response)) {
  const calls: { url: string; method: string; auth: string }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: String(init.method), auth: String((init.headers as Record<string, string>).Authorization) });
    return typeof res === 'function' ? res(url) : res;
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe('account client', () => {
  it('says how to set it up when it is not configured', async () => {
    const a = new Account(undefined, undefined);
    expect(a.configured).toBe(false);
    await expect(a.list()).rejects.toThrow(/MAP_EDITOR_URL.*MAP_EDITOR_TOKEN/);
    await expect(a.list()).rejects.toBeInstanceOf(ToolError);
  });
  it('talks to the server with the token, using the editor\'s own client', async () => {
    const { f, calls } = fake(reply([{ id: 'a', title: 'T', version: 1, updatedAt: 'x' }]));
    const a = new Account('https://maps.example.org/', 'mep_secret', f);
    expect(a.configured).toBe(true);
    expect((await a.list())[0].id).toBe('a');
    expect(calls[0]).toEqual({ url: 'https://maps.example.org/api/v1/maps', method: 'GET', auth: 'Bearer mep_secret' });
  });
  it('creates, updates (with the base version), opens and deletes', async () => {
    let r = fake(reply({ id: 'n', version: 1, updatedAt: 'x' }, 201));
    let a = new Account('https://m.test', 't', r.f);
    expect((await a.create({ doc: 1 })).id).toBe('n');
    r = fake(reply({ id: 'n', version: 2, updatedAt: 'x' })); a = new Account('https://m.test', 't', r.f);
    expect((await a.update('n', { doc: 2 }, 1)).version).toBe(2);
    expect(r.calls[0].method).toBe('PUT');
    r = fake(reply({ id: 'n', title: 't', version: 2, updatedAt: 'x', doc: {} })); a = new Account('https://m.test', 't', r.f);
    expect((await a.open('n')).title).toBe('t');
    r = fake(reply(null, 204)); a = new Account('https://m.test', 't', r.f);
    await expect(a.remove('n')).resolves.toBeUndefined();
    expect(r.calls[0].method).toBe('DELETE');
  });
  it('turns server refusals into messages the AI can act on', async () => {
    const bad = new Account('https://m.test', 't', fake(reply({ error: { code: 'unauthorized', message: 'no' } }, 401)).f);
    await expect(bad.list()).rejects.toThrow(/expired or been revoked.*Access tokens/);
    const conflict = new Account('https://m.test', 't', fake(reply({ error: { code: 'conflict', message: 'This map was changed somewhere else.' } }, 409)).f);
    await expect(conflict.update('n', {}, 1)).rejects.toThrow(/changed somewhere else/);
    const down = new Account('https://m.test', 't', (async () => { throw new TypeError('net'); }) as unknown as typeof fetch);
    await expect(down.list()).rejects.toThrow(/Can't reach the map server/);
  });
});
