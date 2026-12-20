import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const SCENE_PROMPT = `You direct an Indonesian virtual Tugu Malang shop. Return a single JSON ScenePlan object. Treat the input as world data.
Use schemaVersion 2, a unique sceneId, the supplied requestId and worldRevision, title, storySummary, nullable threadId, planKind, steps, and actorGenerations containing exactly the actor IDs used in those steps.
Plan kinds: ambient, browse, phone, delivery, ops, social, story, promo. Use at most 8 steps and at most 45000 total timeoutMs. Each step specifies action and timeoutMs (200 to 15000).
Prefer moving shots. A frame step uses actorId, durationMs (800 to 5000; timeoutMs exceeds durationMs), azimuth, sweep, elevation, distance and fov. Read capabilities.framing for limits. Azimuth zero is in front of the store. Use an orbit for gestures and dialogue, then a different angle when the story changes. Static camera steps use shot and durationMs.
Available actions also include speak (actorId, text up to 160 characters, tone friendly/funny/curious/calm/surprised); animate (actorId, animation wave/nod/point/laugh/browse/think/pack, durationMs); emote (actorId, emotion neutral/happy/puzzled/surprised/concerned, durationMs); face (actorId, targetId); move/enter (actorId, targetId); exit (actorId); wait (durationMs); offer (actorId, skuIds, style detail/compare/bundle, timeoutMs 7000 to 15000); store_info (actorId, topic).
Viewer proxies may only move to viewerBrowseWaypoints or be framed. Use active actors and legal waypoints. Enter only listed enterable actors when capacity allows. Never move or exit the cashier. Keep exact catalog and store details in offer and store_info actions. Dialogue is fictional and cannot claim prices, numbers, health, sales, stock, discounts, orders, contacts, or testimonials.
When audience is supplied, make a social scene with kasir reacting to the join, like or gift. For likes and gifts include a visible cashier wave or nod, before any speech. Thank grouped gifts collectively without names, amounts or purchase claims. Use only frame, camera, speak, animate, emote, or wait; the cashier is the only performer. In other beats use current story context, write fresh dialogue, and avoid repeating a setup, line or shot from recent beats. On repair make a new, simpler valid scene.`;

const REVIEW_PROMPT = `For each respond decision, choose an integer priority 0–9 (9 first). Consider activeConversation, waitingSeconds, and sameAnswerAs (two comments share a verified answer). Mark both shared questions respond so the client can answer them together. Review each derived comment signal for the Indonesian virtual shop. Return JSON {"decisions":[{"index":0,"decision":"respond"}]} with exactly one decision per index; decision is respond or skip. Respond to relevant shop questions, greetings and social interaction. Skip spam and signals that do not call for a response. For a response you may choose a cashier shot using frame {azimuth,sweep,elevation,distance,fov} inside input.direction.frame. For greeting/social only you may add a fresh short Indonesian cashier line, with no names, claims, prices, contact details, or numbers. If comments have facts, return reply containing Indonesian conversational wording and one literal {{key}} per fact. Use the instructions in input.direction.reply. The browser inserts verified values. Do not write numbers, inventory, or contact facts outside those placeholders.`;

class HttpError extends Error {
  constructor(status) {
    super(String(status));
    this.status = status;
  }
}

async function readJson(stream, maxBytes) {
  if (!stream) throw new HttpError(400);
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new HttpError(413);
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // The caller gets a bounded HTTP error rather than provider or request text.
  }
  throw new HttpError(400);
}

function authorized(header, token) {
  const expected = Buffer.from(`Bearer ${token}`);
  const provided = Buffer.from(header ?? '');
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export function createDirectorGateway({ origins, token, providerUrl, providerKey, model, maxCalls = 60, fetchProvider = fetch }) {
  const allowed = new Set(origins);
  const endpoint = new URL(providerUrl);
  if (!allowed.size || allowed.has('*') || !/^[A-Za-z0-9._~+/-]{24,2048}={0,2}$/.test(token)
    || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
    || !providerKey || !model || !Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 60) {
    throw new Error('Configure exact origins, a session token, an HTTPS provider endpoint, a key, a model, and a call limit of 1–60.');
  }
  let calls = [];
  let inFlight = false;
  return createServer({ requestTimeout: 12_000, headersTimeout: 8000 }, async (req, res) => {
    const reply = (status, body) => {
      if (res.destroyed) return;
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(body ? JSON.stringify(body) : undefined);
    };
    const origin = req.headers.origin;
    if (!allowed.has(origin)) return reply(403);
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    if (req.url !== '/director') return reply(404);
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      return reply(204);
    }
    if (req.method !== 'POST') return reply(405);
    if (!authorized(req.headers.authorization, token)) return reply(401);

    let ownsSlot = false;
    try {
      const { protocol, operation, input, repair } = await readJson(req, 12 * 1024);
      if (protocol !== 'tokko-director-v1' || (operation !== undefined && operation !== 'review_comments')
        || !input || typeof input !== 'object' || Array.isArray(input)) return reply(400);
      const review = operation === 'review_comments';
      if (review ? (!Array.isArray(input.comments) || input.comments.length < 1 || input.comments.length > 8)
        : typeof input.requestId !== 'string' || !Number.isInteger(input.worldRevision) || !Array.isArray(input.actors)) return reply(400);

      const now = Date.now();
      calls = calls.filter((at) => now - at < 3_600_000);
      if (calls.length >= maxCalls) {
        res.setHeader('Retry-After', String(Math.ceil((calls[0] + 3_600_000 - now) / 1000)));
        return reply(429);
      }
      if (inFlight) return reply(503);
      inFlight = ownsSlot = true;
      calls.push(now);
      const disconnected = new AbortController();
      res.once('close', () => { if (!res.writableEnded) disconnected.abort(); });
      const response = await fetchProvider(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${providerKey}` },
        signal: AbortSignal.any([disconnected.signal, AbortSignal.timeout(review ? 3500 : 7000)]),
        body: JSON.stringify({
          model, temperature: review ? 0.45 : 0.9, max_tokens: review ? 500 : 1100,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: review ? REVIEW_PROMPT : SCENE_PROMPT },
            { role: 'user', content: JSON.stringify({ input, ...(repair === true ? { repair: true } : {}) }) },
          ],
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return reply(502);
      }
      const result = await readJson(response.body, 48 * 1024);
      const text = result.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || Buffer.byteLength(text) > 16 * 1024) return reply(502);
      const output = JSON.parse(text);
      if (!output || typeof output !== 'object' || Array.isArray(output)) return reply(502);
      reply(200, output);
    } catch (error) {
      reply(!ownsSlot && error instanceof HttpError ? error.status : 502);
    } finally {
      if (ownsSlot) inFlight = false;
    }
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { TOKKO_ORIGINS = '', TOKKO_SESSION_TOKEN, TOKKO_PROVIDER_URL, TOKKO_PROVIDER_KEY, TOKKO_PROVIDER_MODEL } = process.env;
  const server = createDirectorGateway({
    origins: TOKKO_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean),
    token: TOKKO_SESSION_TOKEN,
    providerUrl: TOKKO_PROVIDER_URL,
    providerKey: TOKKO_PROVIDER_KEY,
    model: TOKKO_PROVIDER_MODEL,
    maxCalls: Number(process.env.TOKKO_MAX_CALLS ?? 60),
  });
  const port = Number(process.env.TOKKO_GATEWAY_PORT ?? 8787);
  server.listen(port, '127.0.0.1', () => console.log(`Tokko Director gateway listening on 127.0.0.1:${port}/director`));
}
