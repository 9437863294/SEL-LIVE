"use client";

/** The slim strip of figures at the top of a register and of the dashboard. */

import type { ReactNode } from "react";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import type { ControlFigure } from "@/lib/project-management-controls-register";

const ACCENTS = { danger: "#e11d48", warning: "#d97706", none: "#7c3aed" } as const;

function figureText({ kind, value }: ControlFigure): ReactNode {
  if (value === null) return "—";
  if (kind === "money") return <span title={formatINR(value)}>{formatINRCompact(value)}</span>;
  if (kind === "count") return value.toLocaleString("en-IN");
  const days = `${Math.abs(value).toLocaleString("en-IN")} day${Math.abs(value) === 1 ? "" : "s"}`;
  return kind === "days" ? days : value === 0 ? "0 days" : `${days} ${value > 0 ? "late" : "early"}`;
}

/** Takes an even number of figures, up to eight, so no width leaves a hole in the strip. */
export function FigureStrip({ label, figures }: { label: string; figures: readonly ControlFigure[] }) {
  const columns = figures.length === 8 ? 8 : figures.length === 6 ? 6 : figures.length === 4 ? 4 : 2;
  return (
    <DprStatStrip label={label} columns={columns}>
      {figures.map((figure) => (
        <DprStat
          key={figure.key}
          label={figure.label}
          value={figureText(figure)}
          detail={figure.detail}
          accent={ACCENTS[figure.tone ?? "none"]}
          valueClassName={figure.tone === "danger" ? "text-rose-700" : figure.tone === "warning" ? "text-amber-700" : undefined}
        />
      ))}
    </DprStatStrip>
  );
}
