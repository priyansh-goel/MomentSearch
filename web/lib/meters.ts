export type MeterKey =
  | "video_minutes_indexed"
  | "storage_gb_months"
  | "retrievals"
  | "answers_generated"
  | "clip_exports"
  | "live_minutes";

export type Meter = {
  key: MeterKey;
  label: string;
  short: string;
  unit: string; // singular unit label
  unitPlural: string;
  /** price per unit in micro-dollars (1e-6 USD). Defaults below; replaced by Stripe's price when state arrives. */
  priceMicro: number;
  priceLabel: string;
  color: string;
  colorVar: string;
  /** Stripe object IDs, filled from state (empty until the API knows them) */
  stripeMeterId: string;
  stripePriceId: string;
  stripeProductId: string;
  /** decimals to show for quantities */
  qtyDecimals: number;
  emitted: string;
};

export const METERS: Meter[] = [
  {
    key: "video_minutes_indexed",
    label: "Indexing",
    short: "Indexed",
    unit: "min",
    unitPlural: "min",
    priceMicro: 20_000,
    priceLabel: "$0.02 per minute",
    color: "#257DE0",
    colorVar: "var(--color-m-index)",
    stripeMeterId: "",
    stripePriceId: "",
    stripeProductId: "",
    qtyDecimals: 1,
    emitted: "When a video finishes indexing",
  },
  {
    key: "storage_gb_months",
    label: "Storage",
    short: "Storage",
    unit: "GB-mo",
    unitPlural: "GB-mo",
    priceMicro: 50_000,
    priceLabel: "$0.05 per GB-month",
    color: "#00B894",
    colorVar: "var(--color-m-storage)",
    stripeMeterId: "",
    stripePriceId: "",
    stripeProductId: "",
    qtyDecimals: 3,
    emitted: "Every hour: GB stored ÷ 730",
  },
  {
    key: "retrievals",
    label: "Retrievals",
    short: "Retrievals",
    unit: "retrieval",
    unitPlural: "retrievals",
    priceMicro: 2_000,
    priceLabel: "$2 per 1,000",
    color: "#F47230",
    colorVar: "var(--color-m-retrieval)",
    stripeMeterId: "",
    stripePriceId: "",
    stripeProductId: "",
    qtyDecimals: 0,
    emitted: "Each retrieval, including the one inside an ask",
  },
  {
    key: "answers_generated",
    label: "Answers",
    short: "Answers",
    unit: "answer",
    unitPlural: "answers",
    priceMicro: 20_000,
    priceLabel: "$0.02 each",
    color: "#6A4CE2",
    colorVar: "var(--color-m-answer)",
    stripeMeterId: "",
    stripePriceId: "",
    stripeProductId: "",
    qtyDecimals: 0,
    emitted: "Each finished answer",
  },
  {
    key: "clip_exports",
    label: "Clips",
    short: "Clips",
    unit: "clip",
    unitPlural: "clips",
    priceMicro: 10_000,
    priceLabel: "$0.01 each",
    color: "#EE7FAC",
    colorVar: "var(--color-m-clip)",
    stripeMeterId: "",
    stripePriceId: "",
    stripeProductId: "",
    qtyDecimals: 0,
    emitted: "Each new MP4 export",
  },
  {
    key: "live_minutes",
    label: "Live",
    short: "Live",
    unit: "min",
    unitPlural: "min",
    priceMicro: 10_000,
    priceLabel: "$0.01 per minute",
    color: "#C49000",
    colorVar: "var(--color-m-live)",
    stripeMeterId: "",
    stripePriceId: "",
    stripeProductId: "",
    qtyDecimals: 1,
    emitted: "Each minute a live camera is watched",
  },
];

export const METER: Record<MeterKey, Meter> = Object.fromEntries(
  METERS.map((m) => [m.key, m]),
) as Record<MeterKey, Meter>;

// `let` exports are live bindings: applyPrices() updates them, and every importer sees the new value.
export let ASK_COST_MICRO = METER.retrievals.priceMicro + METER.answers_generated.priceMicro;
export let CLIPS_ONLY_COST_MICRO = METER.retrievals.priceMicro;

export const TOPUP_PACKS = [
  { usd: 10, label: "$10 credit" },
  { usd: 25, label: "$25 credit" },
  { usd: 50, label: "$50 credit" },
] as const;

export const FREE_CREDIT_MICRO = 5_000_000;

function dollars(micro: number) {
  const d = micro / 1_000_000;
  if (Math.abs(d - Math.round(d)) < 1e-9) return `$${Math.round(d).toLocaleString("en-US")}`;
  const cents = Math.abs(d * 100 - Math.round(d * 100)) < 1e-9;
  return `$${d.toFixed(cents ? 2 : 3)}`;
}

export function priceLabelOf(key: MeterKey, micro: number) {
  if (key === "video_minutes_indexed" || key === "live_minutes") return `${dollars(micro)} per minute`;
  if (key === "storage_gb_months") return `${dollars(micro)} per GB-month`;
  if (micro > 0 && micro < 10_000) return `${dollars(micro * 1000)} per 1,000`;
  return `${dollars(micro)} each`;
}

type Ids = Partial<Record<MeterKey, string | null | undefined>>;

/**
 * Prices live in Stripe. The API reads them and sends them in every state snapshot,
 * so this keeps the static table in step: every price shown in the console comes from here.
 */
export function applyPrices(prices: Partial<Record<MeterKey, number>> | undefined, ids: { price?: Ids; meter?: Ids; product?: Ids } = {}) {
  for (const m of METERS) {
    const p = prices?.[m.key];
    if (typeof p === "number" && Number.isFinite(p) && p >= 0 && p !== m.priceMicro) {
      m.priceMicro = p;
      m.priceLabel = priceLabelOf(m.key, p);
    }
    if (ids.price?.[m.key]) m.stripePriceId = ids.price[m.key]!;
    if (ids.meter?.[m.key]) m.stripeMeterId = ids.meter[m.key]!;
    if (ids.product?.[m.key]) m.stripeProductId = ids.product[m.key]!;
  }
  ASK_COST_MICRO = METER.retrievals.priceMicro + METER.answers_generated.priceMicro;
  CLIPS_ONLY_COST_MICRO = METER.retrievals.priceMicro;
}

/** Minutes billed for a video: rounded up to 0.1, as the API bills indexing. */
export function minutesBilled(durationS: number) {
  return Math.ceil((durationS / 60) * 10 - 1e-9) / 10;
}

export function indexCostMicro(durationS: number) {
  return Math.round(minutesBilled(durationS) * METER.video_minutes_indexed.priceMicro);
}
