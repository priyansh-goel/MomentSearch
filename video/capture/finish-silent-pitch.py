"""Attach a speech-free instrumental score to a 1080p Remotion picture."""

import argparse
import json
import subprocess
import tempfile
from pathlib import Path

VIDEO = Path(__file__).resolve().parents[1]
AUDIO = VIDEO / "public/audio"
FINAL = VIDEO / "out/MomentSearch-restored-pitch.mp4"
SECONDS = 180
FPS = 30

CHAPTERS = [
    (0, "What’s inside your data?"),
    (8.1, "MomentSearch"),
    (12.3, "Five source types"),
    (18, "The workspace"),
    (32.3, "Search, compare and save a sequence"),
    (60.9, "Inspect a photograph"),
    (71.5, "Check a cited document"),
    (99.5, "Monitor a live feed"),
    (138, "Follow usage into Stripe"),
    (165, "Reopen saved work"),
    (176.5, "MomentSearch"),
]

# Source clips are silent. These synthesized sounds are the only foreground audio.
CUES = [
    (7.78, "whoosh", .36),
    (8.10, "chime", .44),
    (12.30, "pop", .22),
    (39.90, "click", .60),
    (59.18, "success", .66),
    (99.50, "pop", .36),
    (144.00, "chime", .45),
    (167.35, "click", .55),
    (177.10, "success", .52),
]


def ffmpeg(*args, capture=False):
    return subprocess.run(["ffmpeg", "-hide_banner", "-nostats", *map(str, args)],
                          check=True, capture_output=capture, text=capture)


def inspect(path):
    return json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_streams", "-show_format", "-show_chapters",
        "-of", "json", path]))


def read_loudness(result):
    return json.loads(result.stderr[result.stderr.rindex("{"):result.stderr.rindex("}") + 1])


def read_edit_map(path, seconds=SECONDS):
    if path is None:
        return ([chapter for chapter in CHAPTERS if chapter[0] < seconds],
                [cue for cue in CUES if cue[0] < seconds])
    data = json.loads(path.read_text())
    chapters = [(float(start), title) for start, title in data["chapters"]]
    cues = [(float(start), sound, float(gain)) for start, sound, gain in data["cues"]]
    starts = [start for start, _ in chapters]
    if not starts or starts[0] != 0 or starts != sorted(set(starts)):
        raise ValueError("Chapters must start at zero and progress chronologically")
    for start, title in chapters:
        if not 0 <= start < seconds or not isinstance(title, str) or not title.strip() or len(title.splitlines()) != 1:
            raise ValueError(f"Invalid chapter at {start}: {title!r}")
    available = {p.stem.removeprefix("sfx_") for p in AUDIO.glob("sfx_*.wav")}
    for start, sound, gain in cues:
        if not 0 <= start < seconds or sound not in available or not 0 < gain <= 4:
            raise ValueError(f"Invalid sound cue: {start}, {sound}, {gain}")
    return chapters, cues


def music_bed(source_duration, seconds):
    if seconds >= source_duration:
        # The original master fits the complete 178.8s composition into 180s.
        return [f"[0:a]atempo={source_duration/seconds:.10f},aresample=48000,"
                f"apad=whole_dur={seconds},atrim=duration={seconds},"
                f"afade=t=out:st={seconds-.35}:d=0.35[bed]"]

    # At 100 bpm the four two-bar chords repeat every 19.2s. Removing complete
    # cycles keeps harmony, downbeats and tempo aligned when we reach the outro.
    cycle = 19.2
    skip = int((source_duration - seconds) / cycle) * cycle
    join = max(0, int((seconds - cycle) / cycle)) * cycle
    graph = []
    track = "[0:a]"
    if skip > 0 and join > 0:
        graph.extend([
            "[0:a]asplit[opening][ending]",
            f"[opening]atrim=end={join+.08:.3f},asetpts=PTS-STARTPTS[before]",
            f"[ending]atrim=start={join+skip:.3f},asetpts=PTS-STARTPTS[after]",
            "[before][after]acrossfade=d=0.08:c1=tri:c2=tri[edit]",
        ])
        track = "[edit]"
    fade = min(2.4, seconds / 3)
    graph.append(f"{track}atrim=duration={seconds},afade=t=out:st={seconds-fade}:d={fade}[bed]")
    return graph


def make_score(work, cues=CUES, seconds=SECONDS):
    source = AUDIO / "music.wav"
    duration = float(inspect(source)["format"]["duration"])
    inputs = ["-i", source]
    graph = music_bed(duration, seconds)
    layers = ["[bed]"]
    for index, (at, name, gain) in enumerate(cues, start=1):
        inputs.extend(["-i", AUDIO / f"sfx_{name}.wav"])
        delay = round(at * 1000)
        graph.append(f"[{index}:a]volume={gain},adelay={delay}:all=1[s{index}]")
        layers.append(f"[s{index}]")
    graph.append("".join(layers) + f"amix=inputs={len(layers)}:duration=first:normalize=0[out]")
    mixed = work / "score.wav"
    ffmpeg("-v", "error", *inputs, "-filter_complex", ";".join(graph), "-map", "[out]",
           "-ac", 2, "-ar", 48000, "-c:a", "pcm_f32le", mixed)

    target = "loudnorm=I=-16:TP=-1.5:LRA=9"
    report = ffmpeg("-i", mixed, "-af", target + ":print_format=json", "-f", "null", "-", capture=True)
    measured = read_loudness(report)
    fields = [("measured_I","input_i"), ("measured_TP","input_tp"),
              ("measured_LRA","input_lra"), ("measured_thresh","input_thresh"),
              ("offset","target_offset")]
    normalization = "".join(f":{k}={measured[v]}" for k, v in fields)
    score = work / "score.m4a"
    ffmpeg("-v", "error", "-i", mixed, "-af", target + normalization + ":linear=true",
           "-ac", 2, "-ar", 48000, "-t", seconds, "-c:a", "aac", "-b:a", "256k", score)
    return score


def metadata(work, chapters=CHAPTERS, seconds=SECONDS):
    lines = [";FFMETADATA1", "title=MomentSearch"]
    for i, (start, title) in enumerate(chapters):
        stop = chapters[i+1][0] if i+1 < len(chapters) else seconds
        for character in "\\=;#":
            title = title.replace(character, "\\" + character)
        lines.extend(["[CHAPTER]", "TIMEBASE=1/1000", f"START={round(start*1000)}",
                      f"END={round(stop*1000)}", f"title={title}"])
    path = work / "chapters.ffmeta"
    path.write_text("\n".join(lines) + "\n")
    return path


def check_picture(data, seconds=SECONDS):
    video = next(s for s in data["streams"] if s["codec_type"] == "video")
    properties = (video["codec_name"], video["width"], video["height"],
                  video["avg_frame_rate"], int(video["nb_frames"]))
    if properties != ("h264", 1920, 1080, "30/1", FPS * seconds) or abs(float(video["duration"]) - seconds) > .002:
        raise ValueError(f"Unexpected picture parameters: {properties}")


def verify(output, chapters=CHAPTERS, seconds=SECONDS):
    data = inspect(output)
    check_picture(data, seconds)
    audio = [s for s in data["streams"] if s["codec_type"] == "audio"]
    if len(audio) != 1 or (audio[0]["codec_name"], audio[0]["channels"]) != ("aac", 2):
        raise ValueError("Expected one stereo AAC score")
    if any(abs(float(x["duration"]) - seconds) > .002 for x in [audio[0], data["format"]]):
        raise ValueError(f"The output must run exactly {seconds} seconds")
    if [(float(c["start_time"]), c["tags"]["title"]) for c in data["chapters"]] != [
            (round(start * 1000) / 1000, title) for start, title in chapters]:
        raise ValueError("Unexpected chapter markers")
    decoded = ffmpeg("-xerror", "-i", output, "-map", "0:v:0", "-map", "0:a:0", "-af",
                     "loudnorm=I=-16:TP=-1.5:LRA=9:print_format=json", "-f", "null", "-", capture=True)
    stats = read_loudness(decoded)
    loudness, peak = float(stats["input_i"]), float(stats["input_tp"])
    if abs(loudness + 16) > .6 or peak > -.8:
        raise ValueError(f"Unexpected master loudness: {loudness} LUFS, {peak} dBTP")
    print(f"{FPS * seconds} frames, {seconds:.3f} seconds, {loudness} LUFS, {peak} dBTP", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("picture", type=Path, help="Rendered 1080p/30 picture")
    parser.add_argument("--output", type=Path, default=FINAL, help="Destination MP4")
    parser.add_argument("--duration", type=int, default=SECONDS,
                        help="Picture duration in whole seconds (default: 180)")
    parser.add_argument("--edit-map", type=Path, help="JSON with chapters [[seconds, title], ...] "
                        "and cues [[seconds, sound, gain], ...]")
    args = parser.parse_args()
    if not 0 < args.duration <= SECONDS:
        parser.error(f"duration must be between 1 and {SECONDS} seconds")
    chapters, cues = read_edit_map(args.edit_map, args.duration)
    check_picture(inspect(args.picture), args.duration)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.output.parent) as directory:
        work = Path(directory)
        output = work / "master.mp4"
        score = make_score(work, cues, args.duration)
        ffmpeg("-v", "error", "-i", args.picture, "-i", score, "-f", "ffmetadata",
               "-i", metadata(work, chapters, args.duration), "-map", "0:v:0", "-map", "1:a:0", "-map_chapters", 2,
               "-map_metadata", 2, "-c", "copy", "-movflags", "+faststart", output)
        verify(output, chapters, args.duration)
        output.replace(args.output)
    print(args.output)


if __name__ == "__main__":
    main()
