import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { NetWorthPoint, NetWorthProjection } from "@/lib/api";
import { WorthHistory, WorthProjection } from "./worth-charts";

const sample = (date: string, net: number) => ({ date, net, assets: net + 100, liabilities: 100 });
const trend = [
  sample("2026-08-31", 45.61),
  sample("2025-07-01", -52.34),
  sample("2026-02-27", -10),
  sample("2026-02-28", 0),
];
const projection: NetWorthProjection = {
  annual_return: 0.0625, monthly_savings: 100, current_net: -50,
  points: [
    { month: 1, linear: 50, compounding: 49.75 },
    { month: 12, linear: 1150, compounding: 1180.84 },
    { month: 13, linear: 1250, compounding: 1286.82 },
  ],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Give Recharts a measurable container so these tests exercise the actual SVG in jsdom.
function measure(width: number) {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.matches(".recharts-responsive-container, [role=slider]")
      ? new DOMRect(0, 0, width, 216) : new DOMRect(0, 0, 32, 12);
  });
}

test("orders snapshots by date and exposes exact, signed amounts to keyboard and table users", () => {
  render(<WorthHistory trend={trend} currency="USD" />);
  const control = screen.getByRole("slider", { name: "Net worth history" });
  expect(control).toHaveAttribute("aria-valuetext", "Aug 31, 2026, $45.61");
  fireEvent.keyDown(control, { key: "Home" });
  expect(control).toHaveAttribute("aria-valuetext", "Jul 1, 2025, -$52.34");
  fireEvent.keyDown(control, { key: "ArrowRight" });
  expect(control).toHaveAttribute("aria-valuetext", "Feb 27, 2026, -$10.00");
  fireEvent.keyDown(control, { key: "End" });
  expect(control).toHaveAttribute("aria-valuenow", "3");
  const table = screen.getByRole("table", { name: "Net worth snapshots" });
  expect(within(table).getByText("$0.00")).toBeInTheDocument();
  expect(trend[0].date).toBe("2026-08-31");
});

test("periods count back from the latest observation and clamp to month end", () => {
  render(<WorthHistory trend={trend} currency="USD" />);
  fireEvent.click(screen.getByRole("button", { name: "6M" }));
  const table = screen.getByRole("table");
  expect(within(table).queryByText("Feb 27, 2026")).toBeNull();
  expect(within(table).getByText("Feb 28, 2026")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "1Y" }));
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuemax", "2");
  fireEvent.click(screen.getByRole("button", { name: "All" }));
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuemax", "3");
});

test("assets and positive liabilities use the requested currency", () => {
  render(<WorthHistory trend={trend} currency="ILS" />);
  fireEvent.click(screen.getByRole("button", { name: "Assets" }));
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "Aug 31, 2026, \u20aa145.61");
  fireEvent.click(screen.getByRole("button", { name: "Debt" }));
  expect(screen.getByRole("button", { name: "Debt" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "Aug 31, 2026, \u20aa100.00");
});

test("empty and single-date histories never invent a trend", () => {
  const { rerender } = render(<WorthHistory trend={[]} currency="USD" />);
  expect(screen.getByText(/record a balance/i)).toBeInTheDocument();
  rerender(<WorthHistory trend={[trend[0], trend[0]]} currency="USD" />);
  expect(screen.queryByRole("slider")).toBeNull();
  expect(screen.getByText("$45.61")).toBeInTheDocument();
  rerender(<WorthHistory trend={[trend[0], trend[1]]} currency="USD" />);
  fireEvent.click(screen.getByRole("button", { name: "6M" }));
  expect(screen.queryByRole("slider")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "All" }));
  expect(screen.getByRole("slider")).toBeInTheDocument();
});

test("missing conversions stay unavailable rather than falling to zero", () => {
  const missing = { ...trend[2], net: null } as unknown as NetWorthPoint;
  render(<WorthHistory trend={[trend[0], missing, trend[1]]} currency="USD" />);
  fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowLeft" });
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "Feb 27, 2026, Unavailable");
  expect(screen.getByText(/gaps indicate/i)).toBeInTheDocument();
  expect(within(screen.getByRole("table")).queryByText("$0.00")).toBeNull();
});

test("time gaps are proportional and pointing between dates selects the nearest snapshot", () => {
  measure(584);
  const dates = [sample("2026-01-01", -100), sample("2026-01-02", -40), sample("2026-01-11", 60)];
  const { container } = render(<WorthHistory trend={dates} currency="USD" />);
  const slider = screen.getByRole("slider");
  const xs = Array.from(container.querySelectorAll(".recharts-line-dot"), dot => Number(dot.getAttribute("cx")));
  expect(xs.length).toBe(3);
  expect((xs[1] - xs[0]) / (xs[2] - xs[0])).toBeCloseTo(0.1);
  fireEvent.pointerDown(slider, { clientX: 390, pointerType: "touch" });
  expect(slider).toHaveAttribute("aria-valuenow", "2");
  fireEvent.pointerMove(slider, { clientX: 130 });
  expect(slider).toHaveAttribute("aria-valuenow", "1");
});

test.each([[-8, -6], [0, 0], [-0.01, 0.02]])("small plot handles %s and %s without invalid paths", (a, b) => {
  measure(244);
  const { container } = render(<WorthHistory trend={[sample("2026-01-01", a), sample("2026-05-01", b)]} currency="ILS" />);
  const line = container.querySelector(".recharts-line-curve");
  expect(line).toHaveAttribute("d", expect.stringMatching(/^M/));
  expect(line?.getAttribute("d")).not.toMatch(/NaN|Infinity/);
  const ticks = Array.from(container.querySelectorAll(".recharts-yAxis-tick-labels text"), t => t.textContent);
  expect(ticks).toContain("\u20aa0");
  expect(new Set(ticks).size).toBe(ticks.length);
});

test("projection preserves fractional assumptions, the final partial year and both scenarios", () => {
  render(<WorthProjection projection={projection} currency="ILS" />);
  expect(screen.queryByText(/investment accounts/i)).toBeNull();
  expect(screen.getByRole("region", { name: "Net worth projection" })).toBeInTheDocument();
  expect(screen.getByText(/6.25% assumed return per year/)).toHaveTextContent("-\u20aa50.00 starting balance \u00b7 \u20aa100.00 average monthly savings \u00b7 6.25% assumed return per year");
  expect(screen.getByTestId("projection-headline")).toHaveTextContent("\u20aa1,286.82 in 1 year 1 month");
  const slider = screen.getByRole("slider");
  fireEvent.keyDown(slider, { key: "Home" });
  expect(slider).toHaveAttribute("aria-valuetext", "Now, with assumed return -\u20aa50.00, no return -\u20aa50.00");
  fireEvent.keyDown(slider, { key: "ArrowRight" });
  expect(slider).toHaveAttribute("aria-valuetext", "1 month, with assumed return \u20aa49.75, no return \u20aa50.00");
  fireEvent.keyDown(slider, { key: "Escape" });
  expect(slider).toHaveAttribute("aria-valuenow", "3");
});

test("projection explains which balances earn returns and how deficits affect cash", () => {
  const forecast = {
    ...projection, invested_balance: 800, other_net: -850, monthly_savings: -10,
    points: [{ month: 12, linear: -170, compounding: -120 }],
  };
  render(<WorthProjection projection={forecast} currency="ILS" />);
  expect(screen.getByText(/investment accounts/i)).toHaveTextContent(
    "6.25% assumed return per year applies only to ₪800.00 in investment accounts.");
  expect(screen.getByText(/property/i)).toHaveTextContent(
    "Cash, property and other assets minus debts total -₪850.00.");
  expect(screen.getByText(/new savings/i)).toHaveTextContent(
    "New savings stay in cash until invested. Deficits reduce cash.");
  expect(screen.getByText(/exchange rates/i)).toBeInTheDocument();
  expect(screen.getByTestId("projection-headline")).toHaveTextContent("-₪120.00 in 1 year");
});

test("zero invested shows the allocation and a single projected balance", () => {
  const forecast = {
    ...projection, invested_balance: 0, other_net: -50,
    points: [{ month: 1, linear: 50, compounding: 50 }],
  };
  render(<WorthProjection projection={forecast} currency="USD" />);
  expect(screen.getByText(/investment accounts/i)).toHaveTextContent("$0.00 in investment accounts");
  expect(screen.getByText("Projected balance")).toBeInTheDocument();
});

test("a short forecast renders and identical scenarios share a single line", () => {
  measure(320);
  const { container } = render(<WorthProjection projection={{ ...projection, annual_return: 0,
    points: [{ month: 1, linear: 50, compounding: 50 }] }} currency="USD" />);
  expect(screen.getByTestId("projection-headline")).toHaveTextContent("$50.00 in 1 month");
  expect(container.querySelectorAll(".recharts-line-curve")).toHaveLength(1);
});

test("empty or unavailable projections do not display a fabricated end value", () => {
  const { rerender, container } = render(<WorthProjection projection={{ ...projection, points: [] }} currency="USD" />);
  expect(container).toBeEmptyDOMElement();
  rerender(<WorthProjection projection={{ ...projection, current_net: NaN }} currency="USD" />);
  expect(container).toBeEmptyDOMElement();
});
