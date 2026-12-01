"""Reject unavailable aggregate money instead of returning partial or mislabeled totals."""
from fastapi import HTTPException
from modules import fx


def require_money(rows, display):
    if any(t.get('included', 1) and t.get('amount') is None for t in rows):
        raise HTTPException(422, 'Financial totals are unavailable: counted transactions need an exchange rate. Review exchange rates in Settings.')
    factor = fx.display_factor(display)
    if factor is None or factor <= 0:
        raise HTTPException(422, 'Financial totals are unavailable: the display exchange rate is missing. Review exchange rates in Settings.')
    return factor
