import type { MeterKey } from "./meters";

/*
 * The console's data, as GET /v1/console/state returns it: camelCase, millisecond timestamps,
 * money in micro-dollars (1e-6 USD). Fields the API sends as null are typed `?: T | null`.
 */

export type LedgerStatus = "pending" | "sent" | "failed";

export type UsageSource = "index" | "storage" | "ask" | "retrieve" | "answer" | "clip" | "live";

export type LedgerRow = {
  id: string; // also the Stripe meter event `identifier`
  meter: MeterKey;
  value: number;
  costMicro: number;
  occurredAt: number; // account clock time (ms)
  createdReal: number; // wall-clock time the row was written
  status: LedgerStatus;
  attempts: number;
  sentAt?: number | null;
  /** when Stripe's event summaries confirmed it (wall clock) */
  stripeAt?: number | null;
  source: UsageSource;
  ref?: string | null;
  label: string;
  error?: string | null;
  /** shown in the ledger drawer, e.g. a deduplicated retry */
  note?: string | null;
};

export type Grant = {
  id: string;
  category: "promotional" | "paid";
  amountMicro: number;
  createdAt: number;
  name: string;
  checkoutSessionId?: string | null;
};

export type VideoStatus = "queued" | "downloading" | "indexing" | "ready" | "failed";

export type VideoRow = {
  id: string;
  title: string;
  durationS: number;
  sizeBytes: number;
  sourceUrl: string;
  channel: string;
  /** API-relative poster image, once the video has one */
  thumbUrl?: string | null;
  /** API-relative MP4, once the video is ready */
  mediaUrl?: string | null;
  status: VideoStatus;
  progress: number; // 0..1 within the current stage
  stage?: string | null;
  addedAt: number;
  readyAt?: number | null;
  usageId?: string | null;
  error?: string | null;
  jobId?: string | null;
  /** link and upload are added by hand; live is an alert clip a camera recorded */
  origin: "link" | "upload" | "live";
  estimateMicro?: number | null;
  segments?: number | null;
  language?: string | null;
  /** The account that owns it. An agency also sees its clients' footage. */
  accountId?: string;
  /** Client name when an agency is looking at a client's video, else null */
  client?: string | null;
};

export type Clip = {
  id: string;
  videoId: string;
  startS: number;
  endS: number;
  createdAt: number;
  usageId: string;
  sizeBytes: number;
  downloads: number;
  /** API-relative MP4 */
  url?: string;
};

/** A retrieved moment, as the API sends it (snake_case). */
export type ApiMoment = {
  n: number;
  video_id: string;
  title?: string;
  channel?: string;
  start_s: number;
  end_s: number;
  score: number;
  signals?: { visual?: number; speech?: number; keyword?: number };
  thumbnail_url?: string | null;
  transcript?: string;
  play_url?: string | null;
  segment_ids?: string[];
  client?: string | null;
  account_id?: string;
};

/** A retrieved moment, in the console's shape. */
export type Moment = {
  /** stable per answer: video and start */
  id: string;
  n: number;
  videoId: string;
  title: string;
  channel: string;
  startS: number;
  endS: number;
  score: number;
  signals: { visual: number; speech: number; keyword: number };
  thumbUrl?: string;
  transcript: string;
  playUrl?: string;
  client?: string | null;
};

export type AnswerRecord = {
  id: string;
  question: string;
  mode: "answer" | "clips";
  moments: ApiMoment[];
  /** moment numbers the answer read */
  kept?: number[];
  answerText?: string | null;
  citations?: number[];
  retrievalUsageId?: string | null;
  answerUsageId?: string | null;
  costMicro: number;
  createdAt: number;
  creditAfterMicro?: number | null;
  model?: string | null;
  firstTokenMs?: number | null;
  totalMs?: number | null;
  cancelled?: boolean;
  status?: string;
  /** client-only: costs from the stream's usage objects, until the ledger rows arrive */
  retrievalCostMicro?: number;
  answerCostMicro?: number;
};

export type InvoiceLine = { meter: MeterKey; qty: number; unitMicro: number; amountMicro: number; description?: string | null };

export type Invoice = {
  id: string;
  number: string;
  periodStart: number;
  periodEnd: number;
  status: "draft" | "open" | "paid" | "void" | "uncollectible";
  lines: InvoiceLine[];
  subtotalMicro: number;
  creditsAppliedMicro: number;
  amountDueMicro: number;
  totalMicro?: number;
  createdAt: number;
  finalizedAt?: number | null;
  paidAt?: number | null;
  hostedUrl?: string | null;
  pdf?: string | null;
};

export type InvoicePreview = {
  lines: InvoiceLine[];
  subtotalMicro: number;
  creditsAppliedMicro: number;
  amountDueMicro: number;
  totalMicro?: number | null;
  periodStart?: number | null;
  periodEnd?: number | null;
  fetchedAt?: number | null;
  error?: string;
};

export type WebhookEvent = {
  id: string;
  type: string;
  createdAt: number;
  summary: string;
  thin?: boolean;
  payload: Record<string, unknown>;
  source?: string;
  error?: string | null;
};

export type ApiLog = {
  id: string;
  method: "GET" | "POST" | "DELETE";
  path: string;
  status: number;
  at: number;
  durationMs: number;
  costMicro: number;
  idempotencyKey?: string | null;
  keyName: string;
  request?: Record<string, unknown> | null;
  response?: Record<string, unknown> | null;
};

export type ApiKey = {
  id: string;
  name: string;
  /** masked ("ms_test_…abcd") unless it was just created or rolled */
  secret: string;
  createdAt: number;
  lastUsedAt?: number | null;
  revokedAt?: number | null;
};

export type Card = { brand: string; last4: string; exp: string };

export type Account = {
  id: string;
  name: string;
  email: string;
  kind: "creator" | "agency" | "business";
  customerId: string;
  subscriptionId: string;
  testClockId: string;
  periodStart: number;
  periodEnd: number;
  /** account clock = wall clock + offset (test clock fast-forward moves it) */
  clockOffsetMs: number;
  hasCard: boolean;
  card?: Card | null;
  indexName: string;
  indexId: string;
  createdAt: number;
  collectionMethod?: string | null;
  isDemo?: boolean;
  parentAccountId?: string | null;
  children: { id: string; name: string; email: string }[];
};

export type ClientSummary = {
  id: string;
  name: string;
  email: string;
  customerId?: string | null;
  testClockId?: string | null;
  videos: number;
  hours: number;
  mtdMicro: number;
  creditMicro: number;
  hasCard: boolean;
  periodStart?: number | null;
  periodEnd?: number | null;
  invoice: { number?: string | null; status: string; hostedUrl?: string | null; amountDueMicro: number; creditsAppliedMicro: number } | null;
  preview?: InvoicePreview | null;
};

export type PendingIngest = {
  /** the link the person pasted (a video, channel, or playlist) */
  url: string;
  title: string;
  durationS: number;
  channel: string;
  origin: "link" | "upload";
  sizeBytes?: number;
  thumbUrl?: string;
  estimateMicro?: number;
  /** for a channel or playlist where only some videos were picked: their own links */
  itemUrls?: string[];
  /** how many recent videos to take from a channel or playlist */
  limit?: number;
  count?: number;
  /** agency: the client account to bill */
  client?: string;
};

export type Preset = "demo" | "backup" | "fresh" | "agency" | "business";

/** A test-clock fast-forward running on the API (Stripe takes 35-200 s). Times are wall-clock seconds. */
export type FastForwardStatus = {
  state: "idle" | "running" | "done" | "failed";
  step?: string | null;
  error?: string | null;
  updated_at?: number | null;
  finished_at?: number | null;
  /** the new invoice's id, once done */
  invoice?: string | null;
  warnings?: string[] | null;
  /** agency: each client's own run */
  clients?: Record<string, FastForwardStatus>;
};

export type SyncState = {
  stripe: Record<MeterKey, { value: number; costMicro: number }>;
  perMeterPending: Record<MeterKey, number>;
  queued: number;
  pending: number;
  inSync: boolean;
  checkedAt?: number | null;
  errors: Record<string, string>;
};

export type State = {
  v: number;
  serverNow: number;
  /** the staged preset this account stands for (from /v1/console/accounts), or a best guess */
  preset: Preset;
  account: Account;
  ledger: LedgerRow[];
  grants: Grant[];
  videos: VideoRow[];
  clips: Clip[];
  answers: AnswerRecord[];
  invoices: Invoice[];
  events: WebhookEvent[];
  logs: ApiLog[];
  keys: ApiKey[];
  online: boolean;
  credit: { grantsMicro: number; appliedMicro: number; periodCostMicro: number; balanceMicro: number; hasCard: boolean };
  prices: Partial<Record<MeterKey, number>>;
  priceIds: Partial<Record<MeterKey, string | null>>;
  meterIds: Partial<Record<MeterKey, string | null>>;
  productIds: Partial<Record<MeterKey, string | null>>;
  pricesFetchedAt: number;
  sync: SyncState;
  clients: ClientSummary[];
  preview: InvoicePreview | null;
  fastForward: FastForwardStatus;
  lastReconcileAt: number;
  lastPreviewAt: number;
  /** cameras running right now (the sidebar shows a live dot) */
  liveSessions?: { id: string; name: string; cameraConnected: boolean; openIncidents: number }[];
};

/* ---------------- live monitoring (GET /v1/live/..., WS /v1/live/sessions/{id}/view) ---------------- */

export type LiveRuleKind = "object" | "zone" | "count" | "absence" | "custom";
export type LiveSeverity = "high" | "medium" | "info";

export type LiveRule = {
  id: string;
  title: string;
  severity: LiveSeverity;
  kind: LiveRuleKind;
  classes?: string[];
  enabled: boolean;
  about: string;
  zone?: [number, number, number, number] | null;
  max?: number;
  after_s?: number;
  prompts?: string[];
  min_conf?: number;
};

export type LiveIncident = {
  id: string;
  rule: string;
  title: string;
  detail: string;
  severity: LiveSeverity;
  started_at: number;
  ended_at?: number | null;
  peak_conf: number;
  snapshot_url?: string | null;
  /** the alert's clip, once saved: a Library video, indexed so Ask can find it */
  video_id?: string | null;
  clip_url?: string | null;
  /** the clip's Library status (queued, indexing, ready) on the alert log */
  clip_status?: string | null;
  /** set on the alert log: which camera raised it */
  session_id?: string;
  camera?: string;
};

/** The account's add-a-camera link: one QR any phone can scan to become a feed. */
export type LiveJoin = { object: "live_join"; url: string; qr_url: string; phone_ready: boolean; feeds: number; max: number };

export type LiveSession = {
  id: string;
  object: "live_session";
  name: string;
  source: "browser" | "phone";
  status: "live" | "stopped" | "cut_off";
  stop_reason?: string | null;
  started_at: number;
  ended_at?: number | null;
  active_s: number;
  billed_minutes: number;
  price_per_minute_micro: number;
  cost_micro: number;
  rules?: LiveRule[];
  camera_connected?: boolean;
  incidents?: LiveIncident[];
  incident_count?: number;
  /** only while live */
  publish_ws?: string;
  phone_url?: string;
  phone_ready?: boolean;
  qr_url?: string;
};

export type LiveDet = { label: string; conf: number; box: [number, number, number, number]; rule?: string; custom?: boolean };

export type LiveMeter = {
  active_s: number;
  billed_minutes: number;
  accrued_micro: number;
  billed_micro: number;
  price_per_minute_micro: number;
  credit_left_micro: number;
  has_card: boolean;
  rows: number;
  rows_sent: number;
  camera_connected: boolean;
  fps: number;
  det_ms: number;
};

export type LiveFrame = {
  seq: number;
  img: string; // base64 JPEG
  w: number;
  h: number;
  dets: LiveDet[];
  people: number;
  phones: number;
  det_ms: number;
  fps: number;
  active: { rule: string; id: string; title: string; detail: string; severity: LiveSeverity }[];
};

export type ConsoleAccount = { id: string; name: string; email?: string; kind: "creator" | "agency" | "business"; parent?: string | null; demo: boolean; preset?: Preset | null };
