import asyncio
import base64
import json
import os
import time
from collections import defaultdict, deque
from threading import Lock
from urllib.parse import urlencode

import httpx
import websockets
from fastapi import HTTPException, WebSocket, WebSocketDisconnect
from starlette.websockets import WebSocketState


SARVAM_STT_REALTIME_URL = "wss://api.sarvam.ai/speech-to-text-realtime/ws"
SARVAM_TTS_STREAM_URL = "https://api.sarvam.ai/text-to-speech/stream"
SARVAM_STT_KEYTERMS = [
    "Fieldwise",
    "nitrogen",
    "phosphorus",
    "potassium",
    "soil pH",
    "temperature",
    "humidity",
    "rainfall",
    "నత్రజని",
    "భాస్వరం",
    "పొటాషియం",
    "ఉష్ణోగ్రత",
    "తేమ",
    "వర్షపాతం",
    "नाइट्रोजन",
    "फॉस्फोरस",
    "पोटैशियम",
    "तापमान",
    "आर्द्रता",
    "वर्षा",
    "நைட்ரஜன்",
    "பாஸ்பரஸ்",
    "பொட்டாசியம்",
    "வெப்பநிலை",
    "ஈரப்பதம்",
    "மழை",
    "ಸಾರಜನಕ",
    "ರಂಜಕ",
    "ಪೊಟ್ಯಾಸಿಯಂ",
    "ತಾಪಮಾನ",
    "ಆರ್ದ್ರತೆ",
    "ಮಳೆ",
    "നൈട്രജൻ",
    "ഫോസ്ഫറസ്",
    "പൊട്ടാസ്യം",
    "താപനില",
    "ഈർപ്പം",
    "മഴ",
    "নাইট্রোজেন",
    "ফসফরাস",
    "পটাশিয়াম",
    "তাপমাত্রা",
    "আর্দ্রতা",
    "বৃষ্টি",
    "नायट्रोजन",
    "स्फुरद",
    "पालाश",
    "पाऊस",
]
SARVAM_STT_LANGUAGES = {
    "auto",
    "en-IN",
    "hi-IN",
    "bn-IN",
    "kn-IN",
    "ml-IN",
    "mr-IN",
    "or-IN",
    "pa-IN",
    "ta-IN",
    "te-IN",
    "gu-IN",
    "as-IN",
    "ur-IN",
    "ne-IN",
    "kok-IN",
    "ks-IN",
    "sd-IN",
    "sa-IN",
    "sat-IN",
    "mni-IN",
    "brx-IN",
    "mai-IN",
    "doi-IN",
}
SARVAM_TTS_SPEAKERS = {
    "bn-IN": "roopa_bn_conversational",
    "en-IN": "simran_en_conversation",
    "gu-IN": "pooja_gu_conversational",
    "hi-IN": "shubh_hi_customer",
    "kn-IN": "chaitra_kn_conversation",
    "mr-IN": "nilesh_mr_conversation",
    "pa-IN": "anand_pa_conversation",
    "ta-IN": "gokul_ta_narration",
    "te-IN": "kavitha_te_conversation",
}
MAX_SARVAM_REQUESTS_PER_MINUTE = 30


class SpeechRateLimiter:
    def __init__(self):
        self._requests: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def allow(self, client_ip: str) -> bool:
        now = time.monotonic()
        with self._lock:
            requests = self._requests[client_ip]
            while requests and now - requests[0] >= 60:
                requests.popleft()
            if len(requests) >= MAX_SARVAM_REQUESTS_PER_MINUTE:
                return False
            requests.append(now)
            return True


speech_rate_limiter = SpeechRateLimiter()


def _api_key() -> str:
    api_key = os.getenv("SARVAM_API_KEY", "").strip()
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="Fieldwise voice is temporarily unavailable.",
        )
    return api_key


def _websocket_url(language_code: str) -> str:
    if language_code not in SARVAM_STT_LANGUAGES:
        raise HTTPException(status_code=422, detail="Choose a Sarvam-supported speech language.")
    params = urlencode(
        {
            "language_code": language_code,
            "model": "saaras:v4",
            "stream_type": "fast",
            "mode": "transcribe",
            "endpointing": "manual",
            "encoding": "linear16",
            "sample_rate": "16000",
            "prompt": (
                "Fieldwise agriculture voice commands. Listen for crop and soil terms, "
                "especially nitrogen, phosphorus, potassium, pH, temperature, humidity, "
                "rainfall, and spoken numerical values."
            ),
            "keyterms": json.dumps(SARVAM_STT_KEYTERMS),
        }
    )
    return f"{SARVAM_STT_REALTIME_URL}?{params}"


async def proxy_sarvam_realtime(
    browser_socket: WebSocket,
    language_code: str,
    allowed_origins: list[str],
) -> None:
    origin = browser_socket.headers.get("origin")
    if origin and origin not in allowed_origins:
        await browser_socket.close(code=1008, reason="Origin is not allowed.")
        return
    await browser_socket.accept()
    try:
        api_key = _api_key()
        upstream_url = _websocket_url(language_code)
    except HTTPException as exc:
        await browser_socket.send_json({"event": "error", "message": exc.detail})
        await browser_socket.close(code=1011, reason="Sarvam voice is not configured.")
        return

    try:
        async with websockets.connect(
            upstream_url,
            additional_headers={"api-subscription-key": api_key},
            open_timeout=10,
            close_timeout=2,
            ping_interval=20,
            max_size=64 * 1024,
        ) as sarvam_socket:

            async def forward_audio_and_controls() -> None:
                while True:
                    message = await browser_socket.receive()
                    if message["type"] == "websocket.disconnect":
                        return
                    audio = message.get("bytes")
                    if audio is not None:
                        if len(audio) > 32 * 1024:
                            await browser_socket.send_json(
                                {
                                    "event": "error",
                                    "message": "Audio chunk exceeded the supported size.",
                                }
                            )
                            return
                        await sarvam_socket.send(
                            json.dumps(
                                {
                                    "event": "audio_input",
                                    "audio": base64.b64encode(audio).decode("ascii"),
                                }
                            )
                        )
                        continue

                    raw_text = message.get("text")
                    if raw_text is None:
                        continue
                    control = json.loads(raw_text)
                    if control.get("event") not in {
                        "speech_start",
                        "speech_end",
                        "flush",
                        "end",
                        "ping",
                    }:
                        await browser_socket.send_json(
                            {"event": "error", "message": "Unsupported speech control event."}
                        )
                        return
                    await sarvam_socket.send(json.dumps(control))
                    if control["event"] == "end":
                        return

            async def forward_sarvam_events() -> None:
                async for event in sarvam_socket:
                    if isinstance(event, bytes):
                        await browser_socket.send_bytes(event)
                    else:
                        await browser_socket.send_text(event)

            client_task = asyncio.create_task(forward_audio_and_controls())
            sarvam_task = asyncio.create_task(forward_sarvam_events())
            tasks = {client_task, sarvam_task}
            done, pending = await asyncio.wait(
                tasks,
                return_when=asyncio.FIRST_COMPLETED,
            )
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
            for task in done:
                exception = task.exception()
                if exception is not None:
                    raise exception
    except WebSocketDisconnect:
        pass
    except websockets.exceptions.InvalidStatus as exc:
        status_code = exc.response.status_code
        message = (
            "Fieldwise voice could not authenticate with its speech provider."
            if status_code in (401, 403)
            else f"Sarvam rejected the speech connection (HTTP {status_code})."
        )
        try:
            await browser_socket.send_json({"event": "error", "message": message})
        except (RuntimeError, WebSocketDisconnect):
            pass
    except (
        OSError,
        TimeoutError,
        websockets.exceptions.WebSocketException,
        json.JSONDecodeError,
    ):
        try:
            await browser_socket.send_json(
                {
                    "event": "error",
                    "message": "Sarvam speech connection failed. Check your connection and retry.",
                }
            )
        except (RuntimeError, WebSocketDisconnect):
            pass
    finally:
        if browser_socket.client_state == WebSocketState.CONNECTED:
            try:
                await browser_socket.close()
            except (RuntimeError, WebSocketDisconnect):
                pass


def _tts_payload(text: str, language_code: str) -> dict[str, str | float | bool | int]:
    speaker = SARVAM_TTS_SPEAKERS.get(language_code, "shubh")
    model = "bulbul:v4-flash" if language_code in SARVAM_TTS_SPEAKERS else "bulbul:v3"
    return {
        "text": text,
        "language_code": language_code,
        "model": model,
        "speaker": speaker,
        "output_audio_codec": "mp3",
        "output_audio_bitrate": "128k",
        "speech_sample_rate": 22050,
        "pace": 1.0,
        "enable_preprocessing": True,
    }


def _upstream_http_error(status_code: int) -> HTTPException:
    if status_code in (401, 403):
        return HTTPException(
            status_code=502,
            detail="Fieldwise voice could not authenticate with its speech provider.",
        )
    if status_code == 429:
        return HTTPException(
            status_code=429,
            detail="Sarvam voice is rate limited. Please try again shortly.",
        )
    if status_code in (502, 503, 504):
        return HTTPException(
            status_code=503,
            detail="Sarvam voice is temporarily unavailable. Please retry.",
        )
    return HTTPException(
        status_code=502,
        detail="Sarvam could not process the speech request.",
    )


async def stream_sarvam_speech(
    text: str,
    language_code: str,
) -> tuple[httpx.AsyncClient, httpx.Response]:
    api_key = _api_key()
    headers = {
        "api-subscription-key": api_key,
        "Content-Type": "application/json",
    }
    client = httpx.AsyncClient(
        timeout=httpx.Timeout(connect=10, read=45, write=10, pool=10)
    )
    try:
        request = client.build_request(
            "POST",
            SARVAM_TTS_STREAM_URL,
            headers=headers,
            json=_tts_payload(text, language_code),
        )
        response = await client.send(request, stream=True)
    except httpx.TimeoutException as exc:
        await client.aclose()
        raise HTTPException(
            status_code=504,
            detail="Sarvam speech generation timed out. Please retry.",
        ) from exc
    except httpx.RequestError as exc:
        await client.aclose()
        raise HTTPException(
            status_code=503,
            detail="Sarvam voice could not be reached. Check your connection and retry.",
        ) from exc

    if response.is_error:
        status_code = response.status_code
        await response.aread()
        await response.aclose()
        await client.aclose()
        raise _upstream_http_error(status_code)
    return client, response


async def close_sarvam_speech_stream(
    client: httpx.AsyncClient,
    response: httpx.Response,
) -> None:
    await response.aclose()
    await client.aclose()
