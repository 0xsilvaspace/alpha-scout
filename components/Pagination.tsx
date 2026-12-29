"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

interface PaginationProps {
  page: number;
  pageCount: number;
  total: number;
  rangeStart: number;
  rangeEnd: number;
  onPageChange: (page: number) => void;
  /** What is being paged, for the count line. Defaults to opportunities. */
  noun?: string;
  nounSingular?: string;
  ariaLabel?: string;
}

/** Page numbers to show: first, last, current and neighbours, with gaps. */
function pageWindow(page: number, pageCount: number): (number | "gap")[] {
  const wanted = new Set<number>([1, pageCount, page - 1, page, page + 1]);
  const sorted = [...wanted]
    .filter((p) => p >= 1 && p <= pageCount)
    .sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    if (typeof last === "number" && p - last > 1) out.push("gap");
    out.push(p);
  }
  return out;
}

export default function Pagination({
  page,
  pageCount,
  total,
  rangeStart,
  rangeEnd,
  onPageChange,
  noun = "opportunities",
  nounSingular = "opportunity",
  ariaLabel = "Opportunity pages",
}: PaginationProps) {
  if (total === 0) return null;
  const buttonClass =
    "inline-flex min-w-9 items-center justify-center rounded-md border px-2.5 py-1.5 text-sm font-medium ";
  return (
    <nav
      aria-label={ariaLabel}
      className="mt-6 flex flex-col items-center gap-3"
    >
      <p className="text-sm text-stone-500">
        Showing {rangeStart} to {rangeEnd} of {total}{" "}
        {total === 1 ? nounSingular : noun}
        {pageCount > 1 ? ` · Page ${page} of ${pageCount}` : ""}
      </p>
      {pageCount > 1 ? (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          <button
            type="button"
            onClick={() => onPageChange(page - 1)}
            disabled={page <= 1}
            aria-label="Previous page"
            className={
              buttonClass +
              "border-stone-300 bg-white text-stone-700 hover:border-stone-400 disabled:cursor-not-allowed disabled:opacity-40"
            }
          >
            <ChevronLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Previous</span>
          </button>
          {pageWindow(page, pageCount).map((item, i) =>
            item === "gap" ? (
              <span key={`gap-${i}`} className="px-1 text-sm text-stone-400">
                ...
              </span>
            ) : (
              <button
                key={item}
                type="button"
                onClick={() => onPageChange(item)}
                aria-current={item === page ? "page" : undefined}
                aria-label={`Page ${item}`}
                className={
                  buttonClass +
                  (item === page
                    ? "border-green-800 bg-green-800 text-white"
                    : "border-stone-300 bg-white text-stone-700 hover:border-stone-400")
                }
              >
                {item}
              </button>
            ),
          )}
          <button
            type="button"
            onClick={() => onPageChange(page + 1)}
            disabled={page >= pageCount}
            aria-label="Next page"
            className={
              buttonClass +
              "border-stone-300 bg-white text-stone-700 hover:border-stone-400 disabled:cursor-not-allowed disabled:opacity-40"
            }
          >
            <span className="hidden sm:inline">Next</span>
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      ) : null}
    </nav>
  );
}
