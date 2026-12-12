import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import shots from "../audio/factory-handover-scenes.json";
import platformShots from "../audio/video-understanding-scenes.json";
import { RecordedFilm, type FilmScene } from "./RecordedFilm";
import { FactoryStoryIntro } from "./scenes/FactoryStoryIntro";
import { C, FPS } from "./theme";

export const handoverFrames = 96 * FPS;
export const videoUnderstandingFrames = 86 * FPS;

export function FactoryHandover({platform = false}: {platform?: boolean}) {
  const duration = platform ? videoUnderstandingFrames : handoverFrames;
  const chapters = new Set(platform ? [7, 25.7, 55.4, 81.3] : [7, 21.4, 51.8, 84.5]);
  const scenes: FilmScene[] = [
    {start: 0, content: <FactoryStoryIntro platform={platform}/>},
    ...(platform ? platformShots : shots).map(({start, ...content}): FilmScene => ({
      start, content, transition: chapters.has(start) ? "chapter" : undefined,
    })),
  ];
  const opacity = interpolate(useCurrentFrame(), [duration - 16, duration - 1], [0, 1], {
    extrapolateLeft: "clamp", extrapolateRight: "clamp",
  });
  return <AbsoluteFill>
    <RecordedFilm scenes={scenes} endSeconds={duration / FPS}/>
    {opacity > 0 && <AbsoluteFill style={{background: C.night, opacity}}/>}
  </AbsoluteFill>;
}
