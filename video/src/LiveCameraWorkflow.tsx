import React from "react";
import { AbsoluteFill, Sequence, interpolate, useCurrentFrame } from "remotion";
import shots from "../audio/live-camera-workflow-scenes.json";
import { RecordedFilm, type FilmScene } from "./RecordedFilm";
import { Rich } from "./components/Caption";
import { JuryClose, MomentWall } from "./scenes/FactoryStoryIntro";
import { C, FPS, WIN, sans } from "./theme";

const seconds = 120;
export const liveWorkflowFrames = seconds * FPS;
const scenes: FilmScene[] = [
  {start: 0, content: <MomentWall/>},
  ...shots.map(({start, ...content}) => ({start, content})),
  {start: 113.2, content: <JuryClose/>},
];

function OpeningQuestion() {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [0, 7, 180, 185], [0, 1, 1, 0], {
    extrapolateLeft: "clamp", extrapolateRight: "clamp",
  });
  return <div style={{
    position: "absolute", top: WIN.y + WIN.h + 56, left: WIN.x, width: WIN.w,
    fontFamily: sans, fontSize: 44, lineHeight: "52px", fontWeight: 600,
    color: C.ink, letterSpacing: "-0.015em", opacity,
  }}><Rich text="“When was someone *holding a phone at the desk?*”"/></div>;
}

export function LiveCameraWorkflow() {
  const frame = useCurrentFrame();
  const fade = interpolate(frame, [liveWorkflowFrames - 15, liveWorkflowFrames - 1], [0, 1], {
    extrapolateLeft: "clamp", extrapolateRight: "clamp",
  });
  return <AbsoluteFill>
    <RecordedFilm scenes={scenes} endSeconds={seconds} steady/>
    <Sequence from={Math.round(2.1 * FPS)} durationInFrames={Math.round(6.2 * FPS)}>
      <OpeningQuestion/>
    </Sequence>
    {fade > 0 && <AbsoluteFill style={{background: C.night, opacity: fade}}/>}
  </AbsoluteFill>;
}
