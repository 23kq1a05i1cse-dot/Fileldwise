import os
import unittest
from unittest.mock import patch

from sqlalchemy import make_url
from sqlalchemy.exc import SQLAlchemyError

from backend.database import (
    _database_connect_args,
    _database_url,
    _load_local_environment,
    verify_database_connection,
)


class DatabaseConnectionConfigTests(unittest.TestCase):
    def test_database_url_uses_encoded_credentials_and_pymysql_on_render(self):
        connection_url = (
            "mysql+pymysql://fieldwise:p%40ss%3Aword%2F100%25"
            "@mysql.example.internal:3306/fieldwise"
        )
        with patch.dict(
            os.environ,
            {"DATABASE_URL": connection_url, "RENDER": "true"},
            clear=True,
        ):
            url = _database_url()

        self.assertEqual(url.drivername, "mysql+pymysql")
        self.assertEqual(url.username, "fieldwise")
        self.assertEqual(url.password, "p@ss:word/100%")
        self.assertEqual(url.host, "mysql.example.internal")
        self.assertEqual(url.port, 3306)
        self.assertEqual(url.database, "fieldwise")
        self.assertEqual(url.query["charset"], "utf8mb4")

    def test_mysql_scheme_is_normalized_to_pymysql(self):
        with patch.dict(
            os.environ,
            {"DATABASE_URL": "mysql://user:pass@mysql.example.internal/db"},
            clear=True,
        ):
            self.assertEqual(_database_url().drivername, "mysql+pymysql")

    def test_database_url_rejects_empty_password(self):
        with patch.dict(
            os.environ,
            {"DATABASE_URL": "mysql+pymysql://user:@mysql.example.internal/db"},
            clear=True,
        ):
            with self.assertRaisesRegex(RuntimeError, "must include a username, password"):
                _database_url()

    def test_render_requires_database_url_even_if_local_mysql_values_exist(self):
        with patch.dict(
            os.environ,
            {
                "RENDER": "true",
                "MYSQL_USER": "local-user",
                "MYSQL_PASSWORD": "local-password",
                "MYSQL_HOST": "127.0.0.1",
                "MYSQL_DATABASE": "local-db",
            },
            clear=True,
        ):
            with self.assertRaisesRegex(RuntimeError, "DATABASE_URL is required"):
                _database_url()

    def test_render_does_not_load_local_dotenv(self):
        with (
            patch.dict(os.environ, {"RENDER": "true"}, clear=True),
            patch("backend.database.load_dotenv") as load_dotenv,
        ):
            _load_local_environment()

        load_dotenv.assert_not_called()

    def test_local_dotenv_load_does_not_override_environment(self):
        with (
            patch.dict(os.environ, {}, clear=True),
            patch("backend.database.load_dotenv") as load_dotenv,
        ):
            _load_local_environment()

        load_dotenv.assert_called_once_with(override=False)

    def test_local_mysql_environment_remains_supported(self):
        with patch.dict(
            os.environ,
            {
                "MYSQL_USER": "local-user",
                "MYSQL_PASSWORD": "p@ss:/100%",
                "MYSQL_HOST": "127.0.0.1",
                "MYSQL_DATABASE": "local-db",
            },
            clear=True,
        ):
            url = _database_url()

        self.assertEqual(url.drivername, "mysql+pymysql")
        self.assertEqual(url.host, "127.0.0.1")
        self.assertEqual(url.password, "p@ss:/100%")

    def test_tls_is_optional_for_local_mysql(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(_database_connect_args(), {})

    def test_ca_path_enables_verified_tls(self):
        ca_path = "C:/certs/mysql-ca.pem"
        ssl_context = object()
        with patch.dict(os.environ, {"MYSQL_SSL_CA": ca_path}, clear=True):
            with patch(
                "backend.database.ssl.create_default_context",
                return_value=ssl_context,
            ) as create_context:
                self.assertEqual(_database_connect_args(), {"ssl": ssl_context})

        create_context.assert_called_once_with(cafile=ca_path)

    def test_ca_pem_is_loaded_as_a_verified_ssl_context(self):
        ca_pem = "-----BEGIN CERTIFICATE-----\nexample\n-----END CERTIFICATE-----"
        ssl_context = object()
        with (
            patch.dict(os.environ, {"MYSQL_SSL_CA": ca_pem}, clear=True),
            patch(
                "backend.database.ssl.create_default_context",
                return_value=ssl_context,
            ) as create_context,
        ):
            self.assertEqual(
                _database_connect_args(),
                {"ssl": ssl_context},
            )

        create_context.assert_called_once_with(cadata=ca_pem)

    def test_aiven_ssl_mode_is_removed_from_driver_url_and_ca_is_used(self):
        ca_path = "C:/certs/aiven-ca.pem"
        ssl_context = object()
        connection_url = (
            "mysql+pymysql://fieldwise:password@mysql.example.internal:12691/defaultdb"
            "?ssl-mode=VERIFY_IDENTITY"
        )
        with patch.dict(
            os.environ,
            {"DATABASE_URL": connection_url, "MYSQL_SSL_CA": ca_path},
            clear=True,
        ):
            url = _database_url()
            with patch(
                "backend.database.ssl.create_default_context",
                return_value=ssl_context,
            ) as create_context:
                connect_args = _database_connect_args(connection_url)

        self.assertNotIn("ssl-mode", url.query)
        self.assertEqual(connect_args, {"ssl": ssl_context})
        create_context.assert_called_once_with(cafile=ca_path)

    def test_production_requires_mysql_ca_certificate(self):
        with patch.dict(os.environ, {"RENDER": "true"}, clear=True):
            with self.assertRaisesRegex(RuntimeError, "MYSQL_SSL_CA is required"):
                _database_connect_args()

    def test_database_startup_diagnostics_hide_credentials(self):
        from unittest.mock import MagicMock

        fake_engine = MagicMock()
        fake_engine.url = make_url(
            "mysql+pymysql://user:must-not-log@aiven.example.internal:12691/fieldwise"
        )
        fake_engine.connect.return_value.__enter__.return_value.execute.return_value.scalar_one.return_value = 1
        with (
            patch.dict(os.environ, {"RENDER": "true"}, clear=True),
            patch("backend.database.engine", fake_engine),
            self.assertLogs("backend.database", level="INFO") as captured,
        ):
            verify_database_connection()

        output = "\n".join(captured.output)
        self.assertIn("environment=production", output)
        self.assertIn("driver=mysql+pymysql", output)
        self.assertIn("hostname=aiven.example.internal", output)
        self.assertIn("database=fieldwise", output)
        self.assertNotIn("must-not-log", output)
        self.assertNotIn("user:", output)

    def test_startup_database_failure_has_clear_non_secret_error(self):
        with patch(
            "backend.database.engine.connect",
            side_effect=SQLAlchemyError("connection detail"),
        ):
            with self.assertRaisesRegex(RuntimeError, "Could not connect to MySQL") as error:
                verify_database_connection()

        self.assertNotIn("connection detail", str(error.exception))


if __name__ == "__main__":
    unittest.main()
