import { Sidebar } from "@/components/shell/sidebar";
import { Topbar } from "@/components/shell/topbar";
import { MeterStrip } from "@/components/shell/meter-strip";
import { CommandPalette } from "@/components/shell/command-palette";
import { ScrollReset } from "@/components/shell/scroll-reset";

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-white">
      <Sidebar />
      <div className="pl-[232px]">
        <Topbar />
        <MeterStrip />
        <main className="mx-auto w-full max-w-[1240px] px-8 pb-20 pt-7">{children}</main>
      </div>
      <CommandPalette />
      <ScrollReset />
    </div>
  );
}
