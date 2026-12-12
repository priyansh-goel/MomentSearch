import React from "react";
import { AbsoluteFill, Easing, interpolate, Sequence, useCurrentFrame } from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { NightBackdrop } from "../components/Backdrop";
import { Wordmark } from "../components/Wordmark";
import { zoomFade } from "../components/ZoomFade";
import { C, FPS, sans } from "../theme";
import { Hook } from "./Hook";
import { OPENING_FRAMES, RestoredOpening } from "./RestoredOpening";

export const JURY_INTRO_FRAMES = Math.round(9.2 * FPS);
const hookLines = [{ at: 0, text: "The moment you need is in there somewhere." }];
const transitionFrames = 9;
const titleStart = Math.round(2.7 * FPS);
const graphStart = Math.round(5.8 * FPS);
const graphFrames = JURY_INTRO_FRAMES - graphStart;
export const platformTitleFrames = {start: titleStart, end: graphStart + transitionFrames};

function PlatformTitle({libraryTitle}: {libraryTitle: boolean}) {
  const frame = useCurrentFrame();
  const reveal = interpolate(frame, [2, 18], [0, 1], {
    extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic),
  });
  const keycap: React.CSSProperties = {
    borderRadius: 10, border: "1px solid #6d6b87", background: "linear-gradient(#2f304a, #212339)",
    boxShadow: "0 4px 0 #10101e", padding: "5px 14px", color: "#d9daea", fontWeight: 600,
  };
  return <AbsoluteFill>
    <NightBackdrop/>
    <AbsoluteFill style={{alignItems: "center", justifyContent: "center", fontFamily: sans}}>
      <Wordmark size={104} dark p={reveal}/>
      <div style={{display: "flex", alignItems: "center", gap: 28, marginTop: 62,
        opacity: reveal, transform: `translateY(${10*(1-reveal)}px)`}}>
        <span style={{display:"inline-flex", alignItems:"center", gap:11, fontSize:28, color:"#898ba4"}}>
          <span style={keycap}>Ctrl</span>+<span style={keycap}>F</span>
        </span>
        <span style={{fontSize: 54, lineHeight: 1.1, fontWeight: 550, color: "#fff", letterSpacing: "-1.8px"}}>
          Search <span style={{color: C.flash}}>live feeds</span> and {libraryTitle ? "your existing multimodal library" : "recorded evidence"}.
        </span>
      </div>
    </AbsoluteFill>
  </AbsoluteFill>;
}

export function JuryIntro({libraryTitle = false}: {libraryTitle?: boolean}) {
  return <AbsoluteFill style={{background: C.night}}>
    <TransitionSeries>
      <TransitionSeries.Sequence durationInFrames={titleStart + transitionFrames}>
        <Sequence from={-Math.round(.8 * FPS)}><Hook lines={hookLines}/></Sequence>
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={zoomFade()} timing={linearTiming({durationInFrames:transitionFrames})}/>
      <TransitionSeries.Sequence durationInFrames={graphStart - titleStart + transitionFrames}><PlatformTitle libraryTitle={libraryTitle}/></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={linearTiming({durationInFrames:transitionFrames})}/>
      <TransitionSeries.Sequence durationInFrames={graphFrames + 12}>
        <Sequence from={graphFrames - OPENING_FRAMES}><RestoredOpening liveAlert/></Sequence>
      </TransitionSeries.Sequence>
    </TransitionSeries>
  </AbsoluteFill>;
}
