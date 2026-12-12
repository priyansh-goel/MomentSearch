import React from "react";
import {AbsoluteFill, Img, OffthreadVideo, interpolate, staticFile, useCurrentFrame} from "remotion";
import shots from "../audio/video-intelligence-scenes.json";
import {RecordedFilm, type FilmScene} from "./RecordedFilm";
import {Backdrop, NightBackdrop} from "./components/Backdrop";
import {Wordmark} from "./components/Wordmark";
import {MomentWall} from "./scenes/FactoryStoryIntro";
import {C, FPS, sans} from "./theme";

export const intelligenceFrames = 120 * FPS;

// The rule panel and feed were recorded at the same time in two views of Camera 1.
function CameraView({clip, window, width}: {clip: string; window: [number, number, number, number]; width: number}) {
  const [left, top, w, h] = window;
  const scale = width / w;
  return <div style={{position: "relative", width, height: h * scale, overflow: "hidden", borderRadius: 15}}>
    <OffthreadVideo muted src={staticFile("clips/film-jury-alertnow-" + clip + ".mp4")} style={{
      position: "absolute", width: 2880 * scale, height: 1620 * scale,
      maxWidth: "none", left: -left * scale, top: -top * scale,
    }}/>
  </div>;
}

function CameraAndRule() {
  return <AbsoluteFill style={{fontFamily: sans, color: C.ink}}>
    <Backdrop/>
    <div style={{position:"absolute", left:142, top:68}}><Wordmark size={41}/></div>
    <div style={{position:"absolute", right:148, top:80, color:C.ink2, fontSize:26}}>Camera 1 · Live sample feed</div>
    <div style={{position:"absolute", left:124, right:124, top:166, background:"white",
      borderRadius:24, border:"1px solid #dadce5", boxShadow:"0 18px 60px #20233b22",
      height:660, padding:"30px 27px", display:"flex", alignItems:"center", justifyContent:"space-between",
      boxSizing:"border-box"}}>
      <CameraView clip="signal" window={[520,345,1556,910]} width={1046}/>
      <CameraView clip="rule" window={[2095,817,769,755]} width={520}/>
    </div>
    <div style={{position:"absolute",left:145,top:879,fontSize:54,lineHeight:1.08,letterSpacing:-2.1,fontWeight:600}}>
      Watch for <span style={{color:C.accent}}>a phone at this desk.</span>
    </div>
  </AbsoluteFill>;
}

const sources = [
  ["Live cameras","camera-1-phone-at-desk.jpg"],["Video","memory-0-1.jpg"],["Audio","pitch-wave.png"],
  ["Images","hyatt-twin.jpg"],["Text","manpacks-page-4.jpg"],
];

function IntelligenceTitle() {
  const frame = useCurrentFrame();
  const pathLength = interpolate(frame,[3,26],[0,1],{extrapolateLeft:"clamp",extrapolateRight:"clamp"});
  return <AbsoluteFill style={{fontFamily:sans,color:"white",background:C.night}}>
    <NightBackdrop glow={.75}/>
    <div style={{position:"absolute",left:132,top:125}}><Wordmark size={52} dark/></div>
    <div style={{position:"absolute",left:128,top:295,fontWeight:600,fontSize:98,lineHeight:1.03,letterSpacing:-4.3}}>
      The video<br/>understanding<br/>platform.
    </div>
    <div style={{position:"absolute",left:133,top:694,color:C.flash,fontSize:42,lineHeight:1.22,letterSpacing:-1.2}}>
      Watch live. Search the recording.
    </div>
    <svg width="1920" height="1080" style={{position:"absolute",inset:0}} aria-hidden="true">
      {sources.map(([label],i)=><path key={label} d={`M 1364 ${272+i*104} C 1445 ${272+i*104} 1455 480 1548 480`}
        fill="none" stroke={i===0?C.flash:"#85849d"} strokeWidth={i===0?3.5:2}
        pathLength="1" strokeDasharray="1" strokeDashoffset={1-pathLength}/>)}
      <circle cx="1548" cy="480" r="6" fill={C.flash}/>
    </svg>
    {sources.map(([label,file],i)=><div key={label} style={{
      position:"absolute",left:1008,top:234+i*104,width:357,height:76,
      display:"flex",alignItems:"center",gap:20,boxSizing:"border-box",padding:"7px 12px",
      border:"1px solid "+(i===0?"#a78959":"#49495f"),borderRadius:13,background:i===0?"#302a26":"#202131",
      color:i===0?C.flash:"#eeeef4",fontSize:33,fontWeight:500,
    }}><Img src={staticFile("clips/film/"+file)} style={{width:86,height:60,objectFit:"cover",borderRadius:6}}/>{label}</div>)}
    <div style={{position:"absolute",left:1573,top:436,lineHeight:1.18,fontSize:34,fontWeight:600,letterSpacing:-.6}}>
      Searchable<br/>moments
    </div>
  </AbsoluteFill>;
}

function Closing() {
  return <AbsoluteFill style={{fontFamily:sans,color:"white",textAlign:"center"}}>
    <MomentWall showLine={false}/>
    <AbsoluteFill style={{display:"flex",alignItems:"center",justifyContent:"center",gap:34}}>
      <Wordmark size={66} dark/>
      <div style={{fontSize:84,fontWeight:600,letterSpacing:-4.1,lineHeight:1.08}}>
        Know when to look.<br/><span style={{color:C.flash}}>Find it again.</span>
      </div>
    </AbsoluteFill>
  </AbsoluteFill>;
}

const scenes: FilmScene[] = [
  {start:0,content:<MomentWall/>},
  {start:2.1,content:<CameraAndRule/>},
  {start:13.5,content:<IntelligenceTitle/>},
  ...shots.map(({start,...content})=>({start,content})),
  {start:115,content:<Closing/>},
].sort((a,b)=>a.start-b.start);

export function VideoIntelligence() {
  const frame = useCurrentFrame();
  const fade=interpolate(frame,[intelligenceFrames-12,intelligenceFrames-1],[0,1],{extrapolateLeft:"clamp",extrapolateRight:"clamp"});
  return <AbsoluteFill>
    <RecordedFilm scenes={scenes} steady endSeconds={120}/>
    {fade>0 && <AbsoluteFill style={{background:C.night,opacity:fade}}/>}
  </AbsoluteFill>;
}
