import { Link } from "react-router-dom";
import { Info } from "lucide-react";
import { GLOBAL_DISCLAIMER_ONE_LINER } from "@/constants/legal";

/** Single-line regulatory notice. Data dates and model status live in ModelStatusBar. */
export default function ComplianceStrip() {
  return (
    <div className="border-b border-amber-900/30 bg-amber-950/15" role="note" aria-label="Regulatory disclaimer">
      <div className="container mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-2 px-4 py-1.5 text-[11px] text-amber-200/80">
        <Info className="h-3 w-3 shrink-0 text-amber-400/80" aria-hidden />
        <span>{GLOBAL_DISCLAIMER_ONE_LINER}</span>
        <span className="text-slate-600">·</span>
        <Link to="/disclaimer" className="underline underline-offset-2 hover:text-amber-100">
          Read disclaimer
        </Link>
      </div>
    </div>
  );
}
