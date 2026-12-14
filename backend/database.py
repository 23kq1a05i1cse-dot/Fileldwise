import os

from dotenv import load_dotenv
from sqlalchemy import URL, create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

load_dotenv()


def _database_url() -> URL:
    required = ("MYSQL_USER", "MYSQL_PASSWORD", "MYSQL_HOST", "MYSQL_DATABASE")
    missing = [key for key in required if not os.getenv(key)]
    if missing:
        raise RuntimeError(
            "Missing MySQL configuration in .env: " + ", ".join(missing)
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


engine = create_engine(_database_url(), pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)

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
