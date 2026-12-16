import hashlib
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sqlalchemy import create_engine, inspect
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from starlette.testclient import TestClient

from backend.auth import hash_password, user_id_from_session, verify_password
from backend.database import (
    Base,
    get_db,
    migrate_user_profiles,
    migrate_user_security_fields,
)
from backend.main import _secure_cookie, _session_cookie_samesite, app
from backend.models import PasswordResetToken, PredictionHistory, User, UserProfile


def registration_data(email, password, **overrides):
    return {
        "email": email,
        "password": password,
        "full_name": "Asha Farmer",
        "phone_number": "9876543210",
        "state": "Karnataka",
        "district": "Bengaluru Urban",
        **overrides,
    }


class AuthPrimitiveTests(unittest.TestCase):
    def test_session_cookie_is_secure_by_default_and_can_be_disabled_for_local_http(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertTrue(_secure_cookie())
            self.assertEqual(_session_cookie_samesite(), "none")
        with patch.dict(os.environ, {"COOKIE_SECURE": "false"}, clear=True):
            self.assertFalse(_secure_cookie())
            self.assertEqual(_session_cookie_samesite(), "lax")

    def test_password_hash_verifies_only_the_original_password(self):
        stored_hash = hash_password("a-longer-farmer-passphrase")

        self.assertTrue(verify_password("a-longer-farmer-passphrase", stored_hash))
        self.assertFalse(verify_password("different-passphrase", stored_hash))
        self.assertFalse(verify_password("anything", "invalid-hash"))

    def test_session_tokens_reject_tampering_and_expiration(self):
        from backend.auth import create_session_token

        token = create_session_token(12, expires_at=200)

        self.assertEqual(user_id_from_session(token, now=199), 12)
        self.assertIsNone(user_id_from_session(token, now=200))
        self.assertIsNone(user_id_from_session(f"{token}x", now=199))


class AuthRouteTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.session_factory = sessionmaker(bind=self.engine)

        def override_get_db():
            db = self.session_factory()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        self.client = TestClient(app, base_url="https://testserver")

    def tearDown(self):
        app.dependency_overrides.clear()
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def test_existing_user_profile_tables_gain_registration_location_columns(self):
        legacy_engine = create_engine("sqlite://")
        try:
            with legacy_engine.begin() as connection:
                connection.exec_driver_sql(
                    "CREATE TABLE user_profiles ("
                    "user_id INTEGER PRIMARY KEY, "
                    "full_name VARCHAR(120), "
                    "phone_number VARCHAR(32), "
                    "photo_filename VARCHAR(48), "
                    "updated_at DATETIME NOT NULL)"
                )
            with patch("backend.database.engine", legacy_engine):
                migrate_user_profiles()
            columns = {
                column["name"]
                for column in inspect(legacy_engine).get_columns("user_profiles")
            }
            self.assertIn("state", columns)
            self.assertIn("district", columns)
        finally:
            legacy_engine.dispose()

    def test_existing_users_migrate_to_user_without_being_promoted(self):
        legacy_engine = create_engine("sqlite://")
        try:
            with legacy_engine.begin() as connection:
                connection.exec_driver_sql(
                    "CREATE TABLE users ("
                    "id INTEGER PRIMARY KEY, "
                    "email VARCHAR(254) NOT NULL UNIQUE, "
                    "password_hash VARCHAR(255) NOT NULL, "
                    "created_at DATETIME NOT NULL)"
                )
                connection.exec_driver_sql(
                    "INSERT INTO users (id, email, password_hash, created_at) "
                    "VALUES (1, 'existing@example.com', 'legacy-hash', CURRENT_TIMESTAMP)"
                )
            with patch("backend.database.engine", legacy_engine):
                migrate_user_security_fields()
            with legacy_engine.connect() as connection:
                existing_user = connection.exec_driver_sql(
                    "SELECT role, is_active, session_version FROM users WHERE id = 1"
                ).one()
            self.assertEqual(existing_user.role, "USER")
            self.assertTrue(existing_user.is_active)
            self.assertEqual(existing_user.session_version, 0)
        finally:
            legacy_engine.dispose()

    def test_auth_endpoints_allow_credentialed_frontend_requests(self):
        for path in ("/docs", "/redoc", "/openapi.json"):
            self.assertEqual(self.client.get(path).status_code, 404)

        response = self.client.get(
            "/api/auth/me",
            headers={"Origin": "http://localhost:5174"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json())
        self.assertEqual(
            response.headers["access-control-allow-origin"],
            "http://localhost:5174",
        )
        self.assertEqual(response.headers["access-control-allow-credentials"], "true")

        preflight = self.client.options(
            "/api/auth/login",
            headers={
                "Origin": "http://localhost:5174",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type",
            },
        )
        self.assertEqual(preflight.status_code, 200)
        self.assertEqual(
            preflight.headers["access-control-allow-origin"],
            "http://localhost:5174",
        )

    def test_registration_and_logout_cookies_support_cross_site_production(self):
        with patch.dict(os.environ, {}, clear=True):
            response = self.client.post(
                "/api/auth/register",
                json=registration_data(
                    "secure-cookie@example.com", "a-longer-farmer-passphrase"
                ),
            )

        self.assertEqual(response.status_code, 201)
        set_cookie = response.headers["set-cookie"].lower()
        self.assertIn("httponly", set_cookie)
        self.assertIn("secure", set_cookie)
        self.assertIn("samesite=none", set_cookie)

        with patch.dict(os.environ, {}, clear=True):
            logout = self.client.post("/api/auth/logout")

        self.assertEqual(logout.status_code, 204)
        logout_cookie = logout.headers["set-cookie"].lower()
        self.assertIn("secure", logout_cookie)
        self.assertIn("samesite=none", logout_cookie)

    def test_local_http_registration_cookie_uses_lax_without_secure(self):
        with patch.dict(os.environ, {"COOKIE_SECURE": "false"}, clear=True):
            response = self.client.post(
                "/api/auth/register",
                json=registration_data(
                    "local-cookie@example.com", "a-longer-farmer-passphrase"
                ),
            )

        self.assertEqual(response.status_code, 201)
        set_cookie = response.headers["set-cookie"].lower()
        self.assertIn("httponly", set_cookie)
        self.assertIn("samesite=lax", set_cookie)
        self.assertNotIn("; secure", set_cookie)

    def test_registration_persists_profile_and_allows_login_but_rejects_duplicate_email(self):
        password = "a-longer-farmer-passphrase"
        registration = self.client.post(
            "/api/auth/register",
            json=registration_data(
                "  Asha@example.com ",
                password,
                full_name="  Asha   Farmer ",
                phone_number=" +91 98765 43210 ",
                state=" Karnataka ",
                district=" Bengaluru Urban ",
            ),
        )
        self.assertEqual(registration.status_code, 201)
        self.assertEqual(registration.json()["user"]["email"], "asha@example.com")
        self.assertEqual(self.client.get("/api/auth/me").json(), registration.json()["user"])

        profile = self.client.get("/api/profile")
        self.assertEqual(profile.status_code, 200)
        self.assertEqual(profile.json()["full_name"], "Asha Farmer")
        self.assertEqual(profile.json()["phone_number"], "+919876543210")
        self.assertEqual(profile.json()["state"], "Karnataka")
        self.assertEqual(profile.json()["district"], "Bengaluru Urban")
        self.assertEqual(profile.json()["role"], "USER")

        with self.session_factory() as db:
            user = db.query(User).filter_by(email="asha@example.com").one()
            stored_profile = db.get(UserProfile, user.id)
            self.assertNotEqual(user.password_hash, password)
            self.assertTrue(verify_password(password, user.password_hash))
            self.assertEqual(stored_profile.full_name, "Asha Farmer")
            self.assertEqual(stored_profile.phone_number, "+919876543210")
            self.assertEqual(stored_profile.state, "Karnataka")
            self.assertEqual(stored_profile.district, "Bengaluru Urban")

        duplicate = self.client.post(
            "/api/auth/register",
            json=registration_data("ASHA@example.com", "another-long-passphrase"),
        )
        self.assertEqual(duplicate.status_code, 409)

        self.client.post("/api/auth/logout")
        login = self.client.post(
            "/api/auth/login",
            json={"email": "asha@example.com", "password": password},
        )
        self.assertEqual(login.status_code, 200)

    def test_registration_rejects_missing_or_invalid_fields_and_self_assigned_role(self):
        incomplete = self.client.post(
            "/api/auth/register",
            json={"email": "incomplete@example.com", "password": "a-longer-farmer-passphrase"},
        )
        self.assertEqual(incomplete.status_code, 422)

        invalid_phone = self.client.post(
            "/api/auth/register",
            json=registration_data("invalid-phone@example.com", "a-longer-farmer-passphrase", phone_number="12345"),
        )
        self.assertEqual(invalid_phone.status_code, 422)

        weak_password = self.client.post(
            "/api/auth/register",
            json=registration_data("weak-password@example.com", "short"),
        )
        self.assertEqual(weak_password.status_code, 422)

        privileged_role = self.client.post(
            "/api/auth/register",
            json=registration_data("role@example.com", "a-longer-farmer-passphrase", role="Admin"),
        )
        self.assertEqual(privileged_role.status_code, 422)

    def test_only_admins_can_create_accounts_and_manage_roles(self):
        admin_registration = self.client.post(
            "/api/auth/register",
            json=registration_data("bootstrap@example.com", "bootstrap-passphrase"),
        )
        self.assertEqual(admin_registration.status_code, 201)
        with self.session_factory() as db:
            bootstrap_user = db.get(User, admin_registration.json()["user"]["id"])
            bootstrap_user.role = "ADMIN"
            db.commit()

        self.assertEqual(self.client.get("/api/auth/me").json()["role"], "ADMIN")

        anonymous = TestClient(app, base_url="https://testserver")
        self.assertEqual(anonymous.get("/api/admin/users").status_code, 401)

        ordinary_user = TestClient(app, base_url="https://testserver")
        user_registration = ordinary_user.post(
            "/api/auth/register",
            json=registration_data("ordinary@example.com", "ordinary-passphrase"),
        )
        self.assertEqual(user_registration.json()["user"]["role"], "USER")
        self.assertEqual(ordinary_user.get("/api/admin/users").status_code, 403)
        self.assertEqual(ordinary_user.get("/api/admin/summary").status_code, 403)

        created_user = self.client.post(
            "/api/admin/users",
            json=registration_data("created-user@example.com", "new-user-passphrase", role="USER"),
        )
        self.assertEqual(created_user.status_code, 201)
        self.assertEqual(created_user.json()["role"], "USER")

        created_admin = self.client.post(
            "/api/admin/users",
            json=registration_data("created-admin@example.com", "new-admin-passphrase", role="ADMIN"),
        )
        self.assertEqual(created_admin.status_code, 201)
        self.assertEqual(created_admin.json()["role"], "ADMIN")

        changed_role = self.client.patch(
            f"/api/admin/users/{created_user.json()['id']}",
            json={"role": "ADMIN"},
        )
        self.assertEqual(changed_role.status_code, 200)
        self.assertEqual(changed_role.json()["role"], "ADMIN")

        summary = self.client.get("/api/admin/summary")
        self.assertEqual(summary.status_code, 200)
        self.assertEqual(summary.json()["total_users"], 4)
        self.assertEqual(summary.json()["total_admins"], 3)

        # A normal user cannot assign a privileged role through public registration.
        attempted_admin = ordinary_user.post(
            "/api/auth/register",
            json=registration_data(
                "public-admin@example.com",
                "public-admin-passphrase",
                role="ADMIN",
            ),
        )
        self.assertEqual(attempted_admin.status_code, 422)

        ordinary_user_id = user_registration.json()["user"]["id"]
        promoted_user = self.client.patch(
            f"/api/admin/users/{ordinary_user_id}",
            json={"role": "ADMIN"},
        )
        self.assertEqual(promoted_user.status_code, 200)
        self.assertEqual(promoted_user.json()["role"], "ADMIN")
        self.assertEqual(ordinary_user.get("/api/profile").status_code, 401)

    def test_admin_analytics_uses_database_activity_and_requires_admin(self):
        registration = self.client.post(
            "/api/auth/register",
            json=registration_data("analytics-admin@example.com", "analytics-admin-passphrase"),
        )
        self.assertEqual(registration.status_code, 201)
        admin_id = registration.json()["user"]["id"]
        with self.session_factory() as db:
            admin = db.get(User, admin_id)
            admin.role = "ADMIN"
            db.commit()
        self.client.post("/api/auth/logout")
        admin_login = self.client.post(
            "/api/auth/login",
            json={
                "email": "analytics-admin@example.com",
                "password": "analytics-admin-passphrase",
            },
        )
        self.assertEqual(admin_login.status_code, 200)
        self.assertEqual(admin_login.json()["user"]["role"], "ADMIN")

        created_user = self.client.post(
            "/api/admin/users",
            json=registration_data("analytics-user@example.com", "analytics-user-passphrase"),
        )
        self.assertEqual(created_user.status_code, 201)
        user_id = created_user.json()["id"]
        with self.session_factory() as db:
            db.add_all(
                [
                    PredictionHistory(
                        user_id=user_id,
                        nitrogen=90,
                        phosphorus=42,
                        potassium=43,
                        temperature=25,
                        humidity=60,
                        ph=6.5,
                        rainfall=100,
                        recommended_crop="rice",
                        confidence=0.8,
                    ),
                    PredictionHistory(
                        user_id=user_id,
                        nitrogen=80,
                        phosphorus=35,
                        potassium=40,
                        temperature=24,
                        humidity=55,
                        ph=6.2,
                        rainfall=90,
                        recommended_crop="rice",
                        confidence=0.75,
                    ),
                ]
            )
            db.commit()

        response = self.client.get("/api/admin/analytics")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["total_users"], 2)
        self.assertEqual(data["active_users"], 2)
        self.assertEqual(data["total_admins"], 1)
        self.assertEqual(data["total_predictions"], 2)
        self.assertEqual(len(data["monthly_activity"]), 12)
        self.assertEqual(
            sum(item["user_registrations"] for item in data["monthly_activity"]),
            2,
        )
        self.assertEqual(
            sum(item["predictions"] for item in data["monthly_activity"]),
            2,
        )
        self.assertEqual(data["top_crops"], [{"crop": "rice", "count": 2}])
        self.assertEqual(data["database_status"], "connected")
        self.assertIn("analytics-user@example.com", [
            account["email"] for account in data["recent_accounts"]
        ])

        ordinary_user = TestClient(app, base_url="https://testserver")
        ordinary_user.post(
            "/api/auth/register",
            json=registration_data("analytics-ordinary@example.com", "analytics-user-passphrase"),
        )
        self.assertEqual(ordinary_user.get("/api/admin/analytics").status_code, 403)

    def test_public_analytics_returns_only_aggregate_prediction_data(self):
        with self.session_factory() as db:
            db.add_all(
                [
                    PredictionHistory(
                        nitrogen=90,
                        phosphorus=42,
                        potassium=43,
                        temperature=25,
                        humidity=60,
                        ph=6.5,
                        rainfall=100,
                        recommended_crop="rice",
                        confidence=0.8,
                    ),
                    PredictionHistory(
                        nitrogen=80,
                        phosphorus=35,
                        potassium=40,
                        temperature=24,
                        humidity=55,
                        ph=6.2,
                        rainfall=90,
                        recommended_crop="rice",
                        confidence=0.75,
                    ),
                    PredictionHistory(
                        nitrogen=75,
                        phosphorus=30,
                        potassium=35,
                        temperature=23,
                        humidity=50,
                        ph=6.0,
                        rainfall=80,
                        recommended_crop="maize",
                        confidence=0.7,
                    ),
                ]
            )
            db.commit()

        response = self.client.get("/api/public/analytics")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                "total_predictions": 3,
                "top_crops": [
                    {"crop": "rice", "count": 2},
                    {"crop": "maize", "count": 1},
                ],
            },
        )

    def test_admin_can_deactivate_accounts_but_cannot_lock_out_last_admin(self):
        self.client.post(
            "/api/auth/register",
            json=registration_data("first-admin@example.com", "first-admin-passphrase"),
        )
        with self.session_factory() as db:
            first_admin = db.query(User).filter_by(email="first-admin@example.com").one()
            first_admin.role = "ADMIN"
            first_admin_id = first_admin.id
            db.commit()

        target = TestClient(app, base_url="https://testserver")
        target_registration = target.post(
            "/api/auth/register",
            json=registration_data("target@example.com", "target-user-passphrase"),
        )
        target_id = target_registration.json()["user"]["id"]

        deactivate_last_admin = self.client.patch(
            f"/api/admin/users/{first_admin_id}",
            json={"is_active": False},
        )
        self.assertEqual(deactivate_last_admin.status_code, 409)

        deactivated = self.client.patch(
            f"/api/admin/users/{target_id}",
            json={"is_active": False},
        )
        self.assertEqual(deactivated.status_code, 200)
        self.assertFalse(deactivated.json()["is_active"])
        self.assertEqual(target.get("/api/profile").status_code, 403)
        self.assertIsNone(target.get("/api/auth/me").json())
        self.assertEqual(
            target.post(
                "/api/auth/login",
                json={
                    "email": "target@example.com",
                    "password": "target-user-passphrase",
                },
            ).status_code,
            403,
        )

        self_restriction = self.client.patch(
            f"/api/admin/users/{first_admin_id}",
            json={"role": "USER"},
        )
        self.assertEqual(self_restriction.status_code, 409)

    def test_admin_password_reset_is_single_use_hashed_and_revokes_sessions(self):
        admin_registration = self.client.post(
            "/api/auth/register",
            json=registration_data("reset-admin@example.com", "reset-admin-passphrase"),
        )
        with self.session_factory() as db:
            admin = db.get(User, admin_registration.json()["user"]["id"])
            admin.role = "ADMIN"
            db.commit()

        target = TestClient(app, base_url="https://testserver")
        registered = target.post(
            "/api/auth/register",
            json=registration_data("reset-target@example.com", "original-passphrase"),
        )
        target_id = registered.json()["user"]["id"]

        denied = target.post(f"/api/admin/users/{target_id}/password-reset")
        self.assertEqual(denied.status_code, 403)

        initiated = self.client.post(
            f"/api/admin/users/{target_id}/password-reset"
        )
        self.assertEqual(initiated.status_code, 201)
        token = initiated.json()["token"]
        self.assertTrue(initiated.json()["expires_at"].endswith("Z"))
        with self.session_factory() as db:
            reset = db.query(PasswordResetToken).one()
            self.assertNotEqual(reset.token_hash, token)
            self.assertEqual(
                reset.token_hash,
                hashlib.sha256(token.encode("utf-8")).hexdigest(),
            )

        changed = target.post(
            "/api/auth/password-reset",
            json={"token": token, "new_password": "updated-passphrase"},
        )
        self.assertEqual(changed.status_code, 204)
        self.assertEqual(target.get("/api/profile").status_code, 401)
        self.assertEqual(
            target.post(
                "/api/auth/login",
                json={
                    "email": "reset-target@example.com",
                    "password": "updated-passphrase",
                },
            ).status_code,
            200,
        )
        reused = target.post(
            "/api/auth/password-reset",
            json={"token": token, "new_password": "another-passphrase"},
        )
        self.assertEqual(reused.status_code, 400)

    def test_voice_agent_refuses_internal_implementation_questions(self):
        response = self.client.post(
            "/api/gemini/agent",
            json={"message": "Which algorithm does Fieldwise use?"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["action"], "answer_only")
        self.assertIn("can't provide confidential", response.json()["answer"])
        self.assertNotIn("algorithm", response.json()["answer"].lower())

    def test_registration_login_and_private_history_are_user_scoped(self):
        unauthenticated = self.client.get("/api/history")
        self.assertEqual(unauthenticated.status_code, 401)

        with patch.dict(os.environ, {"COOKIE_SECURE": "true"}):
            first = self.client.post(
                "/api/auth/register",
                json=registration_data(
                    "  farmer@example.com ", "a-longer-farmer-passphrase"
                ),
            )
        self.assertEqual(first.status_code, 201)
        self.assertEqual(first.json()["user"]["email"], "farmer@example.com")
        self.assertIn("httponly", first.headers["set-cookie"].lower())
        self.assertIn("secure", first.headers["set-cookie"].lower())
        first_user_id = first.json()["user"]["id"]

        with self.session_factory() as db:
            db.add(
                PredictionHistory(
                    user_id=first_user_id,
                    nitrogen=90,
                    phosphorus=42,
                    potassium=43,
                    temperature=20.8,
                    humidity=82,
                    ph=6.5,
                    rainfall=202.9,
                    recommended_crop="rice",
                    confidence=0.8,
                )
            )
            db.commit()

        first_history = self.client.get("/api/history")
        self.assertEqual(first_history.status_code, 200)
        self.assertEqual(first_history.json()["total"], 1)

        self.client.post("/api/auth/logout")
        second = self.client.post(
            "/api/auth/register",
            json=registration_data("second@example.com", "another-long-passphrase"),
        )
        self.assertEqual(second.status_code, 201)
        self.assertEqual(self.client.get("/api/history").json()["total"], 0)

        self.client.post(
            "/api/auth/logout",
            headers={"Origin": "http://localhost:5173"},
        )
        login = self.client.post(
            "/api/auth/login",
            json={"email": "farmer@example.com", "password": "a-longer-farmer-passphrase"},
        )
        self.assertEqual(login.status_code, 200)
        self.assertEqual(self.client.get("/api/history").json()["total"], 1)

        with self.session_factory() as db:
            second_user = db.query(User).filter_by(email="second@example.com").one()
            self.assertNotEqual(second_user.id, first_user_id)

    def test_profile_requires_an_authenticated_session(self):
        self.assertEqual(self.client.get("/api/profile").status_code, 401)
        self.assertEqual(self.client.patch("/api/profile", json={"full_name": "A"}).status_code, 401)
        self.assertEqual(
            self.client.post(
                "/api/profile/password",
                json={"current_password": "old-password", "new_password": "new-password-123"},
            ).status_code,
            401,
        )

    def test_report_upload_rejects_oversize_before_gemini_extraction(self):
        registration = self.client.post(
            "/api/auth/register",
            json=registration_data(
                "report-size@example.com", "a-longer-farmer-passphrase"
            ),
        )
        self.assertEqual(registration.status_code, 201)

        with patch("backend.main.MAX_IMAGE_BYTES", 4), patch(
            "backend.main.gemini_rate_limiter.allow", return_value=True
        ), patch("backend.main.extract_report") as extraction:
            response = self.client.post(
                "/api/gemini/report",
                files={"file": ("report.jpg", b"12345", "image/jpeg")},
            )

        self.assertEqual(response.status_code, 413)
        extraction.assert_not_called()

    def test_profile_updates_only_allowed_fields_and_activity_is_user_scoped(self):
        first = self.client.post(
            "/api/auth/register",
            json=registration_data(
                "profile@example.com", "a-longer-farmer-passphrase"
            ),
        )
        self.assertEqual(first.status_code, 201)
        first_user_id = first.json()["user"]["id"]

        with self.session_factory() as db:
            db.add(
                PredictionHistory(
                    user_id=first_user_id,
                    nitrogen=90,
                    phosphorus=42,
                    potassium=43,
                    temperature=20.8,
                    humidity=82,
                    ph=6.5,
                    rainfall=202.9,
                    recommended_crop="rice",
                    confidence=0.8,
                )
            )
            db.commit()

        before = self.client.get("/api/profile").json()
        self.assertEqual(before["email"], "profile@example.com")
        self.assertEqual(before["status"], "active")
        self.assertEqual(before["role"], "USER")
        self.assertEqual(before["full_name"], "Asha Farmer")
        self.assertEqual(before["phone_number"], "+919876543210")
        self.assertEqual(before["state"], "Karnataka")
        self.assertEqual(before["district"], "Bengaluru Urban")
        self.assertNotIn("password_hash", before)
        self.assertTrue(any("rice" in item["label"].lower() for item in before["activity"]))

        updated = self.client.patch(
            "/api/profile",
            json={"full_name": "  Asha Farmer  ", "phone_number": " +91 98765 43210 "},
        )
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json()["full_name"], "Asha Farmer")
        self.assertEqual(updated.json()["phone_number"], "+91 98765 43210")
        self.assertEqual(updated.json()["email"], "profile@example.com")
        self.assertEqual(
            self.client.patch(
                "/api/profile",
                json={"full_name": "Changed", "role": "Admin"},
            ).status_code,
            422,
        )

        second_client = TestClient(app, base_url="https://testserver")
        second = second_client.post(
            "/api/auth/register",
            json=registration_data(
                "another-profile@example.com", "another-long-passphrase"
            ),
        )
        self.assertEqual(second.status_code, 201)
        second_profile = second_client.get("/api/profile").json()
        self.assertEqual(second_profile["email"], "another-profile@example.com")
        self.assertEqual(second_profile["full_name"], "Asha Farmer")
        self.assertFalse(any("rice" in item["label"].lower() for item in second_profile["activity"]))

    def test_password_change_requires_current_password_and_stores_only_a_hash(self):
        self.client.post(
            "/api/auth/register",
            json=registration_data(
                "password-profile@example.com", "a-longer-farmer-passphrase"
            ),
        )
        rejected = self.client.post(
            "/api/profile/password",
            json={"current_password": "wrong-current-password", "new_password": "a-new-farmer-passphrase"},
        )
        self.assertEqual(rejected.status_code, 400)

        changed = self.client.post(
            "/api/profile/password",
            json={"current_password": "a-longer-farmer-passphrase", "new_password": "a-new-farmer-passphrase"},
        )
        self.assertEqual(changed.status_code, 204)
        with self.session_factory() as db:
            user = db.query(User).filter_by(email="password-profile@example.com").one()
            self.assertTrue(verify_password("a-new-farmer-passphrase", user.password_hash))
            self.assertNotEqual(user.password_hash, "a-new-farmer-passphrase")

    def test_email_change_requires_password_and_updates_the_sign_in_email(self):
        self.client.post(
            "/api/auth/register",
            json=registration_data(
                "old-email@example.com", "a-longer-farmer-passphrase"
            ),
        )
        self.client.post(
            "/api/auth/register",
            json=registration_data("taken-email@example.com", "another-long-passphrase"),
        )
        self.client.post("/api/auth/logout")
        self.client.post(
            "/api/auth/login",
            json={"email": "old-email@example.com", "password": "a-longer-farmer-passphrase"},
        )

        rejected = self.client.patch(
            "/api/profile",
            json={"email": "new-email@example.com", "current_password": "wrong-current-password"},
        )
        self.assertEqual(rejected.status_code, 400)
        changed = self.client.patch(
            "/api/profile",
            json={"email": " NEW-EMAIL@example.com ", "current_password": "a-longer-farmer-passphrase"},
        )
        self.assertEqual(changed.status_code, 200)
        self.assertEqual(changed.json()["email"], "new-email@example.com")
        conflict = self.client.patch(
            "/api/profile",
            json={"email": "taken-email@example.com", "current_password": "a-longer-farmer-passphrase"},
        )
        self.assertEqual(conflict.status_code, 409)

        old_login = self.client.post(
            "/api/auth/login",
            json={"email": "old-email@example.com", "password": "a-longer-farmer-passphrase"},
        )
        new_login = self.client.post(
            "/api/auth/login",
            json={"email": "new-email@example.com", "password": "a-longer-farmer-passphrase"},
        )
        self.assertEqual(old_login.status_code, 401)
        self.assertEqual(new_login.status_code, 200)

    def test_profile_photo_is_validated_private_and_served_from_generated_storage(self):
        self.client.post(
            "/api/auth/register",
            json=registration_data(
                "photo-profile@example.com", "a-longer-farmer-passphrase"
            ),
        )
        with tempfile.TemporaryDirectory() as upload_dir:
            with patch("backend.main.PROFILE_PHOTO_DIR", Path(upload_dir)):
                photo_bytes = b"\x89PNG\r\n\x1a\nprofile-image"
                uploaded = self.client.post(
                    "/api/profile/photo",
                    files={"photo": ("avatar.png", photo_bytes, "image/png")},
                )
                self.assertEqual(uploaded.status_code, 200)
                self.assertEqual(uploaded.json()["photo_url"], "/profile/photo")
                stored_photo = self.client.get("/api/profile/photo")
                self.assertEqual(stored_photo.status_code, 200)
                self.assertEqual(stored_photo.content, photo_bytes)
                self.assertEqual(stored_photo.headers["cache-control"], "private, no-store")
                self.assertEqual(len(list(Path(upload_dir).iterdir())), 1)

                other_client = TestClient(app, base_url="https://testserver")
                other_client.post(
                    "/api/auth/register",
                    json=registration_data(
                        "other-photo@example.com", "another-long-passphrase"
                    ),
                )
                self.assertEqual(other_client.get("/api/profile/photo").status_code, 404)

                invalid = self.client.post(
                    "/api/profile/photo",
                    files={"photo": ("avatar.svg", b"<svg></svg>", "image/svg+xml")},
                )
                self.assertEqual(invalid.status_code, 415)
                self.assertEqual(len(list(Path(upload_dir).iterdir())), 1)

        self.client.post("/api/auth/logout")
        self.assertEqual(self.client.get("/api/profile/photo").status_code, 401)

    def test_health_reports_database_readiness(self):
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})

    def test_health_returns_unavailable_when_database_query_fails(self):
        original_override = app.dependency_overrides[get_db]

        class UnavailableSession:
            def execute(self, _statement):
                raise SQLAlchemyError("database unavailable")

        def unavailable_db():
            yield UnavailableSession()

        app.dependency_overrides[get_db] = unavailable_db
        try:
            response = self.client.get("/api/health")
        finally:
            app.dependency_overrides[get_db] = original_override

        self.assertEqual(response.status_code, 503)


if __name__ == "__main__":
    unittest.main()
