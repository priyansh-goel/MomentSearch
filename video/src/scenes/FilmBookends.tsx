import React from "react";
import { AbsoluteFill, Img, OffthreadVideo, interpolate, staticFile, useCurrentFrame } from "remotion";
import { NightBackdrop } from "../components/Backdrop";
import { Wordmark } from "../components/Wordmark";
import { C, mono, sans } from "../theme";

function reveal(frame: number, from: number, to: number) {
  return interpolate(frame, [from, to], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
}

const filmAsset = (name: string) => staticFile("clips/film/" + name);
const panel = {position:"absolute",overflow:"hidden",borderRadius:15,background:"#1a1d32",border:"1px solid #ffffff28"} as const;
const label = {fontFamily:mono,fontSize:22,color:"#e4e4f4"} as const;

export function PlatformOpening() {
  const frame = useCurrentFrame();
  return <AbsoluteFill style={{ background: C.night, color: "white", fontFamily: sans }}>
    <NightBackdrop/>
    <div style={{ position:"absolute",left:106,top:66 }}><Wordmark dark size={46}/></div>
    <div style={{ position:"absolute",left:102,top:157,fontSize:84,lineHeight:1.04,letterSpacing:-4,fontWeight:650 }}>
      An intelligence platform for <span style={{color:C.flash}}>multimodal data.</span>
    </div>
    <div style={{position:"absolute",left:108,top:270,fontSize:34,color:"#c5c9df",opacity:reveal(frame,8,32)}}>
      Search video, audio, images, text and live feeds. Follow an answer back to its source.
    </div>
    <div style={{...panel,left:108,top:392,width:670,height:532}}>
      <OffthreadVideo muted playbackRate={.56} src={filmAsset("dance.mp4")} style={{width:"100%",height:441,objectFit:"cover"}}/>
      <div style={{...label,padding:"20px 25px"}}>Video · RRR · 01:47</div>
    </div>
    <div style={{...panel,left:797,top:392,width:540,height:234}}>
      <div style={{...label,margin:"21px 25px"}}>Audio · Founder pitch</div>
      <Img src={filmAsset("pitch-wave.png")} style={{width:490,height:130,marginLeft:25}}/>
      <div style={{position:"absolute",top:77,bottom:30,left:25+Math.min(frame/260,1)*490,width:3,background:C.flash}}/>
    </div>
    <div style={{...panel,left:797,top:645,width:540,height:279}}>
      <div style={{...label,margin:"22px 25px",color:C.flash}}>Text · FIGS · Page 6</div>
      <div style={{fontSize:32,lineHeight:1.22,letterSpacing:-.6,margin:"25px 25px"}}>“We are a founder-led, direct-to-consumer healthcare apparel and lifestyle brand”</div>
    </div>
    <div style={{...panel,left:1357,top:392,width:455,height:234}}>
      <Img src={filmAsset("hyatt-twin.jpg")} style={{width:"100%",height:"100%",objectFit:"cover"}}/>
      <div style={{...label,position:"absolute",bottom:0,left:0,right:0,padding:"26px 20px 14px",background:"linear-gradient(transparent,#070910dd)"}}>Image · Hotel photograph</div>
    </div>
    <div style={{...panel,left:1357,top:645,width:455,height:279}}>
      <OffthreadVideo muted playbackRate={.95} src={filmAsset("camera-feed.mp4")} style={{width:"100%",height:"100%",objectFit:"contain"}}/>
      <div style={{...label,position:"absolute",bottom:0,left:0,right:0,padding:"26px 20px 14px",background:"linear-gradient(transparent,#070910dd)"}}>Live feed · Sample camera</div>
    </div>
  </AbsoluteFill>;
}

export function PlatformOverview() {
  const frame=useCurrentFrame();
  const actions=[
    ["Index", "Index speech and frames by time, and documents by page."],
    ["Search", "Find relevant passages, scenes and observations."],
    ["Review", "Inspect a source page or replay the cited moment."],
  ];
  return <AbsoluteFill style={{fontFamily:sans,color:"white"}}><NightBackdrop/>
    <div style={{position:"absolute",left:110,top:95}}><Wordmark dark size={48}/></div>
    <div style={{position:"absolute",left:106,top:252,fontSize:82,lineHeight:1.05,fontWeight:600,letterSpacing:-3.5}}>
      Different sources. <span style={{color:C.flash}}>One question.</span>
    </div>
    <div style={{position:"absolute",left:110,right:110,top:518,display:"flex",gap:48}}>
      {actions.map(([action,detail],i)=><div key={action} style={{flex:1,opacity:reveal(frame,i*18,i*18+18),borderTop:"2px solid #ffffff30",paddingTop:28}}>
        <div style={{fontSize:54,fontWeight:600,letterSpacing:-2}}>{action}</div><div style={{marginTop:20,fontSize:33,lineHeight:1.27,color:"#c3c6dc"}}>{detail}</div>
      </div>)}
    </div>
  </AbsoluteFill>;
}

export function LocalEngine() {
  return <AbsoluteFill style={{fontFamily:sans,color:"white"}}><NightBackdrop/>
    <div style={{position:"absolute",left:115,top:145}}><Wordmark size={48} dark/></div>
    <div style={{position:"absolute",left:110,top:338,fontSize:86,fontWeight:600,letterSpacing:-4,lineHeight:1.08}}>
      The intelligence engine runs<br/>on <span style={{color:C.flash}}>one MacBook.</span>
    </div>
    <div style={{position:"absolute",left:115,right:115,top:666,fontSize:32,color:"#c5c9df",lineHeight:1.4}}>
      Local transcription, page indexing, visual analysis and retrieval.<br/>Stripe meters usage and applies billing credits.
    </div>
  </AbsoluteFill>;
}

export function PlatformClose() {
  const f=useCurrentFrame();
  return <AbsoluteFill style={{fontFamily:sans,color:"white",background:C.night,alignItems:"center",justifyContent:"center"}}>
    <NightBackdrop/>
    <div style={{position:"relative",textAlign:"center"}}>
      <Wordmark dark size={92} p={reveal(f,0,20)}/>
      <div style={{fontSize:62,letterSpacing:-2.2,fontWeight:600,marginTop:60,opacity:reveal(f,9,32)}}>Ask across your data. <span style={{color:C.flash}}>Open the evidence.</span></div>
    </div>
    <div style={{position:"absolute",bottom:105,fontFamily:mono,fontSize:25,color:"#b8bcd3"}}>Stripe Hackathon</div>
  </AbsoluteFill>;
}
