import io
import os
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from backend.photo_storage import (
    ProfilePhotoStorageError,
    delete_profile_photo,
    load_profile_photo,
    store_profile_photo,
)


SPACES_ENV = {
    "SPACES_BUCKET": "fieldwise-private",
    "SPACES_REGION": "blr1",
    "SPACES_ENDPOINT_URL": "https://blr1.digitaloceanspaces.com",
    "SPACES_ACCESS_KEY_ID": "test-access-key",
    "SPACES_SECRET_ACCESS_KEY": "test-secret-key",
}


class ProfilePhotoStorageTests(unittest.TestCase):
    def test_spaces_photos_are_private_and_can_be_loaded_and_deleted(self):
        client = Mock()
        client.get_object.return_value = {"Body": io.BytesIO(b"image-bytes")}
        with (
            patch.dict(os.environ, SPACES_ENV, clear=True),
            patch("backend.photo_storage.boto3.client", return_value=client),
        ):
            store_profile_photo("a" * 32 + ".png", b"image-bytes", Path("."))
            loaded = load_profile_photo("a" * 32 + ".png", Path("."))
            delete_profile_photo("a" * 32 + ".png", Path("."))

        self.assertEqual(loaded, b"image-bytes")
        self.assertEqual(client.put_object.call_args.kwargs["Bucket"], "fieldwise-private")
        self.assertEqual(
            client.put_object.call_args.kwargs["Key"],
            f"profile-photos/{'a' * 32}.png",
        )
        self.assertEqual(client.put_object.call_args.kwargs["ContentType"], "image/png")
        self.assertNotIn("ACL", client.put_object.call_args.kwargs)
        client.get_object.assert_called_once()
        client.delete_object.assert_called_once()

    def test_partial_spaces_configuration_fails_instead_of_falling_back_to_disk(self):
        with patch.dict(
            os.environ,
            {"SPACES_BUCKET": "fieldwise-private"},
            clear=True,
        ):
            with self.assertRaisesRegex(ProfilePhotoStorageError, "SPACES_REGION"):
                store_profile_photo("a" * 32 + ".png", b"image-bytes", Path("."))


if __name__ == "__main__":
    unittest.main()
