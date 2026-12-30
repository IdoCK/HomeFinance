import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { apiSend, type Account } from "@/lib/api";
import { QuickBalances } from "./quick-balances";

vi.mock("@/lib/api", () => ({ apiSend: vi.fn() }));

const base = { person_id: null, is_asset: 1, kind: "checking", updated_at: "2026-02-20" };
const accounts: Account[] = [
  { ...base, id: 7, name: "Cash", balance: 300, original_balance: 1200, currency: "ILS" },
  { ...base, id: 3, name: "Reserve", balance: 500, currency: "ILS", original_balance: null },
  { ...base, id: 9, name: "Card", balance: 75, is_asset: 0, kind: "credit_card" },
];

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

async function openEditor(initialDate?: string) {
  const user = userEvent.setup();
  const save = vi.fn((request: Promise<unknown>, success?: () => void) => {
    void request.then(success, () => {});
  });
  render(<QuickBalances accounts={accounts} save={save} initialDate={initialDate} />);
  const trigger = screen.getByRole("button", { name: initialDate ? "Add past balances" : "Update balances" });
  await user.click(trigger);
  return { user, save, trigger, inputs: screen.getAllByRole("spinbutton"),
    submit: screen.getByRole("button", { name: initialDate ? "Save to history" : "Update today" }) };
}

test("Enter advances through native amounts and Save sends one batch including a confirmation and zero", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 1, 24));
  vi.mocked(apiSend).mockResolvedValue({ ok: true });
  const { user, save, inputs, submit, trigger } = await openEditor();
  expect(screen.getByText("1,200.00")).toBeVisible();
  expect(inputs[0]).toHaveAccessibleName("Today’s balance for Cash in ILS");
  expect(inputs[0]).toHaveAccessibleDescription("Current 1,200.00");
  expect(inputs[1]).toHaveAccessibleDescription("Current Unavailable");
  expect(inputs[2]).toHaveAccessibleDescription("Current Unavailable");
  expect(inputs[2]).toHaveAccessibleName("Today’s balance for Card in USD");
  expect(screen.getByText(/Debt/)).toBeVisible();
  expect(inputs[0]).toHaveFocus();
  expect(submit).toBeDisabled();
  await user.keyboard("1200{Enter}");
  expect(inputs[1]).toHaveFocus();
  await user.keyboard("{Enter}0{Enter}");
  expect(submit).toHaveFocus();
  expect(apiSend).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("Past date")).toBeNull();
  await user.click(submit);
  expect(apiSend).toHaveBeenCalledExactlyOnceWith("POST", "/networth/balances", {
    date: "2026-02-24",
    balances: [{ account_id: 7, balance: 1200 }, { account_id: 9, balance: 0 }],
  });
  expect(save).toHaveBeenCalledExactlyOnceWith(vi.mocked(apiSend).mock.results[0].value, expect.any(Function), "2 balances updated for today");
  await waitFor(() => expect(trigger).toHaveFocus());
});

test("history can prefill month end, while future dates cannot be submitted", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 2, 1, 0, 5));
  vi.mocked(apiSend).mockResolvedValue({ ok: true });
  const { user, inputs, submit } = await openEditor("2026-02-28");
  const date = screen.getByLabelText("Past date");
  expect(date).toHaveValue("2026-02-28");
  expect(date).toHaveAttribute("max", "2026-02-28");
  await user.type(inputs[1], "42");
  await user.clear(date);
  await user.type(date, "2026-03-02");
  await user.click(submit);
  expect(apiSend).not.toHaveBeenCalled();
  await user.clear(date);
  await user.type(date, "2026-02-28");
  await user.click(submit);
  expect(apiSend).toHaveBeenCalledExactlyOnceWith("POST", "/networth/balances", {
    date: "2026-02-28", balances: [{ account_id: 3, balance: 42 }],
  });
});

test("opening uses the local calendar day and cancel discards drafts", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 1, 24, 0, 5));
  const { user, trigger } = await openEditor();
  expect(screen.getByText("Feb 24, 2026")).toBeVisible();
  await user.keyboard("12.34{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  vi.setSystemTime(new Date(2026, 1, 25, 23, 55));
  await user.click(trigger);
  expect(screen.getByText("Feb 25, 2026")).toBeVisible();
  expect(screen.getAllByRole("spinbutton")[0]).toHaveValue(null);
  expect(apiSend).not.toHaveBeenCalled();
});

test("invalid amounts block the batch, pending saves cannot repeat, and a failed save preserves edits", async () => {
  let reject!: () => void;
  vi.mocked(apiSend).mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }))
    .mockResolvedValueOnce({ ok: true });
  const { user, inputs, submit } = await openEditor();
  await user.type(inputs[0], "12.34");
  await user.type(inputs[1], "-5");
  await user.click(submit);
  expect(apiSend).not.toHaveBeenCalled();
  await user.clear(inputs[1]);
  await user.click(submit);
  expect(submit).toBeDisabled();
  expect(inputs[0]).toBeDisabled();
  await user.keyboard("{Escape}");
  expect(screen.getByRole("dialog")).toBeVisible();
  reject();
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save");
  expect(inputs[0]).toHaveValue(12.34);
  await user.click(submit);
  expect(apiSend).toHaveBeenCalledTimes(2);
  expect(apiSend).toHaveBeenLastCalledWith("POST", "/networth/balances", {
    date: expect.any(String), balances: [{ account_id: 7, balance: 12.34 }],
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("reuse copies a native amount without committing changes", async () => {
  const { user, inputs, submit } = await openEditor();
  await user.click(screen.getByRole("button", {name:"Reuse current value for Cash"}));
  expect(inputs[0]).toHaveValue(1200);
  expect(submit).toBeEnabled();
  expect(apiSend).not.toHaveBeenCalled();
});

test("today and past dates keep separate drafts", async () => {
  const { user, inputs } = await openEditor();
  await user.type(inputs[0], "17");
  await user.click(screen.getByRole("button", { name: "Add past balances" }));
  expect(inputs[0]).toHaveValue(null);
  await user.type(inputs[0], "8");
  await user.click(screen.getByRole("button", { name: "Back to today" }));
  expect(inputs[0]).toHaveValue(17);
  expect(apiSend).not.toHaveBeenCalled();
});
