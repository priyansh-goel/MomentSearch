import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { NightBackdrop } from "../components/Backdrop";
import { StripeChip } from "../components/Caption";
import { C, mono, sans } from "../theme";

export function SearchCost(){
  const f=useCurrentFrame();
  const rows=[
    {at:24,label:"Retrieve matching footage",meter:"retrievals",price:"$0.002",color:C.meters.retrieval},
    {at:95,label:"Generate the answer",meter:"answers_generated",price:"$0.020",color:C.meters.answer},
  ];
  return <AbsoluteFill style={{fontFamily:sans,color:"white"}}><NightBackdrop/>
    <div style={{position:"absolute",left:160,top:130}}><StripeChip dark label="Meters" size={26}/></div>
    <div style={{position:"absolute",left:160,top:228,fontSize:80,fontWeight:650,letterSpacing:-3}}>The cost of the workshop answer</div>
    <div style={{position:"absolute",left:162,right:162,top:400}}>{rows.map(r=>{
      const p=interpolate(f,[r.at,r.at+22],[0,1],{extrapolateLeft:"clamp",extrapolateRight:"clamp"});
      return <div key={r.meter} style={{display:"flex",alignItems:"center",height:118,gap:26,borderBottom:"1px solid #ffffff32",opacity:p,transform:"translateY("+((1-p)*15)+"px)"}}>
        <span style={{width:18,height:18,borderRadius:9,background:r.color}}/><span style={{fontSize:45,fontWeight:550}}>{r.label}</span>
        <span style={{fontFamily:mono,fontSize:23,color:"#b2b5cb"}}>{r.meter}</span><span style={{marginLeft:"auto",fontFamily:mono,fontSize:47}}>{r.price}</span></div>;
    })}<div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginTop:52,opacity:interpolate(f,[156,183],[0,1],{extrapolateLeft:"clamp",extrapolateRight:"clamp"})}}>
      <span style={{fontSize:37}}>Total metered usage</span><span style={{fontFamily:mono,fontSize:77,color:C.flash}}>$0.022</span>
    </div></div></AbsoluteFill>;
}
