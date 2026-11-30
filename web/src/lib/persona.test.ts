import { expect, test } from "vitest";
import { personaFill, personaSolid } from "./persona";

test("Household fill resolves to its dedicated gold token, never blue", () => {
  expect(personaFill("joint")).toBe("var(--persona-joint)");
  expect(personaFill("joint")).not.toBe("var(--persona-you)");
});

test("single personas resolve to their own ink", () => {
  expect(personaFill("you")).toBe("var(--persona-you)");
  expect(personaFill("spouse")).toBe("var(--persona-spouse)");
});

test("Household solid companion uses its dedicated token, not blue", () => {
  expect(personaSolid("joint")).toBe("var(--persona-joint-solid)");
  expect(personaSolid("joint")).not.toBe("var(--persona-you)");
});

test("single-persona solid matches its identity ink", () => {
  expect(personaSolid("you")).toBe("var(--persona-you)");
  expect(personaSolid("spouse")).toBe("var(--persona-spouse)");
});
