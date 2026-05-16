import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { RouteType } from "@/lib/sample-data";
import {
  deleteLocationOverride,
  listLocationOverrides,
  saveLocationOverride,
  type SavedLocation,
} from "@/lib/location-overrides";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppLayout } from "@/components/AppLayout";

export const Route = createFileRoute("/settings")({
  component: SettingsPage,
});

const PURPOSES: RouteType[] = [
  "school",
  "errand",
  "medical",
  "sports",
  "work",
  "home",
  "unknown",
];

interface EditingLocation {
  key: string;
  label: string;
  purpose: RouteType;
}

function SettingsPage() {
  const [locations, setLocations] = useState<SavedLocation[]>([]);
  const [editing, setEditing] = useState<EditingLocation | null>(null);

  const refresh = () => {
    setLocations(listLocationOverrides());
  };

  useEffect(() => {
    refresh();
  }, []);

  const startEdit = (item: SavedLocation) => {
    setEditing({
      key: item.key,
      label: item.label,
      purpose: item.purpose,
    });
  };

  const cancelEdit = () => {
    setEditing(null);
  };

  const saveEdit = (item: SavedLocation) => {
    if (!editing || editing.key !== item.key) return;

    const label = editing.label.trim();

    if (!label) {
      window.alert("Location name cannot be empty.");
      return;
    }

    saveLocationOverride(item.lat, item.lon, {
      label,
      purpose: editing.purpose,
      confidence: "high",
      source: "user-override",
    });

    setEditing(null);
    refresh();
  };

  const removeLocation = (item: SavedLocation) => {
    const ok = window.confirm(`Delete saved location "${item.label}"?`);
    if (!ok) return;

    deleteLocationOverride(item.key);

    if (editing?.key === item.key) {
      setEditing(null);
    }

    refresh();
  };

  return (
    <AppLayout>
      <div className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold">Settings</h1>
          <p className="text-sm text-muted-foreground">
            Manage local app preferences and saved location corrections.
          </p>
        </div>

        <Card className="mb-6 border-border p-4">
          <h2 className="mb-2 text-lg font-semibold">Saved Locations</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            These are location corrections saved on this browser. They are reused on future imports.
          </p>

          {locations.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
              No saved locations yet. Edit a location from the Trips table to save one.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Purpose</th>
                    <th className="px-3 py-2">Confidence</th>
                    <th className="px-3 py-2">Source</th>
                    <th className="px-3 py-2">Coordinates</th>
                    <th className="px-3 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {locations.map((item) => {
                    const isEditing = editing?.key === item.key;

                    return (
                      <tr key={item.key} className="border-b border-border/70">
                        <td className="px-3 py-3">
                          {isEditing ? (
                            <Input
                              value={editing.label}
                              onChange={(e) =>
                                setEditing({
                                  ...editing,
                                  label: e.target.value,
                                })
                              }
                              className="h-8 min-w-[220px]"
                            />
                          ) : (
                            <div className="font-medium">{item.label}</div>
                          )}
                        </td>

                        <td className="px-3 py-3">
                          {isEditing ? (
                            <select
                              value={editing.purpose}
                              onChange={(e) =>
                                setEditing({
                                  ...editing,
                                  purpose: e.target.value as RouteType,
                                })
                              }
                              className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                            >
                              {PURPOSES.map((purpose) => (
                                <option key={purpose} value={purpose}>
                                  {purpose}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span>{item.purpose}</span>
                          )}
                        </td>

                        <td className="px-3 py-3 text-muted-foreground">
                          {item.confidence}
                        </td>

                        <td className="px-3 py-3 text-muted-foreground">
                          {item.source}
                        </td>

                        <td className="px-3 py-3 text-muted-foreground">
                          {item.lat.toFixed(5)}, {item.lon.toFixed(5)}
                        </td>

                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-2">
                            <a
                              className="text-primary underline-offset-2 hover:underline"
                              href={`https://www.google.com/maps/search/?api=1&query=${item.lat},${item.lon}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Map
                            </a>

                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  className="text-primary underline-offset-2 hover:underline"
                                  onClick={() => saveEdit(item)}
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  className="text-muted-foreground underline-offset-2 hover:underline"
                                  onClick={cancelEdit}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="text-primary underline-offset-2 hover:underline"
                                onClick={() => startEdit(item)}
                              >
                                Edit
                              </button>
                            )}

                            <button
                              type="button"
                              className="text-destructive underline-offset-2 hover:underline"
                              onClick={() => removeLocation(item)}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="border-border p-4">
          <h2 className="mb-2 text-lg font-semibold">Local data note</h2>
          <p className="text-sm text-muted-foreground">
            Saved locations are stored locally in this browser. They do not sync across devices yet.
          </p>
        </Card>
      </div>
    </AppLayout>
  );
}
