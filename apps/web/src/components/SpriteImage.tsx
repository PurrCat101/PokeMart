"use client";

import React, { useState } from "react";
import Image from "next/image";
import { Skeleton, cx } from "./ui";
import { ARTWORK_PATH } from "../lib/artwork";

/**
 * Sprite with a skeleton until it has loaded, so a slow image never shows as an empty box. If the image fails,
 * the skeleton is replaced by the fallback (or nothing), so a broken link does not look like a loading state forever.
 */
export function SpriteImage({
  src,
  size,
  eager,
  className,
  fallback,
}: {
  src: string;
  size: number;
  eager?: boolean;
  className?: string;
  fallback?: React.ReactNode;
}) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");

  if (state === "failed") return fallback ? <>{fallback}</> : null;

  return (
    <span className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      {state === "loading" && <Skeleton className="absolute inset-0 rounded-full" />}
      <Image
        src={src}
        alt=""
        width={size}
        height={size}
        loading={eager ? "eager" : "lazy"}
        unoptimized
        onLoad={() => setState("loaded")}
        onError={() => setState("failed")}
        className={cx(
          // Painted artwork is smoothed; only the small pixel sprites (items) stay crisp.
          !src.includes(ARTWORK_PATH) && "sprite",
          "object-contain transition-[opacity,transform] duration-200 group-hover:scale-105",
          state === "loaded" ? "opacity-100" : "opacity-0", className)}
      />
    </span>
  );
}
