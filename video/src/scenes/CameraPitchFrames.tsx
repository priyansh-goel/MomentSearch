import React from "react";
import {AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame} from "remotion";
import {NightBackdrop} from "../components/Backdrop";
import {Wordmark} from "../components/Wordmark";
import {C, sans} from "../theme";
import {MomentWall} from "./FactoryStoryIntro";

export function CameraPitchOpening() {
  return <AbsoluteFill style={{fontFamily: sans, color: "white", background: C.night}}>
    <MomentWall/>
    <div style={{position: "absolute", top: 291, width: "100%", textAlign: "center"}}>
      <Wordmark size={49} dark/>
    </div>
    <div style={{position: "absolute", top: 540, width: "100%", textAlign: "center",
      fontSize: 44, lineHeight: 1.18, fontWeight: 500, color: C.flash, letterSpacing: -1.1}}>
      Live alerts and video search for site operations teams.
    </div>
  </AbsoluteFill>;
}

const sourceTiles = [
  {label: "Video", src: "clips/film/memory-0-1.jpg"},
  {label: "Audio", src: "clips/film/pitch-wave.png"},
  {label: "Live camera", src: "camera-to-clip/feed-1.jpg"},
  {label: "Images", src: "clips/film/hyatt-twin.jpg"},
  {label: "Text", src: "clips/film/manpacks-page-4.jpg"},
];

export function CameraPitchClosing({library = false}: {library?:boolean}) {
  const frame = useCurrentFrame();
  const trace = interpolate(frame, [0, 19], [0, 1], {extrapolateLeft: "clamp", extrapolateRight: "clamp"});

  return <AbsoluteFill style={{fontFamily: sans, color: "white", background: C.night}}>
    <NightBackdrop glow={.82}/>
    <div style={{position: "absolute", inset: 0, opacity: .31}}>
      <MomentWall showLine={false}/>
    </div>
    <svg width="1920" height="1080" style={{position: "absolute", inset: 0}} aria-hidden="true">
      {sourceTiles.map(({label}, i) => {
        const x = 640 + i * 160;
        return <path key={label} d={`M ${x} 348 C ${x} 398 960 394 960 459`}
          fill="none" stroke={label === "Live camera" ? C.flash : "#9994bf"} strokeWidth={label === "Live camera" ? 3 : 2}
          pathLength={1} strokeDasharray="1" strokeDashoffset={1-trace}/>;
      })}
      <circle cx="960" cy="459" r="5" fill={C.flash} opacity={trace}/>
    </svg>
    {sourceTiles.map(({label, src}, i) => <Img key={label} alt={label} src={staticFile(src)} style={{
      position: "absolute", top: 282, left: 589 + i * 160, width: 102, height: 66,
      objectFit: "cover", boxSizing: "border-box", borderRadius: 8,
      border: "1.5px solid " + (label === "Live camera" ? C.flash : "#77758f"),
    }}/>)}
    <div style={{position: "absolute", top: 491, width: "100%", textAlign: "center"}}>
      <Wordmark size={85} dark/>
    </div>
    <div style={{position: "absolute", top: 635, width: "100%", textAlign: "center",
      fontSize: 68, fontWeight: 600, color: "white", letterSpacing: -2.8, lineHeight: 1.12}}>
      Catch it live. <span style={{color: C.flash}}>{library ? "Find it in your library." : "Find the exact clip later."}</span>
    </div>
  </AbsoluteFill>;
}
