import Link from "next/link";
import type { PosterCardData } from "@/lib/catalog/types";
import { POSTER_ASPECT } from "@/lib/catalog/display";
import { ImageFrame } from "./ImageFrame";

/**
 * One poster tile: image (or angular placeholder), format badge, title and year. Posters are
 * 2:3; a case photo's frame follows the case's own shape (ImageFrame).
 * Build `card` with toPosterCards() from @/lib/catalog so image priority and links stay
 * consistent across the site.
 */
export function PosterCard({
  card,
  size = "md",
  preload = false,
  stackedCaption = false,
}: {
  card: PosterCardData;
  /** sm = dense grids/search, md = browse rows, lg = featured. */
  size?: "sm" | "md" | "lg";
  preload?: boolean;
  /** Year on one line and the caption in full on the lines below (person pages, 2026-10-28:
   * "as <character> / Director" was cut off on one truncated line). */
  stackedCaption?: boolean;
}) {
  // Scaled by the per-device Poster size setting (--poster-scale, globals.css / lib/preferences.ts).
  const widths = {
    sm: "w-[calc(7rem*var(--poster-scale))] sm:w-[calc(8rem*var(--poster-scale))]",
    md: "w-[calc(8rem*var(--poster-scale))] sm:w-[calc(10rem*var(--poster-scale))]",
    lg: "w-[calc(10rem*var(--poster-scale))] sm:w-[calc(13rem*var(--poster-scale))]",
  } as const;
  // Sized for the Large setting, so a bigger poster never gets a blurry image.
  const sizes = { sm: "160px", md: "(max-width: 640px) 160px, 200px", lg: "(max-width: 640px) 200px, 260px" } as const;

  return (
    <Link href={card.href} className={`group block shrink-0 ${widths[size]} outline-none`} title={card.title}>
      {/* Drop shadow sits on a wrapper: the frame's own clip-path would cut it off. */}
      <div className="case-shadow group-hover:drop-shadow-[0_10px_14px_rgb(0_0_0/0.75)]">
        <ImageFrame
          image={card.image}
          title={card.title}
          aspect={card.aspect ?? POSTER_ASPECT}
          sizes={sizes[size]}
          preload={preload}
          className="clip-corner bg-panel ring-1 ring-rule transition duration-200 ring-inset group-hover:-translate-y-0.5 group-focus-visible:shadow-glow"
        >
          {/* Hover sheen + accent frame */}
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-linear-to-t from-void/70 via-transparent to-transparent opacity-80" />
          <div aria-hidden className="case-glare" />
          <div aria-hidden className="pointer-events-none absolute inset-0 border border-transparent transition-colors group-hover:border-accent/70 group-focus-visible:border-accent" />
          {card.format ? (
            <span className="clip-tab absolute bottom-0 left-0 bg-void/85 px-1.5 py-0.5 font-display text-[10px] font-semibold tracking-[0.14em] text-accent uppercase">
              {card.format}
            </span>
          ) : null}
        </ImageFrame>
      </div>
      <div className="mt-2 px-0.5">
        <p className="line-clamp-2 text-sm leading-tight font-medium text-chrome group-hover:text-accent-hi">{card.title}</p>
        {stackedCaption ? (
          <>
            <p className="label-tech mt-0.5">{card.year || " "}</p>
            {card.caption ? <p className="label-tech mt-0.5 break-words normal-case tracking-wide text-mist">{card.caption}</p> : null}
          </>
        ) : (
          <p className="label-tech mt-0.5 truncate">
            {[card.year, card.caption].filter(Boolean).join(" // ") || " "}
          </p>
        )}
      </div>
    </Link>
  );
}
