import base64
import hashlib
import hmac
import logging
import os
import secrets
import time

from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from .database import get_db
from .models import User

SESSION_COOKIE = "fieldwise_session"
SESSION_MAX_AGE = 60 * 60 * 24 * 14
_PASSWORD_ITERATIONS = 310_000
_SESSION_SECRET = os.getenv("FIELDWISE_AUTH_SECRET")

if not _SESSION_SECRET:
    logging.getLogger(__name__).warning(
        "FIELDWISE_AUTH_SECRET is unset; sessions will expire when the backend restarts."
    )
    _SESSION_SECRET = secrets.token_urlsafe(48)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, _PASSWORD_ITERATIONS
    )
    return f"pbkdf2_sha256${_PASSWORD_ITERATIONS}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algorithm, iterations, salt_hex, digest_hex = stored_hash.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        iteration_count = int(iterations)
        if iteration_count < 100_000 or iteration_count > 1_000_000:
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(digest_hex)
    except (ValueError, TypeError):
        return False

    actual = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, iteration_count
    )
    return hmac.compare_digest(actual, expected)


def create_session_token(user_id: int, expires_at: int | None = None) -> str:
    expiry = expires_at or int(time.time()) + SESSION_MAX_AGE
    payload = f"{user_id}.{expiry}".encode("ascii")
    encoded_payload = base64.urlsafe_b64encode(payload).rstrip(b"=")
    signature = hmac.new(
        _SESSION_SECRET.encode("utf-8"), encoded_payload, hashlib.sha256
    ).digest()
    encoded_signature = base64.urlsafe_b64encode(signature).rstrip(b"=")
    return f"{encoded_payload.decode('ascii')}.{encoded_signature.decode('ascii')}"


def user_id_from_session(token: str | None, now: int | None = None) -> int | None:
    if not token:
        return None
    try:
        encoded_payload, encoded_signature = token.split(".", 1)
        expected_signature = hmac.new(
            _SESSION_SECRET.encode("utf-8"),
            encoded_payload.encode("ascii"),
            hashlib.sha256,
        ).digest()
        signature = base64.urlsafe_b64decode(
            encoded_signature + "=" * (-len(encoded_signature) % 4)
        )
        if not hmac.compare_digest(signature, expected_signature):
            return None
        payload = base64.urlsafe_b64decode(
            encoded_payload + "=" * (-len(encoded_payload) % 4)
        ).decode("ascii")
        user_id, expiry = payload.split(".", 1)
        parsed_user_id = int(user_id)
        current_time = int(time.time()) if now is None else now
        if parsed_user_id < 1 or int(expiry) <= current_time:
            return None
        return parsed_user_id
    except (ValueError, UnicodeDecodeError):
        return None


def get_current_user(
    request: Request, db: Session = Depends(get_db)
) -> User:
    user_id = user_id_from_session(request.cookies.get(SESSION_COOKIE))
    user = db.get(User, user_id) if user_id is not None else None
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in to continue.")
    return user
