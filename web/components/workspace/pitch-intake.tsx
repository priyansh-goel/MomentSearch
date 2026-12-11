"use client";
import { useState } from "react";
import { apiUpload } from "@/lib/api";
import { useStore } from "@/lib/store";
export function PitchIntake({ onDone, initiallyOpen = false }: { onDone: () => Promise<void>; initiallyOpen?: boolean }) {
  const { state } = useStore();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <details className="intake" open={initiallyOpen}>
      <summary>Add a pitch</summary>
      <form
        onSubmit={async (ev) => {
          ev.preventDefault();
          const form = ev.currentTarget;
          const body = new FormData(form);
          for (const k of ["deck", "recording", "video_id"]) {
            const value = body.get(k);
            if (!value || (value instanceof File && !value.size))
              body.delete(k);
          }
          if (
            !body.has("deck") &&
            !body.has("video_id") &&
            !body.has("recording")
          ) {
            setMessage("Choose a PDF or recording.");
            return;
          }
          setBusy(true);
          setMessage("Indexing submission…");
          try {
            await apiUpload("/v1/workspace/pitches", body);
            form.reset();
            await onDone();
            setMessage(
              "Pitch received. Its indexed evidence is available in Ask.",
            );
          } catch (e) {
            setMessage(e instanceof Error ? e.message : "Intake failed.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Startup name
          <input name="startup" required maxLength={140} />
        </label>
        <label>
          Pitch deck (PDF)
          <input name="deck" type="file" accept="application/pdf,.pdf" />
        </label>
        <label>
          Pitch recording (MP4)
          <input name="recording" type="file" accept="video/mp4,.mp4" />
        </label>
        <label>
          Or attach a library recording
          <select name="video_id">
            <option value="">Choose a recording</option>
            {state.videos
              .filter((v) => v.status === "ready")
              .map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title}
                </option>
              ))}
          </select>
        </label>
        <button className="primary-action" disabled={busy}>
          {busy ? "Processing…" : "Add submission"}
        </button>
        <p role="status">{message}</p>
      </form>
    </details>
  );
}
