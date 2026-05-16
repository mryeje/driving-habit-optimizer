import { createFileRoute } from "@tanstack/react-router";
import { AppLayout } from "@/components/AppLayout";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useSettings, type Settings } from "@/lib/settings";
import { useState, useEffect } from "react";
import { toast } from "sonner";

export const Route = createFileRoute("/settings")({
  component: SettingsPage,
});

function SettingsPage() {
  const { settings, update } = useSettings();
  const [draft, setDraft] = useState<Settings>(settings);

  useEffect(() => setDraft(settings), [settings]);

  const save = () => {
    update(draft);
    toast.success("Settings saved");
  };

  return (
    <AppLayout>
      <div className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
        <p className="text-muted-foreground mt-1">Personalize your driving coach.</p>
      </div>

      <Card className="p-6 border-border max-w-2xl">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <Label htmlFor="fuel">Fuel price ($/L)</Label>
            <Input id="fuel" type="number" step="0.01" value={draft.fuelPricePerLitre}
              onChange={(e) => setDraft({ ...draft, fuelPricePerLitre: parseFloat(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="eff">Vehicle efficiency (L/100km)</Label>
            <Input id="eff" type="number" step="0.1" value={draft.efficiencyL100km}
              onChange={(e) => setDraft({ ...draft, efficiencyL100km: parseFloat(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="home">Home label</Label>
            <Input id="home" value={draft.homeLabel}
              onChange={(e) => setDraft({ ...draft, homeLabel: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="work">Work label</Label>
            <Input id="work" value={draft.workLabel}
              onChange={(e) => setDraft({ ...draft, workLabel: e.target.value })} />
          </div>
        </div>

        <div className="mt-6">
          <Label className="mb-3 block">Preferred insight style</Label>
          <RadioGroup
            value={draft.insightStyle}
            onValueChange={(v) => setDraft({ ...draft, insightStyle: v as Settings["insightStyle"] })}
            className="grid grid-cols-1 sm:grid-cols-3 gap-3"
          >
            {[
              { v: "time", label: "Time savings" },
              { v: "fuel", label: "Fuel savings" },
              { v: "low-stress", label: "Low-stress driving" },
            ].map((o) => (
              <Label key={o.v} htmlFor={`is-${o.v}`}
                className="flex items-center gap-3 rounded-lg border border-border p-3 cursor-pointer hover:bg-secondary/50">
                <RadioGroupItem id={`is-${o.v}`} value={o.v} />
                <span>{o.label}</span>
              </Label>
            ))}
          </RadioGroup>
        </div>

        <div className="mt-6 flex justify-end">
          <Button onClick={save}>Save settings</Button>
        </div>
      </Card>
    </AppLayout>
  );
}
