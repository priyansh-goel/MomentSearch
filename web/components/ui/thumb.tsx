"use client";

import { useEffect, useState } from "react";
import { Film } from "lucide-react";
import { cx } from "./ui";

/**
 * A real video still (poster or segment thumbnail) in the same 16:9 footprint
 * the console has always used. Falls back to a quiet dark tile if the image is missing.
 */
export function Thumb({ src, alt = "", className, rounded = true, style }: { src?: string | null; alt?: string; className?: string; rounded?: boolean; style?: React.CSSProperties }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return (
    <div className={cx("relative overflow-hidden bg-[#14161d]", rounded && "rounded-md", className)} style={{ aspectRatio: "16 / 9", ...style }}>
      {src && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={alt} loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-white/25">
          <Film size={18} />
        </div>
      )}
    </div>
  );
}
