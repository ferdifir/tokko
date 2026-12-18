import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { Catalog, CharactersConfig, ScenePlan, StoreConfig, ValidationContext } from '../../src/config/types';
import { validateScenePlan } from '../../src/director/sceneValidator';

const read = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
const store = read<StoreConfig>('data/store.json');
const catalog = read<Catalog>('data/catalog.json');
const characters = read<CharactersConfig>('data/characters.json');
const fixtureCtx = read<Record<string, any>>('fixtures/scene-validation-context.json');

const ctx: ValidationContext = {
  worldRevision: fixtureCtx.worldRevision,
  actors: fixtureCtx.actors,
  actorGenerations: fixtureCtx.actorGenerations,
  actorState: fixtureCtx.actorState,
  actorRoles: Object.fromEntries(characters.characters.map((c) => [c.id, c.role])),
  propIds: fixtureCtx.propIds,
  propHome: Object.fromEntries(store.props.map((p) => [p.id, p.home])),
  phoneAt: fixtureCtx.phoneAt,
  offerIds: fixtureCtx.offerIds,
  resolvedOffer: fixtureCtx.resolvedOffer,
  maxActors: fixtureCtx.maxActors,
  cameraIds: fixtureCtx.capabilities.cameraIds,
  waypoints: fixtureCtx.capabilities.waypoints,
  zoneIds: store.zones.map((z) => z.id),
  soundIds: fixtureCtx.capabilities.soundIds,
  enterableActorIds: fixtureCtx.capabilities.enterableActorIds,
  skuIds: catalog.products.map((p) => p.id),
  catalog,
  storeInfo: store.storeInfo,
};

describe('ScenePlan v2 validation', () => {
  const validFiles = fs.readdirSync('fixtures').filter((f) => f.startsWith('scene-valid-'));
  it('accepts every supplied valid fixture', () => {
    expect(validFiles.length).toBeGreaterThanOrEqual(6);
    for (const file of validFiles) {
      const plan = read<ScenePlan>(path.join('fixtures', file));
      const res = validateScenePlan(plan, ctx);
      expect(res.ok, `${file}: ${res.ok ? '' : res.stage + ' ' + res.reason}`).toBe(true);
    }
  });

  it('rejects unknown action at schema stage', () => {
    const res = validateScenePlan(read('fixtures/scene-invalid-schema.json'), ctx);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.stage).toBe('schema');
  });

  it('rejects invalid SKU/claim, staff exit and stale generation at semantic/policy stage', () => {
    for (const file of ['scene-invalid-semantic.json', 'scene-invalid-lifecycle.json', 'scene-invalid-stale-generation.json']) {
      const res = validateScenePlan(read(`fixtures/${file}`), ctx);
      expect(res.ok, file).toBe(false);
      if (!res.ok) expect(['semantic', 'policy']).toContain(res.stage);
    }
  });

  it('rejects plan with more than 8 steps, over 45s or non-returned phone', () => {
    const base = read<ScenePlan>('fixtures/scene-valid-phone.json');
    const tooLong = { ...base, steps: [...base.steps, ...base.steps].slice(0, 9) };
    const res1 = validateScenePlan(tooLong, ctx);
    expect(res1.ok).toBe(false);
    const noPlace = { ...base, steps: base.steps.filter((s) => !(s.action === 'prop' && s.verb === 'place')) };
    const res2 = validateScenePlan(noPlace, ctx);
    expect(res2.ok).toBe(false);
    const over = {
      ...base,
      steps: [
        { action: 'speak', timeoutMs: 15000, actorId: 'kasir', text: 'Halo.', tone: 'friendly' },
        { action: 'speak', timeoutMs: 15000, actorId: 'kasir', text: 'Halo lagi.', tone: 'friendly' },
        { action: 'speak', timeoutMs: 15000, actorId: 'kasir', text: 'Halo tiga.', tone: 'friendly' },
        { action: 'speak', timeoutMs: 15000, actorId: 'kasir', text: 'Halo empat.', tone: 'friendly' },
      ],
    };
    const res3 = validateScenePlan(over, ctx);
    expect(res3.ok).toBe(false);
  });

  it('rejects stale request/world revision when expected context is supplied', () => {
    const plan = read<ScenePlan>('fixtures/scene-valid-store-info.json');
    const res = validateScenePlan(plan, { ...ctx, expectedRequestId: 'other', expectedWorldRevision: 99 });
    expect(res.ok).toBe(false);
  });
});
