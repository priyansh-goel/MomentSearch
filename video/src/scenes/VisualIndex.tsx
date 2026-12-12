import React from "react";
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from "remotion";
import { NightBackdrop } from "../components/Backdrop";
import { Wordmark } from "../components/Wordmark";
import { C, mono, sans } from "../theme";

export const VisualIndex = () => {
  const f=useCurrentFrame();
  const marker=interpolate(f,[10,112],[7,78],{extrapolateLeft:"clamp",extrapolateRight:"clamp"});
  return <AbsoluteFill style={{fontFamily:sans,color:"white"}}>
    <NightBackdrop/><div style={{position:"absolute",left:110,top:84}}><Wordmark dark size={40}/></div>
    <div style={{position:"absolute",left:105,top:200,fontSize:80,fontWeight:650,letterSpacing:-3}}>An index that remembers <span style={{color:C.flash}}>where.</span></div>
    <div style={{position:"absolute",left:111,top:317,fontSize:34,color:"#c8cbe0"}}>A timestamp identifies a spoken phrase or visual action. A page number identifies a passage.</div>
    <div style={{position:"absolute",left:111,top:466,width:810}}>
      <div style={{fontFamily:mono,fontSize:23,marginBottom:16}}>Recording · RRR</div>
      <div style={{position:"relative",height:264,overflow:"hidden",borderRadius:14}}>
        <Img src={staticFile("clips/film/dance.jpg")} style={{width:"100%",height:"100%",objectFit:"cover"}}/>
        <div style={{position:"absolute",left:marker+"%",top:0,height:"100%",width:5,background:C.flash}}/>
      </div>
      <div style={{marginTop:23,color:C.flash,fontSize:32}}>01:47 · Synchronized steps</div>
    </div>
    <div style={{position:"absolute",left:985,top:466,width:815}}>
      <div style={{fontFamily:mono,fontSize:23,marginBottom:16}}>Document · Manpacks deck</div>
      <div style={{height:264,background:"white",overflow:"hidden",borderRadius:14}}>
        <Img src={staticFile("clips/film/manpacks-page-4.jpg")} style={{width:"100%",height:"100%",objectFit:"contain"}}/>
      </div>
      <div style={{marginTop:23,color:C.flash,fontSize:32}}>Page 4 · Subscription model</div>
    </div>
  </AbsoluteFill>;
};
