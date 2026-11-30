import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { getPeople, type Person } from "./api";
import { PERSONA_NAMES, resolvePersonaPerson } from './persona-identity';

export type PersonaKey = "you" | "spouse" | "joint";

type PersonaCtx = {
  persona: PersonaKey;
  setPersona: (p: PersonaKey) => void;
  personId?: number;
  people: Person[];
  label: string;
  /** Display name for each single-person persona (sidebar tabs, headers). */
  names: { you: string; spouse: string };
};

const Ctx = createContext<PersonaCtx | null>(null);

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


export function PersonaProvider({ children }: { children: React.ReactNode }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [persona, setPersona] = useState<PersonaKey>("you");

  useEffect(() => {
    getPeople().then(setPeople).catch(() => setPeople([]));
  }, []);

  useEffect(() => {
    const el = document.documentElement;
    el.dataset.persona = persona;
    el.style.setProperty("--persona", personaFill(persona));
    el.style.setProperty("--persona-solid", personaSolid(persona));
  }, [persona]);

  const youPerson = resolvePersonaPerson(people, "you");
  const spousePerson = resolvePersonaPerson(people, "spouse");

  const personId =
    persona === "you" ? youPerson?.id
    : persona === "spouse" ? spousePerson?.id
    : undefined;

  const names = useMemo(
    () => ({
      you: youPerson?.name ?? PERSONA_NAMES.you,
      spouse: spousePerson?.name ?? PERSONA_NAMES.spouse,
    }),
    [youPerson?.name, spousePerson?.name],
  );

  const label = persona === "joint" ? "Joint" : persona === "you" ? names.you : names.spouse;

  const value = useMemo(
    () => ({ persona, setPersona, personId, people, label, names }),
    [persona, personId, people, label, names],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePersona(): PersonaCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("usePersona must be used within <PersonaProvider>");
  return v;
}
