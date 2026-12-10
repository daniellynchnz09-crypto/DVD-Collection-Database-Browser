/**
 * Per-browser display settings (Settings > Site settings, 2026-12-01). Kept in localStorage, so
 * each device has its own and nothing is sent to the server. PREFERENCES_BOOT_SCRIPT runs in the
 * page <head> before anything is drawn, so a saved setting never flickers in after load.
 */

export type PosterSize = "small" | "medium" | "large";

export interface Preferences {
  /** Turns off the Home hero's slide-ins and every other animation/transition. */
  reduceMotion: boolean;
  posterSize: PosterSize;
  /** Home row groups to hide (HOME_ROW_GROUPS ids). */
  hiddenHomeRows: string[];
  /** Sort a typed search starts with (a SORTS value), or "" for the site's default. */
  searchSort: string;
}

export const DEFAULT_PREFERENCES: Preferences = { reduceMotion: false, posterSize: "medium", hiddenHomeRows: [], searchSort: "" };

export const PREFERENCES_KEY = "danflix-preferences";

/**
 * Home rows the user can hide. `match` is a list of row-id prefixes (HomeRowData.id is
 * "kind:slug", lib/catalog/home.ts); a row is hidden when its id starts with any of them.
 */
export const HOME_ROW_GROUPS: { id: string; label: string; match: string[] }[] = [
  { id: "head:recent", label: "Recently Added", match: ["head:recent"] },
  { id: "head:new", label: "New releases", match: ["head:new"] },
  { id: "head:classics", label: "Classics", match: ["head:classics"] },
  { id: "head:tv", label: "TV Series", match: ["head:tv"] },
  { id: "head:mini", label: "TV Mini-Series", match: ["head:mini"] },
  { id: "head:weird", label: "Weird and Wonderful", match: ["head:weird"] },
  { id: "franchise", label: "Franchise rows", match: ["franchise:"] },
  { id: "genre", label: "Genre rows", match: ["genre:"] },
  { id: "collection", label: "Box set rows", match: ["collection:"] },
  { id: "decade", label: "Decade rows", match: ["decade:"] },
  { id: "facet", label: "Format and category rows (4K, Blu-ray, Shorts, Animation...)", match: ["format:", "type:", "anim:"] },
  { id: "studio", label: "Disney and Pixar rows", match: ["studio:"] },
];

export function readPreferences(): Preferences {
  try {
    const raw = localStorage.getItem(PREFERENCES_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<Preferences>;
    return {
      reduceMotion: parsed.reduceMotion === true,
      posterSize: parsed.posterSize === "small" || parsed.posterSize === "large" ? parsed.posterSize : "medium",
      hiddenHomeRows: Array.isArray(parsed.hiddenHomeRows) ? parsed.hiddenHomeRows.filter((x): x is string => typeof x === "string") : [],
      searchSort: typeof parsed.searchSort === "string" ? parsed.searchSort : "",
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

// In-memory copy, so a refused localStorage (private window) still works for this tab, and so
// the store hands React the same object until something changes.
let cached: Preferences | null = null;
const listeners = new Set<() => void>();

export function savePreferences(prefs: Preferences): void {
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(prefs));
  } catch {
    // Storage refused (private window): the setting lasts until the tab closes.
  }
  cached = prefs;
  applyPreferences(prefs);
  for (const listener of listeners) listener();
}

/** For useSyncExternalStore: the current settings (null on the server, where there are none). */
export function subscribePreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const preferencesSnapshot = (): Preferences => (cached ??= readPreferences());
export const preferencesServerSnapshot = (): Preferences | null => null;

/** CSS that hides the chosen home rows. */
function hiddenRowsCss(hidden: string[]): string {
  const selectors = HOME_ROW_GROUPS.filter((g) => hidden.includes(g.id)).flatMap((g) =>
    g.match.map((prefix) => `[data-home-row^="${prefix}"]`)
  );
  return selectors.length ? `${selectors.join(",")}{display:none!important}` : "";
}

/** Applies settings to the open page (the boot script does the same before first paint). */
export function applyPreferences(prefs: Preferences): void {
  const root = document.documentElement;
  if (prefs.reduceMotion) root.dataset.reduceMotion = "";
  else delete root.dataset.reduceMotion;
  root.dataset.posterSize = prefs.posterSize;
  let style = document.getElementById("home-row-prefs");
  if (!style) {
    style = document.createElement("style");
    style.id = "home-row-prefs";
    document.head.appendChild(style);
  }
  style.textContent = hiddenRowsCss(prefs.hiddenHomeRows);
}

/** Inline <head> script: the same as applyPreferences, before the page paints. Plain ES5. */
export const PREFERENCES_BOOT_SCRIPT = `(function(){try{
var p=JSON.parse(localStorage.getItem(${JSON.stringify(PREFERENCES_KEY)})||"{}");var r=document.documentElement;
if(p.reduceMotion===true)r.setAttribute("data-reduce-motion","");
if(p.posterSize==="small"||p.posterSize==="large")r.setAttribute("data-poster-size",p.posterSize);
var g=${JSON.stringify(HOME_ROW_GROUPS.map((x) => [x.id, x.match]))};var h=Array.isArray(p.hiddenHomeRows)?p.hiddenHomeRows:[];var s=[];
for(var i=0;i<g.length;i++){if(h.indexOf(g[i][0])>-1){for(var j=0;j<g[i][1].length;j++)s.push('[data-home-row^="'+g[i][1][j]+'"]');}}
var st=document.createElement("style");st.id="home-row-prefs";st.textContent=s.length?s.join(",")+"{display:none!important}":"";document.head.appendChild(st);
}catch(e){}})();`;
