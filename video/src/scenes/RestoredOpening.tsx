import React from "react";
import { AbsoluteFill, Easing, Img, OffthreadVideo, interpolate, staticFile, useCurrentFrame } from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { Hook, HOOK_FRAMES } from "./Hook";
import { Title } from "./Title";
import { Countdown } from "../components/Countdown";
import { NightBackdrop } from "../components/Backdrop";
import { zoomFade } from "../components/ZoomFade";
import { C, FPS, mono, sans } from "../theme";

const asset = (file: string) => staticFile("clips/film/" + file);
const sourceX = 114;
const sourceWidth = 412;
const firstRow = 294;
const spacing = 109;
const rowHeight = 85;
const centerX = 677;
const centerY = 551;
const engineWidth = 510;
const resultX = 1334;
const sources = [
  { label: "Video", file: "memory-0-1.jpg", type: "image" },
  { label: "Audio", file: "pitch-wave.png", type: "wave" },
  { label: "Documents", file: "manpacks-page-4.jpg", type: "page" },
  { label: "Images", file: "hyatt-twin.jpg", type: "image" },
  { label: "Live feeds", file: "camera-feed.mp4", type: "video" },
];

const panel: React.CSSProperties = {
  borderRadius: 18,
  background: "linear-gradient(145deg,#24243c,#17182b)",
  border: "1px solid #8c89b747",
  boxShadow: "0 14px 42px #03040c45",
};

function easeIn(frame: number, delay: number, length = 10) {
  return interpolate(frame, [delay,delay+length], [0,1], {
    extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic),
  });
}

type OpeningProps = {liveAlert?: boolean};

function Graph({liveAlert = false}: OpeningProps) {
  const frame=useCurrentFrame();
  const join=sourceX+sourceWidth;
  const end=centerX-26;
  const pulse=(frame % 72)/72;
  const title="From source to ";
  return <AbsoluteFill style={{color:"white",fontFamily:sans}}>
    <NightBackdrop/>
    <div style={{position:"absolute",left:111,top:86}}>
      <div style={{fontSize:80,fontWeight:600,letterSpacing:-3.8,lineHeight:1.08}}>{title}<span style={{color:C.flash}}>cited answer.</span></div>
      <div style={{fontSize:31,color:"#c8c9dd",marginTop:14}}>Search across recordings, documents, images and live feeds in one place.</div>
    </div>
    <svg width="1920" height="1080" style={{position:"absolute",inset:0}} aria-hidden="true">
      {sources.map(({label},i)=>{
        const startY=firstRow+i*spacing+rowHeight/2;
        const d=`M ${join} ${startY} C ${join+106} ${startY}, ${end-62} ${centerY}, ${end} ${centerY} L ${centerX} ${centerY}`;
        return <g key={label} opacity={easeIn(frame,2+i)}>
          <path d={d} fill="none" stroke="#7375ad" strokeWidth="2.5"/>
          <path d={d} pathLength="1" fill="none" stroke="#c2b8ff" strokeWidth="4" strokeLinecap="round"
            strokeDasharray="0.085 0.915" strokeDashoffset={0.085-pulse} opacity={.72}/>
        </g>;
      })}
      <path d={`M ${centerX+engineWidth} ${centerY} H ${resultX-16}`} fill="none" stroke={C.flash} opacity=".65" strokeWidth="3"/>
      <circle cx={centerX+engineWidth+(resultX-16-centerX-engineWidth)*pulse} cy={centerY} r={5} fill={C.flash} />
      <path d={`M ${resultX-26} ${centerY-7} L ${resultX-16} ${centerY} L ${resultX-26} ${centerY+7}`} fill="none" stroke={C.flash} strokeWidth="3"/>
    </svg>
    {sources.map((s,i)=>{
      const p=easeIn(frame,i*2);
      return <div key={s.label} style={{...panel,position:"absolute",left:sourceX,top:firstRow+i*spacing,width:sourceWidth,height:rowHeight,boxSizing:"border-box",padding:8,display:"flex",alignItems:"center",gap:21,opacity:p,transform:`translateX(${(p-1)*14}px)`}}>
        <div style={{width:120,height:"100%",borderRadius:11,overflow:"hidden",background:s.type==="page"?"#f5f3ef":"#15142a",display:"flex",alignItems:"center",justifyContent:"center"}}>
          {s.type==="video" ? <OffthreadVideo muted src={asset(s.file)} style={{height:"100%",width:"100%",objectFit:"contain"}}/> :
            <Img src={asset(s.file)} style={{width:"100%",height:"100%",objectFit:s.type==="image"?"cover":"contain"}}/>}
        </div>
        <span style={{fontSize:36,fontWeight:550,letterSpacing:-1}}>{s.label}</span>
      </div>;
    })}
    <div style={{...panel,position:"absolute",left:centerX,top:centerY-120,width:engineWidth,height:240,boxSizing:"border-box",display:"flex",flexDirection:"column",justifyContent:"center",padding:"28px 38px",borderColor:"#7869ad",background:"linear-gradient(145deg,#2c2947,#1d1c30)",opacity:easeIn(frame,3)}}>
      <div style={{display:"flex",alignItems:"center",gap:13,color:"#c3bafa",fontSize:24,fontWeight:600}}>
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="6.7"/><path d="m16 16 5 5" strokeLinecap="round"/>
        </svg>
        Search MomentSearch
      </div>
      <div style={{fontSize:39,letterSpacing:-1.2,lineHeight:1.13,marginTop:19,fontWeight:550}}>{liveAlert ? "When was someone holding a phone at the desk?" : "Show me when a cup was beside the drawings."}</div>
    </div>
    <div style={{...panel,position:"absolute",left:resultX,top:312,width:472,borderColor:"#b49155",overflow:"hidden",opacity:easeIn(frame,7,12)}}>
      <div style={{padding:"19px 25px",fontSize:24,letterSpacing:0.2,color:C.flash,fontWeight:600}}>Cited answer</div>
      <Img src={asset(liveAlert ? "camera-1-phone-at-desk.jpg" : "workshop-frame.jpg")} style={{width:"100%",height:liveAlert ? 300 : 224,objectFit:"cover",objectPosition:liveAlert ? "50% 40%" : "center",display:"block"}}/>
      <div style={{padding:"21px 25px 24px"}}>
        <div style={{fontSize:35,letterSpacing:-1.2,lineHeight:1.12,fontWeight:600}}>{liveAlert ? "Phone use at the desk." : <>A cup sits beside<br/>the drawings.</>}</div>
        <div style={{fontFamily:mono,fontSize:21,color:"#d2d1e4",display:"flex",gap:14,alignItems:"baseline",marginTop:18}}>
          {liveAlert ? <><span>Camera 1 ·</span><span style={{color:C.flash}}>6:11:56 PM alert</span></> : <><span style={{color:C.flash}}>00:05</span><span>Workshop camera</span></>}
        </div>
      </div>
    </div>
  </AbsoluteFill>;
}

export const OPENING_FRAMES = 18*FPS;

/** Same wall and keycap entrance as the original film, followed by a source-to-answer diagram. */
export function RestoredOpening({liveAlert = false}: OpeningProps = {}) {
  const graphStart=12.3*FPS;
  const titleStart=HOOK_FRAMES-15;
  const dissolve=9;
  return <AbsoluteFill style={{background:C.night}}>
    <TransitionSeries>
      <TransitionSeries.Sequence durationInFrames={HOOK_FRAMES}><Hook/></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={zoomFade()} timing={linearTiming({durationInFrames:15})}/>
      <TransitionSeries.Sequence durationInFrames={graphStart-titleStart+dissolve}><Title allSources/></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={linearTiming({durationInFrames:dissolve})}/>
      <TransitionSeries.Sequence durationInFrames={OPENING_FRAMES-graphStart+12}><Graph liveAlert={liveAlert}/></TransitionSeries.Sequence>
    </TransitionSeries>
    <Countdown until={OPENING_FRAMES}/>
  </AbsoluteFill>;
}
