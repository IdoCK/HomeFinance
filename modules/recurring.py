"""Apply household members' saved recurring-charge decisions to estimates."""
from datetime import date

from . import analytics, database as db


def reviews(person_id=None):
    sql = """SELECT r.person_id, p.name AS person, r.vendor, r.status, r.reviewed_on
             FROM recurring_reviews r JOIN people p ON p.id = r.person_id"""
    args = ()
    if person_id is not None:
        sql += " WHERE r.person_id = ?"
        args = (person_id,)
    with db.get_conn() as conn:
        return [dict(row) for row in conn.execute(sql + " ORDER BY r.vendor, p.name", args)]


def save_review(vendor, status, person_id):
    with db.get_conn() as conn:
        if person_id is None:
            owners = [r['id'] for r in conn.execute('SELECT id FROM people')]
        elif conn.execute('SELECT 1 FROM people WHERE id=?', (person_id,)).fetchone():
            owners = [person_id]
        else:
            raise ValueError('Unknown person')
        if status == 'active':
            conn.executemany('DELETE FROM recurring_reviews WHERE person_id=? AND vendor=?',
                             [(owner, vendor) for owner in owners])
        else:
            conn.executemany("""INSERT INTO recurring_reviews VALUES (?,?,?,?)
                ON CONFLICT(person_id,vendor) DO UPDATE SET status=excluded.status,
                reviewed_on=excluded.reviewed_on WHERE status != excluded.status""",
                [(owner, vendor, status, date.today().isoformat()) for owner in owners])


def detect(rows, person_id=None, month=None, *, saved_reviews=None, include_owners=False):
    rules = [(v['name'], (v['keywords'] or '').split(',')) for v in db.get_vendors()]
    if saved_reviews is None:
        saved_reviews = reviews(person_id)
    excluded = {(r['person_id'], r['vendor'].casefold()) for r in saved_reviews
                if r['status'] == 'not_recurring' or month is None or month >= r['reviewed_on'][:7]}
    eligible = [row for row in rows if row.get('classification', 'auto') in ('auto', 'recurring')
                and (not excluded or (row.get('person_id'), analytics.vendor_of(
                    row.get('description') or '', rules).casefold()) not in excluded)]
    charges = analytics.recurring_charges(eligible, rules)
    vendors = {charge['vendor']: {} for charge in charges}
    matched = []
    for row in eligible:
        vendor = analytics.vendor_of(row.get('description') or '', rules)
        if vendor not in vendors:
            continue
        matched.append(row)
        # Only actual debits contribute to detection. A refund or excluded row
        # from another person must not make a merchant look shared.
        if (include_owners and row.get('included', 1) and (row.get('amount') or 0) < 0
                and row.get('person_id') is not None and row.get('person')):
            vendors[vendor][row['person_id']] = row['person']
    if include_owners:
        for charge in charges:
            charge['owners'] = [dict(id=pid, name=name)
                                for pid, name in sorted(vendors[charge['vendor']].items())]
    return charges, matched
