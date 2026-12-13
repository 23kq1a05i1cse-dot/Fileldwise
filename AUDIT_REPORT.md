# Fieldwise Full-Stack Audit

**Audit date:** 2026-12-13
**Repository state:** existing uncommitted changes were preserved. This baseline report was written before making audit-driven application changes.

## Executive summary

The application is running locally, the MySQL connection succeeds, and the FastAPI health endpoint responds. The frontend production build completes. At baseline, three code/configuration issues were confirmed and remediated: unbounded soil-report reads, cross-account chatbot storage, and the local cookie example mismatch. History pagination was also added.

The model/runtime version mismatch was resolved by pinning scikit-learn to the artifact's 1.9.1 version and restarting FastAPI with the project environment. History still has no search/filter controls. Admin/user-management and account role/status management are not implemented in the current data model or API.

No application code was changed before this report was created. External provider calls were not made, so Gemini, Sarvam, weather, and geocoding live-provider behavior remains unverified beyond mocked tests and configured-key presence.

## Scope inspected

- Frontend routing and page composition in [App.jsx](frontend/src/App.jsx), public landing/auth screens in [PublicPages.jsx](frontend/src/PublicPages.jsx), shared API setup in [api.js](frontend/src/api.js), and motion helpers in [Motion.jsx](frontend/src/Motion.jsx).
- Chat and voice UI/request handling in [Chatbot.jsx](frontend/src/Chatbot.jsx); soil-report upload and recommendation flow in [GeminiRecommendationTools.jsx](frontend/src/GeminiRecommendationTools.jsx); profile UI in [ProfilePage.jsx](frontend/src/ProfilePage.jsx); soil/fertilizer presentation in [SoilHealthFertilizerPanel.jsx](frontend/src/SoilHealthFertilizerPanel.jsx); crop catalog and image mappings/tests.
- FastAPI endpoints in [main.py](backend/main.py); authentication, database, models and schemas in [auth.py](backend/auth.py), [database.py](backend/database.py), [models.py](backend/models.py), and [schemas.py](backend/schemas.py).
- Prediction, analytics, season, soil-health and integration services in [services.py](backend/services.py), [analytics.py](backend/analytics.py), [seasons.py](backend/seasons.py), [soil_health.py](backend/soil_health.py), [weather.py](backend/weather.py), [gemini.py](backend/gemini.py), [chat.py](backend/chat.py), and [speech.py](backend/speech.py).
- MySQL schema in [init.sql](database/init.sql), setup/configuration in [README.md](README.md), [.env.example](.env.example), [requirements.txt](requirements.txt), and `frontend/package.json`; backend and frontend test suites; trained model metadata and training-script feature/label flow.

## Route, data-flow, and integration findings

- Frontend uses a custom history/path router, not React Router. Public `/` and `/welcome`, `/login`, and `/register` load directly. Private routes redirect to `/login` when unauthenticated. Browser smoke checks confirmed direct access to `/profile`, `/dashboard`, `/recommend`, `/history`, `/overview`, `/about`, `/workspace`, and `/predictions/1` resolves to the login page while signed out.
- All six public navbar section links resolve to existing section IDs. Desktop/mobile landing rendering was exercised; the 390px viewport had no horizontal overflow. All 22 public crop cards rendered, and the repository-level crop-image test confirmed corresponding local assets exist.
- Private frontend API calls use Axios with `withCredentials: true`, a 12-second timeout, and the configured API base URL. Direct `fetch` calls are used for chatbot, voice and report extraction flows.
- The backend has authenticated endpoints for profile, predictions, history, dashboard, analytics and soil-health/land-area data. History/profile/prediction ownership is filtered by the current user. The user schema has no role or account-status column; profile responses currently return `role: null` and `status: "active"`.
- The prediction service and loaded artifact both use the same seven feature names in the same order, and the artifact contains 22 classes. Prediction remains ML-only; Gemini is used for report extraction and the structured website agent, not crop inference.
- The API exposes no admin or user-management routes. Those capabilities cannot be verified because they are not implemented.
- `GET /api/health` is a liveness response (`{"status":"ok"}`), not a database-readiness check. A separate local `SELECT 1` against MySQL succeeded, and the expected `users`, `user_profiles`, and `prediction_history` tables are present.
- External integrations are configured locally by key presence, but no credentials or key values are included in this report. Provider calls were deliberately not made; external behavior is covered only by unit tests/mocks in this audit.

## Findings at audit baseline

### F-01 — Bound soil-report upload reads before buffering

**Severity:** Medium
**Status:** Fixed
**Evidence:** [main.py](backend/main.py:478) reads the entire uploaded file with `await file.read()` at line 487. [gemini.py](backend/gemini.py:29) defines a 10 MiB limit, but [extract_report](backend/gemini.py:620) checks it only after the route has already buffered the complete upload. The route is authenticated and rate-limited, but those controls do not bound the memory consumed by one oversized request.

**Impact:** An authenticated upload can consume memory proportional to its full request body before the existing 413 check runs.
**Correction:** The route now reads at most `MAX_IMAGE_BYTES + 1` bytes and returns 413 before calling Gemini. The service-level size validation remains as defense in depth. A regression test verifies the route rejects an oversized upload without invoking extraction.

### F-02 — Chat history is shared across browser accounts

**Severity:** Medium
**Status:** Fixed
**Evidence:** [Chatbot.jsx](frontend/src/Chatbot.jsx:18) uses fixed `fieldwise-chat-history` and `fieldwise-chat-conversation` keys. Messages and the backend conversation ID are loaded from and saved to those keys at lines 86–99 and 219–224. The app's logout flow in [App.jsx](frontend/src/App.jsx:1007) does not clear or scope chatbot storage.

**Impact:** On a shared browser, a later signed-in user can see prior chat messages and reuse that conversation context. The same browser-wide storage also mixes guest and authenticated conversations.
**Correction:** Chat history and conversation IDs now use separate authenticated-user and guest keys. The chatbot remounts on identity changes, and legacy unscoped keys are removed. A unit test verifies distinct key scopes; a browser check verified legacy-key removal and user-scoped storage.

### F-03 — Serialized model and runtime scikit-learn versions differ

**Severity:** Medium
**Status:** Fixed
**Evidence:** Loading [crop_recommendation_model.pkl](crop_recommendation_model.pkl) emitted scikit-learn `InconsistentVersionWarning`: artifact version 1.9.1 versus installed runtime 1.7.2. The model metadata reports the same seven features as [services.py](backend/services.py:10) and 22 trained labels. [requirements.txt](requirements.txt) does not pin scikit-learn.

**Impact:** scikit-learn does not guarantee pickle compatibility across versions; prediction behavior or loading can change with environment changes.
**Correction:** The repository's `.venv` already contains scikit-learn 1.9.1. [requirements.txt](requirements.txt) now pins `scikit-learn==1.9.1`; [README.md](README.md) records the artifact/runtime version. The local FastAPI process was restarted with the project environment. The project-environment model produced the same sample result (`rice`, confidence `0.5697`) without a version warning, `pip check` passed, and all 81 backend tests passed under that environment.

### F-04 — Example cookie setting conflicts with local HTTP setup guidance

**Severity:** Low
**Status:** Example configuration fixed; current local `.env` still inherits the secure default
**Evidence:** [.env.example](.env.example:10) sets `COOKIE_SECURE=true`; [README.md](README.md:37) says local HTTP development should set it to `false`. The current local `.env` omits this option, so [main.py](backend/main.py:129) applies the secure default. The app is currently accessed over HTTP on ports 5173/8000.

**Impact:** The sample configuration is ambiguous and can prevent session cookies from working in environments that reject `Secure` cookies over local HTTP. The current browser's handling of an actual login cookie was not tested with an account.
**Correction:** [.env.example](.env.example:10) now sets `COOKIE_SECURE=false` with a comment restricting that setting to local HTTP. Set it to `true` in HTTPS deployments. The existing ignored local `.env` was not changed.

### F-05 — History UI stops at the first 50 records

**Severity:** Low
**Status:** Pagination fixed; search/filter remains absent
**Evidence:** [App.jsx](frontend/src/App.jsx:300) requests `/history?limit=50`; [HistoryPage](frontend/src/App.jsx:2380) renders only the returned items and exposes refresh, but no pagination/search controls. The API supports `limit` and `offset` in [main.py](backend/main.py:591). Dashboard analytics separately loads the latest 100 records and labels those visualizations as limited to loaded records.

**Impact:** At baseline, users with more than 50 records could not reach older records. The page still has no search or filter controls.
**Correction:** History now requests the selected offset and displays previous/next controls with the current range and total. A browser check with intercepted API responses verified the first and next page ranges. Search is left as a product gap because the API has no search contract.

## Verified behavior and test evidence

- Backend: `python -m unittest discover -s backend/tests` — **81 tests passed** after adding the upload-size regression test.
- Frontend: `node --test frontend/src/*.test.js` from repository root — **9 tests passed** after adding chat-storage scope coverage.
- Production build: `cd frontend; npm run build` — **passed**. Vite reports a 573.00 kB minified main chunk (181.93 kB gzip), above its 500 kB advisory threshold.
- Runtime: FastAPI `/api/health` and Vite `/` returned HTTP 200; MySQL `SELECT 1` succeeded.
- Browser smoke checks: public welcome/landing, login/register form rendering, section target IDs, private-route redirects, 22 crop cards, mobile horizontal overflow, chatbot storage isolation, and history pagination with mocked API responses.
- Expected anonymous behavior: `/api/auth/me` returns 401 while signed out. The browser reports that status as a failed-resource console entry; the app catches it and continues to the public page.
- `git diff --check` reported no whitespace errors.

## Coverage limits and remaining checks

- No registration/login request was submitted and no test account or prediction data was created during the browser audit.
- Authenticated private-page workflows were not exercised in the browser; backend ownership, profile, auth, ML prediction and integration logic are covered by automated tests.
- No live Gemini, Sarvam, Open-Meteo or Nominatim request was issued. Their configuration is present, and backend tests cover mocked provider responses, validation and error paths.
- No frontend lint script or `npm test` script exists. The existing frontend tests are Node test-runner files.
- The health endpoint currently verifies process liveness only; readiness should be separately designed if an orchestrator needs dependency checks.

## Remediation record

- `backend/main.py`: bounded report upload reads and 413 response; backend suite **81 passed**.
- `frontend/src/Chatbot.jsx`, `frontend/src/chatStorage.js`, and `frontend/src/App.jsx`: identity-scoped chat storage and legacy-key cleanup; frontend suite **9 passed** and browser check passed.
- `frontend/src/App.jsx` and `frontend/src/styles.css`: history pagination using the existing API offset contract; browser check passed with mocked history data.
- `.env.example`: local HTTP cookie setting clarified; no secret values or live `.env` contents were changed.
- `requirements.txt` and `README.md`: pin/document scikit-learn 1.9.1, matching the serialized artifact. FastAPI was restarted with `.venv`; health returned HTTP 200; `pip check` passed; backend suite **81 passed**.
- History search/filter, absent admin/user-management API, and unmodeled account roles/status remain product gaps rather than safe audit-only fixes.
