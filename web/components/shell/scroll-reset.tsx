"use client";

import { useEffect } from "react";

/**
 * The console layout mounts only when you arrive from outside it (checkout,
 * portal, hosted invoice). Start those arrivals at the top, unless the
 * link names a section (like /settings#demo): then go there once it has rendered.
 */
export function ScrollReset() {
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) {
      window.scrollTo(0, 0);
      return;
    }
    // The page fills in after the first state load, so wait briefly for the section to exist.
    let tries = 0;
    const timer = window.setInterval(() => {
      const el = document.getElementById(id);
      if (el || ++tries > 40) {
        window.clearInterval(timer);
        el?.scrollIntoView({ block: "start" });
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, []);
  return null;
}
