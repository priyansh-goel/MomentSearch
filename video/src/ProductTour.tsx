import React from "react";
import { AbsoluteFill, Audio, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import captions from "../audio/founder-tour-captions.json";
import { Wordmark } from "./components/Wordmark";
import { C, FPS, sans } from "./theme";

type Take = {
  at: number;
  clip: string;
  from?: number;
  speed?: number;
  scale?: number;
  origin?: string;
};

const takes: Take[] = [
  {at:0, clip:"ui-library-open"},
  {at:6.5, clip:"ui-speech"},
  {at:18, clip:"ingest"},
  {at:25, clip:"deck", from:1.1},
  {at:32.3, clip:"montage-query"},
  // Keep both previews and the saved International Dance Day selection in one take.
  {at:39.9, clip:"montage-select", scale:1.18, origin:"57% 50%"},
  {at:60.9, clip:"ui-photo", from:13.1, scale:1.12, origin:"59% 54%"},
  {at:69, clip:"doc", speed:.86, scale:1.10, origin:"64% 62%"},
  {at:81, clip:"handover", scale:1.08, origin:"65% 60%"},
  {at:87, clip:"handover-play", scale:1.08, origin:"65% 60%"},
  {at:92, clip:"brief"},
  {at:96, clip:"camera"},
  {at:104, clip:"alerts", scale:1.06, origin:"48% 68%"},
  {at:112, clip:"meter", speed:.90, scale:1.06, origin:"82% 44%"},
  {at:119, clip:"apex-query"},
  {at:122.5, clip:"apex-result"},
  {at:126.5, clip:"ui-receipt"},
  {at:140, clip:"ui-billing"},
  {at:171.3, clip:"montage-saved"},
];
const closeAt = 177.8;
export const productFrames = 180 * FPS;
const frames = (seconds: number) => Math.round(seconds * FPS);

function ConsoleTake({take}: {take: Take}) {
  return <div style={{position:"absolute",left:80,top:6,width:1760,height:990,overflow:"hidden",background:"#fff",borderRadius:7}}>
    <OffthreadVideo
      muted
      src={staticFile("clips/film-"+take.clip+".mp4")}
      trimBefore={frames(take.from ?? 0)}
      playbackRate={take.speed ?? 1}
      style={{width:"100%", height:"100%", transform:"scale("+(take.scale ?? 1)+")",transformOrigin:take.origin ?? "center"}}
    />
  </div>;
}

export function ProductTour() {
  const frame = useCurrentFrame();
  const t = frame / FPS;
  const caption = captions.find(cue => cue.start <= t && t < cue.end);
  return <AbsoluteFill style={{background:C.night,fontFamily:sans,color:"#fff"}}>
    {takes.map((take,index) => {
      const end = takes[index+1]?.at ?? closeAt;
      return <Sequence key={take.at} from={frames(take.at)} durationInFrames={frames(end)-frames(take.at)}>
        <ConsoleTake take={take}/>
      </Sequence>;
    })}
    <Sequence from={frames(closeAt)}>
      <AbsoluteFill style={{alignItems:"center",justifyContent:"center",paddingBottom:65}}>
        <Wordmark dark size={76}/>
      </AbsoluteFill>
    </Sequence>
    <div style={{position:"absolute",bottom:0,height:82,width:"100%",display:"flex",alignItems:"center",justifyContent:"center",paddingLeft:85,paddingRight:85,boxSizing:"border-box",fontSize:39,lineHeight:1.1,fontWeight:550,letterSpacing:-.65,whiteSpace:"nowrap"}}>
      {caption?.text}
    </div>
    <Audio src={staticFile("audio/product-tour-founder.wav")}/>
    <Audio src={staticFile("audio/music.wav")} volume={f=>interpolate(f,[0,21,productFrames-65,productFrames-1],[0,.14,.14,0],{extrapolateLeft:"clamp",extrapolateRight:"clamp"})}/>
    <Sequence from={frames(14.911)} layout="none"><Audio src={staticFile("clips/film/speech.wav")} volume={.82}/></Sequence>
  </AbsoluteFill>;
}
