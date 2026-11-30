"""The explicit legacy card source is a spend feed, while bank credits are income."""
import pytest
from modules import analytics


@pytest.mark.parametrize('source, expected_income, expected_spend', [
    ('card', 100, 80), ('credit_card', 100, 80), ('amazon', 100, 80), ('bank', 120, 100),
])
def test_positive_legacy_card_credit_nets_spending_without_reclassifying_bank_income(source, expected_income, expected_spend):
    rows = [
        dict(date='2020-02-01', description='Salary', amount=100, category='Salary', source='bank'),
        dict(date='2020-02-02', description='Purchase', amount=-100, category='Shopping', source=source),
        dict(date='2020-02-03', description='Credit', amount=20, category='Shopping', source=source),
    ]
    month = analytics.monthly_savings(rows).loc['2020-02']
    assert month['income'] == expected_income
    assert month['spend'] == expected_spend
    assert month['savings'] == 20
    assert analytics.category_totals(rows)['Shopping'] == expected_spend
