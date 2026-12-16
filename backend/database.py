import logging
import os
import ssl
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import URL, create_engine, inspect, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError, SQLAlchemyError
from sqlalchemy.orm import DeclarativeBase, sessionmaker


logger = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MYSQL_CA_PATH = PROJECT_ROOT / "backend" / "certs" / "ca.pem"


def _is_production_environment() -> bool:
    return (
        os.getenv("RENDER", "").strip().lower() == "true"
        or os.getenv("APP_ENV", "").strip().lower() in {"production", "prod"}
    )


def _load_local_environment() -> None:
    if not _is_production_environment():
        load_dotenv(override=False)


_load_local_environment()


def _database_url() -> URL:
    database_url = os.getenv("DATABASE_URL", "").strip()
    if database_url:
        try:
            url = make_url(database_url)
        except ArgumentError as exc:
            raise RuntimeError("DATABASE_URL must be a valid MySQL connection URL.") from exc

        if url.drivername == "mysql":
            url = url.set(drivername="mysql+pymysql")
        if url.drivername != "mysql+pymysql":
            raise RuntimeError("DATABASE_URL must use the mysql+pymysql driver.")
        if not url.username or not url.password or not url.host or not url.database:
            raise RuntimeError(
                "DATABASE_URL must include a username, password, remote host, and database."
            )
        _ssl_mode_from_url(url)
        url = url.set(
            query={
                key: value
                for key, value in url.query.items()
                if key not in {"ssl-mode", "ssl_mode", "sslmode"}
            }
        )
        if "charset" not in url.query:
            url = url.update_query_dict({"charset": "utf8mb4"})
        return url

    if _is_production_environment():
        raise RuntimeError(
            "DATABASE_URL is required in production. Configure it in the service environment."
        )

    required = ("MYSQL_USER", "MYSQL_PASSWORD", "MYSQL_HOST", "MYSQL_DATABASE")
    missing = [key for key in required if not os.getenv(key)]
    if missing:
        raise RuntimeError(
            "DATABASE_URL or local MySQL configuration is required; missing "
            + ", ".join(missing)
        )

    return URL.create(
        "mysql+pymysql",
        username=os.environ["MYSQL_USER"],
        password=os.environ["MYSQL_PASSWORD"],
        host=os.environ["MYSQL_HOST"],
        port=int(os.getenv("MYSQL_PORT", "3306")),
        database=os.environ["MYSQL_DATABASE"],
        query={"charset": "utf8mb4"},
    )


def _ssl_mode_from_url(url: URL) -> str | None:
    ssl_mode = (
        url.query.get("ssl-mode")
        or url.query.get("ssl_mode")
        or url.query.get("sslmode")
    )
    if not ssl_mode:
        return None
    normalized_mode = str(ssl_mode).upper()
    if normalized_mode not in {"REQUIRED", "VERIFY_CA", "VERIFY_IDENTITY"}:
        raise RuntimeError(
            "DATABASE_URL must require TLS; disable or unsupported SSL modes are not allowed."
        )
    return normalized_mode


def _database_connect_args(database_url: str | None = None) -> dict:
    ca = os.getenv("MYSQL_SSL_CA", "").strip()
    ssl_mode = None
    if database_url:
        try:
            url = make_url(database_url)
        except ArgumentError as exc:
            raise RuntimeError("DATABASE_URL must be a valid MySQL connection URL.") from exc
        ssl_mode = _ssl_mode_from_url(url)

    if not ca and _is_production_environment():
        ca = str(DEFAULT_MYSQL_CA_PATH)

    if ca:
        if "-----BEGIN CERTIFICATE-----" in ca:
            context = ssl.create_default_context(cadata=ca)
        else:
            ca_path = Path(ca)
            if not ca_path.is_absolute():
                ca_path = PROJECT_ROOT / ca_path
            if not ca_path.is_file():
                if (
                    _is_production_environment()
                    and ca_path != DEFAULT_MYSQL_CA_PATH
                    and DEFAULT_MYSQL_CA_PATH.is_file()
                ):
                    logger.warning(
                        "MYSQL_SSL_CA path was unavailable; using the bundled project CA."
                    )
                    ca_path = DEFAULT_MYSQL_CA_PATH
                else:
                    raise RuntimeError(
                        "The MySQL CA certificate file was not found. Configure MYSQL_SSL_CA "
                        "or include backend/certs/ca.pem in the deployment."
                    )
            context = ssl.create_default_context(cafile=str(ca_path))
        return {"ssl": context}
    if _is_production_environment():
        raise RuntimeError(
            "MYSQL_SSL_CA is required in production to verify the MySQL server certificate."
        )
    if ssl_mode:
        return {"ssl": ssl.create_default_context()}
    return {}


_configured_database_url = os.getenv("DATABASE_URL", "").strip()
engine = create_engine(
    _database_url(),
    connect_args={
        "connect_timeout": 10,
        **_database_connect_args(_configured_database_url or None),
    },
    pool_pre_ping=True,
    pool_recycle=1800,
    pool_size=5,
    max_overflow=5,
    pool_timeout=30,
)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


def verify_database_connection() -> None:
    logger.info(
        "Database configuration: environment=%s driver=%s hostname=%s database=%s",
        "production" if _is_production_environment() else "development",
        engine.url.drivername,
        engine.url.host,
        engine.url.database,
    )
    try:
        with engine.connect() as connection:
            if connection.execute(text("SELECT 1")).scalar_one() != 1:
                raise RuntimeError("Database SELECT 1 returned an unexpected result.")
    except SQLAlchemyError as exc:
        raise RuntimeError(
            "Could not connect to MySQL. Check DATABASE_URL, database availability, "
            "network access, and TLS settings."
        ) from exc
    logger.info("Database SELECT 1 check succeeded.")


_HISTORY_COLUMNS = {
    "location_name": "VARCHAR(255)",
    "state": "VARCHAR(100)",
    "district": "VARCHAR(100)",
    "latitude": "FLOAT",
    "longitude": "FLOAT",
    "weather_temperature_2m": "FLOAT",
    "weather_relative_humidity": "FLOAT",
    "weather_daily_precipitation_mm": "FLOAT",
    "weather_daily_precipitation_date": "DATE",
    "weather_current_time": "VARCHAR(64)",
    "weather_source": "VARCHAR(32)",
    "land_area": "FLOAT",
    "land_area_unit": "VARCHAR(16)",
    "recommendation_source": "VARCHAR(16)",
    "recommendation_note": "VARCHAR(600)",
    "recommendation_details_json": "TEXT",
}

_USER_PROFILE_COLUMNS = {
    "state": "VARCHAR(100)",
    "district": "VARCHAR(100)",
}

_USER_SECURITY_COLUMNS = {
    "role": "VARCHAR(5) NOT NULL DEFAULT 'USER'",
    "is_active": "BOOLEAN NOT NULL DEFAULT 1",
    "session_version": "INTEGER NOT NULL DEFAULT 0",
}


def migrate_user_security_fields() -> None:
    existing_columns = {
        column["name"] for column in inspect(engine).get_columns("users")
    }
    with engine.begin() as connection:
        for column, sql_type in _USER_SECURITY_COLUMNS.items():
            if column not in existing_columns:
                connection.execute(
                    text(f"ALTER TABLE users ADD COLUMN {column} {sql_type}")
                )

    if engine.dialect.name in {"mysql", "mariadb"}:
        check_constraints = {
            constraint["name"]
            for constraint in inspect(engine).get_check_constraints("users")
        }
        if "ck_users_role" not in check_constraints:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "ALTER TABLE users ADD CONSTRAINT ck_users_role "
                        "CHECK (role IN ('ADMIN', 'USER'))"
                    )
                )


def migrate_user_profiles() -> None:
    existing_columns = {
        column["name"] for column in inspect(engine).get_columns("user_profiles")
    }
    with engine.begin() as connection:
        for column, sql_type in _USER_PROFILE_COLUMNS.items():
            if column not in existing_columns:
                connection.execute(
                    text(
                        f"ALTER TABLE user_profiles "
                        f"ADD COLUMN {column} {sql_type} NULL"
                    )
                )


def migrate_prediction_history() -> None:
    column_definitions = inspect(engine).get_columns("prediction_history")
    existing_columns = {column["name"] for column in column_definitions}
    with engine.begin() as connection:
        if "user_id" not in existing_columns:
            connection.execute(
                text("ALTER TABLE prediction_history ADD COLUMN user_id INT NULL")
            )
            existing_columns.add("user_id")
        for column, sql_type in _HISTORY_COLUMNS.items():
            if column not in existing_columns:
                default = (
                    " NOT NULL DEFAULT 'ml'"
                    if column == "recommendation_source"
                    else " NULL"
                )
                connection.execute(
                    text(
                        f"ALTER TABLE prediction_history "
                        f"ADD COLUMN {column} {sql_type}{default}"
                    )
                )
        confidence_column = next(
            (column for column in column_definitions if column["name"] == "confidence"),
            None,
        )
        if confidence_column is not None and not confidence_column["nullable"]:
            connection.execute(
                text("ALTER TABLE prediction_history MODIFY confidence FLOAT NULL")
            )
    inspector = inspect(engine)
    if "ix_prediction_history_user_id" not in {
        index["name"] for index in inspector.get_indexes("prediction_history")
    }:
        with engine.begin() as connection:
            connection.execute(
                text(
                    "CREATE INDEX ix_prediction_history_user_id "
                    "ON prediction_history (user_id)"
                )
            )
    if "fk_prediction_history_user_id" not in {
        foreign_key["name"]
        for foreign_key in inspector.get_foreign_keys("prediction_history")
    }:
        with engine.begin() as connection:
            connection.execute(
                text(
                    "ALTER TABLE prediction_history "
                    "ADD CONSTRAINT fk_prediction_history_user_id "
                    "FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL"
                )
            )


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
