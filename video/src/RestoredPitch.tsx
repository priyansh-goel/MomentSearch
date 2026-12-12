import React from "react";
import { Sequence } from "remotion";
import { RestoredOpening } from "./scenes/RestoredOpening";
import { DocumentEvidence } from "./scenes/SourceEvidence";
import { SearchCost } from "./scenes/SearchCost";
import { Finale } from "./scenes/Finale";
import { FPS } from "./theme";
import { RecordedFilm, type FilmScene } from "./RecordedFilm";

const frames = (seconds: number) => Math.round(seconds * FPS);
export const restoredFrames = frames(180);
const scenes: FilmScene[] = [
  {start: 0, content: <RestoredOpening/>},
  {start: 18, transition: "chapter", content: {clip: "ui-speech", chapter: "Audio search", zoom: 1.08, origin: "62% 55%", captions: [
    {at: 0, text: "Find a phrase in *the original recording.*", sub: "Search the review transcript for “voice filters.”"},
    {at: 6.8, text: "“We have *voice filters.*”", sub: "ShortCircuit · Fosi C3 review · 04:35"},
  ]}},
  {start: 29, content: {clip: "ingest", from: 2.4, chapter: "Library", captions: [
    {at: 0, text: "Add a recording *by file or link.*"},
  ]}},
  {start: 32.3, content: {clip: "montage-query", chapter: "Scene search", zoom: 1.08, origin: "28% 35%", captions: [
    {at: 0, text: "Find ten clips for an *International Dance Day* montage."},
  ]}},
  {start: 39.9, content: {clip: "montage-select", chapter: "International Dance Day montage", zoom: 1.2, origin: "57% 50%", captions: [
    {at: 0, text: "*Ten scenes* from ten recordings.", sub: "Play any result at the matched moment."},
    {at: 3.6, text: "The outdoor ensemble from *Ghungroo.*", sub: "War · 01:13"},
    {at: 7.6, text: "Then the group under string lights in *Jimikki Kammal.*", sub: "Velipadinte Pusthakam · 02:13"},
    {at: 13.1, text: "Keep *these five seconds* for the montage.", sub: "02:13–02:18 · Source timestamp and publisher credit stay with the cut."},
    {at: 19.3, text: "Saved to *the editorial collection.*"},
  ]}},
  {start: 60.9, content: {clip: "ui-photo", chapter: "Image search", zoom: 1.08, origin: "33% 43%", captions: [
    {at: 0, text: "“Which room shows *two separate beds?*”"},
  ]}},
  {start: 64, content: {clip: "ui-photo", from: 13.1, chapter: "Image search", zoom: 1.14, origin: "64% 55%", captions: [
    {at: 0, text: "*Two twin beds,* with a nightstand between them.", sub: "Grand Hyatt Goa · Photo 2"},
  ]}},
  {start: 71.5, content: {clip: "doc", rate: .86, chapter: "Document search", zoom: 1.1, origin: "63% 58%", captions: [
    {at: 0, text: "Which brands sell *by subscription?*", sub: "Open the Manpacks citation in the answer."},
  ]}},
  {start: 79.5, transition: "chapter", content: <DocumentEvidence/>},
  {start: 84.5, transition: "chapter", content: {clip: "handover", chapter: "Review and handover", captions: [
    {at: 0, text: "The camera flagged *a possible pair of scissors.*", sub: "The shift brief links the observation to its footage."},
  ]}},
  {start: 90.5, content: {clip: "handover-play", chapter: "Review and handover", zoom: 1.13, origin: "68% 57%", captions: [
    {at: 0, text: "Open the frame. It’s *a hand gripper.*", sub: "A mug of pens sits beside it."},
  ]}},
  {start: 95.5, content: {clip: "brief", chapter: "Review and handover", captions: [
    {at: 0, text: "Save the finding and *flag the alert for review.*"},
  ]}},
  {start: 99.5, transition: "chapter", content: {clip: "camera", chapter: "Live monitoring", captions: [
    {at: 0, text: "Watch for *phone use* on a live camera.", sub: "Choose a camera and set a rule for this workstation."},
  ]}},
  {start: 107.5, content: {clip: "alerts", chapter: "Live monitoring", zoom: 1.08, origin: "48% 68%", captions: [
    {at: 0, text: "When the rule fires, *open the footage.*", sub: "The alert log preserves the camera, time and captured moment."},
  ]}},
  {start: 115.5, content: {clip: "meter", chapter: "Live monitoring", zoom: 1.1, origin: "82% 44%", captions: [
    {at: 0, text: "Each camera records *its watched minutes.*"},
  ]}},
  {start: 120, content: {clip: "apex-query", chapter: "Workshop camera", zoom: 1.06, origin: "32% 44%", captions: [
    {at: 0, text: "“Show me when a *cup was beside the drawings.*”"},
  ]}},
  {start: 124.4, content: {clip: "apex-result", chapter: "Workshop camera", zoom: 1.12, origin: "64% 60%", captions: [
    {at: 0, text: "The result points to *five seconds in.*"},
  ]}},
  {start: 128.8, content: {clip: "apex-frame", chapter: "Workshop camera", zoom: 1.14, origin: "66% 68%", captions: [
    {at: 0, text: "Open the *cited frame.*", sub: "Workshop camera · 00:05"},
  ]}},
  {start: 132.2, content: {clip: "apex-play", rate: .91, chapter: "Workshop camera", zoom: 1.14, origin: "66% 68%", captions: [
    {at: 0, text: "There’s the cup, *right beside the drawings.*"},
  ]}},
  {start: 138, content: {clip: "ui-receipt", from: 1, chapter: "Usage-based billing", zoom: 1.11, origin: "54% 70%", captions: [
    {at: 0, text: "What did *that answer* cost?", sub: "Open its receipt to see both charges.", stripe: "Meters"},
  ]}},
  {start: 144, transition: "chapter", content: <SearchCost/>},
  {start: 151.7, transition: "chapter", content: {clip: "ui-billing", from: 5.9, chapter: "Billing", captions: [
    {at: 0, text: "Follow the *$0.002 retrieval* into the ledger.", stripe: "Meters"},
    {at: 3.2, text: "The event timeline shows *delivery to Stripe.*", stripe: "Meter events"},
  ]}},
  {start: 159.7, content: {clip: "ui-billing", from: 26.1, chapter: "Billing", captions: [
    {at: 0, text: "Credits cover the invoice. *Amount due: $0.00.*", sub: "$4.00 in usage · $4.00 in credits", stripe: "Invoicing"},
  ]}},
  {start: 165, transition: "chapter", content: {clip: "montage-saved", rate: .78, chapter: "Saved selections", zoom: 1.06, origin: "60% 52%", captions: [
    {at: 0, text: "Back to *the five seconds we saved.*", sub: "Dance Day montage · Jimikki Kammal · 02:13–02:18"},
    {at: 6.3, text: "The saved cut keeps its *source and time range.*", sub: "Velipadinte Pusthakam · 02:13–02:18"},
  ]}},
  {start: 176.5, transition: "chapter", content: <Sequence from={-frames(8.1)} layout="none"><Finale/></Sequence>},
];

export function RestoredPitch() {
  return <RecordedFilm scenes={scenes}/>;
}
