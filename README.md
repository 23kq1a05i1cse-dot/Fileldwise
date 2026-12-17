# Fieldwise

Fieldwise helps farmers explore crop recommendations using soil and environmental conditions, review saved recommendations, and access practical agricultural guidance.

- Recommendations use nitrogen, phosphorus, potassium, temperature, humidity, pH, and rainfall values.
- Results show a recommendation confidence indicator, not a guarantee of suitability or yield.
- Crop recommendations use the existing trained model only. The model's confidence is displayed as a score, not a guarantee of agricultural suitability.
- Season selection is saved for reference; recommendations are based on the entered soil and environmental conditions.
- Fieldwise does not predict productivity or yield.
- Soil guidance avoids unsupported deficiency claims and unverified fertilizer rates. Product links are references, not prescriptions.

The Fieldwise frontend includes a first-visit welcome screen, a public landing page, one login page, public USER registration, and role-specific workspaces. ADMIN accounts receive administration, account-management, catalog, analytics, history, and profile pages; USER accounts receive crop recommendations, photo soil reports, the crop library, weather, fertilizer guidance, history, and profile pages. Saved prediction data remains scoped to the signed-in user.

Input validation rejects physically invalid values. Inputs outside the model's training distribution can still produce less reliable predictions; review the reported confidence and verify measurements with local agricultural guidance.

The recommendation form can use browser geolocation or search Indian locations by state, district, and town/village. Open-Meteo's non-commercial search and forecast APIs are called by the backend and do not require an API key. GPS coordinates are reverse-geocoded through OpenStreetMap Nominatim to populate locality, district, and state; the same location selection automatically fetches weather. Reverse-geocoded addresses are approximate and must be checked. Nominatim requests are user-triggered, cached, limited to at most one per second, and attributed in the UI. Set `REVERSE_GEOCODING_URL` in `.env` to switch to a compatible provider.

Current 2 m temperature and relative humidity are shown as Open-Meteo modeled current conditions; a farmer must opt in before copying them into the model fields. The displayed daily precipitation is forecast context only: it is stored separately and is never substituted for the model's `rainfall` input. Enter model rainfall and soil N/P/K/pH from a suitable measurement/report; soil values are never guessed or auto-filled.

Gemini remains available for photo-based soil-report extraction and the text-only structured website agent. It is not called by crop prediction.

The voice assistant supports speech input and spoken responses in multiple Indian languages, including English, Telugu, and Hindi. It can navigate Fieldwise and help with recommendation forms; microphone, network, and service errors are reported so users can retry.

## Project layout

```text
backend/                 Application services
frontend/                Fieldwise web application
frontend/public/         Fieldwise logo, favicon, landscape, and crop illustrations
requirements.txt         Python dependencies for local setup
requirements-test.txt    Dependencies for running tests
.env.example             Local development configuration template
```

Local setup requires the configured application services and database. Existing prediction records and users are retained. Startup applies additive schema changes; existing users are assigned the USER role and remain active. No account is automatically promoted to ADMIN.

Authentication uses an HttpOnly signed session cookie. Cross-site HTTPS deployments use `SameSite=None; Secure` so the Vercel frontend can send the cookie to the Render API; local HTTP development uses `SameSite=Lax` when `COOKIE_SECURE=false`. Public registration creates USER accounts only. An authenticated ADMIN can create USER or ADMIN accounts, manage roles and account status, and initiate one-time password resets. Reset links are shown once to the admin for delivery over a trusted channel; no email-delivery service is configured. Admin-only operations are also enforced by the backend APIs. Passwords are stored as salted PBKDF2 hashes. Set `FIELDWISE_AUTH_SECRET` to a random secret in `.env` so sessions remain valid across backend restarts. The cookie defaults to `Secure` in production; set `COOKIE_SECURE=false` only for local HTTP development. `FIELDWISE_CORS_ORIGINS` is a comma-separated allowlist for the frontend origins.

Season guidance varies by region and should be checked against local cropping practices. Gemini can extract reported values from an uploaded soil-report photo; extracted values should be verified before use.

## Windows setup (PowerShell)

Run commands from the project root:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

Install MySQL Server and ensure its service is running. Create the application's database with the MySQL client (enter your own MySQL password at the prompt):

```powershell
cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p < database\init.sql'
```

This assumes the standard MySQL Server 8.0 installation path; if yours differs, replace the executable path with your `mysql.exe` location. Enter your own MySQL password at the prompt. Copy `.env.example` to `.env`, then edit `.env` and set `MYSQL_USER` and `MYSQL_PASSWORD` to the MySQL account you want the application to use. Generate a session secret with:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Set the output as `FIELDWISE_AUTH_SECRET` in `.env`, and set `SARVAM_API_KEY` there to enable Sarvam speech recognition and speech playback. Set `GEMINI_API_KEY` to enable photo-based soil-report extraction and the text-only structured website agent; use a Gemini authorization key or a standard key restricted to the Generative Language API. Crop prediction does not call Gemini. Crop confidence is the Random Forest model's score and does not guarantee suitability. The checked-in model was serialized with scikit-learn 1.9.1; `requirements.txt` pins that runtime for prediction and model training. Quote the MySQL password in double quotes if it contains `#` or spaces. Adjust host, port, or `FIELDWISE_CORS_ORIGINS` only if your local setup differs. Do not commit `.env`; credentials are never included in source code. The backend also creates mapped tables and applies additive history migrations at startup.

### Manually designate the first administrator

Register the intended account through the public registration page first. Then, using a trusted MySQL administrator connection, promote only that explicitly selected account:

```sql
UPDATE users
SET role = 'ADMIN', session_version = session_version + 1
WHERE email = 'admin@example.com' AND role = 'USER';

SELECT ROW_COUNT();
```

Replace the example address with the intended account's exact email and verify that `ROW_COUNT()` is `1`. The session version increment signs that account out; sign in again to receive its ADMIN permissions. Do not run a broad update or promote an account without explicit authorization. Additional admins should be created through the authenticated Admin Management page.

## Run the application

Open two PowerShell terminals at the project root.

Terminal 1 — backend (activate `.venv` and make sure `.env` is configured):

```powershell
.\.venv\Scripts\Activate.ps1
python -m uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000
```

API schema documentation is disabled in this deployment.

Terminal 2 — frontend:

```powershell
cd .\frontend
npm install
npm run dev
```

Open the Vite URL printed in the terminal (normally <http://localhost:5173>). By default, the API uses the same hostname as the Vite page on port `8000`, so session cookies work for both `localhost` and `127.0.0.1`. Set `VITE_API_URL` in a `frontend/.env.local` file only if you use a different backend URL.

First visits open the welcome screen at `/`; **Get Started** opens the public landing page. Use its Login/Register links to create a USER account or sign in. The backend role determines the destination: ADMIN accounts go to `/admin` and USER accounts go to `/overview`. Private routes redirect signed-out visitors to `/login`; non-admins cannot access admin pages or APIs.

## Production deployment (DigitalOcean)

The recommended production layout is one DigitalOcean App Platform app with a static-site component for the Vite frontend and a Python web-service component for FastAPI, plus DigitalOcean Managed MySQL and a private Spaces bucket for profile photos. Use App Platform ingress to route `/api` to the backend and `/` to the frontend, and set the static site's `catchall_document` to `index.html` so direct navigation to frontend routes continues to work. This keeps the browser API and frontend same-origin.

App Platform's local filesystem is ephemeral. The backend uses the local profile-photo directory for development when no `SPACES_*` values are set; when all Spaces settings are configured, profile photos are stored in the private bucket and continue to be served through the authenticated API. Never make the bucket public. Before changing an existing deployment to Spaces, copy any existing `backend/uploads/profile-photos` objects into the bucket with their current generated filenames so profile records keep resolving.

### Build and runtime configuration

- Frontend component source directory: `frontend`; build command: `npm ci && npm run build`; output directory: `dist`; set build-time `VITE_API_URL=/api`.
- Backend component source directory: repository root; the Python buildpack installs `requirements.txt`; run command: `uvicorn backend.main:app --host 0.0.0.0 --port $PORT`; HTTP port: `8080`; health-check path: `/api/health`.
- `.python-version` pins the deployment runtime to the Python 3.11 series used by the local environment. The model was serialized with `scikit-learn==1.9.1`; do not change that pin without validating model loading and predictions.
- Configure App Platform ingress so `/api` (including `/api/voice/realtime`) reaches the backend and `/` reaches the static site. Configure the backend CORS allowlist with the exact public frontend origin; the app's same-origin routing avoids cross-site session-cookie issues.

### Production environment

Set these in the provider's environment-variable/secret settings, not in Git or a frontend `VITE_*` secret:

- Database: on Render, set `DATABASE_URL` to Aiven's MySQL connection URL using the `mysql+pymysql` driver (URL-encode reserved characters in credentials). Set `MYSQL_SSL_CA` to Aiven's CA certificate PEM or its path; if omitted, production uses the checked-in `backend/certs/ca.pem`. Relative certificate paths resolve from the repository root, and TLS certificate and hostname verification remain enabled. The application requires `DATABASE_URL` on Render and does not load local `.env` configuration there. Local development can use `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, and `MYSQL_DATABASE`.
- Sessions and browser access: generate a long random `FIELDWISE_AUTH_SECRET` and keep it stable across restarts; set `COOKIE_SECURE=true` and `FIELDWISE_CORS_ORIGINS` to the exact HTTPS site origin.
- Durable profile photos: set `SPACES_BUCKET`, `SPACES_REGION`, `SPACES_ENDPOINT_URL`, `SPACES_ACCESS_KEY_ID`, and `SPACES_SECRET_ACCESS_KEY` together. Use a bucket-scoped key and keep the bucket private.
- Supported AI features: set `GEMINI_API_KEY` and `SARVAM_API_KEY`; optionally set `GEMINI_MODEL`.
- Weather: the current Open-Meteo public endpoint does not require an API key. It is intended for non-commercial use and is rate-limited by IP; shared Render IPs can be limited earlier than expected. Forecast responses are cached by rounded coordinates for 30 minutes in the shared MySQL database, with a six-hour stale-data fallback. A MySQL advisory lock deduplicates provider fetches across Render workers and instances, and the provider cooldown is persisted in that same database across restarts. HTTP 429 responses honor `Retry-After` or use bounded exponential cooldown; there are no automatic provider retry loops. For sustained or commercial traffic, use an Open-Meteo subscription plan rather than retrying through the free endpoint.
- Geocoding: set `NOMINATIM_USER_AGENT` to an identifying Fieldwise application string and `NOMINATIM_REFERER` to the public site URL; include a real contact address in the user agent when available. Search and reverse results are cached, and requests are paced to at least 1.1 seconds apart within each backend process. Respect the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/); if Render runs multiple instances, use a shared rate limiter or a geocoding service with a production plan.

The backend's startup creates mapped tables and applies additive migrations, so first deploy against a fresh or backed-up database and use an account with the required schema permissions. Do not copy `.env` to the host. Register the intended first account, then deliberately promote only that account to ADMIN using the procedure above; public registration must remain USER-only. Password-reset links still require trusted manual delivery because no mail service is configured.

Before switching production traffic, verify `/api/health` (which checks MySQL readiness), a measured-input crop prediction, authenticated USER and ADMIN flows, profile-photo upload/read, frontend deep links, Gemini report extraction and website agent, Sarvam voice/TTS, weather/geocoding, and database migrations. Use real production credentials and real database records; do not seed dummy data. Back up the database before schema changes.

## Tests

Install the test dependencies and run the backend suite from the project root:

```powershell
python -m pip install -r requirements-test.txt
python -m unittest discover -s backend/tests
```
