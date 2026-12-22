import sys
import types
import unittest
from unittest import mock

from therr_ads import product
from therr_ads.cli import _format_product
from therr_ads.settings import ProductDbSettings

DB_ENV = {
    "DB_HOST_MAIN_READ": "replica.internal",
    "DB_USER_MAIN_READ": "reader",
    "DB_PASSWORD_MAIN_READ": "secret",
    "USERS_SERVICE_DATABASE": "users",
}


class _RecordingCursor:
    def __init__(self, statements, records=()):
        self._statements = statements
        self._records = records

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=None):
        self._statements.append(sql)

    def fetchall(self):
        return list(self._records)


class _RecordingConnection:
    def __init__(self, statements, records=()):
        self._statements = statements
        self._records = records

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def cursor(self):
        return _RecordingCursor(self._statements, self._records)


class ProductFunnelReadOnlyTest(unittest.TestCase):
    """The funnel query must run in a read-only session (#3161).

    Under autocommit, `SET TRANSACTION READ ONLY` applies to no open transaction,
    so the query after it ran read-write. The suite has no database, so this pins
    the mechanism: the session default is set read-only before the funnel query.
    """

    def run_fetch(self):
        statements = []
        connect_calls = []

        def connect(dsn, **kwargs):
            connect_calls.append(kwargs)
            return _RecordingConnection(statements)

        fake_psycopg = types.SimpleNamespace(connect=connect)
        with mock.patch.dict(sys.modules, {"psycopg": fake_psycopg}), mock.patch.dict("os.environ", DB_ENV):
            product.fetch(ProductDbSettings(enabled=True), days=7)
        return statements, connect_calls

    def test_session_is_read_only_before_the_funnel_query(self):
        statements, _ = self.run_fetch()
        self.assertIn(product.FUNNEL_SQL, statements)
        funnel_index = statements.index(product.FUNNEL_SQL)
        before = [s.strip().lower() for s in statements[:funnel_index]]
        self.assertIn("set default_transaction_read_only = on", before)

    def test_does_not_rely_on_set_transaction(self):
        statements, _ = self.run_fetch()
        self.assertFalse(
            any(s.strip().upper().startswith("SET TRANSACTION") for s in statements),
            "SET TRANSACTION is a no-op under autocommit; set the session default instead",
        )


class ProductFunnelInvitesTest(unittest.TestCase):
    """The report's pact and invite counts follow the backend's rules (#3015)."""

    # In FUNNEL_SQL's select order.
    RECORD = ("camp", "google", "cpc", 10, 6, 2, 8, 4, 5, 20, 1, 19990000)

    def fetch(self):
        fake_psycopg = types.SimpleNamespace(
            connect=lambda dsn, **kwargs: _RecordingConnection([], [self.RECORD])
        )
        with mock.patch.dict(sys.modules, {"psycopg": fake_psycopg}), mock.patch.dict("os.environ", DB_ENV):
            return product.fetch(ProductDbSettings(enabled=True), days=7)

    def test_every_selected_column_lands_in_its_own_field(self):
        row = self.fetch().rows[0]
        self.assertEqual(
            (row.signups, row.activated, row.unlocked, row.invites_sent, row.invites_accepted,
             row.checked_in, row.checkins, row.payers, str(row.revenue)),
            (10, 6, 2, 8, 4, 5, 20, 1, "19.99"),
        )

    def test_reports_accepted_invites_as_a_share_of_sent_and_per_signup(self):
        payload = self.fetch().rows[0].to_dict()
        self.assertEqual(payload["invite_accept_rate"], 0.5)
        self.assertEqual(payload["viral_coefficient"], 0.4)

    def test_rates_are_zero_when_nobody_was_invited(self):
        row = product.FunnelRow(campaign="c", source="s", medium="m", signups=3)
        self.assertEqual(row.invite_accept_rate, 0)
        self.assertEqual(row.viral_coefficient, 0)

    def test_unlock_counts_pact_partners_and_pacts_come_from_members(self):
        self.assertIn("invited.pact_invitee_count >= %(unlock_threshold)s", product.FUNNEL_SQL)
        self.assertNotIn('p."partnerUserId"', product.FUNNEL_SQL)

    def test_the_text_report_shows_invites_sent_and_accepted(self):
        text = _format_product(self.fetch())
        header, counts, rates = [line for line in text.splitlines() if line.startswith("    ")]
        self.assertEqual(len(header), len(counts))
        self.assertEqual(len(header.rsplit(" ", 1)[0].rstrip()), len(rates))
        self.assertIn("accepted", header)
        self.assertIn("50%", rates)


if __name__ == "__main__":
    unittest.main()
