import { useEffect, useState } from "react";

export interface Settings {
  fuelPricePerLitre: number;
  efficiencyL100km: number;
  homeLabel: string;
  workLabel: string;
  insightStyle: "time" | "fuel" | "low-stress";
}

export const defaultSettings: Settings = {
  fuelPricePerLitre: 1.65,
  efficiencyL100km: 8.2,
  homeLabel: "Home",
  workLabel: "Work",
  insightStyle: "time",
};

const KEY = "dho-settings-v1";

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(defaultSettings);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) setSettings({ ...defaultSettings, ...JSON.parse(raw) });
    } catch {}
  }, []);

  const update = (s: Settings) => {
    setSettings(s);
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {}
  };

  return { settings, update };
}

export function fuelCost(distanceKm: number, s: Settings): number {
  return (distanceKm * s.efficiencyL100km / 100) * s.fuelPricePerLitre;
}
