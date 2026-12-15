import { flushSync } from "react-dom";
import { allowsMotion, createClock, PersonaClock } from "@/components/period-motion";
import { collectPersonaReads } from "./persona-reads";
import { useEffect, useMemo, useRef, useState } from "react";
import { getPeople, type Person } from "./api";
import { PERSONA_NAMES, resolvePersonaPerson } from './persona-identity';
import { isBrowserDemo } from './browser-demo';
import { PersonaContext, personaFill, personaSolid, type PersonaKey } from "./persona-context";

export function PersonaProvider({ children }: { children: React.ReactNode }) {
  const [people, setPeople] = useState<Person[]>([]);
  const initialPersona = isBrowserDemo ? 'joint' : 'you';
  const [persona, commitPersona] = useState<PersonaKey>(initialPersona);

  const [selectedPersona, selectPersona] = useState<PersonaKey>(initialPersona);
  const [switching, setSwitching] = useState(false);
  const [clock] = useState(createClock);
  const active = useRef<AbortController | null>(null);
  const transition = useRef<ViewTransition | null>(null);
  useEffect(() => () => { active.current?.abort(); transition.current?.skipTransition(); }, []);
  const setPersona = useMemo(() => async (next: PersonaKey) => {
    active.current?.abort();
    transition.current?.skipTransition();
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const root = document.documentElement;
    selectPersona(next);
    const paint = (fraction: number) => {
      clock.paint(fraction);
      root.style.setProperty("--persona-fill", String(fraction));
    };
    const animate = (to: number, ms: number) => new Promise<void>(resolve => {
      const from = clock.fraction;
      const start = performance.now();
      const frame = (now: number) => {
        if (signal.aborted) { resolve(); return; }
        const t = Math.min(1, Math.max(0, (now - start) / ms));
        paint(from + (to - from) * t * t * (3 - 2 * t));
        if (t < 1) requestAnimationFrame(frame); else resolve();
      };
      requestAnimationFrame(frame);
    });
    if (!allowsMotion()) {
      paint(1);
      setSwitching(false);
      delete root.dataset.personaSwitch;
      commitPersona(next);
      return;
    }
    setSwitching(true);
    root.dataset.personaSwitch = "out";
    await animate(0, 145);
    if (signal.aborted) return;
    // A document-wide snapshot freezes painting while the ledger loads. Let
    // both edges of the rail settle first, including interrupted switches.
    const canTransition = typeof document.startViewTransition === "function";
    if (canTransition) {
      const rail = document.querySelector(".persona-rail");
      const motion = rail?.getAnimations?.({ subtree: true }).filter(animation =>
        animation instanceof CSSTransition && ["left", "right"].includes(animation.transitionProperty));
      if (motion?.length) await Promise.allSettled(motion.map(animation => animation.finished));
      if (signal.aborted) return;
    }
    const { reads, end } = collectPersonaReads();
    const swap = async () => {
      if (signal.aborted) return;
      root.dataset.personaSwitch = "swap";
      flushSync(() => commitPersona(next));
      await reads.settle(signal);
    };
    try {
      // Keep the existing content geometry painted while scoped queries resolve.
      // Only data animates. The page and sidebar do not crossfade.
      if (canTransition) {
        const hold = document.startViewTransition(swap);
        transition.current = hold;
        await hold.updateCallbackDone;
        await hold.finished;
      } else await swap();
    } finally {
      end();
      if (!signal.aborted) {
        root.dataset.personaSwitch = "in";
        await animate(1, 220);
        if (!signal.aborted) {
          delete root.dataset.personaSwitch;
          transition.current = null;
          setSwitching(false);
        }
      }
    }
  }, [clock]);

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
    () => ({ persona, selectedPersona, switching, setPersona, personId, people, label, names }),
    [persona, selectedPersona, switching, setPersona, personId, people, label, names],
  );
  return <PersonaContext.Provider value={value}><PersonaClock.Provider value={clock}>{children}</PersonaClock.Provider></PersonaContext.Provider>;
}
