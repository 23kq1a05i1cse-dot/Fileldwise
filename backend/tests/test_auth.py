import unittest
import os
import tempfile
from pathlib import Path
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from starlette.testclient import TestClient

from backend.auth import hash_password, user_id_from_session, verify_password
from backend.database import Base, get_db
from backend.main import _secure_cookie, app
from backend.models import PredictionHistory, User, UserProfile


class AuthPrimitiveTests(unittest.TestCase):
    def test_session_cookie_is_secure_by_default_and_can_be_disabled_for_local_http(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertTrue(_secure_cookie())
        with patch.dict(os.environ, {"COOKIE_SECURE": "false"}, clear=True):
            self.assertFalse(_secure_cookie())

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

    def test_auth_endpoints_allow_credentialed_frontend_requests(self):
        for path in ("/docs", "/redoc", "/openapi.json"):
            self.assertEqual(self.client.get(path).status_code, 404)

        response = self.client.get(
            "/api/auth/me",
            headers={"Origin": "http://localhost:5174"},
        )
        self.assertEqual(response.status_code, 401)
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

    def test_registration_cookie_is_secure_by_default(self):
        with patch.dict(os.environ, {}, clear=True):
            response = self.client.post(
                "/api/auth/register",
                json={
                    "email": "secure-cookie@example.com",
                    "password": "a-longer-farmer-passphrase",
                },
            )

        self.assertEqual(response.status_code, 201)
        self.assertIn("secure", response.headers["set-cookie"].lower())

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
                json={"email": "  farmer@example.com ", "password": "a-longer-farmer-passphrase"},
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
            json={"email": "second@example.com", "password": "another-long-passphrase"},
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
            json={"email": "report-size@example.com", "password": "a-longer-farmer-passphrase"},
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
            json={"email": "profile@example.com", "password": "a-longer-farmer-passphrase"},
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
        self.assertIsNone(before["role"])
        self.assertIsNone(before["full_name"])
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
            json={"email": "another-profile@example.com", "password": "another-long-passphrase"},
        )
        self.assertEqual(second.status_code, 201)
        second_profile = second_client.get("/api/profile").json()
        self.assertEqual(second_profile["email"], "another-profile@example.com")
        self.assertIsNone(second_profile["full_name"])
        self.assertFalse(any("rice" in item["label"].lower() for item in second_profile["activity"]))

    def test_password_change_requires_current_password_and_stores_only_a_hash(self):
        self.client.post(
            "/api/auth/register",
            json={"email": "password-profile@example.com", "password": "a-longer-farmer-passphrase"},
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
            json={"email": "old-email@example.com", "password": "a-longer-farmer-passphrase"},
        )
        self.client.post(
            "/api/auth/register",
            json={"email": "taken-email@example.com", "password": "another-long-passphrase"},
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
            json={"email": "photo-profile@example.com", "password": "a-longer-farmer-passphrase"},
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
                    json={"email": "other-photo@example.com", "password": "another-long-passphrase"},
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


if __name__ == "__main__":
    unittest.main()
