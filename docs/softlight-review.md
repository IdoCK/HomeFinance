# HomeFinance design review across all 17 tabs

Softlight, review the existing HomeFinance interface and **suggest concrete design improvements for every tab**. The only file added here is this review brief. Assess the running UI even where the code hasn't changed. A working flow can still be awkward, unclear, or visually inconsistent.

## What to deliver

Write a design critique in the PR or linked report. Include a row per tab with the control you inspected, what you observed, its effect on the user, and a specific proposed change. Include a timestamp or screenshot where useful. Show before and proposed after states for the three most valuable improvements. Where a control works well, say why. Mark anything you couldn't inspect as untested. A pass/fail result or a navigation video alone doesn't answer the brief.

## How to review each tab

- **Button shape** — Compare corner radii, height, padding, icon size, and hit area. Recommend which controls should share a shape and which need a distinct treatment.
- **Placement** — Check proximity to the affected content, action order, alignment, prominence, and reach on small screens. Suggest a better position when needed.
- **Hover and focus** — Move the pointer over controls, then leave them. Tab through with the keyboard. Compare default, hover, focus, pressed, selected, and disabled states. Check pointer cues and touch alternatives.
- **Micro-transitions** — Watch buttons, menus, charts, and page changes enter and exit. Repeat actions quickly. Flag flicker, jumps, lag, or missing feedback. Suggest duration, easing, and reduced-motion behavior.
- **Interactions** — Carry out a real task in each tab. Check discoverability, click or tap feedback, cancel and back behavior, state retention, loading, empty states, and recovery from errors.
- **Color schemes** — Compare light and dark themes, text and icon contrast, active states, chart palettes, and income, spending, and warning colors. Suggest specific color changes and non-color cues where needed.

## Walkthrough checklist

Treat each item as a separate flow. Visit every nested tab as well. Use desktop and phone widths. Test the shared sidebar, mobile menu, household and person selector, currency selector, and theme toggle across screens.

### Review
- [ ] Home — change months and people, open a spending category, and return.
- [ ] Analysis — use Explore, Compare, and People. Change a selection and switch back.
- [ ] Trends — inspect chart feedback and category history.
- [ ] Transactions — search, filter, clear filters, and inspect an empty result and a failed load.

### Plan
- [ ] Plan — start a planned purchase and inspect the form actions.
- [ ] Category budgets — inspect add, edit, cancel, remove, and over-budget states.
- [ ] Recurring — inspect the row actions and how selections are communicated.
- [ ] Goals — open the creation form and examine progress and edit controls.
- [ ] Events — choose dates and inspect the repeating-day buttons.

### Wealth
- [ ] Net worth — open account management and inspect balance and snapshot controls.
- [ ] Financial Security — review the emergency target controls and follow Manage balances.

### Tools
- [ ] Sources — inspect import history and source actions.
- [ ] Import statements — inspect file selection, preview, row correction, and cancellation with a fictional statement.
- [ ] Studio — change measure, chart type, and time range. Check disabled options.
- [ ] AI insights — inspect the initial state, action hierarchy, and unavailable states without sending data externally.
- [ ] Settings — navigate each section and inspect how changes are applied or cancelled.
- [ ] Guide — follow section links and check orientation and return navigation.

## Environment

Use the full app with a fictional household in an isolated sandbox. The hosted browser demo disables most tabs. Use the regular web build with the local API and demo ledger. If needed, start from the repo root with Python 3.11 and Node 24.

```sh
python -m pip install -r requirements.txt
npm --prefix web ci
npm --prefix web run build
python run_app.py --demo --no-browser --port 8080
```

Open http://127.0.0.1:8080/ in that environment. Use fictional data only. Leave the app code and deployment unchanged.
