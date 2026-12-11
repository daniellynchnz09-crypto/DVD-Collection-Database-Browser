import { networkInterfaces } from "node:os";
import type { NextConfig } from "next";

/** This PC's own IPv4 addresses (Wi-Fi, Ethernet, ...), so the dev site works when opened by
 * LAN address. Only this machine's addresses - not a whole subnet - and only dev uses them. */
function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((a) => a !== undefined && a.family === "IPv4" && !a.internal)
    .map((a) => a!.address);
}

// Supabase project host for Storage signed URLs - read from env so the private and public
// builds (different projects) each allow only their own host.
const supabaseHost = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname;
  } catch {
    return null;
  }
})();

const nextConfig: NextConfig = {
  // @danflix/shared and @danflix/backend both ship TS source (no build step), so Next
  // needs to transpile both - @danflix/backend was missing here (found live 2026-09-14:
  // a real fix to scanResolver.ts, which lives in @danflix/backend, silently never took
  // effect in the running dev server because of this exact gap), which is a much easier
  // mistake to make than it sounds - a route can import @danflix/backend and even
  // typecheck/compile fine while still serving a stale cached copy at runtime, since the
  // untranspiled package just isn't in Turbopack's watched dependency graph at all.
  transpilePackages: ["@danflix/shared", "@danflix/backend"],

  // Dev only: Next 16 blocks its dev scripts for any origin but localhost, so the site opened
  // on the phone over the LAN (the same address the scanner app uses) rendered but never
  // hydrated - links worked, the Back button and search didn't (found 2026-10-06). It was a
  // hard-coded IP until 2026-12-12, when the PC's address changed (.70 -> .146) and the same
  // dead/slow Back button came back; now it's this machine's own LAN addresses, read at startup.
  allowedDevOrigins: lanAddresses(),

  // Baseline response headers for every page and route (2026-10-07 security pass, ahead of the
  // public Vercel deploy): no MIME sniffing, no framing by other sites (the taste-profile edit
  // buttons could otherwise be clickjacked once the passcode is in sessionStorage), and no full
  // URLs leaked to other sites in the Referer header.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },

  images: {
    // Nothing goes through the optimizer at the moment: TMDb posters come pre-sized and Storage
    // photos are served as they are (lib/catalog/images.ts, 2026-10-09). The allow-list stays
    // tight so the optimizer can't be used as an open image proxy, and anything that does use it
    // later is kept for a month rather than re-converted (each conversion counts against
    // Vercel's free monthly allowance).
    minimumCacheTTL: 2678400,
    remotePatterns: [
      ...(supabaseHost
        ? [{ protocol: "https" as const, hostname: supabaseHost, pathname: "/storage/v1/object/sign/**" }]
        : []),
      { protocol: "https", hostname: "image.tmdb.org", pathname: "/t/p/**" },
    ],
  },
};

export default nextConfig;
