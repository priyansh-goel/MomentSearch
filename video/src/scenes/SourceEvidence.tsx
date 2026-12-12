import React from "react";
import { AbsoluteFill, Audio, Img, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import { NightBackdrop } from "../components/Backdrop";
import { Wordmark } from "../components/Wordmark";
import { C, mono, sans } from "../theme";
import speech from "../../public/clips/film/speech.json";

const asset = (name: string) => staticFile("clips/film/"+name);

export function SpokenEvidence() {
  const f=useCurrentFrame();
  const cursor=interpolate(f,[48,103],[0,100],{extrapolateLeft:"clamp",extrapolateRight:"clamp"});
  return <AbsoluteFill style={{fontFamily:sans,color:"white"}}>
    <NightBackdrop/>
    <div style={{position:"absolute",left:110,top:84}}><Wordmark dark size={40}/></div>
    <div style={{position:"absolute",left:110,top:219,color:C.flash,fontFamily:mono,fontSize:24}}>Audio evidence · {speech.time}</div>
    <div style={{position:"absolute",left:105,top:290,maxWidth:1640,fontSize:76,fontWeight:600,letterSpacing:-3,lineHeight:1.1}}>“{speech.quote}”</div>
    <div style={{position:"absolute",left:110,right:110,top:562,height:240,background:"#171a30",borderRadius:14,overflow:"hidden"}}>
      <Img src={asset("speech-wave.png")} style={{width:"100%",height:"100%",objectFit:"fill"}}/>
      <div style={{position:"absolute",left:cursor+"%",top:0,bottom:0,width:5,background:C.flash}}/>
    </div>
    <div style={{position:"absolute",left:110,top:841,fontSize:31,color:"#c5c9df"}}>{speech.title}</div>
    <Sequence from={48}><Audio src={asset("speech.wav")} volume={.82}/></Sequence>
  </AbsoluteFill>;
}

export function ImageEvidence() {
  return <AbsoluteFill style={{fontFamily:sans,color:"white"}}>
    <NightBackdrop/>
    <div style={{position:"absolute",left:110,top:84}}><Wordmark dark size={40}/></div>
    <div style={{position:"absolute",left:110,top:314,color:C.flash,fontFamily:mono,fontSize:23}}>Image evidence · Hotel library</div>
    <div style={{position:"absolute",left:106,top:393,fontSize:77,fontWeight:600,letterSpacing:-3,lineHeight:1.05}}>Twin beds.</div>
    <div style={{position:"absolute",left:110,top:516,width:460,fontSize:34,lineHeight:1.32,color:"#c5c9df"}}>The original room photograph shows a nightstand between the beds.</div>
    <Img src={asset("hyatt-twin.jpg")} style={{position:"absolute",left:660,right:95,top:232,width:1165,height:656,objectFit:"contain",borderRadius:14}}/>
  </AbsoluteFill>;
}

export function DocumentEvidence() {
  return <AbsoluteFill style={{fontFamily:sans,color:"white"}}>
    <NightBackdrop/>
    <div style={{position:"absolute",left:110,top:84}}><Wordmark dark size={40}/></div>
    <div style={{position:"absolute",left:110,top:282,color:C.flash,fontFamily:mono,fontSize:23}}>Document evidence · Page 4</div>
    <div style={{position:"absolute",left:105,top:358,width:530,fontSize:68,fontWeight:600,letterSpacing:-3,lineHeight:1.06}}>A three-month purchase cycle.</div>
    <div style={{position:"absolute",left:110,top:555,width:470,fontSize:32,lineHeight:1.31,color:"#c5c9df"}}>The Manpacks deck describes its opt-out subscription model on this slide.</div>
    <Img src={asset("manpacks-page-4.jpg")} style={{position:"absolute",left:665,top:212,width:1150,height:665,objectFit:"contain",borderRadius:14}}/>
  </AbsoluteFill>;
}
