"use client";

import { useSyncExternalStore } from "react";
import { SORTS } from "@/lib/catalog/searchFilters";
import {
  DEFAULT_PREFERENCES,
  HOME_ROW_GROUPS,
  preferencesServerSnapshot,
  preferencesSnapshot,
  savePreferences,
  subscribePreferences,
  type PosterSize,
  type Preferences,
} from "@/lib/preferences";
import { Panel } from "../Panel";
import { Button, Notice, Select } from "./ui";

// Sorts only some builds offer (the search page's extraSorts).
const OPTIONAL_SORTS: string[] = ["my", "lb"];
const OFFERED_OPTIONAL_SORTS: string[] = [];
const SORT_CHOICES = SORTS.filter(
  (s) => s.value !== "relevance" && (!OPTIONAL_SORTS.includes(s.value) || OFFERED_OPTIONAL_SORTS.includes(s.value))
);

const POSTER_SIZES: { value: PosterSize; label: string }[] = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
];

/**
 * Display settings for this browser only (lib/preferences.ts). Each change applies and saves
 * straight away.
 */
export function SiteSettings() {
  const prefs = useSyncExternalStore<Preferences | null>(subscribePreferences, preferencesSnapshot, preferencesServerSnapshot);

  if (!prefs) return <Panel title="Display">{null}</Panel>;

  const update = (patch: Partial<Preferences>) => savePreferences({ ...prefs, ...patch });

  return (
    <Panel title="Display" aside="This device only">
      <div className="space-y-6">
        <Setting title="Reduce motion" description="Turns off the Home page's slide-in animations and other movement.">
          <Toggle checked={prefs.reduceMotion} onChange={(reduceMotion) => update({ reduceMotion })} label="Reduce motion" />
        </Setting>

        <Setting title="Poster size" description="How big posters are in rows and search results.">
          <div role="radiogroup" aria-label="Poster size" className="flex gap-1.5">
            {POSTER_SIZES.map((size) => (
              <button
                key={size.value}
                type="button"
                role="radio"
                aria-checked={prefs.posterSize === size.value}
                onClick={() => update({ posterSize: size.value })}
                className={`clip-tab border px-3 py-1.5 font-display text-[11px] tracking-[0.14em] uppercase ${
                  prefs.posterSize === size.value ? "gloss border-accent bg-accent-deep text-accent-hi" : "border-rule bg-panel/60 text-chrome hover:border-accent-dim"
                }`}
              >
                {size.label}
              </button>
            ))}
          </div>
        </Setting>

        <Setting title="Default search sort" description="The order a typed search starts in. You can still change it on the results page.">
          <Select value={prefs.searchSort} onChange={(e) => update({ searchSort: e.target.value })} aria-label="Default search sort">
            <option value="">Best match (site default)</option>
            {SORT_CHOICES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </Setting>

        <Setting title="Home rows" description="Untick a row to hide it from the Home page.">
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {HOME_ROW_GROUPS.map((group) => {
              const shown = !prefs.hiddenHomeRows.includes(group.id);
              return (
                <li key={group.id}>
                  <label className="flex cursor-pointer items-start gap-2 text-sm text-chrome">
                    <input
                      type="checkbox"
                      checked={shown}
                      onChange={() =>
                        update({
                          hiddenHomeRows: shown ? [...prefs.hiddenHomeRows, group.id] : prefs.hiddenHomeRows.filter((id) => id !== group.id),
                        })
                      }
                      className="mt-0.5 accent-[var(--color-accent)]"
                    />
                    {group.label}
                  </label>
                </li>
              );
            })}
          </ul>
        </Setting>

        <div className="flex items-center gap-3 border-t border-rule pt-4">
          <Button onClick={() => update(DEFAULT_PREFERENCES)}>Reset to defaults</Button>
          <Notice>Changes save automatically.</Notice>
        </div>
      </div>
    </Panel>
  );
}

function Setting({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-2 sm:grid-cols-[14rem_1fr] sm:gap-4">
      <div>
        <h3 className="font-display text-sm font-semibold tracking-wider text-chrome-hi uppercase">{title}</h3>
        <p className="mt-0.5 text-sm text-mist">{description}</p>
      </div>
      <div className="self-center">{children}</div>
    </div>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`clip-tab relative h-7 w-14 border transition-colors ${checked ? "border-accent bg-accent-deep" : "border-rule bg-void/80"}`}
    >
      <span aria-hidden className={`absolute top-1 h-4 w-5 transition-all ${checked ? "left-8 bg-accent" : "left-1 bg-mist-dim"}`} />
    </button>
  );
}
