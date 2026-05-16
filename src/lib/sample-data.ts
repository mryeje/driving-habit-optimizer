export type RouteType =
  | "fastest"
  | "smooth-flow"
  | "errand"
  | "commute"
  | "school"
  | "sports"
  | "medical"
  | "home"
  | "work"
  | "unknown";

export interface Trip {
  id: string;
  date: string; // YYYY-MM-DD
  weekday: string;
  startLabel: string;
  endLabel: string;
  departure: string; // HH:MM
  arrival: string; // HH:MM
  distanceKm: number;
  durationMin: number;
  routeType: RouteType;

  // Optional richer import metadata
  startLat?: number;
  startLon?: number;
  endLat?: number;
  endLon?: number;
  startClusterId?: string;
  endClusterId?: string;
  startPurpose?: RouteType;
  endPurpose?: RouteType;
  startConfidence?: "high" | "medium" | "low";
  endConfidence?: "high" | "medium" | "low";
  startSource?: string;
  endSource?: string;
}

export const sampleTrips: Trip[] = [
  { id: "t1", date: "2026-05-04", weekday: "Mon", startLabel: "Home", endLabel: "Work", departure: "08:05", arrival: "08:42", distanceKm: 18.4, durationMin: 37, routeType: "commute" },
  { id: "t2", date: "2026-05-04", weekday: "Mon", startLabel: "Work", endLabel: "Home", departure: "17:10", arrival: "17:55", distanceKm: 18.6, durationMin: 45, routeType: "commute" },
  { id: "t3", date: "2026-05-05", weekday: "Tue", startLabel: "Home", endLabel: "Work", departure: "08:02", arrival: "08:36", distanceKm: 18.4, durationMin: 34, routeType: "commute" },
  { id: "t4", date: "2026-05-05", weekday: "Tue", startLabel: "Work", endLabel: "Bayer's Lake", departure: "17:15", arrival: "17:48", distanceKm: 12.1, durationMin: 33, routeType: "errand" },
  { id: "t5", date: "2026-05-05", weekday: "Tue", startLabel: "Bayer's Lake", endLabel: "Home", departure: "18:20", arrival: "18:55", distanceKm: 14.0, durationMin: 35, routeType: "errand" },
  { id: "t6", date: "2026-05-06", weekday: "Wed", startLabel: "Home", endLabel: "Work", departure: "08:08", arrival: "08:47", distanceKm: 18.4, durationMin: 39, routeType: "commute" },
  { id: "t7", date: "2026-05-06", weekday: "Wed", startLabel: "Work", endLabel: "Home", departure: "17:05", arrival: "17:46", distanceKm: 18.6, durationMin: 41, routeType: "commute" },
  { id: "t8", date: "2026-05-07", weekday: "Thu", startLabel: "Home", endLabel: "Work", departure: "08:15", arrival: "09:05", distanceKm: 18.4, durationMin: 50, routeType: "commute" },
  { id: "t9", date: "2026-05-07", weekday: "Thu", startLabel: "Work", endLabel: "Bayer's Lake", departure: "17:20", arrival: "18:02", distanceKm: 12.1, durationMin: 42, routeType: "errand" },
  { id: "t10", date: "2026-05-07", weekday: "Thu", startLabel: "Bayer's Lake", endLabel: "Home", departure: "18:30", arrival: "19:08", distanceKm: 14.0, durationMin: 38, routeType: "errand" },
  { id: "t11", date: "2026-05-08", weekday: "Fri", startLabel: "Home", endLabel: "Work", departure: "07:50", arrival: "08:20", distanceKm: 18.4, durationMin: 30, routeType: "smooth-flow" },
  { id: "t12", date: "2026-05-08", weekday: "Fri", startLabel: "Work", endLabel: "Home", departure: "16:45", arrival: "17:22", distanceKm: 18.6, durationMin: 37, routeType: "smooth-flow" },
  { id: "t13", date: "2026-05-09", weekday: "Sat", startLabel: "Home", endLabel: "Bayer's Lake", departure: "10:15", arrival: "10:42", distanceKm: 13.5, durationMin: 27, routeType: "errand" },
  { id: "t14", date: "2026-05-09", weekday: "Sat", startLabel: "Bayer's Lake", endLabel: "Home", departure: "11:30", arrival: "11:58", distanceKm: 13.7, durationMin: 28, routeType: "errand" },
  { id: "t15", date: "2026-05-10", weekday: "Sun", startLabel: "Home", endLabel: "Park", departure: "14:00", arrival: "14:18", distanceKm: 8.2, durationMin: 18, routeType: "fastest" },
  { id: "t16", date: "2026-05-10", weekday: "Sun", startLabel: "Park", endLabel: "Home", departure: "16:30", arrival: "16:49", distanceKm: 8.2, durationMin: 19, routeType: "fastest" },
];


