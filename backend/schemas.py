from datetime import date, datetime
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


UserRole = Literal["ADMIN", "USER"]


def _normalize_indian_mobile_number(value: str) -> str:
    compact = re.sub(r"[\s().-]", "", value)
    if compact.startswith("+91"):
        digits = compact[3:]
    elif compact.startswith("91") and len(compact) == 12:
        digits = compact[2:]
    else:
        digits = compact
    if not re.fullmatch(r"[6-9]\d{9}", digits):
        raise ValueError("Enter a valid 10-digit Indian mobile number.")
    return f"+91{digits}"


class AuthCredentials(BaseModel):
    email: str = Field(min_length=3, max_length=254)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", normalized):
            raise ValueError("Enter a valid email address.")
        return normalized


class RegisterRequest(AuthCredentials):
    model_config = ConfigDict(extra="forbid")

    full_name: str = Field(min_length=1, max_length=120)
    phone_number: str = Field(min_length=1, max_length=32)
    state: str = Field(min_length=1, max_length=100)
    district: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=10, max_length=128)

    @field_validator("full_name", "state", "district")
    @classmethod
    def normalize_required_text(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("This field is required.")
        return normalized

    @field_validator("phone_number")
    @classmethod
    def normalize_indian_mobile_number(cls, value: str) -> str:
        return _normalize_indian_mobile_number(value)


class LoginRequest(AuthCredentials):
    password: str = Field(min_length=1, max_length=128)

class AdminCreateUserRequest(RegisterRequest):
    role: UserRole = "USER"


class AdminUserUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str | None = Field(default=None, min_length=3, max_length=254)
    full_name: str | None = Field(default=None, max_length=120)
    phone_number: str | None = Field(default=None, max_length=32)
    state: str | None = Field(default=None, max_length=100)
    district: str | None = Field(default=None, max_length=100)
    role: UserRole | None = None
    is_active: bool | None = None

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip().lower()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", normalized):
            raise ValueError("Enter a valid email address.")
        return normalized

    @field_validator("full_name", "state", "district")
    @classmethod
    def normalize_optional_text(cls, value: str | None) -> str | None:
        normalized = " ".join(value.split()) if value is not None else None
        return normalized or None

    @field_validator("phone_number")
    @classmethod
    def normalize_phone_number(cls, value: str | None) -> str | None:
        return _normalize_indian_mobile_number(value) if value is not None else None

    @model_validator(mode="after")
    def require_update_field(self):
        if not self.model_fields_set:
            raise ValueError("Update at least one account field.")
        if "email" in self.model_fields_set and self.email is None:
            raise ValueError("Email address cannot be empty.")
        if "role" in self.model_fields_set and self.role is None:
            raise ValueError("Choose ADMIN or USER.")
        if "is_active" in self.model_fields_set and self.is_active is None:
            raise ValueError("Account status cannot be empty.")
        return self


class UserResponse(BaseModel):
    id: int
    email: str
    role: UserRole
    is_active: bool


class AdminUserResponse(BaseModel):
    id: int
    email: str
    full_name: str | None
    phone_number: str | None
    state: str | None
    district: str | None
    role: UserRole
    is_active: bool
    created_at: datetime


class AdminUserListResponse(BaseModel):
    users: list[AdminUserResponse]
    total: int


class AdminSummaryResponse(BaseModel):
    total_users: int
    active_users: int
    total_admins: int
    total_predictions: int


class AdminMonthlyActivity(BaseModel):
    month: str
    user_registrations: int
    predictions: int


class AdminTopCrop(BaseModel):
    crop: str
    count: int


class PublicCropCount(BaseModel):
    crop: str
    count: int


class PublicAnalyticsResponse(BaseModel):
    total_predictions: int
    top_crops: list[PublicCropCount]


class AdminRecentAccount(BaseModel):
    id: int
    email: str
    full_name: str | None
    role: UserRole
    is_active: bool
    created_at: datetime


class AdminAnalyticsResponse(AdminSummaryResponse):
    monthly_activity: list[AdminMonthlyActivity]
    top_crops: list[AdminTopCrop]
    recent_accounts: list[AdminRecentAccount]
    database_status: Literal["connected"]


class AdminPasswordResetResponse(BaseModel):
    token: str
    expires_at: datetime


class PasswordResetRequest(BaseModel):
    token: str = Field(min_length=32, max_length=128)
    new_password: str = Field(min_length=10, max_length=128)


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: str | None = Field(default=None, max_length=120)
    phone_number: str | None = Field(default=None, max_length=32)
    email: str | None = Field(default=None, max_length=254)
    current_password: str | None = Field(default=None, min_length=1, max_length=128)

    @field_validator("full_name", "phone_number")
    @classmethod
    def normalize_optional_text(cls, value: str | None) -> str | None:
        normalized = value.strip() if value is not None else None
        return normalized or None

    @field_validator("email")
    @classmethod
    def normalize_profile_email(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip().lower()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", normalized):
            raise ValueError("Enter a valid email address.")
        return normalized

    @model_validator(mode="after")
    def require_profile_field(self):
        profile_fields = {"full_name", "phone_number", "email"}
        if not self.model_fields_set.intersection(profile_fields):
            raise ValueError("Update at least one profile field.")
        if "email" in self.model_fields_set:
            if self.email is None:
                raise ValueError("Enter an email address.")
            if not self.current_password:
                raise ValueError("Confirm your password to change your email.")
        elif self.current_password is not None:
            raise ValueError("A current password is only required to change your email.")
        return self


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=10, max_length=128)


class ProfileActivity(BaseModel):
    kind: Literal["account", "profile", "prediction"]
    label: str
    occurred_at: datetime
    record_id: int | None = None


class ProfileResponse(BaseModel):
    full_name: str | None
    email: str
    phone_number: str | None
    state: str | None
    district: str | None
    role: UserRole
    created_at: datetime
    status: Literal["active"]
    photo_url: str | None
    activity: list[ProfileActivity]


class AuthResponse(BaseModel):
    user: UserResponse


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    conversation_id: str | None = Field(
        default=None,
        min_length=8,
        max_length=80,
        pattern=r"^[A-Za-z0-9_-]+$",
    )

    @field_validator("message")
    @classmethod
    def validate_message(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Enter a question for the Fieldwise assistant.")
        return normalized


class ChatResponse(BaseModel):
    answer: str
    conversation_id: str


class SarvamSpeechRequest(BaseModel):
    text: str = Field(min_length=1, max_length=3500)
    language_code: Literal[
        "bn-IN",
        "en-IN",
        "gu-IN",
        "hi-IN",
        "kn-IN",
        "ml-IN",
        "mr-IN",
        "od-IN",
        "pa-IN",
        "ta-IN",
        "te-IN",
    ]

    @field_validator("text")
    @classmethod
    def validate_speech_text(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Enter text to synthesize.")
        return normalized


class GeminiExtractedValues(BaseModel):
    N: float | None = Field(default=None, ge=0, le=140, allow_inf_nan=False)
    P: float | None = Field(default=None, ge=5, le=145, allow_inf_nan=False)
    K: float | None = Field(default=None, ge=5, le=205, allow_inf_nan=False)
    temperature: float | None = Field(
        default=None, ge=8.825674745, le=43.67549305, allow_inf_nan=False
    )
    humidity: float | None = Field(
        default=None, ge=14.25803981, le=99.98187601, allow_inf_nan=False
    )
    ph: float | None = Field(
        default=None, ge=3.504752314, le=9.93509073, allow_inf_nan=False
    )
    rainfall: float | None = Field(
        default=None, ge=20.21126747, le=298.5601175, allow_inf_nan=False
    )


class GeminiReportResponse(BaseModel):
    language: str
    values: GeminiExtractedValues
    farmer_name: str | None = Field(default=None, max_length=150)
    sample_date: str | None = Field(default=None, max_length=80)
    village: str | None = Field(default=None, max_length=120)
    city: str | None = Field(default=None, max_length=120)
    state: str | None = Field(default=None, max_length=100)
    district: str | None = Field(default=None, max_length=100)
    location: str | None = Field(default=None, max_length=255)
    season: Literal["Kharif", "Rabi", "Zaid"] | None = None
    units: dict[str, str] = Field(default_factory=dict)
    confidence: dict[str, float | None] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)
    missing_parameters: list[str] = Field(default_factory=list)


class GeminiAgentTurn(BaseModel):
    role: str = Field(pattern=r"^(user|assistant)$")
    content: str = Field(min_length=1, max_length=1000)


class GeminiAgentRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    history: list[GeminiAgentTurn] = Field(default_factory=list, max_length=8)
    conversation_id: str | None = Field(
        default=None,
        min_length=8,
        max_length=80,
        pattern=r"^[A-Za-z0-9_-]+$",
    )
    current_page: str = Field(default="landing", max_length=40)
    authenticated: bool = False


class GeminiAgentResponse(BaseModel):
    answer: str
    conversation_id: str
    language: str
    action: str
    page: str | None = None
    values: GeminiExtractedValues | None = None
    missing_parameters: list[str] = Field(default_factory=list)
    requires_confirmation: bool = False


class PredictionRequest(BaseModel):
    N: float = Field(ge=0, le=1000, allow_inf_nan=False)
    P: float = Field(ge=0, le=1000, allow_inf_nan=False)
    K: float = Field(ge=0, le=1000, allow_inf_nan=False)
    temperature: float = Field(ge=-20, le=60, allow_inf_nan=False)
    humidity: float = Field(ge=0, le=100, allow_inf_nan=False)
    ph: float = Field(ge=0, le=14, allow_inf_nan=False)
    rainfall: float = Field(ge=0, le=5000, allow_inf_nan=False)
    season: str | None = Field(default=None, max_length=32)
    location_name: str | None = Field(default=None, max_length=255)
    state: str | None = Field(default=None, max_length=100)
    district: str | None = Field(default=None, max_length=100)
    latitude: float | None = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    longitude: float | None = Field(default=None, ge=-180, le=180, allow_inf_nan=False)
    weather_temperature_2m: float | None = Field(default=None, allow_inf_nan=False)
    weather_relative_humidity: float | None = Field(
        default=None, ge=0, le=100, allow_inf_nan=False
    )
    weather_daily_precipitation_mm: float | None = Field(
        default=None, ge=0, allow_inf_nan=False
    )
    weather_daily_precipitation_date: date | None = None
    weather_current_time: str | None = Field(default=None, max_length=64)
    weather_source: str | None = Field(default=None, max_length=32)

    @model_validator(mode="after")
    def validate_coordinates(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Latitude and longitude must be provided together.")
        return self


class LandAreaUpdate(BaseModel):
    land_area: float = Field(gt=0, le=100000, allow_inf_nan=False)
    land_area_unit: Literal["acre", "hectare"]


class PredictionResponse(BaseModel):
    id: int
    recommended_crop: str
    confidence: float | None
    recommendation_source: Literal["ml", "gemini", "uncertain"] = "ml"
    recommendation_note: str | None = None
    rainfall: float
    season: str | None
    seasonal_suitability: str
    predicted_at: datetime
    location_name: str | None = None
    state: str | None = None
    district: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    weather_temperature_2m: float | None = None
    weather_relative_humidity: float | None = None
    weather_daily_precipitation_mm: float | None = None
    weather_daily_precipitation_date: date | None = None
    weather_current_time: str | None = None
    weather_source: str | None = None


class HistoryItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    nitrogen: float
    phosphorus: float
    potassium: float
    temperature: float
    humidity: float
    ph: float
    rainfall: float
    recommended_crop: str
    confidence: float | None
    recommendation_source: Literal["ml", "gemini", "uncertain"] = "ml"
    recommendation_note: str | None = None
    season: str | None
    predicted_at: datetime
    location_name: str | None = None
    state: str | None = None
    district: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    weather_temperature_2m: float | None = None
    weather_relative_humidity: float | None = None
    weather_daily_precipitation_mm: float | None = None
    weather_daily_precipitation_date: date | None = None
    weather_current_time: str | None = None
    weather_source: str | None = None
    land_area: float | None = None
    land_area_unit: Literal["acre", "hectare"] | None = None


class SoilNutrientStatus(BaseModel):
    key: Literal["N", "P", "K"]
    label: str
    value: float
    scale_min: float
    scale_max: float
    scale_percent: float
    status: str
    status_label: str
    unit: str


class SoilPHStatus(BaseModel):
    value: float
    status: Literal["acidic", "neutral", "alkaline"]
    status_label: str
    note: str


class FertilizerProductReference(BaseModel):
    brand: str
    product_name: str
    nutrient_composition: str
    why_not_prescribed: str
    package_size: str | None
    approximate_price_inr: float | None
    application_note: str
    source_url: str


class SoilHealthResponse(BaseModel):
    recommended_crop: str
    state: str | None = None
    district: str | None = None
    season: str | None = None
    overall_status: Literal["incomplete"]
    overall_label: str
    overall_note: str
    nutrients: list[SoilNutrientStatus]
    ph: SoilPHStatus
    limitations: list[str]
    fertilizer_guideline_status: Literal["unavailable"]
    fertilizer_guideline_note: str
    product_references: list[FertilizerProductReference]


class LocationOption(BaseModel):
    id: int
    name: str
    admin1: str | None = None
    admin2: str | None = None
    country_code: str
    latitude: float
    longitude: float


class LocationDetails(BaseModel):
    name: str
    district: str
    state: str
    country_code: str
    latitude: float
    longitude: float
    display_name: str


class WeatherForecastDay(BaseModel):
    forecast_date: date
    min_temperature_c: float | None = None
    max_temperature_c: float | None = None
    average_temperature_c: float | None = None
    average_humidity_pct: float | None = None
    max_wind_speed_kph: float | None = None
    precipitation_sum_mm: float | None = None
    chance_of_rain_pct: int | None = None
    condition_text: str | None = None


class WeatherResponse(BaseModel):
    latitude: float
    longitude: float
    timezone: str
    current_time: str
    temperature_2m: float | None
    relative_humidity_2m: float | None
    weather_code: int | None
    weather_condition: str | None = None
    wind_speed_10m: float | None = None
    cloud_cover_pct: int | None = None
    current_rain_mm: float | None = None
    current_precipitation_mm: float | None = None
    daily_precipitation_sum_mm: float | None
    daily_precipitation_date: date
    recent_precipitation_30d_mm: float | None = None
    source: str
    precipitation_note: str
    recent_precipitation_note: str
    forecast: list[WeatherForecastDay] = Field(default_factory=list)
    cache_status: Literal["live", "cached", "stale"] = "live"
    cached_at: datetime | None = None


class SeasonResponse(BaseModel):
    state: str
    region: str | None
    as_of: date
    detected_season: str | None
    note: str


class HistoryResponse(BaseModel):
    items: list[HistoryItem]
    total: int
    limit: int
    offset: int


class CropCount(BaseModel):
    crop: str
    count: int


class SeasonCount(BaseModel):
    season: str
    count: int


class DashboardResponse(BaseModel):
    total_predictions: int
    top_crop: str | None
    average_confidence: float | None
    crop_distribution: list[CropCount]
    season_distribution: list[SeasonCount]
    recent: list[HistoryItem]


class TimeAnalyticsBucket(BaseModel):
    period: str
    predictions: int
    crop_counts: list[CropCount]


class TimeAnalyticsComparison(BaseModel):
    current_start: date
    current_end: date
    current_predictions: int
    previous_start: date
    previous_end: date
    previous_predictions: int


class TimeAnalyticsResponse(BaseModel):
    timezone: str
    range_start: date | None
    range_end: date | None
    total_predictions: int
    daily: list[TimeAnalyticsBucket]
    monthly: list[TimeAnalyticsBucket]
    yearly: list[TimeAnalyticsBucket]
    comparison: TimeAnalyticsComparison | None = None
