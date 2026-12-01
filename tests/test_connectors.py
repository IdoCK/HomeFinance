import pytest


def test_ibkr_report_uses_report_date_and_equity_without_inventing_transactions():
    from modules import connectors
    report = b'<FlexQueryResponse><FlexStatements><FlexStatement accountId="U123" toDate="20261101"><EquitySummaryInBase><EquitySummaryByReportDateInBase reportDate="20261101" total="12345.67" currency="USD"/></EquitySummaryInBase></FlexStatement></FlexStatements></FlexQueryResponse>'
    result = connectors.parse_ibkr_report(report)
    assert result['balances'][0]['balance'] == 12345.67
    assert result['balances'][0]['as_of'] == '2026-11-01'
    assert result['transactions'] == []


def test_plaid_normalization_preserves_pending_and_currency():
    from modules import connectors
    row = connectors.plaid_transaction({'transaction_id':'t1','account_id':'a1','date':'2026-11-01',
        'name':'Shop','amount':100,'iso_currency_code':'ILS','pending':True}, {'a1':{'type':'credit'}})
    assert row['amount'] == -100
    assert row['currency'] == 'ILS'
    assert row['state'] == 'pending'
    assert row['source'] == 'credit_card'


def test_ibkr_report_rejects_no_account_value():
    from modules import connectors
    with pytest.raises(connectors.ConnectionSetupError):
        connectors.parse_ibkr_report(b'<FlexQueryResponse><FlexStatements/></FlexQueryResponse>')


def test_ibkr_does_not_treat_long_positions_as_total_equity():
    from modules import connectors
    with pytest.raises(connectors.ConnectionSetupError):
        connectors.parse_ibkr_report(b'<FlexQueryResponse><FlexStatement accountId="U123" toDate="20261101"><EquitySummaryByReportDateInBase reportDate="20261101" totalLong="5000" currency="USD"/></FlexStatement></FlexQueryResponse>')
