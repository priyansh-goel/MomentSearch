import { loadFont as loadSans } from "@remotion/google-fonts/InstrumentSans";
import { loadFont as loadMono } from "@remotion/google-fonts/JetBrainsMono";

export const sans = loadSans("normal", { weights: ["400", "500", "600", "700"], subsets: ["latin"] }).fontFamily;
export const mono = loadMono("normal", { weights: ["400", "500"], subsets: ["latin"] }).fontFamily;

export const FPS = 30;
export const W = 1920;
export const H = 1080;

export const C = {
  canvas: "#FFFFFF",
  wash: "#F6F7F9",
  bg: "#F3F4F7",
  line: "#E3E6EC",
  ink: "#1A1D2B",
  ink2: "#545969",
  ink3: "#8A8F9E",
  accent: "#5546FF",
  accentTint: "#EEEDFF",
  flash: "#FFC65C",
  ok: "#137A3A",
  okBg: "#E3F6E9",
  bad: "#C2343B",
  badBg: "#FDE8E9",
  night: "#0D0F1C",
  night2: "#171A2E",
  stripe: "#635BFF",
  meters: {
    index: "#257DE0",
    storage: "#00B894",
    retrieval: "#F47230",
    answer: "#6A4CE2",
    clip: "#EE7FAC",
    live: "#C49000",
  },
};

/** The captured console is 1440x810 CSS px (recorded at 2x). */
export const VW = 1440;
export const VH = 810;

/** Where the console window sits in the frame during screen scenes. */
export const WIN = { x: 176, y: 30, w: 1568, h: 882 };
