import React from "react";
import { AbsoluteFill, Easing, Img, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { NightBackdrop } from "../components/Backdrop";
import { Wordmark } from "../components/Wordmark";
import { zoomFade } from "../components/ZoomFade";
import { C, FPS, mono, sans } from "../theme";
import { Hook } from "./Hook";

export const STORY_INTRO_FRAMES = 7 * FPS;
export const PLATFORM_BUMPER_FRAMES = Math.round(5.8 * FPS);
const titleStart = Math.round(2.65 * FPS);
const dissolve = 8;
const exitHold = 12;
const hookLines = [{ at: 0, text: "The moment you need is in there somewhere." }];
const platformHeadline = "The video understanding platform.";
const platformSubhead = "Motion, sound, and time, understood together.";
type StoryProps = { platform?: boolean };
const sources = [
  { label: "Video", preview: "memory-0-1.jpg" },
  { label: "Audio", preview: "pitch-wave.png" },
  { label: "Text", preview: "manpacks-page-4.jpg" },
  { label: "Images", preview: "hyatt-twin.jpg" },
  { label: "Live cameras", preview: "camera-1-phone-at-desk.jpg" },
];

const asset = (name: string) => staticFile("clips/film/" + name);
const sourceLeft = 126;
const sourceWidth = 438;
const sourceTop = 395;
const rowHeight = 80;
const rowSpacing = 104;
const resultLeft = 924;
const resultHeight = rowSpacing * (sources.length - 1) + rowHeight;
const middleY = sourceTop + resultHeight / 2;

export function FactoryTitle({platform = false}: StoryProps) {
  const frame = useCurrentFrame();
  const reveal = (start: number, end: number) => interpolate(frame, [start, end], [0, 1], {
    extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic),
  });
  const pulse = (frame % 58) / 58;

  return <AbsoluteFill style={{ background: C.night, fontFamily: sans, color: "white" }}>
    <NightBackdrop glow={.7}/>
    <AbsoluteFill style={{background: "radial-gradient(950px 580px at 73% 60%,rgba(181,119,51,.105),transparent 75%)"}}/>
    <div style={{position: "absolute", left: sourceLeft, top: platform ? 73 : 107}}><Wordmark size={50} dark/></div>
    <div style={{position: "absolute", left: sourceLeft-4, top: platform ? 161 : 208, fontSize: 96, lineHeight: 1.08,
      letterSpacing: -4.8, fontWeight: 600, whiteSpace: "nowrap"}}>
      {platform ? platformHeadline : <>For <span style={{color: C.flash}}>factory teams</span> changing shifts.</>}
    </div>
    {platform && <div style={{position: "absolute", left: sourceLeft, top: 284, fontSize: 43,
      lineHeight: 1.15, letterSpacing: -1.4, color: C.flash}}>{platformSubhead}</div>}

    <svg width="1920" height="1080" style={{position: "absolute", inset: 0}} aria-hidden="true">
      {sources.map(({label}, i) => {
        const x = sourceLeft + sourceWidth;
        const y = sourceTop + i * rowSpacing + rowHeight / 2;
        const live = label === "Live cameras";
        const route = `M ${x} ${y} C ${x+140} ${y} ${resultLeft-186} ${middleY} ${resultLeft-95} ${middleY} H ${resultLeft}`;
        return <g key={label} opacity={reveal(i, i + 7)}>
          <path d={route} fill="none" stroke={live ? "#ba965a" : "#777898"} strokeWidth={live ? 3 : 2}/>
          {live && <path d={route} pathLength={1} fill="none" stroke={C.flash} strokeWidth={5}
            strokeLinecap="round" strokeDasharray=".09 .91" strokeDashoffset={.09-pulse}/>}
        </g>;
      })}
    </svg>
    {sources.map(({label, preview}, i) => {
      const p = reveal(i, i + 7);
      const live = label === "Live cameras";
      return <div key={label} style={{position: "absolute", left: sourceLeft, top: sourceTop + i * rowSpacing,
        width: sourceWidth, height: rowHeight, boxSizing: "border-box", borderRadius: 16, overflow: "hidden",
        background: live ? "#312b25" : "#1e2031", border: "1.5px solid " + (live ? "#c69d5d" : "#46465d"),
        padding: "7px 10px", display: "flex", alignItems: "center", gap: 23,
        opacity: p, transform: `translateX(${(p-1)*12}px)`}}>
        <Img src={asset(preview)} style={{width: 104, height: "100%", borderRadius: 8, objectFit: "cover",
          objectPosition: live ? "50% 41%" : "center"}}/>
        <span style={{fontSize: 35, fontWeight: 600, letterSpacing: -1, color: live ? C.flash : "#e4e4ec"}}>{label}</span>
      </div>;
    })}

    <div style={{position: "absolute", left: resultLeft, top: sourceTop, width: 825, height: resultHeight,
      boxSizing: "border-box", display: "flex", alignItems: "stretch", overflow: "hidden", borderRadius: 22,
      background: "linear-gradient(120deg,#272738,#1b1b29)", border: "1.5px solid #786849",
      boxShadow: "0 14px 42px #03040c45", opacity: reveal(2, 10)}}>
      <Img src={asset("camera-1-phone-at-desk.jpg")} style={{width: 312, height: "100%", objectFit: "cover", objectPosition: "50% 42%"}}/>
      <div style={{display: "flex", flexDirection: "column", justifyContent: "center", paddingLeft: 43}}>
        <div style={{fontSize: 58, lineHeight: 1.04, fontWeight: 600, letterSpacing: -2.6}}>Timestamped<br/>footage</div>
        <div style={{marginTop: 29, display: "flex", alignItems: "baseline", gap: 17}}>
          <span style={{fontSize: 28, color: "#cecddd"}}>Camera 1</span>
          <span style={{fontFamily: mono, fontSize: 26, color: C.flash}}>18:11:56</span>
        </div>
      </div>
    </div>
  </AbsoluteFill>;
}

export function MomentWall({showLine = true}: {showLine?: boolean}) {
  return <Sequence from={-Math.round(.8 * FPS)}><Hook lines={showLine ? hookLines : []}/></Sequence>;
}

export function FactoryStoryIntro({platform = false, compact = false}: StoryProps & {compact?: boolean} = {}) {
  const graphAt = compact ? Math.round(1.7 * FPS) : titleStart;
  const transition = compact ? 7 : dissolve;
  const timing = linearTiming({durationInFrames: transition});
  const total = compact ? PLATFORM_BUMPER_FRAMES + 7 : STORY_INTRO_FRAMES + exitHold;
  const showPlatformOnWall = platform && !compact;
  return <AbsoluteFill style={{background: C.night}}>
    <TransitionSeries>
      <TransitionSeries.Sequence durationInFrames={graphAt + transition}>
        <MomentWall showLine={!showPlatformOnWall}/>
        {showPlatformOnWall && <AbsoluteFill style={{alignItems: "center", justifyContent: "center", fontFamily: sans,
          color: "white", textAlign: "center"}}>
          <Wordmark size={54} dark/>
          <div style={{fontSize: 99, fontWeight: 600, marginTop: 34, lineHeight: 1.06,
            letterSpacing: -4.6}}>{platformHeadline}</div>
          <div style={{fontSize: 47, fontWeight: 500, marginTop: 27, lineHeight: 1.16,
            letterSpacing: -1.5, color: "#eeebea"}}>{hookLines[0].text}</div>
        </AbsoluteFill>}
      </TransitionSeries.Sequence>
      {compact
        ? <TransitionSeries.Transition presentation={fade()} timing={timing}/>
        : <TransitionSeries.Transition presentation={zoomFade()} timing={timing}/>}
      <TransitionSeries.Sequence durationInFrames={total - graphAt}>
        <FactoryTitle platform={platform || compact}/>
      </TransitionSeries.Sequence>
    </TransitionSeries>
  </AbsoluteFill>;
}

export function JuryClose() {
  const frame = useCurrentFrame();
  const progress = (start: number, end: number) => interpolate(frame, [start, end], [0, 1], {
    extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.cubic),
  });
  const graph = progress(76, 100);
  const brand = progress(84, 96);
  return <AbsoluteFill style={{background: C.night, fontFamily: sans, color: "white"}}>
    <NightBackdrop glow={.72}/>
    <Sequence durationInFrames={102} style={{opacity: 1 - progress(72, 101)}}>
      <MomentWall showLine={false}/>
    </Sequence>
    <AbsoluteFill style={{alignItems: "center", justifyContent: "center", textAlign: "center",
      opacity: 1 - progress(75, 84), fontSize: 87, fontWeight: 600, letterSpacing: -3.6}}>
      Give the next shift a place to start.
    </AbsoluteFill>
    <AbsoluteFill style={{opacity: graph}}>
      <svg width="1920" height="1080" style={{position: "absolute", inset: 0}} aria-hidden="true">
        {sources.map(({label}, i) => {
          const x = 620 + i * 170;
          return <path key={label} d={`M ${x} 342 C ${x} 405 960 375 960 443`}
            fill="none" stroke={label === "Live cameras" ? "#c4a05e" : "#686887"} strokeWidth="2"
            pathLength="1" strokeDasharray="1" strokeDashoffset={1-graph}/>;
        })}
        <circle cx="960" cy="443" r="4" fill={C.flash}/>
      </svg>
      {sources.map(({label, preview}, i) => (
        <Img key={label} src={asset(preview)} alt={label} style={{position: "absolute", left: 575 + i*170,
          top: 279, width: 90, height: 60, boxSizing: "border-box", borderRadius: 9,
          border: "1px solid " + (label === "Live cameras" ? "#c4a05e" : "#6b6b86"),
          objectFit: "cover", objectPosition: label === "Live cameras" ? "center 43%" : "center"}}/>
      ))}
    </AbsoluteFill>
    <div style={{position: "absolute", top: 475, width: "100%", display: "flex", flexDirection: "column",
      alignItems: "center", gap: 28, opacity: brand}}>
      <Wordmark size={86} dark/>
      <div style={{fontSize: 54, lineHeight: 1.1, letterSpacing: -1.85, fontWeight: 500, color: "#e8e7ed"}}>
        {platformHeadline}
      </div>
    </div>
  </AbsoluteFill>;
}
