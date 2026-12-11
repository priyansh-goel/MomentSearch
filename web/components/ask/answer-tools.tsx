"use client";

import { TimingReview } from "./operations-log";

import { useCallback, useEffect, useState } from "react";
import { Bookmark } from "lucide-react";
import { apiFetch, evidenceImage } from "@/lib/api";
import type { Company } from "@/lib/company-workspaces";
import {
  locator,
  type CorpusAnswer,
  type Decision,
  type Evidence,
  type Workspace,
} from "@/lib/workspace-types";
import {
  AskCorpusResults,
  saveEvidence,
} from "@/components/workspace/corpus-results";
import { EpisodeBrowser } from "@/components/workspace/episode-browser";
import { EvidenceView } from "@/components/workspace/evidence-view";
import { PitchIntake } from "@/components/workspace/pitch-intake";

type Tool = NonNullable<CorpusAnswer["tool"]>;

/** Read account material on demand when a question asks to open it. */
export function AnswerTools({
  tool,
  company,
  evidenceId,
  onAsk,
}: {
  tool: Tool;
  company: Company;
  evidenceId?: string;
  onAsk: (question: string) => void;
}) {
  const [data, setData] = useState<Workspace>();
  const [selected, setSelected] = useState<Evidence>();
  const [decision, setDecision] = useState<Decision>();
  const [brief, setBrief] = useState<CorpusAnswer>();
  const [limit, setLimit] = useState(12);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [waitingForPitch, setWaitingForPitch] = useState(false);
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const d = await apiFetch<Workspace>("/v1/workspace", { signal });
      if (d.company !== company.slug || signal?.aborted) return;
      setData(d);
      return d;
    },
    [company.slug],
  );
  useEffect(() => {
    const ctrl = new AbortController();
    refresh(ctrl.signal)
      .then((d) => {
        if (!d || !evidenceId) return;
        const e = d.examples.find((item) => item.id === evidenceId);
        if (e) setSelected(e);
        else setError("This source is unavailable in the current account.");
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e.message);
      });
    return () => ctrl.abort();
  }, [refresh, evidenceId]);
  useEffect(() => {
    if (!waitingForPitch) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      refresh(ctrl.signal)
        .then((d) => {
          if (!d) return;
          if (!d.pending) {
            setWaitingForPitch(false);
            if (d.theses[0]) onAsk(d.theses[0].thesis);
          }
        })
        .catch((e) => {
          if (!ctrl.signal.aborted) {
            setError(e.message);
            setWaitingForPitch(false);
          }
        });
    }, 3000);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [refresh, waitingForPitch, data, onAsk]);

  const select = (e: Evidence, output?: Decision) => {
    setBrief(undefined);
    setSelected(e);
    setDecision(output);
    setNotice("");
  };
  if (error)
    return (
      <p role="alert" className="mt-3 text-bad">
        {error}
      </p>
    );
  if (!data)
    return (
      <p role="status" className="mt-3 text-ink-2">
        Opening account records…
      </p>
    );
  const saved = [...data.saved];
  // Group saves under their source whenever several come from one record.
  const grouped = new Set(saved.map((s) => s.evidence.source_id)).size < saved.length;
  if (grouped)
    saved.sort(
      (a, b) =>
        a.evidence.source_id.localeCompare(b.evidence.source_id) ||
        (a.start_s ?? 0) - (b.start_s ?? 0),
    );
  return (
    <section
      className="company-workspace"
      aria-label="Answer details"
      data-testid="ask-tool"
      data-tool={tool}
    >
      <div className={selected ? "corpus-split" : ""}>
        <div className="min-w-0">
          {tool === "saved" && (
            <>
              <h2>
                Saved work
              </h2>
              {data.briefs.map((b, i) => (
                <button
                  key={b.id}
                  className="saved-row"
                  data-testid="saved-brief"
                  data-tour={i === 0 ? "workspace-saved-brief" : undefined}
                  onClick={() => {
                    setSelected(undefined);
                    setDecision(undefined);
                    setBrief({ ...b.report, brief_id: b.id });
                  }}
                >
                  <Bookmark size={16} />
                  <span>
                    <strong>{b.report.title}</strong>
                    <small>
                      {b.report.scope} · {b.report.count} items
                    </small>
                  </span>
                </button>
              ))}
              {saved.map((s, i) => (
                <div key={s.id}>
                  {grouped &&
                    (i === 0 ||
                      s.evidence.source_id !==
                        saved[i - 1].evidence.source_id) && (
                      <h3 className="operation">{s.evidence.title}</h3>
                    )}
                  <button
                    className="saved-row"
                    data-testid="saved-output"
                    data-tour={i === 0 ? "workspace-saved-result" : undefined}
                    onClick={() => select(s.evidence, s)}
                  >
                    <Bookmark size={16} />
                    <span>
                      <strong>{s.title}</strong>
                      <small>
                        {s.decision} ·{" "}
                        {locator({
                          ...s.evidence,
                          start_s: s.start_s,
                          end_s: s.end_s,
                        })}
                      </small>
                      <span>{s.rationale}</span>
                      {s.thesis && <em>{s.thesis}</em>}
                    </span>
                  </button>
                </div>
              ))}
              {!saved.length && !data.briefs.length && (
                <p>Save a cited moment or page in Ask to see it here.</p>
              )}
            </>
          )}
          {tool === "library" && (
            <>
              <h2>Evidence library</h2>
              <p className="workspace-meta">
                {data.count} reviewable examples · {data.subjects} subjects ·{" "}
                {data.sources} sources
              </p>
              {data.examples.slice(0, limit).map((e) => (
                <button
                  className="result-row"
                  key={e.id}
                  data-testid="result"
                  data-source={e.source_key}
                  aria-pressed={selected?.id === e.id}
                  onClick={() => select(e)}
                >
                  <img src={evidenceImage(e.thumbnail)} loading="lazy" alt="" />
                  <span>
                    <strong>{e.entity}</strong>
                    <span>{e.observation.slice(0, 160)}</span>
                    <small>
                      {locator(e)} · {e.basis}
                    </small>
                  </span>
                </button>
              ))}
              {data.examples.length > limit && (
                <button
                  className="more"
                  onClick={() => setLimit((n) => n + 24)}
                >
                  Show more results
                </button>
              )}
            </>
          )}
          {tool === "episodes" && (
            <EpisodeBrowser
              episodes={data.episodes}
              examples={data.examples}
              select={select}
              initiallyOpen
            />
          )}
          {tool === "theses" && (
            <>
              <h2>Saved investment theses</h2>
              {data.theses.length ? (
                data.theses.map((t) => (
                  <button
                    key={t.id}
                    className="saved-row"
                    onClick={() => onAsk(t.thesis)}
                  >
                    {t.thesis}
                  </button>
                ))
              ) : (
                <p>Enter investment criteria in Ask to screen the pitches.</p>
              )}
            </>
          )}
          {tool === "intake" && (
            <>
              <PitchIntake
                initiallyOpen
                onDone={async () => {
                  const d = await refresh();
                  if (d?.pending) setWaitingForPitch(true);
                  else if (d?.theses[0]) onAsk(d.theses[0].thesis);
                }}
              />
              {!!data.pending && (
                <p role="status">{data.pending} pitch recording(s) indexing</p>
              )}
              {data.failed.map((f) => (
                <p key={f.id} role="alert">
                  {f.startup} · {f.error}
                </p>
              ))}
            </>
          )}
        </div>
        {selected && (
          <div>
            <EvidenceView
              key={decision?.id || selected.id}
              e={selected}
              output={decision}
              company={company}
              onSave={async (e, kind, reason, start, end) => {
                await saveEvidence(
                  e,
                  kind,
                  reason,
                  start,
                  end,
                  decision?.thesis || "",
                );
                await refresh();
                setNotice(kind + " saved.");
                window.dispatchEvent(new Event("workspace:saved"));
              }}
            />
            <p role="status" className="save-status">
              {notice}
            </p>
          </div>
        )}
      </div>
      {brief?.kind === "timing_review" ? <TimingReview key={brief.brief_id} report={brief} saved /> : brief && (
        <AskCorpusResults
          key={brief.brief_id}
          report={brief}
          company={company}
        />
      )}
    </section>
  );
}
