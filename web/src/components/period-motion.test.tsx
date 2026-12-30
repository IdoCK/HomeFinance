import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Count, PeriodFrame, usePeriodData, EXIT_MS, ENTER_MS } from "./period-motion";

function Balance({ month, amount, scope = "household" }: { month: string; amount: number | null; scope?: string }) {
  const { data, clock } = usePeriodData(amount, month, scope);
  return <PeriodFrame clock={clock}><output>{data == null ? "Unavailable" : <Count value={data} />}</output></PeriodFrame>;
}

function animationFrames() {
  let now = 0;
  let id = 0;
  const callbacks = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { callbacks.set(++id, cb); return id; });
  vi.stubGlobal("cancelAnimationFrame", (frame: number) => callbacks.delete(frame));
  return (elapsed: number) => act(() => {
    now += elapsed;
    const next = [...callbacks.values()];
    callbacks.clear();
    next.forEach(cb => cb(now));
  });
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test("reaches zero before counting to the latest signed target during rapid month changes", () => {
  const next = animationFrames();
  const page = render(<Balance month="09" amount={120} />);
  const amount = () => Number(screen.getByRole("status").textContent);
  page.rerender(<Balance month="10" amount={400} />);
  next(EXIT_MS / 2);
  expect(amount()).toBe(60);
  page.rerender(<Balance month="11" amount={-80} />);
  expect(amount()).toBe(60);
  next(EXIT_MS / 2);
  expect(amount()).toBe(0);
  next(ENTER_MS / 2);
  expect(amount()).toBe(-40);
  next(ENTER_MS / 2);
  expect(amount()).toBe(-80);
});

test("changing scope during an exit immediately discards the previous balance", () => {
  const next = animationFrames();
  const page = render(<Balance month="09" amount={100} />);
  page.rerender(<Balance month="10" amount={30} />);
  next(15);
  page.rerender(<Balance scope="personal" month="10" amount={13} />);
  expect(screen.getByRole("status")).toHaveTextContent("13");
  next(500);
  expect(screen.getByRole("status")).toHaveTextContent("13");
});

test("reduced motion uses the final value immediately and preserves missing amounts", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const page = render(<Balance month="09" amount={130} />);
  page.rerender(<Balance month="10" amount={-17} />);
  expect(screen.getByRole("status")).toHaveTextContent("-17");
  page.rerender(<Balance month="11" amount={null} />);
  expect(screen.getByRole("status")).toHaveTextContent("Unavailable");
});
