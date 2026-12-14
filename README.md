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

Authentication uses an HttpOnly, SameSite=Lax signed session cookie. Public registration creates USER accounts only. An authenticated ADMIN can create USER or ADMIN accounts, manage roles and account status, and initiate one-time password resets. Reset links are shown once to the admin for delivery over a trusted channel; no email-delivery service is configured. Admin-only operations are also enforced by the backend APIs. Passwords are stored as salted PBKDF2 hashes. Set `FIELDWISE_AUTH_SECRET` to a random secret in `.env` so sessions remain valid across backend restarts. The cookie defaults to `Secure` in production; set `COOKIE_SECURE=false` only for local HTTP development. `FIELDWISE_CORS_ORIGINS` is a comma-separated allowlist for the frontend origins.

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

Set the output as `FIELDWISE_AUTH_SECRET` in `.env`, and set `SARVAM_API_KEY` there to enable Sarvam speech recognition and speech playback. Set `GEMINI_API_KEY` to enable photo-based soil-report extraction and the text-only structured website agent; crop prediction does not call Gemini. Crop confidence is the Random Forest model's score and does not guarantee suitability. The checked-in model was serialized with scikit-learn 1.9.1; `requirements.txt` pins that runtime for prediction and model training. Quote the MySQL password in double quotes if it contains `#` or spaces. Adjust host, port, or `FIELDWISE_CORS_ORIGINS` only if your local setup differs. Do not commit `.env`; credentials are never included in source code. The backend also creates mapped tables and applies additive history migrations at startup.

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

## Tests

Install the test dependencies and run the backend suite from the project root:

```powershell
python -m pip install -r requirements-test.txt
python -m unittest discover -s backend/tests
```
