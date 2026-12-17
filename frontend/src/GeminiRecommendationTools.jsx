import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CalendarDays,
  Camera,
  Check,
  Cloud,
  CloudRain,
  CloudSun,
  Droplets,
  Image,
  LoaderCircle,
  LocateFixed,
  MapPin,
  RefreshCw,
  Search,
  Sparkles,
  Thermometer,
  Upload,
  UserRound,
  Wheat,
  Wind,
  X,
} from "lucide-react";
import "./gemini-tools.css";
import {
  geographicLabelsMatch,
  weatherDescription,
  weatherFreshnessLabel,
} from "./weatherUtils.js";
import { API_BASE_URL } from "./api.js";
const PARAMETER_FIELDS = [
  ["N", "Nitrogen (N)", "0–140"],
  ["P", "Phosphorus (P)", "5–145"],
  ["K", "Potassium (K)", "5–205"],
  ["temperature", "Temperature", "8.83–43.68 °C"],
  ["humidity", "Humidity", "14.26–99.98%"],
  ["ph", "Soil pH", "3.50–9.94"],
  ["rainfall", "Rainfall", "20.21–298.56 mm"],
];
const PARAMETER_RANGES = {
  N: [0, 140],
  P: [5, 145],
  K: [5, 205],
  temperature: [8.825674745, 43.67549305],
  humidity: [14.25803981, 99.98187601],
  ph: [3.504752314, 9.93509073],
  rainfall: [20.21126747, 298.5601175],
};

function isComplete(values) {
  return PARAMETER_FIELDS.every(([key]) => {
    const value = Number(values[key]);
    const [minimum, maximum] = PARAMETER_RANGES[key];
    return values[key] !== null && values[key] !== "" &&
      Number.isFinite(value) && value >= minimum && value <= maximum;
  });
}

function isValueInRange(key, value) {
  const [minimum, maximum] = PARAMETER_RANGES[key];
  const numericValue = Number(value);
  return Number.isFinite(numericValue) && numericValue >= minimum && numericValue <= maximum;
}

function hasOutOfRangeValues(values) {
  return PARAMETER_FIELDS.some(([key]) =>
    values[key] != null && values[key] !== "" && !isValueInRange(key, values[key])
  );
}

function normalizeValues(values = {}) {
  return Object.fromEntries(
    PARAMETER_FIELDS.map(([key]) => [key, values[key] ?? null])
  );
}

function ExtractedValuesForm({ values, confidence, missing, sources, onChange, disabled }) {
  return (
    <div className="gemini-extracted-grid">
      {PARAMETER_FIELDS.map(([key, label, range]) => {
        const unavailable = values[key] === null || values[key] === "";
        return (
          <label key={key} className={unavailable ? "is-unavailable" : ""}>
            <span>{label}</span>
            <input
              type="number"
              step="any"
              value={values[key] ?? ""}
              placeholder={unavailable ? "Unavailable" : ""}
              disabled={disabled}
              onChange={(event) => {
                const value = event.target.value;
                onChange(key, value === "" ? null : Number(value));
              }}
            />
            <small>
              {unavailable
                ? "Missing — enter manually"
                : `${range} · ${[
                    sources?.[key],
                    confidence?.[key] != null ? `${Math.round(confidence[key] * 100)}% confidence` : "",
                  ].filter(Boolean).join(" · ") || "Verify value"}`}
            </small>
          </label>
        );
      })}
      {missing?.length > 0 && (
        <p className="gemini-missing-note">
          <AlertCircle size={15} aria-hidden="true" />
          Missing: {missing.join(", ")}. Enter them manually before recommending.
        </p>
      )}
    </div>
  );
}

export default function GeminiRecommendationTools({
  states = [],
  loading,
  onSubmitValues,
  onDetectLocation,
  onSearchLocation,
  onResolveLocation,
  onDetectSeason,
  children,
  forceManualVersion,
  startPhotoMethod = false,
}) {
  const [method, setMethod] = useState("manual");
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState("");
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [photoDragActive, setPhotoDragActive] = useState(false);
  const [photoExtracted, setPhotoExtracted] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [photoWarnings, setPhotoWarnings] = useState([]);
  const [photoReportMetadata, setPhotoReportMetadata] = useState({
    farmerName: "",
    sampleDate: "",
  });
  const [photoValues, setPhotoValues] = useState(normalizeValues());
  const [photoConfidence, setPhotoConfidence] = useState({});
  const [photoMissing, setPhotoMissing] = useState([]);
  const [photoUnits, setPhotoUnits] = useState({});
  const [photoSources, setPhotoSources] = useState({});
  const [photoLocation, setPhotoLocation] = useState({
    name: "",
    state: "",
    district: "",
    latitude: null,
    longitude: null,
    source: "",
  });
  const [photoLocationOptions, setPhotoLocationOptions] = useState([]);
  const [photoLocationLoading, setPhotoLocationLoading] = useState(false);
  const [photoLocationNote, setPhotoLocationNote] = useState("");
  const [photoWeather, setPhotoWeather] = useState(null);
  const [photoSeason, setPhotoSeason] = useState("");
  const [photoSeasonSource, setPhotoSeasonSource] = useState("");
  const [photoSeasonNote, setPhotoSeasonNote] = useState("");
  const [submitError, setSubmitError] = useState("");
  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);

  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
    };
  }, [photoPreview]);

  useEffect(() => {
    if (forceManualVersion) setMethod("manual");
  }, [forceManualVersion]);

  useEffect(() => {
    if (startPhotoMethod) setMethod("photo");
  }, [startPhotoMethod]);

  function resetPhotoAnalysis() {
    setPhotoExtracted(false);
    setPhotoValues(normalizeValues());
    setPhotoConfidence({});
    setPhotoMissing([]);
    setPhotoUnits({});
    setPhotoSources({});
    setPhotoWarnings([]);
    setPhotoReportMetadata({ farmerName: "", sampleDate: "" });
    setPhotoLocation({
      name: "",
      state: "",
      district: "",
      latitude: null,
      longitude: null,
      source: "",
    });
    setPhotoLocationOptions([]);
    setPhotoLocationLoading(false);
    setPhotoLocationNote("");
    setPhotoWeather(null);
    setPhotoSeason("");
    setPhotoSeasonSource("");
    setPhotoSeasonNote("");
    setPhotoError("");
    setSubmitError("");
  }

  function handlePhoto(file) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setPhotoError("Choose a JPEG, PNG, or WebP soil-report image.");
      return;
    }
    resetPhotoAnalysis();
    setPhotoError("");
    setPhotoWarnings([]);
    setPhotoFile(file);
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoPreview(URL.createObjectURL(file));
  }

  function applyPhotoContext(
    context,
    {
      baseValues = photoValues,
      baseSources = photoSources,
      reportSeason = "",
      forceSeason = false,
    } = {}
  ) {
    setPhotoLocation(context.location);
    setPhotoWeather(context.weather);
    setPhotoLocationOptions([]);
    setPhotoLocationNote(context.warnings?.join(" ") || "");

    const values = { ...baseValues };
    const sources = { ...baseSources };
    const weatherSource = context.weather?.cache_status === "stale"
      ? "WeatherAPI.com cached (provider unavailable)"
      : context.weather?.cache_status === "cached"
        ? "WeatherAPI.com cached"
        : "WeatherAPI.com current";
    for (const key of ["temperature", "humidity"]) {
      if (sources[key]?.startsWith("WeatherAPI.com")) {
        values[key] = null;
        delete sources[key];
      }
    }

    const weatherValues = [
      ["temperature", context.weather?.temperature_2m, weatherSource],
      ["humidity", context.weather?.relative_humidity_2m, weatherSource],
    ];
    const weatherWarnings = [];
    for (const [key, weatherValue, source] of weatherValues) {
      if (values[key] != null || weatherValue == null) continue;
      const numericValue = Number(weatherValue);
      if (!isValueInRange(key, numericValue)) {
        weatherWarnings.push(`${key} from current weather is outside the model input range and was not filled.`);
        continue;
      }
      values[key] = numericValue;
      sources[key] = source;
    }
    setPhotoValues(values);
    setPhotoSources(sources);
    if (reportSeason) {
      setPhotoSeason(reportSeason);
      setPhotoSeasonSource("Soil report");
      setPhotoSeasonNote("Season explicitly listed in the uploaded report.");
    } else if (
      (forceSeason || !["Manual", "Soil report"].includes(photoSeasonSource)) &&
      context.season
    ) {
      setPhotoSeason(context.season);
      setPhotoSeasonSource("Regional calendar");
      setPhotoSeasonNote(context.seasonNote || "State-level regional calendar; verify local practice.");
    } else if (
      forceSeason ||
      (!context.season && !["Manual", "Soil report"].includes(photoSeasonSource))
    ) {
      setPhotoSeason("");
      setPhotoSeasonSource("");
      setPhotoSeasonNote(context.seasonNote || "No reliable regional season is available; choose manually.");
    }
    if (weatherWarnings.length) {
      setPhotoLocationNote((current) => [current, ...weatherWarnings].filter(Boolean).join(" "));
    }
  }

  function changePhotoLocation(key, value) {
    setPhotoLocation((current) => ({
      ...current,
      [key]: value,
      latitude: null,
      longitude: null,
      source: "Manual",
    }));
    setPhotoWeather(null);
    setPhotoLocationOptions([]);
    setPhotoLocationNote("Location changed. Search for the place to load its weather and coordinates.");
    const values = { ...photoValues };
    const sources = { ...photoSources };
    for (const weatherKey of ["temperature", "humidity"]) {
      if (sources[weatherKey]?.startsWith("WeatherAPI.com")) {
        values[weatherKey] = null;
        delete sources[weatherKey];
      }
    }
    setPhotoValues(values);
    setPhotoSources(sources);
    if (key === "state" && photoSeasonSource === "Regional calendar") {
      setPhotoSeason("");
      setPhotoSeasonSource("");
      setPhotoSeasonNote("");
    }
  }

  async function searchPhotoPlace(queryOverride, settings = {}) {
    const {
      enteredLocation = photoLocation,
      ...contextOptions
    } = settings;
    const searchText = queryOverride || [
      enteredLocation.name,
      enteredLocation.district,
      enteredLocation.state,
    ].filter(Boolean).join(", ");
    if (searchText.trim().length < 2) {
      setPhotoLocationNote("Enter a village, city, or district before searching.");
      return;
    }
    setPhotoLocationLoading(true);
    setPhotoLocationNote("");
    try {
      const options = await onSearchLocation(searchText.trim().slice(0, 120));
      setPhotoLocationOptions(options);
      if (!options.length) {
        setPhotoLocationNote("No matching place was found. Check the spelling or enter a nearby town.");
        if (contextOptions.forceSeason && enteredLocation.state && !contextOptions.reportSeason) {
          await detectPhotoSeasonForState(enteredLocation.state, true);
        }
      } else {
        const matchingAdmin = options.filter((option) =>
          (!enteredLocation.state || (
            option.admin1 && geographicLabelsMatch(enteredLocation.state, option.admin1)
          )) &&
          (!enteredLocation.district || (
            option.admin2 && geographicLabelsMatch(enteredLocation.district, option.admin2)
          ))
        );
        const exactNames = matchingAdmin.filter((option) =>
          enteredLocation.name && geographicLabelsMatch(enteredLocation.name, option.name)
        );
        const resolvedOption = exactNames.length === 1
          ? exactNames[0]
          : options.length === 1 && matchingAdmin.length === 1
            ? matchingAdmin[0]
            : null;
        if (resolvedOption) {
          const context = await onResolveLocation(resolvedOption, enteredLocation);
          applyPhotoContext(context, contextOptions);
        } else {
          setPhotoLocationNote("Choose the matching place to confirm its coordinates.");
          if (contextOptions.forceSeason && enteredLocation.state && !contextOptions.reportSeason) {
            await detectPhotoSeasonForState(enteredLocation.state, true);
          }
        }
      }
    } catch (error) {
      setPhotoLocationNote(error instanceof Error ? error.message : "Place search failed. Enter the location manually.");
      if (contextOptions.forceSeason && enteredLocation.state && !contextOptions.reportSeason) {
        await detectPhotoSeasonForState(enteredLocation.state, true);
      }
    } finally {
      setPhotoLocationLoading(false);
    }
  }

  async function choosePhotoPlace(option) {
    setPhotoLocationLoading(true);
    setPhotoLocationNote("");
    try {
      const context = await onResolveLocation(option, photoLocation);
      applyPhotoContext(context);
    } catch (error) {
      setPhotoLocationNote(error instanceof Error ? error.message : "Could not load this place.");
    } finally {
      setPhotoLocationLoading(false);
    }
  }

  async function detectPhotoPlace() {
    setPhotoLocationLoading(true);
    setPhotoLocationNote("");
    try {
      const context = await onDetectLocation();
      applyPhotoContext(context);
    } catch (error) {
      setPhotoLocationNote(error instanceof Error ? error.message : "Location detection failed. Enter a place manually.");
    } finally {
      setPhotoLocationLoading(false);
    }
  }

  async function detectPhotoSeasonForState(state, force = false) {
    if (!state || (!force && (photoSeasonSource === "Soil report" || photoSeasonSource === "Manual"))) return;
    try {
      const data = await onDetectSeason(state);
      setPhotoSeason(data.detected_season || "");
      setPhotoSeasonSource(data.detected_season ? "Regional calendar" : "");
      setPhotoSeasonNote(data.note || "No reliable season found; choose manually.");
    } catch {
      setPhotoSeasonNote("Regional season detection failed; choose manually.");
    }
  }

  async function extractPhoto() {
    if (!photoFile) {
      setPhotoError("Choose or capture a soil-test report photograph.");
      return;
    }
    setPhotoProcessing(true);
    setPhotoError("");
    try {
      const formData = new FormData();
      formData.append("file", photoFile);
      const response = await fetch(`${API_BASE_URL}/gemini/report`, {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Report extraction failed.");
      setPhotoExtracted(true);
      const extractedValues = normalizeValues(data.values);
      const extractedSources = Object.fromEntries(
        PARAMETER_FIELDS.map(([key]) => [key, extractedValues[key] == null ? "" : "Soil report"])
      );
      const reportLocation = {
        name: data.village || data.city || data.location || "",
        state: data.state || "",
        district: data.district || "",
        latitude: null,
        longitude: null,
        source: [data.state, data.district, data.location].some(Boolean) ? "Soil report" : "",
      };
      setPhotoValues(extractedValues);
      setPhotoSources(extractedSources);
      setPhotoReportMetadata({
        farmerName: data.farmer_name || "",
        sampleDate: data.sample_date || "",
      });
      setPhotoConfidence(data.confidence || {});
      setPhotoMissing(data.missing_parameters || []);
      setPhotoWarnings(data.warnings || []);
      setPhotoUnits(data.units || {});
      setPhotoLocation(reportLocation);
      setPhotoLocationOptions([]);
      setPhotoWeather(null);
      setPhotoLocationNote("");
      if (data.season) {
        setPhotoSeason(data.season);
        setPhotoSeasonSource("Soil report");
        setPhotoSeasonNote("Season explicitly listed in the uploaded report.");
      } else {
        setPhotoSeason("");
        setPhotoSeasonSource("");
        setPhotoSeasonNote("");
      }

      if (!reportLocation.state && !reportLocation.district && !reportLocation.name) {
        setPhotoLocationLoading(true);
        try {
          const context = await onDetectLocation();
          applyPhotoContext(context, {
            baseValues: extractedValues,
            baseSources: extractedSources,
            reportSeason: data.season || "",
            forceSeason: true,
          });
        } catch (locationError) {
          setPhotoLocationNote(locationError instanceof Error
            ? locationError.message
            : "Location unavailable. Enter a place manually.");
        } finally {
          setPhotoLocationLoading(false);
        }
      } else if (reportLocation.name || reportLocation.district) {
        setPhotoLocationLoading(true);
        try {
          await searchPhotoPlace([
            reportLocation.name,
            reportLocation.district,
            reportLocation.state,
          ].filter(Boolean).join(", "), {
            enteredLocation: reportLocation,
            baseValues: extractedValues,
            baseSources: extractedSources,
            reportSeason: data.season || "",
            forceSeason: !data.season,
          });
        } finally {
          setPhotoLocationLoading(false);
        }
      } else if (reportLocation.state) {
        setPhotoLocationNote("The report contains a state but no precise place. Add a village or city and search for coordinates.");
        await detectPhotoSeasonForState(reportLocation.state, !data.season);
      } else {
        setPhotoLocationNote("The report has partial location details. Add the state and a village or city, then search.");
      }
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : "Report extraction failed.");
    } finally {
      setPhotoProcessing(false);
    }
  }

  async function confirmPhotoRecommendation() {
    setSubmitError("");
    if (!photoLocation.state || photoLocation.latitude == null || photoLocation.longitude == null) {
      setSubmitError("Resolve a state and place before recommending. Use GPS or search for the location.");
      return;
    }
    if (!isComplete(photoValues)) {
      setSubmitError("Enter all seven values within the model's valid ranges before recommending.");
      return;
    }
    try {
      await onSubmitValues(photoValues, {
        location: photoLocation,
        season: photoSeason || null,
        weather: photoWeather,
      });
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Recommendation failed.");
    }
  }

  return (
    <div className="gemini-recommendation-tools">
      <div className="gemini-method-grid">
        <button
          type="button"
          className={method === "manual" ? "active" : ""}
          onClick={() => setMethod("manual")}
        >
          <span><Sparkles size={21} aria-hidden="true" /></span>
          <div><b>Manual Recommendation</b><small>Enter the seven parameters</small></div>
          {method === "manual" && <Check size={18} aria-hidden="true" />}
        </button>
        <button
          type="button"
          className={method === "photo" ? "active" : ""}
          onClick={() => setMethod("photo")}
        >
          <span><Image size={21} aria-hidden="true" /></span>
          <div><b>Photo-Based Recommendation</b><small>Upload or capture a soil report</small></div>
          {method === "photo" && <Check size={18} aria-hidden="true" />}
        </button>
      </div>

      {method === "manual" ? children : (
        <section
          className={`gemini-photo-panel glow-frame${photoDragActive ? " is-drag-active" : ""}`}
          aria-label="Photo-based recommendation"
          onDragEnter={(event) => {
            event.preventDefault();
            if (!photoProcessing) setPhotoDragActive(true);
          }}
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = photoProcessing ? "none" : "copy";
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setPhotoDragActive(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            setPhotoDragActive(false);
            if (!photoProcessing && event.dataTransfer.files?.[0]) handlePhoto(event.dataTransfer.files[0]);
          }}
        >
          <div className="gemini-panel-heading">
            <div><b>Analyze a soil-test report</b><small>AI extracts visible values for you to review before requesting a crop recommendation.</small></div>
          </div>
          <div className="gemini-dropzone" aria-label="Drop a JPEG, PNG, or WebP soil report here">
            <span><Upload size={20} aria-hidden="true" /></span>
            <div><b>{photoDragActive ? "Drop your soil report" : photoFile ? photoFile.name : "Add a soil-report photo"}</b><small>Drag and drop, or choose a file below · JPEG, PNG, WebP</small></div>
          </div>
          <div className="gemini-photo-actions">
            <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => event.target.files?.[0] && handlePhoto(event.target.files[0])} />
            <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" hidden onChange={(event) => event.target.files?.[0] && handlePhoto(event.target.files[0])} />
            <button type="button" className="button button-outline" onClick={() => fileInputRef.current?.click()} disabled={photoProcessing}><Upload size={17} />Upload report</button>
            <button type="button" className="button button-outline" onClick={() => cameraInputRef.current?.click()} disabled={photoProcessing}><Camera size={17} />Capture photo</button>
          </div>
          {photoPreview && (
            <div className="gemini-photo-preview">
              <img src={photoPreview} alt="Selected soil-test report" />
              <button type="button" aria-label="Remove report photo" onClick={() => { setPhotoFile(null); setPhotoPreview(""); resetPhotoAnalysis(); }}>
                <X size={17} />
              </button>
            </div>
          )}
          <div className="gemini-photo-context">
            <section className="gemini-photo-location" aria-label="Recommendation location">
              <div className="gemini-context-heading">
                <MapPin size={17} aria-hidden="true" />
                <div><b>Field location</b><small>{photoLocation.source || "Enter or detect a location"}</small></div>
              </div>
              {photoExtracted && (photoReportMetadata.farmerName || photoReportMetadata.sampleDate) && (
                <div className="gemini-report-meta">
                  {photoReportMetadata.farmerName && (
                    <span><UserRound size={14} />{photoReportMetadata.farmerName}</span>
                  )}
                  {photoReportMetadata.sampleDate && (
                    <span><CalendarDays size={14} />Sample date: {photoReportMetadata.sampleDate}</span>
                  )}
                </div>
              )}
              <div className="gemini-photo-location-grid">
                <label>
                  <span>State / UT</span>
                  <select
                    value={photoLocation.state}
                    onChange={(event) => changePhotoLocation("state", event.target.value)}
                  >
                    <option value="">Choose state or UT</option>
                    {!states.includes(photoLocation.state) && photoLocation.state && (
                      <option value={photoLocation.state}>{photoLocation.state}</option>
                    )}
                    {states.map((state) => <option key={state} value={state}>{state}</option>)}
                  </select>
                </label>
                <label>
                  <span>District</span>
                  <input
                    value={photoLocation.district}
                    onChange={(event) => changePhotoLocation("district", event.target.value)}
                    placeholder="District"
                  />
                </label>
                <label>
                  <span>Village / city / location</span>
                  <input
                    value={photoLocation.name}
                    onChange={(event) => changePhotoLocation("name", event.target.value)}
                    placeholder="Village or nearest town"
                  />
                </label>
              </div>
              <div className="gemini-photo-actions">
                <button
                  type="button"
                  className="button button-outline"
                  onClick={detectPhotoPlace}
                  disabled={photoLocationLoading}
                >
                  {photoLocationLoading ? <LoaderCircle className="gemini-spinner" size={16} /> : <LocateFixed size={16} />}
                  {photoLocationLoading ? "Detecting…" : "Detect my location"}
                </button>
                <button
                  type="button"
                  className="button button-outline"
                  onClick={() => searchPhotoPlace()}
                  disabled={photoLocationLoading}
                >
                  <Search size={16} />Search place
                </button>
              </div>
              {photoLocation.latitude != null && (
                <p className="gemini-context-location">
                  {photoLocation.name || "Selected place"}
                  {photoLocation.district ? ` · ${photoLocation.district}` : ""}
                  {photoLocation.state ? ` · ${photoLocation.state}` : ""}
                  {" · "}
                  {photoLocation.latitude.toFixed(4)}, {photoLocation.longitude.toFixed(4)}
                </p>
              )}
              {photoLocationOptions.length > 0 && (
                <div className="gemini-photo-location-results" aria-label="Matching places">
                  {photoLocationOptions.map((option) => (
                    <button
                      type="button"
                      key={option.id}
                      onClick={() => choosePhotoPlace(option)}
                      disabled={photoLocationLoading}
                    >
                      <b>{option.name}</b>
                      <span>{[option.admin2, option.admin1, "India"].filter(Boolean).join(", ")}</span>
                    </button>
                  ))}
                </div>
              )}
              {photoLocationNote && <p className="gemini-context-note">{photoLocationNote}</p>}
              {photoExtracted &&
                (!photoLocation.state || photoLocation.latitude == null || photoLocation.longitude == null) &&
                !photoLocationNote && (
                  <p className="gemini-context-note">Resolve the state and a precise place before recommending.</p>
                )}
            </section>

            <section className="gemini-photo-weather" aria-label="Weather and season context">
              <div className="gemini-context-heading">
                <CloudSun size={17} aria-hidden="true" />
                <div><b>Weather information</b><small>Used only to fill missing report values</small></div>
              </div>
              {photoLocationLoading && (
                <p className="gemini-context-note gemini-context-loading" role="status">
                  <LoaderCircle className="gemini-spinner" size={14} /> Loading location, weather and regional season…
                </p>
              )}
              <div className="gemini-photo-weather-grid">
                <article>
                  <span><MapPin size={14} />Resolved location</span>
                  <b>{photoLocation.name || "Unavailable"}</b>
                  <small>{[photoLocation.district, photoLocation.state].filter(Boolean).join(", ") || photoLocation.source || "Location not resolved"}</small>
                </article>
                <article>
                  <span><Cloud size={14} />Current condition</span>
                  <b>{weatherDescription(photoWeather?.weather_condition)}</b>
                  <small>{photoWeather?.current_time ? `${weatherFreshnessLabel(photoWeather)} · ${photoWeather.current_time}` : "Weather unavailable"}</small>
                </article>
                <article>
                  <span><Thermometer size={14} />Current temperature</span>
                  <b>{photoWeather?.temperature_2m == null ? "Unavailable" : `${photoWeather.temperature_2m} °C`}</b>
                  <small>{weatherFreshnessLabel(photoWeather)} · WeatherAPI.com</small>
                </article>
                <article>
                  <span><Droplets size={14} />Current humidity</span>
                  <b>{photoWeather?.relative_humidity_2m == null ? "Unavailable" : `${photoWeather.relative_humidity_2m} %`}</b>
                  <small>{weatherFreshnessLabel(photoWeather)} · WeatherAPI.com</small>
                </article>
                <article>
                  <span><Wind size={14} />Wind speed</span>
                  <b>{photoWeather?.wind_speed_10m == null ? "Unavailable" : `${photoWeather.wind_speed_10m} m/s`}</b>
                  <small>{weatherFreshnessLabel(photoWeather)} · current</small>
                </article>
                <article>
                  <span><CloudRain size={14} />Current precipitation</span>
                  <b>{photoWeather?.current_rain_mm == null ? "Unavailable" : `${photoWeather.current_rain_mm} mm`}</b>
                  <small>{weatherFreshnessLabel(photoWeather)} · current</small>
                </article>
                <article>
                  <span><Cloud size={14} />Cloud cover</span>
                  <b>{photoWeather?.cloud_cover_pct == null ? "Unavailable" : `${photoWeather.cloud_cover_pct}%`}</b>
                  <small>{weatherFreshnessLabel(photoWeather)} · current</small>
                </article>
                <article>
                  <span><CloudRain size={14} />Forecast precipitation</span>
                  <b>{photoWeather?.daily_precipitation_sum_mm == null ? "Unavailable" : `${photoWeather.daily_precipitation_sum_mm} mm`}</b>
                  <small>{photoWeather?.daily_precipitation_date || "Forecast"} · not a seasonal total</small>
                </article>
                <article>
                  <span><Wheat size={14} />Regional season</span>
                  <b>{photoSeason || "Select a season"}</b>
                  <small>{photoSeasonSource || "Regional calendar or farmer selection"}</small>
                </article>
              </div>
              <p className="gemini-weather-note">
                {weatherFreshnessLabel(photoWeather)} is shown separately from report measurements. Only missing model fields may be filled; recent rainfall is not a seasonal total.
              </p>
              <div className="gemini-photo-season">
                <label htmlFor="photo-season"><Wheat size={15} /><span>Season</span><small>{photoSeasonSource || "Choose or detect"}</small></label>
                <select
                  id="photo-season"
                  value={photoSeason}
                  onChange={(event) => {
                    setPhotoSeason(event.target.value);
                    setPhotoSeasonSource(event.target.value ? "Manual" : "");
                    setPhotoSeasonNote(event.target.value ? "Selected manually." : "Choose a season or detect it from the regional calendar.");
                  }}
                >
                  <option value="">Not specified</option>
                  {["Kharif", "Rabi", "Zaid"].map((item) => <option key={item}>{item}</option>)}
                </select>
                {photoSeasonNote && <p>{photoSeasonNote}</p>}
              </div>
            </section>
          </div>
          {photoFile && (
            <button type="button" className="button button-dark glow-button gemini-extract-button" onClick={extractPhoto} disabled={photoProcessing}>
              {photoProcessing ? <LoaderCircle className="gemini-spinner" size={17} /> : <Sparkles size={17} />}
              {photoProcessing ? "Analyzing report…" : "Extract values with Gemini"}
            </button>
          )}
          {photoError && <p className="gemini-error"><AlertCircle size={15} />{photoError}</p>}
          {photoWarnings.length > 0 && (
            <div className="gemini-warning-list">
              {photoWarnings.map((warning) => <span key={warning}><AlertCircle size={14} />{warning}</span>)}
            </div>
          )}
          {photoExtracted ? (
            <>
              <ExtractedValuesForm
                values={photoValues}
                confidence={photoConfidence}
                missing={photoMissing}
                sources={photoSources}
                onChange={(key, value) => {
                  setPhotoValues((current) => ({ ...current, [key]: value }));
                  setPhotoSources((current) => ({
                    ...current,
                    [key]: value == null ? "" : "Manual",
                  }));
                  setPhotoConfidence((current) => ({ ...current, [key]: null }));
                  setPhotoMissing((current) => current.filter((item) => item !== key));
                }}
                disabled={photoProcessing || loading}
              />
              <p className="gemini-unit-note">Review every extracted or weather-assisted value and its source before confirming. You can edit any value.</p>
              {Object.keys(photoUnits).length > 0 && (
                <p className="gemini-unit-note">Detected units: {Object.entries(photoUnits).map(([key, value]) => `${key}: ${value}`).join(" · ")}</p>
              )}
              {hasOutOfRangeValues(photoValues) && (
                <p className="gemini-error"><AlertCircle size={15} />One or more values are outside the supported range. Review and correct them before recommending.</p>
              )}
              <div className="gemini-panel-actions">
                <button type="button" className="button button-outline" onClick={() => fileInputRef.current?.click()}><RefreshCw size={16} />Replace photo</button>
                <button type="button" className="button button-dark" onClick={confirmPhotoRecommendation} disabled={!isComplete(photoValues) || !photoLocation.state || photoLocation.latitude == null || photoLocation.longitude == null || loading}>
                  <Check size={16} />{loading ? "Recommending…" : "Confirm & Recommend"}
                </button>
              </div>
              {submitError && <p className="gemini-error"><AlertCircle size={15} />{submitError}</p>}
            </>
          ) : null}
        </section>
      )}
    </div>
  );
}
