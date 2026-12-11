"use client";
import { useRef, useState } from "react";
import { evidenceImage, videoFileUrl } from "@/lib/api";
import { type Episode, type Evidence, stamp } from "@/lib/workspace-types";

function EpisodeTimeline({
  episode,
  select,
  examples,
}: {
  episode: Episode;
  select: (v: Evidence) => void;
  examples: Evidence[];
}) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const recording = examples.find(
    (e) => e.source_id === episode.source_id && e.local_playback && e.video_id,
  );
  const track = episode.track;
  const sheet = Math.floor(index / track.per_sheet),
    cell = index % track.per_sheet;
  const sheetSize = Math.min(
    track.per_sheet,
    track.times.length - sheet * track.per_sheet,
  );
  const rows = Math.ceil(sheetSize / track.columns);
  const time = track.times[index];
  const url = evidenceImage(
    `/v1/workspace/episodes/${episode.source_id}/sheets/${sheet}`,
  );
  return (
    <details className="episode">
      <summary>
        {episode.edition} · {stamp(episode.duration)}
      </summary>
      <div>
        {playing && recording?.video_id ? (
          <video
            ref={player}
            controls
            autoPlay
            playsInline
            aria-label={episode.edition}
            className="w-full"
            src={videoFileUrl(recording.video_id)}
            onLoadedMetadata={(ev) => {
              ev.currentTarget.currentTime = time;
            }}
          />
        ) : (
          <div
            className="episode-still"
            role="img"
            aria-label={`Publisher preview at ${stamp(time)}`}
            style={{
              aspectRatio: `${track.width}/${track.height}`,
              backgroundImage: `url("${url}")`,
              backgroundSize: `${track.columns * 100}% ${rows * 100}%`,
              backgroundPosition: `${((cell % track.columns) / (track.columns - 1)) * 100}% ${rows > 1 ? (Math.floor(cell / track.columns) / (rows - 1)) * 100 : 0}%`,
            }}
          />
        )}
        <label>
          Episode preview · {stamp(time)}
          <input
            aria-label="Browse episode frames"
            type="range"
            min={0}
            max={track.times.length - 1}
            value={index}
            onChange={(ev) => {
              const next = Number(ev.target.value);
              setIndex(next);
              if (player.current)
                player.current.currentTime = track.times[next];
            }}
          />
        </label>
        {recording && (
          <button type="button" onClick={() => setPlaying(!playing)}>
            {playing ? "Show preview frames" : "Play full episode"}
          </button>
        )}
        <a
          href={`https://www.youtube.com/watch?v=${episode.key}&t=${Math.floor(time)}s`}
          rel="noreferrer"
          target="_blank"
        >
          Open full episode at {stamp(time)}
        </a>
        {episode.chapters.map(([startup, a, b]) => (
          <button
            type="button"
            key={startup}
            onClick={() => {
              const example = examples.find(
                (v) =>
                  v.source_id === episode.source_id && v.entity === startup,
              );
              if (example) {
                const i = track.times.findIndex(
                  (t) => t >= (example.start_s ?? a),
                );
                setIndex(Math.max(0, i));
                if (player.current)
                  player.current.currentTime = example.start_s ?? a;
                select(example);
              }
            }}
          >
            <strong>{startup}</strong> · reviewed {stamp(a)}–{stamp(b)}
          </button>
        ))}
      </div>
    </details>
  );
}
export function EpisodeBrowser({
  initiallyOpen = false,
  episodes,
  examples,
  select,
}: {
  initiallyOpen?: boolean;
  episodes: Episode[];
  examples: Evidence[];
  select: (e: Evidence) => void;
}) {
  return (
    <details className="intake" open={initiallyOpen}>
      <summary>Shark Tank India episodes ({episodes.length})</summary>
      {episodes.map((ep) => (
        <EpisodeTimeline
          key={ep.source_id}
          episode={ep}
          examples={examples}
          select={select}
        />
      ))}
    </details>
  );
}
