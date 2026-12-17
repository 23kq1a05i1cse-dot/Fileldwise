from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import logging
import os
import re
import secrets
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import (
    Depends,
    FastAPI,
    File,
    HTTPException,
    Path as ApiPath,
    Query,
    Request,
    Response,
    UploadFile,
    WebSocket,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from sqlalchemy import extract, func, or_, select, text, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from .analytics import aggregate_time_analytics
from .auth import (
    SESSION_COOKIE,
    SESSION_MAX_AGE,
    create_session_token,
    get_current_admin,
    get_current_user,
    hash_password,
    session_claims_from_token,
    verify_password,
)
from .chat import (
    chat_endpoint,
    detect_language,
    internal_details_refusal,
    requests_internal_details,
)
from .gemini import (
    MAX_IMAGE_BYTES,
    extract_report,
    gemini_rate_limiter,
    interpret_agent,
)
from .database import (
    Base,
    engine,
    get_db,
    migrate_prediction_history,
    migrate_user_security_fields,
    migrate_user_profiles,
    verify_database_connection,
)
from .models import PasswordResetToken, PredictionHistory, User, UserProfile
from .photo_storage import (
    ProfilePhotoStorageError,
    delete_profile_photo,
    load_profile_photo,
    store_profile_photo,
    validate_profile_photo_storage,
)
from .schemas import (
    AdminCreateUserRequest,
    AdminAnalyticsResponse,
    AdminMonthlyActivity,
    AdminRecentAccount,
    AdminTopCrop,
    AdminPasswordResetResponse,
    AdminSummaryResponse,
    AdminUserListResponse,
    AdminUserResponse,
    AdminUserUpdate,
    AuthResponse,
    ChatRequest,
    ChatResponse,
    GeminiReportResponse,
    GeminiAgentRequest,
    GeminiAgentResponse,
    DashboardResponse,
    HistoryItem,
    HistoryResponse,
    LandAreaUpdate,
    LoginRequest,
    LocationDetails,
    LocationOption,
    PasswordChangeRequest,
    PasswordResetRequest,
    PredictionRequest,
    PredictionResponse,
    ProfileActivity,
    ProfileResponse,
    ProfileUpdate,
    PublicAnalyticsResponse,
    PublicCropCount,
    RegisterRequest,
    SarvamSpeechRequest,
    SeasonResponse,
    SoilHealthResponse,
    TimeAnalyticsResponse,
    UserResponse,
    UserRole,
    WeatherResponse,
)
from .seasons import detect_season
from .services import get_model, predict_crop
from .speech import (
    close_sarvam_speech_stream,
    proxy_sarvam_realtime,
    speech_rate_limiter,
    stream_sarvam_speech,
)
from .soil_health import analyze_soil_health
from .weather import get_weather, reverse_geocode, search_locations

logger = logging.getLogger(__name__)
PROFILE_PHOTO_DIR = Path(
    os.getenv(
        "FIELDWISE_PROFILE_PHOTO_DIR",
        str(Path(__file__).parent / "uploads" / "profile-photos"),
    )
).resolve()
MAX_PROFILE_PHOTO_BYTES = 5 * 1024 * 1024
_PROFILE_PHOTO_FILES = re.compile(r"^[a-f0-9]{32}\.(?:jpg|png|webp)$")
PASSWORD_RESET_TTL_SECONDS = 30 * 60

@asynccontextmanager
async def lifespan(_: FastAPI):
    validate_profile_photo_storage()
    verify_database_connection()
    get_model()
    Base.metadata.create_all(bind=engine)
    migrate_user_security_fields()
    migrate_user_profiles()
    migrate_prediction_history()
    yield


app = FastAPI(
    title="Agricultural Crop Recommendation API",
    description=(
        "Provides crop recommendations from measured field inputs. "
        "Season and yield suitability are not guaranteed."
    ),
    version="1.0.0",
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)

cors_origins = [
    origin.strip()
    for origin in os.getenv(
        "FIELDWISE_CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,"
        "http://localhost:5174,http://127.0.0.1:5174",
    ).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH"],
    allow_headers=["Content-Type"],
)


def _secure_cookie() -> bool:
    return os.getenv("COOKIE_SECURE", "true").lower() == "true"


def _session_cookie_samesite() -> str:
    return "none" if _secure_cookie() else "lax"


def _set_session_cookie(
    response: Response,
    user_id: int,
    session_version: int = 0,
) -> None:
    response.set_cookie(
        key=SESSION_COOKIE,
        value=create_session_token(user_id, session_version=session_version),
        max_age=SESSION_MAX_AGE,
        httponly=True,
        secure=_secure_cookie(),
        samesite=_session_cookie_samesite(),
        path="/",
    )


_dummy_password_hash = hash_password("invalid-login-timing-sentinel")


@app.post("/api/auth/register", response_model=AuthResponse, status_code=201)
def register(request: RegisterRequest, response: Response, db: Session = Depends(get_db)):
    user = User(
        email=request.email,
        password_hash=hash_password(request.password),
        role="USER",
    )
    db.add(user)
    try:
        db.flush()
        db.add(
            UserProfile(
                user_id=user.id,
                full_name=request.full_name,
                phone_number=request.phone_number,
                state=request.state,
                district=request.district,
            )
        )
        db.commit()
        db.refresh(user)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="An account with this email already exists."
        ) from exc
    _set_session_cookie(response, user.id, user.session_version)
    return AuthResponse(
        user=UserResponse(
            id=user.id,
            email=user.email,
            role=user.role,
            is_active=user.is_active,
        )
    )


@app.post("/api/auth/login", response_model=AuthResponse)
def login(request: LoginRequest, response: Response, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == request.email))
    password_matches = verify_password(
        request.password, user.password_hash if user else _dummy_password_hash
    )
    if user is None or not password_matches:
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="This account is inactive.")
    _set_session_cookie(response, user.id, user.session_version)
    return AuthResponse(
        user=UserResponse(
            id=user.id,
            email=user.email,
            role=user.role,
            is_active=user.is_active,
        )
    )


@app.get("/api/auth/me", response_model=UserResponse | None)
def current_session(
    request: Request,
    db: Session = Depends(get_db),
):
    claims = session_claims_from_token(request.cookies.get(SESSION_COOKIE))
    user = db.get(User, claims[0]) if claims is not None else None
    if (
        user is None
        or not user.is_active
        or claims[1] != user.session_version
    ):
        return None
    return UserResponse(
        id=user.id,
        email=user.email,
        role=user.role,
        is_active=user.is_active,
    )


@app.post("/api/auth/logout", status_code=204)
def logout(response: Response):
    response.delete_cookie(
        key=SESSION_COOKIE,
        httponly=True,
        secure=_secure_cookie(),
        samesite=_session_cookie_samesite(),
        path="/",
    )


def _admin_user_response(
    user: User, profile: UserProfile | None
) -> AdminUserResponse:
    return AdminUserResponse(
        id=user.id,
        email=user.email,
        full_name=profile.full_name if profile else None,
        phone_number=profile.phone_number if profile else None,
        state=profile.state if profile else None,
        district=profile.district if profile else None,
        role=user.role,
        is_active=user.is_active,
        created_at=user.created_at,
    )


@app.get("/api/public/analytics", response_model=PublicAnalyticsResponse)
def get_public_analytics(db: Session = Depends(get_db)):
    total_predictions = db.scalar(
        select(func.count(PredictionHistory.id))
    ) or 0
    top_crops = db.execute(
        select(
            PredictionHistory.recommended_crop,
            func.count(PredictionHistory.id),
        )
        .group_by(PredictionHistory.recommended_crop)
        .order_by(
            func.count(PredictionHistory.id).desc(),
            PredictionHistory.recommended_crop.asc(),
        )
        .limit(5)
    ).all()
    return PublicAnalyticsResponse(
        total_predictions=total_predictions,
        top_crops=[
            PublicCropCount(crop=crop, count=int(count))
            for crop, count in top_crops
        ],
    )


@app.get("/api/admin/summary", response_model=AdminSummaryResponse)
def get_admin_summary(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    return AdminSummaryResponse(**_admin_summary_values(db))


def _admin_summary_values(db: Session) -> dict[str, int]:
    return {
        "total_users": db.scalar(select(func.count(User.id))) or 0,
        "active_users": db.scalar(
            select(func.count(User.id)).where(User.is_active.is_(True))
        )
        or 0,
        "total_admins": db.scalar(
            select(func.count(User.id)).where(User.role == "ADMIN")
        )
        or 0,
        "total_predictions": db.scalar(
            select(func.count(PredictionHistory.id))
        )
        or 0,
    }


@app.get("/api/admin/analytics", response_model=AdminAnalyticsResponse)
def get_admin_analytics(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    today = datetime.now(timezone.utc).date()
    current_month_index = today.year * 12 + today.month - 1
    month_starts = [
        date(index // 12, index % 12 + 1, 1)
        for index in range(current_month_index - 11, current_month_index + 1)
    ]
    next_month_index = current_month_index + 1
    range_start = datetime.combine(month_starts[0], datetime.min.time())
    range_end = datetime(
        next_month_index // 12,
        next_month_index % 12 + 1,
        1,
    )

    def counts_by_month(timestamp_column):
        year_column = extract("year", timestamp_column)
        month_column = extract("month", timestamp_column)
        rows = db.execute(
            select(year_column, month_column, func.count())
            .where(timestamp_column >= range_start, timestamp_column < range_end)
            .group_by(year_column, month_column)
        ).all()
        return {
            f"{int(year):04d}-{int(month):02d}": int(count)
            for year, month, count in rows
        }

    user_counts = counts_by_month(User.created_at)
    prediction_counts = counts_by_month(PredictionHistory.predicted_at)
    monthly_activity = [
        AdminMonthlyActivity(
            month=month_start.strftime("%Y-%m"),
            user_registrations=user_counts.get(month_start.strftime("%Y-%m"), 0),
            predictions=prediction_counts.get(month_start.strftime("%Y-%m"), 0),
        )
        for month_start in month_starts
    ]
    top_crop_rows = db.execute(
        select(
            PredictionHistory.recommended_crop,
            func.count(PredictionHistory.id),
        )
        .group_by(PredictionHistory.recommended_crop)
        .order_by(
            func.count(PredictionHistory.id).desc(),
            PredictionHistory.recommended_crop.asc(),
        )
        .limit(5)
    ).all()
    recent_account_rows = db.execute(
        select(User, UserProfile)
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
        .order_by(User.created_at.desc(), User.id.desc())
        .limit(6)
    ).all()

    return AdminAnalyticsResponse(
        **_admin_summary_values(db),
        monthly_activity=monthly_activity,
        top_crops=[
            AdminTopCrop(crop=crop, count=int(count))
            for crop, count in top_crop_rows
        ],
        recent_accounts=[
            AdminRecentAccount(
                id=user.id,
                email=user.email,
                full_name=profile.full_name if profile else None,
                role=user.role,
                is_active=user.is_active,
                created_at=user.created_at,
            )
            for user, profile in recent_account_rows
        ],
        database_status="connected",
    )


@app.get("/api/admin/users", response_model=AdminUserListResponse)
def list_admin_users(
    role: UserRole | None = None,
    q: str | None = Query(default=None, max_length=100),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    filters = []
    if role is not None:
        filters.append(User.role == role)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        filters.append(
            or_(
                User.email.ilike(pattern),
                UserProfile.full_name.ilike(pattern),
            )
        )

    total = db.scalar(
        select(func.count(User.id))
        .select_from(User)
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
        .where(*filters)
    ) or 0
    records = db.execute(
        select(User, UserProfile)
        .outerjoin(UserProfile, UserProfile.user_id == User.id)
        .where(*filters)
        .order_by(User.created_at.desc(), User.id.desc())
        .limit(limit)
        .offset(offset)
    ).all()
    return AdminUserListResponse(
        users=[_admin_user_response(user, profile) for user, profile in records],
        total=total,
    )


@app.post(
    "/api/admin/users",
    response_model=AdminUserResponse,
    status_code=201,
)
def create_admin_managed_user(
    payload: AdminCreateUserRequest,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    user = User(
        email=payload.email,
        password_hash=hash_password(payload.password),
        role=payload.role,
        is_active=True,
    )
    db.add(user)
    try:
        db.flush()
        profile = UserProfile(
            user_id=user.id,
            full_name=payload.full_name,
            phone_number=payload.phone_number,
            state=payload.state,
            district=payload.district,
        )
        db.add(profile)
        db.commit()
        db.refresh(user)
        db.refresh(profile)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="An account with this email already exists."
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=500, detail="Could not create the account."
        ) from exc
    return _admin_user_response(user, profile)


@app.patch(
    "/api/admin/users/{user_id}",
    response_model=AdminUserResponse,
)
def update_admin_managed_user(
    payload: AdminUserUpdate,
    user_id: int = ApiPath(ge=1),
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found.")

    role_changed = "role" in payload.model_fields_set and payload.role != user.role
    status_changed = (
        "is_active" in payload.model_fields_set
        and payload.is_active != user.is_active
    )
    if user.id == current_admin.id and (role_changed or status_changed):
        raise HTTPException(
            status_code=409,
            detail="You cannot change your own role or account status.",
        )

    resulting_role = payload.role if "role" in payload.model_fields_set else user.role
    resulting_active = (
        payload.is_active
        if "is_active" in payload.model_fields_set
        else user.is_active
    )
    if (
        user.role == "ADMIN"
        and user.is_active
        and (resulting_role != "ADMIN" or not resulting_active)
    ):
        active_admins = db.scalar(
            select(func.count(User.id)).where(
                User.role == "ADMIN",
                User.is_active.is_(True),
            )
        ) or 0
        if active_admins <= 1:
            raise HTTPException(
                status_code=409,
                detail="The last active admin cannot be demoted or deactivated.",
            )

    if "email" in payload.model_fields_set and payload.email != user.email:
        duplicate = db.scalar(
            select(User.id).where(
                User.email == payload.email,
                User.id != user.id,
            )
        )
        if duplicate is not None:
            raise HTTPException(
                status_code=409, detail="An account with this email already exists."
            )
        user.email = payload.email
    if "role" in payload.model_fields_set:
        user.role = resulting_role
    if "is_active" in payload.model_fields_set:
        user.is_active = resulting_active
    if role_changed or status_changed:
        user.session_version += 1

    profile = db.get(UserProfile, user.id)
    if profile is None:
        profile = UserProfile(user_id=user.id)
        db.add(profile)
    for field in ("full_name", "phone_number", "state", "district"):
        if field in payload.model_fields_set:
            setattr(profile, field, getattr(payload, field))

    try:
        db.commit()
        db.refresh(user)
        db.refresh(profile)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="An account with this email already exists."
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=500, detail="Could not update the account."
        ) from exc
    return _admin_user_response(user, profile)


@app.post(
    "/api/admin/users/{user_id}/password-reset",
    response_model=AdminPasswordResetResponse,
    status_code=201,
)
def initiate_admin_password_reset(
    user_id: int = ApiPath(ge=1),
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found.")

    now = datetime.now(timezone.utc).replace(tzinfo=None)
    expires_at = now + timedelta(seconds=PASSWORD_RESET_TTL_SECONDS)
    token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    db.execute(
        update(PasswordResetToken)
        .where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used_at.is_(None),
        )
        .values(used_at=now)
    )
    reset = PasswordResetToken(
        user_id=user.id,
        created_by=current_admin.id,
        token_hash=token_hash,
        expires_at=expires_at,
    )
    db.add(reset)
    try:
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=500, detail="Could not initiate the password reset."
        ) from exc
    return AdminPasswordResetResponse(
        token=token,
        expires_at=expires_at.replace(tzinfo=timezone.utc),
    )


@app.post("/api/auth/password-reset", status_code=204)
def consume_password_reset(
    payload: PasswordResetRequest,
    db: Session = Depends(get_db),
):
    token_digest = hashlib.sha256(payload.token.encode("utf-8")).hexdigest()
    reset = db.scalar(
        select(PasswordResetToken).where(
            PasswordResetToken.token_hash == token_digest
        ).with_for_update()
    )
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    if (
        reset is None
        or reset.used_at is not None
        or reset.expires_at <= now
    ):
        raise HTTPException(
            status_code=400, detail="This password reset link is invalid or expired."
        )
    user = db.get(User, reset.user_id)
    if user is None:
        raise HTTPException(
            status_code=400, detail="This password reset link is invalid or expired."
        )
    user.password_hash = hash_password(payload.new_password)
    user.session_version += 1
    reset.used_at = now
    try:
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=500, detail="Could not reset the account password."
        ) from exc


def _profile_response(
    db: Session, user: User, profile: UserProfile | None
) -> ProfileResponse:
    activity = [
        ProfileActivity(
            kind="account",
            label="Account created",
            occurred_at=user.created_at,
        )
    ]
    if (
        profile is not None
        and profile.updated_at >= user.created_at
        and (
            profile.full_name
            or profile.phone_number
            or profile.state
            or profile.district
            or profile.photo_filename
        )
    ):
        activity.append(
            ProfileActivity(
                kind="profile",
                label="Profile details updated",
                occurred_at=profile.updated_at,
            )
        )

    predictions = db.scalars(
        select(PredictionHistory)
        .where(PredictionHistory.user_id == user.id)
        .order_by(PredictionHistory.predicted_at.desc(), PredictionHistory.id.desc())
        .limit(5)
    ).all()
    activity.extend(
        ProfileActivity(
            kind="prediction",
            label=f"Crop recommendation: {record.recommended_crop.replace('_', ' ').title()}",
            occurred_at=record.predicted_at,
            record_id=record.id,
        )
        for record in predictions
    )
    activity.sort(key=lambda item: item.occurred_at, reverse=True)

    return ProfileResponse(
        full_name=profile.full_name if profile else None,
        email=user.email,
        phone_number=profile.phone_number if profile else None,
        state=profile.state if profile else None,
        district=profile.district if profile else None,
        role=user.role,
        created_at=user.created_at,
        status="active",
        photo_url="/profile/photo" if profile and profile.photo_filename else None,
        activity=activity[:7],
    )


@app.get("/api/profile", response_model=ProfileResponse)
def get_profile(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    profile = db.get(UserProfile, current_user.id)
    return _profile_response(db, current_user, profile)


@app.patch("/api/profile", response_model=ProfileResponse)
def update_profile(
    payload: ProfileUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if "email" in payload.model_fields_set:
        if not verify_password(payload.current_password or "", current_user.password_hash):
            raise HTTPException(
                status_code=400, detail="Current password is incorrect."
            )
        if payload.email is None:
            raise HTTPException(status_code=422, detail="Enter an email address.")
        if payload.email != current_user.email:
            existing_user = db.scalar(
                select(User).where(
                    User.email == payload.email,
                    User.id != current_user.id,
                )
            )
            if existing_user is not None:
                raise HTTPException(
                    status_code=409,
                    detail="An account with this email already exists.",
                )
            current_user.email = payload.email

    profile = db.get(UserProfile, current_user.id)
    if profile is None:
        profile = UserProfile(user_id=current_user.id)
        db.add(profile)
    if "full_name" in payload.model_fields_set:
        profile.full_name = payload.full_name
    if "phone_number" in payload.model_fields_set:
        profile.phone_number = payload.phone_number
    try:
        db.commit()
        db.refresh(profile)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="An account with this email already exists."
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=500, detail="Could not save your profile."
        ) from exc
    return _profile_response(db, current_user, profile)


@app.post("/api/profile/password", status_code=204)
def change_password(
    payload: PasswordChangeRequest,
    response: Response,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect.")
    if payload.current_password == payload.new_password:
        raise HTTPException(
            status_code=400, detail="Choose a password different from your current one."
        )
    current_user.password_hash = hash_password(payload.new_password)
    current_user.session_version += 1
    try:
        db.commit()
        db.refresh(current_user)
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=500, detail="Could not update your password."
        ) from exc
    _set_session_cookie(response, current_user.id, current_user.session_version)


def _profile_photo_extension(contents: bytes) -> str | None:
    if contents.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if contents.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if len(contents) >= 12 and contents[:4] == b"RIFF" and contents[8:12] == b"WEBP":
        return "webp"
    return None


@app.post("/api/profile/photo", response_model=ProfileResponse)
def upload_profile_photo(
    photo: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    contents = photo.file.read(MAX_PROFILE_PHOTO_BYTES + 1)
    if len(contents) > MAX_PROFILE_PHOTO_BYTES:
        raise HTTPException(status_code=413, detail="Profile photos must be 5 MB or smaller.")
    extension = _profile_photo_extension(contents)
    if extension is None:
        raise HTTPException(
            status_code=415, detail="Use a PNG, JPEG, or WebP profile photo."
        )

    profile = db.get(UserProfile, current_user.id)
    if profile is None:
        profile = UserProfile(user_id=current_user.id)
        db.add(profile)
    old_filename = profile.photo_filename
    filename = f"{uuid4().hex}.{extension}"
    try:
        store_profile_photo(filename, contents, PROFILE_PHOTO_DIR)
        profile.photo_filename = filename
        db.commit()
        db.refresh(profile)
    except ProfilePhotoStorageError as exc:
        db.rollback()
        try:
            delete_profile_photo(filename, PROFILE_PHOTO_DIR)
        except ProfilePhotoStorageError:
            logger.warning("Could not remove an incomplete Fieldwise profile photo.")
        raise HTTPException(
            status_code=503, detail="Profile photo storage is temporarily unavailable."
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        try:
            delete_profile_photo(filename, PROFILE_PHOTO_DIR)
        except ProfilePhotoStorageError:
            logger.warning("Could not remove an incomplete Fieldwise profile photo.")
        raise HTTPException(
            status_code=500, detail="Could not save your profile photo."
        ) from exc

    if old_filename and _PROFILE_PHOTO_FILES.fullmatch(old_filename):
        try:
            delete_profile_photo(old_filename, PROFILE_PHOTO_DIR)
        except ProfilePhotoStorageError:
            logger.warning("Could not remove a replaced Fieldwise profile photo.")
    return _profile_response(db, current_user, profile)


@app.get("/api/profile/photo")
def get_profile_photo(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    profile = db.get(UserProfile, current_user.id)
    filename = profile.photo_filename if profile else None
    if not filename or not _PROFILE_PHOTO_FILES.fullmatch(filename):
        raise HTTPException(status_code=404, detail="No profile photo is available.")
    try:
        contents = load_profile_photo(filename, PROFILE_PHOTO_DIR)
    except ProfilePhotoStorageError as exc:
        logger.warning("Could not load a Fieldwise profile photo.")
        raise HTTPException(
            status_code=503, detail="Profile photo storage is temporarily unavailable."
        ) from exc
    if contents is None:
        raise HTTPException(status_code=404, detail="No profile photo is available.")
    media_type = {
        ".jpg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
    }[Path(filename).suffix]
    return Response(
        content=contents,
        media_type=media_type,
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@app.get("/api/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
    except SQLAlchemyError as exc:
        logger.warning("Database readiness check failed.")
        raise HTTPException(
            status_code=503, detail="Database is temporarily unavailable."
        ) from exc
    return {"status": "ok"}


@app.post("/api/chat", response_model=ChatResponse)
def chat(payload: ChatRequest, request: Request):
    return chat_endpoint(payload, request)


@app.websocket("/api/voice/realtime")
async def sarvam_voice_realtime(
    websocket: WebSocket,
    language_code: str = "auto",
):
    client_ip = websocket.client.host if websocket.client else "unknown"
    if not speech_rate_limiter.allow(client_ip):
        await websocket.close(code=1013, reason="Please wait before trying voice again.")
        return
    await proxy_sarvam_realtime(websocket, language_code, cors_origins)


@app.post("/api/voice/speak")
async def sarvam_voice_speak(payload: SarvamSpeechRequest, request: Request):
    client_ip = request.client.host if request.client else "unknown"
    if not speech_rate_limiter.allow(client_ip):
        raise HTTPException(status_code=429, detail="Please wait before requesting speech again.")

    client, upstream = await stream_sarvam_speech(
        payload.text,
        payload.language_code,
    )

    async def stream_audio():
        try:
            async for chunk in upstream.aiter_bytes(chunk_size=8192):
                if chunk:
                    yield chunk
        finally:
            await close_sarvam_speech_stream(client, upstream)

    return StreamingResponse(
        stream_audio(),
        media_type="audio/mpeg",
        headers={"Cache-Control": "no-store"},
    )


@app.post("/api/gemini/agent", response_model=GeminiAgentResponse)
def gemini_agent(payload: GeminiAgentRequest, request: Request):
    client_ip = request.client.host if request.client else "unknown"
    if not gemini_rate_limiter.allow(client_ip):
        raise HTTPException(status_code=429, detail="Please wait before trying the voice agent again.")
    language = detect_language(payload.message)
    if requests_internal_details(payload.message):
        return GeminiAgentResponse(
            answer=internal_details_refusal(language),
            conversation_id=payload.conversation_id or str(uuid4()),
            language=language,
            action="answer_only",
        )
    return interpret_agent(payload)


@app.post("/api/gemini/report", response_model=GeminiReportResponse)
async def gemini_report(
    request: Request,
    file: UploadFile = File(...),
    _: User = Depends(get_current_user),
):
    client_ip = request.client.host if request.client else "unknown"
    if not gemini_rate_limiter.allow(client_ip):
        raise HTTPException(status_code=429, detail="Please wait before trying report extraction again.")
    mime_type = (file.content_type or "").lower()
    image_bytes = await file.read(MAX_IMAGE_BYTES + 1)
    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="The report image is too large.")
    return extract_report(image_bytes, mime_type)


@app.get("/api/locations/search", response_model=list[LocationOption])
def find_locations(q: str = Query(min_length=2, max_length=120)):
    return search_locations(q)


@app.get("/api/locations/reverse", response_model=LocationDetails)
def resolve_location(
    latitude: float = Query(ge=-90, le=90),
    longitude: float = Query(ge=-180, le=180),
):
    return reverse_geocode(latitude, longitude)


@app.get("/api/weather", response_model=WeatherResponse)
def current_weather(
    latitude: float = Query(ge=-90, le=90),
    longitude: float = Query(ge=-180, le=180),
    source: str = Query(default="unknown", max_length=48),
):
    return get_weather(latitude, longitude, source=source)


@app.get("/api/seasons/detect", response_model=SeasonResponse)
def current_season(
    state: str = Query(min_length=2, max_length=100),
    as_of: date | None = None,
):
    return detect_season(state, as_of or date.today())


@app.post("/api/predictions", response_model=PredictionResponse)
def create_prediction(
    payload: PredictionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    values = payload.model_dump()
    prediction = predict_crop(values)
    record = PredictionHistory(
        user_id=current_user.id,
        nitrogen=values["N"],
        phosphorus=values["P"],
        potassium=values["K"],
        temperature=values["temperature"],
        humidity=values["humidity"],
        ph=values["ph"],
        rainfall=values["rainfall"],
        recommended_crop=prediction.crop,
        confidence=prediction.confidence,
        recommendation_source="ml",
        recommendation_note=None,
        season=values["season"],
        location_name=values["location_name"],
        state=values["state"],
        district=values["district"],
        latitude=values["latitude"],
        longitude=values["longitude"],
        weather_temperature_2m=values["weather_temperature_2m"],
        weather_relative_humidity=values["weather_relative_humidity"],
        weather_daily_precipitation_mm=values["weather_daily_precipitation_mm"],
        weather_daily_precipitation_date=values["weather_daily_precipitation_date"],
        weather_current_time=values["weather_current_time"],
        weather_source=values["weather_source"],
    )

    db.add(record)
    try:
        db.commit()
        db.refresh(record)
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=500, detail="Could not save prediction history."
        ) from exc

    return PredictionResponse(
        id=record.id,
        recommended_crop=record.recommended_crop,
        confidence=record.confidence,
        recommendation_source=record.recommendation_source,
        recommendation_note=record.recommendation_note,
        rainfall=record.rainfall,
        season=record.season,
        seasonal_suitability=(
            "Seasonal crop suitability has not been evaluated."
        ),
        predicted_at=record.predicted_at,
        location_name=record.location_name,
        state=record.state,
        district=record.district,
        latitude=record.latitude,
        longitude=record.longitude,
        weather_temperature_2m=record.weather_temperature_2m,
        weather_relative_humidity=record.weather_relative_humidity,
        weather_daily_precipitation_mm=record.weather_daily_precipitation_mm,
        weather_daily_precipitation_date=record.weather_daily_precipitation_date,
        weather_current_time=record.weather_current_time,
        weather_source=record.weather_source,
    )


@app.get("/api/history", response_model=HistoryResponse)
def get_history(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    user_records = select(PredictionHistory).where(
        PredictionHistory.user_id == current_user.id
    )
    total = db.scalar(
        select(func.count()).select_from(user_records.subquery())
    ) or 0
    records = db.scalars(
        user_records
        .order_by(PredictionHistory.predicted_at.desc(), PredictionHistory.id.desc())
        .limit(limit)
        .offset(offset)
    ).all()
    return HistoryResponse(items=records, total=total, limit=limit, offset=offset)


@app.get("/api/history/{record_id}", response_model=HistoryItem)
def get_history_record(
    record_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return _get_owned_prediction(record_id, db, current_user)


def _get_owned_prediction(record_id: int, db: Session, current_user: User):
    record = db.scalar(
        select(PredictionHistory).where(
            PredictionHistory.id == record_id,
            PredictionHistory.user_id == current_user.id,
        )
    )
    if record is None:
        raise HTTPException(status_code=404, detail="Prediction record not found.")
    return record


@app.get(
    "/api/history/{record_id}/soil-health",
    response_model=SoilHealthResponse,
)
def get_prediction_soil_health(
    record_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    record = _get_owned_prediction(record_id, db, current_user)
    return analyze_soil_health(record)


@app.post("/api/history/{record_id}/land-area", response_model=HistoryItem)
def update_prediction_land_area(
    record_id: int,
    payload: LandAreaUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    record = _get_owned_prediction(record_id, db, current_user)
    record.land_area = payload.land_area
    record.land_area_unit = payload.land_area_unit
    try:
        db.commit()
        db.refresh(record)
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=500, detail="Could not save the land area."
        ) from exc
    return record


@app.get("/api/dashboard", response_model=DashboardResponse)
def get_dashboard(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    owner_filter = PredictionHistory.user_id == current_user.id
    total = db.scalar(
        select(func.count())
        .select_from(PredictionHistory)
        .where(owner_filter)
    ) or 0
    crop_distribution = db.execute(
        select(
            PredictionHistory.recommended_crop,
            func.count().label("crop_count"),
        )
        .where(owner_filter)
        .group_by(PredictionHistory.recommended_crop)
        .order_by(func.count().desc(), PredictionHistory.recommended_crop.asc())
    ).all()
    season_distribution = db.execute(
        select(
            PredictionHistory.season,
            func.count().label("season_count"),
        )
        .where(
            PredictionHistory.season.is_not(None),
            PredictionHistory.season != "",
            owner_filter,
        )
        .group_by(PredictionHistory.season)
        .order_by(func.count().desc(), PredictionHistory.season.asc())
    ).all()
    average_confidence = db.scalar(
        select(func.avg(PredictionHistory.confidence)).where(owner_filter)
    )
    recent = db.scalars(
        select(PredictionHistory)
        .where(owner_filter)
        .order_by(PredictionHistory.predicted_at.desc(), PredictionHistory.id.desc())
        .limit(5)
    ).all()
    return DashboardResponse(
        total_predictions=total,
        top_crop=crop_distribution[0][0] if crop_distribution else None,
        average_confidence=float(average_confidence)
        if average_confidence is not None
        else None,
        crop_distribution=[
            {"crop": row[0], "count": row[1]} for row in crop_distribution
        ],
        season_distribution=[
            {"season": row[0], "count": row[1]} for row in season_distribution
        ],
        recent=recent,
    )


@app.get("/api/analytics/time", response_model=TimeAnalyticsResponse)
def get_time_analytics(
    timezone_name: str = Query(
        default="UTC", alias="timezone", min_length=1, max_length=64
    ),
    start_date: date | None = None,
    end_date: date | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if (start_date is None) != (end_date is None):
        raise HTTPException(
            status_code=422,
            detail="Provide both start_date and end_date, or neither.",
        )
    if start_date is not None and end_date is not None and start_date > end_date:
        raise HTTPException(
            status_code=422,
            detail="start_date must be on or before end_date.",
        )
    try:
        local_timezone = ZoneInfo(timezone_name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=422, detail="Unknown time zone.") from exc

    rows = db.execute(
        select(
            func.unix_timestamp(PredictionHistory.predicted_at),
            PredictionHistory.recommended_crop,
        )
        .where(PredictionHistory.user_id == current_user.id)
        .order_by(PredictionHistory.predicted_at.asc(), PredictionHistory.id.asc())
        .execution_options(stream_results=True)
    ).yield_per(1000)

    def local_records():
        for timestamp, crop in rows:
            if timestamp is None:
                raise HTTPException(
                    status_code=500,
                    detail="A saved prediction has an invalid timestamp.",
                )
            try:
                predicted_at = datetime.fromtimestamp(
                    float(timestamp), tz=local_timezone
                )
            except (OverflowError, OSError, ValueError) as exc:
                raise HTTPException(
                    status_code=500,
                    detail="A saved prediction timestamp is outside the supported range.",
                ) from exc
            yield predicted_at, crop

    try:
        analytics = aggregate_time_analytics(
            local_records(),
            local_timezone,
            start_date=start_date,
            end_date=end_date,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return TimeAnalyticsResponse(timezone=timezone_name, **analytics)
