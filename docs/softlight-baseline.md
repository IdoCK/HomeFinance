# HomeFinance baseline review

Review the current HomeFinance build using only the fictional demo household. Start with the [browser demo](https://idock.github.io/HomeFinance/) or run the app with `python run_app.py --demo` after building from source.

- On Home, switch rapidly between months and between Household, Dom and Abby. Check for stale values, layout shifts, chart animation glitches and mismatched totals.
- Open a spending category, inspect its transactions and return. Check whether the selected month and person are preserved.
- Explore Trends and Transactions. Search, filter, clear filters and try a search with no matches.
- Repeat at 1440 × 900 and 390 × 844. Check that the month navigation stays usable when switching from May to September. Check readability, overflow, keyboard access and whether disabled navigation is clear.

The hosted demo is read-only. Disabled sections there are intentional. Report reproducible findings with video and suggested fixes. No code changes or deployment requested.
