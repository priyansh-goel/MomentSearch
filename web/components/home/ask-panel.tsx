"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CornerDownLeft } from "lucide-react";
import { companyForPreset } from "@/lib/company-workspaces";
import { useStore } from "@/lib/store";
import { ASK_COST_MICRO, CLIPS_ONLY_COST_MICRO } from "@/lib/meters";
import { suggestionsFor } from "@/lib/library";
import { usd, plural, hoursMinutes } from "@/lib/format";
import { Button, Segmented, cx } from "@/components/ui/ui";

/** The quick ask box. Hands off to /ask, which does the retrieval and the billing. */
export function AskPanel() {
  const router = useRouter();
  const { state } = useStore();
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"answer" | "clips">("answer");
  const ready = state.videos.filter((v) => v.status === "ready");
  const seconds = ready.reduce((a, v) => a + v.durationS, 0);
  const empty = ready.length === 0;
  const cost = mode === "answer" ? ASK_COST_MICRO : CLIPS_ONLY_COST_MICRO;
  // The first suggestion is the placeholder, so the chips start from the second.
  const company = companyForPreset(state.preset);
  const suggestions = company
    ? mode === "answer" ? [company.prompts[0], ...company.analysisPrompts.slice(0, 2), company.prompts[1]] : company.prompts
    : suggestionsFor(state.videos, mode, 4);

  const go = (text: string) => {
    const t = text.trim();
    if (!t || empty) return;
    router.push(`/ask?q=${encodeURIComponent(t)}${mode === "clips" ? "&mode=clips" : ""}`);
  };

  return (
    <div data-tour="home-ask" className="flex h-full flex-col">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-[15px] font-semibold leading-[22px] text-ink">Ask your library</h2>
          <p className="text-[13px] text-ink-2">
            {empty
              ? "Add a video first. Questions only search footage you've indexed."
              : mode === "answer" && company?.documents
                ? `Search ${plural(ready.length, "video")}, ${company.documents}.`
                : `Searches ${plural(ready.length, "video")} and ${hoursMinutes(seconds)} of footage, down to the second.`}
          </p>
        </div>
        <Segmented
          size="sm"
          value={mode}
          onChange={setMode}
          options={[
            { value: "answer", label: "Answer" },
            { value: "clips", label: "Clips only" },
          ]}
        />
      </div>

      <form
        className={cx(
          "mt-4 flex items-center gap-2 rounded-lg bg-white p-1.5 pl-4 shadow-btn transition-shadow focus-within:shadow-[0_0_0_1px_var(--color-accent),0_0_0_4px_rgb(85_70_255/0.14)]",
          empty && "opacity-60",
        )}
        onSubmit={(e) => {
          e.preventDefault();
          go(q);
        }}
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          disabled={empty}
          placeholder={suggestions[0] ?? (mode === "clips" ? "Describe a moment to find" : "Ask anything about your videos")}
          className="h-10 min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3"
          aria-label="Question"
        />
        <span className="shrink-0 px-1 text-[12.5px] tnum text-ink-3">{usd(cost)}</span>
        <Button variant="primary" size="lg" type="submit" disabled={empty || !q.trim()} iconRight={<CornerDownLeft size={14} className="opacity-70" />}>
          {mode === "answer" ? "Ask" : "Find clips"}
        </Button>
      </form>


      {!empty && (
        <div className="mt-auto flex flex-wrap gap-1.5 pt-4">
          {suggestions.slice(1).map((s) => (
            <button
              key={s}
              onClick={() => go(s)}
              className="max-w-full truncate rounded-full border border-line bg-white px-3 py-1 text-left text-[12.5px] text-ink-2 transition-colors hover:border-line-2 hover:bg-wash hover:text-ink"
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
