import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

const getInsightsPreview = vi.fn();
const generateInsights = vi.fn();

let personId = 1;
vi.mock("@/lib/persona", () => ({
  usePersona: () => ({
    persona: "you", personId, label: "Ada",
    people: [{ id: 1, name: "Ada" }, { id: 2, name: "Mara" }], setPersona: () => {},
  }),
}));
vi.mock("@/lib/api", () => ({
  getInsightsPreview: (...a: unknown[]) => getInsightsPreview(...a),
  generateInsights: (...a: unknown[]) => generateInsights(...a),
}));

import Insights from "./Insights";

afterEach(() => {
  personId = 1;
  getInsightsPreview.mockReset();
  generateInsights.mockReset();
});

test("shows the hero and the exact payload that would be sent", async () => {
  getInsightsPreview.mockResolvedValue({ payload: '{"who":"Person A"}', available: true });
  render(<Insights />);
  await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: /AI insights/ })).toBeInTheDocument());
  expect(screen.getByText(/"who":"Person A"/)).toBeInTheDocument();
});

test("Generate calls generateInsights and renders the returned text", async () => {
  getInsightsPreview.mockResolvedValue({ payload: "{}", available: true });
  generateInsights.mockResolvedValue({ text: "You saved 24% this month." });
  render(<Insights />);
  expect(screen.getByRole("button", {name:/generate insights/i})).toBeDisabled();
  await userEvent.click(await screen.findByRole('checkbox'));
  expect(screen.getByRole("button", {name:/generate insights/i})).toBeEnabled();
  await userEvent.click(screen.getByRole("button", { name: /generate insights/i }));
  expect(generateInsights).toHaveBeenCalledWith(1);
  await waitFor(() => expect(screen.getByText("You saved 24% this month.")).toBeInTheDocument());
  expect(screen.queryByText(/anonymized aggregates/i)).toBeNull();
});

test("without the CLI the button is disabled and explains why", async () => {
  getInsightsPreview.mockResolvedValue({ payload: "{}", available: false });
  render(<Insights />);
  await waitFor(() => expect(screen.getByRole("button", { name: /generate insights/i })).toBeDisabled());
  expect(await screen.findByText(/install claude code to enable/i)).toBeInTheDocument();
});

test("renders Markdown insights as formatted elements, not raw tokens", async () => {
  getInsightsPreview.mockResolvedValue({ payload: "{}", available: true });
  generateInsights.mockResolvedValue({
    text: "## Snapshot\n\n**Spending** is up.\n\n| Category | Total |\n|---|---|\n| Rent | 100 |\n",
  });
  render(<Insights />);
  expect(screen.getByRole("button", {name:/generate insights/i})).toBeDisabled();
  await userEvent.click(await screen.findByRole('checkbox'));
  expect(screen.getByRole("button", {name:/generate insights/i})).toBeEnabled();
  await userEvent.click(screen.getByRole("button", { name: /generate insights/i }));

  // Heading becomes a real <h2>, GFM table renders, bold becomes <strong>.
  await waitFor(() => expect(screen.getByRole("heading", { level: 2, name: /snapshot/i })).toBeInTheDocument());
  expect(screen.getByRole("table")).toBeInTheDocument();
  expect(screen.getByRole("columnheader", { name: /category/i })).toBeInTheDocument();
  expect(screen.getByRole("cell", { name: /rent/i })).toBeInTheDocument();
  expect(screen.getByText("Spending").tagName).toBe("STRONG");
  // The raw Markdown syntax must NOT show up as literal text.
  expect(screen.queryByText(/## Snapshot/)).not.toBeInTheDocument();
});

test("explains identifying labels before consent and requires fresh consent for a different person", async () => {
  getInsightsPreview.mockResolvedValue({ payload: "{}", available: true });
  const view = render(<Insights />);
  const consent = await screen.findByRole("checkbox");
  expect(consent).toHaveAccessibleDescription(/category and goal names/i);
  await userEvent.click(consent);
  personId = 2;
  view.rerender(<Insights />);
  expect(await screen.findByRole("checkbox")).not.toBeChecked();
  expect(screen.getByRole("button", { name: /generate insights/i })).toBeDisabled();
  expect(generateInsights).not.toHaveBeenCalled();
});
