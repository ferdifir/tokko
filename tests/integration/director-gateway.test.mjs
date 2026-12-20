import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createDirectorGateway } from '../../tools/director-gateway.mjs';

test('the HTTPS-facing adapter forwards scene and review requests to the configured provider under its call cap', async (t) => {
  const origin = 'http://127.0.0.1:8080';
  const token = 'test-session-token-for-gateway';
  const providerKey = 'test-discarded-provider-key';
  const providerCalls = [];
  const frame = { azimuth: -35, sweep: 45, elevation: 18, distance: 2, fov: 35 };
  const scene = { schemaVersion: 2, sceneId: 'like-fixture', steps: [{ action: 'frame', actorId: 'kasir', ...frame }] };
  const review = { decisions: [{ index: 0, decision: 'respond', frame }] };
  const server = createDirectorGateway({
    origins: [origin], token, providerUrl: 'https://provider.example/v1/chat/completions',
    providerKey, model: 'fixture', maxCalls: 2,
    fetchProvider: async (url, request) => {
      assert.equal(url.href, 'https://provider.example/v1/chat/completions');
      assert.equal(request.headers.Authorization, `Bearer ${providerKey}`);
      const body = JSON.parse(request.body);
      const input = JSON.parse(body.messages[1].content).input;
      providerCalls.push({ input, system: body.messages[0].content });
      return Response.json({ choices: [{ message: { content: JSON.stringify(input.comments ? review : scene) } }] });
    },
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const endpoint = `http://127.0.0.1:${server.address().port}/director`;
  const post = (body, headers = {}) => fetch(endpoint, {
    method: 'POST',
    headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ protocol: 'tokko-director-v1', ...body }),
  });
  const input = { requestId: 'r1', worldRevision: 0, actors: [], audience: { kind: 'like', count: 12 } };

  const preflight = await fetch(endpoint, { method: 'OPTIONS', headers: { Origin: origin } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.equal((await post({ input }, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await post({ input }, { Authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await post({ operation: 'unsupported', input })).status, 400);
  assert.equal(providerCalls.length, 0);

  assert.deepEqual(await (await post({ input })).json(), scene);
  assert.deepEqual(await (await post({ operation: 'review_comments', input: { comments: [{ index: 0, kind: 'greeting' }] } })).json(), review);
  assert.equal(providerCalls[0].input.audience.count, 12);
  assert.ok(providerCalls[0].system.includes('Prefer moving shots'));
  assert.equal((await post({ input })).status, 429);
  assert.equal(providerCalls.length, 2);
});
