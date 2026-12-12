# Fieldwise

Fieldwise helps farmers explore crop recommendations using soil and environmental conditions, review saved recommendations, and access practical agricultural guidance.

- Recommendations use nitrogen, phosphorus, potassium, temperature, humidity, pH, and rainfall values.
- Results show a recommendation confidence indicator, not a guarantee of suitability or yield.
- Season selection is saved for reference; recommendations are based on the entered soil and environmental conditions.
- Fieldwise does not predict productivity or yield.
- Soil guidance avoids unsupported deficiency claims and unverified fertilizer rates. Product links are references, not prescriptions.

The Fieldwise frontend includes a first-visit welcome screen, a public landing page, separate login and registration pages, and the existing recommendation, Overview, dashboard, history, and About views. Public pages do not require an account. Workspace and prediction data are available only after login; saved predictions and analytics are scoped to the signed-in user.

Input validation uses the observed min/max feature ranges in `Crop_recommendation.csv`; values outside those ranges are rejected rather than silently extrapolated.

The recommendation form can use browser geolocation or search Indian locations by state, district, and town/village. Open-Meteo's non-commercial search and forecast APIs are called by the backend and do not require an API key. GPS coordinates are reverse-geocoded through OpenStreetMap Nominatim to populate locality, district, and state; the same location selection automatically fetches weather. Reverse-geocoded addresses are approximate and must be checked. Nominatim requests are user-triggered, cached, limited to at most one per second, and attributed in the UI. Set `REVERSE_GEOCODING_URL` in `.env` to switch to a compatible provider.

Current 2 m temperature and relative humidity are shown as Open-Meteo modeled current conditions; a farmer must opt in before copying them into the model fields. The displayed daily precipitation is forecast context only: it is stored separately and is never substituted for the model's `rainfall` input. Enter model rainfall and soil N/P/K/pH from a suitable measurement/report; soil values are never guessed or auto-filled.

Optional crop discovery can provide additional possibilities with supporting sources. These suggestions are exploratory and do not guarantee crop suitability, yield, or profit. If discovery is unavailable, the original recommendation remains accessible.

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

Local setup requires the configured application services and database. Existing prediction records are retained, and private history is scoped to the signed-in account.

Authentication uses an HttpOnly, SameSite=Lax signed session cookie. Set `FIELDWISE_AUTH_SECRET` to a random secret in `.env` so sessions remain valid across backend restarts. The cookie defaults to `Secure` in production; set `COOKIE_SECURE=false` only for local HTTP development. `FIELDWISE_CORS_ORIGINS` is a comma-separated allowlist for the frontend origins.

Season guidance varies by region and should be checked against local cropping practices. Soil report upload/extraction is not enabled; verified report values can be entered manually.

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

Set the output as `FIELDWISE_AUTH_SECRET` in `.env`, and set `SARVAM_API_KEY` there to enable Sarvam speech recognition and speech playback. Set `GEMINI_API_KEY` if you want to use Gemini-powered crop discovery and the text-only structured website agent. Quote the MySQL password in double quotes if it contains `#` or spaces. Adjust host, port, or `FIELDWISE_CORS_ORIGINS` only if your local setup differs. Do not commit `.env`; credentials are never included in source code. The backend also creates mapped tables and applies the additive history migration at startup.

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

First visits open the welcome screen at `/`; **Get Started** opens the public landing page. Use its Login/Register links to create an account. Successful authentication redirects to `/workspace`; private workspace routes redirect to `/login` when signed out.

## Tests

Install the test dependencies and run the backend suite from the project root:

```powershell
python -m pip install -r requirements-test.txt
python -m unittest discover -s backend/tests
```
