"use client";

import { usePathname } from "next/navigation";
import { Tabs } from "@/components/ui/ui";

export function DevTabs() {
  const p = usePathname();
  const value = p.startsWith("/developers/docs") ? "docs" : p.startsWith("/developers/logs") ? "logs" : "keys";
  return (
    <Tabs
      value={value}
      tabs={[
        { value: "keys", label: "API keys", href: "/developers" },
        { value: "docs", label: "Docs", href: "/developers/docs" },
        { value: "logs", label: "Logs", href: "/developers/logs" },
      ]}
    />
  );
}

export function maskKey(secret: string) {
  // The API only ever sends keys already masked ("ms_test_…abcd").
  if (secret.includes("…")) return secret;
  return `${secret.slice(0, 15)}…${secret.slice(-4)}`;
}
