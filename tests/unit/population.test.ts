import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import type { Catalog, CharactersConfig, PopulationEvent, StoreConfig } from '../../src/config/types';
import { AliasRegistry, createInitialState, reduce, type DomainAction, type ReducerEnv } from '../../src/core/reducer';

const read = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
const store = read<StoreConfig>('data/store.json');
const catalog = read<Catalog>('data/catalog.json');
const characters = read<CharactersConfig>('data/characters.json');

function setup(runId: string) {
  const alias = new AliasRegistry(store.maxAliasRecords, store.viewerAliasTtlMs, store.population.maxViewerProxies);
  const env: ReducerEnv = { store, characters, aliasRegistry: alias, paused: false };
  const state = createInitialState(store, characters, catalog, runId, 'medium');
  return { env, alias, state };
}

function apply(state: ReturnType<typeof createInitialState>, action: DomainAction, env: ReducerEnv) {
  return reduce(state, action, env);
}

function occupiedCount(state: ReturnType<typeof createInitialState>): number {
  return Object.values(state.actors).filter((a) => a.lifecycle !== 'inactive').length;
}

function activeCount(state: ReturnType<typeof createInitialState>): number {
  return Object.values(state.actors).filter((a) => a.lifecycle.startsWith('active') || a.lifecycle === 'interacting').length;
}

function nonStaffSpots(state: ReturnType<typeof createInitialState>): string[] {
  return Object.values(state.actors)
    .filter((a) => a.lifecycle !== 'inactive' && a.role !== 'cashier' && a.role !== 'sales_assistant')
    .map((a) => a.waypoint);
}

/** Drive ticks and complete population transitions after 1 simulated second. */
function runFor(
  initial: ReturnType<typeof createInitialState>,
  env: ReducerEnv,
  startMs: number,
  endMs: number,
  onState?: (s: ReturnType<typeof createInitialState>, events: PopulationEvent[]) => void,
): { state: ReturnType<typeof createInitialState>; transitions: PopulationEvent[] } {
  let state = initial;
  const pending: Array<{ due: number; ev: PopulationEvent }> = [];
  const transitions: PopulationEvent[] = [];
  for (let t = startMs + 1000; t <= endMs; t += 1000) {
    const due = pending.filter((p) => p.due <= t);
    for (const p of due) {
      pending.splice(pending.indexOf(p), 1);
      const outcome = p.ev.kind === 'pop_enter' ? 'arrived' : p.ev.kind === 'pop_exit' ? 'left' : 'moved';
      state = apply(state, { type: 'pop_done', actorId: p.ev.actorId, generation: p.ev.generation, outcome, nowMs: t }, env).state;
    }
    const out = apply(state, { type: 'tick', nowMs: t, simTimeMs: t }, env);
    state = out.state;
    const popEvents = out.events.filter((e): e is PopulationEvent => e.kind === 'pop_enter' || e.kind === 'pop_exit' || e.kind === 'pop_move');
    for (const ev of popEvents) {
      transitions.push(ev);
      pending.push({ due: t + 1000, ev });
    }
    onState?.(state, popEvents);
  }
  return { state, transitions };
}

describe('M1 population controller', () => {
  it('keeps staff persistent, respects quality cap and unique standing spots', () => {
    const { env, state } = setup('pop-cap');
    expect(state.population.cap).toBe(6);
    expect(state.actors['visitor-1']!.lifecycle).toBe('inactive');
    expect(occupiedCount(state)).toBe(6);
    expect(activeCount(state)).toBe(6);
    expect(new Set(nonStaffSpots(state)).size).toBe(nonStaffSpots(state).length);

    let s = apply(state, { type: 'set_quality', quality: 'low' }, env).state;
    expect(s.population.cap).toBe(4);
    let settledOccupied = 0;
    let sawLeaving = false;
    let sawDrain = false;
    const res = runFor(s, env, 0, 90000, (st, evs) => {
      const leaving = Object.values(st.actors).some((a) => a.lifecycle === 'leaving' || a.lifecycle === 'entering');
      if (leaving) sawDrain = true;
      if (Object.values(st.actors).some((a) => a.lifecycle === 'leaving')) sawLeaving = true;
      if (!leaving) settledOccupied = Math.max(settledOccupied, occupiedCount(st));
      expect(st.actors.kasir.lifecycle).toBe('active_task');
      expect(st.actors.pramuniaga.lifecycle).toBe('active_task');
      const spots = nonStaffSpots(st);
      expect(new Set(spots).size).toBe(spots.length);
      void evs;
    });
    s = res.state;
    expect(sawDrain).toBe(true);
    expect(settledOccupied).toBeLessThanOrEqual(4);
    expect(sawLeaving).toBe(true);
    expect(occupiedCount(s)).toBeLessThanOrEqual(4);
    expect(res.transitions.some((e) => e.kind === 'pop_exit')).toBe(true);
    // exited actors are only deactivated after the leaving transition
    const inactive = Object.values(s.actors).filter((a) => a.lifecycle === 'inactive');
    expect(inactive.every((a) => a.role !== 'cashier' && a.role !== 'sales_assistant')).toBe(true);
    // generation increments on reuse after an exit
    const reused = Object.values(s.actors).filter((a) => a.generation > 1);
    expect(reused.length).toBeGreaterThan(0);
  });

  it('waits for a real vacancy for a questioner and admits them ahead of a passive viewer', () => {
    const { env, alias, state: initial } = setup('question-admission');
    let state = apply(initial, { type: 'linktok', event: { type: 'join', username: 'passive' }, receivedAt: 200 }, env).state;
    state = apply(state, { type: 'linktok', event: { type: 'comment', username: 'asking', message: 'Jam buka?' }, receivedAt: 300 }, env).state;
    const full = apply(state, { type: 'tick', nowMs: 1000, simTimeMs: 1000 }, env);
    expect(full.events).toEqual([]);
    expect(occupiedCount(full.state)).toBe(full.state.population.cap);
    const vacancy = apply(full.state, {
      type: 'actor_patch', actorId: 'npc-4', patch: { lifecycle: 'inactive' }, nowMs: 1500,
    }, env).state;
    const entered = runFor(vacancy, env, 1000, 4000);
    const arrival = entered.transitions.find((event) => event.kind === 'pop_enter');
    expect(arrival?.actorId).toBe(alias.all().find((record) => record.usernameKey === 'asking')?.proxySlot);
    expect(occupiedCount(entered.state)).toBeLessThanOrEqual(entered.state.population.cap);
  });

  it('maps presence to at most four bounded viewer proxies and retires them on room zero', () => {
    const { env, alias, state: initial } = setup('pop-presence');
    let state = apply(initial, { type: 'set_ws', state: 'open', nowMs: 0 }, env).state;
    // burst of 100 joins + duplicate + room positive
    for (let i = 0; i < 100; i++) {
      state = apply(state, { type: 'linktok', event: { type: 'join', username: `@viewer${i}` }, receivedAt: 1000 + i }, env).state;
    }
    state = apply(state, { type: 'linktok', event: { type: 'join', username: '@viewer0' }, receivedAt: 1200 }, env).state;
    state = apply(state, { type: 'linktok', event: { type: 'room', count: 50 }, receivedAt: 1300 }, env).state;
    expect(alias.size).toBeLessThanOrEqual(300);
    expect(alias.all().filter((r) => r.proxySlot).length).toBeLessThanOrEqual(store.population.maxViewerProxies);
    expect(new Set(alias.all().map((r) => r.usernameKey)).size).toBe(alias.size);

    let proxyActive = 0;
    const res = runFor(state, env, 0, 90000, (st) => {
      expect(occupiedCount(st)).toBeLessThanOrEqual(st.population.cap);
      const proxies = Object.values(st.actors).filter((a) => a.role === 'viewer_proxy' && a.lifecycle !== 'inactive');
      expect(proxies.length).toBeLessThanOrEqual(store.population.maxViewerProxies);
      proxyActive = Math.max(proxyActive, proxies.length);
      for (const p of proxies) expect(p.viewerAlias).toMatch(/^Pengunjung #\d+$/);
      const spots = nonStaffSpots(st);
      expect(new Set(spots).size).toBe(spots.length);
    });
    state = res.state;
    expect(proxyActive).toBeGreaterThan(0);
    expect(proxyActive).toBeLessThanOrEqual(4);

    // room zero => proxies leave through exit lifecycle, no fake viewer avatars
    state = apply(state, { type: 'linktok', event: { type: 'room', count: 0 }, receivedAt: 91000 }, env).state;
    expect(state.mode).toBe('EMPTY');
    const after = runFor(state, env, 90000, 115000);
    const proxiesLeft = Object.values(after.state.actors).filter((a) => a.role === 'viewer_proxy' && a.lifecycle !== 'inactive');
    expect(proxiesLeft.length).toBe(0);
    expect(after.transitions.some((e) => e.kind === 'pop_exit' && e.proxy)).toBe(true);
    // fictional NPCs may still come and go; staff stay
    expect(after.state.actors.kasir.lifecycle).toBe('active_task');
  });

  it('makes room for a join after a zero snapshot and selects waiting viewers in arrival order', () => {
    const { env, alias, state: initial } = setup('pop-admission');
    let state = apply(initial, { type: 'linktok', event: { type: 'room', count: 0 }, receivedAt: 100 }, env).state;
    for (let i = 0; i < 8; i++) {
      state = apply(state, { type: 'linktok', event: { type: 'join', username: `@viewer${i}` }, receivedAt: 200 + i }, env).state;
    }
    const result = runFor(state, env, 0, 9000, (current) => {
      expect(occupiedCount(current)).toBeLessThanOrEqual(current.population.cap);
    });
    expect(result.transitions[0]).toMatchObject({ kind: 'pop_exit', proxy: false });
    expect(result.transitions[1]).toMatchObject({ kind: 'pop_enter', actorId: 'visitor-1', proxy: true });
    const selected = Object.values(result.state.actors).filter((actor) => actor.role === 'viewer_proxy' && actor.lifecycle !== 'inactive');
    expect(selected.map((actor) => alias.all().find((record) => record.alias === actor.viewerAlias)?.displayName))
      .toEqual(['@viewer0', '@viewer1', '@viewer2', '@viewer3']);
    alias.prune(201 + store.viewerAliasTtlMs);
    expect(alias.all().find((record) => record.displayName === '@viewer4')?.proxySlot).toBe('visitor-1');
  });

  it('rejects stale generation completions and patches', () => {
    const { env } = setup('pop-stale');
    let state = createInitialState(store, characters, catalog, 'pop-stale', 'medium');
    const before = state;
    const out = apply(state, { type: 'pop_done', actorId: 'npc-1', generation: 99, outcome: 'left', nowMs: 1000 }, env);
    expect(out.state).toBe(before);
    const patch = apply(state, { type: 'actor_patch', actorId: 'npc-1', generation: 99, patch: { lifecycle: 'inactive' }, nowMs: 1000 }, env);
    expect(patch.state).toBe(before);
  });

  it('is deterministic for the same seed and produces different timelines for different seeds', () => {
    const a = setup('seed-same');
    const b = setup('seed-same');
    const ra = runFor(a.state, a.env, 0, 60000);
    const rb = runFor(b.state, b.env, 0, 60000);
    expect(JSON.stringify(ra.state.population)).toBe(JSON.stringify(rb.state.population));
    expect(JSON.stringify(ra.state.actors)).toBe(JSON.stringify(rb.state.actors));
    const c = setup('seed-other');
    const rc = runFor(c.state, c.env, 0, 60000);
    expect(JSON.stringify(ra.transitions)).not.toBe(JSON.stringify(rc.transitions));
  });
});
