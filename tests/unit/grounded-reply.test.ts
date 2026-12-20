import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Catalog, SanitizedIntent, StoreConfig } from '../../src/config/types';
import { CommerceResolver } from '../../src/commerce/resolver';
import { buildIntent } from '../../src/security/sanitize';
import { bindGroundedReply, replyFacts } from '../../src/director/groundedReply';

const store: StoreConfig = JSON.parse(fs.readFileSync('data/store.json', 'utf8'));
const catalog: Catalog = JSON.parse(fs.readFileSync('data/catalog.json', 'utf8'));
const hoursQuestion: SanitizedIntent = {
  id: '1', kind: 'store_info', topic: 'hours', query: 'Jam berapa? Private text.', viewerAlias: '@private', receivedAt: 0,
};

describe('Grounded cashier dialogue', () => {
  it('puts only the requested store facts in the AI payload and binds them verbatim', () => {
    const facts = replyFacts(hoursQuestion, store, catalog);
    expect(facts).toEqual({ hours: store.storeInfo.hoursDisplay });
    expect(bindGroundedReply('Buat yang tadi tanya, {{hours}}, Kak.', facts))
      .toBe(`Buat yang tadi tanya, ${store.storeInfo.hoursDisplay}, Kak.`);
  });

  it('rejects missing, repeated, and invented facts and claims', () => {
    const facts = { hours: store.storeInfo.hoursDisplay, contact: store.storeInfo.contact };
    for (const template of [
      'Ini jadwalnya, {{hours}}.',
      '{{hours}}, {{hours}}.',
      '{{hours}}, {{address}}.',
      '{{hours}} dan {{contact}}, diskon hari ini.',
      '{{hours}} dan {{contact}}. Tutup jam 22.00.',
      'Halo Private, {{hours}} dan {{contact}}.',
    ]) expect(bindGroundedReply(template, facts)).toBeUndefined();
    expect(bindGroundedReply('{{hours}}. Kontak toko {{contact}}.', facts))
      .toBe(`${store.storeInfo.hoursDisplay}. Kontak toko ${store.storeInfo.contact}.`);
  });

  it('grounds a question about a specific pack in that pack instead of a generic comparison', () => {
    const intent = buildIntent('Brownies kejunya ada yang mini, Mbak?', 'viewer', '2', 0)!;
    expect(intent.kind).toBe('product_detail');
    const { speech, offers, notes } = new CommerceResolver({ catalog, store }).resolve(intent);
    expect(notes).toEqual([]);
    const facts = replyFacts(intent, store, catalog, {
      kind: intent.kind, notes: [], speech, offers, createdAt: 0,
    });
    expect(facts).toEqual({ products: 'Brownies Keju, Mini Pack' });
  });

  it('passes the resolved packs and keeps the question when multiple packs match', () => {
    const intent: SanitizedIntent = { ...hoursQuestion, kind: 'product_detail', query: 'Brownies keju?' };
    const { speech, offers } = new CommerceResolver({ catalog, store }).resolve(intent);
    const facts = replyFacts(intent, store, catalog, {
      kind: intent.kind, notes: ['ambiguous_pack'], speech, offers, createdAt: 0,
    });
    expect(facts?.products).toContain('Mini Pack');
    expect(facts?.products).toContain('Regular Pack');
    expect(bindGroundedReply('Ada pilihan {{products}}. {{preference}}', facts)).toContain('Mau yang mana?');
    expect(bindGroundedReply('Ada pilihan {{products}}.', facts)).toBeUndefined();
  });
});
