import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  useDateRange,
  setDateRange,
  formatRangeLabel,
  type DateRangePreset,
} from "@/lib/date-range";

const PRESETS: { id: DateRangePreset; label: string }[] = [
  { id: "week", label: "This week" },
  { id: "month", label: "This month" },
  { id: "all", label: "All time" },
  { id: "custom", label: "Custom" },
];

export function DateRangeFilter() {
  const range = useDateRange();

  return (
    <div className="mb-6 flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap gap-1 rounded-md border border-border p-1">
        {PRESETS.map((p) => (
          <Button
            key={p.id}
            type="button"
            size="sm"
            variant={range.preset === p.id ? "default" : "ghost"}
            onClick={() =>
              setDateRange(
                p.id === "custom"
                  ? { preset: "custom", from: range.from, to: range.to }
                  : { preset: p.id },
              )
            }
          >
            {p.label}
          </Button>
        ))}
      </div>

      {range.preset === "custom" && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="date"
            value={range.from ?? ""}
            onChange={(e) =>
              setDateRange({ preset: "custom", from: e.target.value, to: range.to })
            }
            className="h-9 w-auto"
          />
          <span className="text-muted-foreground text-sm">to</span>
          <Input
            type="date"
            value={range.to ?? ""}
            onChange={(e) =>
              setDateRange({ preset: "custom", from: range.from, to: e.target.value })
            }
            className="h-9 w-auto"
          />
        </div>
      )}

      <span className="text-sm text-muted-foreground ml-1">
        {formatRangeLabel(range)}
      </span>
    </div>
  );
}
