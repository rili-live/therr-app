import sys
import types
import unittest
from unittest import mock

from therr_ads import product
from therr_ads.settings import ProductDbSettings

DB_ENV = {
    "DB_HOST_MAIN_READ": "replica.internal",
    "DB_USER_MAIN_READ": "reader",
    "DB_PASSWORD_MAIN_READ": "secret",
    "USERS_SERVICE_DATABASE": "users",
}


class _RecordingCursor:
    def __init__(self, statements):
        self._statements = statements

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=None):
        self._statements.append(sql)

    def fetchall(self):
        return []


class _RecordingConnection:
    def __init__(self, statements):
        self._statements = statements

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def cursor(self):
        return _RecordingCursor(self._statements)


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


if __name__ == "__main__":
    unittest.main()
