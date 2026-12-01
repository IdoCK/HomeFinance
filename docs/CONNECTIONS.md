# Sources and Pull latest

HomeFinance remains a local application. Sources is a registry of replaceable connections: disabling a connection preserves its account and transaction history. Pull latest requests the latest data the provider makes available; it is not a promise of real-time bank data.

## What pulling changes

- Folder sources find CSV/TSV/XLS/XLSX statements and queue them for combined review. Original files stay in place.
- Bank/card connectors download posted transactions as reviewable statements. Pending rows and provider corrections remain separately recorded, rather than silently changing historical spending.
- Investment/bank balances update only an explicitly mapped existing account in its own currency, using the provider's financial report date. Older reports must not replace a newer balance.
- Each source tracks last attempt, last successful retrieval and financial data as-of separately. Failure keeps the last known data.

## Statement folder

Add a Statement folder source with `folder` set to an absolute path on this computer. Optional `person_id`, `account_key` and `currency` provide import defaults. Select Pull latest, then review the queued files. Folder scans do not recurse and accept files up to 10 MB. Combined uploads are limited to 50 MB and 50 files.

## BofA and Schwab through Plaid

The adapter uses Plaid's read endpoints; it requires authorized production access and the appropriate product. Configure `client_id`, `secret`, `product` (`transactions` for bank/cards, `investments` for investment balances), and `redirect_uri` if required by your approved OAuth setup. Connect with Plaid Link, or supply an already authorized `access_token` in advanced configuration.

Use the provider-account list to map each external account ID to an existing HomeFinance account via `account_map`. `account_id` is accepted as a shortcut only for a single returned balance. Map each account once; do not create a duplicate manual account for the same real account.

The transaction adapter reads incremental updates with a cursor. Plaid data may be cached; this implementation does not automatically call the separately billed Transactions Refresh endpoint. It does not insert sandbox data into the real ledger. Actual BofA/Schwab/HSA coverage and consent flow must be verified with the user's account. HSA cash and its brokerage component may require separate institutions.

Official references: [OAuth setup](https://plaid.com/docs/link/oauth/), [Transactions](https://plaid.com/docs/transactions/), [Investments](https://plaid.com/docs/investments/).

## Interactive Brokers Israel

In the IBKR portal, create a Flex Query that includes Equity Summary in Base, account identifier, currency and report dates. Enable Flex Web Service and enter its `token` and `query_id` in the source. Map the report to an existing investment account using `account_id`, or map multiple accounts with `account_map`.

This adapter downloads account equity from a dated Flex report; it does not place trades or infer everyday cash from investment value. Availability through a particular Israeli introducing broker must be verified. [Official Flex Web Service instructions](https://www.ibkrguides.com/clientportal/performanceandstatements/flex-web-service.htm).

## Discount / Isracard

The optional local Node helper uses [israeli-bank-scrapers](https://github.com/eshaham/israeli-bank-scrapers). Follow that project's current Node version requirements before installation. Install its package in the repository's `scripts` directory separately from the frontend dependencies. The library downloads/uses Chromium.

Configure `company` as the actual issuer, such as `discount`, `isracard` or `visaCal`, and `credentials` as a JSON object using the library's documented field names. Discount expects `id`, `password`, `num`; Isracard expects `id`, `card6Digits`, `password`. A card associated with a bank may need its issuing card-company connector rather than the bank connector.

Sign-in challenges and website changes can require attention; this helper reports setup/sign-in needed rather than bypassing verification. It queues downloaded transactions for review. It does not claim account balances when the source only supplies card transactions.

## Other institutions

For an institution without a supported connector, use a manual account or import statements from a folder. New providers can implement the same connector result contract without changing the household dashboard.

## Where local configuration lives

Connection settings, provider events, mappings and import metadata are additive tables in the existing local SQLite database. Cached downloaded statements live under `data/source-cache/` in a source checkout. That directory and the database are ignored by Git. Configuration responses omit connection tokens and credentials. No credentials have been configured or live accounts accessed during implementation.
