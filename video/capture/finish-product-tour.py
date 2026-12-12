"""Master the product recording with the approved founder narration and visible subtitles.

Run from the project root with server/.venv/bin/python video/capture/finish-product-tour.py.
"""
import json
import math
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
BASE = Path("/tmp/ms-product-tour-render.mp4")
DANCE = Path("/tmp/ms-product-intl-sequence.mp4")
OUTRO = Path("/tmp/ms-product-intl-outro.mp4")
VOICE = ROOT / "public/audio/product-tour-founder.wav"
CAPTIONS = ROOT / "audio/founder-tour-captions.json"
DEST = ROOT / "out/MomentSearch-product-tour.mp4"
FPS = 30
DURATION = 180
FRAMES = FPS * DURATION
CHAPTERS = [
    (0, "The MomentSearch workspace"),
    (6.5, "Search spoken words"),
    (18, "Bring files into the library"),
    (32, "Find and save moments"),
    (61, "Photo and document evidence"),
    (81, "Review and handover"),
    (96, "Live monitoring"),
    (119, "Usage receipts and Stripe"),
    (171, "Reopen a saved selection"),
]


def run(*args, capture=False):
    return subprocess.run(list(map(str, args)), check=True,
                          capture_output=capture, text=capture)


def probe(path):
    return json.loads(run("ffprobe", "-v", "error", "-show_format", "-show_chapters",
                          "-show_streams", "-of", "json", path, capture=True).stdout)


def caption_images(cues, work):
    """Timestamp PNG changes on exact 30fps frame boundaries; repeat between changes."""
    font = ImageFont.truetype("/System/Library/Fonts/HelveticaNeue.ttc", 39, index=10)
    changes = {0: ""}
    previous_end = 0
    for cue in cues:
        start, end = float(cue["start"]), float(cue["end"])
        text = cue["text"].strip()
        if start < previous_end - 0.001 or not 0 <= start < end <= DURATION or not text:
            raise ValueError(f"Invalid subtitle interval: {start} to {end}, {text!r}")
        if "\n" in text or font.getlength(text) > 1750:
            raise ValueError(f"Subtitle needs a shorter line: {text!r}")
        first, after = [math.ceil(t * FPS - 1e-6) for t in (start, end)]
        changes[first] = text
        changes[after] = ""
        previous_end = end
    ordered = sorted((f, t) for f, t in changes.items() if f < FRAMES)
    manifest = ["ffconcat version 1.0"]
    for i, (frame, text) in enumerate(ordered):
        stop = ordered[i+1][0] if i+1 < len(ordered) else FRAMES
        strip = Image.new("RGB", (1920, 82), "#0D0F1C")
        if text:
            ImageDraw.Draw(strip).text((960, 41), text, font=font, anchor="mm", fill="white")
        name = f"subtitle-{i:04}.png"
        strip.save(work / name)
        manifest += [f"file {name}", "option framerate 30", f"duration {(stop-frame)/FPS:.9f}"]
    # A terminal frame supplies the boundary used by FFmpeg's fps resampler.
    manifest += [f"file {name}", "option framerate 30"]
    path = work / "subtitles.ffconcat"
    path.write_text("\n".join(manifest)+"\n")
    return path


def chapters(work):
    contents = [";FFMETADATA1", "title=MomentSearch product tour"]
    for i, (start, title) in enumerate(CHAPTERS):
        end = CHAPTERS[i+1][0] if i+1 < len(CHAPTERS) else DURATION
        contents += ["[CHAPTER]", "TIMEBASE=1/1000", f"START={round(start*1000)}",
                     f"END={round(end*1000)}", f"title={title}"]
    path = work / "chapters.ffmeta"
    path.write_text("\n".join(contents)+"\n")
    return path


def mix_audio(work):
    duration = float(probe(VOICE)["format"]["duration"])
    if abs(duration - DURATION) > 0.01:
        raise ValueError(f"Founder narration duration {duration}, expected 180 s")
    mixed = work / "mix.wav"
    graph = ("[0:a]aformat=channel_layouts=stereo,loudnorm=I=-18:TP=-2:LRA=7,aresample=48000[v];"
             "[1:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.14,"
             "afade=t=in:d=0.7,afade=t=out:st=176.5:d=2.3[m];"
             "[2:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.82,"
             "adelay=14911:all=1[q];[v][m][q]amix=inputs=3:duration=first:normalize=0[out]")
    run("ffmpeg", "-v", "error", "-i", VOICE, "-i", ROOT / "public/audio/music.wav",
        "-i", ROOT / "public/clips/film/speech.wav", "-filter_complex", graph,
        "-map", "[out]", "-c:a", "pcm_f32le", mixed)
    target = "loudnorm=I=-16:TP=-1.5:LRA=9"
    result = run("ffmpeg", "-hide_banner", "-nostats", "-i", mixed, "-af",
                 target+":print_format=json", "-f", "null", "-", capture=True)
    stats = json.loads(result.stderr[result.stderr.rindex("{"):result.stderr.rindex("}")+1])
    fields = [("measured_I", "input_i"), ("measured_TP", "input_tp"),
              ("measured_LRA", "input_lra"), ("measured_thresh", "input_thresh"),
              ("offset", "target_offset")]
    normalize = target + "".join(f":{field}={stats[key]}" for field, key in fields)
    return mixed, normalize + ":linear=true,aresample=48000"


def render(source, dance, outro, strips, mixed, normalize, metadata, output):
    # The scene cut points are [0,960), [960,1860), [1860,5130), [5130,5400).
    # Reopen the base for the third span so no split filter retains earlier frames.
    graph = ";".join(f"[{i}:v]trim=end_frame={count},setpts=PTS-STARTPTS,crop=1920:998:0:0[v{i}]"
                     for i,count in enumerate((960,900,3270,270)))
    graph += (";[v0][v1][v2][v3]concat=n=4:v=1:a=0[screen];"
              "[4:v]fps=30,trim=end_frame=5400,setsar=1,format=yuv420p[sub];"
              "[screen][sub]vstack=inputs=2:shortest=1,setsar=1[video]")
    run("ffmpeg", "-hide_banner", "-loglevel", "error", "-t", "32", "-i", source,
        "-i", dance, "-ss", "62", "-t", "109", "-i", source, "-i", outro,
        "-f", "concat", "-safe", "0", "-i", strips, "-i", mixed,
        "-f", "ffmetadata", "-i", metadata, "-filter_complex", graph,
        "-map", "[video]", "-map", "5:a:0", "-map_metadata", "6", "-map_chapters", "6",
        "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16",
        "-pix_fmt", "yuv420p", "-af", normalize, "-c:a", "aac", "-ar", "48000",
        "-ac", "2", "-b:a", "256k", "-movflags", "+faststart", "-t", "180", output)


def verify(output):
    data = probe(output)
    video, audio = [next(s for s in data["streams"] if s["codec_type"] == kind)
                    for kind in ("video", "audio")]
    if (int(video["nb_frames"]), video["width"], video["height"], video["avg_frame_rate"],
        video["codec_name"], audio["codec_name"], audio["channels"]) != (
            FRAMES, 1920, 1080, "30/1", "h264", "aac", 2):
        raise ValueError("Unexpected stream properties")
    if any(abs(float(s["duration"])-DURATION) > .002 for s in (video,audio,data["format"])):
        raise ValueError("Master is not exactly 180 seconds")
    if [c["tags"]["title"] for c in data["chapters"]] != [c[1] for c in CHAPTERS]:
        raise ValueError("Unexpected chapter metadata")
    audit = run("ffmpeg", "-hide_banner", "-nostats", "-xerror", "-i", output,
                "-map", "0:v:0", "-map", "0:a:0", "-af",
                "loudnorm=I=-16:TP=-1.5:LRA=9:print_format=json", "-f", "null", "-", capture=True)
    measured = json.loads(audit.stderr[audit.stderr.rindex("{"):audit.stderr.rindex("}")+1])
    loudness, peak = float(measured["input_i"]), float(measured["input_tp"])
    print(f"Decoded master: {loudness:.1f} LUFS, {peak:.1f} dBTP", flush=True)
    if abs(loudness+16) > .6 or peak > -.8:
        raise ValueError("Encoded soundtrack is outside mastering tolerance")


def main():
    for path, expected in ((BASE, FRAMES), (DANCE, 900), (OUTRO, 270)):
        stream = next(s for s in probe(path)["streams"] if s["codec_type"] == "video")
        if (int(stream["nb_frames"]), stream["avg_frame_rate"]) != (expected, "30/1"):
            raise ValueError(f"Unexpected frame count/rate in {path}")
    cues = json.loads(CAPTIONS.read_text())
    if not cues:
        raise ValueError("Founder subtitle list is empty")
    with tempfile.TemporaryDirectory(dir=DEST.parent) as directory:
        work = Path(directory)
        strips = caption_images(cues, work)
        mixed, normalize = mix_audio(work)
        output = work / "founder-tour.mp4"
        render(BASE, DANCE, OUTRO, strips, mixed, normalize, chapters(work), output)
        verify(output)
        output.replace(DEST)
    print(f"{DEST} — 5400 frames, stereo master, {len(cues)} visible caption cues")


if __name__ == "__main__":
    main()
