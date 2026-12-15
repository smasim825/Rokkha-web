"use client";

import { CitizenPortalApp } from "@/components/CitizenPortalApp";

// Rain, rivers and satellite: the data explorer (it used to redirect to /map).
export default function HydroPage() {
  return <CitizenPortalApp initialView="hydro" />;
}
