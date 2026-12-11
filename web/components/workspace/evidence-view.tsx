"use client";
import { useState } from "react";
import { ExternalLink, Play } from "lucide-react";
import { apiFetch, clipFileUrl, evidenceImage, videoFileUrl } from "@/lib/api";
import type { Company } from "@/lib/company-workspaces";
import {
  type Evidence,
  type Decision,
  locator,
  original,
  stamp,
} from "@/lib/workspace-types";

export function EvidenceView({
  e,
  company,
  onSave,
  output,
  autoPlay = false,
}: {
  e: Evidence;
  company: Company;
  onSave: (
    e: Evidence,
    decision: string,
    reason: string,
    a: number | null,
    b: number | null,
  ) => Promise<void>;
  output?: Decision;
  autoPlay?: boolean;
}) {
  const [play, setPlay] = useState(autoPlay);
  const [begin, setBegin] = useState(String(output?.start_s ?? e.start_s ?? 0));
  const [end, setEnd] = useState(String(output?.end_s ?? e.end_s ?? 0));
  const [reason, setReason] = useState(output?.rationale ?? "");
  const [decision, setDecision] = useState(
    output?.decision ?? company.decision,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const a = Number(begin),
    b = Number(end);
  const valid =
    e.page !== null ||
    (begin.trim() !== "" &&
      end.trim() !== "" &&
      a >= 0 &&
      b > a &&
      b <= e.duration_s + 0.01);
  const yt = /^[A-Za-z0-9_-]{11}$/.test(e.source_key);
  return (
    <section
      className="evidence-view"
      aria-label="Evidence inspector"
      data-testid="evidence-inspector"
      data-source={e.source_key}
      data-at={e.start_s ?? e.page}
    >
      <div className="evidence-caption">
        <span>{e.basis}</span>
        <strong>{locator(e)}</strong>
      </div>
      <div data-tour="workspace-screen" className={`evidence-screen ${e.page ? "evidence-page" : ""}`}>
        {play && !e.page && e.local_playback && e.video_id ? (
          <video
            key={e.id}
            controls
            autoPlay
            playsInline
            aria-label={e.title}
            muted={!!company.muteClips}
            src={videoFileUrl(e.video_id) + `#t=${a},${b}`}
            onTimeUpdate={(ev) => {
              const v = ev.currentTarget;
              if (v.currentTime >= b && !v.paused) v.pause();
            }}
          />
        ) : play && !e.page && yt ? (
          <iframe
            title={e.title}
            allow="autoplay; fullscreen; encrypted-media"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            src={`https://www.youtube.com/embed/${e.source_key}?start=${Math.floor(a)}&end=${Math.ceil(b)}&autoplay=1&mute=${company.muteClips ? 1 : 0}`}
          />
        ) : (
          <>
            <img
              src={evidenceImage(e.thumbnail)}
              alt={e.observation.slice(0, 240)}
            />
            {!e.page && (
              <button
                type="button"
                data-tour="workspace-play"
                onClick={() => setPlay(true)}
                aria-label="Play evidence"
              >
                <Play size={20} fill="currentColor" />{" "}
                {e.local_playback ? "Play clip" : "Play publisher video"}
              </button>
            )}
          </>
        )}
      </div>
      <div className="evidence-body">
        <h3>{e.entity}</h3>
        <p className="observation">{e.observation}</p>
        <dl>
          <div>
            <dt>Source</dt>
            <dd>{e.title}</dd>
          </div>
          <div>
            <dt>Credit</dt>
            <dd>
              {e.publisher} · {e.edition}
            </dd>
          </div>
          {e.published && (
            <div>
              <dt>Published</dt>
              <dd>{e.published}</dd>
            </div>
          )}
          {e.context && (
            <div>
              <dt>Context</dt>
              <dd>{e.context}</dd>
            </div>
          )}
          <div>
            <dt>Use</dt>
            <dd>
              {e.exportable
                ? "Sample clip · export permitted"
                : e.kind === "filing" || e.kind === "guide"
                  ? "Document review · cite the original page"
                  : e.kind === "deck"
                  ? "Deck review · cite the slide"
                  : e.kind === "image"
                    ? "Room review · cite the gallery image"
                    : "Internal review · save source edit points"}
            </dd>
          </div>
        </dl>
        {play && (
          <button className="more" onClick={() => setPlay(false)}>
            Return to indexed frame
          </button>
        )}
        <div className="evidence-links">
          {/^https?:/.test(e.url) && (
            <a href={original(e)} target="_blank" rel="noreferrer">
              Open original {e.page ? "source" : `at ${stamp(e.start_s)}`}{" "}
              <ExternalLink size={12} />
            </a>
          )}
          {e.reference && e.reference !== e.url && (
            <a href={e.reference} target="_blank" rel="noreferrer">
              {company.referenceLabel ?? "Publisher reference"}{" "}
              <ExternalLink size={12} />
            </a>
          )}
        </div>
        {company.pitches && (
          <p className="evidence-gap">
            <strong>For follow-up</strong>{" "}
            {e.missing ||
              "Verify current stage, commercial traction and fit with the founder."}
          </p>
        )}
        <form
          className="decision-form"
          data-tour="workspace-decision"
          onSubmit={async (ev) => {
            ev.preventDefault();
            setBusy(true);
            setError("");
            try {
              await onSave(
                e,
                decision,
                reason,
                e.page ? null : a,
                e.page ? null : b,
              );
            } catch (err) {
              setError(err instanceof Error ? err.message : "Could not save.");
            } finally {
              setBusy(false);
            }
          }}
        >
          {!e.page && (
            <div className="range-fields">
              <label>
                In (seconds)
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max={e.duration_s}
                  value={begin}
                  onChange={(ev) => {
                    setBegin(ev.target.value);
                    setPlay(false);
                  }}
                />
              </label>
              <label>
                Out (seconds)
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max={e.duration_s}
                  value={end}
                  onChange={(ev) => {
                    setEnd(ev.target.value);
                    setPlay(false);
                  }}
                />
              </label>
            </div>
          )}
          {company.decisions.length > 1 && (
            <label>
              Decision
              <select
                value={decision}
                onChange={(ev) => setDecision(ev.target.value)}
              >
                {company.decisions.map((d) => <option key={d}>{d}</option>)}
              </select>
            </label>
          )}
          <label>
            {company.noteLabel ?? "Review note"}
            <input
              value={reason}
              maxLength={2000}
              onChange={(ev) => setReason(ev.target.value)}
              placeholder="Add a reason for the next reviewer"
            />
          </label>
          <button
            className="primary-action"
            disabled={busy || !valid}
            data-testid="save-output"
            data-tour="workspace-save"
          >
            {busy
              ? "Saving…"
              : decision === company.decision
                ? company.action
                : `Save as “${decision}”`}
          </button>
          {!!e.exportable && e.video_id && (
            <button
              type="button"
              className="more"
              disabled={busy || !valid}
              onClick={async () => {
                setBusy(true);
                try {
                  const clip = await apiFetch<{ id: string }>("/v1/clips", {
                    body: {
                      video: e.video_id,
                      start_s: a,
                      end_s: b,
                      padding_s: 0,
                    },
                  });
                  const link = document.createElement("a");
                  link.href = clipFileUrl(clip.id, true);
                  link.download = "handover.mp4";
                  link.click();
                } catch (err) {
                  setError(
                    err instanceof Error
                      ? err.message
                      : "Could not export clip.",
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              Download handover MP4
            </button>
          )}
          {error && <p role="alert">{error}</p>}
        </form>
      </div>
    </section>
  );
}
