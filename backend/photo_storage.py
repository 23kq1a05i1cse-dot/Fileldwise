import os
from pathlib import Path

import boto3
from botocore.exceptions import BotoCoreError, ClientError


class ProfilePhotoStorageError(Exception):
    pass


def _spaces_settings() -> dict[str, str] | None:
    names = {
        "bucket": "SPACES_BUCKET",
        "region": "SPACES_REGION",
        "endpoint": "SPACES_ENDPOINT_URL",
        "access_key": "SPACES_ACCESS_KEY_ID",
        "secret_key": "SPACES_SECRET_ACCESS_KEY",
    }
    values = {key: os.getenv(name, "").strip() for key, name in names.items()}
    if not any(values.values()):
        return None

    missing = [names[key] for key, value in values.items() if not value]
    if missing:
        raise ProfilePhotoStorageError(
            "Incomplete Spaces configuration; missing " + ", ".join(missing)
        )
    return values


def validate_profile_photo_storage() -> None:
    _spaces_settings()


def _spaces_client(settings: dict[str, str]):
    return boto3.client(
        "s3",
        endpoint_url=settings["endpoint"],
        region_name=settings["region"],
        aws_access_key_id=settings["access_key"],
        aws_secret_access_key=settings["secret_key"],
    )


def _content_type(filename: str) -> str:
    return {
        ".jpg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
    }[Path(filename).suffix]


def store_profile_photo(filename: str, contents: bytes, local_dir: Path) -> None:
    settings = _spaces_settings()
    try:
        if settings is None:
            local_dir.mkdir(parents=True, exist_ok=True)
            with (local_dir / filename).open("xb") as photo_file:
                photo_file.write(contents)
            return

        _spaces_client(settings).put_object(
            Bucket=settings["bucket"],
            Key=f"profile-photos/{filename}",
            Body=contents,
            ContentType=_content_type(filename),
        )
    except ProfilePhotoStorageError:
        raise
    except (BotoCoreError, ClientError, OSError) as exc:
        raise ProfilePhotoStorageError("Could not store the profile photo.") from exc


def load_profile_photo(filename: str, local_dir: Path) -> bytes | None:
    settings = _spaces_settings()
    try:
        if settings is None:
            photo_path = local_dir / filename
            return photo_path.read_bytes() if photo_path.is_file() else None

        response = _spaces_client(settings).get_object(
            Bucket=settings["bucket"],
            Key=f"profile-photos/{filename}",
        )
        return response["Body"].read()
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code")
        if code in {"NoSuchKey", "NotFound", "404"}:
            return None
        raise ProfilePhotoStorageError("Could not load the profile photo.") from exc
    except (BotoCoreError, OSError, KeyError) as exc:
        raise ProfilePhotoStorageError("Could not load the profile photo.") from exc


def delete_profile_photo(filename: str, local_dir: Path) -> None:
    settings = _spaces_settings()
    try:
        if settings is None:
            photo_path = local_dir / filename
            if photo_path.exists():
                photo_path.unlink()
            return

        _spaces_client(settings).delete_object(
            Bucket=settings["bucket"],
            Key=f"profile-photos/{filename}",
        )
    except ProfilePhotoStorageError:
        raise
    except (BotoCoreError, ClientError, OSError) as exc:
        raise ProfilePhotoStorageError("Could not delete the profile photo.") from exc
