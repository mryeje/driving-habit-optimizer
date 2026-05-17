import { sampleTrips, type Trip } from "./sample-data";
import { fuelCost, type Settings } from "./settings";

export interface WeeklySummary {
  totalTrips: number;
  totalDistanceKm: number;
  totalFuelCost: number;
  totalDurationMin: number;
  potentialSavings: number;
  commuteGrade: string;
}

export type Actionability = "actionable" | "maybe" | "not";
export type Confidence = "high" | "medium" | "low";

export interface InsightTripRef {
  id: string;
  date: string;
  departure: string;
  durationMin: number;
  route: string;
}

export interface InsightOutlier extends InsightTripRef {
  reason: string;
}

export interface InsightDetails {
  dateRange?: string;
  routeOrGroup?: string;
  tripsUsed: number;
  averageDurationMin?: number;
  bestExample?: InsightTripRef;
  worstExample?: InsightTripRef;
  excludedOutliers: InsightOutlier[];
  includedTrips: InsightTripRef[];
  rationale: string;
  calculation: string;
  whyShown: string;
}

export interface Insight {
  id: string;
  title: string;
  body: string;
  category: "time" | "fuel" | "low-stress";
  impact: number;
  actionability: Actionability;
  confidence: Confidence;
  details: InsightDetails;
}

const MIN_DATA_TRIPS = 3;

// --------------- purpose / obligation detection ---------------

const OBLIGATION_KEYWORDS = [
  "home", "work", "school", "daycare", "bus stop", "doctor", "clinic",
  "hospital", "medical", "appointment", "practice", "volleyball", "gym class",
  "pickup", "drop off", "dropoff", "drop-off", "office",
];

const FLEXIBLE_KEYWORDS = [
  "grocery", "store", "shopping", "mall", "walmart", "sobeys", "superstore",
  "costco", "canadian tire", "pharmacy", "restaurant", "cafe", "coffee",
  "errand", "plaza", "hardware", "market",
];

function labelMatches(label: string, keywords: string[]): boolean {
  const l = label.toLowerCase();
  return keywords.some((k) => l.includes(k));
}

function isObligationLabel(label: string): boolean {
  return labelMatches(label, OBLIGATION_KEYWORDS);
}

function isFlexibleLabel(label: string): boolean {
  return labelMatches(label, FLEXIBLE_KEYWORDS);
}

function tripIsObligation(t: Trip): boolean {
  const obligationTypes = new Set([
    "commute",
    "school",
    "medical",
    "home",
    "work",
    "sports",
  ]);

  if (obligationTypes.has(t.routeType)) return true;

  return isObligationLabel(t.startLabel) || isObligationLabel(t.endLabel);
}

function tripIsFlexible(t: Trip): boolean {
  if (tripIsObligation(t)) return false;

  if (t.routeType === "errand" || t.routeType === "grocery" || t.routeType === "visit") return true;

  // Unknown should not be treated as confidently actionable.
  if (t.routeType === "unknown") return false;

  return isFlexibleLabel(t.startLabel) || isFlexibleLabel(t.endLabel);
}

// ----------------------- helpers -----------------------

function depHour(t: Trip): number {
  return parseInt(t.departure.slice(0, 2), 10);
}

function routeKey(t: Trip): string {
  return `${t.startLabel} → ${t.endLabel}`;
}

function avg(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function formatHour(h: number): string {
  const hh = ((h % 24) + 24) % 24;
  const period = hh >= 12 ? "PM" : "AM";
  const display = hh % 12 === 0 ? 12 : hh % 12;
  return `${display}:00 ${period}`;
}

function dateRangeOf(trips: Trip[]): string | undefined {
  if (!trips.length) return undefined;
  const sorted = [...trips].map((t) => t.date).sort();
  return sorted[0] === sorted[sorted.length - 1]
    ? sorted[0]
    : `${sorted[0]} → ${sorted[sorted.length - 1]}`;
}

function toRef(t: Trip): InsightTripRef {
  return {
    id: t.id,
    date: t.date,
    departure: t.departure,
    durationMin: t.durationMin,
    route: routeKey(t),
  };
}

// Outlier detection: > 2.5x median or > median + 3 * MAD-equivalent
function partitionOutliers(trips: Trip[]): { kept: Trip[]; outliers: InsightOutlier[] } {
  if (trips.length < 3) return { kept: trips, outliers: [] };
  const durations = trips.map((t) => t.durationMin);
  const med = median(durations);
  const kept: Trip[] = [];
  const outliers: InsightOutlier[] = [];
  for (const t of trips) {
    const ratio = med > 0 ? t.durationMin / med : 1;
    if (ratio >= 2.5 || t.durationMin > med + 120) {
      outliers.push({
        ...toRef(t),
        reason: `Duration ${t.durationMin} min is ${ratio.toFixed(1)}× the median (${Math.round(med)} min)`,
      });
    } else {
      kept.push(t);
    }
  }
  return { kept, outliers };
}

// ------------------ rule analyses ------------------

interface RepeatedDestination {
  label: string;
  visits: number;
  distinctDays: number;
  trips: Trip[];
  flexible: boolean;
}

function repeatedDestinations(trips: Trip[], s: Settings): RepeatedDestination[] {
  const counts = new Map<string, { visits: number; days: Set<string>; trips: Trip[] }>();
  for (const t of trips) {
    for (const label of [t.startLabel, t.endLabel]) {
      if (!label || label === s.homeLabel || label === s.workLabel) continue;
      const entry = counts.get(label) ?? { visits: 0, days: new Set<string>(), trips: [] };
      entry.visits += 1;
      entry.days.add(t.date);
      entry.trips.push(t);
      counts.set(label, entry);
    }
  }
  return Array.from(counts.entries())
    .map(([label, v]) => ({
      label,
      visits: v.visits,
      distinctDays: v.days.size,
      trips: v.trips,
      flexible: isFlexibleLabel(label) || !isObligationLabel(label),
    }))
    .filter((r) => r.visits >= 2)
    .sort((a, b) => b.visits - a.visits);
}

interface DepartureComparison {
  route: string;
  earlyHour: number;
  laterHour: number;
  earlyAvg: number;
  laterAvg: number;
  perTripSaveMin: number;
  weeklySaveMin: number;
  earlyTrips: Trip[];
  laterTrips: Trip[];
  outliers: InsightOutlier[];
}

function departureComparisons(trips: Trip[]): DepartureComparison[] {
  const byRoute = new Map<string, Trip[]>();
  for (const t of trips) {
    // Skip obligations and same-start/end routes
    if (tripIsObligation(t)) continue;
    if (t.startLabel === t.endLabel) continue;
    if (!tripIsFlexible(t)) continue;
    const k = routeKey(t);
    byRoute.set(k, [...(byRoute.get(k) ?? []), t]);
  }
  const out: DepartureComparison[] = [];
  byRoute.forEach((rs, route) => {
    if (rs.length < 6) return; // need ≥3 in each group
    const { kept, outliers } = partitionOutliers(rs);
    if (kept.length < 6) return;
    // Split by morning vs afternoon
    const sorted = [...kept].sort((a, b) => depHour(a) - depHour(b));
    const mid = Math.floor(sorted.length / 2);
    const early = sorted.slice(0, mid);
    const later = sorted.slice(mid);
    if (early.length < 3 || later.length < 3) return;
    const earlyHour = Math.round(avg(early.map(depHour)));
    const laterHour = Math.round(avg(later.map(depHour)));
    if (earlyHour === laterHour) return;
    const earlyAvg = avg(early.map((t) => t.durationMin));
    const laterAvg = avg(later.map((t) => t.durationMin));
    const save = laterAvg - earlyAvg;
    if (save < 3) return;
    out.push({
      route,
      earlyHour,
      laterHour,
      earlyAvg,
      laterAvg,
      perTripSaveMin: save,
      weeklySaveMin: save * later.length,
      earlyTrips: early,
      laterTrips: later,
      outliers,
    });
  });
  return out.sort((a, b) => b.weeklySaveMin - a.weeklySaveMin);
}

interface ConsolidationOpportunity {
  label: string;
  separateDays: number;
  avgRoundTripKm: number;
  savedKm: number;
  trips: Trip[];
  flexible: boolean;
}

function consolidationOpportunities(trips: Trip[], s: Settings): ConsolidationOpportunity[] {
  const byLabel = new Map<string, Trip[]>();
  for (const t of trips) {
    for (const label of [t.startLabel, t.endLabel]) {
      if (!label || label === s.homeLabel || label === s.workLabel) continue;
      byLabel.set(label, [...(byLabel.get(label) ?? []), t]);
    }
  }
  const out: ConsolidationOpportunity[] = [];
  byLabel.forEach((rs, label) => {
    const days = new Set(rs.map((t) => t.date));
    if (days.size < 2) return;
    const flexible = isFlexibleLabel(label) && !isObligationLabel(label);
    const distancePerDay = new Map<string, number>();
    rs.forEach((t) => {
      distancePerDay.set(t.date, (distancePerDay.get(t.date) ?? 0) + t.distanceKm);
    });
    const avgRoundTrip = avg(Array.from(distancePerDay.values()));
    const savedKm = (days.size - 1) * avgRoundTrip;
    out.push({ label, separateDays: days.size, avgRoundTripKm: avgRoundTrip, savedKm, trips: rs, flexible });
  });
  // Only flexible labels are real consolidation opportunities
  return out
    .filter((c) => c.flexible)
    .sort((a, b) => b.savedKm - a.savedKm);
}

interface FrequencyPeak {
  hour: number;
  count: number;
  share: number;
  trips: Trip[];
}

function frequencyPeak(trips: Trip[]): FrequencyPeak | null {
  if (!trips.length) return null;
  const buckets = new Array(24).fill(0) as number[];
  trips.forEach((t) => {
    const h = depHour(t);
    if (h >= 0 && h < 24) buckets[h] += 1;
  });
  let peakHour = 0;
  for (let i = 1; i < 24; i++) if (buckets[i] > buckets[peakHour]) peakHour = i;
  if (buckets[peakHour] < 2) return null;
  return {
    hour: peakHour,
    count: buckets[peakHour],
    share: buckets[peakHour] / trips.length,
    trips: trips.filter((t) => depHour(t) === peakHour),
  };
}

interface SavingsEstimate {
  fuelDollars: number;
  km: number;
  minutes: number;
}

function savingsEstimate(trips: Trip[], s: Settings): SavingsEstimate {
  const cons = consolidationOpportunities(trips, s);
  const km = cons.reduce((a, c) => a + c.savedKm, 0);
  const dep = departureComparisons(trips);
  const minutes = dep.reduce((a, d) => a + d.weeklySaveMin, 0);
  return { fuelDollars: fuelCost(km, s), km, minutes };
}

// ------------------ public API ------------------

export function weeklySummary(s: Settings, trips: Trip[] = sampleTrips): WeeklySummary {
  const totalDistance = trips.reduce((a, t) => a + t.distanceKm, 0);
  const totalDuration = trips.reduce((a, t) => a + t.durationMin, 0);
  const totalFuel = trips.reduce((a, t) => a + fuelCost(t.distanceKm, s), 0);
  const savings = savingsEstimate(trips, s);

  const commutes = trips.filter((t) => t.routeType === "commute" || t.routeType === "smooth-flow");
  const a = avg(commutes.map((t) => t.durationMin));
  const best = commutes.length ? Math.min(...commutes.map((t) => t.durationMin)) : 0;
  const ratio = a > 0 ? best / a : 1;
  const grade = !commutes.length
    ? "—"
    : ratio > 0.92 ? "A" : ratio > 0.85 ? "B" : ratio > 0.78 ? "C" : ratio > 0.7 ? "D" : "F";

  return {
    totalTrips: trips.length,
    totalDistanceKm: totalDistance,
    totalFuelCost: totalFuel,
    totalDurationMin: totalDuration,
    potentialSavings: savings.fuelDollars,
    commuteGrade: grade,
  };
}

function bestWorst(trips: Trip[]): { best?: InsightTripRef; worst?: InsightTripRef } {
  if (!trips.length) return {};
  const sorted = [...trips].sort((a, b) => a.durationMin - b.durationMin);
  return { best: toRef(sorted[0]), worst: toRef(sorted[sorted.length - 1]) };
}

export function generateInsights(s: Settings, trips: Trip[] = sampleTrips): Insight[] {
  if (trips.length < MIN_DATA_TRIPS) {
    return [
      {
        id: "not-enough-data",
        title: "Not enough trips yet",
        body: `Log at least ${MIN_DATA_TRIPS} trips to start seeing personalized insights about your driving patterns.`,
        category: "low-stress",
        impact: 0,
        actionability: "not",
        confidence: "low",
        details: {
          tripsUsed: trips.length,
          excludedOutliers: [],
          includedTrips: trips.map(toRef),
          rationale: "Insights need a minimum of 3 trips to find patterns.",
          calculation: `Current trip count: ${trips.length}. Minimum required: ${MIN_DATA_TRIPS}.`,
          whyShown: "Triggered when total trip count is below the minimum threshold.",
        },
      },
    ];
  }

  const insights: Insight[] = [];

  // 1. Repeated destinations
  const repeats = repeatedDestinations(trips, s);
  repeats.slice(0, 2).forEach((r) => {
    const actionable: Actionability = r.flexible ? "actionable" : "not";
    const confidence: Confidence = r.visits >= 4 ? "high" : r.visits >= 3 ? "medium" : "low";
    const verb = actionable === "actionable" ? "Worth grouping these into fewer trips." :
      "This appears to be a recurring obligation, so it may not be flexible.";
    const lead = confidence === "low" ? "Possible pattern:" : "";
    insights.push({
      id: `repeated-${r.label}`,
      title: `Frequent stops at ${r.label}`,
      body: `${lead} You visited ${r.label} ${r.visits} times across ${r.distinctDays} ${r.distinctDays === 1 ? "day" : "days"}. ${verb}`.trim(),
      category: "fuel",
      impact: r.flexible ? r.visits * 5 : 0,
      actionability: actionable,
      confidence,
      details: {
        dateRange: dateRangeOf(r.trips),
        routeOrGroup: r.label,
        tripsUsed: r.trips.length,
        excludedOutliers: [],
        includedTrips: r.trips.map(toRef),
        rationale: actionable === "actionable"
          ? `${r.label} matches a flexible-errand keyword, so combining visits could save trips.`
          : `${r.label} looks like a recurring obligation (school/work/medical/etc.), so consolidation may not apply.`,
        calculation: `Counted ${r.visits} visits across ${r.distinctDays} distinct days. Excluded Home and Work labels from this count.`,
        whyShown: "Triggered when a non-Home/Work label appears in 2+ trips in the dataset.",
      },
    });
  });

  // 2. Departure-time comparisons (only flexible, non-same-label routes, ≥3 per group, outliers excluded)
  const deps = departureComparisons(trips);
  deps.slice(0, 1).forEach((d) => {
    const totalKept = d.earlyTrips.length + d.laterTrips.length;
    const confidence: Confidence = totalKept >= 10 ? "high" : totalKept >= 6 ? "medium" : "low";
    const lead = confidence === "low" ? "Possible pattern:" : "Based on";
    const allKept = [...d.earlyTrips, ...d.laterTrips];
    const bw = bestWorst(allKept);
    insights.push({
      id: `early-${d.route}`,
      title: `Earlier departures on ${d.route} look faster`,
      body: `${lead} ${totalKept} similar trips, departures around ${formatHour(d.earlyHour)} averaged ${Math.round(d.earlyAvg)} min. Similar trips around ${formatHour(d.laterHour)} averaged ${Math.round(d.laterAvg)} min. This may be worth testing if the trip is flexible.`,
      category: "time",
      impact: Math.round(d.weeklySaveMin),
      actionability: "maybe",
      confidence,
      details: {
        dateRange: dateRangeOf(allKept),
        routeOrGroup: d.route,
        tripsUsed: totalKept,
        averageDurationMin: Math.round(avg(allKept.map((t) => t.durationMin))),
        bestExample: bw.best,
        worstExample: bw.worst,
        excludedOutliers: d.outliers,
        includedTrips: allKept.map(toRef),
        rationale: `Compared ${d.earlyTrips.length} trips departing earlier (avg ${formatHour(d.earlyHour)}) against ${d.laterTrips.length} trips departing later (avg ${formatHour(d.laterHour)}). Excluded ${d.outliers.length} outlier(s).`,
        calculation: `Average duration of early group: ${d.earlyAvg.toFixed(1)} min. Average of later group: ${d.laterAvg.toFixed(1)} min. Difference: ${d.perTripSaveMin.toFixed(1)} min/trip × ${d.laterTrips.length} later trips ≈ ${Math.round(d.weeklySaveMin)} min total.`,
        whyShown: "Triggered when a non-obligation route has ≥3 comparable trips in each time group, the start and end labels differ, outliers are removed, and the difference exceeds 3 minutes.",
      },
    });
  });

  // 3. Errand consolidation (flexible only)
  const cons = consolidationOpportunities(trips, s);
  cons.slice(0, 1).forEach((c) => {
    if (c.separateDays < 2) return;
    const confidence: Confidence = c.separateDays >= 4 ? "high" : c.separateDays >= 3 ? "medium" : "low";
    insights.push({
      id: `consolidate-${c.label}`,
      title: `Consolidate trips to ${c.label}`,
      body: `${c.separateDays} separate days included a stop at ${c.label}. Combining them could cut about ${c.savedKm.toFixed(1)} km and roughly $${fuelCost(c.savedKm, s).toFixed(2)} in fuel.`,
      category: "fuel",
      impact: Math.round(fuelCost(c.savedKm, s) * 10),
      actionability: "actionable",
      confidence,
      details: {
        dateRange: dateRangeOf(c.trips),
        routeOrGroup: c.label,
        tripsUsed: c.trips.length,
        excludedOutliers: [],
        includedTrips: c.trips.map(toRef),
        rationale: `${c.label} matches a flexible-errand keyword (grocery/store/pharmacy/etc.), so combining visits is realistic.`,
        calculation: `${c.separateDays} distinct days × avg ${c.avgRoundTripKm.toFixed(1)} km per visit. Combining ${c.separateDays} trips into 1 saves ≈ ${c.savedKm.toFixed(1)} km.`,
        whyShown: "Triggered when a flexible-errand label appears on 2+ separate days.",
      },
    });
  });

  // 4. Frequency peak
  const peak = frequencyPeak(trips);
  if (peak) {
    const confidence: Confidence = peak.count >= 5 ? "high" : peak.count >= 3 ? "medium" : "low";
    insights.push({
      id: "peak-hour",
      title: "Most of your driving clusters at one time",
      body: `${peak.count} trips (${Math.round(peak.share * 100)}%) start around ${formatHour(peak.hour)}. Shifting flexible trips off this window could mean lighter traffic.`,
      category: "low-stress",
      impact: Math.round(peak.share * 50),
      actionability: "maybe",
      confidence,
      details: {
        dateRange: dateRangeOf(peak.trips),
        routeOrGroup: `Departures around ${formatHour(peak.hour)}`,
        tripsUsed: peak.trips.length,
        excludedOutliers: [],
        includedTrips: peak.trips.map(toRef),
        rationale: "Identifies the busiest single hour of departures across all trips.",
        calculation: `Bucketed all ${trips.length} trips by departure hour. Peak: ${peak.hour}:00 with ${peak.count} trips (${Math.round(peak.share * 100)}%).`,
        whyShown: "Triggered when any single hour of the day contains 2+ trip departures.",
      },
    });
  }

  // 5. Total savings opportunity
  const sav = savingsEstimate(trips, s);
  if (sav.km > 1 || sav.minutes > 5) {
    insights.push({
      id: "total-savings",
      title: "Estimated weekly savings opportunity",
      body: `Acting on the suggestions above could save roughly ${sav.km.toFixed(1)} km, ${Math.round(sav.minutes)} min, and $${sav.fuelDollars.toFixed(2)} in fuel each week.`,
      category: s.insightStyle === "time" ? "time" : "fuel",
      impact: Math.round(sav.fuelDollars * 10 + sav.minutes),
      actionability: "maybe",
      confidence: "medium",
      details: {
        tripsUsed: trips.length,
        excludedOutliers: [],
        includedTrips: trips.map(toRef),
        rationale: "Sums savings from flexible-errand consolidation and non-obligation departure-time comparisons.",
        calculation: `Consolidation km: ${sav.km.toFixed(1)}. Departure-shift minutes: ${Math.round(sav.minutes)}. Fuel cost of saved km at current rate: $${sav.fuelDollars.toFixed(2)}.`,
        whyShown: "Triggered when at least 1 km or 5 min of potential savings is detected.",
      },
    });
  }

  if (insights.length === 0) {
    insights.push({
      id: "all-good",
      title: "Your driving patterns look efficient",
      body: "No standout issues detected this week. Keep logging trips to track changes over time.",
      category: "low-stress",
      impact: 0,
      actionability: "not",
      confidence: "medium",
      details: {
        tripsUsed: trips.length,
        excludedOutliers: [],
        includedTrips: trips.map(toRef),
        rationale: "No rule produced an actionable suggestion.",
        calculation: "All rule analyses returned empty results.",
        whyShown: "Fallback when no other insight rule fires.",
      },
    });
  }

  insights.sort((a, b) => {
    const pref = s.insightStyle === "time" ? "time" : s.insightStyle === "fuel" ? "fuel" : "low-stress";
    const score = (i: Insight) => (i.category === pref ? 1000 : 0) + i.impact;
    return score(b) - score(a);
  });

  return insights;
}

export function topRecommendation(s: Settings, trips: Trip[] = sampleTrips): Insight | null {
  if (trips.length < MIN_DATA_TRIPS) return null;
  const all = generateInsights(s, trips);
  const real = all.filter((i) => i.id !== "not-enough-data" && i.actionability === "actionable" && i.impact > 0);
  return real[0] ?? null;
}

