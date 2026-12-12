# Fieldwise Agricultural Crop Recommendation System

Local full-stack application with a React/Vite frontend, FastAPI backend, MySQL persistence, and the project's tuned Random Forest crop classifier.

## What this model does

- Predicts one crop label from the existing 22-class dataset using the seven inputs `N`, `P`, `K`, `temperature`, `humidity`, `ph`, and `rainfall`.
- Returns the largest class probability as a model score. It is not calibrated certainty.
- Detects a configurable regional Kharif, Rabi, or Zaid season and records the farmer's selected season as metadata only. The training dataset has no season labels, so the model does not evaluate seasonal suitability.
- Does **not** predict productivity or yield. There is no yield target in the current dataset. A future yield feature requires an appropriate productivity dataset and a separately trained and validated regression model.
- The prediction result includes an evidence-limited soil panel. N/P/K are displayed on the model-input scale because their lab units and test methods are not saved; they are not classified as deficient or excessive. pH is described only as acidic, neutral, or alkaline. Crop/state fertilizer rates, total quantities, and prices are withheld unless verified data is available. Manufacturer product links are references, not prescriptions.

The Fieldwise frontend includes a first-visit welcome screen, a public landing page, separate login and registration pages, and the existing recommendation, Overview, dashboard, history, and About views. Public pages do not require an account. Workspace and prediction data are available only after login; saved predictions and analytics are scoped to the signed-in user.

Input validation uses the observed min/max feature ranges in `Crop_recommendation.csv`; values outside those ranges are rejected rather than silently extrapolated.

The recommendation form can use browser geolocation or search Indian locations by state, district, and town/village. Open-Meteo's non-commercial search and forecast APIs are called by the backend and do not require an API key. GPS coordinates are reverse-geocoded through OpenStreetMap Nominatim to populate locality, district, and state; the same location selection automatically fetches weather. Reverse-geocoded addresses are approximate and must be checked. Nominatim requests are user-triggered, cached, limited to at most one per second, and attributed in the UI. Set `REVERSE_GEOCODING_URL` in `.env` to switch to a compatible provider.

Current 2 m temperature and relative humidity are shown as Open-Meteo modeled current conditions; a farmer must opt in before copying them into the model fields. The displayed daily precipitation is forecast context only: it is stored separately and is never substituted for the model's `rainfall` input. Enter model rainfall and soil N/P/K/pH from a suitable measurement/report; soil values are never guessed or auto-filled.

AI-assisted crop discovery is a separate, optional research step; the existing Random Forest and its 22 classes remain unchanged. The form always saves the original model prediction first. Discovery runs when selected, or automatically when the model's highest class probability is below 50%; this is an exploratory trigger, not a validated reliability threshold. Gemini uses Google Search grounding with stateless requests, and the UI only displays crops linked to source URLs returned by Gemini's grounding citations. If grounding or verifiable sources are unavailable, the saved model result remains available and an explicit error is shown. AI suggestions are not saved as Random Forest predictions and do not guarantee crop suitability, yield, or profit. Set `GEMINI_API_KEY` in `.env` to enable this feature.

## Project layout

```text
backend/                 FastAPI routes, weather/geocoding and season services, schemas and database
backend/season_calendar.json
                         Editable regional Kharif/Rabi/Zaid calendar defaults
database/init.sql        MySQL database and table creation
frontend/                Fieldwise Vite + React application
frontend/public/         Original Fieldwise logo, favicon, landscape and crop illustrations
Crop_recommendation.csv  Existing training dataset (unchanged)
agricultural_crop_recommendation_system_using_ai_driven_productivity_and_seasonal_data_.py
requirements.txt         Python dependencies
requirements-test.txt    Python dependencies for backend tests
.env.example             Local MySQL/API configuration template
```

The trained `crop_recommendation_model.pkl` artifact is included so the backend can load the classifier without retraining. The training script can regenerate it from the included dataset. FastAPI startup requires the trained model and a reachable configured MySQL database. On startup, it creates the `users` table and updates existing `prediction_history` tables additively with nullable location/weather and land-area metadata and a nullable owner column. Existing records are retained; legacy records without an owner remain unassigned and are not exposed to newly registered accounts.

Authentication uses an HttpOnly, SameSite=Lax signed session cookie. Set `FIELDWISE_AUTH_SECRET` to a random secret in `.env` so sessions remain valid across backend restarts. `COOKIE_SECURE=false` is for local HTTP only; set it to `true` when the app is served over HTTPS. `FIELDWISE_CORS_ORIGINS` is a comma-separated allowlist for the frontend origins.

Season windows are editable by region in `backend/season_calendar.json`, and states/union territories are mapped to those regions in the same file. These are configurable defaults, not district-level agronomic advice; review them against local cropping practices. The season detector uses the weather provider's local date after a weather fetch, or the farmer's browser date before then. Soil report upload/extraction is not enabled; the modular soil fields can accept verified report values manually.

## Windows setup (PowerShell)

Run commands from the project root:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
python .\agricultural_crop_recommendation_system_using_ai_driven_productivity_and_seasonal_data_.py
```

Training performs the existing evaluation and grid search and can take several minutes. It also opens the existing Matplotlib charts. Successful completion writes `crop_recommendation_model.pkl` in the project root.

Install MySQL Server and ensure its service is running. Create the database and history table with the MySQL client (enter your own MySQL password at the prompt):

```powershell
cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p < database\init.sql'
```

This assumes the standard MySQL Server 8.0 installation path; if yours differs, replace the executable path with your `mysql.exe` location. Enter your own MySQL password at the prompt. Copy `.env.example` to `.env`, then edit `.env` and set `MYSQL_USER` and `MYSQL_PASSWORD` to the MySQL account you want the application to use. Generate a session secret with:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Set the output as `FIELDWISE_AUTH_SECRET` in `.env`. Quote the MySQL password in double quotes if it contains `#` or spaces. Adjust host, port, or `FIELDWISE_CORS_ORIGINS` only if your local setup differs. Do not commit `.env`; credentials are never included in source code. The backend also creates mapped tables and applies the additive history migration at startup.

## Run the application

Open two PowerShell terminals at the project root.

Terminal 1 — backend (activate `.venv` and make sure `.env` is configured):

```powershell
.\.venv\Scripts\Activate.ps1
python -m uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000
```

API docs: <http://127.0.0.1:8000/docs>

Terminal 2 — frontend:

```powershell
cd .\frontend
npm install
npm run dev
```

Open the Vite URL printed in the terminal (normally <http://localhost:5173>). By default, the API uses the same hostname as the Vite page on port `8000`, so session cookies work for both `localhost` and `127.0.0.1`. Set `VITE_API_URL` in a `frontend/.env.local` file only if you use a different backend URL.

First visits open the welcome screen at `/`; **Get Started** opens the public landing page. Use its Login/Register links to create an account. Successful authentication redirects to `/workspace`; private workspace routes redirect to `/login` when signed out.

## API

- `GET /api/health` — API process status
- `POST /api/chat` — Fieldwise assistant; recent context is capped at two turns, and standalone non-time-sensitive answers are cached in memory for up to 10 minutes
- `POST /api/auth/register`, `POST /api/auth/login` — create an account or start a session
- `GET /api/auth/me`, `POST /api/auth/logout` — inspect or end the current session
- `GET /api/locations/search?q=Mysuru%2C%20Karnataka` — Open-Meteo location matches filtered to India
- `GET /api/locations/reverse?latitude=15.43&longitude=80.04` — OpenStreetMap address details for GPS coordinates
- `GET /api/weather?latitude=12.3&longitude=76.6` — current temperature/humidity/condition code and the separate daily precipitation forecast
- `GET /api/seasons/detect?state=Karnataka&as_of=2026-12-10` — regional calendar result (date is optional)
- `POST /api/predictions` — authenticated; validates inputs, predicts, and stores the real prediction for the current user
- `POST /api/predictions/{record_id}/crop-discovery` — authenticated; uses the saved model inputs and Google Search-grounded Gemini research to return cited alternatives outside the trained classes
- `GET /api/history?limit=20&offset=0` — authenticated; newest predictions belonging to the current user
- `GET /api/history/{record_id}` — authenticated; one of the current user's records by database ID
- `GET /api/history/{record_id}/soil-health` — authenticated; evidence-limited N/P/K and pH display plus verified manufacturer product references; does not invent fertilizer rates
- `POST /api/history/{record_id}/land-area` — authenticated; save a positive acre/hectare value with the current user's prediction record
- `GET /api/dashboard` — authenticated; counts, crop/season distributions, and aggregate metrics from the current user's records
- `GET /api/analytics/time?timezone=Asia%2FKolkata` — authenticated; daily, monthly, and yearly counts for the current user, with optional inclusive date range and previous-period comparison

Prediction request example:

```json
{
  "N": 90,
  "P": 42,
  "K": 43,
  "temperature": 20.8,
  "humidity": 82.0,
  "ph": 6.5,
  "rainfall": 202.9,
  "season": "Monsoon"
}
```

Location, weather snapshot, and selected season can be included with the prediction request. `weather_daily_precipitation_mm` is kept separate from `rainfall`. The classifier still receives exactly `N`, `P`, `K`, `temperature`, `humidity`, `ph`, and `rainfall`, in the existing order. Season is never passed to the classifier. History/dashboard contain only actual predictions successfully saved to MySQL; there are no seeded or mock records.

## Tests

Install the test dependencies and run the backend suite from the project root:

```powershell
python -m pip install -r requirements-test.txt
python -m unittest discover -s backend/tests
```
