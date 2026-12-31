import { Timer } from "lucide-react";

interface StatsBarProps {
  activeCount: number;
  /** Label for the first stat, for example Matched for you in For You mode. */
  activeLabel?: string;
  expiringCount: number;
  savedCount: number;
  verifiedCount: number;
  lastSync: string;
  /** "live" = deals came from the GitHub feed; "snapshot" = baked-in fallback. */
  feedSource: "live" | "snapshot" | "checking";
}

export default function StatsBar({
  activeCount,
  activeLabel = "Active opportunities",
  expiringCount,
  savedCount,
  verifiedCount,
  lastSync,
  feedSource,
}: StatsBarProps) {
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-3">
      <div className="rounded-lg border border-stone-200 bg-white p-3 sm:p-4">
        <div className="text-xs font-medium text-stone-500">{activeLabel}</div>
        <div className="mt-1 text-2xl font-semibold sm:text-3xl text-stone-900">
          {activeCount}
        </div>
        <div className="mt-1 text-xs text-stone-500">
          {savedCount} saved · {expiringCount} closing soon
        </div>
      </div>

      {expiringCount > 0 ? (
        <div className="rounded-lg border border-amber-200 border-l-4 border-l-amber-600 bg-amber-50 p-3 sm:p-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-amber-800">
            <Timer className="h-3.5 w-3.5" />
            Closing soon
          </div>
          <div className="mt-1 text-2xl font-semibold sm:text-3xl text-amber-800">
            {expiringCount}
          </div>
          <div className="mt-1 text-xs text-stone-500">
            Deals closing within 48 hours
          </div>
        </div>
      ) : null}

      <div className="col-span-2 rounded-lg border border-stone-200 bg-white p-3 sm:p-4 lg:col-span-1">
        <div className="text-xs font-medium text-stone-500">Feed status</div>
        <div className="mt-2 flex items-center gap-2 text-base font-semibold text-stone-900">
          <span
            className={
              "inline-block h-2 w-2 rounded-full " +
              (feedSource === "live" ? "bg-green-700" : "bg-stone-400")
            }
          />
          {feedSource === "live"
              ? "Live feed"
              : feedSource === "checking"
                ? "Checking feed"
                : "Offline snapshot"}
        </div>
        {lastSync ? (
          <div className="mt-1 text-xs text-stone-500">
            Last updated: {lastSync}
          </div>
        ) : null}
        <div className="mt-1 text-xs text-stone-500">
          {verifiedCount} of {activeCount} sources verified
        </div>
      </div>
    </div>
  );
}
