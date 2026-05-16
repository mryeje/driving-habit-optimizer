import { createFileRoute } from "@tanstack/react-router";
import { AppLayout } from "@/components/AppLayout";
import { Card } from "@/components/ui/card";
import { useSettings } from "@/lib/settings";
import { weeklySummary, topRecommendation } from "@/lib/insights";
import { useAllTrips } from "@/lib/trips-store";
import { useDateRange, filterTripsByRange } from "@/lib/date-range";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { Car, Route as RouteIcon, Fuel, Clock, PiggyBank, GraduationCap, Lightbulb } from "lucide-react";

export const Route = createFileRoute("/")({
  component: Dashboard,
});

function Dashboard() {
  const { settings } = useSettings();
  const allTrips = useAllTrips();
  const range = useDateRange();
  const trips = filterTripsByRange(allTrips, range);
  const s = weeklySummary(settings, trips);
  const top = topRecommendation(settings, trips);

  const cards = [
    { label: "Total trips", value: s.totalTrips.toString(), icon: Car },
    { label: "Total distance", value: `${s.totalDistanceKm.toFixed(1)} km`, icon: RouteIcon },
    { label: "Estimated fuel cost", value: `$${s.totalFuelCost.toFixed(2)}`, icon: Fuel },
    { label: "Time spent driving", value: formatMinutes(s.totalDurationMin), icon: Clock },
    { label: "Potential savings", value: `$${s.potentialSavings.toFixed(2)}`, icon: PiggyBank },
    { label: "Commute grade", value: s.commuteGrade, icon: GraduationCap },
  ];

  return (
    <AppLayout>
      <div className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight">This week at a glance</h1>
        <p className="text-muted-foreground mt-1">A calm view of your driving habits and where you can save.</p>
      </div>

      <DateRangeFilter />

      {allTrips.length === 0 && (
        <Card className="mb-6 p-5 border-border bg-secondary/40">
          <p className="text-muted-foreground">
            No trips yet. Add a trip manually or import a CSV to begin.
          </p>
        </Card>
      )}

      {allTrips.length > 0 && trips.length === 0 && (
        <Card className="mb-6 p-5 border-border bg-secondary/40">
          <p className="text-muted-foreground">
            No trips match the selected date range.
          </p>
        </Card>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((c) => (
          <Card key={c.label} className="p-5 border-border">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-sm text-muted-foreground">{c.label}</div>
                <div className="text-2xl font-semibold mt-2">{c.value}</div>
              </div>
              <div className="rounded-lg bg-accent text-accent-foreground p-2">
                <c.icon className="h-5 w-5" />
              </div>
            </div>
          </Card>
        ))}
      </div>

      {top && (
        <Card className="mt-8 p-6 border-border bg-secondary/40">
          <div className="flex gap-4">
            <div className="rounded-lg bg-primary text-primary-foreground p-3 h-fit">
              <Lightbulb className="h-5 w-5" />
            </div>
            <div>
              <div className="text-xs uppercase tracking-wider text-muted-foreground">High-impact recommendation</div>
              <div className="text-lg font-semibold mt-1">{top.title}</div>
              <p className="text-muted-foreground mt-1">{top.body}</p>
            </div>
          </div>
        </Card>
      )}
    </AppLayout>
  );
}

function formatMinutes(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}
