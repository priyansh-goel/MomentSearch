"use client";

import Link from "next/link";
import { BookOpen, CircleHelp, Search } from "lucide-react";
import { useStore } from "@/lib/store";
import { Kbd } from "@/components/ui/ui";
import { openPalette } from "./command-palette";

export function Topbar() {
  const { state } = useStore();
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-4 border-b border-line bg-white/95 px-8 backdrop-blur">
      <button
        onClick={() => openPalette()}
        className="flex h-8 w-[420px] items-center gap-2 rounded-md bg-wash px-3 text-left text-[13.5px] text-ink-3 transition-colors hover:bg-wash-2"
      >
        <Search size={15} />
        <span className="flex-1">Search pages or ask your videos</span>
        <Kbd>⌘</Kbd>
        <Kbd>K</Kbd>
      </button>
      <div className="ml-auto flex items-center gap-1">
        {!state.online && (
          <span className="mr-2 inline-flex h-6 items-center gap-1.5 rounded-full bg-bad-bg px-2.5 text-[12px] font-medium text-bad">Network off</span>
        )}
        <Link href="/developers/docs" className="flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[13.5px] font-medium text-ink-2 hover:bg-wash hover:text-ink">
          <BookOpen size={15} /> Docs
        </Link>
        <Link href="/settings" className="flex h-8 w-8 items-center justify-center rounded-md text-ink-2 hover:bg-wash hover:text-ink" aria-label="Help and settings">
          <CircleHelp size={16} />
        </Link>
      </div>
    </header>
  );
}
