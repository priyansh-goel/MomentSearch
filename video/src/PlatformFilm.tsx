import React from "react";
import { AbsoluteFill, Audio, Easing, Img, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { Backdrop, NightBackdrop } from "./components/Backdrop";
import { Rich, StripeChip } from "./components/Caption";
import { Wordmark } from "./components/Wordmark";
import { LocalEngine, PlatformClose, PlatformOpening, PlatformOverview } from "./scenes/FilmBookends";
import { DocumentEvidence, ImageEvidence, SpokenEvidence } from "./scenes/SourceEvidence";
import { SearchCost } from "./scenes/SearchCost";
import { VisualIndex } from "./scenes/VisualIndex";
import { Pipeline } from "./scenes/Pipeline";
import { C, FPS, mono, sans } from "./theme";

const ramp = (frame:number, from:number, to:number) => interpolate(frame,[from,to],[0,1],{extrapolateLeft:"clamp",extrapolateRight:"clamp",easing:Easing.out(Easing.cubic)});
const Sfx = ({name,at=0,volume=.42}:{name:string;at?:number;volume?:number}) => <Sequence from={at} layout="none"><Audio src={staticFile("audio/sfx_"+name+".wav")} volume={volume}/></Sequence>;

type ShotProps = {clip:string; chapter:string; headline:string; detail:string; zoom?:number; origin?:string; tag?:string; sound?:string; cue?:number; rate?:number};
function Shot({clip,chapter,headline,detail,zoom=1,origin="center",tag,sound,cue,rate=1}:ShotProps){
  const frame=useCurrentFrame(), enter=ramp(frame,1,15);
  return <AbsoluteFill style={{fontFamily:sans}}>
    <Backdrop/>
    <div style={{position:"absolute",left:176,top:28,width:1568,height:882,overflow:"hidden",borderRadius:18,background:"white",boxShadow:"0 24px 72px -22px #20213b60,0 0 0 1px #191a3120"}}>
      <OffthreadVideo muted playbackRate={rate} src={staticFile("clips/film-"+clip+".mp4")} style={{width:"100%",height:"100%",transform:"scale("+zoom+")",transformOrigin:origin}}/>
    </div>
    <div style={{position:"absolute",left:176,top:934,opacity:enter,transform:"translateY("+((1-enter)*12)+"px)"}}>
      <div style={{fontSize:20,fontWeight:650,color:C.accent}}>{chapter}</div>
      <div style={{fontSize:44,letterSpacing:-1.7,lineHeight:1.15,fontWeight:650,color:C.ink,marginTop:7}}><Rich text={headline}/></div>
      <div style={{fontSize:25,color:C.ink2,marginTop:5}}>{detail}</div>
    </div>
    {tag&&<div style={{position:"absolute",right:176,top:969}}><StripeChip label={tag}/></div>}
    {sound&&<Sfx name={sound} at={cue}/>}
  </AbsoluteFill>;
}

function DanceEvidence(){
  const f=useCurrentFrame(), p=ramp(f,0,18);
  const time=107+Math.floor(f*.94/FPS);
  const stamp=String(Math.floor(time/60)).padStart(2,"0")+":"+String(time%60).padStart(2,"0");
  return <AbsoluteFill style={{fontFamily:sans,color:"white"}}>
    <NightBackdrop/>
    <div style={{position:"absolute",left:94,top:86}}><Wordmark size={38} dark/></div>
    <div style={{position:"absolute",left:94,top:330,width:520,opacity:p,transform:"translateY("+((1-p)*18)+"px)"}}>
      <div style={{color:C.flash,fontFamily:mono,fontSize:22}}>Video evidence · RRR</div>
      <div style={{fontSize:80,lineHeight:1.02,fontWeight:650,letterSpacing:-4,marginTop:28}}>Matching<br/>footwork.</div>
      <div style={{fontSize:32,lineHeight:1.35,color:"#c3c6dc",marginTop:25,maxWidth:465}}>Both dancers remain in the wide shot as they step in sync.</div>
    </div>
    <div style={{position:"absolute",left:642,right:76,top:150}}>
      <div style={{height:650,background:"#06070c",borderRadius:16,overflow:"hidden",boxShadow:"0 28px 90px #0008"}}>
        <OffthreadVideo muted playbackRate={.94} src={staticFile("clips/film/dance.mp4")} style={{width:"100%",height:"100%",objectFit:"contain"}}/>
      </div>
      <div style={{position:"relative",height:98,marginTop:20,overflow:"hidden",borderRadius:8}}>
        <Img src={staticFile("clips/film/dance.jpg")} style={{width:"100%",height:"100%",objectFit:"fill",opacity:.72}}/>
        <div style={{position:"absolute",top:0,bottom:0,left:(f*.94/(6*FPS)*100)+"%",width:4,background:C.flash,boxShadow:"0 0 14px #000"}}/>
      </div>
      <div style={{display:"flex",justifyContent:"space-between",fontFamily:mono,color:"#b8bcd3",fontSize:22,marginTop:16}}><span>Source playback</span><span style={{color:C.flash}}>{stamp}</span></div>
    </div>
    <Sfx name="chime" volume={.35}/>
  </AbsoluteFill>;
}

const cues: {start: number; node: React.ReactNode}[] = [
  {start:0, node:<PlatformOpening/>},
  {start:10, node:<PlatformOverview/>},
  {start:18, node:<Shot clip="ingest" chapter="Video index" headline="Bring recordings into *one searchable library.*" detail="Add a link or upload an MP4. The library shows duration, indexing status and segment count."/>},
  {start:25, node:<VisualIndex/>},
  {start:31, node:<Shot clip="ottplay-query" chapter="Scene search" headline="Describe the *action and framing.*" detail="“Find the wide shot where both dancers do the same footwork.”" zoom={1.12} origin="40% 30%" sound="type" cue={18}/>},
  {start:35, node:<Shot clip="ottplay-result" chapter="Scene search" headline="The match includes *a source citation.*" detail="Naatu Naatu · RRR · 01:47" zoom={1.15} origin="65% 64%" sound="click" cue={100}/>},
  {start:39, node:<Shot clip="apex-result" chapter="Scene search" headline="Search for *an object in context.*" detail="“Show me when a cup was beside the drawings.”" zoom={1.12} origin="65% 64%" sound="click" cue={100}/>},
  {start:43, node:<DanceEvidence/>},
  {start:49, node:<SpokenEvidence/>},
  {start:55, node:<ImageEvidence/>},
  {start:61, node:<Shot clip="save" chapter="Clip selection" headline="Keep the *exact time range.*" detail="Saved editorial cut · 01:47–01:50 · Publisher credit and source retained" zoom={1.12} origin="72% 80%" rate={.66} sound="success" cue={85}/>},
  {start:69, node:<Shot clip="doc" chapter="Answers across a collection" headline="Trace a research finding to *a source page.*" detail="The subscription-model finding cites the Manpacks pitch deck."/>},
  {start:75, node:<DocumentEvidence/>},
  {start:81, node:<Shot clip="handover" chapter="Review and handover" headline="A brief keeps *the supporting clips.*" detail="Each observation includes a source and a follow-up for the next shift." zoom={1.11} origin="55% 60%"/>},
  {start:87, node:<Shot clip="handover-play" chapter="Review and handover" headline="Scissors, or *a hand gripper?*" detail="The flag calls for verification. The cited desk footage lets the supervisor check." zoom={1.12} origin="72% 58%"/>},
  {start:92, node:<Shot clip="brief" chapter="Review and handover" headline="Save the brief *with its open checks.*" detail="The incoming shift can reopen the observations and inspect the same clips." sound="success" cue={83}/>},
  {start:96, node:<Shot clip="camera" chapter="Live monitoring" headline="Monitor a camera *while it records.*" detail="This sample workstation feed has a rule for phone use."/>},
  {start:104, node:<Shot clip="alerts" chapter="Live monitoring" headline="Review *what triggered the alert.*" detail="The log shows the rule, camera and time alongside the captured footage." zoom={1.1} origin="45% 60%"/>},
  {start:112, node:<Shot clip="meter" chapter="Live monitoring" headline="Each camera accrues *watched minutes.*" detail="The active session shows elapsed time and billed usage." tag="Meters" rate={.88}/>},
  {start:119, node:<Shot clip="receipt" chapter="Usage-based billing" headline="The answer has *an itemized receipt.*" detail="The workshop question lists two events, each with its own usage identifier." zoom={1.15} origin="55% 76%" tag="Meters"/>},
  {start:127, node:<SearchCost/>},
  {start:139, node:<Shot clip="stripe-ledger" chapter="Usage-based billing" headline="One retrieval posted at *$0.002.*" detail="The ledger ties this line item to the question about the workshop drawings." zoom={1.12} origin="50% 42%" tag="Meters" rate={.88} sound="click" cue={145}/>},
  {start:145, node:<Shot clip="stripe-event" chapter="Usage-based billing" headline="Trace the event *from ledger to Stripe.*" detail="The timeline records when the row was written and when the meter event was sent." zoom={1.15} origin="96% 32%" tag="Meter events"/>},
  {start:151, node:<Pipeline/>},
  {start:164, node:<Shot clip="stripe-billing" chapter="Usage-based billing" headline="Credits apply to *the upcoming invoice.*" detail="The preview shows metered usage, available credit and the amount due." tag="Billing credits" rate={.85}/>},
  {start:169, node:<LocalEngine/>},
  {start:174, node:<><PlatformClose/><Sfx name="chime" at={14}/></>},
];
const overlap = 9;
export const filmFrames = 180 * FPS;
const beats = cues.map(({start,node},i) => ({
  node,
  frames: i+1 < cues.length ? (cues[i+1].start-start)*FPS+overlap : filmFrames-start*FPS,
}));
export function PlatformFilm(){
 return <AbsoluteFill style={{background:C.night}}>
 <TransitionSeries>{beats.flatMap((b,i)=>[
 i>0?<TransitionSeries.Transition key={"cut"+i} presentation={fade()} timing={linearTiming({durationInFrames:overlap})}/>:null,
 <TransitionSeries.Sequence key={i} durationInFrames={b.frames}>{b.node}</TransitionSeries.Sequence>])}</TransitionSeries>
 <Audio src={staticFile("audio/platform-intelligence.wav")} volume={1}/>
 <Audio src={staticFile("audio/music.wav")} volume={f=>.16*ramp(f,0,20)*(1-ramp(f,filmFrames-62,filmFrames))}/>
 </AbsoluteFill>;
}
