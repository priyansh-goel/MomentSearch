import React from "react";
import edit from "../audio/live-ai-scenes.json";
import { RecordedFilm, type FilmScene } from "./RecordedFilm";
import { RestoredOpening } from "./scenes/RestoredOpening";
import { FPS } from "./theme";

const chapterStarts = new Set([18, 40.2, 60, 85.8, 103.6, 125.3, 149, 168.4]);
const scenes: FilmScene[] = edit.map(({start, action: _action, ...recording}) => ({
  start,
  transition: chapterStarts.has(start) ? "chapter" : undefined,
  content: recording,
}));

export const liveAIFrames = 180 * FPS;

export function LiveAIPitch({ intro = false }: { intro?: boolean }) {
  const timeline = intro
    ? [{ ...scenes[0], content: <RestoredOpening liveAlert/> }, ...scenes.slice(1)]
    : scenes;
  return <RecordedFilm scenes={timeline}/>;
}
