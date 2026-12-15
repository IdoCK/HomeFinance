import { createContext, useContext } from "react";
import type { Person } from "./api";

export type PersonaKey = "you" | "spouse" | "joint";

type PersonaCtx = {
  persona: PersonaKey;
  selectedPersona?: PersonaKey;
  switching?: boolean;
  setPersona: (p: PersonaKey) => void;
  personId?: number;
  people: Person[];
  label: string;
  /** Display name for each single-person persona (sidebar tabs, headers). */
  names: { you: string; spouse: string };
};

export const PersonaContext = createContext<PersonaCtx | null>(null);

export function personaFill(persona: PersonaKey): string {
  return persona === "spouse" ? "var(--persona-spouse)"
    : persona === "joint" ? "var(--persona-joint)"
    : "var(--persona-you)";
}

export function personaSolid(persona: PersonaKey): string {
  return persona === "spouse" ? "var(--persona-spouse)"
    : persona === "joint" ? "var(--persona-joint-solid)"
    : "var(--persona-you)";
}

export function usePersona(): PersonaCtx {
  const v = useContext(PersonaContext);
  if (!v) throw new Error("usePersona must be used within <PersonaProvider>");
  return v;
}
