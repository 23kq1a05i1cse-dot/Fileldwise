import asyncio
import json
import os
import unittest
from urllib.parse import parse_qs, urlparse
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import HTTPException

from backend.speech import (
    SARVAM_STT_KEYTERMS,
    _tts_payload,
    _websocket_url,
    stream_sarvam_speech,
)


class StubAsyncHttpClient:
    def __init__(self, response):
        self.response = response
        self.request = None
        self.aclose = AsyncMock()

    def build_request(self, method, url, **kwargs):
        self.request = httpx.Request(method, url, **kwargs)
        return self.request

    async def send(self, request, stream=False):
        self.request = request
        return self.response


class SarvamSpeechTests(unittest.TestCase):
    def test_realtime_url_uses_auto_detection_and_agriculture_keyterms(self):
        parsed = urlparse(_websocket_url("auto"))
        parameters = parse_qs(parsed.query)

        self.assertEqual(parsed.scheme, "wss")
        self.assertEqual(parameters["language_code"], ["auto"])
        self.assertEqual(parameters["model"], ["saaras:v4"])
        self.assertEqual(parameters["stream_type"], ["fast"])
        self.assertEqual(parameters["endpointing"], ["manual"])
        self.assertEqual(json.loads(parameters["keyterms"][0]), SARVAM_STT_KEYTERMS)
        self.assertEqual(len(SARVAM_STT_KEYTERMS), len(set(SARVAM_STT_KEYTERMS)))

    def test_realtime_url_rejects_unsupported_language_codes(self):
        with self.assertRaises(HTTPException) as raised:
            _websocket_url("en-US")

        self.assertEqual(raised.exception.status_code, 422)

    def test_tts_selects_language_specific_bulbul_voices(self):
        telugu = _tts_payload("పంట సిఫార్సు.", "te-IN")
        english = _tts_payload("Crop result.", "en-IN")
        malayalam = _tts_payload("വിള ഫലം.", "ml-IN")

        self.assertEqual(telugu["model"], "bulbul:v4-flash")
        self.assertEqual(telugu["speaker"], "kavitha_te_conversation")
        self.assertEqual(english["speaker"], "simran_en_conversation")
        self.assertEqual(malayalam["model"], "bulbul:v3")
        self.assertEqual(malayalam["speaker"], "shubh")
        self.assertEqual(telugu["output_audio_codec"], "mp3")

    def test_tts_preserves_each_requested_supported_language(self):
        language_codes = (
            "en-IN",
            "te-IN",
            "hi-IN",
            "ta-IN",
            "kn-IN",
            "ml-IN",
            "bn-IN",
            "mr-IN",
        )
        for language_code in language_codes:
            with self.subTest(language_code=language_code):
                payload = _tts_payload("Fieldwise voice reply.", language_code)
                self.assertEqual(payload["language_code"], language_code)
                self.assertTrue(payload["speaker"])

    def test_tts_stream_keeps_api_key_on_backend_and_uses_stream_endpoint(self):
        response = httpx.Response(
            200,
            headers={"content-type": "audio/mpeg"},
            content=b"test-audio",
            request=httpx.Request("POST", "https://api.sarvam.ai/text-to-speech/stream"),
        )
        client = StubAsyncHttpClient(response)
        with patch.dict(os.environ, {"SARVAM_API_KEY": "test-key"}):
            with patch("backend.speech.httpx.AsyncClient", return_value=client):
                returned_client, returned_response = asyncio.run(
                    stream_sarvam_speech("Crop result.", "en-IN")
                )

        payload = json.loads(returned_client.request.content)
        self.assertEqual(returned_response.status_code, 200)
        self.assertEqual(returned_client.request.url.path, "/text-to-speech/stream")
        self.assertEqual(
            returned_client.request.headers["api-subscription-key"],
            "test-key",
        )
        self.assertEqual(payload["text"], "Crop result.")
        self.assertEqual(payload["language_code"], "en-IN")
        self.assertEqual(payload["model"], "bulbul:v4-flash")

    def test_missing_sarvam_key_fails_before_network_request(self):
        with patch.dict(os.environ, {"SARVAM_API_KEY": ""}):
            with self.assertRaises(HTTPException) as raised:
                asyncio.run(stream_sarvam_speech("Hello.", "en-IN"))

        self.assertEqual(raised.exception.status_code, 503)
        self.assertNotIn("SARVAM_API_KEY", raised.exception.detail)

    def test_sarvam_rate_limit_is_reported_without_retrying(self):
        response = httpx.Response(
            429,
            content=b'{"error":"quota"}',
            request=httpx.Request("POST", "https://api.sarvam.ai/text-to-speech/stream"),
        )
        client = StubAsyncHttpClient(response)
        with patch.dict(os.environ, {"SARVAM_API_KEY": "test-key"}):
            with patch("backend.speech.httpx.AsyncClient", return_value=client):
                with self.assertRaises(HTTPException) as raised:
                    asyncio.run(stream_sarvam_speech("Hello.", "en-IN"))

        self.assertEqual(raised.exception.status_code, 429)
        client.aclose.assert_awaited_once()


if __name__ == "__main__":
    unittest.main()
