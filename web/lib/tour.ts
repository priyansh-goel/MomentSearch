import type { Company } from "./company-workspaces";

export type TourKind = "product" | "company";

export type TourSpot = {
  target: string;
  title: string;
  body: string;
  advance?: "click";
  clickOn?: string;
  opensNext?: boolean;
  waiting?: string;
  completeOn?: "workspace:searched" | "workspace:saved" | "workspace:brief-saved";
};

export type TourStep = {
  id: string;
  title: string;
  href: string;
  summary: string;
  say: string;
  spots: TourSpot[];
};

/** The original six product stops. The public tour uses Apex footage. The reviewer
 * preset, available from Settings, keeps its own library and examples. */
function productSteps(company?: Company): TourStep[] {
  const question = company?.prior[0] ?? "Which car won the Corvette ZR1X vs Ferrari SF90 drag race, and by how much?";
  const moment = company?.prompts[1] ?? "a foldable phone being opened";
  return [
    {
      id: "home", title: "A video library, ready to question", href: "/",
      summary: "Open Ask from the account dashboard.",
      say: company ? `This is ${company.name}’s indexed video library. The shift supervisor can search it from Home.` : "The sample library is indexed and ready to search.",
      spots: [
        { target: "home-ask", title: "Search across your videos", body: "Ask a question about the library, or switch to Clips only and describe a scene." },
        { target: "nav-ask", title: "Ask your videos", body: "Click Ask to open a question about this library.", advance: "click", opensNext: true },
      ],
    },
    {
      id: "ask", title: "Ask the library a question", href: "/ask?tour=1&q=" + encodeURIComponent(question),
      summary: "Play the evidence behind a written answer.",
      say: `I’ll ask “${question}” and open a citation to check the footage.`,
      spots: [
        { target: "ask-moments", title: "Moments first", body: "These are the clips behind the answer. Each card shows where the moment starts.", waiting: "Opening the matching clips…" },
        { target: "ask-answer", title: "An answer with sources", body: "Click a numbered citation to play the moment that supports it.", advance: "click", waiting: "Writing the answer…" },
      ],
    },
    {
      id: "moments", title: "Find a moment by what’s on screen", href: "/ask?tour=1&mode=clips&q=" + encodeURIComponent(moment),
      summary: "Find a shot by describing what the camera sees.",
      say: `I’ll search for “${moment}” and compare the matching shots.`,
      spots: [
        { target: "ask-mode", title: "Clips only", body: "Describe something you remember seeing to find it across the library." },
        { target: "ask-moments", title: "Found by what’s on screen", body: "Select a clip card to play the matching scene.", advance: "click", waiting: "Searching for matching shots…" },
      ],
    },
    {
      id: "library", title: "Open a video", href: "/library",
      summary: "Follow a transcript to the exact moment in a recording.",
      say: "I can open the original video and use a line of its transcript to jump to the relevant moment.",
      spots: [
        { target: "library-list", title: "The library", body: "Click a video title to open its recording and transcript.", advance: "click" },
        { target: "video-transcript", title: "Search the transcript", body: "Select a line to jump to that part of the video.", waiting: "Open a video from the list." },
      ],
    },
    {
      id: "live", title: "Watch live cameras", href: "/live",
      summary: "Watch a sample feed and inspect the clip saved with an alert.",
      say: "A sample feed plays recorded footage through the live camera pipeline. Its alerts link to the recorded event.",
      spots: [
        { target: "live-add-sample", title: "Add a camera", body: "Click Add sample feed to put a recorded feed on the camera wall.", advance: "click" },
        { target: "live-wall", title: "Watch the feed", body: "The camera draws boxes around the objects it detects.", waiting: "Starting the camera…" },
        { target: "live-alerts", title: "Every alert is a clip", body: "Open an alert to review the footage that triggered it." },
        { target: "live-meter", title: "Stop the sample camera", body: "Select the sample you just added and click Remove when you finish watching.", advance: "click", clickOn: "live-remove", waiting: "Select a sample camera to see its meter." },
      ],
    },
    {
      id: "billing", title: "Check your usage", href: "/billing",
      summary: "See the usage and credit on this account.",
      say: "The invoice groups usage by meter. The credit grants show what covers it.",
      spots: [
        { target: "billing-invoice", title: "This month’s invoice", body: "See the cost of searches, answers and watched minutes for this billing period." },
        { target: "billing-credits", title: "Paid from credit", body: "Your balance covers usage first. You can add credit here when it runs low." },
      ],
    },
  ];
}

/** Each stop names a real control and has a URL that also works on refresh or
 * when opened directly from the step checklist. */
function companySteps(c: Company): TourStep[] {
  const titan = c.flow === "pitches";
  const handover = c.flow === "brief";
  const timing = c.flow === "timing";
  const brief = handover || timing;
  const first = c.example;
  const saved = "Saved work";
  return [
    {
      id: "home", title: c.task, href: "/", summary: c.intro, say: c.script[0],
      spots: [
        { target: "home-ask", title: c.task, body: c.intro },
        { target: "nav-ask", title: "Open Ask", body: "Ask a question in plain language and inspect the evidence in the answer.", advance: "click", opensNext: true },
      ],
    },
    {
      id: "search", title: timing ? "Review departure times" : handover ? "Prepare the shift brief" : titan ? "Screen the pitches" : "Find the evidence", href: "/ask",
      summary: first, say: c.script[1],
      spots: [
        { target: "workspace-query", title: timing ? "Compare the movement records" : handover ? "Review the shift" : titan ? "Edit the investment thesis" : "Search the footage", body: timing ? "Ask which departures ran latest against schedule." : titan ? "Enter what the fund looks for. Each match groups the evidence for one startup." : handover ? "Ask which issues need attention and open the cited camera clips." : "Describe what someone should be able to see in the shot." },
        { target: "workspace-prompt", title: timing ? "Rank late departures" : handover ? "Prepare the security brief" : titan ? "Try the retailer thesis" : "Try the first search", body: `Select “${first}” to see the matches.`, advance: "click", completeOn: "workspace:searched" },
      ],
    },
    {
      id: "evidence", title: "Review and save the evidence", href: "/ask?tour=1&review=1&q=" + encodeURIComponent(first),
      summary: timing ? "Open a departure and compare its published times." : handover ? "Play the flagged clip, review the next-shift check and save the full handover." : `Open a citation and choose “${c.action}”.`, say: c.script[2],
      spots: [
        { target: "workspace-first-result", title: titan ? "Open the first startup" : "Open the first result", body: timing ? "Open the service date to inspect the schedule and recorded departure." : "Select the first match to inspect its source and time range.", advance: "click", waiting: "Finding the first match…" },
        { target: "workspace-screen", title: timing ? "Inspect the publisher record" : "Play the evidence", body: c.playbackCue, advance: "click", clickOn: timing ? "workspace-record" : "workspace-play", waiting: "Open the first result to inspect its source." },
        { target: brief ? "workspace-save-brief" : "workspace-decision", title: handover ? "Save shift handover" : c.action, body: timing ? "Save the review with its service dates and source records." : handover ? "Save the complete brief, including the camera evidence and next-shift checks." : titan ? "Add a partner note explaining the fit, then shortlist the startup with its evidence." : `Check the in and out points, add a review note, then choose “${c.action}”.`, advance: "click", completeOn: brief ? "workspace:brief-saved" : "workspace:saved" },
      ],
    },
    {
      id: "saved", title: saved, href: "/ask?q=" + encodeURIComponent("Show my saved work"),
      summary: handover ? "Reopen the saved shift handover and its cited footage." : `Reopen the saved ${c.decision.toLowerCase()} and its source.`, say: c.script[3],
      spots: [
        { target: brief ? "workspace-saved-brief" : "workspace-saved-result", title: handover ? "Reopen the shift handover" : `Open the ${c.decision.toLowerCase()}`, body: `Select a saved entry to reopen its evidence and review note.`, advance: "click", waiting: "Saved entries appear here after you save a result." },
      ],
    },
  ];
}

export function tourSteps(kind: TourKind, company?: Company): TourStep[] {
  return kind === "company" && company ? companySteps(company) : productSteps(company);
}
