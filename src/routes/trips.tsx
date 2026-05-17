import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { AppLayout } from "@/components/AppLayout";
import { FuzzyReviewModal } from "@/components/FuzzyReviewModal";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Plus, Upload, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { fuelCost, useSettings } from "@/lib/settings";
import { useAllTrips, addTrip, addTrips, clearTrips, durationFromTimes, loadDemoData } from "@/lib/trips-store";
import { useDateRange, filterTripsByRange } from "@/lib/date-range";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { parseTripsCsv, SAMPLE_CSV } from "@/lib/csv";
import { parseGoogleTimelineJson } from "@/lib/google-timeline";
import { applyCalibrationRulesToTrips } from "@/lib/calibration-rules";
import { buildFuzzyLocations, loadTrips } from "@/lib/fuzzy-review";
import { improveImportedTripLabels } from "@/lib/location-labeling";
import type { RouteType } from "@/lib/sample-data";
import { saveLocationOverride } from "@/lib/location-overrides";

export const Route = createFileRoute("/trips")({
  component: TripsPage,
});

const routeTypeColor: Record<string, string> = {
  fastest: "bg-primary/15 text-primary border-primary/20",
  "smooth-flow": "bg-accent text-accent-foreground border-transparent",
  errand: "bg-secondary text-secondary-foreground border-transparent",
  commute: "bg-muted text-muted-foreground border-transparent",
  school: "bg-blue-500/15 text-blue-700 border-blue-500/20",
  sports: "bg-purple-500/15 text-purple-700 border-purple-500/20",
  medical: "bg-red-500/15 text-red-700 border-red-500/20",
  home: "bg-muted text-muted-foreground border-transparent",
  work: "bg-muted text-muted-foreground border-transparent",
  unknown: "bg-yellow-500/15 text-yellow-700 border-yellow-500/20",
};

function editLocationLabel(args: {
  lat?: number;
  lon?: number;
  currentLabel: string;
  currentType: RouteType;
}) {
  if (!Number.isFinite(args.lat) || !Number.isFinite(args.lon)) return;

  const label = window.prompt("Location name:", args.currentLabel);
  if (!label || !label.trim()) return;

  const purposeRaw = window.prompt(
    "Purpose: school, errand, medical, sports, home, work, unknown",
    args.currentType,
  );

  const validTypes: RouteType[] = [
    "commute",
    "errand",
    "fastest",
    "smooth-flow",
    "school",
    "sports",
    "medical",
    "home",
    "work",
    "unknown",
  ];

  const purpose = validTypes.includes((purposeRaw ?? "").trim() as RouteType)
    ? ((purposeRaw ?? "").trim() as RouteType)
    : args.currentType;

  saveLocationOverride(args.lat!, args.lon!, {
    label: label.trim(),
    purpose,
    confidence: "high",
    source: "user-override",
  });

  const rawTrips = localStorage.getItem("dho-trips-v1");

  if (rawTrips) {
    try {
      const trips = JSON.parse(rawTrips);
      const roundedLat = args.lat!.toFixed(5);
      const roundedLon = args.lon!.toFixed(5);

      const updated = trips.map((trip: any) => {
        const startMatch =
          typeof trip.startLat === "number" &&
          typeof trip.startLon === "number" &&
          trip.startLat.toFixed(5) === roundedLat &&
          trip.startLon.toFixed(5) === roundedLon;

        const endMatch =
          typeof trip.endLat === "number" &&
          typeof trip.endLon === "number" &&
          trip.endLat.toFixed(5) === roundedLat &&
          trip.endLon.toFixed(5) === roundedLon;

        return {
          ...trip,
          ...(startMatch
            ? {
                startLabel: label.trim(),
                startPurpose: purpose,
                startConfidence: "high",
                startSource: "user-override",
              }
            : {}),
          ...(endMatch
            ? {
                endLabel: label.trim(),
                endPurpose: purpose,
                endConfidence: "high",
                endSource: "user-override",
                routeType: purpose,
              }
            : {}),
        };
      });

      localStorage.setItem("dho-trips-v1", JSON.stringify(updated));
    } catch {
      // ignore local update failure; future imports will still use the override
    }
  }

  window.location.reload();
}

const routeTypes: RouteType[] = [
  "commute",
  "errand",
  "school",
  "sports",
  "medical",
  "home",
  "work",
  "unknown",
  "fastest",
  "smooth-flow",
];

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

interface FormState {
  date: string;
  startLabel: string;
  endLabel: string;
  departure: string;
  arrival: string;
  distanceKm: string;
  routeType: RouteType;
}

const emptyForm = (): FormState => ({
  date: todayISO(),
  startLabel: "",
  endLabel: "",
  departure: "08:00",
  arrival: "08:30",
  distanceKm: "",
  routeType: "commute",
});

function TripsPage() {
  
  
  const openFuzzyReviewAfterImport = () => {
    // The modal already works from this event manually.
    // Dispatch it a few times after import because trips/localStorage/state can finish at slightly different moments.
    [250, 1000, 2500, 5000].forEach((delayMs) => {
      window.setTimeout(() => {
        console.info("DHO auto-opening fuzzy review", { delayMs });
        window.dispatchEvent(new Event("dho-open-fuzzy-review"));
      }, delayMs);
    });
  };

const [showImportHelp, setShowImportHelp] = useState(false);
const { settings } = useSettings();
  const allTrips = useAllTrips();
  const range = useDateRange();
  const trips = filterTripsByRange(allTrips, range);
  const [open, setOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
    const [fuzzyReviewSignal, setFuzzyReviewSignal] = useState(0);
const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const fileInputRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const distance = parseFloat(form.distanceKm);
    if (!form.date || !form.startLabel.trim() || !form.endLabel.trim() || !form.departure || !form.arrival) {
      toast.error("Please fill in all fields");
      return;
    }
    if (!Number.isFinite(distance) || distance <= 0) {
      toast.error("Distance must be a positive number");
      return;
    }
    if (durationFromTimes(form.departure, form.arrival) <= 0) {
      toast.error("Arrival must be after departure");
      return;
    }
    addTrip({
      date: form.date,
      startLabel: form.startLabel.trim(),
      endLabel: form.endLabel.trim(),
      departure: form.departure,
      arrival: form.arrival,
      distanceKm: distance,
      routeType: form.routeType,
    });
    toast.success("Trip added");
    setForm(emptyForm());
    setOpen(false);
  };

  const onPickFile = () => fileInputRef.current?.click();

  const onFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setIsImporting(true);
    setImportProgress("Reading import file...");
    setImportStatus(null);

    try {
      const text = await file.text();
      const trimmed = text.trim();
      const isJson =
        file.name.toLowerCase().endsWith(".json") ||
        file.type === "application/json" ||
        trimmed.startsWith("[") ||
        trimmed.startsWith("{");

      setImportProgress(isJson ? "Parsing Google Timeline JSON..." : "Parsing CSV...");
      const result = isJson ? parseGoogleTimelineJson(text) : parseTripsCsv(text);

      if (result.errors.length) {
        const msg = result.errors.join(" ");
        toast.error(msg);
        setImportStatus(msg);
      openFuzzyReviewAfterImport();

      window.setTimeout(() => {
        const fuzzyCount = buildFuzzyLocations(loadTrips()).length;

        console.info("DHO fuzzy auto-open after import", {
          fuzzyCount,
          trips: loadTrips().length,
        });

        if (fuzzyCount > 0) {
          setFuzzyReviewSignal((v) => v + 1);
        }
      }, 1000);


      // Prompt a lightweight fuzzy-location review after import.
      sessionStorage.setItem("dho-show-fuzzy-review", "1");
      window.setTimeout(() => {
        setFuzzyReviewSignal((v) => v + 1);
        window.dispatchEvent(new Event("dho-open-fuzzy-review"));
      }, 1500);
        setImportProgress(null);
        return;
      }

      setImportProgress("Applying saved calibration examples...");
      setImportStatus(isJson ? "Processing Google Timeline JSON..." : "Processing imported trips...");

      const calibrated = applyCalibrationRulesToTrips(result.trips);

      setImportProgress("Clustering locations and detecting Home...");

      const improved = await improveImportedTripLabels(calibrated.trips, (message) => {
        setImportProgress(message);
        setImportStatus(message);
      });

      setImportProgress("Saving trips...");
      const { added, duplicates } = addTrips(improved.trips);

      const dupPart = duplicates ? ` Skipped ${duplicates} duplicate${duplicates === 1 ? "" : "s"}.` : "";
      const labelPart =
        improved.clusters > 0
          ? ` Named ${improved.clusters} location cluster${improved.clusters === 1 ? "" : "s"} (${improved.lookedUp} lookup${improved.lookedUp === 1 ? "" : "s"}, ${improved.fromCache} cached).`
          : "";

      const invalidLabel = isJson ? "non-driving/noisy record" : "invalid row";
      const calibrationPart =
        calibrated.excluded || calibrated.correctedLocations || calibrated.snappedLocations
          ? ` Calibration applied: excluded ${calibrated.excluded}, corrected ${calibrated.correctedLocations}, snapped ${calibrated.snappedLocations}.`
          : "";
      const msg = `Imported ${added} trip${added === 1 ? "" : "s"}. Ignored ${result.invalid} ${invalidLabel}${result.invalid === 1 ? "" : "s"}.${dupPart}${labelPart}${calibrationPart}`;

      setImportStatus(msg);
      openFuzzyReviewAfterImport();
      setImportProgress("Import complete.");
      if (added > 0) toast.success(msg);
      else toast.error(msg);
    } catch {
      const msg = "Could not read or process the import file.";
      setImportStatus(msg);
      openFuzzyReviewAfterImport();
      setImportProgress(null);
      toast.error(msg);
    } finally {
      setIsImporting(false);
    }
  };

  const downloadSample = () => {
    const blob = new Blob([SAMPLE_CSV], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sample-trips.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <AppLayout>
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Trips</h1>
          <p className="text-muted-foreground mt-1">
            Log trips manually or import your Google travel history from your phone to get started.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.json,text/csv,application/json"
            className="hidden"
            onChange={onFileChange}
          />

          <Button
            onClick={() => fileInputRef.current?.click()}
            disabled={isImporting}
            className="font-semibold"
          >
            Import driving data
          </Button>

          <Button
            variant="outline"
            onClick={() => setShowImportHelp(true)}
          >
            How do I get my Google travel history?
          </Button>

          <Button onClick={() => setOpen(true)} disabled={isImporting}>
            <Plus className="h-4 w-4" />
            Add Trip
          </Button>

          {allTrips.length > 0 && (
            <Button variant="outline" onClick={() => setConfirmClear(true)}>
              <Trash2 className="h-4 w-4" />
              Clear All
            </Button>
          )}
        </div>
        <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Clear all trips?</AlertDialogTitle>
              <AlertDialogDescription>
                This permanently removes all {allTrips.length} trip{allTrips.length === 1 ? "" : "s"} from this browser. This cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  clearTrips();
                  setImportStatus(null);
                  toast.success("All trips cleared");
                }}
              >
                Clear all
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <Dialog open={open} onOpenChange={setOpen}>

          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Add a trip</DialogTitle>
            </DialogHeader>
            <form onSubmit={submit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <Label htmlFor="date">Date</Label>
                <Input id="date" type="date" value={form.date} onChange={(e) => set("date", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="start">Start label</Label>
                <Input id="start" value={form.startLabel} placeholder="Home" onChange={(e) => set("startLabel", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="end">End label</Label>
                <Input id="end" value={form.endLabel} placeholder="Work" onChange={(e) => set("endLabel", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="dep">Departure</Label>
                <Input id="dep" type="time" value={form.departure} onChange={(e) => set("departure", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="arr">Arrival</Label>
                <Input id="arr" type="time" value={form.arrival} onChange={(e) => set("arrival", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="dist">Distance (km)</Label>
                <Input id="dist" type="number" step="0.1" min="0" value={form.distanceKm} onChange={(e) => set("distanceKm", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="rt">Route type</Label>
                <Select value={form.routeType} onValueChange={(v) => set("routeType", v as RouteType)}>
                  <SelectTrigger id="rt">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {routeTypes.map((r) => (
                      <SelectItem key={r} value={r}>{r}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <DialogFooter className="sm:col-span-2">
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
                <Button type="submit">Save trip</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <DateRangeFilter />

      {isImporting && (
        <Card className="mb-4 border-primary/30 bg-primary/5 p-5 shadow-sm">
          <div className="flex items-center gap-4">
            <div className="h-10 w-10 shrink-0 animate-spin rounded-full border-4 border-primary/25 border-t-primary" />
            <div>
              <h2 className="text-base font-semibold">Importing and labeling trips...</h2>
              <p className="text-sm text-muted-foreground">
                {importProgress ?? "Working?"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Matching locations and preparing your trip data.
              </p>
            </div>
          </div>
        </Card>
      )}

      {importStatus && (
        <div className="mb-4 rounded-lg border border-border bg-secondary/40 px-4 py-3 text-sm text-muted-foreground">
          {importStatus}
        </div>
      )}

      <Card className="border-border overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr className="text-left">
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">From</th>
                <th className="px-4 py-3 font-medium">To</th>
                <th className="px-4 py-3 font-medium">Departure</th>
                <th className="px-4 py-3 font-medium">Arrival</th>
                <th className="px-4 py-3 font-medium text-right">Distance</th>
                <th className="px-4 py-3 font-medium text-right">Duration</th>
                <th className="px-4 py-3 font-medium text-right">Fuel</th>
                <th className="px-4 py-3 font-medium">Type</th>
              </tr>
            </thead>
            <tbody>
              {trips.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">
                    {allTrips.length === 0
                      ? "No trips yet. Add a trip manually or import a CSV to begin."
                      : "No trips match the selected date range."}
                  </td>
                </tr>
              )}
              {trips.map((t) => (
                <tr key={t.id} className="border-t border-border hover:bg-secondary/40">
                  <td className="px-4 py-3 whitespace-nowrap">{t.weekday} {t.date.slice(5)}</td>
                  <td className="px-4 py-3">
                    <div>{t.startLabel}</div>
                    {(t.startConfidence || t.startSource) && (
                      <div className="text-xs text-muted-foreground">
                        {t.startConfidence ?? "?"} | {t.startSource ?? "unknown"}
                      </div>
                    )}
                    {typeof t.startLat === "number" && typeof t.startLon === "number" && (
                      <a
                        className="text-xs text-primary underline-offset-2 hover:underline"
                        href={`https://www.google.com/maps/search/?api=1&query=${t.startLat},${t.startLon}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Map
                      </a>
                    )}
                    {typeof t.startLat === "number" && typeof t.startLon === "number" && (
                      <button
                        className="ml-2 text-xs text-primary underline-offset-2 hover:underline"
                        type="button"
                        onClick={() =>
                          editLocationLabel({
                            lat: t.startLat,
                            lon: t.startLon,
                            currentLabel: t.startLabel,
                            currentType: t.routeType,
                          })
                        }
                      >
                        Edit
                      </button>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div>{t.endLabel}</div>
                    {(t.endConfidence || t.endSource) && (
                      <div className="text-xs text-muted-foreground">
                        {t.endConfidence ?? "?"} | {t.endSource ?? "unknown"}
                      </div>
                    )}
                    {typeof t.endLat === "number" && typeof t.endLon === "number" && (
                      <a
                        className="text-xs text-primary underline-offset-2 hover:underline"
                        href={`https://www.google.com/maps/search/?api=1&query=${t.endLat},${t.endLon}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Map
                      </a>
                    )}
                    {typeof t.endLat === "number" && typeof t.endLon === "number" && (
                      <button
                        className="ml-2 text-xs text-primary underline-offset-2 hover:underline"
                        type="button"
                        onClick={() =>
                          editLocationLabel({
                            lat: t.endLat,
                            lon: t.endLon,
                            currentLabel: t.endLabel,
                            currentType: t.routeType,
                          })
                        }
                      >
                        Edit
                      </button>
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums">{t.departure}</td>
                  <td className="px-4 py-3 tabular-nums">{t.arrival}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{t.distanceKm.toFixed(1)} km</td>
                  <td className="px-4 py-3 text-right tabular-nums">{t.durationMin} min</td>
                  <td className="px-4 py-3 text-right tabular-nums">${fuelCost(t.distanceKm, settings).toFixed(2)}</td>
                  <td className="px-4 py-3">
                    <Badge variant="outline" className={routeTypeColor[t.routeType]}>{t.routeType}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    
      {showImportHelp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="max-h-[92vh] w-full max-w-3xl overflow-hidden rounded-2xl border border-border bg-background shadow-xl">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div>
                <h2 className="text-lg font-semibold">How to get your Google travel history</h2>
                <p className="text-sm text-muted-foreground">
                  Export your travel history from the Google Maps app on your phone, then upload the file here.
                </p>
              </div>
              <button
                type="button"
                className="rounded-md px-3 py-1 text-sm text-muted-foreground hover:bg-muted"
                onClick={() => setShowImportHelp(false)}
              >
                Close
              </button>
            </div>

            <div className="max-h-[78vh] overflow-auto bg-muted/30 p-4">

              <div className="mb-4 rounded-xl border border-border bg-background p-4 text-sm">
                <h3 className="mb-2 font-semibold">Best method</h3>
                <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                  <li>Open <strong>Google Maps</strong> on your phone.</li>
                  <li>Tap your profile picture.</li>
                  <li>Open <strong>Your Timeline</strong>.</li>
                  <li>Use the Timeline export / backup / download option.</li>
                  <li>Upload the exported <strong>location-history.json</strong> file here.</li>
                </ol>
                <p className="mt-3 text-xs text-muted-foreground">
                  Desktop Google Takeout may not show the same Timeline export for every account. The phone export is the main supported path.
                </p>
              </div>

              <img
                src="/phone-export.png"
                alt="How to export your Google travel history from Google Maps on your phone"
                className="mx-auto h-auto w-full max-w-[700px] rounded-xl border border-border bg-white"
              />
            </div>
          </div>
        </div>
      )}

      <FuzzyReviewModal openSignal={fuzzyReviewSignal} />
    </AppLayout>
  );
}


