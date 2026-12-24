"use client";

/**
 * Where a quantity was measured: taken from the phone in one press, or typed from a handheld GPS.
 *
 * Both numbers are checked as they are typed. A pair copied from a map ("28.613939, 77.209023")
 * fills both boxes, and a point that is possible but unlikely — swapped, or outside the country — is
 * questioned without being refused.
 */

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, LocateFixed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  coordinateDoubt,
  readCoordinate,
  splitCoordinatePair,
  type SurveyFormValues,
} from "@/lib/project-management-survey-records";

export type SurveyPointValues = Pick<SurveyFormValues, "latitude" | "longitude" | "accuracyM" | "capturedAt">;

/** Beyond this the phone's own position could be at the next tower. */
const ROUGH_ACCURACY_M = 50;

const LOCATION_FAILURE: Record<number, string> = {
  1: "Location is switched off for this app. Allow it in the settings of this device, or type the coordinates.",
  2: "This device could not find its position. Move into the open and try again, or type the coordinates.",
  3: "This device took too long to find its position. Move into the open and try again, or type the coordinates.",
};

export function SurveyLocationField({
  label,
  isRequired,
  values,
  onChange,
  problems,
  missing,
  disabled,
}: {
  /** As Settings › Field Control names it. */
  label: string;
  isRequired: boolean;
  values: SurveyPointValues;
  onChange: (values: SurveyPointValues) => void;
  /** What stops the survey being sent, once sending was tried. */
  problems: { latitude?: string; longitude?: string };
  /** The same when there is no point at all and there has to be one. */
  missing: string;
  disabled: boolean;
}) {
  const [isLocating, setIsLocating] = useState(false);
  const [failure, setFailure] = useState("");
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const locate = () => {
    if (!("geolocation" in navigator)) {
      setFailure("This device cannot give its location. Type the coordinates.");
      return;
    }
    setIsLocating(true);
    setFailure("");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!mountedRef.current) return;
        setIsLocating(false);
        onChange({
          latitude: position.coords.latitude.toFixed(6),
          longitude: position.coords.longitude.toFixed(6),
          accuracyM: Number.isFinite(position.coords.accuracy) ? Math.round(position.coords.accuracy) : null,
          capturedAt: new Date(position.timestamp || Date.now()).toISOString(),
        });
      },
      (error) => {
        if (!mountedRef.current) return;
        setIsLocating(false);
        setFailure(LOCATION_FAILURE[error.code] ?? LOCATION_FAILURE[2]);
      },
      // A surveyor walks from one point to the next, so a position from a minute ago is the wrong one.
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 5_000 },
    );
  };

  const typeInto = (axis: "latitude" | "longitude", text: string) => {
    const pair = splitCoordinatePair(text);
    // Typed over, so it is no longer the phone's own reading.
    onChange(
      pair
        ? { latitude: pair[0], longitude: pair[1], accuracyM: null, capturedAt: null }
        : { latitude: values.latitude, longitude: values.longitude, [axis]: text, accuracyM: null, capturedAt: null },
    );
  };

  const latitude = readCoordinate(values.latitude, "latitude");
  const longitude = readCoordinate(values.longitude, "longitude");
  const latitudeProblem = latitude.problem || problems.latitude || "";
  const longitudeProblem = longitude.problem || problems.longitude || "";
  const doubt =
    latitude.value !== null && longitude.value !== null ? coordinateDoubt(latitude.value, longitude.value) : "";
  const isRough = values.accuracyM !== null && values.accuracyM > ROUGH_ACCURACY_M;

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium leading-none">
        {label}
        {isRequired ? <span className="text-rose-600"> *</span> : null}
      </p>
      <Button type="button" variant="outline" className="h-11 w-full" disabled={disabled || isLocating} onClick={locate}>
        {isLocating ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <LocateFixed className="mr-2 h-4 w-4" aria-hidden="true" />
        )}
        {isLocating ? "Finding where you are…" : "Use my location"}
      </Button>
      {failure || missing ? (
        <p role="alert" className="text-xs text-rose-700">
          {failure || missing}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="survey-latitude">Latitude</Label>
          <Input
            id="survey-latitude"
            inputMode="decimal"
            autoComplete="off"
            className="h-11 text-base sm:text-sm"
            placeholder="28.613939"
            value={values.latitude}
            disabled={disabled}
            aria-invalid={latitudeProblem ? true : undefined}
            aria-describedby={latitudeProblem ? "survey-latitude-problem" : undefined}
            onChange={(event) => typeInto("latitude", event.target.value)}
          />
          {latitudeProblem ? (
            <p id="survey-latitude-problem" className="text-xs text-rose-700">
              {latitudeProblem}
            </p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="survey-longitude">Longitude</Label>
          <Input
            id="survey-longitude"
            inputMode="decimal"
            autoComplete="off"
            className="h-11 text-base sm:text-sm"
            placeholder="77.209023"
            value={values.longitude}
            disabled={disabled}
            aria-invalid={longitudeProblem ? true : undefined}
            aria-describedby={longitudeProblem ? "survey-longitude-problem" : undefined}
            onChange={(event) => typeInto("longitude", event.target.value)}
          />
          {longitudeProblem ? (
            <p id="survey-longitude-problem" className="text-xs text-rose-700">
              {longitudeProblem}
            </p>
          ) : null}
        </div>
      </div>

      <div aria-live="polite" className="space-y-1 text-xs">
        {values.accuracyM !== null ? (
          <p className={isRough ? "text-amber-700" : "text-muted-foreground"}>
            Your location, exact to about {values.accuracyM} m.
            {isRough ? " Wait in the open for a better signal and press the button again." : ""}
          </p>
        ) : null}
        {doubt ? (
          <p className="flex items-center gap-1.5 text-amber-700">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {doubt}
          </p>
        ) : null}
      </div>
    </div>
  );
}
