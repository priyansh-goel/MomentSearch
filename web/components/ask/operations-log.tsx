"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Bookmark, ChevronRight, Upload } from "lucide-react";
import { apiFetch, apiUpload, videoFileUrl } from "@/lib/api";
import { stamp, type Evidence, type CorpusAnswer } from "@/lib/workspace-types";
import { Button } from "@/components/ui/ui";

export function ImportOperationsLog() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setNotice("");
    try {
      const result = await apiUpload<{ records: number; changed: number }>(
        "/v1/workspace/operations-logs",
        new FormData(form),
      );
      setNotice(
        `${result.records} records read · ${result.changed} updated. You can ask about this log now.`,
      );
      form.reset();
      window.dispatchEvent(new Event("operations:imported"));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Could not import the log.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="mt-3 text-[13px]">
      <summary className="w-fit cursor-pointer text-accent">
        Import an operations log
      </summary>
      <form
        onSubmit={upload}
        className="mt-3 grid max-w-xl gap-3 rounded-lg border border-line p-4"
      >
        <p>
          Upload a CSV or JSON array. Each event needs <code>operation_id</code>
          , <code>event</code> and a scheduled or actual timestamp (
          <code>scheduled_at</code>, <code>actual_at</code>) with its UTC
          offset.
        </p>
        <p>
          To correct an event, reuse its log name, operation ID and event name.
          A <code>record_id</code> distinguishes repeated events in one
          operation.
        </p>
        <label>
          Log name{" "}
          <input
            name="name"
            className="ml-2 rounded border border-line p-1.5"
            placeholder="Defaults to filename"
          />
        </label>
        <label>
          Publisher{" "}
          <input
            name="publisher"
            className="ml-2 rounded border border-line p-1.5"
            placeholder="Optional"
          />
        </label>
        <input
          type="file"
          name="file"
          accept=".csv,.json"
          aria-label="Operations log file"
          required
        />
        <div>
          <Button type="submit" disabled={busy}>
            <Upload size={14} />
            {busy ? "Importing…" : "Import log"}
          </Button>
        </div>
        {notice && (
          <p role="status">
            {notice}{" "}
            <a href="/library?view=logs" className="text-accent underline">
              View operations logs
            </a>
          </p>
        )}
      </form>
    </details>
  );
}

function Timestamp({ value }: { value?: string | null }) {
  if (!value) return <>—</>;
  return (
    <time dateTime={value} title={value}>
      {value.slice(11, 19).replace(/:00$/, "")}
      <small className="block text-ink-2">
        UTC{value.match(/[+-]\d\d:\d\d$/)?.[0] ?? "+00:00"}
      </small>
    </time>
  );
}

function intervalText(seconds: number) {
  const absolute = Math.abs(seconds);
  const minutes = Math.floor(absolute / 60);
  const remainder = Number((absolute % 60).toFixed(2));
  const parts = [];
  if (minutes) parts.push(minutes + " min");
  if (remainder || !minutes) parts.push(remainder + " s");
  return parts.join(" ");
}

export function TimingReview({
  report,
  saved = false,
  onSelect,
}: {
  report: CorpusAnswer;
  saved?: boolean;
  onSelect?: (id: string) => void;
}) {
  const items = report.groups.flatMap((group) => group.items);
  const elapsed =
    report.metric === "elapsed" || items.some((i) => i.proof.length === 2);
  const [selected, setSelected] = useState(items.length ? 0 : -1);
  const [kept, setKept] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const active = items[selected];
  const records = (active?.proof ?? [])
    .map((id) => report.citations[id])
    .filter((e) => e?.record);
  const first = records[0]?.record?.video;
  const last = records.at(-1)?.record?.video;
  const end =
    last && first && last.offset_s > first.offset_s
      ? last.offset_s
      : first?.end_s;
  async function save() {
    setSaving(true);
    try {
      await apiFetch("/v1/workspace/briefs/" + report.brief_id + "/save", {
        body: {},
      });
      setKept(true);
      window.dispatchEvent(new Event("workspace:brief-saved"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save this review.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <section
      className="company-workspace"
      data-testid="corpus-answer"
      data-kind="timing_review"
      aria-label={report.title}
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold">{report.title}</h3>
          <p className="text-sm text-ink-2">{report.scope}</p>
        </div>
        {report.brief_id && (
          <Button
            data-tour="workspace-save-brief"
            data-testid="save-brief"
            onClick={save}
            disabled={kept || saving}
          >
            <Bookmark size={15} />
            {kept ? "Review saved" : saving ? "Saving…" : "Save review"}
          </Button>
        )}
      </div>
      <p className="mb-4 text-[15px] font-medium">{report.headline}</p>
      {items.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-ink-2">
              <tr>
                <th className="p-2">Operation</th>
                <th>{elapsed ? "Start" : "Scheduled"}</th>
                <th>{elapsed ? "End" : "Recorded"}</th>
                <th>{elapsed ? "Interval" : "Variance"}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, i) => {
                const r = report.citations[item.proof[0]]?.record;
                const endRecord = report.citations[item.proof.at(-1)!]?.record;
                const secs = item.seconds ?? 0;
                return (
                  <tr
                    key={item.proof.join("/")}
                    data-testid="corpus-finding"
                    className="border-t border-line"
                  >
                    <td className="p-2">
                      <button
                        data-testid="corpus-citation"
                        data-tour={
                          i === 0 ? "workspace-first-result" : undefined
                        }
                        className="flex items-center gap-1 text-left font-medium text-accent"
                        aria-expanded={selected === i}
                        onClick={() => {
                          setSelected(i);
                          onSelect?.(item.proof[0]);
                        }}
                      >
                        <ChevronRight size={14} />
                        {item.entity}
                      </button>
                      <small className="ml-4 text-ink-2">
                        {r?.station} {r?.destination && "→ " + r.destination}
                      </small>
                    </td>
                    <td className="pr-3 tabular-nums">
                      {elapsed && r?.video ? (
                        stamp(r.video.offset_s)
                      ) : (
                        <Timestamp
                          value={elapsed ? r?.actual_at : r?.scheduled_at}
                        />
                      )}
                    </td>
                    <td className="pr-3 tabular-nums">
                      {elapsed && endRecord?.video ? (
                        stamp(endRecord.video.offset_s)
                      ) : (
                        <Timestamp value={endRecord?.actual_at} />
                      )}
                    </td>
                    <td className="pr-2 whitespace-nowrap">
                      {intervalText(secs)}{" "}
                      {item.proof.length === 1
                        ? secs > 0
                          ? "late"
                          : secs < 0
                            ? "early"
                            : "on time"
                        : ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-ink-2">
        {report.note}{" "}
        <a href="/library?view=logs" className="text-accent underline">
          Browse source logs
        </a>
      </p>
      {active && (
        <section
          key={active.proof.join("/")}
          data-testid="evidence-inspector"
          data-tour="workspace-screen"
          className="mt-4 rounded-lg border border-line p-4"
        >
          <h4 className="font-semibold">{active.entity}</h4>
          <p className="mt-1 text-sm">{active.reason}</p>
          {first && end !== undefined && (
            <figure className="mt-3">
              <video
                controls
                preload="metadata"
                className="w-full max-w-2xl"
                src={
                  videoFileUrl(first.id) + "#t=" + first.offset_s + "," + end
                }
                onTimeUpdate={(e) => {
                  if (
                    e.currentTarget.currentTime >= end &&
                    !e.currentTarget.paused
                  )
                    e.currentTarget.pause();
                }}
              />
              <figcaption>
                {first.title} · {stamp(first.offset_s)}–{stamp(end)}
              </figcaption>
            </figure>
          )}
          {records.map((e) => (
            <div key={e.id} className="mt-3 text-sm">
              <strong>{e.publisher}</strong> · {e.record!.ref}
              <details>
                <summary
                  className="w-fit cursor-pointer text-accent"
                  data-tour="workspace-record"
                >
                  Inspect original record
                </summary>
                <pre className="my-2 overflow-auto whitespace-pre-wrap rounded bg-wash p-3 text-xs">
                  {JSON.stringify(e.record!.raw, null, 2)}
                </pre>
                {e.url && (
                  <a
                    href={e.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-accent underline"
                  >
                    Open publisher source
                  </a>
                )}
              </details>
            </div>
          ))}
        </section>
      )}
      {error && (
        <p role="alert" className="text-bad">
          {error}
        </p>
      )}
    </section>
  );
}

export type LogSource = {
  id: string;
  title: string;
  publisher: string;
  records: number;
};

export function useOperationsLogs(accountId: string) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    owner: string;
    logs: LogSource[];
    error?: string;
  }>();
  useEffect(() => {
    const refresh = () => setRevision((v) => v + 1);
    window.addEventListener("operations:imported", refresh);
    return () => window.removeEventListener("operations:imported", refresh);
  }, []);
  useEffect(() => {
    if (!accountId) return;
    let active = true;
    apiFetch<{ logs: LogSource[] }>("/v1/workspace/operations-logs")
      .then((r) => {
        if (active) setResult({ owner: accountId, logs: r.logs });
      })
      .catch((e) => {
        if (active) setResult({ owner: accountId, logs: [], error: e.message });
      });
    return () => {
      active = false;
    };
  }, [accountId, revision]);
  return result?.owner === accountId ? result : undefined;
}

export function LibraryLogs({ logs }: { logs: LogSource[] }) {
  const [source, setSource] = useState("");
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<Evidence[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setRows([]);
    setMore(false);
    setError("");
    if (source)
      apiFetch<{ rows: Evidence[]; more: boolean }>(
        "/v1/workspace/operations-logs/" + source + "?offset=" + offset,
      )
        .then((result) => {
          if (active) {
            setRows(result.rows);
            setMore(result.more);
          }
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    return () => {
      active = false;
    };
  }, [source, offset, logs]);
  return (
    <section className="py-4 text-sm" aria-label="Operations logs">
      {logs.map((s) => (
        <div className="border-b border-line py-2" key={s.id}>
          <button
            className="text-left text-accent"
            aria-expanded={s.id === source}
            onClick={() => {
              setOffset(0);
              setSource(s.id === source ? "" : s.id);
            }}
          >
            {s.title}
          </button>
          <small className="ml-3 text-ink-2">
            {s.publisher} · {s.records} records
          </small>
          {source === s.id && (
            <div className="mt-3 space-y-2">
              {rows.map((e) => (
                <details key={e.id}>
                  <summary className="cursor-pointer">
                    {e.record!.label} · {e.record!.event} · {e.record!.ref}
                  </summary>
                  <p>{e.observation}</p>
                  <pre className="my-2 overflow-auto whitespace-pre-wrap bg-wash p-2 text-xs">
                    {JSON.stringify(e.record!.raw, null, 2)}
                  </pre>
                  {e.url && (
                    <a
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent underline"
                      href={e.url}
                    >
                      Open publisher source
                    </a>
                  )}
                </details>
              ))}
              {error && <p role="alert">{error}</p>}
              <div className="flex gap-4 text-accent">
                {offset > 0 && (
                  <button onClick={() => setOffset(offset - 50)}>
                    Previous records
                  </button>
                )}
                {more && (
                  <button onClick={() => setOffset(offset + 50)}>
                    Next records
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      ))}
      <ImportOperationsLog />
    </section>
  );
}
