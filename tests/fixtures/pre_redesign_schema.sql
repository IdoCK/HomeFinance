-- Empty baseline schema and default taxonomy from ef40d0c. No user data.
BEGIN TRANSACTION;
CREATE TABLE accounts (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id   INTEGER,               -- NULL = shared/household
                name        TEXT NOT NULL,
                kind        TEXT NOT NULL,          -- checking|savings|credit_card|investment|property|loan|other
                is_asset    INTEGER NOT NULL,       -- 1 = asset, 0 = liability
                balance     REAL NOT NULL DEFAULT 0,
                updated_at  TEXT NOT NULL
            , currency TEXT NOT NULL DEFAULT 'USD');
CREATE TABLE balance_snapshots (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                account_id  INTEGER NOT NULL,
                date        TEXT NOT NULL,          -- ISO YYYY-MM-DD
                balance     REAL NOT NULL, currency TEXT NOT NULL DEFAULT 'USD',          -- positive magnitude, like accounts.balance
                UNIQUE(account_id, date)            -- one snapshot per account per day (upsert)
            );
CREATE TABLE budgets (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id INTEGER,
                category  TEXT NOT NULL,
                amount    REAL NOT NULL              -- monthly cap, positive
            , currency TEXT NOT NULL DEFAULT 'USD');
CREATE TABLE categories (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                name      TEXT UNIQUE NOT NULL,
                keywords  TEXT DEFAULT '',
                parent    TEXT DEFAULT ''
            );
INSERT INTO "categories" VALUES(1,'Salary','payroll, direct dep, salary, des:payroll','');
INSERT INTO "categories" VALUES(2,'Reimbursement','zelle payment from, venmo from, reimburs','');
INSERT INTO "categories" VALUES(3,'Rewards & Interest','cashreward, cash back, cash rewards, rewards, interest','');
INSERT INTO "categories" VALUES(4,'Groceries','whole foods, trader joe, key food, grocery, safeway, costco','');
INSERT INTO "categories" VALUES(5,'Eating Out','restaurant, cafe, coffee, grubhub, doordash, uber eats, bakery, bar','');
INSERT INTO "categories" VALUES(6,'Transit','mta, uber, lyft, path, transit, parking, nyct, ferry','');
INSERT INTO "categories" VALUES(7,'Shopping','amazon, target, walmart, best buy, store','');
INSERT INTO "categories" VALUES(8,'Subscriptions','apple.com/bill, netflix, spotify, hulu, verizon, at&t','');
INSERT INTO "categories" VALUES(9,'Health & Fitness','pharmacy, cvs, walgreens, gym, nysc, fitness, dental, doctor','');
INSERT INTO "categories" VALUES(10,'Housing','rent, mortgage, clickpay, proprtypay, hoa','');
CREATE TABLE events (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id  INTEGER,
                name       TEXT NOT NULL,
                kind       TEXT NOT NULL,
                start_date TEXT,
                end_date   TEXT,
                rule       TEXT,
                FOREIGN KEY(person_id) REFERENCES people(id)
            );
CREATE TABLE fx_rates (
                   rate_date  TEXT NOT NULL,
                   base       TEXT NOT NULL,
                   quote      TEXT NOT NULL,
                   rate       REAL NOT NULL,
                   source     TEXT NOT NULL DEFAULT 'frankfurter',
                   fetched_at TEXT,
                   PRIMARY KEY (rate_date, base, quote)
               );
CREATE TABLE goals (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id    INTEGER,               -- NULL = household/shared goal
                name         TEXT NOT NULL,
                target_amount REAL NOT NULL,
                saved_amount  REAL DEFAULT 0,
                target_date   TEXT,                 -- ISO YYYY-MM-DD
                horizon       TEXT DEFAULT 'short',  -- 'short' or 'long'
                notes         TEXT DEFAULT ''
            , currency TEXT NOT NULL DEFAULT 'USD');
CREATE TABLE imported_files (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id   INTEGER NOT NULL,
                file_hash   TEXT NOT NULL,           -- sha256 of the file bytes
                filename    TEXT NOT NULL,
                count       INTEGER NOT NULL,        -- transactions imported
                imported_at TEXT NOT NULL,           -- ISO timestamp
                UNIQUE(person_id, file_hash),
                FOREIGN KEY(person_id) REFERENCES people(id)
            );
CREATE TABLE people (
                id   INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL
            );
INSERT INTO "people" VALUES(1,'Dom');
INSERT INTO "people" VALUES(2,'Abby');
CREATE TABLE transaction_tags (
                transaction_id INTEGER NOT NULL,
                event_id       INTEGER NOT NULL,
                UNIQUE(transaction_id, event_id),
                FOREIGN KEY(transaction_id) REFERENCES transactions(id),
                FOREIGN KEY(event_id) REFERENCES events(id)
            );
CREATE TABLE transactions (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                person_id   INTEGER NOT NULL,
                date        TEXT NOT NULL,          -- ISO YYYY-MM-DD
                description TEXT NOT NULL,
                amount      REAL NOT NULL,          -- negative = spend, positive = income
                category    TEXT DEFAULT 'Uncategorized',
                source      TEXT DEFAULT '',        -- e.g. 'amazon', 'credit_card', 'bank'
                included    INTEGER NOT NULL DEFAULT 1,  -- 0 = excluded from all calculations
                balance     REAL, file_hash TEXT, currency TEXT NOT NULL DEFAULT 'USD', currency_source TEXT NOT NULL DEFAULT 'legacy', amount_base REAL,                    -- running balance from the statement, if any
                FOREIGN KEY(person_id) REFERENCES people(id)
            );
CREATE TABLE vendors (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                name      TEXT UNIQUE NOT NULL,
                keywords  TEXT DEFAULT ''
            );
INSERT INTO "vendors" VALUES(1,'Amazon','amazon, amzn');
INSERT INTO "vendors" VALUES(2,'MTA','mta, nyct');
INSERT INTO "vendors" VALUES(3,'PATH','path tapp');
INSERT INTO "vendors" VALUES(4,'NYSC','nysc');
INSERT INTO "vendors" VALUES(5,'Uber','uber');
INSERT INTO "vendors" VALUES(6,'Lyft','lyft');
INSERT INTO "vendors" VALUES(7,'Whole Foods','whole foods');
INSERT INTO "vendors" VALUES(8,'Apple','apple.com');
INSERT INTO "vendors" VALUES(9,'Verizon','verizon');
INSERT INTO "vendors" VALUES(10,'Grubhub','grubhub');
INSERT INTO "vendors" VALUES(11,'Venmo','venmo');
INSERT INTO "vendors" VALUES(12,'Zelle','zelle');
CREATE INDEX idx_fx_lookup ON fx_rates(base, quote, rate_date);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('people',2);
INSERT INTO "sqlite_sequence" VALUES('categories',10);
INSERT INTO "sqlite_sequence" VALUES('vendors',12);
COMMIT;
