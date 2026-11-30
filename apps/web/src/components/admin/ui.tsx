import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { Panel } from "../Panel";

/**
 * Form controls for the admin/utility pages (sign-in, settings, Direct Database Access,
 * rentals, accounts). Same angular "techno chrome" look as the rest of the site, closer to a
 * working tool than the browse pages (WEB APP DESIGN.md).
 */

export const inputClass =
  "well clip-corner-sm h-9 border border-rule bg-void/80 px-2.5 text-sm text-chrome-hi placeholder:text-mist-dim focus:border-accent focus:outline-none disabled:opacity-50";

export function TextInput({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputClass} ${className}`} />;
}

export function Select({ className = "", children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <select {...props} className={`${inputClass} pr-7 ${className}`}>
      {children}
    </select>
  );
}

const BUTTON_TONES = {
  primary: "gloss bg-accent-deep text-accent-hi hover:bg-accent-dim border border-accent-dim",
  plain: "border border-rule bg-panel/60 text-chrome hover:border-accent-dim hover:text-accent-hi",
  danger: "border border-signal/60 text-signal hover:bg-signal/10",
} as const;

export function Button({
  tone = "plain",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof BUTTON_TONES }) {
  return (
    <button
      {...props}
      type={type}
      className={`clip-corner-sm inline-flex h-9 items-center justify-center gap-1.5 px-3 font-display text-[11px] font-semibold tracking-[0.16em] uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${BUTTON_TONES[tone]} ${className}`}
    />
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label-tech text-accent">{label}</span>
      <div className="mt-1">{children}</div>
      {hint ? <p className="label-tech mt-1 normal-case tracking-normal text-mist-dim">{hint}</p> : null}
    </label>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "ok"; children: ReactNode }) {
  const tones = { info: "text-mist", error: "text-signal", ok: "text-accent-hi" } as const;
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`text-sm ${tones[tone]}`}>
      {children}
    </p>
  );
}

/** Shown on an admin page to someone signed in without the role it needs. */
export function NotAllowed({ who }: { who: "admins" | "the owner" }) {
  return (
    <div className="mx-auto max-w-xl px-4 py-10 sm:px-6">
      <Panel title="Not available">
        <p className="text-chrome">This page is only for {who}.</p>
      </Panel>
    </div>
  );
}
