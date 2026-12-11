"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Drawer } from "@/components/ui/ui";
import { Play } from "lucide-react";
import { apiFetch, evidenceImage } from "@/lib/api";
import type { Company } from "@/lib/company-workspaces";
import {
  locator,
  original,
  type CorpusAnswer,
  type Evidence,
} from "@/lib/workspace-types";
import { EvidenceView } from "./evidence-view";
import "./workspace.css";

export function CorpusResults({
  report,
  active,
  onSelect,
  onSaved,
}: {
  report: CorpusAnswer;
  active?: string;
  onSelect: (e: Evidence, play?: boolean) => void;
  onSaved?: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [savedId, setSavedId] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<CorpusAnswer | null>(null);
  async function copyAnswer() {
    const lines = [report.title, report.headline, report.scope].filter(Boolean);
    for (const group of report.groups) {
      lines.push("", group.label);
      for (const item of group.items) {
        lines.push(item.entity);
        if (report.kind !== "pitch_comparison") lines.push(item.reason);
        const cited = new Set(item.facts?.map(f => f.evidence_id));
        for (const fact of item.facts ?? []) {
          const evidence = report.citations[fact.evidence_id];
          if (evidence) {
            const source = /^https?:\/\//.test(evidence.url) ? " " + original(evidence) : "";
            lines.push(fact.label + " · " + (fact.quote ?? evidence.observation) + " (" + locator(evidence) + ")" + source);
          }
        }
        if (item.missing) lines.push(item.missing);
        if (item.frame_review)
          lines.push("Frame review · " + item.frame_review);
        if (item.next_action) lines.push("Next shift · " + item.next_action);
        for (const id of item.proof) {
          const e = report.citations[id];
          if (e && !cited.has(id)) lines.push(e.title + " · " + locator(e));
        }
      }
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(report);
    } catch {
      setError("Clipboard access is unavailable in this browser.");
    }
  }
  async function saveBrief() {
    if (!report.brief_id) return;
    setSaving(true);
    setError("");
    try {
      await apiFetch("/v1/workspace/briefs/" + report.brief_id + "/save", {
        body: {},
      });
      setSavedId(report.brief_id);
      onSaved?.();
      window.dispatchEvent(new Event("workspace:brief-saved"));
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not save this handover.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <section
      aria-label="Corpus answer"
      data-testid="corpus-answer"
      className="corpus-answer"
    >
      <h2>
        {report.title ||
          (report.count === 0
            ? "No supported matches"
            : `${report.count} supported ${report.count === 1 ? "match" : "matches"}`)}
      </h2>
      {report.context_question && (
        <p className="corpus-scope">
          Following up on “{report.context_question}”
        </p>
      )}
      {report.headline && <p className="corpus-headline">{report.headline}</p>}
      <p className="corpus-scope">
        {report.scope} · {report.reviewed} {report.unit} · {report.sources}{" "}
        {report.kind === "handover"
          ? report.sources === 1
            ? "clip"
            : "clips"
          : report.sources === 1
            ? "source"
            : "sources"}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {report.brief_id && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            loading={saving}
            data-tour="workspace-save-brief"
            data-testid="save-brief"
            disabled={savedId === report.brief_id}
            onClick={saveBrief}
          >
            {savedId === report.brief_id
              ? "Handover saved"
              : "Save shift handover"}
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={copyAnswer}>
          {copied === report
            ? "Copied"
            : report.kind === "handover"
              ? "Copy handover"
              : "Copy answer"}
        </Button>
      </div>
      {report.groups.map((group) => (
        <section
          key={group.label}
          className="corpus-group"
          aria-label={group.label}
        >
          {(report.groups.length > 1 || group.label !== "Supported matches") &&
          group.label !== report.title ? (
            <h3>
              {group.label} <span>({group.items.length})</span>
            </h3>
          ) : null}
          {group.items.length === 0 && (
            <p className="corpus-scope">
              The reviewed evidence did not establish a match.
            </p>
          )}
          {group.items.map((item, i) => {
            const facts = item.facts ?? [];
            const factIds = new Set(facts.map(f => f.evidence_id));
            const scene =
              report.kind === "scene_list"
                ? report.citations[item.proof[0]]
                : undefined;
            if (scene)
              return (
                <article
                  key={scene.id}
                  data-testid="corpus-finding"
                  className="ranked-scene"
                >
                  <button
                    type="button"
                    data-testid="corpus-citation"
                    aria-pressed={active === scene.id}
                    aria-label={`Play scene ${i + 1}, ${item.entity}, ${locator(scene)}`}
                    onClick={() => onSelect(scene, true)}
                  >
                    <span className="scene-frame">
                      <img
                        src={evidenceImage(scene.thumbnail)}
                        loading="lazy"
                        alt=""
                      />
                      <Play size={14} fill="currentColor" />
                    </span>
                    <span>
                      <strong>
                        {i + 1}. {item.entity}
                      </strong>
                      <small>
                        {scene.context} · {locator(scene)}
                      </small>
                      <span>{item.reason}</span>
                    </span>
                  </button>
                </article>
              );
            return (
              <article
                key={item.proof[0] || item.entity}
                data-testid="corpus-finding"
              >
                <strong>{item.entity}</strong>
                {report.kind !== "sequence" && report.kind !== "pitch_comparison" && <p>{item.reason}</p>}
                {facts.length > 0 && (
                  <div className="pitch-evidence-list">
                    {facts.map((fact) => {
                      const e = report.citations[fact.evidence_id];
                      if (!e) return null;
                      return (
                        <button
                          type="button"
                          key={fact.kind + e.id}
                          data-pitch-fact=""
                          data-testid={e.id === item.proof[0] ? "corpus-citation" : undefined}
                          data-tour={group === report.groups[0] && i === 0 && e.id === item.proof[0] ? "workspace-first-result" : undefined}
                          data-kind={fact.kind}
                          aria-pressed={active === e.id}
                          aria-label={`${report.kind === "pitch_comparison" ? "Play" : "Open"} ${item.entity} · ${fact.label} · ${locator(e)}`}
                          onClick={() => onSelect(e, report.kind === "pitch_comparison")}
                        >
                          {fact.kind === "product" && <img src={evidenceImage(e.thumbnail)} alt="" loading="lazy" />}
                          <span><small>{fact.label}</small>{fact.quote ?? e.observation}</span>
                          <time>{locator(e)}</time>
                        </button>
                      );
                    })}
                  </div>
                )}
                {item.missing && (
                  <p>
                    <strong>To verify</strong> · {item.missing}
                  </p>
                )}
                {item.frame_review && (
                  <p>
                    <strong>{item.evidence_status || "Frame review"}</strong> ·{" "}
                    {item.frame_review}
                  </p>
                )}
                {item.next_action && (
                  <p>
                    <strong>Next shift</strong> · {item.next_action}
                  </p>
                )}
                <div
                  className={
                    report.kind === "sequence"
                      ? "corpus-cites corpus-timeline"
                      : "corpus-cites"
                  }
                >
                  {item.proof.filter((id) => !factIds.has(id)).map((id) => {
                    const e = report.citations[id];
                    return (
                      e && (
                        <button
                          key={id}
                          type="button"
                          data-tour={
                            group === report.groups[0] && i === 0 && id === item.proof[0]
                              ? "workspace-first-result"
                              : undefined
                          }
                          data-testid="corpus-citation"
                          aria-pressed={active === id}
                          aria-label={`Open ${item.entity} · ${locator(e)} · ${e.basis}`}
                          title={e.title}
                          onClick={() => onSelect(e)}
                        >
                          {e.basis === "Camera alert" ? e.title + " · " : ""}
                          {locator(e)} ·{" "}
                          {report.kind === "sequence" ? e.observation : e.basis}
                        </button>
                      )
                    );
                  })}
                </div>
              </article>
            );
          })}
        </section>
      ))}
      <p className="corpus-scope">{report.note}</p>

      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export async function saveEvidence(
  e: Evidence,
  decision: string,
  reason: string,
  start: number | null,
  end: number | null,
  thesis: string,
) {
  return apiFetch("/v1/workspace/outputs", {
    body: {
      evidence_id: e.id,
      title: e.entity,
      decision,
      rationale: reason || e.observation.slice(0, 1500),
      thesis,
      start_s: start,
      end_s: end,
    },
  });
}

export function AskCorpusResults({
  report,
  company,
  onSelect,
}: {
  report: CorpusAnswer;
  company: Company;
  onSelect?: (id: string) => void;
}) {
  const [selected, setSelected] = useState<Evidence | undefined>(
    Object.values(report.citations)[0],
  );
  const [notice, setNotice] = useState("");
  const [playback, setPlayback] = useState(0);
  const [compact, setCompact] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const isSceneList = report.kind === "scene_list" || report.kind === "pitch_comparison";
  useEffect(() => {
    if (!isSceneList) return;
    const viewport = window.matchMedia("(max-width: 1000px)");
    const measure = () => setCompact(viewport.matches);
    measure();
    viewport.addEventListener("change", measure);
    return () => viewport.removeEventListener("change", measure);
  }, [isSceneList]);
  const inspector = selected && (
    <>
      <EvidenceView
        key={selected.id + "-" + playback}
        autoPlay={playback > 0}
        e={selected}
        company={company}
        onSave={async (e, decision, reason, a, b) => {
          await saveEvidence(
            e,
            decision,
            reason,
            a,
            b,
            report.thesis ||
              (company.pitches ? report.search_question || "" : ""),
          );
          setNotice(`${decision} saved.`);
          window.dispatchEvent(new Event("workspace:saved"));
        }}
      />
      <p className="save-status" role="status">
        {notice}
      </p>
    </>
  );
  return (
    <div ref={list} className="company-workspace corpus-split">
      <CorpusResults
        report={report}
        active={selected?.id}
        onSelect={(e, play) => {
          setPlayback((n) => (play ? n + 1 : 0));
          setSelected(e);
          onSelect?.(e.id);
          setNotice("");
        }}
      />
      {isSceneList && compact ? (
        <div className="ranked-scene-dialog">
          <Drawer
            open={playback > 0}
            title={selected?.sequence_name || selected?.entity}
            onClose={() => {
              setPlayback(0);
              list.current
                ?.querySelector<HTMLButtonElement>(
                  '.ranked-scene button[aria-pressed="true"], button[data-pitch-fact][aria-pressed="true"]',
                )
                ?.focus();
            }}
          >
            {inspector}
          </Drawer>
        </div>
      ) : (
        inspector && (
          <div className={isSceneList ? "scene-inspector" : undefined}>
            {inspector}
          </div>
        )
      )}
    </div>
  );
}
