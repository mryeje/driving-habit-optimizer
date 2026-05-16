import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { AppLayout } from "@/components/AppLayout";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useSettings } from "@/lib/settings";
import { generateInsights, topRecommendation, type Insight } from "@/lib/insights";
import { useAllTrips } from "@/lib/trips-store";
import { useDateRange, filterTripsByRange } from "@/lib/date-range";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { Clock, Fuel, Leaf, Star, ChevronDown, ChevronUp } from "lucide-react";

export const Route = createFileRoute("/insights")({
  component: InsightsPage,
});

const categoryMeta = {
  time: { icon: Clock, label: "Time", className: "bg-primary/15 text-primary border-primary/20" },
  fuel: { icon: Fuel, label: "Fuel", className: "bg-accent text-accent-foreground border-transparent" },
  "low-stress": { icon: Leaf, label: "Low-stress", className: "bg-secondary text-secondary-foreground border-transparent" },
} as const;

const actionabilityMeta = {
  actionable: { label: "Actionable", className: "bg-primary/15 text-primary border-primary/20" },
  maybe: { label: "Maybe actionable", className: "bg-accent text-accent-foreground border-transparent" },
  not: { label: "Not actionable", className: "bg-muted text-muted-foreground border-transparent" },
} as const;

const confidenceMeta = {
  high: { label: "High confidence", className: "bg-primary/15 text-primary border-primary/20" },
  medium: { label: "Medium confidence", className: "bg-secondary text-secondary-foreground border-transparent" },
  low: { label: "Low confidence", className: "bg-muted text-muted-foreground border-transparent" },
} as const;

function InsightDetail({ insight }: { insight: Insight }) {
  const d = insight.details;
  return (
    <div className="mt-4 pt-4 border-t border-border space-y-3 text-sm">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {d.routeOrGroup && (
          <div>
            <div className="text-xs uppercase tracking-wider text-muted-foreground">Route / group</div>
            <div className="font-medium">{d.routeOrGroup}</div>
          </div>
        )}
        {d.dateRange && (
          <div>
            <div className="text-xs uppercase tracking-wider text-muted-foreground">Date range</div>
            <div className="font-medium">{d.dateRange}</div>
          </div>
        )}
        <div>
          <div className="text-xs uppercase tracking-wider text-muted-foreground">Trips used</div>
          <div className="font-medium">{d.tripsUsed}</div>
        </div>
        {typeof d.averageDurationMin === "number" && (
          <div>
            <div className="text-xs uppercase tracking-wider text-muted-foreground">Average duration</div>
            <div className="font-medium">{d.averageDurationMin} min</div>
          </div>
        )}
      </div>

      {(d.bestExample || d.worstExample) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {d.bestExample && (
            <div className="rounded-md bg-secondary/40 p-3">
              <div className="text-xs uppercase tracking-wider text-muted-foreground">Best example</div>
              <div className="font-medium">{d.bestExample.route}</div>
              <div className="text-muted-foreground">{d.bestExample.date} · {d.bestExample.departure} · {d.bestExample.durationMin} min</div>
            </div>
          )}
          {d.worstExample && (
            <div className="rounded-md bg-secondary/40 p-3">
              <div className="text-xs uppercase tracking-wider text-muted-foreground">Worst example</div>
              <div className="font-medium">{d.worstExample.route}</div>
              <div className="text-muted-foreground">{d.worstExample.date} · {d.worstExample.departure} · {d.worstExample.durationMin} min</div>
            </div>
          )}
        </div>
      )}

      <div>
        <div className="text-xs uppercase tracking-wider text-muted-foreground">Why this is or isn't actionable</div>
        <p className="mt-1">{d.rationale}</p>
      </div>

      <div>
        <div className="text-xs uppercase tracking-wider text-muted-foreground">How this was calculated</div>
        <p className="mt-1">{d.calculation}</p>
      </div>

      {d.excludedOutliers.length > 0 && (
        <div>
          <div className="text-xs uppercase tracking-wider text-muted-foreground">Excluded outliers ({d.excludedOutliers.length})</div>
          <ul className="mt-1 space-y-1">
            {d.excludedOutliers.map((o) => (
              <li key={o.id} className="text-muted-foreground">
                {o.date} · {o.route} · {o.durationMin} min — {o.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {d.includedTrips.length > 0 && (
        <details className="rounded-md bg-secondary/30 p-3">
          <summary className="cursor-pointer text-xs uppercase tracking-wider text-muted-foreground">
            Included trips ({d.includedTrips.length})
          </summary>
          <ul className="mt-2 space-y-1">
            {d.includedTrips.map((t) => (
              <li key={t.id} className="text-muted-foreground">
                {t.date} · {t.departure} · {t.route} · {t.durationMin} min
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="rounded-md border border-border p-3">
        <div className="text-xs uppercase tracking-wider text-muted-foreground">Why am I seeing this?</div>
        <p className="mt-1 text-muted-foreground">{d.whyShown}</p>
      </div>
    </div>
  );
}

function InsightCard({ insight }: { insight: Insight }) {
  const [open, setOpen] = useState(false);
  const meta = categoryMeta[insight.category];
  const Icon = meta.icon;
  const act = actionabilityMeta[insight.actionability];
  const conf = confidenceMeta[insight.confidence];

  return (
    <Card className="p-5 border-border">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full text-left"
        aria-expanded={open}
      >
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <Badge variant="outline" className={meta.className}>
            <Icon className="h-3 w-3 mr-1" />
            {meta.label}
          </Badge>
          <Badge variant="outline" className={act.className}>{act.label}</Badge>
          <Badge variant="outline" className={conf.className}>{conf.label}</Badge>
          <span className="ml-auto text-muted-foreground">
            {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </span>
        </div>
        <div className="font-semibold">{insight.title}</div>
        <p className="text-sm text-muted-foreground mt-1">{insight.body}</p>
      </button>
      {open && <InsightDetail insight={insight} />}
    </Card>
  );
}

function InsightsPage() {
  const { settings } = useSettings();
  const trips = filterTripsByRange(useAllTrips(), useDateRange());
  const insights = generateInsights(settings, trips);
  const top = topRecommendation(settings, trips);
  const [topOpen, setTopOpen] = useState(false);

  return (
    <AppLayout>
      <div className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight">Insights</h1>
        <p className="text-muted-foreground mt-1">Practical, rule-based observations from your week. Click any card for the calculation behind it.</p>
      </div>

      <DateRangeFilter />

      {top && (
        <Card className="p-6 border-border bg-secondary/40 mb-6">
          <button type="button" onClick={() => setTopOpen((v) => !v)} className="w-full text-left" aria-expanded={topOpen}>
            <div className="flex gap-4">
              <div className="rounded-lg bg-primary text-primary-foreground p-3 h-fit">
                <Star className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="text-xs uppercase tracking-wider text-muted-foreground">This week's top recommendation</div>
                  <Badge variant="outline" className={actionabilityMeta[top.actionability].className}>{actionabilityMeta[top.actionability].label}</Badge>
                  <Badge variant="outline" className={confidenceMeta[top.confidence].className}>{confidenceMeta[top.confidence].label}</Badge>
                </div>
                <div className="text-lg font-semibold mt-1">{top.title}</div>
                <p className="text-muted-foreground mt-1">{top.body}</p>
              </div>
              <div className="text-muted-foreground">
                {topOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </div>
            </div>
          </button>
          {topOpen && <InsightDetail insight={top} />}
        </Card>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {insights.map((i) => <InsightCard key={i.id} insight={i} />)}
      </div>
    </AppLayout>
  );
}
