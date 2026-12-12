import React from "react";
import edit from "../audio/camera-jury-scenes.json";
import factoryEdit from "../audio/factory-camera-scenes.json";
import { RecordedFilm, type FilmScene } from "./RecordedFilm";
import { JuryIntro, JURY_INTRO_FRAMES } from "./scenes/JuryIntro";
import { FPS } from "./theme";

const seconds = 118;
export const cameraJuryFrames = seconds * FPS;
const chapters = new Set([5.8, 32, 57, 70, 90, 112]);
export function CameraJury({intro = false, factory = false}: {intro?: boolean; factory?: boolean}) {
  const shots = factory ? factoryEdit : edit;
  const scenes: FilmScene[] = shots.map(({start, ...recording}) => ({
    start,
    transition: chapters.has(start) ? "chapter" : undefined,
    content: recording,
  }));
  if (!intro) return <RecordedFilm scenes={scenes} endSeconds={seconds}/>;
  const resume = JURY_INTRO_FRAMES / FPS;
  const connect = shots[1];
  const introScenes: FilmScene[] = [
    {start: 0, content: <JuryIntro/>},
    {start: resume, transition: "chapter", content: {
      ...connect,
      from: (connect.from ?? 0) + (resume - connect.start) * (connect.rate ?? 1),
      captions: [{...connect.captions[1], at: 0}],
    }},
    ...scenes.slice(2),
  ];
  return <RecordedFilm scenes={introScenes} endSeconds={seconds}/>;
}
