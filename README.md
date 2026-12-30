# HomeFinance

[Try the browser demo](https://idock.github.io/HomeFinance/) · [Download for Windows](https://github.com/IdoCK/HomeFinance/releases/latest/download/HomeFinance.exe)

HomeFinance is a local household finance dashboard. Import bank and card statements, review and categorize transactions, track spending and budgets, and follow balances and net worth.

## Try the demo

Explore Dom and Abby's fictional household. The browser demo opens without an account and includes monthly dashboards, trends, and a searchable transaction ledger. It is read-only.

The same Windows download also includes the demo. Run `.\HomeFinance.exe --demo` in PowerShell from the download folder to open the fictional ledger in `demo-data/`.

## Install or update on Windows

Download `HomeFinance.exe` and double-click it. Your ledger lives in `data/` beside the EXE.

Choose **Settings → Check for updates → Install**. Close the HomeFinance terminal and reopen the same EXE. Updates check GitHub on request, verify the download against the release SHA-256 digest and keep your ledger in place. The previous program is saved as `HomeFinance.exe.previous`.

**Upgrading an older copy?** If Settings has no update button, close the terminal, back up `data/` and replace the EXE in that same folder once. Opening a copy in Downloads would use a different ledger.

Windows may show an unknown publisher for unsigned builds. A checksum verifies file integrity, not the publisher’s identity. Keep Windows security protections enabled.

## Run from source

With Python 3.11 and Node.js 24 installed, run:

```sh
python -m pip install -r requirements.txt
python run_app.py
```

Add `--demo` to open the fictional ledger. Run `python build.py` to package a Windows EXE.

HomeFinance serves the app on loopback. Keep your unencrypted SQLite ledger on a trusted device. [User guide](docs/USER_GUIDE.html) · [Optional connections](docs/CONNECTIONS.md)
