export type Mode = 'EMPTY' | 'OBSERVE' | 'SERVE' | 'UNKNOWN' | 'PAUSED';
export type QualityTier = 'low' | 'medium' | 'high';
export type CameraShotId = 'wide' | 'cctv' | 'cashier' | 'shelf' | 'door' | 'storage' | 'product' | 'dialogue';
export type PlanKind = 'ambient' | 'browse' | 'service' | 'phone' | 'delivery' | 'ops' | 'social' | 'story' | 'promo';
export type AnimationClip =
  | 'idle' | 'walk' | 'browse' | 'wave' | 'talk' | 'point' | 'pick' | 'place'
  | 'phone' | 'laugh' | 'think' | 'sweep' | 'turn' | 'hold' | 'pack' | 'handoff' | 'nod';
export type Emotion = 'neutral' | 'happy' | 'puzzled' | 'surprised' | 'concerned';
export type Tone = 'friendly' | 'funny' | 'curious' | 'calm' | 'surprised';
export type SoundId = 'door_bell' | 'phone_ring' | 'packaging' | 'soft_reaction';
export type StoreInfoTopic = 'all' | 'address' | 'hours' | 'contact';

export interface CameraConfig {
  id: CameraShotId;
  position: [number, number, number];
  lookAt: [number, number, number];
  fovPortrait: number;
  defaultHoldMs: number;
  note?: string;
}

export interface StoreConfig {
  schemaVersion: 2;
  units: string;
  coordinateConvention: string;
  room: {
    width: number; depth: number; height: number; frontCutaway: boolean;
    floorWidth: number; floorDepth: number; floorCenterZ: number;
  };
  zones: Array<{ id: string; centerXZ: [number, number]; sizeXZ: [number, number] }>;
  waypoints: Array<{ id: string; xz: [number, number]; staffOnly?: boolean }>;
  edges: Array<[string, string]>;
  props: Array<{ id: string; home: string; verbs: string[] }>;
  cameras: CameraConfig[];
  quality: Record<QualityTier, { maxActors: number; dpr: number; fps: number }>;
  cameraMinHoldMs: number;
  roomFreshMs: number;
  viewerAliasTtlMs: number;
  maxAliasRecords: number;
  defaults: {
    autoDirectorEnabled: boolean;
    heartbeatMs: number;
    apiMinIntervalMs: number;
    maxAiCallsPerHour: number;
    maxPendingComments: number;
    commentPrefix: string;
    showViewerNames: boolean;
    isDemo: boolean;
    ctaVerified: boolean;
    externalAiEnabled: boolean;
    maxPlanSteps: number;
    maxPlanTimeoutMs: number;
  };
  storeInfo: {
    source: string;
    name: string;
    address: string;
    hoursDisplay: string;
    opensLocal: string;
    closesLocal: string;
    timezone: string;
    contact: string;
    contactChannelVerifiedForCommerce: boolean;
    showInfoIntervalMs: [number, number];
  };
  population: {
    staffCount: number;
    maxViewerProxies: number;
    recomputeMsRange: [number, number];
    npcDwellMsRange: [number, number];
    arrivalCooldownMsRange: [number, number];
    maxBoundaryTransitionsAtOnce: number;
    reserveSpecialOrServiceSlotWhenPossible: boolean;
    actorRadiusSeedM: number;
  };
}

export interface Product {
  id: string;
  category: 'mini' | 'regular' | 'bakpia';
  name: string;
  pack: string;
  priceIDR: number;
  sourcePriceIDR: number;
  currency: 'IDR';
  image: string;
  imageKind: 'source_pricelist_crop_with_price' | 'owner_verified_photo' | 'placeholder';
  source: string;
  sourceCropXYXY: [number, number, number, number];
  available: boolean | null;
  weightGrams: number | null;
  ingredients: string | null;
  allergens: string | null;
  storageDays: number | null;
  productListingId: string | null;
  listingUrl: string | null;
}

export interface Catalog {
  schemaVersion: 1;
  brand: string;
  currency: 'IDR';
  priceStatus: 'source_reference_pending_owner_confirmation' | 'owner_confirmed';
  transcribedDate: string;
  priceEffectiveDate: string | null;
  products: Product[];
}

export interface CharacterDef {
  id: string;
  name: string;
  role: string;
  personality: string;
  home: string;
  pitch: number;
  rate: number;
  voiceLocale: string;
  appearanceId: string;
  persistent?: boolean;
  pooled?: boolean;
}

export interface CharactersConfig {
  schemaVersion: 2;
  fictional: boolean;
  characters: CharacterDef[];
  visitorPool: {
    idPattern: string;
    defaultAlias: string;
    maxActorsByQualityReservedIncludingStaff: boolean;
    slots: string[];
    role: string;
    controlledBy: string;
    neverSynthesizeSpeechForPassiveProxy: boolean;
  };
  animations: AnimationClip[];
  emotions: Emotion[];
  lifecycle: string[];
  poolPolicy: {
    initialDemoActiveActorCount: number;
    runtimeTotalLimitFromQuality: boolean;
    incrementGenerationOnReuse: boolean;
    appearanceVariants: string[];
    aiMayEnterExitRoles: string[];
  };
}

export type LinkTokEvent =
  | { type: 'join'; username: string; ts?: number }
  | { type: 'comment'; username: string; message: string; ts?: number }
  | { type: 'gift'; username: string; giftName: string; count: number; coins: number; ts?: number }
  | { type: 'like'; username: string; count: number; ts?: number }
  | { type: 'follow'; username: string; ts?: number }
  | { type: 'share'; username: string; ts?: number }
  | { type: 'room'; count: number; ts?: number }
  | { type: 'status'; state: string; message?: string; ts?: number };

export type SanitizedIntentKind =
  | 'product_detail' | 'compare' | 'recommendation' | 'budget_bundle'
  | 'order_help' | 'store_info' | 'greeting' | 'social' | 'clarify' | 'cart_draft';

export type ServiceNote =
  | 'allergen_unknown' | 'shelf_life_unknown' | 'ingredients_unknown' | 'stock_unknown'
  | 'budget_too_low' | 'no_bundle' | 'quantity_clarify' | 'ambiguous_pack' | 'unknown_sku'
  | 'clarify' | 'cta_unverified';

export interface ServiceDraft {
  kind: SanitizedIntentKind;
  /** Short spoken text from a deterministic resolver; never contains invented facts. */
  speech: string;
  /** Follow-up spoken lines (each <=160 chars), e.g. alternates and price-status note. */
  extraLines?: string[];
  /** Resolved offers (deterministic prices from the catalog snapshot), if any. */
  offers: ResolvedOffer[];
  notes: ServiceNote[];
  createdAt: number;
}

export interface SanitizedIntent {
  id: string;
  viewerAlias: string;
  kind: SanitizedIntentKind;
  query: string;
  receivedAt: number;
  budgetIDR?: number;
  topic?: StoreInfoTopic;
  /** Deterministic local resolution of the intent (attached when planned). */
  service?: ServiceDraft;
}

export interface ActorState {
  generation: number;
  lifecycle: 'inactive' | 'reserved' | 'entering' | 'active_browse' | 'active_task' | 'interacting' | 'leaving';
  appearanceId: string;
  zone: string;
  waypoint: string;
  role: string;
  action: string;
  emotion: string;
  propId?: string;
  viewerAlias?: string;
  /** simTimeMs when the actor finishes its current browse dwell and may move or leave. */
  dwellUntil?: number;
  /** desired facing angle while standing at its spot. */
  facing?: number;
  /** simTimeMs when the proxy's alias last refreshed presence. */
  proxySeenAt?: number;
}

export interface PopulationState {
  cap: number;
  targetNonStaff: number;
  nextArrivalAt: number;
  reservedSlots: string[];
  nextRecomputeAt: number;
  rngState: number;
  moving: { actorId: string; generation: number } | null;
}

export interface PopulationEvent {
  kind: 'pop_enter' | 'pop_exit' | 'pop_move';
  actorId: string;
  generation: number;
  targetId?: string;
  facing?: number;
  proxy?: boolean;
}

export interface WorldState {
  schemaVersion: 2;
  revision: number;
  runId: string;
  simTimeMs: number;
  mode: Mode;
  connection: { ws: 'connecting' | 'open' | 'closed'; upstream: 'unknown' | 'connected' | 'disconnected' };
  audience: { roomCount: number | null; roomReceivedAt: number | null; lastEventAt: number | null };
  actors: Record<string, ActorState>;
  population: PopulationState;
  props: Record<string, { state: string; ownerActorId?: string }>;
  story: { threadId: string | null; summary: string; unresolved: string[] };
  active: { sceneId: string; step: number; deadlineMs: number; interruptible: boolean; actors?: string[]; reservedActors?: string[] } | null;
  pendingComments: SanitizedIntent[];
  exposure: Record<string, { count: number; lastShownAt: number | null; visibleMs: number }>;
  ai: { enabled: boolean; health: 'unknown' | 'ready' | 'degraded'; callsHour: number; pausedUntil: number | null };
  quality: QualityTier;
}

export interface CameraFrame {
  azimuth: number;
  sweep: number;
  elevation: number;
  distance: number;
  fov: number;
}

export type SceneStep =
  | { action: 'move'; timeoutMs: number; actorId: string; targetId: string }
  | { action: 'animate'; timeoutMs: number; actorId: string; animation: AnimationClip; durationMs: number }
  | { action: 'emote'; timeoutMs: number; actorId: string; emotion: Emotion; durationMs: number }
  | { action: 'speak'; timeoutMs: number; actorId: string; text: string; tone: Tone }
  | { action: 'offer'; timeoutMs: number; actorId: string; skuIds: string[]; style: 'detail' | 'compare' | 'bundle' }
  | { action: 'offer'; timeoutMs: number; actorId: string; offerId: string; style: 'detail' | 'compare' | 'bundle' }
  | ({ action: 'frame'; timeoutMs: number; actorId: string; durationMs: number } & CameraFrame)
  | { action: 'camera'; timeoutMs: number; shot: CameraShotId; targetId?: string; durationMs: number }
  | { action: 'prop'; timeoutMs: number; actorId: string; propId: string; verb: 'pick' | 'place' | 'ring' | 'inspect' }
  | { action: 'wait'; timeoutMs: number; durationMs: number }
  | { action: 'enter'; timeoutMs: number; actorId: string; targetId: string }
  | { action: 'exit'; timeoutMs: number; actorId: string }
  | { action: 'face'; timeoutMs: number; actorId: string; targetId: string }
  | { action: 'store_info'; timeoutMs: number; actorId: string; topic: StoreInfoTopic }
  | { action: 'sfx'; timeoutMs: number; soundId: SoundId }
  | { action: 'phone_voice'; timeoutMs: number; actorId: string; callerRole: 'fictional_manager' | 'fictional_customer' | 'fictional_delivery'; text: string; tone: Tone };

export interface ScenePlan {
  schemaVersion: 2;
  sceneId: string;
  requestId: string;
  worldRevision: number;
  planKind: PlanKind;
  title: string;
  storySummary: string;
  threadId: string | null;
  steps: SceneStep[];
  actorGenerations: Record<string, number>;
}

export interface ResolvedOfferItem {
  skuId: string;
  quantity: number;
  priceIDR: number;
}

export interface ResolvedOffer {
  id: string;
  items: ResolvedOfferItem[];
  totalIDR: number;
  budgetIDR?: number;
  /** Budget remainder (budgetIDR - totalIDR) when a budget was requested. */
  remainderIDR?: number;
  priceStatus: string;
  style?: 'detail' | 'compare' | 'bundle' | 'recommendation';
  label?: string;
}

export interface ValidationContext {
  requestId?: string;
  expectedRequestId?: string;
  worldRevision: number;
  expectedWorldRevision?: number;
  actors: string[];
  actorGenerations: Record<string, number>;
  actorState: Record<string, string>;
  actorWaypoints?: Record<string, string>;
  actorRoles: Record<string, string>;
  propIds: string[];
  propHome?: Record<string, string>;
  phoneAt?: string;
  offerIds: string[];
  resolvedOffer?: ResolvedOffer;
  maxActors: number;
  cameraIds: string[];
  waypoints: string[];
  zoneIds: string[];
  soundIds: string[];
  enterableActorIds: string[];
  skuIds: string[];
  catalog: Catalog;
  storeInfo: StoreConfig['storeInfo'];
}
