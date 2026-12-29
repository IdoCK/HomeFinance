import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

const getRecurring = vi.fn().mockResolvedValue({
  charges: [
    { vendor: "Netflix", category: "Subscriptions", cadence: "monthly", kind: "fixed", typical_amount: 15.99, prior_typical: 15.99, prior_stable: true, first_date: "2026-01-05", last_date: "2026-06-05", last_amount: 15.99, next_expected: "2026-07-05", count: 6, monthly_cost: 15.99, annual_cost: 191.88, confidence: 0.95 },
    { vendor: "Comcast", category: "Utilities", cadence: "monthly", kind: "variable", typical_amount: 89, prior_typical: 85, prior_stable: true, first_date: "2026-01-10", last_date: "2026-06-10", last_amount: 102, next_expected: "2026-07-10", count: 6, monthly_cost: 89, annual_cost: 1068, confidence: 0.8 },
  ],
  committed: { fixed: 15.99, variable: 89, total: 104.99 },
  anomalies: [{ vendor: "Comcast", type: "price_change", detail: "85.00 -> 102.00", pct: 20 }],
  bills_due: { count: 2, amount: 104.99 },
});

vi.mock("@/lib/currency", () => ({
  useCurrency: () => ({ currency: "USD", setCurrency: () => {}, symbol: "$", format: (n: number) => `$${n}` }),
  getActiveCurrency: () => "USD",
}));
let personId: number | undefined;
const saveReview = vi.fn();
vi.mock("@/lib/persona", () => ({
  usePersona: () => ({ personId, label: personId == null ? "Joint" : "Alex" }),
}));
vi.mock("@/lib/api", () => ({
  getRecurring: (...a: unknown[]) => getRecurring(...a),
  saveRecurringReview: (...a: unknown[]) => saveReview(...a),
}));

import Recurring from "./Recurring";

afterEach(() => {
  getRecurring.mockClear();
  saveReview.mockReset();
  personId = undefined;
});

test("renders detected subscriptions", async () => {
  render(<Recurring />);
  await waitFor(() => expect(screen.getByText("Netflix")).toBeInTheDocument());
  expect(screen.getByText("Comcast")).toBeInTheDocument();
});

test("shows the committed monthly total", async () => {
  render(<Recurring />);
  await waitFor(() => expect(screen.getByTestId("committed-total")).toHaveTextContent("$104.99"));
});

test("surfaces a price-change anomaly", async () => {
  render(<Recurring />);
  await waitFor(() => expect(screen.getByText("Netflix")).toBeInTheDocument());
  expect(screen.getByText(/price change/i)).toBeInTheDocument();
});

test("summarizes bills still due this month", async () => {
  render(<Recurring />);
  await waitFor(() => expect(screen.getByTestId("bills-due")).toBeInTheDocument());
  expect(screen.getByTestId("bills-due")).toHaveTextContent("2 due this month");
});

test("does not surface the internal confidence metric", async () => {
  render(<Recurring />);
  await waitFor(() => expect(screen.getByText("Netflix")).toBeInTheDocument());
  // Confidence is a model-internal score; it orders the list but is never shown.
  expect(screen.queryByTitle(/confidence/i)).toBeNull();
  expect(screen.queryByText(/confidence/i)).toBeNull();
});

const alex = { id: 8, name: "Alex" };
const sam = { id: 17, name: "Sam" };
function studio(owners?: typeof alex[]) {
  const total = (owners?.length ?? 1) * 10;
  return {
    charges: [{ vendor: "Studio", owners, monthly_cost: total, annual_cost: total * 12,
      kind: "fixed", cadence: "monthly", next_expected: "2026-04-02", count: 4 }],
    committed: { total, fixed: total, variable: 0 }, anomalies: [],
  };
}

test("a shared merchant requires an explicit owner and restores only the chosen member", async () => {
  const user = userEvent.setup();
  getRecurring.mockResolvedValueOnce(studio([alex, sam])).mockResolvedValueOnce({
    ...studio([alex]), reviews: [{ vendor: "Studio", person_id: sam.id, person: sam.name, status: "ended" }],
  }).mockResolvedValueOnce(studio([alex, sam]));
  render(<Recurring />);
  const selector = await screen.findByRole("combobox", { name: /studio/i });
  expect(screen.getByRole("button", { name: /ended/i })).toBeDisabled();
  expect(screen.getByRole("button", { name: /not recurring/i })).toBeDisabled();
  await user.selectOptions(selector, "Sam");
  await user.click(screen.getByRole("button", { name: /ended/i }));
  expect(saveReview).toHaveBeenCalledWith("Studio", "ended", sam.id);
  await user.click(await screen.findByText(/Reviewed merchants/i));
  expect(screen.getByTestId("committed-total")).toHaveTextContent("$10");
  await user.click(screen.getByRole("button", { name: /restore.*studio.*sam/i }));
  expect(saveReview).toHaveBeenLastCalledWith("Studio", "active", sam.id);
  await screen.findByRole("combobox");
  expect(screen.getByTestId("committed-total")).toHaveTextContent("$20");
});

test.each([
  ["a single owner", [sam], undefined, sam.id],
  ["a personal view", undefined, alex.id, alex.id],
  ["a legacy household response", undefined, undefined, undefined],
  ["explicit Everyone", [alex, sam], undefined, undefined],
] as const)("reviews target %s", async (_, owners, personal, target) => {
  const user = userEvent.setup();
  personId = personal;
  getRecurring.mockResolvedValueOnce(studio(owners ? [...owners] : undefined));
  render(<Recurring />);
  const button = await screen.findByRole("button", { name: /not recurring/i });
  if (owners?.length === 2) await user.selectOptions(screen.getByRole("combobox"), "Everyone");
  else expect(screen.queryByRole("combobox")).toBeNull();
  await user.click(button);
  expect(saveReview).toHaveBeenCalledWith("Studio", "not_recurring", target);
  await screen.findByText("Netflix");
});

test("shows a single annual estimate and no repeated scope instructions", async () => {
  render(<Recurring />);
  await screen.findByText("Netflix");
  expect(screen.getAllByText(/per year|\/\s*yr/i)).toHaveLength(1);
  expect(screen.queryByText(/applies to/i)).toBeNull();
});
