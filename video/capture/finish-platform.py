"""Assemble the fixed-frame platform capture. Run from video/ after platform.mjs."""
from pathlib import Path
from subprocess import check_output, run
from PIL import Image, ImageDraw, ImageFont, ImageOps
root = Path("/tmp/moment-platform")
dark = "#10152a"
white = "#f7f7ff"
lavender = "#b9acff"
font_dir = Path("/System/Library/Fonts/Supplemental")
def font(size, bold=False):
    return ImageFont.truetype(str(font_dir / ("Arial Bold.ttf" if bold else "Arial.ttf")),size)
def words(draw,x,y,txt,size,color=white,bold=False):
    draw.text((x,y),txt,font=font(size,bold),fill=color,anchor="lm")
def command(args):
    run(["ffmpeg","-y","-loglevel","error",*map(str,args)],check=True)
specs=[
 ("opening",3,"MomentSearch","Find the shot you have in mind."),
 ("ottplay-home",3,"OTTplay  /  Editorial desk","Start with the promo library"),
 ("ottplay-query",4,"OTTplay  /  Scene search","Describe the choreography"),
 ("ottplay-result",4,"OTTplay  /  Search results","Open the matching moment"),
 ("ottplay-frame",3,"OTTplay  /  Indexed frame","Check the framing of both dancers"),
 ("ottplay-play",6,"OTTplay  /  Source playback","Watch the footwork in context"),
 ("apex-query",4,"Apex Components  /  Shift review","Ask where a cup appeared beside the drawings"),
 ("apex-result",4,"Apex Components  /  Search results","Trace the observation to the workshop camera"),
 ("apex-frame",3,"Apex Components  /  Indexed frame","Inspect the cited frame"),
 ("apex-play",6,"Apex Components  /  Source playback","Review the recording before the handover"),
 ("stripe-ledger",5,"Stripe Billing  /  Usage ledger","Find the retrieval behind the camera search"),
 ("stripe-event",6,"Stripe Billing  /  Meter event","Follow the event from the ledger to Stripe"),
 ("stripe-billing",4,"Stripe Billing  /  Invoice preview","See metered usage and available credit together"),
 ("closing",3,"MomentSearch","From a scene description to a verified clip."),
]
command(["-ss","5","-i","../server/momentsearch/assets/sample_cameras/2-workshop-coffee.mp4","-frames:v","1",root/"workshop.jpg"])
files=[]
for i,(name,seconds,label,title) in enumerate(specs):
    img=Image.new("RGB",(1920,1080),dark)
    d=ImageDraw.Draw(img)
    dest=root/(name+".mp4")
    bg=root/(name+"-layout.png")
    if name in ("opening","closing"):
        still=Image.open("../data/company-staging/frames/4_eEgJhsBMo/108.jpg" if name=="opening" else root/"workshop.jpg")
        img.paste(ImageOps.fit(still,(780,900)),(1070,90))
        words(d,78,140,"MomentSearch",44,white,True)
        words(d,78,418,"VIDEO SEARCH",28,lavender,True)
        lines=["Find the shot","you have in mind."] if name=="opening" else ["From description","to verified clip."]
        for j,line in enumerate(lines): words(d,72,524+j*108,line,96,white,True)
        words(d,78,904,"Stripe Hackathon   /   Product walkthrough",31,lavender)
        img.save(bg)
        inputs=["-loop","1","-framerate","24","-i",bg]
        vf=[]
    else:
        words(d,52,56,label,29,lavender,True)
        words(d,52,118,title,51,white,True)
        words(d,1620,56,"MomentSearch",31,white,True)
        d.rectangle((0,1074,round(1920*i/(len(specs)-1)),1079),fill=lavender)
        img.save(bg)
        inputs=["-framerate","12","-i",root/name/"%04d.jpg","-i",bg]
        vf=["-filter_complex","[0:v]scale=1600:900:flags=lanczos[ui];[1:v][ui]overlay=160:165:shortest=0,tpad=stop_mode=clone:stop_duration=0.125,fps=24"]
    command([*inputs,*vf,"-t",seconds,"-r","24","-pix_fmt","yuv420p","-c:v","libx264","-crf","16","-preset","veryfast",dest])
    files.append(dest)
manifest=root/"sequence.txt"
manifest.write_text("".join(f"file '{f}'\n" for f in files))
duration=sum(float(check_output(["ffprobe","-v","error","-show_entries","stream=duration","-of","csv=p=0",f])) for f in files)
command(["-f","concat","-safe","0","-i",manifest,"-i","public/audio/music.wav","-map","0:v","-map","1:a","-c:v","copy","-af",f"volume=0.64,afade=t=in:d=0.5,afade=t=out:st={duration-2}:d=2","-t",duration,"-c:a","aac","-b:a","192k","-movflags","+faststart","out/MomentSearch-platform.mp4"])
