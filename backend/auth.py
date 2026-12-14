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


def create_session_token(
    user_id: int,
    expires_at: int | None = None,
    session_version: int = 0,
) -> str:
    expiry = expires_at or int(time.time()) + SESSION_MAX_AGE
    payload = f"{user_id}.{expiry}.{session_version}".encode("ascii")
    encoded_payload = base64.urlsafe_b64encode(payload).rstrip(b"=")
    signature = hmac.new(
        _SESSION_SECRET.encode("utf-8"), encoded_payload, hashlib.sha256
    ).digest()
    encoded_signature = base64.urlsafe_b64encode(signature).rstrip(b"=")
    return f"{encoded_payload.decode('ascii')}.{encoded_signature.decode('ascii')}"


def session_claims_from_token(
    token: str | None, now: int | None = None
) -> tuple[int, int] | None:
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
        claims = payload.split(".")
        if len(claims) == 2:
            user_id, expiry = claims
            session_version = 0
        elif len(claims) == 3:
            user_id, expiry, version = claims
            session_version = int(version)
        else:
            return None
        parsed_user_id = int(user_id)
        current_time = int(time.time()) if now is None else now
        if (
            parsed_user_id < 1
            or session_version < 0
            or int(expiry) <= current_time
        ):
            return None
        return parsed_user_id, session_version
    except (ValueError, UnicodeDecodeError):
        return None


def user_id_from_session(token: str | None, now: int | None = None) -> int | None:
    claims = session_claims_from_token(token, now)
    return claims[0] if claims is not None else None


def get_current_user(
    request: Request, db: Session = Depends(get_db)
) -> User:
    claims = session_claims_from_token(request.cookies.get(SESSION_COOKIE))
    user = db.get(User, claims[0]) if claims is not None else None
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in to continue.")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="This account is inactive.")
    if claims[1] != user.session_version:
        raise HTTPException(status_code=401, detail="Session expired. Sign in again.")
    return user


def get_current_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != "ADMIN":
        raise HTTPException(status_code=403, detail="Admin access is required.")
    return user
