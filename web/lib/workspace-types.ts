export type Evidence = {
  id: string;
  source_id: string;
  source_key: string;
  video_id: string | null;
  title: string;
  entity: string;
  sequence_name?: string;
  observation: string;
  basis: string;
  publisher: string;
  url: string;
  edition: string;
  published: string;
  reference: string;
  context: string;
  exportable: number;
  kind: string;
  page: number | null;
  start_s: number | null;
  end_s: number | null;
  thumbnail: string;
  duration_s: number;
  local_playback: number;
  reason?: string;
  missing?: string;
  support?: Evidence[];
  record?: {
    operation_id: string; label: string; event: string; station: string; destination: string;
    scheduled_at: string | null; actual_at: string | null; status: string; cause: string;
    video: { id: string; title: string; offset_s: number; start_s: number; end_s: number } | null;
    ref: string; url: string; raw: unknown;
  };
};
export type Decision = {
  id: string;
  evidence: Evidence;
  title: string;
  decision: string;
  rationale: string;
  thesis: string;
  start_s: number | null;
  end_s: number | null;
};
export type CorpusAnswer = {
  kind?: "clarification" | "statistic" | "handover" | "timing_review" | "sequence" | "collection" | "thesis" | "pitch_comparison" | "scene" | "scene_list" | "tool" | "action";
  tool?: "saved" | "library" | "episodes" | "intake" | "theses";
  thesis?: string;
  search_question?: string;
  context_question?: string;
  title?: string;
  headline?: string;
  metric?: "elapsed" | "variance";
  brief_id?: string;
  groups: {
    label: string;
    items: {
      entity: string;
      reason: string;
      missing?: string;
      next_action?: string;
      frame_review?: string;
      evidence_status?: string;
      proof: string[];
      seconds?: number;
      facts?: { kind: string; label: string; evidence_id: string; quote?: string }[];
    }[];
  }[];
  count: number;
  reviewed: number;
  sources: number;
  unit: string;
  scope: string;
  note: string;
  method: string;
  citations: Record<string, Evidence>;
};
export type Workspace = {
  company: string;
  subjects: number;
  episodes: Episode[];
  count: number;
  sources: number;
  examples: Evidence[];
  saved: Decision[];
  briefs: {
    id: string;
    question: string;
    saved_at: number;
    report: CorpusAnswer;
  }[];
  theses: { id: string; thesis: string }[];
  pending: number;
  failed: { id: string; startup: string; error: string }[];
};
export const stamp = (s: number | null) => {
  const n = Math.max(0, Math.floor(s ?? 0));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
};
export function locator(e: Evidence) {
  if (e.record) return e.record.ref;
  return e.page
    ? (e.kind === "image" ? "Photo " : e.kind === "deck" ? "Slide " : "Page ") +
        e.page
    : `${stamp(e.start_s)}–${stamp(e.end_s)}`;
}
export function original(e: Evidence) {
  const url = new URL(e.url);
  if (e.page && /\.pdf$/i.test(url.pathname)) {
    url.hash = `page=${e.page}`;
  } else if (
    !e.page &&
    url.hostname.endsWith("youtube.com") &&
    url.pathname === "/watch"
  ) {
    url.searchParams.set("t", `${Math.floor(e.start_s ?? 0)}s`);
  }
  return url.toString();
}
export type Episode = {
  source_id: string;
  key: string;
  edition: string;
  duration: number;
  chapters: [string, number, number][];
  track: {
    width: number;
    height: number;
    columns: number;
    per_sheet: number;
    times: number[];
  };
};
