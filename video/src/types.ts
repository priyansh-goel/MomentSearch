/** A rectangle in the console's CSS pixels (the capture viewport is 1440x810). */
export type Box = [number, number, number, number];

/** A piece of a captured clip, in source seconds. rate > 1 plays it faster (and shows a speed badge). */
export type Seg = { clip: string; from: number; to: number; rate?: number };

/** Camera keyframe, in scene seconds. No box means the full window. */
export type Cam = { at: number; box?: Box; zoom?: number; dur?: number };

/** Caption in the band under the window. Words wrapped in *stars* get the accent color. */
export type Cap = { at: number; until: number; text: string; sub?: string };

/** Outline (and optional label) drawn over part of the console. */
export type Note = { at: number; until: number; box: Box; label?: string; pos?: "above" | "below" | "left" | "right"; dim?: boolean; color?: string };

/** Stripe feature chips shown at the right of the caption band. */
export type Chips = { at: number; until: number; items: string[] };

export type Sfx = { at: number; kind: "click" | "pop" | "chime" | "success" | "whoosh" | "type" };

export type ScreenScene = {
  id: string;
  chapter: string;
  segs: Seg[];
  cams: Cam[];
  caps: Cap[];
  notes?: Note[];
  chips?: Chips[];
  sfx?: Sfx[];
};
