import React from "react";
import {AbsoluteFill, Img, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame} from "remotion";
import {TransitionSeries, linearTiming} from "@remotion/transitions";
import {fade} from "@remotion/transitions/fade";
import {Wordmark} from "./components/Wordmark";
import {Backdrop} from "./components/Backdrop";
import {Rich} from "./components/Caption";
import {CameraPitchOpening, CameraPitchClosing} from "./scenes/CameraPitchFrames";
import {JuryIntro, platformTitleFrames} from "./scenes/JuryIntro";
import pitchCaptions from "../audio/camera-to-clip-pitch-captions.json";
import {C, FPS, sans} from "./theme";
import edit from "../audio/camera-to-clip.json";

export const cameraToClipFrames = 120 * FPS;
const frames = (s: number) => Math.round(s * FPS);
const matte = "#111520";
const gold = "#FFD28C";
const originalIntroEnd = 9.2;
const studioAlert = {
  title: "The studio manager gets *a drink alert.*",
  sub: "The team wants drinks kept away from the drawings.",
};

function SourceWall() {
  const frame = useCurrentFrame();
  return <AbsoluteFill style={{overflow:"hidden",background:matte}}>
    {[0,1,2,3,4].map(row =>
      <div key={row} style={{position:"absolute",top:-98+row*271,left:-180-(row%2)*186,
        display:"flex",gap:14,transform:`translateX(${(row%2===0?1:-1)*frame*0.33}px)`}}>
        {Array.from({length:7},(_,i)=><Img key={i} src={staticFile(`camera-to-clip/feed-${(row*3+i)%8}.jpg`)}
          style={{width:460,height:257,objectFit:"cover",borderRadius:5}}/>)}
      </div>)}
    <AbsoluteFill style={{background:"linear-gradient(90deg,rgba(11,14,22,.97) 0%,rgba(11,14,22,.9) 34%,rgba(11,14,22,.67) 68%,rgba(11,14,22,.51) 100%)"}}/>
  </AbsoluteFill>;
}

function Opening() {
  return <AbsoluteFill style={{fontFamily:sans,color:"white"}}>
    <SourceWall/>
    <div style={{position:"absolute",top:152,left:137}}><Wordmark size={51} dark/></div>
    <div style={{position:"absolute",top:333,left:128,fontSize:100,lineHeight:1.06,letterSpacing:-4.4,fontWeight:600}}>
      The moment you need<br/>is in there somewhere.
    </div>
    <div style={{position:"absolute",top:655,left:136,fontSize:47,letterSpacing:-1.4,fontWeight:500,color:gold}}>
      Live alerts and video search for site operations teams.
    </div>
  </AbsoluteFill>;
}

function EndCard() {
  return <AbsoluteFill style={{fontFamily:sans,color:"white"}}>
    <SourceWall/>
    <div style={{position:"absolute",top:220,left:137}}><Wordmark size={70} dark/></div>
    <div style={{position:"absolute",top:397,left:129,fontSize:94,lineHeight:1.09,letterSpacing:-4.5,fontWeight:600}}>
      Catch it live.<br/><span style={{color:gold}}>Find the exact clip later.</span>
    </div>
  </AbsoluteFill>;
}

type Shot = typeof edit.shots[number];
export function PitchConsole({shot,file}: {shot:Pick<Shot,"clip"|"from"|"rate">; file?:string}) {
  return <AbsoluteFill>
    <Backdrop/>
    <div style={{position:"absolute",left:136,top:9,width:1648,height:934,
      boxSizing:"border-box",background:"white",padding:8,borderRadius:18,
      boxShadow:"0 1px 1px #2923371c, 0 16px 40px -15px #28213770, 0 0 0 1px #30294b11"}}>
      <OffthreadVideo src={staticFile(file ?? "clips/film-zero-"+shot.clip+".mp4")} muted
        trimBefore={frames(shot.from)} playbackRate={shot.rate}
        style={{display:"block",width:"100%",height:"100%",objectFit:"contain"}}/>
    </div>
  </AbsoluteFill>;
}

function ConsoleView({shot}: {shot:Shot}) {
  // Always fit the entire recorded viewport. The surrounding matte carries every caption.
  return <AbsoluteFill style={{background:matte}}>
    <OffthreadVideo src={staticFile("clips/film-zero-"+shot.clip+".mp4")} muted
      trimBefore={frames(shot.from)} playbackRate={shot.rate}
      style={{position:"absolute",left:120,top:11,width:1680,height:945,objectFit:"contain",background:"#0a0d12"}}/>
  </AbsoluteFill>;
}

export function PitchCaption({title,sub,label,reveal}: {title:string; sub?:string; label:string; reveal:number}) {
  return <div style={{position:"absolute",left:144,right:120,top:952,fontFamily:sans,
    color:C.ink,opacity:reveal,transform:`translateY(${(1-reveal)*5}px)`}}>
    <div style={{display:"flex",alignItems:"center",gap:10,fontSize:21,lineHeight:"25px",fontWeight:600,color:C.accent}}>
      <span style={{width:8,height:8,borderRadius:"50%",background:C.accent}}/>{label}
    </div>
    <div style={{marginTop:5,fontSize:47,lineHeight:"52px",letterSpacing:-1.55,fontWeight:600}}>
      <Rich text={title}/>
    </div>
    {sub && <div style={{marginTop:2,fontSize:27,lineHeight:"32px",color:C.ink2}}>{sub}</div>}
  </div>;
}

function Captions({pitch, archivedIntro}: {pitch:boolean; archivedIntro:boolean}) {
  const t = useCurrentFrame()/FPS;
  const cue = edit.captions.find(c=>t>=c.start && t<c.end);
  if(!cue || t<(archivedIntro ? originalIntroEnd : edit.shots[0].start) || t>=edit.close) return null;
  if(pitch) {
    const firstAlert=archivedIntro && t<edit.shots[2].start;
    const line=firstAlert ? studioAlert : pitchCaptions.find(c=>c.start===cue.start);
    if(!line) return null;
    const start=firstAlert ? originalIntroEnd : cue.start;
    const reveal=interpolate(t,[start,start+.19],[0,1],{extrapolateLeft:"clamp",extrapolateRight:"clamp"});
    return <PitchCaption {...line} label={cue.label} reveal={reveal}/>;
  }
  return <div style={{position:"absolute",left:55,right:55,top:966,bottom:0,color:"white",
    fontFamily:sans,textAlign:"center",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"flex-start",gap:7}}>
    <div style={{fontSize:22,lineHeight:"26px",fontWeight:500,color:gold,letterSpacing:0.1}}>{cue.label}</div>
    <div style={{fontSize:42,lineHeight:"48px",fontWeight:550,letterSpacing:-1.0}}>{cue.text}</div>
  </div>;
}

function ArchiveOpening({libraryTitle}: {libraryTitle:boolean}) {
  const frame=useCurrentFrame();
  if(libraryTitle && frame>=platformTitleFrames.start && frame<platformTitleFrames.end) {
    return <JuryIntro libraryTitle/>;
  }
  return <OffthreadVideo muted src={staticFile("clips/archive-three-slide-intro.mp4")} style={{width:"100%",height:"100%",objectFit:"contain"}}/>;
}

export function CameraToClip({pitch=false, archivedIntro=false, libraryTitle=false}: {pitch?:boolean; archivedIntro?:boolean; libraryTitle?:boolean}) {
  const frame=useCurrentFrame();
  const shots=archivedIntro
    ? [{...edit.shots[1],start:originalIntroEnd,from:0.36}, ...edit.shots.slice(2)]
    : edit.shots;
  const intro=archivedIntro
    ? <ArchiveOpening libraryTitle={libraryTitle}/>
    : pitch ? <CameraPitchOpening/> : <Opening/>;
  const scenes=[
    {start:0,view:intro},
    ...shots.map(shot=>({start:shot.start,view:pitch?<PitchConsole shot={shot}/>:<ConsoleView shot={shot}/> })),
    {start:edit.close,view:pitch?<CameraPitchClosing/>:<EndCard/>},
  ];
  return <AbsoluteFill style={{background:matte}}>
    <TransitionSeries>
      {scenes.flatMap((scene,i)=>{
        const isLast=i===scenes.length-1;
        const length=frames(scenes[i+1]?.start??120)-frames(scene.start)+(isLast?0:5);
        return [
          i>0 && <TransitionSeries.Transition key={"t"+i} presentation={fade()} timing={linearTiming({durationInFrames:5})}/>,
          <TransitionSeries.Sequence key={"s"+i} durationInFrames={length}>{scene.view}</TransitionSeries.Sequence>,
        ];
      })}
    </TransitionSeries>
    <Captions pitch={pitch} archivedIntro={archivedIntro}/>
    <AbsoluteFill style={{background:matte,pointerEvents:"none",opacity:interpolate(frame,
      [cameraToClipFrames-10,cameraToClipFrames-1],[0,1],{extrapolateLeft:"clamp",extrapolateRight:"clamp"})}}/>
  </AbsoluteFill>;
}
