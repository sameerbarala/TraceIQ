import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export const fmtTime = (s?: string | null) => (s ? new Date(s).toLocaleString() : "—");
export const fmtRel = (s?: string | null) => {
  if (!s) return "—";
  const d = (Date.now() - new Date(s).getTime()) / 1000;
  if (d < 60) return `${Math.max(0, Math.round(d))}s ago`;
  if (d < 3600) return `${Math.round(d / 60)}m ago`;
  if (d < 86400) return `${Math.round(d / 3600)}h ago`;
  return new Date(s).toLocaleDateString();
};
export const fmtNum = (v: number | null | undefined, digits = 2) =>
  v === null || v === undefined || Number.isNaN(v) ? "No data" : Number(v).toFixed(digits);
export const fmtPct = (v: number | null | undefined) =>
  v === null || v === undefined ? "No data" : `${(v * 100).toFixed(1)}%`;
export const fmtMs = (s: number | null | undefined) =>
  s === null || s === undefined ? "No data" : `${(s * 1000).toFixed(0)} ms`;
export const titleCase = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
export const fmtUsd = (v: number | null | undefined) => (v === null || v === undefined ? "n/a" : v < 0.1 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`);
