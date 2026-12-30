import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

const renamePerson = vi.fn().mockResolvedValue({ id: 1, name: "Adelaide" });
const getPeople = vi.fn().mockResolvedValue([{ id: 1, name: "Ada" }, { id: 2, name: "Mara" }]);
const upsertCategory = vi.fn().mockResolvedValue({ ok: true });
const deleteCategory = vi.fn().mockResolvedValue({ ok: true });
const upsertVendor = vi.fn().mockResolvedValue({ ok: true });
const deleteVendor = vi.fn().mockResolvedValue({ ok: true });
const getCategories = vi.fn().mockResolvedValue([{ id: 10, name: "Groceries", keywords: "whole foods" }]);
const getVendors = vi.fn().mockResolvedValue([{ id: 20, name: "Amazon", keywords: "amazon,amzn" }]);
const getDisplayRate = vi.fn().mockResolvedValue({ base: "USD", quote: "ILS", rate: 3.7, source: "seed" });
const setDisplayRate = vi.fn().mockResolvedValue({ ok: true, rate: 3.7 });
const refreshDisplayRate = vi.fn().mockResolvedValue({ ok: true, rate: 3.7 });
const getUntrackedCount = vi.fn().mockResolvedValue({ count: 0 });

vi.mock("@/lib/currency", () => ({
  useCurrency: () => ({ currency: "USD", setCurrency: () => {}, symbol: "$", format: (n: number) => `$${n}` }),
  getActiveCurrency: () => "USD",
}));
vi.mock("@/lib/persona", () => ({
  usePersona: () => ({
    persona: "you", personId: 1, label: "Ada",
    people: [{ id: 1, name: "Ada" }, { id: 2, name: "Mara" }], setPersona: () => {},
  }),
}));
vi.mock("@/lib/api", () => ({
  getPeople: (...a: unknown[]) => getPeople(...a),
  renamePerson: (...a: unknown[]) => renamePerson(...a),
  getCategories: (...a: unknown[]) => getCategories(...a),
  upsertCategory: (...a: unknown[]) => upsertCategory(...a),
  deleteCategory: (...a: unknown[]) => deleteCategory(...a),
  getVendors: (...a: unknown[]) => getVendors(...a),
  upsertVendor: (...a: unknown[]) => upsertVendor(...a),
  deleteVendor: (...a: unknown[]) => deleteVendor(...a),
  getDisplayRate: (...a: unknown[]) => getDisplayRate(...a),
  setDisplayRate: (...a: unknown[]) => setDisplayRate(...a),
  refreshDisplayRate: (...a: unknown[]) => refreshDisplayRate(...a),
  getUntrackedCount: (...a: unknown[]) => getUntrackedCount(...a),
}));

import Settings from "./Settings";
import { getAssumedReturn } from "@/lib/prefs";

afterEach(() => {
  setDisplayRate.mockClear(); renamePerson.mockClear(); upsertCategory.mockClear(); deleteCategory.mockClear();
  upsertVendor.mockClear(); deleteVendor.mockClear();
});

test("editing the assumed annual return persists it for projections", async () => {
  render(<Settings />);
  const input = await screen.findByLabelText("Assumed annual return percent");
  await userEvent.clear(input);
  await userEvent.type(input, "9");
  await userEvent.tab();
  expect(getAssumedReturn()).toBeCloseTo(0.09, 5);
});

test("surfaces an untracked-row audit banner when legacy rows exist", async () => {
  getUntrackedCount.mockResolvedValueOnce({ count: 42 });
  render(<Settings />);
  expect(await screen.findByText(/predate file tracking/i)).toBeInTheDocument();
  expect(screen.getByText("42")).toBeInTheDocument();
});

test("hides the audit banner when there are no untracked rows", async () => {
  render(<Settings />); // default mock: count 0
  await waitFor(() => expect(screen.getByText(/Money/i)).toBeInTheDocument());
  expect(screen.queryByText(/predate file tracking/i)).toBeNull();
});

test("renders a Money section with a currency control", async () => {
  render(<Settings />);
  expect(await screen.findByText(/Money/i)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /USD/ })).toBeInTheDocument();
});

test("renders categories and vendors for the active person", async () => {
  render(<Settings />);
  await waitFor(() => expect(screen.getByText("Groceries")).toBeInTheDocument());
  expect(screen.getByText("Amazon")).toBeInTheDocument();
});

test("renaming a person calls renamePerson", async () => {
  render(<Settings />);
  await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeInTheDocument());
  const input = screen.getByDisplayValue("Ada");
  await userEvent.clear(input);
  await userEvent.type(input, "Adelaide");
  await userEvent.tab();
  expect(renamePerson).toHaveBeenCalledWith(1, "Adelaide");
});

test("adding a category calls upsertCategory", async () => {
  render(<Settings />);
  await waitFor(() => expect(screen.getByText("Groceries")).toBeInTheDocument());
  await userEvent.type(screen.getByPlaceholderText("New category name"), "Travel");
  await userEvent.type(screen.getByPlaceholderText("Category keywords"), "airbnb,delta");
  await userEvent.click(screen.getByRole("button", { name: /add category/i }));
  expect(upsertCategory).toHaveBeenCalledWith({ personId: 1, name: "Travel", keywords: "airbnb,delta" });
});

test("deleting a category calls deleteCategory", async () => {
  render(<Settings />);
  await waitFor(() => expect(screen.getByText("Groceries")).toBeInTheDocument());
  await userEvent.click(screen.getByRole("button", { name: /remove category Groceries/i }));
  expect(deleteCategory).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', {name:'Confirm removal'}));
  expect(deleteCategory).toHaveBeenCalledWith(10);
});

test("assigning a parent group calls upsertCategory with the parent (keywords preserved)", async () => {
  render(<Settings />);
  await waitFor(() => expect(screen.getByText("Groceries")).toBeInTheDocument());
  const parent = screen.getByLabelText("Parent group for category Groceries");
  await userEvent.type(parent, "Essentials");
  await userEvent.tab();
  expect(upsertCategory).toHaveBeenCalledWith({ personId: 1, name: "Groceries", keywords: "whole foods", parent: "Essentials" });
});

test("categories panel renders rows from getCategories as a shared list", async () => {
  render(<Settings />);
  await waitFor(() => expect(screen.getByText("Groceries")).toBeInTheDocument());
  expect(screen.getByLabelText("Keywords for category Groceries")).toBeInTheDocument();
  // Both Categories and Vendor groups panels show the shared caption
  expect(screen.getAllByText("Shared across everyone")).toHaveLength(2);
});

test("editing keywords in the categories panel calls upsertCategory", async () => {
  render(<Settings />);
  await waitFor(() => expect(screen.getByText("Groceries")).toBeInTheDocument());
  const kwInput = screen.getByLabelText("Keywords for category Groceries");
  await userEvent.clear(kwInput);
  await userEvent.type(kwInput, "trader joes");
  await userEvent.tab();
  expect(upsertCategory).toHaveBeenCalledWith({ personId: 1, name: "Groceries", keywords: "trader joes" });
});

test("per-person picker is not rendered in the categories/vendor panels", async () => {
  render(<Settings />);
  await waitFor(() => expect(screen.getByText("Groceries")).toBeInTheDocument());
  expect(screen.queryByText(/Editing rules for/i)).toBeNull();
});

test("failed manual rate changes remain editable and retryable", async () => {
  setDisplayRate.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ ok: true, rate: 3.95 });
  render(<Settings />);
  const input = await screen.findByDisplayValue("3.7");
  await userEvent.clear(input);
  await userEvent.type(input, "3.95");
  await userEvent.tab();
  expect(await screen.findByRole("alert")).toHaveTextContent(/rate/i);
  expect(input).toHaveValue(3.95);
  await userEvent.click(screen.getByText("Retry"));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(setDisplayRate).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText(/shekel exchange rate/)).toHaveValue(3.95);
});

test.each(["category", "vendor"])("a rejected new %s keeps both fields until a successful save", async kind => {
  const save = kind === "category" ? upsertCategory : upsertVendor;
  save.mockResolvedValueOnce({ ok: false });
  render(<Settings />);
  await screen.findByText("Groceries");
  const name = screen.getByPlaceholderText("New " + kind + " name");
  const keywords = screen.getByPlaceholderText(kind === "category" ? "Category keywords" : "Vendor keywords");
  await userEvent.type(name, "Travel");
  await userEvent.type(keywords, "train");
  const add = screen.getByText("Add " + kind);
  await userEvent.click(add);
  expect(await screen.findByRole("alert")).toHaveTextContent(/Travel/);
  expect(name).toHaveValue("Travel");
  expect(keywords).toHaveValue("train");
  await userEvent.click(add);
  await waitFor(() => expect(name).toHaveValue(""));
  expect(keywords).toHaveValue("");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("failed name and vendor edits keep their drafts and can be retried", async () => {
  renamePerson.mockRejectedValueOnce(new Error("offline"));
  upsertVendor.mockRejectedValueOnce(new Error("offline"));
  render(<Settings />);
  for (const [label, value] of [["Name for person 1", "Adelaide"], ["Keywords for vendor Amazon", "prime"]]) {
    const field = await screen.findByLabelText(label);
    await userEvent.clear(field);
    await userEvent.type(field, value);
    await userEvent.tab();
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(field).toHaveValue(value);
    await userEvent.click(screen.getByText("Retry"));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  }
  expect(renamePerson).toHaveBeenCalledTimes(2);
  expect(upsertVendor).toHaveBeenCalledTimes(2);
});

test("saving a parent after a failed keyword update uses the visible draft", async () => {
  upsertCategory.mockRejectedValueOnce(new Error("offline"));
  render(<Settings />);
  const keywords = await screen.findByLabelText("Keywords for category Groceries");
  await userEvent.clear(keywords);
  await userEvent.type(keywords, "market");
  await userEvent.tab();
  expect(await screen.findByRole("alert")).toBeVisible();
  await userEvent.type(screen.getByLabelText("Parent group for category Groceries"), "Food");
  await userEvent.tab();
  expect(upsertCategory).toHaveBeenLastCalledWith({ personId: 1, name: "Groceries", keywords: "market", parent: "Food" });
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

test("a failed manual rate can be discarded before refreshing online", async () => {
  setDisplayRate.mockResolvedValueOnce({ ok: false });
  render(<Settings />);
  const input = await screen.findByDisplayValue("3.7");
  await userEvent.clear(input);
  await userEvent.type(input, "4");
  await userEvent.tab();
  expect(await screen.findByRole("alert")).toBeVisible();
  const refresh = screen.getByRole("button", { name: /refresh from internet/i });
  expect(refresh).toBeDisabled();
  await userEvent.click(screen.getByText("Discard change"));
  expect(input).toHaveValue(3.7);
  expect(refresh).toBeEnabled();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("failed removal leaves the rule visible and confirmation open for retry", async () => {
  deleteCategory.mockRejectedValueOnce(new Error("offline"));
  render(<Settings />);
  await userEvent.click(await screen.findByLabelText("Remove category Groceries"));
  await userEvent.click(screen.getByText("Confirm removal"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/remove Groceries/);
  expect(screen.getByText("Groceries")).toBeVisible();
  await userEvent.click(screen.getByText("Confirm removal"));
  await waitFor(() => expect(screen.queryByText("Groceries")).toBeNull());
  expect(deleteCategory).toHaveBeenCalledTimes(2);
});
