"""Generate a fictional household in the separate demo ledger on first launch."""

import os
import random
from calendar import monthrange
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from modules import database as db
from modules import planning


def _months(today):
    current = today.year * 12 + today.month - 1
    return [date(year, month + 1, 1) for year, month in
            (divmod(index, 12) for index in range(current - 19, current + 1))]


def _transactions(months, today, member):
    rng = random.Random(732 + member)
    for index, month in enumerate(months):
        transactions = []

        def add(day, merchant, category, amount, source='credit_card', included=1):
            posted = month.replace(day=day)
            if posted <= today:
                value = round(amount, 2)
                transactions.append(dict(date=posted.isoformat(), description=merchant,
                                         category=category, amount=value, amount_base=value,
                                         source=source, included=included, currency='USD',
                                         currency_source='statement'))

        salary = (3180, 2710)[member] + (140 if index >= 12 else 0)
        add(3, ('Lark Studio payroll', 'Moss Labs payroll')[member], 'Salary', salary, 'bank')
        add(18, ('Lark Studio payroll', 'Moss Labs payroll')[member], 'Salary', salary, 'bank')
        if member == 0:
            add(1, 'Riverside rent', 'Housing', -(2420 if index < 12 else 2490), 'bank')
            add(8, 'City Electric', 'Utilities', -rng.uniform(65, 145), 'bank')
            add(11, 'Maple Fiber', 'Utilities', -55, 'bank')
            add(12, 'Trailhead Gym', 'Health & Fitness', -52)
        else:
            add(1, 'Harbor Grocer', 'Groceries', -35.25)
            add(4, 'Oak Mobile', 'Utilities', -46)
            add(13, 'Stream Harbor', 'Subscriptions', -14.99)
            add(19, 'Paws Pet Plan', 'Pets', -38)
        add(6, 'Soundroom Music', 'Subscriptions', -11.99)
        add(21, 'Credit card payment', 'Transfer', -700, 'bank', included=0)
        add(22, 'Card payment received', 'Transfer', 700, included=0)

        for day in (2, 5, 8, 12, 16, 20, 24, 27):
            add(day, rng.choice(('Market Basket', 'Northside Produce', 'Harbor Grocer')),
                'Groceries', -rng.uniform(17, 88))
        for day in (3, 6, 9, 12, 15, 18, 21, 25, 28):
            add(day, rng.choice(('Juniper Café', 'Night Owl Pizza', 'Pearl Noodles', 'Sunday Bakery')),
                'Eating Out', -rng.uniform(6, 78))
            add(day, 'Metro Transit', 'Transit', -rng.choice((2.90, 5.80, 12.0)))
        if index % 3 != 1:
            add(14, 'Field Supply', 'Shopping', -rng.uniform(24, 180))
            if index % 4 == 0:
                add(26, 'Field Supply', 'Shopping', 24.50)
        if index in (4, 10, 16):
            add(15, 'Lakewood Guesthouse', 'Travel', -rng.uniform(250, 470))
            add(17, 'Northern Rail', 'Travel', -rng.uniform(75, 160))
        if month.month == 12:
            add(18, 'Year-end bonus', 'Salary', 850 + 300 * member, 'bank')
        yield from transactions


def _populate(today):
    months = _months(today)
    db.init_db()
    dom, abby = db.list_people()
    for index, (person, name) in enumerate(((dom, 'Dom'), (abby, 'Abby'))):
        person_id = person['id']
        if person['name'] != name:
            db.rename_person(person_id, name)
        db.add_transactions(person_id, list(_transactions(months, today, index)))

    for category, cap in {'Housing': 2490, 'Groceries': 850, 'Eating Out': 680,
                          'Transit': 160, 'Utilities': 260, 'Subscriptions': 85,
                          'Shopping': 260, 'Pets': 90, 'Travel': 320}.items():
        db.set_budget(None, category, cap)
    for category in ('Utilities', 'Pets', 'Travel'):
        db.upsert_category(category, '')

    for owner, name, kind, asset, opening, change in (
        (dom['id'], 'Dom checking', 'checking', True, 3200, 160),
        (abby['id'], 'Abby checking', 'checking', True, 2700, 135),
        (None, 'Household reserve', 'savings', True, 6200, 455),
        (abby['id'], 'Abby investments', 'investment', True, 10600, 580),
        (dom['id'], 'Dom student loan', 'loan', False, 15400, -245),
    ):
        account_id = db.add_account(owner, name, kind, asset, opening + change * (len(months) - 1))
        for index, month in enumerate(months):
            month_end = month.replace(day=monthrange(month.year, month.month)[1])
            balance = opening + change * index
            if index < len(months) - 1 and kind in {'investment', 'checking'}:
                balance += (index % 4 - 2) * 175
            db.write_snapshot(account_id, min(today, month_end).isoformat(), balance)
        if kind == 'savings':
            planning.set_account_accessible(account_id, True)

    for person_id, label, target, saved, days, horizon in (
        (None, 'Build emergency reserve', 18000, 14500, 210, 'long'),
        (None, 'Summer road trip', 2600, 1040, 160, 'short'),
        (dom['id'], 'Replace laptop', 1600, 550, 115, 'short'),
        (abby['id'], 'Course fund', 2400, 660, 240, 'long'),
    ):
        db.add_goal(person_id, label, target, saved, (today + timedelta(days=days)).isoformat(),
                    horizon, 'Fictional demo goal')

    getaway = months[16].replace(day=15)
    db.create_event(None, 'Lakewood weekend', 'window', getaway.isoformat(),
                    (getaway + timedelta(days=3)).isoformat())
    planning.add_expense('Bike tune-up', 165, 'USD', (today + timedelta(days=25)).isoformat())
    planning.add_expense('Annual renter insurance', 185, 'USD', (today + timedelta(days=65)).isoformat())
    db.seed_fx_display_rate()


def seed_if_missing(today=None):
    """Publish only a fully seeded database and preserve any existing demo edits."""
    target = db.DB_PATH
    if target.exists():
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix='seed-', dir=target.parent) as directory:
        try:
            db.DB_PATH = Path(directory) / target.name
            _populate(today or date.today())
            try:
                if os.name == 'nt':
                    db.DB_PATH.rename(target)  # Windows refuses to overwrite an existing destination.
                else:
                    os.link(db.DB_PATH, target)
            except FileExistsError:
                pass  # Another launcher published its complete seed first.
        finally:
            db.DB_PATH = target
