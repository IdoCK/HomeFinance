import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { DivergingBarChart } from "./diverging-bar-chart";

const rows = [{ category: "Food", a: 100, b: 60, shared: true }];

test("renders both person labels (a non-color, positional encoding)", () => {
  render(<DivergingBarChart rows={rows} labelA="Dom" labelB="Abby" />);
  expect(screen.getByText("Dom")).toBeInTheDocument();
  expect(screen.getByText("Abby")).toBeInTheDocument();
});

test("uses the persona color tokens, not hardcoded hex", () => {
  const { container } = render(<DivergingBarChart rows={rows} labelA="Dom" labelB="Abby" />);
  const html = container.innerHTML;
  expect(html).toContain("--persona-you");
  expect(html).toContain("--persona-spouse");
  // No raw persona hex should leak into the markup.
  expect(html).not.toContain("#3B82F6");
  expect(html).not.toContain("#EC4899");
});

test("empty rows show an empty state", () => {
  render(<DivergingBarChart rows={[]} labelA="Dom" labelB="Abby" />);
  expect(screen.getByText(/No spending in range/)).toBeInTheDocument();
});
