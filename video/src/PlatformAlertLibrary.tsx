import React from "react";
import {AbsoluteFill, Img, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame} from "remotion";
import {PitchCaption, PitchConsole} from "./CameraToClip";
import {Backdrop} from "./components/Backdrop";
import {CameraPitchClosing} from "./scenes/CameraPitchFrames";
import {C, FPS, sans} from "./theme";
import edit from "../audio/platform-alert-library.json";
import editorEnding from "../audio/platform-editor-ending.json";

const frames = (seconds:number) => Math.round(seconds * FPS);
const closeAt = 116;
const file = (clip:string) => "clips/film-" + clip + ".mp4";
const latestFirst = [...edit.captions].reverse();
const endingLatestFirst = [...editorEnding.captions].reverse();

function SourcePair({dance}: {dance:boolean}) {
  const sources = [
    {title:"Live camera",detail:"Review Studio · Phone-use alert",clip:"platform-phone-source",from:5,delay:0},
    dance
      ? {title:"Media library",detail:"OTTplay · Jimikki Kammal · 2:13",clip:"platform-dance-source",from:0,delay:0}
      : {title:"Existing library",detail:"Review Studio · Xiaomi 18 Fold · 0:16",clip:"platform-archive-source",from:0,delay:4.3}
  ];
  return <AbsoluteFill style={{fontFamily:sans}}>
    <Backdrop/>
    <div style={{position:"absolute",left:112,right:112,top:154,bottom:233,display:"flex",alignItems:"center",gap:30}}>
      {sources.map(({title,detail,clip,from,delay})=><div key={clip} style={{flex:1,minWidth:0,
        background:"white",borderRadius:18,boxShadow:"0 14px 34px -17px #29233755",padding:12}}>
        <div style={{position:"relative",aspectRatio:"16/9",borderRadius:9,overflow:"hidden",background:C.night}}>
          {delay>0 && <Img src={staticFile("clips/platform-archive-first.jpg")} style={{width:"100%",height:"100%",objectFit:"contain"}}/>}
          <Sequence from={frames(delay)}><OffthreadVideo muted trimBefore={frames(from)} src={staticFile(file(clip))} style={{width:"100%",height:"100%",objectFit:"contain"}}/></Sequence>
        </div>
        <div style={{padding:"17px 18px 20px",color:C.ink}}>
          <div style={{fontSize:40,fontWeight:600,letterSpacing:-1.4}}>{title}</div>
          <div style={{fontSize:25,color:C.ink2,marginTop:5}}>{detail}</div>
        </div>
      </div>)}
    </div>
  </AbsoluteFill>;
}

function SelectedTake() {
  return <AbsoluteFill style={{background:"black",color:"white",fontFamily:sans}}>
    <OffthreadVideo muted src={staticFile(file("platform-dance-source"))} style={{width:"100%",height:"100%",objectFit:"contain"}}/>
    <div style={{position:"absolute",bottom:30,left:84,right:84,display:"flex",justifyContent:"space-between",fontSize:30,fontWeight:550}}>
      <span>Jimikki Kammal · Velipadinte Pusthakam</span><span>2:13–2:18</span>
    </div>
  </AbsoluteFill>;
}

export function PlatformAlertLibrary({revisedEnding=false}: {revisedEnding?:boolean}) {
  const frame=useCurrentFrame();
  const cards=revisedEnding ? endingLatestFirst : latestFirst;
  const shots=revisedEnding ? editorEnding.shots : edit.shots;
  const current=cards.find(c=>frame>=frames(c.at));
  const seconds=frame/FPS;
  return <AbsoluteFill style={{background:C.night}}>
    <Sequence durationInFrames={frames(revisedEnding ? 51 : 9.2)}>
      <OffthreadVideo muted src={staticFile(revisedEnding ? "clips/locked-first-archive-result.mp4" : "clips/locked-multimodal-opening.mp4")} style={{width:"100%",height:"100%"}}/>
    </Sequence>
    {shots.map((shot,index)=>{
      const end=shots[index+1]?.at ?? closeAt;
      return <Sequence key={shot.at} from={frames(shot.at)} durationInFrames={frames(end)-frames(shot.at)}>
        {shot.clip==="selected-take" ? <SelectedTake/> : shot.clip.startsWith("compare")
          ? <SourcePair dance={shot.clip==="compare-end"}/>
          : <PitchConsole shot={shot} file={file(shot.clip)}/>}
      </Sequence>;
    })}
    {current && seconds<(revisedEnding ? 111 : closeAt) && <PitchCaption title={current.title} sub={current.sub} label={current.label}
      reveal={interpolate(frame,[frames(current.at),frames(current.at)+4],[0,1],{extrapolateLeft:"clamp",extrapolateRight:"clamp"})}/>}
    <Sequence from={frames(closeAt)} durationInFrames={frames(120-closeAt)}><CameraPitchClosing library/></Sequence>
    <AbsoluteFill style={{background:C.night,opacity:interpolate(frame,[3590,3599],[0,1],{extrapolateLeft:"clamp",extrapolateRight:"clamp"})}}/>
  </AbsoluteFill>;
}
