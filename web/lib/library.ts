import { mediaUrl } from "./api";
import type { ApiMoment, Moment, VideoRow } from "./types";

/** Videos are cut into fixed 8-second segments. */
export const SEGMENT_S = 8;

export function segmentCount(durationS: number) {
  return Math.ceil(durationS / SEGMENT_S);
}

/** Segments for a video: the indexer's count once it's ready, else what its length implies. */
export function segmentsOf(v: Pick<VideoRow, "durationS" | "segments">) {
  return v.segments ?? segmentCount(v.durationS);
}

/** One line of a video's transcript (one 8-second segment from GET /v1/videos/{id}/transcript). */
export type TranscriptLine = { startS: number; endS?: number; text: string; thumbUrl?: string; momentId?: string };

/** API moment (snake_case) to the console's shape. */
export function normMoment(m: ApiMoment): Moment {
  const s = m.signals ?? {};
  return {
    id: `${m.video_id}:${m.start_s}`,
    n: m.n,
    videoId: m.video_id,
    title: m.title ?? "Untitled video",
    channel: m.channel ?? "",
    startS: Number(m.start_s) || 0,
    endS: Number(m.end_s) || 0,
    score: Number(m.score) || 0,
    signals: { visual: s.visual ?? 0, speech: s.speech ?? 0, keyword: s.keyword ?? 0 },
    thumbUrl: mediaUrl(m.thumbnail_url),
    observation: m.observation,
    transcript: m.transcript ?? "",
    playUrl: mediaUrl(m.play_url),
    client: m.client ?? null,
  };
}

const STOP = new Set(
  "the a an and or of to in on at for with my i me did do does what when where why how is was are were it this that ever every time about from your you we our who which there their they them than then think thinks good bad".split(
    " ",
  ),
);

/** Words from the question worth highlighting in a transcript snippet. */
export function keywordsOf(question: string) {
  return Array.from(
    new Set(
      question
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, " ")
        .split(/\s+/)
        .filter((w) => w.length > 2 && !STOP.has(w)),
    ),
  );
}

/** Suggestions that fit the staged demo library: tech and car reviews from MKBHD, carwow, and Short Circuit. */
export const SUGGESTED_QUESTIONS = [
  "How good is the display on the Meta glasses?",
  "How fast is the Tesla Roadster 0 to 60?",
  "Is the Razer keyboard good for gaming?",
  "What changed with the Samsung Z Fold 8 hinge?",
];

export const SUGGESTED_CLIP_SEARCHES = ["someone holding a phone", "a supercar on the road", "close-up of a keyboard", "unboxing on a desk"];

// Each staged suggestion is shown only when the library has a video it can answer from.
const QUESTION_FITS = [/meta|glasses/, /tesla|roadster/, /razer|keyboard/, /fold 8/];
const CLIP_FITS = [/phone/, /car|drive|race|track|tesla|porsche|bmw/, /keyboard|razer|laptop|pc/, /unbox|review/];

function shortTitle(t: string, max = 48) {
  const clean = t.replace(/\s*[|(\[].*$/, "").trim() || t;
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** Suggestions for this library: the staged ones that fit, then ones built from the library's own titles. */
export function suggestionsFor(videos: Pick<VideoRow, "title" | "status" | "origin">[], mode: "answer" | "clips", n = 4) {
  const ready = videos.filter((v) => v.status === "ready");
  if (!ready.length) return []; // nothing indexed yet, so nothing it could answer
  // Camera clips from Live: ask about what the cameras saw.
  if (ready.some((v) => v.origin === "live")) {
    const cam =
      mode === "answer"
        ? ["When did someone use a phone?", "Was anyone holding a phone near a laptop?", "What was the person holding?", "How many people were in view?"]
        : ["someone holding a phone", "a phone on a desk", "a person looking at a screen", "a bottle or a cup"];
    return cam.slice(0, n);
  }
  const titles = ready.map((v) => v.title.toLowerCase()).join(" \n ");
  const fixed = mode === "answer" ? SUGGESTED_QUESTIONS : SUGGESTED_CLIP_SEARCHES;
  const fits = mode === "answer" ? QUESTION_FITS : CLIP_FITS;
  const out = fixed.filter((_, i) => fits[i].test(titles));
  if (mode === "answer") for (const v of ready.slice(0, Math.max(0, n - out.length))) out.push(`What's the main point of “${shortTitle(v.title)}”?`);
  else for (const s of ["someone talking to the camera", "a close-up of a product"]) if (out.length < n) out.push(s);
  return (out.length ? out : fixed).slice(0, n);
}
