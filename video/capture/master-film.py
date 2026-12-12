"""Master a 3:00 PlatformFilm render that already contains its narration and music."""

import argparse
import json
import re
import subprocess
import tempfile
import textwrap
from pathlib import Path

VIDEO_DIR = Path(__file__).resolve().parents[1]
LENGTH = 180
FPS = 30
CHAPTERS = [
    (0, "MomentSearch"),
    (18000, "Multimodal indexing and search"),
    (43000, "Evidence across formats"),
    (69000, "Grounded answers"),
    (96000, "Live monitoring"),
    (119000, "Usage and receipts"),
    (151000, "Stripe and local architecture"),
    (174000, "MomentSearch"),
]


def probe(path):
    return json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_format", "-show_streams",
        "-show_chapters", "-of", "json", path,
    ]))


def stamp(seconds):
    ms = round(seconds * 1000)
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"


def phrases(text):
    """Prefer clause boundaries. Keep each cue to two readable lines."""
    chunks = []
    for clause in re.split(r"(?<=[.!?,;])\s+", " ".join(text.split())):
        if chunks and len(chunks[-1]) + len(clause) < 72:
            chunks[-1] += " " + clause
        else:
            chunks.extend(textwrap.wrap(clause, 72, break_long_words=False))
    return chunks


def write_subtitles(script, voice_dir, destination, source_captions=None):
    cues = []
    previous_stop = 0
    for index, line in enumerate(json.loads(script.read_text())):
        start, end = float(line["start"]), float(line["end"])
        duration = float(probe(voice_dir / f"line-{index}.wav")["format"]["duration"])
        if not (previous_stop <= start < end <= LENGTH and 0 < duration <= end - start + .06):
            raise ValueError(f"Narration clip {index} does not fit its time range {start}–{end} s")
        previous_stop = start + min(duration, end - start)
        chunks = phrases(line["text"])
        if not chunks:
            raise ValueError(f"Empty narration at clip {index}")
        total = sum(map(len, chunks))
        characters = 0
        for chunk in chunks:
            begin = start + (previous_stop - start) * characters / total
            characters += len(chunk)
            stop = start + (previous_stop - start) * characters / total
            words = textwrap.fill(chunk, 42, break_long_words=False)
            cues.append((begin, stop, words))
    if source_captions:
        for caption in json.loads(source_captions.read_text()):
            begin, stop = float(caption["start"]), float(caption["end"])
            words = textwrap.fill(caption["text"].strip(), 42, break_long_words=False)
            if not (0 <= begin < stop <= LENGTH) or not words:
                raise ValueError(f"Invalid source caption at {begin}–{stop} s")
            cues.append((begin, stop, words))
    cues.sort(key=lambda cue: cue[0])
    blocks = []
    previous_stop = 0
    for index, (begin, stop, words) in enumerate(cues, start=1):
        if round(begin * 1000) < round(previous_stop * 1000):
            raise ValueError(f"Overlapping captions at {stamp(begin)}")
        blocks.append(f"{index}\n{stamp(begin)} --> {stamp(stop)}\n{words}\n")
        previous_stop = stop
    destination.write_text("\n".join(blocks))
    return len(cues)


def chapter_file(path):
    data = [";FFMETADATA1", "title=MomentSearch"]
    for idx, (start, title) in enumerate(CHAPTERS):
        stop = CHAPTERS[idx + 1][0] if idx + 1 < len(CHAPTERS) else LENGTH * 1000
        data.extend(["[CHAPTER]", "TIMEBASE=1/1000", f"START={start}", f"END={stop}", f"title={title}"])
    path.write_text("\n".join(data) + "\n")


def master_filter(source):
    target = "loudnorm=I=-16:TP=-1.5:LRA=9"
    report = subprocess.run([
        "ffmpeg", "-hide_banner", "-nostats", "-i", source, "-map", "0:a:0",
        "-af", target + ":print_format=json", "-f", "null", "-",
    ], capture_output=True, text=True, check=True).stderr
    stats = json.loads(report[report.rindex("{"):report.rindex("}") + 1])
    return (f"{target}:measured_I={stats['input_i']}:measured_TP={stats['input_tp']}"
            f":measured_LRA={stats['input_lra']}:measured_thresh={stats['input_thresh']}"
            f":offset={stats['target_offset']}:linear=true")


def verify(path, cues):
    data = probe(path)
    tracks = {stream["codec_type"]: stream for stream in data["streams"]}
    video, audio, subs = (tracks[kind] for kind in ("video", "audio", "subtitle"))
    if (video["codec_name"], video["width"], video["height"], int(video["nb_frames"])) != ("h264", 1920, 1080, LENGTH * FPS):
        raise ValueError("Unexpected video dimensions, codec or frame count")
    for stream in (video, audio, data["format"]):
        if abs(float(stream["duration"]) - LENGTH) > .002:
            raise ValueError("Duration must be 180 seconds")
    if audio["codec_name"] != "aac" or subs["tags"]["language"] != "eng" or subs["codec_name"] != "mov_text" or subs["disposition"]["forced"]:
        raise ValueError("Expected AAC audio and selectable English subtitles")
    if [c["tags"]["title"] for c in data["chapters"]] != [title for _, title in CHAPTERS]:
        raise ValueError("Chapter mismatch")
    subtitles = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", path, "-map", "0:s:0", "-f", "srt", "-",
    ])
    if subtitles.count(b" --> ") != cues:
        raise ValueError("Subtitle extraction lost cues")
    subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-i", path,
                    "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-"], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Remotion render with narration mixed in")
    parser.add_argument("output", type=Path, help="Destination MP4")
    parser.add_argument("--script", type=Path, default=VIDEO_DIR / "audio/first-round-script.json")
    parser.add_argument("--voice-dir", type=Path, default=Path("/tmp/ms-rewrite-voice"))
    parser.add_argument("--source-captions", type=Path, help="JSON array of timed source dialogue, each with start, end and text")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(dir=args.output.parent) as directory:
        work = Path(directory)
        captions, chapters, output = work / "english.srt", work / "chapters.ffmeta", work / "master.mp4"
        cues = write_subtitles(args.script, args.voice_dir, captions, args.source_captions)
        chapter_file(chapters)
        subprocess.run([
            "ffmpeg", "-v", "error", "-i", args.source, "-i", captions, "-f", "ffmetadata", "-i", chapters,
            "-map", "0:v:0", "-map", "0:a:0", "-map", "1:s:0", "-map_metadata", "2", "-map_chapters", "2",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-af", master_filter(args.source),
            "-c:s", "mov_text", "-metadata:s:s:0", "language=eng", "-disposition:s:0", "0", "-movflags", "+faststart", "-t", str(LENGTH), output,
        ], check=True)
        verify(output, cues)
        output.replace(args.output)
    print(f"{args.output} • 180 s • 5400 frames • {cues} English caption cues • {len(CHAPTERS)} chapters")


if __name__ == "__main__":
    main()
