import type { OpsTeam, Priority } from "@/services/operations";

export interface UiSosSample {
  id: string;
  location: string;
  people: number;
  priority: Priority;
  needs: string[];
  suggestedTeam: string;
}

export const UI_SOS_SAMPLES: UiSosSample[] = [
  { id: "ui-sos-1", location: "Mirpur 10", people: 5, priority: "critical", needs: ["Evacuation", "Medical"], suggestedTeam: "Demo Medical Team" },
  { id: "ui-sos-2", location: "Savar", people: 4, priority: "critical", needs: ["Boat", "Evacuation"], suggestedTeam: "Demo Boat Unit" },
  { id: "ui-sos-3", location: "Uttara", people: 3, priority: "urgent", needs: ["Medical", "First aid"], suggestedTeam: "Demo Medical Team" },
  { id: "ui-sos-4", location: "Banani", people: 6, priority: "urgent", needs: ["Food and water", "Evacuation"], suggestedTeam: "Demo Relief Team" },
  { id: "ui-sos-5", location: "Mohakhali", people: 2, priority: "standard", needs: ["Evacuation"], suggestedTeam: "Demo Response Team" },
  { id: "ui-sos-6", location: "Dhanmondi", people: 3, priority: "standard", needs: ["Medical"], suggestedTeam: "Demo Medical Team" },
];

export const UI_DEMO_TEAMS: OpsTeam[] = [
  { id: "ui-team-1", name: "Demo Medical Team", organization: "UI preview", color: "#2E7046", capabilities: ["medical", "first_aid"], base: null, status: "available", position: null, progress: null, eta_at: null, order: null, demo: true },
  { id: "ui-team-2", name: "Demo Boat Unit", organization: "UI preview", color: "#2576A8", capabilities: ["boat", "evacuation"], base: null, status: "available", position: null, progress: null, eta_at: null, order: null, demo: true },
  { id: "ui-team-3", name: "Demo Relief Team", organization: "UI preview", color: "#B7791F", capabilities: ["food_water", "evacuation"], base: null, status: "available", position: null, progress: null, eta_at: null, order: null, demo: true },
  { id: "ui-team-4", name: "Demo Response Team", organization: "UI preview", color: "#64748B", capabilities: ["evacuation"], base: null, status: "available", position: null, progress: null, eta_at: null, order: null, demo: true },
  { id: "team_alpha", name: "Rescue Team Alpha", organization: "UI preview", color: "#DC2626", capabilities: ["evacuation", "medical"], base: null, status: "available", position: null, progress: null, eta_at: null, order: null, demo: true },
  { id: "team_beta", name: "Rescue Team Beta", organization: "UI preview", color: "#7C3AED", capabilities: ["evacuation", "boat"], base: null, status: "available", position: null, progress: null, eta_at: null, order: null, demo: true },
  { id: "team_gamma", name: "Rescue Team Gamma", organization: "UI preview", color: "#D97706", capabilities: ["evacuation", "food_water"], base: null, status: "available", position: null, progress: null, eta_at: null, order: null, demo: true },
];

