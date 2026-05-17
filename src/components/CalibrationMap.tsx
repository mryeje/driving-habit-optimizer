import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";

interface CalibrationMapProps {
  detectedLat: number;
  detectedLon: number;
  correctedLat: number;
  correctedLon: number;
  draggable: boolean;
  onCorrectedChange?: (lat: number, lon: number) => void;
}

export function CalibrationMap({
  detectedLat,
  detectedLon,
  correctedLat,
  correctedLon,
  draggable,
  onCorrectedChange,
}: CalibrationMapProps) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const callbackRef = useRef(onCorrectedChange);

  useEffect(() => {
    callbackRef.current = onCorrectedChange;
  }, [onCorrectedChange]);

  useEffect(() => {
    let cancelled = false;
    let map: import("leaflet").Map | null = null;

    async function setup() {
      if (!elRef.current) return;

      const L = await import("leaflet");
      if (cancelled || !elRef.current) return;

      map = L.map(elRef.current, {
        center: [detectedLat, detectedLon],
        zoom: 17,
        scrollWheelZoom: true,
        zoomAnimation: false,
        fadeAnimation: false,
        markerZoomAnimation: false,
      });

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap contributors",
      }).addTo(map);

      const detectedIcon = L.divIcon({
        className: "",
        html: '<div style="width:18px;height:18px;border-radius:9999px;background:#2563eb;border:3px solid white;box-shadow:0 1px 6px rgba(0,0,0,.35);"></div>',
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });

      const correctedIcon = L.divIcon({
        className: "",
        html: '<div style="width:22px;height:22px;border-radius:9999px;background:#dc2626;border:3px solid white;box-shadow:0 1px 6px rgba(0,0,0,.35);"></div>',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });

      L.marker([detectedLat, detectedLon], {
        icon: detectedIcon,
        draggable: false,
      })
        .addTo(map)
        .bindTooltip("Detected point");

      const correctedMarker = L.marker([correctedLat, correctedLon], {
        icon: correctedIcon,
        draggable,
      })
        .addTo(map)
        .bindTooltip(draggable ? "Drag corrected point" : "Corrected point");

      if (draggable) {
        correctedMarker.on("dragend", () => {
          const pos = correctedMarker.getLatLng();
          callbackRef.current?.(pos.lat, pos.lng);
        });
      }

      const bounds = L.latLngBounds([
        [detectedLat, detectedLon],
        [correctedLat, correctedLon],
      ]);

      map.fitBounds(bounds.pad(0.25), {
        maxZoom: 18,
        animate: false,
      });

      window.setTimeout(() => {
        if (!cancelled) {
          map?.invalidateSize();
        }
      }, 100);
    }

    setup();

    return () => {
      cancelled = true;

      if (map) {
        map.off();
        map.remove();
        map = null;
      }
    };
  }, [detectedLat, detectedLon, correctedLat, correctedLon, draggable]);

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div ref={elRef} className="h-72 w-full" />
      <div className="flex gap-4 border-t border-border px-3 py-2 text-xs text-muted-foreground">
        <span>Blue = detected</span>
        <span>Red = corrected</span>
        {draggable && <span>Drag the red marker to the real location</span>}
      </div>
    </div>
  );
}
