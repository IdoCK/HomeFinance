"""Projection scenarios using synthetic accounts, transactions and offline FX."""

import pytest

from modules import worth_projection as worth


def account(kind, balance, asset=True, currency="USD"):
    return dict(kind=kind, balance=balance, is_asset=asset, currency=currency)


def txn(amount, day="2025-02-14", **fields):
    return dict(date=day, source="bank", amount=amount, **fields)


@pytest.fixture
def ledger(monkeypatch):
    monkeypatch.setattr(worth.fx, "_rate_or_fetch", lambda day, base, quote: {"ILS": 4}.get(quote))

    def load(accounts, rows=(), person=None, **options):
        def balances(scope):
            assert scope == ("all" if person is None else person)
            return accounts

        def transactions(person_id):
            assert person_id == person
            return rows

        monkeypatch.setattr(worth.db, "list_accounts", balances)
        monkeypatch.setattr(worth.db, "get_effective_transactions", transactions)
        return worth.projection(person_id=person, **options)

    return load


def test_only_investments_grow_and_new_savings_stay_cash(ledger):
    result = ledger([
        account("investment", 1000), account("checking", 200), account("savings", 300),
        account("property", 5000), account("loan", 7000, False),
        account("investment", 100, False),
    ], [txn(900, "2025-01-30"), txn(50), txn(900, "2025-03-02")], person=2, years=2)
    assert result["invested_balance"] == 1000
    assert result["other_net"] == -1600
    assert result["current_net"] == -600
    assert result["monthly_savings"] == 50
    assert result["annual_return"] == 0.07
    assert not result["rate_stale"]
    assert result["points"][11] == {"month": 12, "linear": 0, "compounding": 70}
    assert result["points"][-1] == {"month": 24, "linear": 600, "compounding": 744.90}


@pytest.mark.parametrize("balance", [0, 500, -500])
def test_deficits_reduce_net_even_from_zero_without_compounding(ledger, balance):
    result = ledger([account("checking", balance)], [txn(-20)], years=1)
    assert result["invested_balance"] == 0
    assert result["points"][-1] == {"month": 12, "linear": balance - 240, "compounding": balance - 240}


def test_investments_offset_by_debt_still_have_exposure(ledger):
    result = ledger([account("investment", 100), account("loan", 100, False)],
                    annual_return=-0.1, years=1)
    assert result["points"][-1] == {"month": 12, "linear": 0, "compounding": -10}
    assert ledger([])["points"] == []


def test_convert_before_rounding_and_ignore_excluded_missing_fx(ledger):
    result = ledger([account("investment", 100.01, currency="ILS"), account("checking", 10)],
                    [txn(20, currency="ILS", amount_base=5, included=1),
                     txn(50, currency="EUR", included=0)], display="ILS", years=1, annual_return=0.1)
    assert not result["rate_stale"]
    assert result["invested_balance"] == 100.01
    assert result["other_net"] == 40
    assert result["current_net"] == 140.01
    assert result["monthly_savings"] == 20
    assert result["points"][-1] == {"month": 12, "linear": 380.01, "compounding": 390.01}


@pytest.mark.parametrize("balance,currency,stale", [(None, "USD", False), (10, "EUR", True)])
def test_missing_balance_or_account_rate_blocks_forecast(ledger, balance, currency, stale):
    result = ledger([account("investment", balance, currency=currency), account("checking", 100)])
    assert result["current_net"] is result["invested_balance"] is None
    assert result["other_net"] == 100
    assert result["rate_stale"] is stale
    assert result["points"] == []


def test_missing_transaction_or_display_rate_blocks_forecast(ledger):
    accounts = [account("investment", 100)]
    result = ledger(accounts, [txn(50, currency="EUR")])
    assert result["current_net"] == 100
    assert result["monthly_savings"] is None
    assert result["rate_stale"] and result["points"] == []
    result = ledger(accounts, display="EUR")
    assert result["current_net"] is result["monthly_savings"] is None
    assert result["invested_balance"] is result["other_net"] is None
    assert result["rate_stale"] and result["points"] == []
