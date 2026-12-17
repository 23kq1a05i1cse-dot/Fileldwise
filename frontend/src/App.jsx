import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { API_BASE_URL, api, getWeather } from "./api.js";
import { CROP_FALLBACK_IMAGE, getCropImageSrc } from "./cropImages.js";
import { cropCatalog } from "./cropCatalog.js";
import { AuthPage, PublicLandingPage, WelcomePage } from "./PublicPages.jsx";
import ProfilePage from "./ProfilePage.jsx";
import FieldwiseChatbot from "./Chatbot.jsx";
import GeminiRecommendationTools from "./GeminiRecommendationTools.jsx";
import { resolveVoiceNavigationTarget } from "./voiceCommands.js";
import {
  geographicLabelsMatch,
  weatherDescription,
  weatherFreshnessLabel,
} from "./weatherUtils.js";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from "framer-motion";
import { AnimatedNumber, PageEntrance, ScrollReveal as Reveal } from "./Motion.jsx";
import {
  ArrowLeft,
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  BrainCircuit,
  BookOpen,
  Camera,
  CalendarDays,
  Cloud,
  ChartLine,
  ChartPie,
  CircleDot,
  ChevronDown,
  CloudRain,
  CloudSun,
  Database,
  Droplets,
  FlaskConical,
  Gauge,
  History,
  Home,
  Info,
  Layers,
  Leaf,
  Lightbulb,
  LocateFixed,
  LogOut,
  Settings,
  UserRound,
  Users,
  Shield,
  LoaderCircle,
  MapPin,
  MapPinned,
  RefreshCw,
  Search,
  Server,
  Sprout,
  Thermometer,
  TrendingUp,
  Wind,
  Wheat,
} from "lucide-react";

const SoilHealthFertilizerPanel = lazy(() => import("./SoilHealthFertilizerPanel.jsx"));
const lazyAdminPage = (exportName) => lazy(() => import("./AdminPages.jsx").then((module) => ({ default: module[exportName] })));
const AdminAnalyticsPage = lazyAdminPage("AdminAnalyticsPage");
const AdminCropManagementPage = lazyAdminPage("AdminCropManagementPage");
const AdminDashboardPage = lazyAdminPage("AdminDashboardPage");
const AdminUserManagementPage = lazyAdminPage("AdminUserManagementPage");
const CropLibraryPage = lazyAdminPage("CropLibraryPage");
const FertilizerRecommendationsPage = lazyAdminPage("FertilizerRecommendationsPage");
const PasswordResetPage = lazyAdminPage("PasswordResetPage");
const WeatherPage = lazyAdminPage("WeatherPage");
const soilHealthRequests = new Map();

function AppIcon({ icon: IconComponent, size = 18, className = "" }) {
  return <IconComponent className={`app-icon ${className}`.trim()} size={size} strokeWidth={1.8} aria-hidden="true" focusable="false" />;
}

function IconLabel({ icon, children, className = "" }) {
  return <span className={`icon-label ${className}`.trim()}><AppIcon icon={icon} size={15} /><span>{children}</span></span>;
}

const fields = [
  { key: "N", label: "Nitrogen", unit: "N", min: 0, max: 1000, step: 1 },
  { key: "P", label: "Phosphorus", unit: "P", min: 0, max: 1000, step: 1 },
  { key: "K", label: "Potassium", unit: "K", min: 0, max: 1000, step: 1 },
  { key: "temperature", label: "Temperature", unit: "°C", min: -20, max: 60, step: 0.1 },
  { key: "humidity", label: "Humidity", unit: "%", min: 0, max: 100, step: 0.1 },
  { key: "ph", label: "Soil pH", unit: "", min: 0, max: 14, step: 0.1 },
  { key: "rainfall", label: "Rainfall", unit: "mm", min: 0, max: 5000, step: 0.1 },
];

const emptyForm = Object.fromEntries(fields.map(({ key }) => [key, ""]));
const pagePaths = {
  welcome: "/welcome",
  landing: "/",
  login: "/login",
  register: "/register",
  home: "/workspace",
  overview: "/overview",
  recommend: "/recommend",
  dashboard: "/dashboard",
  history: "/history",
  about: "/about",
  profile: "/profile",
  photoReport: "/photo-soil-report",
  cropLibrary: "/crop-library",
  weather: "/weather",
  fertilizer: "/fertilizer-recommendations",
  adminDashboard: "/admin",
  adminUsers: "/admin/users",
  adminAdmins: "/admin/admins",
  adminCrops: "/admin/crops",
  adminAnalytics: "/admin/analytics",
  passwordReset: "/reset-password",
};

const privatePages = new Set([
  "home", "overview", "recommend", "result", "dashboard", "history", "about", "profile",
  "photoReport", "cropLibrary", "weather", "fertilizer",
  "adminDashboard", "adminUsers", "adminAdmins", "adminCrops", "adminAnalytics",
]);
const adminPages = new Set(["adminDashboard", "adminUsers", "adminAdmins", "adminCrops", "adminAnalytics"]);

function routeFromPath(pathname = window.location.pathname) {
  const recordMatch = pathname.match(/^\/predictions\/(\d+)\/?$/);
  if (recordMatch) return { page: "result", recordId: Number(recordMatch[1]) };

  const normalizedPath = pathname.replace(/\/+$/, "") || "/";
  if (normalizedPath === "/") {
    return { page: window.location.hash ? "landing" : "welcome", recordId: null };
  }
  const page = Object.entries(pagePaths).find(([, path]) => path === normalizedPath)?.[0] || "home";
  return { page, recordId: null };
}

function scrollToLocationHash(behavior = "auto") {
  const hash = window.location.hash.slice(1);
  if (!hash) return false;
  let targetId = hash;
  try {
    targetId = decodeURIComponent(hash);
  } catch {
    return false;
  }
  const target = document.getElementById(targetId);
  if (!target) return false;
  target.scrollIntoView({ behavior, block: "start" });
  return true;
}

const indianStates = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
  "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka",
  "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram",
  "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu",
  "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
  "Andaman and Nicobar Islands", "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir",
  "Ladakh", "Lakshadweep", "Puducherry",
];

function friendlyError(error) {
  const detail = error.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail.map((item) => item?.msg).filter(Boolean).join(" ");
  }
  if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
    return "The API did not respond in time. Render may be starting after idle; wait a minute and retry.";
  }
  if (error.code === "ERR_NETWORK") {
    return "The browser could not connect to the Render API. Check the Render service and browser network or CORS settings.";
  }
  return "The request failed. Please try again.";
}

function weatherFallbackMessage(detail) {
  if (!detail) return "Weather is unavailable; enter climate values manually.";
  return detail.toLocaleLowerCase().includes("manually")
    ? detail
    : `${detail} You can enter climate values manually.`;
}

function loadPredictionSoilHealth(recordId) {
  const pendingRequest = soilHealthRequests.get(recordId);
  if (pendingRequest) return pendingRequest;

  const request = api.get(`/history/${recordId}/soil-health`)
    .then(({ data }) => data)
    .finally(() => soilHealthRequests.delete(recordId));
  soilHealthRequests.set(recordId, request);
  return request;
}

export default function App() {
  const photoSeasonRequests = useRef(new Map());
  const profileMenuRef = useRef(null);
  const pendingLandingScrollRef = useRef(false);
  const reduceMotion = useReducedMotion();
  const [page, setPage] = useState(() => routeFromPath().page);
  const [resultRecordId, setResultRecordId] = useState(() => routeFromPath().recordId);
  const [authUser, setAuthUser] = useState(null);
  const [profileSummary, setProfileSummary] = useState(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [season, setSeason] = useState("");
  const [seasonNote, setSeasonNote] = useState("Select a state for its regional calendar.");
  const [seasonDetectionStatus, setSeasonDetectionStatus] = useState("idle");
  const [location, setLocation] = useState({ name: "", state: "", district: "", latitude: null, longitude: null, source: null });
  const [locationSearch, setLocationSearch] = useState({ district: "", locality: "" });
  const [locationOptions, setLocationOptions] = useState([]);
  const [locationLoading, setLocationLoading] = useState(false);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [weather, setWeather] = useState(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [useWeatherInputs, setUseWeatherInputs] = useState(false);
  const [result, setResult] = useState(null);
  const [resultLoading, setResultLoading] = useState(false);
  const [resultError, setResultError] = useState("");
  const [dashboard, setDashboard] = useState(null);
  const [analyticsRecords, setAnalyticsRecords] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState("");
  const [timeAnalytics, setTimeAnalytics] = useState(null);
  const [timeAnalyticsLoading, setTimeAnalyticsLoading] = useState(false);
  const [timeAnalyticsError, setTimeAnalyticsError] = useState("");
  const [analyticsRange, setAnalyticsRange] = useState({ startDate: "", endDate: "" });
  const [timeAnalyticsVersion, setTimeAnalyticsVersion] = useState(0);
  const [history, setHistory] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pendingPredictionValues, setPendingPredictionValues] = useState(null);
  const [manualMethodVersion, setManualMethodVersion] = useState(0);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileSectionTarget, setProfileSectionTarget] = useState(null);

  const updateAccountProfile = useCallback((profile) => {
    setProfileSummary(profile);
    setAuthUser((current) => current ? { ...current, email: profile.email } : current);
  }, []);

  useLayoutEffect(() => {
    if (page !== "landing") return;
    if (pendingLandingScrollRef.current) {
      pendingLandingScrollRef.current = false;
      document.getElementById("crop-library")?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    scrollToLocationHash("auto");
  }, [page]);

  useEffect(() => {
    let active = true;
    api.get("/auth/me")
      .then(({ data }) => {
        if (active) setAuthUser(data);
      })
      .catch(() => {
        if (active) setAuthUser(null);
      })
      .finally(() => {
        if (active) setAuthChecking(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!profileMenuOpen) return undefined;
    function closeOnOutsideClick(event) {
      if (!profileMenuRef.current?.contains(event.target)) setProfileMenuOpen(false);
    }
    function closeOnEscape(event) {
      if (event.key === "Escape") setProfileMenuOpen(false);
    }
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [profileMenuOpen]);

  useLayoutEffect(() => {
    const previousScrollRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    if (!scrollToLocationHash("auto")) {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    return () => {
      window.history.scrollRestoration = previousScrollRestoration;
    };
  }, []);

  useEffect(() => {
    function handlePopState() {
      const route = routeFromPath();
      setPage(route.page);
      setResultRecordId(route.recordId);
      setError("");
      setAuthError("");
      if (route.page === "landing" && window.location.hash) {
        requestAnimationFrame(() => scrollToLocationHash("auto"));
      } else {
        window.scrollTo({ top: 0, behavior: "auto" });
      }
    }

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (authChecking) return;
    if (privatePages.has(page) && !authUser) {
      setResultRecordId(null);
      setPage("login");
      window.history.replaceState({ page: "login" }, "", pagePaths.login);
    } else if (authUser && (page === "login" || page === "register")) {
      const destination = authUser.role === "ADMIN" ? "adminDashboard" : "overview";
      setPage(destination);
      window.history.replaceState({ page: destination }, "", pagePaths[destination]);
    } else if (authUser && adminPages.has(page) && authUser.role !== "ADMIN") {
      setPage("overview");
      window.history.replaceState({ page: "overview" }, "", pagePaths.overview);
    }
  }, [authChecking, authUser, page]);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/dashboard");
      setDashboard(data);
    } catch (requestError) {
      setError(friendlyError(requestError));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async (offset = 0) => {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/history", { params: { limit: 50, offset } });
      setHistory(data);
    } catch (requestError) {
      setError(friendlyError(requestError));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAnalyticsRecords = useCallback(async () => {
    setAnalyticsLoading(true);
    setAnalyticsError("");
    try {
      const { data } = await api.get("/history", { params: { limit: 100 } });
      setAnalyticsRecords(data.items);
    } catch (requestError) {
      setAnalyticsError(friendlyError(requestError));
    } finally {
      setAnalyticsLoading(false);
    }
  }, []);

  const refreshDashboardAnalytics = useCallback(() => {
    setTimeAnalyticsVersion((version) => version + 1);
    return Promise.all([loadDashboard(), loadAnalyticsRecords()]);
  }, [loadAnalyticsRecords, loadDashboard]);

  useEffect(() => {
    if (!authUser || authChecking) return;
    if (page === "home" || page === "overview" || page === "dashboard") loadDashboard();
    if (page === "overview" || page === "dashboard") loadAnalyticsRecords();
    if (page === "history") loadHistory();
  }, [authChecking, authUser, page, loadAnalyticsRecords, loadDashboard, loadHistory]);

  useEffect(() => {
    if (!authUser || authChecking || page !== "result" || resultRecordId == null) return undefined;

    let active = true;
    setResult(null);
    setResultError("");
    setResultLoading(true);
    api.get(`/history/${resultRecordId}`)
      .then(({ data }) => {
        if (active) {
          setResult(data);
        }
      })
      .catch((requestError) => {
        if (active) {
          setResultError(requestError.response?.status === 404
            ? "This prediction record is no longer available."
            : friendlyError(requestError));
        }
      })
      .finally(() => {
        if (active) setResultLoading(false);
      });

    return () => {
      active = false;
    };
  }, [authChecking, authUser, page, resultRecordId]);

  useEffect(() => {
    if (!authUser || authChecking) return undefined;
    if (page !== "overview" && page !== "dashboard") return undefined;
    const range = page === "dashboard" ? analyticsRange : { startDate: "", endDate: "" };
    if (Boolean(range.startDate) !== Boolean(range.endDate)) {
      setTimeAnalyticsError("Choose both dates, or clear both dates.");
      setTimeAnalyticsLoading(false);
      return undefined;
    }

    let active = true;
    setTimeAnalyticsLoading(true);
    setTimeAnalyticsError("");
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const params = { timezone };
    if (range.startDate && range.endDate) {
      params.start_date = range.startDate;
      params.end_date = range.endDate;
    }
    api.get("/analytics/time", { params })
      .then(({ data }) => {
        if (active) setTimeAnalytics(data);
      })
      .catch((requestError) => {
        if (active) setTimeAnalyticsError(friendlyError(requestError));
      })
      .finally(() => {
        if (active) setTimeAnalyticsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [analyticsRange, authChecking, authUser, page, timeAnalyticsVersion]);

  useEffect(() => {
    if (!location.state) {
      setSeason("");
      setSeasonNote("Select a state for its regional calendar.");
      setSeasonDetectionStatus("idle");
      return undefined;
    }

    let active = true;
    const asOf = weather?.current_time?.slice(0, 10) || localDateString();
    setSeasonDetectionStatus("loading");
    api.get("/seasons/detect", { params: { state: location.state, as_of: asOf } })
      .then(({ data }) => {
        if (active) {
          setSeason(data.detected_season || "");
          setSeasonNote(data.note);
          setSeasonDetectionStatus(data.detected_season ? "detected" : data.region ? "none" : "unconfigured");
        }
      })
      .catch((requestError) => {
        if (active) {
          setSeasonNote(friendlyError(requestError));
          setSeasonDetectionStatus("error");
          setError(friendlyError(requestError));
        }
      });

    return () => { active = false; };
  }, [location.state, location.latitude, location.longitude, weather?.current_time]);

  function clearLocationWeather() {
    setWeather(null);
    setUseWeatherInputs(false);
    setForm((current) => ({ ...current, temperature: "", humidity: "" }));
  }

  function applyWeatherInputs(checked) {
    setUseWeatherInputs(checked);
    setForm((current) => ({
      ...current,
      temperature: checked && weather?.temperature_2m != null ? String(weather.temperature_2m) : "",
      humidity: checked && weather?.relative_humidity_2m != null ? String(weather.relative_humidity_2m) : "",
    }));
  }

  async function detectMyLocation() {
    setError("");
    if (!navigator.geolocation) {
      setError("Location detection is not supported. Search for a place instead.");
      return;
    }

    setDetectingLocation(true);
    try {
      const position = await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 60000,
        });
      });
      clearLocationWeather();
      const coordinates = {
        name: "GPS coordinates",
        state: "",
        district: "",
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        source: "gps",
      };
      setLocation(coordinates);
      setLocationSearch({ district: "", locality: "" });
      setLocationOptions([]);

      const [reverseResult, weatherError] = await Promise.all([
        api.get("/locations/reverse", {
          params: {
            latitude: coordinates.latitude,
            longitude: coordinates.longitude,
          },
        }).then(({ data }) => ({ data })).catch((requestError) => ({ requestError })),
        loadWeatherAt(
          coordinates.latitude,
          coordinates.longitude,
          "gps_location_detection",
        ),
      ]);

      const failures = [];
      if (reverseResult.data) {
        const matchedState = indianStates.find(
          (stateName) => stateName.toLocaleLowerCase() === reverseResult.data.state.toLocaleLowerCase(),
        ) || "";
        setLocation({
          ...coordinates,
          name: reverseResult.data.name || coordinates.name,
          district: reverseResult.data.district || "",
          state: matchedState,
        });
        setLocationSearch({
          district: reverseResult.data.district || "",
          locality: reverseResult.data.name || "",
        });
        if (!matchedState) failures.push("State not found. Choose it manually.");
      } else {
        failures.push("Could not resolve coordinates. Search for a place instead.");
      }
      if (weatherError) failures.push(weatherFallbackMessage(weatherError));
      setError(failures.join(" "));
    } catch (locationError) {
      setError(locationError.code === 1
        ? "Location access denied. Allow it or search manually."
        : "Location detection failed. Retry or search manually.");
    } finally {
      setDetectingLocation(false);
    }
  }

  async function getPhotoLocationContext(photoLocation, initialWarnings = []) {
    const warnings = [...initialWarnings];
    const hasCoordinates =
      Number.isFinite(photoLocation.latitude) &&
      Number.isFinite(photoLocation.longitude) &&
      photoLocation.latitude >= -90 &&
      photoLocation.latitude <= 90 &&
      photoLocation.longitude >= -180 &&
      photoLocation.longitude <= 180;
    if (
      (photoLocation.latitude != null || photoLocation.longitude != null) &&
      !hasCoordinates
    ) {
      warnings.push("The location coordinates are invalid. Search for the place again.");
    }
    const [weatherResult, seasonResult] = await Promise.all([
      hasCoordinates
        ? getWeather(
            photoLocation.latitude,
            photoLocation.longitude,
            "soil_report_context",
          )
            .then((data) => ({ data }))
            .catch((requestError) => ({ requestError }))
        : Promise.resolve({ data: null }),
      photoLocation.state
        ? detectPhotoSeason(photoLocation.state)
            .then((data) => ({ data }))
            .catch((requestError) => ({ requestError }))
        : Promise.resolve({ data: null }),
    ]);

    if (!weatherResult.data && hasCoordinates) {
      warnings.push("Weather unavailable; enter missing climate values manually.");
    }
    if (seasonResult.requestError) {
      warnings.push("Regional season detection is unavailable; choose a season manually.");
    }

    return {
      location: photoLocation,
      weather: weatherResult.data || null,
      season: seasonResult.data?.detected_season || "",
      seasonNote: seasonResult.data?.note || "",
      warnings,
    };
  }

  async function detectPhotoLocation() {
    if (!navigator.geolocation) {
      throw new Error("Location detection is unavailable. Enter a place and search manually.");
    }
    let position;
    try {
      position = await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 60000,
        });
      });
    } catch (locationError) {
      throw new Error(locationError.code === 1
        ? "Location permission denied. Enter your location manually or search for it."
        : "Could not detect your location. Enter it manually or search for it.");
    }

    const latitude = position.coords.latitude;
    const longitude = position.coords.longitude;
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      throw new Error("The browser returned invalid coordinates. Search for a place manually.");
    }
    const coordinates = {
      name: "GPS location",
      state: "",
      district: "",
      latitude,
      longitude,
      source: "GPS",
    };
    try {
      const { data } = await api.get("/locations/reverse", {
        params: {
          latitude: coordinates.latitude,
          longitude: coordinates.longitude,
        },
      });
      return getPhotoLocationContext({
        ...coordinates,
        name: data.name || coordinates.name,
        state: data.state || "",
        district: data.district || "",
      });
    } catch {
      return getPhotoLocationContext(coordinates, [
        "Coordinates detected, but the address could not be resolved. Check the place fields before continuing.",
      ]);
    }
  }

  async function searchPhotoLocation(query) {
    const { data } = await api.get("/locations/search", { params: { q: query } });
    return data;
  }

  async function resolvePhotoLocation(option, enteredLocation) {
    if (
      enteredLocation.state &&
      option.admin1 &&
      !geographicLabelsMatch(enteredLocation.state, option.admin1)
    ) {
      throw new Error("That search result is in a different state. Choose a matching place.");
    }
    if (
      enteredLocation.district &&
      option.admin2 &&
      !geographicLabelsMatch(enteredLocation.district, option.admin2)
    ) {
      throw new Error("That search result is in a different district. Choose a matching place.");
    }
    const photoLocation = {
      name: enteredLocation.name || option.name,
      state: enteredLocation.state || option.admin1 || "",
      district: enteredLocation.district || option.admin2 || "",
      latitude: option.latitude,
      longitude: option.longitude,
      source: enteredLocation.source === "Soil report" ? "Report + place search" : "Place search",
    };
    return getPhotoLocationContext(photoLocation);
  }

  async function detectPhotoSeason(state) {
    const asOf = localDateString();
    const key = `${state.toLocaleLowerCase()}|${asOf}`;
    if (photoSeasonRequests.current.has(key)) {
      return photoSeasonRequests.current.get(key);
    }
    const request = api.get("/seasons/detect", {
      params: { state, as_of: asOf },
    })
      .then(({ data }) => data)
      .catch((error) => {
        photoSeasonRequests.current.delete(key);
        throw error;
      });
    photoSeasonRequests.current.set(key, request);
    return request;
  }

  async function searchManualLocation() {
    const state = location.state;
    const searchTerm = locationSearch.locality.trim() || locationSearch.district.trim();
    if (!state || !locationSearch.district.trim() || searchTerm.length < 2) {
      setError("Enter a state and district; town or village is optional.");
      return;
    }

    setLocationLoading(true);
    setError("");
    try {
      const query = `${searchTerm}, ${state}`;
      const { data } = await api.get("/locations/search", { params: { q: query } });
      setLocationOptions(data);
      if (!data.length) setError("No places found. Check spelling or try a nearby town.");
    } catch {
      setError("Location search failed. Try again.");
    } finally {
      setLocationLoading(false);
    }
  }

  async function chooseLocation(option) {
    clearLocationWeather();
    setLocation({
      name: option.name,
      state: location.state,
      district: locationSearch.district.trim() || option.admin2 || "",
      latitude: option.latitude,
      longitude: option.longitude,
      source: "manual",
    });
    setLocationOptions([]);
    setError("");
    const weatherError = await loadWeatherAt(
      option.latitude,
      option.longitude,
      "location_selection",
    );
    if (weatherError) setError(`Location selected; ${weatherFallbackMessage(weatherError)}`);
  }

  async function loadWeatherAt(latitude, longitude, source) {
    setWeatherLoading(true);
    setWeather(null);
    if (useWeatherInputs) {
      setForm((current) => ({ ...current, temperature: "", humidity: "" }));
    }
    setUseWeatherInputs(false);
    try {
      const data = await getWeather(latitude, longitude, source);
      setWeather(data);
      return "";
    } catch (requestError) {
      setWeather(null);
      return friendlyError(requestError);
    } finally {
      setWeatherLoading(false);
    }
  }

  async function fetchWeather() {
    if (location.latitude == null || location.longitude == null) {
      setError("Choose a location first.");
      return;
    }

    setError("");
    const weatherError = await loadWeatherAt(
      location.latitude,
      location.longitude,
      "recommendation_weather_refresh",
    );
    if (weatherError) setError(weatherFallbackMessage(weatherError));
  }

  async function submitPredictionValues(values, photoContext, signal) {
    const predictionLocation = photoContext ? photoContext.location : location;
    const predictionWeather = photoContext ? photoContext.weather : weather;
    const predictionSeason = photoContext ? photoContext.season : season;
    const enteredDistrict = photoContext ? "" : locationSearch.district.trim();
    const enteredLocality = photoContext ? "" : locationSearch.locality.trim();
    const predictionDistrict = predictionLocation.district || enteredDistrict || null;
    const predictionLocationName =
      predictionLocation.name || enteredLocality || predictionDistrict;
    const hasLatitude = predictionLocation.latitude != null;
    const hasLongitude = predictionLocation.longitude != null;
    if (!predictionLocation.state || (!hasLatitude && !predictionDistrict && !predictionLocationName)) {
      throw new Error("Choose a state and enter a district, or search for a place.");
    }
    if (hasLatitude !== hasLongitude) {
      throw new Error("The selected location is incomplete. Search for the place again.");
    }
    setLoading(true);
    setError("");
    setResult(null);
    try {
      const payload = Object.fromEntries(fields.map(({ key }) => [key, Number(values[key])]));
      payload.season = predictionSeason || null;
      payload.location_name = predictionLocationName;
      payload.state = predictionLocation.state;
      payload.district = predictionDistrict;
      payload.latitude = predictionLocation.latitude;
      payload.longitude = predictionLocation.longitude;
      payload.weather_temperature_2m = predictionWeather?.temperature_2m ?? null;
      payload.weather_relative_humidity = predictionWeather?.relative_humidity_2m ?? null;
      payload.weather_daily_precipitation_mm = predictionWeather?.daily_precipitation_sum_mm ?? null;
      payload.weather_daily_precipitation_date = predictionWeather?.daily_precipitation_date ?? null;
      payload.weather_current_time = predictionWeather?.current_time ?? null;
      payload.weather_source = predictionWeather?.source ?? null;
      const { data } = await api.post(
        "/predictions",
        payload,
        { timeout: 65000, ...(signal ? { signal } : {}) }
      );
      openPredictionRecord(data.id);
      return data;
    } catch (requestError) {
      if (signal?.aborted) throw requestError;
      throw new Error(friendlyError(requestError));
    } finally {
      setLoading(false);
    }
  }

  async function submitPrediction(event) {
    event.preventDefault();
    try {
      await submitPredictionValues(form);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Recommendation failed.");
    }
  }

  async function savePredictionArea(recordId, landArea, landAreaUnit) {
    try {
      const { data } = await api.post(`/history/${recordId}/land-area`, {
        land_area: landArea,
        land_area_unit: landAreaUnit,
      });
      setResult(data);
      return data;
    } catch (requestError) {
      throw new Error(friendlyError(requestError));
    }
  }

  function navigate(nextPage) {
    setError("");
    setAuthError("");
    setResultRecordId(null);
    setProfileMenuOpen(false);
    setPage(nextPage);
    if (nextPage !== "recommend" && nextPage !== "photoReport") setPendingPredictionValues(null);
    window.history.pushState({ page: nextPage }, "", pagePaths[nextPage] || "/");
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function openProfileSection(section) {
    setProfileMenuOpen(false);
    if (page !== "profile") {
      setProfileSectionTarget(section);
      navigate("profile");
      return;
    }
    document.getElementById(section)?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
  }

  function normalizeAgentValues(values = {}) {
    return Object.fromEntries(
      fields.map(({ key }) => [key, values[key] == null ? "" : values[key]])
    );
  }

  async function executeAgentAction(data) {
    const action = data?.action || "answer_only";
    const targetPage = data?.page || null;

    if (authChecking) {
      return { ok: false, message: "Checking your Fieldwise session. Please try again." };
    }
    if (action === "login_required") {
      return { ok: false, message: "Please sign in to use this private Fieldwise page." };
    }

    const navigationTarget = resolveVoiceNavigationTarget(
      data,
      authUser?.role,
      Boolean(authUser)
    );
    if (navigationTarget) {
      if (navigationTarget === "login" && authUser) {
        return { ok: false, message: "You are already signed in." };
      }
      if (privatePages.has(navigationTarget) && !authUser) {
        return { ok: false, message: "Please sign in to use this private Fieldwise page." };
      }
      if (navigationTarget === "landing" && targetPage === "crop_library") {
        if (page === "landing") {
          document.getElementById("crop-library")?.scrollIntoView({ behavior: "smooth" });
        } else {
          pendingLandingScrollRef.current = true;
          navigate("landing");
        }
      } else {
        navigate(navigationTarget);
      }
      return { ok: true, message: `Opened ${targetPage}.` };
    }
    if (action === "navigate_to_page" && targetPage) {
      return { ok: false, message: "I could not identify that Fieldwise page." };
    }
    if (action === "open_new_recommendation") {
      if (!authUser) return { ok: false, message: "Please sign in to create a crop recommendation." };
      navigate("recommend");
      return { ok: true, message: "Opened New Recommendation." };
    }
    if (action === "open_dashboard") {
      if (!authUser) return { ok: false, message: "Please sign in to open Dashboard." };
      navigate("dashboard");
      return { ok: true, message: "Opened Dashboard." };
    }
    if (action === "open_prediction_history") {
      if (!authUser) return { ok: false, message: "Please sign in to view prediction history." };
      navigate("history");
      return { ok: true, message: "Opened Prediction History." };
    }
    if (
      action === "fill_recommendation_form" ||
      action === "validate_crop_parameters" ||
      action === "request_user_confirmation"
    ) {
      if (!authUser) return { ok: false, message: "Please sign in to fill a crop recommendation." };
      const values = normalizeAgentValues(data.values);
      const suppliedValues = Object.fromEntries(
        fields
          .filter(({ key }) => values[key] !== "")
          .map(({ key }) => [key, values[key]])
      );
      navigate("recommend");
      setForm((current) => ({ ...current, ...suppliedValues }));
      setManualMethodVersion((version) => version + 1);
      const complete = fields.every(({ key }) => values[key] !== "");
      setPendingPredictionValues(complete ? values : null);
      return {
        ok: true,
        message: complete
          ? "Values filled. Confirm them before prediction."
          : "Available values filled. Please provide the missing values.",
        missing_parameters: fields
          .filter(({ key }) => values[key] === "")
          .map(({ label }) => label),
      };
    }
    if (action === "submit_crop_prediction_with_values") {
      if (!authUser) return { ok: false, message: "Please sign in before submitting a prediction." };
      const suppliedValues = Object.fromEntries(
        fields.flatMap(({ key }) => {
          const value = data.values?.[key];
          return value === undefined || value === null || value === ""
            ? []
            : [[key, String(value)]];
        })
      );
      const missingParameters = fields
        .filter(({ key }) => suppliedValues[key] === undefined)
        .map(({ label }) => label);
      const invalidFields = fields.filter(({ key, min, max }) => {
        if (suppliedValues[key] === undefined) return false;
        const value = Number(suppliedValues[key]);
        return !Number.isFinite(value) || value < min || value > max;
      });

      navigate("recommend");
      setForm((current) => ({ ...current, ...suppliedValues }));
      setManualMethodVersion((version) => version + 1);
      setPendingPredictionValues(null);

      if (invalidFields.length) {
        return {
          ok: false,
          message: `Please check the allowed range for ${invalidFields.map(({ label }) => label).join(", ")}.`,
        };
      }
      if (missingParameters.length) {
        return {
          ok: true,
          missing_parameters: missingParameters,
          message: `Filled the values provided. Missing: ${missingParameters.join(", ")}.`,
        };
      }

      try {
        const numericValues = Object.fromEntries(
          fields.map(({ key }) => [key, Number(suppliedValues[key])])
        );
        const prediction = await submitPredictionValues(
          numericValues,
          undefined,
          data.signal
        );
        return {
          ok: true,
          message: `The crop prediction is ${prediction.recommended_crop}.`,
          recommended_crop: prediction.recommended_crop,
        };
      } catch (requestError) {
        if (data.signal?.aborted || requestError?.name === "CanceledError") {
          return { ok: false, message: "Voice prediction cancelled." };
        }
        return {
          ok: false,
          message: requestError instanceof Error ? requestError.message : "Prediction could not be submitted.",
        };
      }
    }
    if (action === "submit_crop_prediction") {
      if (!authUser) return { ok: false, message: "Please sign in before submitting a prediction." };
      if (!pendingPredictionValues) {
        return { ok: false, message: "Please fill and confirm the seven values before prediction." };
      }
      try {
        await submitPredictionValues(pendingPredictionValues);
        setPendingPredictionValues(null);
        return { ok: true, message: "The crop prediction was submitted." };
      } catch (requestError) {
        return {
          ok: false,
          message: requestError instanceof Error ? requestError.message : "Prediction could not be submitted.",
        };
      }
    }
    return { ok: true, message: data.answer || "Done." };
  }

  async function submitAuth(credentials) {
    setAuthLoading(true);
    setAuthError("");
    const endpoint = page === "register" ? "/auth/register" : "/auth/login";
    try {
      const { data } = await api.post(endpoint, credentials);
      setAuthUser(data.user);
      navigate(data.user.role === "ADMIN" ? "adminDashboard" : "overview");
    } catch (requestError) {
      setAuthError(friendlyError(requestError));
    } finally {
      setAuthLoading(false);
    }
  }

  async function logout() {
    setAuthError("");
    try {
      await api.post("/auth/logout");
      setAuthUser(null);
      setProfileSummary(null);
      setDashboard(null);
      setAnalyticsRecords(null);
      setHistory(null);
      navigate("landing");
    } catch (requestError) {
      setError(friendlyError(requestError));
    }
  }

  function openPredictionRecord(recordId) {
    const id = Number(recordId);
    if (!Number.isSafeInteger(id) || id < 1) {
      setResultError("This prediction record has an invalid ID.");
      return;
    }
    setError("");
    setResult(null);
    setResultError("");
    setResultRecordId(id);
    setPage("result");
    window.history.pushState({ page: "result", recordId: id }, "", `/predictions/${id}`);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  if (page === "welcome") {
    return <><PageEntrance><WelcomePage onStart={() => navigate("landing")} /></PageEntrance><FieldwiseChatbot key={authUser?.id ?? "guest"} currentUserId={authUser?.id} onAgentAction={executeAgentAction} /></>;
  }
  if (page === "landing") {
    return <><PageEntrance><PublicLandingPage onNavigate={navigate} /></PageEntrance><FieldwiseChatbot key={authUser?.id ?? "guest"} currentUserId={authUser?.id} onAgentAction={executeAgentAction} /></>;
  }
  if (page === "passwordReset") {
    return <PageEntrance><Suspense fallback={<main className="auth-checking" role="status">Loading password reset…</main>}>
      <PasswordResetPage
        onNavigate={navigate}
        onResetSuccess={() => {
          setAuthUser(null);
          setProfileSummary(null);
          navigate("login");
        }}
      />
    </Suspense></PageEntrance>;
  }
  if (page === "login" || page === "register" || (privatePages.has(page) && !authChecking && !authUser)) {
    return (
      <>
        <PageEntrance><AuthPage
            key={page}
            mode={page === "register" ? "register" : "login"}
            onSubmit={submitAuth}
            onNavigate={navigate}
            error={authError}
            loading={authLoading || authChecking}
          /></PageEntrance>
        {page !== "register" && (
          <FieldwiseChatbot key={authUser?.id ?? "guest"} currentUserId={authUser?.id} onAgentAction={executeAgentAction} />
        )}
      </>
    );
  }
  if (privatePages.has(page) && authChecking) {
    return <><PageEntrance><main className="auth-checking" role="status">Checking your Fieldwise session…</main></PageEntrance><FieldwiseChatbot key={authUser?.id ?? "guest"} currentUserId={authUser?.id} onAgentAction={executeAgentAction} /></>;
  }
  if (authUser && adminPages.has(page) && authUser.role !== "ADMIN") {
    return <PageEntrance><main className="auth-checking" role="status">Returning to your dashboard…</main></PageEntrance>;
  }

  return (
    <>
    <div className="app-shell">
      <aside className="sidebar">
        <button className="brand" onClick={() => navigate(authUser?.role === "ADMIN" ? "adminDashboard" : "home")} aria-label="Fieldwise home">
          <motion.img src="/fieldwise-logo.png" alt="Fieldwise" whileHover={{ scale: 1.025 }} whileTap={{ scale: 0.98 }} />
          <span className="brand-wordmark"><strong>Fieldwise</strong><small>Smart Farming</small></span>
        </button>
        <div className="nav-caption">{authUser?.role === "ADMIN" ? "ADMINISTRATION" : "FARMING WORKSPACE"}</div>
        <nav className="side-nav">
          {(authUser?.role === "ADMIN"
            ? [
                ["adminDashboard", ChartPie, "Dashboard"],
                ["adminUsers", Users, "User Management"],
                ["adminAdmins", Shield, "Admin Management"],
                ["adminCrops", Sprout, "Crop Management"],
                ["adminAnalytics", ChartLine, "Analytics"],
                ["history", History, "History"],
                ["profile", UserRound, "Profile"],
              ]
            : [
                ["home", Home, "Home"],
                ["overview", ChartPie, "Overview"],
                ["recommend", Sprout, "New recommendation"],
                ["dashboard", ChartLine, "Dashboard"],
                ["history", History, "History"],
                ["about", Info, "About"],
              ]
          ).map(([id, icon, label], index) => (
            <motion.button
              key={id}
              className={`nav-link glow-underline ${page === id ? "active" : ""}`}
              onClick={() => navigate(id)}
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.08 * index, duration: 0.35 }}
              whileHover={{ x: 4 }}
              whileTap={{ scale: 0.98 }}
            >
              <span className="nav-icon"><AppIcon icon={icon} size={19} /></span>{label}
            </motion.button>
          ))}
        </nav>
        <div className="sidebar-bottom"><span className="status-dot" /><div><strong>{authUser?.email || "Fieldwise crop advisor"}</strong><small>Fieldwise crop recommendations</small></div><button className="sidebar-logout" type="button" onClick={logout}>Sign out</button></div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div>Workspace <span>/</span> {pageLabel(page)}</div>
          <div className="topbar-right">
            <span className="topbar-session"><span className="live-dot" />Signed in</span>
            <div className="topbar-account" ref={profileMenuRef}>
              <button
                type="button"
                className="topbar-avatar"
                aria-label="Open account menu"
                aria-haspopup="menu"
                aria-expanded={profileMenuOpen}
                onClick={() => setProfileMenuOpen((open) => !open)}
              >
                {profileSummary?.photo_url
                  ? <img src={`${API_BASE_URL}${profileSummary.photo_url}`} alt="" />
                  : <span>{(profileSummary?.full_name || authUser?.email || "F").trim().charAt(0).toUpperCase()}</span>}
                <AppIcon icon={ChevronDown} size={13} />
              </button>
              {profileMenuOpen && (
                <div className="topbar-profile-menu" role="menu" aria-label="Account options">
                  <div className="topbar-profile-identity">
                    <strong>{profileSummary?.full_name || "Your account"}</strong>
                    <small>{authUser?.email}</small>
                  </div>
                  <button type="button" role="menuitem" onClick={() => openProfileSection("profile-page-top")}>
                    <AppIcon icon={UserRound} size={16} />Profile
                  </button>
                  <button type="button" role="menuitem" onClick={() => openProfileSection("account-settings")}>
                    <AppIcon icon={Settings} size={16} />Settings
                  </button>
                  <button type="button" role="menuitem" onClick={logout}>
                    <AppIcon icon={LogOut} size={16} />Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        <div className={`content content-${page}`}>
          {error && <div className="alert" role="alert"><span>!</span>{error}<button onClick={() => setError("")}>×</button></div>}
          <AnimatePresence mode="wait">
            <motion.div
              key={page}
              initial={reduceMotion ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: reduceMotion ? 0 : 0.28, ease: [0.22, 1, 0.36, 1] }}
            >
              <Suspense fallback={<div className="loading-state" role="status">Loading page…</div>}>
              {page === "home" && <WorkspaceHomePage
                dashboard={dashboard}
                weather={weather}
                onStart={() => navigate("recommend")}
                onExplore={() => document.getElementById("landing-features")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}
              />}
              {page === "adminDashboard" && <AdminDashboardPage onNavigate={navigate} />}
              {page === "adminUsers" && <AdminUserManagementPage currentUserId={authUser?.id} />}
              {page === "adminAdmins" && <AdminUserManagementPage listRole="ADMIN" currentUserId={authUser?.id} />}
              {page === "adminCrops" && <AdminCropManagementPage />}
              {page === "adminAnalytics" && <AdminAnalyticsPage />}
              {page === "overview" && <OverviewPage
                data={dashboard}
                loading={loading}
                records={analyticsRecords}
                recordsLoading={analyticsLoading}
                recordsError={analyticsError}
                timeAnalytics={timeAnalytics}
                timeAnalyticsLoading={timeAnalyticsLoading}
                timeAnalyticsError={timeAnalyticsError}
                location={location}
                weather={weather}
                season={season}
                onDetectLocation={detectMyLocation}
                detectingLocation={detectingLocation}
                onStart={() => navigate("recommend")}
                onHistory={() => navigate("history")}
                onDashboard={() => navigate("dashboard")}
                onOpenRecord={openPredictionRecord}
              />}
              {(page === "recommend" || page === "photoReport") && <RecommendationPage
                startPhotoMethod={page === "photoReport"}
                form={form}
                states={indianStates}
                season={season}
                seasonNote={seasonNote}
                seasonDetectionStatus={seasonDetectionStatus}
                location={location}
                locationSearch={locationSearch}
                locationOptions={locationOptions}
                locationLoading={locationLoading}
                detectingLocation={detectingLocation}
                weather={weather}
                weatherLoading={weatherLoading}
                useWeatherInputs={useWeatherInputs}
                loading={loading}
                onLocationChange={(key, value) => {
                  clearLocationWeather();
                  setLocation((current) => {
                    const keepGps = key === "state" && current.source === "gps";
                    return {
                      ...current,
                      [key]: value,
                      name: keepGps ? current.name : "",
                      latitude: keepGps ? current.latitude : null,
                      longitude: keepGps ? current.longitude : null,
                      source: keepGps ? current.source : null,
                    };
                  });
                  setLocationOptions([]);
                }}
                onSearchChange={(key, value) => setLocationSearch((current) => ({ ...current, [key]: value }))}
                onChooseLocation={chooseLocation}
                onDetectLocation={detectMyLocation}
                onSearchLocation={searchManualLocation}
                onFetchWeather={fetchWeather}
                onUseWeatherInputs={applyWeatherInputs}
                onChange={(key, value) => {
                  setPendingPredictionValues(null);
                  setForm((current) => ({ ...current, [key]: value }));
                }}
                onSeason={(value) => {
                  setSeason(value);
                  setSeasonDetectionStatus(value ? "manual" : "none");
                }}
                onSubmit={submitPrediction}
                onSubmitExtracted={submitPredictionValues}
                onDetectPhotoLocation={detectPhotoLocation}
                onSearchPhotoLocation={searchPhotoLocation}
                onResolvePhotoLocation={resolvePhotoLocation}
                onDetectPhotoSeason={detectPhotoSeason}
                manualMethodVersion={manualMethodVersion}
              />}
              {page === "cropLibrary" && <CropLibraryPage />}
              {page === "weather" && <WeatherPage onOpenRecommendation={() => navigate("recommend")} />}
              {page === "fertilizer" && <FertilizerRecommendationsPage
                loadSoilHealth={loadPredictionSoilHealth}
                onSaveArea={savePredictionArea}
                onOpenHistory={() => navigate("history")}
              />}
              {page === "result" && resultLoading && <div className="loading-state" role="status">Loading saved prediction…</div>}
              {page === "result" && !resultLoading && result && <ResultPage
                result={result}
                onAgain={() => navigate("recommend")}
                onHistory={() => navigate("history")}
                onSaveArea={savePredictionArea}
                loadSoilHealth={loadPredictionSoilHealth}
              />}
              {page === "result" && !resultLoading && !result && <UnavailablePredictionPage message={resultError || "This prediction record is unavailable."} onHistory={() => navigate("history")} />}
              {page === "dashboard" && <DashboardPage
                data={dashboard}
                loading={loading}
                records={analyticsRecords}
                recordsLoading={analyticsLoading}
                recordsError={analyticsError}
                timeAnalytics={timeAnalytics}
                timeAnalyticsLoading={timeAnalyticsLoading}
                timeAnalyticsError={timeAnalyticsError}
                analyticsRange={analyticsRange}
                onRangeChange={setAnalyticsRange}
                onRefresh={refreshDashboardAnalytics}
                onOpenRecord={openPredictionRecord}
              />}
              {page === "history" && <HistoryPage
                data={history}
                loading={loading}
                onRefresh={() => loadHistory(history?.offset || 0)}
                onPageChange={loadHistory}
                onOpenRecord={openPredictionRecord}
              />}
              {page === "about" && <AboutPage onStart={() => navigate("recommend")} />}
              {page === "profile" && <ProfilePage
                initialProfile={profileSummary}
                onProfileChange={updateAccountProfile}
                scrollTarget={profileSectionTarget}
                onSectionTargetHandled={setProfileSectionTarget}
                onBack={() => navigate(authUser?.role === "ADMIN" ? "adminDashboard" : "overview")}
                onLogout={logout}
              />}
              </Suspense>
            </motion.div>
          </AnimatePresence>
        </div>
        <footer className="footer"><span>FIELDWISE · CROP RECOMMENDATION</span><span>Recommendations are decision support, not a guarantee of yield.</span></footer>
      </main>
    </div>
    <FieldwiseChatbot key={authUser?.id ?? "guest"} currentUserId={authUser?.id} onAgentAction={executeAgentAction} />
    </>
  );
}

function pageLabel(page) {
  return {
    home: "Home",
    overview: "Overview",
    recommend: "New recommendation",
    photoReport: "Photo soil report",
    cropLibrary: "Crop library",
    weather: "Weather",
    fertilizer: "Fertilizer recommendations",
    adminDashboard: "Admin dashboard",
    adminUsers: "User management",
    adminAdmins: "Admin management",
    adminCrops: "Crop management",
    adminAnalytics: "Analytics",
    passwordReset: "Reset password",
    result: "Recommendation",
    dashboard: "Dashboard",
    history: "Prediction history",
    about: "About Fieldwise",
    profile: "Profile",
  }[page];
}

function localDateString() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function formatCoordinate(value, positiveHemisphere, negativeHemisphere) {
  return `${Math.abs(value).toFixed(5)}° ${value < 0 ? negativeHemisphere : positiveHemisphere}`;
}

function locationLabel(...parts) {
  const unique = [];
  parts.filter(Boolean).forEach((part) => {
    const value = part.trim();
    if (!unique.some((existing) => existing.toLocaleLowerCase() === value.toLocaleLowerCase())) {
      unique.push(value);
    }
  });
  return unique.join(", ");
}

function WorkspaceHomePage({ dashboard, weather, onStart, onExplore }) {
  const [activeCrop, setActiveCrop] = useState(0);
  const [cropSearch, setCropSearch] = useState("");
  const [cropCategory, setCropCategory] = useState("All");
  const reduceMotion = useReducedMotion();
  const heroRef = useRef(null);
  const { scrollYProgress } = useScroll({
    target: heroRef,
    offset: ["start start", "end start"],
  });
  const heroParallax = useTransform(scrollYProgress, [0, 1], reduceMotion ? [0, 0] : [0, 24]);
  const categories = ["All", ...new Set(cropCatalog.map((crop) => crop.type))];
  const query = cropSearch.trim().toLocaleLowerCase();
  const filteredCrops = cropCatalog.filter((item) => {
    const matchesCategory = cropCategory === "All" || item.type === cropCategory;
    const matchesSearch = !query || `${item.name} ${item.type} ${item.description}`.toLocaleLowerCase().includes(query);
    return matchesCategory && matchesSearch;
  });
  const crop = filteredCrops[activeCrop];
  const changeCropSearch = (value) => {
    setCropSearch(value);
    setActiveCrop(0);
  };
  const changeCropCategory = (value) => {
    setCropCategory(value);
    setActiveCrop(0);
  };
  return (
    <div className="landing-page">
      <Reveal as="section" className="landing-hero" ref={heroRef}>
        <div className="landing-copy">
          <div className="landing-kicker"><span className="brand-mini-mark"><img src="/fieldwise-logo.png" alt="" /></span> FIELDWISE · AGRICULTURAL INTELLIGENCE</div>
          <h1 className="glow-heading">Smarter Farming.<br /><em>Better Decisions.</em><br />Sustainable Growth.</h1>
          <p>Review crop options using measured soil values and local context.</p>
          <div className="hero-actions">
            <motion.button className="button button-dark glow-button" onClick={onStart} whileHover={{ y: -3 }} whileTap={{ scale: 0.97 }}>Get started <AppIcon icon={ArrowUpRight} size={16} /></motion.button>
            <motion.button className="button button-outline" onClick={onExplore} whileHover={{ y: -2 }} whileTap={{ scale: 0.97 }}>Explore features <AppIcon icon={ArrowDown} size={16} /></motion.button>
          </div>
          <div className="landing-proof">
            <span className="proof-icon"><AppIcon icon={Leaf} size={19} /></span>
            <span><b>Soil + climate inputs</b><small>Seven measured field values</small></span>
            <i />
            <span><b>Transparent results</b><small>Crop suggestion and confidence indicator</small></span>
          </div>
        </div>
        <div className="landing-art-wrap">
          <motion.img className="landing-art-image" src="/fieldwise-landscape.svg" alt="Illustration of cultivated green fields, young crops and a connected sun" style={{ y: heroParallax }} initial={reduceMotion ? false : { opacity: 0, scale: 1.04 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: reduceMotion ? 0 : 0.8 }} />
          <motion.div className="landing-weather-card" initial={reduceMotion ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1 }} transition={{ delay: reduceMotion ? 0 : 0.45, duration: reduceMotion ? 0 : 0.4 }}>
            <span className="weather-card-icon"><AppIcon icon={CloudSun} size={22} /></span>
            {weather
              ? <div><small>LOCAL CONDITIONS</small><b>{weather.temperature_2m ?? "—"}°C <span>·</span> {weather.relative_humidity_2m ?? "—"}% humidity</b><small>Precipitation shown is a daily forecast</small></div>
              : <div><small>WEATHER CONTEXT</small><b>Grounded in your location</b><small>Detect a location in a recommendation</small></div>}
          </motion.div>
          <div className="landing-art-caption"><span className="status-dot" /> Practical insights, rooted in real inputs</div>
        </div>
      </Reveal>

      <Reveal as="section" className="landing-stat-strip" aria-label="Saved recommendation statistics">
        <div><span>FIELD MEASUREMENTS</span><b className="glow-text">7 values</b><small>Soil and climate context</small></div>
        <div><span>RECORDED ACTIVITY</span><b className="glow-text">{dashboard ? <AnimatedNumber value={dashboard.total_predictions} /> : "—"}</b><small>Saved recommendations</small></div>
        <div><span>TOP RECORDED CROP</span><b className="stat-crop glow-text">{dashboard?.top_crop || (dashboard?.total_predictions === 0 ? "No records yet" : "—")}</b><small>From actual history, not a forecast</small></div>
        <div className="landing-stat-note"><b>Decision support, not a guarantee.</b><small>Crop names only · no yield estimates.</small></div>
      </Reveal>

      <Reveal as="section" id="landing-features" className="landing-section">
        <div className="section-heading">
          <div><div className="eyebrow"><span className="eyebrow-line" />MADE FOR FIELD DECISIONS</div><h2>Insight that starts<br /><em>with your field.</em></h2></div>
          <p>Location, soil and climate inputs in one clear workflow.</p>
        </div>
        <div className="feature-grid">
          <FeatureCard number="01" title="Start with the place" text="Find local weather and regional season context." icon={MapPin} />
          <FeatureCard number="02" title="Bring measured soil data" text="Enter N, P, K and pH from your soil report." icon={Sprout} />
          <FeatureCard number="03" title="Review your recommendation" text="See the suggested crop and confidence score." icon={TrendingUp} />
        </div>
      </Reveal>

      <Reveal as="section" className="crop-showcase">
        <div className="crop-showcase-copy">
          <div className="eyebrow"><span className="eyebrow-line" />CROPS IN AGRICULTURE</div>
          <h2>Rooted in the<br /><em>real world.</em></h2>
          <p>Search or filter the supported crop classes.</p>
          <label className="crop-search"><AppIcon icon={Search} size={18} /><input type="search" value={cropSearch} onChange={(event) => changeCropSearch(event.target.value)} placeholder="Search crops" aria-label="Search crop classes" /></label>
          <div className="crop-categories" aria-label="Filter by crop category">
            {categories.map((category) => <button key={category} type="button" className={cropCategory === category ? "active" : ""} aria-pressed={cropCategory === category} onClick={() => changeCropCategory(category)}>{category}</button>)}
          </div>
          <div className="carousel-controls">
            <button type="button" aria-label="Previous crop" disabled={!filteredCrops.length} onClick={() => setActiveCrop((activeCrop + filteredCrops.length - 1) % filteredCrops.length)}><AppIcon icon={ArrowLeft} size={18} /></button>
            <span aria-live="polite" aria-label={`Crop ${filteredCrops.length ? activeCrop + 1 : 0} of ${filteredCrops.length}`}>{String(filteredCrops.length ? activeCrop + 1 : 0).padStart(2, "0")} <i>/</i> {String(filteredCrops.length).padStart(2, "0")}</span>
            <button type="button" aria-label="Next crop" disabled={!filteredCrops.length} onClick={() => setActiveCrop((activeCrop + 1) % filteredCrops.length)}><AppIcon icon={ArrowRight} size={18} /></button>
          </div>
        </div>
        {crop ? <AnimatePresence mode="wait" initial={false}>
          <motion.article className="crop-feature-card glow-frame" key={crop.id} aria-label={`${crop.name}, crop ${activeCrop + 1} of ${filteredCrops.length}`} initial={reduceMotion ? false : { opacity: 0, x: 14 }} animate={{ opacity: 1, x: 0 }} exit={reduceMotion ? undefined : { opacity: 0, x: -14 }} transition={{ duration: reduceMotion ? 0 : 0.25 }}>
            <div className="crop-feature-art"><img src={getCropImageSrc(crop.name)} alt={`Original ${crop.name.toLowerCase()} illustration`} loading={activeCrop === 0 ? "eager" : "lazy"} /></div>
            <div className="crop-feature-info"><span>{crop.type}</span><h3>{crop.name}</h3><p>{crop.description}</p><div className="crop-feature-season"><span>TYPICAL GROWING SEASON</span><b>{crop.season}</b></div></div>
          </motion.article>
        </AnimatePresence> : <div className="crop-empty-state"><b>No matching crop classes</b><span>Try a different search or category.</span></div>}
      </Reveal>

      <Reveal as="section" className="landing-cta">
        <div><span className="eyebrow">A CLEARER START FOR YOUR NEXT DECISION</span><h2>Know your inputs.<br /><em>Explore your options.</em></h2></div>
        <motion.button className="button button-dark glow-button" onClick={onStart} whileHover={{ y: -3 }} whileTap={{ scale: 0.97 }}>Start a recommendation <AppIcon icon={ArrowUpRight} size={16} /></motion.button>
      </Reveal>
    </div>
  );
}

function FeatureCard({ number, title, text, icon }) {
  const reduceMotion = useReducedMotion();
  return <Reveal className="feature-reveal"><motion.article className="feature-card glow-frame" whileHover={reduceMotion ? undefined : { y: -5 }} transition={{ duration: reduceMotion ? 0 : 0.2 }}><span className="feature-card-top"><b>{number}</b><i><AppIcon icon={icon} size={21} /></i></span><h3>{title}</h3><p>{text}</p></motion.article></Reveal>;
}

function OverviewPage({ data, loading, records, recordsLoading, recordsError, timeAnalytics, timeAnalyticsLoading, timeAnalyticsError, location, weather, season, onDetectLocation, detectingLocation, onStart, onHistory, onDashboard, onOpenRecord }) {
  const recent = data?.recent || [];
  const lastWeather = recent.find((record) => record.weather_temperature_2m != null || record.weather_daily_precipitation_mm != null);
  const weatherSnapshot = weather || lastWeather;
  const savedSeason = recent.find((record) => record.season)?.season || "";
  const displayedSeason = season || savedSeason;
  const currentHour = new Date().getHours();
  const greeting = currentHour < 12 ? "Good morning" : currentHour < 17 ? "Good afternoon" : "Good evening";
  const liveLocation = locationLabel(location.name, location.district, location.state);
  const savedLocation = lastWeather ? locationLabel(lastWeather.location_name, lastWeather.district, lastWeather.state) : "";
  const isLiveWeather = Boolean(weather);
  const seasonNote = season ? "Detected for the selected regional calendar" : savedSeason ? "Most recent saved season metadata; not a current detection" : "Choose a location to detect its regional season";
  const latestSoil = recent[0];

  return (
    <div className="overview-page">
      <Reveal as="section" className="overview-welcome">
        <div><div className="eyebrow"><span className="eyebrow-line" />FIELDWISE OVERVIEW</div><h1 className="glow-heading">{greeting}, farmer.<br /><em>Grounded in your field.</em></h1><p>Saved predictions · local context · recent activity</p></div>
        <div className="overview-actions"><button className="button button-outline" onClick={onDashboard}>View dashboard <AppIcon icon={ArrowUpRight} size={16} /></button><button className="button button-dark glow-button" onClick={onStart}>New recommendation <AppIcon icon={Sprout} size={16} /></button></div>
      </Reveal>

      {loading && !data
        ? <div className="overview-skeleton" aria-label="Loading saved field data" aria-busy="true"><div /><div /><div /><div /></div>
        : data && <>
          <Reveal as="section" className="overview-metrics">
            <Metric icon={Database} label="SAVED RECOMMENDATIONS" value={<AnimatedNumber value={data.total_predictions} />} note="Records in your database" />
            <Metric icon={Sprout} label="UNIQUE CROPS RECOMMENDED" value={data.crop_distribution.length} note="Distinct saved crop classes" />
            <Metric icon={Gauge} label="AVERAGE PREDICTION CONFIDENCE" value={data.average_confidence == null ? "—" : `${(data.average_confidence * 100).toFixed(1)}%`} note="A system score, not a guarantee of suitability" />
          </Reveal>

          <Reveal as="section" className="overview-feature-grid">
            <article className="overview-panel weather-panel glow-frame">
              <div className="panel-heading"><div><span className="panel-eyebrow">LOCAL WEATHER</span><h2>{weatherSnapshot ? weatherDescription(weatherSnapshot.weather_condition) : "Weather at your field"}</h2></div><span className="weather-sun"><AppIcon icon={CloudSun} size={22} /></span></div>
              <p className="panel-location">{liveLocation || savedLocation || "Location not selected"}{weatherSnapshot && <span>{isLiveWeather ? ` · ${weatherFreshnessLabel(weatherSnapshot)}` : " · Latest saved reading"}</span>}</p>
              {weatherSnapshot ? <div className="overview-weather-values">
                <div><small><AppIcon icon={Thermometer} size={13} /> TEMPERATURE</small><b>{(weatherSnapshot.temperature_2m ?? weatherSnapshot.weather_temperature_2m) == null ? "—" : `${weatherSnapshot.temperature_2m ?? weatherSnapshot.weather_temperature_2m}°`}</b><span>°C</span></div>
                <div><small><AppIcon icon={Droplets} size={13} /> HUMIDITY</small><b>{(weatherSnapshot.relative_humidity_2m ?? weatherSnapshot.weather_relative_humidity) == null ? "—" : `${weatherSnapshot.relative_humidity_2m ?? weatherSnapshot.weather_relative_humidity}%`}</b><span>Relative</span></div>
                <div><small><AppIcon icon={CloudRain} size={13} /> PRECIPITATION</small><b>{(weatherSnapshot.daily_precipitation_sum_mm ?? weatherSnapshot.weather_daily_precipitation_mm) == null ? "—" : `${weatherSnapshot.daily_precipitation_sum_mm ?? weatherSnapshot.weather_daily_precipitation_mm}`}</b><span>mm · forecast</span></div>
              </div> : <div className="widget-empty"><p>Choose a location to see available weather context. Precipitation is a daily forecast, not observed rainfall.</p><button className="button button-outline" onClick={onDetectLocation} disabled={detectingLocation}><AppIcon icon={LocateFixed} size={16} />{detectingLocation ? "Detecting…" : "Detect my location"}</button></div>}
              {weatherSnapshot && <small className="weather-footnote">{weatherSnapshot.current_time || weatherSnapshot.weather_current_time || "Daily precipitation is forecast, not model rainfall."} · WeatherAPI.com</small>}
            </article>

            <article className="overview-panel season-panel glow-frame">
              <div className="panel-heading"><div><span className="panel-eyebrow">REGIONAL SEASON</span><h2>{displayedSeason || "Season not detected"}</h2></div><span className="season-icon"><AppIcon icon={Wheat} size={22} /></span></div>
              <p className="panel-location">{seasonNote}</p>
              <SeasonTimelineVisualization currentSeason={season} distribution={data.season_distribution} />
              <p className="season-disclaimer">Regional timing varies. Confirm sowing dates with local agricultural guidance; season is metadata, not a model feature.</p>
            </article>
          </Reveal>

          <Reveal as="section" className="overview-chart-grid">
            <CropDistributionDonut items={data.crop_distribution} />
            <OverviewTimeAnalytics data={timeAnalytics} loading={timeAnalyticsLoading} error={timeAnalyticsError} />
          </Reveal>
          <Reveal as="section" className="overview-chart-grid overview-single-chart">
            <HorizontalCropBars items={data.crop_distribution} />
          </Reveal>

          <Reveal as="section" className="overview-feature-grid lower-grid">
            <article className="overview-panel soil-panel">
              <div className="panel-heading"><div><span className="panel-eyebrow">SOIL HEALTH</span><h2>Use measured values</h2></div><span className="soil-icon"><AppIcon icon={Sprout} size={22} /></span></div>
              {latestSoil ? <><p className="panel-location"><AppIcon icon={CalendarDays} size={14} /> Latest saved input · {new Date(latestSoil.predicted_at).toLocaleDateString()}</p><div className="soil-values">{[["Nitrogen", latestSoil.nitrogen, "N"], ["Phosphorus", latestSoil.phosphorus, "P"], ["Potassium", latestSoil.potassium, "K"], ["Soil pH", latestSoil.ph, "pH"]].map(([label, value, unit]) => <div key={unit}><small>{label}</small><b>{value}</b><span>{unit}</span></div>)}</div></> : <div className="widget-empty"><p>No soil inputs have been saved yet. Enter values from your Soil Health Card or lab report.</p><button className="button button-dark" onClick={onStart}>Add measured soil values <AppIcon icon={ArrowUpRight} size={16} /></button></div>}
            </article>
            <article className="overview-panel tips-panel">
              <div className="panel-heading"><div><span className="panel-eyebrow">FIELDWISE NOTES</span><h2>Keep context clear</h2></div><span className="note-icon"><AppIcon icon={Lightbulb} size={22} /></span></div>
              <ul className="field-notes"><li title="Keep each soil result linked to its sample location and date."><b>Plot readings</b><span>Location + date</span></li><li title="Daily precipitation forecast is not substituted for model rainfall input."><b>Forecast ≠ measurement</b><span>Rainfall stays separate</span></li><li title="Confirm crop and season decisions with local agricultural guidance."><b>Check local guidance</b><span>Regional advice</span></li></ul>
            </article>
          </Reveal>

          <Reveal as="section" className="overview-activity">
            <div className="activity-heading"><div><span className="panel-eyebrow">RECENT ACTIVITY</span><h2>Your saved recommendations</h2></div><button className="button button-outline" onClick={onHistory}>View full history <AppIcon icon={ArrowUpRight} size={16} /></button></div>
            {recent.length ? <HistoryTable items={recent} onOpenRecord={onOpenRecord} /> : <div className="empty-state"><b>No recommendation history yet</b><p>When you save a prediction, its real record will appear here.</p><button className="button button-dark" onClick={onStart}>Create your first recommendation</button></div>}
          </Reveal>
        </>}
    </div>
  );
}

function ChartEmptyState({ loading, error, empty }) {
  return <div className="widget-empty" role={error ? "alert" : undefined}><p>{loading ? "Loading saved records…" : error ? `Chart unavailable: ${error}` : empty}</p></div>;
}

function SeasonTimelineVisualization({ currentSeason, distribution }) {
  const [selectedSeason, setSelectedSeason] = useState(currentSeason || "");
  const seasons = [
    { name: "Kharif", phase: "Monsoon cycle" },
    { name: "Rabi", phase: "Cool-season cycle" },
    { name: "Zaid", phase: "Summer cycle" },
  ];
  useEffect(() => {
    if (currentSeason) setSelectedSeason(currentSeason);
  }, [currentSeason]);
  const getCount = (name) => distribution.find((item) => item.season === name)?.count || 0;
  const otherSeasons = distribution.filter((item) => !seasons.some((season) => season.name === item.season));
  const selectedCount = selectedSeason ? getCount(selectedSeason) : null;

  return <>
    <div className="season-timeline interactive-season-timeline" aria-label="Select an agricultural season to inspect saved records">
      {seasons.map((item, index) => <button key={item.name} type="button" className={`season-phase ${selectedSeason === item.name ? "active" : ""} ${currentSeason === item.name ? "detected" : ""}`} aria-pressed={selectedSeason === item.name} onClick={() => setSelectedSeason(item.name)}>
        <span className="season-phase-node">{currentSeason === item.name ? "✓" : `0${index + 1}`}</span><b>{item.name}</b><small>{item.phase}</small><strong>{getCount(item.name)} saved</strong>
      </button>)}
    </div>
    <p className="season-selected-count">{selectedCount == null ? "Select a season to see its saved record count." : `${selectedSeason}: ${selectedCount} saved ${selectedCount === 1 ? "recommendation" : "recommendations"}.`}</p>
    {otherSeasons.length > 0 && <div className="season-legacy-counts"><span>Other stored labels</span>{otherSeasons.map((item) => <b key={item.season}>{item.season} · {item.count}</b>)}</div>}
  </>;
}

function ChartPanelHeading({ eyebrow, title, icon }) {
  return <div className="panel-heading"><div><span className="panel-eyebrow">{eyebrow}</span><h2>{title}</h2></div><span className="chart-icon"><AppIcon icon={icon} size={21} /></span></div>;
}

const cropDistributionColors = [
  "#527653", "#789562", "#a9ba84", "#c5a75f", "#8d7955",
  "#83a9a0", "#b27a5c", "#8d9eb0", "#b17d83", "#738b72",
  "#547f91", "#a47d4f", "#7c6f9c", "#9aa85d", "#bf8e70",
  "#4f8870", "#c09b67", "#6686a4", "#9a6f5f", "#899a82",
  "#b06f76", "#6f8eab",
];

function CropDistributionDonut({ items }) {
  const [activeCrop, setActiveCrop] = useState(null);
  const [hoveredCrop, setHoveredCrop] = useState(null);
  const total = items.reduce((sum, item) => sum + item.count, 0);
  const radius = 65;
  const circumference = 2 * Math.PI * radius;
  const highlightedCrop = hoveredCrop || activeCrop;
  let offset = 0;

  return <article className="overview-panel chart-panel">
    <ChartPanelHeading eyebrow="SAVED DATABASE RECORDS" title="Crop recommendation mix" icon={ChartPie} />
    {items.length ? <div className="donut-chart-layout">
      <svg className="donut-chart-svg" viewBox="0 0 220 220" role="img" aria-label={`Crop recommendation distribution across ${total} saved records`}>
        <title>Actual saved recommendation counts by crop class</title>
        <g transform="rotate(-90 110 110)">{items.map((item, index) => {
          const length = (item.count / total) * circumference;
          const segment = <circle
            key={item.crop}
            className={highlightedCrop === item.crop ? "donut-segment highlighted" : "donut-segment"}
            cx="110"
            cy="110"
            r={radius}
            fill="none"
            stroke={cropDistributionColors[index % cropDistributionColors.length]}
            strokeWidth={highlightedCrop === item.crop ? 31 : 26}
            strokeDasharray={`${length} ${circumference}`}
            strokeDashoffset={-offset}
            opacity={highlightedCrop === null || highlightedCrop === item.crop ? 1 : 0.28}
            onMouseEnter={() => setHoveredCrop(item.crop)}
            onMouseLeave={() => setHoveredCrop(null)}
            onFocus={() => setHoveredCrop(item.crop)}
            onBlur={() => setHoveredCrop(null)}
            tabIndex="0"
            aria-label={`${item.crop}: ${item.count} saved ${item.count === 1 ? "recommendation" : "recommendations"}`}
          ><title>{`${item.crop}: ${item.count} saved ${item.count === 1 ? "recommendation" : "recommendations"}`}</title></circle>;
          offset += length;
          return segment;
        })}</g>
      </svg>
      <div className="donut-chart-legend" aria-label="Crop distribution legend">{items.map((item, index) => <button
        key={item.crop}
        type="button"
        className={`${activeCrop === item.crop ? "active" : ""} ${hoveredCrop === item.crop ? "hovered" : ""}`}
        aria-label={`${item.crop}: ${item.count} predictions`}
        aria-pressed={activeCrop === item.crop}
        onMouseEnter={() => setHoveredCrop(item.crop)}
        onMouseLeave={() => setHoveredCrop(null)}
        onFocus={() => setHoveredCrop(item.crop)}
        onBlur={() => setHoveredCrop(null)}
        onClick={() => setActiveCrop(activeCrop === item.crop ? null : item.crop)}
      ><i style={{ backgroundColor: cropDistributionColors[index % cropDistributionColors.length] }} /><span>{item.crop}</span><b>— {item.count}</b></button>)}</div>
    </div> : <ChartEmptyState empty="Crop distribution will appear after recommendations are saved." />}
    <small className="chart-footnote">Each segment represents saved predictions; this is not a forecast.</small>
  </article>;
}

const timeGranularities = [
  { key: "daily", label: "Daily" },
  { key: "monthly", label: "Monthly" },
  { key: "yearly", label: "Yearly" },
];

function OverviewTimeAnalytics({ data, loading, error }) {
  const [granularity, setGranularity] = useState("daily");
  return <article className="overview-panel chart-panel time-analytics-overview">
    <ChartPanelHeading eyebrow="ALL SAVED PREDICTIONS" title="Prediction activity" icon={ChartLine} />
    <div className="time-analytics-toolbar">
      <div className="time-granularity-tabs" role="tablist" aria-label="Prediction chart interval">
        {timeGranularities.map((item) => <button
          key={item.key}
          type="button"
          role="tab"
          aria-selected={granularity === item.key}
          className={granularity === item.key ? "active" : ""}
          onClick={() => setGranularity(item.key)}
        >{item.label}</button>)}
      </div>
      {data?.timezone && <small>Local time · {data.timezone}</small>}
    </div>
    <TimeTrendChart
      buckets={data?.[granularity]}
      granularity={granularity}
      loading={loading}
      error={error}
      empty="No saved predictions are available for this period."
    />
  </article>;
}

const trendColors = ["#527653", "#c29c4d", "#789562", "#8d7955", "#83a9a0"];

function formatTrendPeriod(period, granularity) {
  if (granularity === "yearly") return period;
  const parsed = new Date(`${granularity === "monthly" ? `${period}-01` : period}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return period;
  return new Intl.DateTimeFormat(undefined, granularity === "daily"
    ? { month: "short", day: "numeric" }
    : { month: "short", year: "numeric" }).format(parsed);
}

function TimeTrendChart({ buckets, granularity, loading, error, empty }) {
  const reduceMotion = useReducedMotion();
  const [hiddenSeries, setHiddenSeries] = useState([]);
  if (error) return <ChartEmptyState error={error} />;
  if (loading) return <ChartEmptyState loading />;
  if (!buckets?.length || buckets.every((bucket) => bucket.predictions === 0)) {
    return <ChartEmptyState empty={empty} />;
  }

  const cropTotals = new Map();
  buckets.forEach((bucket) => bucket.crop_counts.forEach(({ crop, count }) => {
    cropTotals.set(crop, (cropTotals.get(crop) || 0) + count);
  }));
  const topCrops = [...cropTotals.entries()]
    .sort((first, second) => second[1] - first[1])
    .slice(0, 4)
    .map(([crop]) => crop);
  const series = [
    { key: "total", label: "All predictions", color: trendColors[0], count: (bucket) => bucket.predictions },
    ...topCrops.map((crop, index) => ({
      key: `crop-${crop}`,
      label: crop,
      color: trendColors[(index + 1) % trendColors.length],
      count: (bucket) => bucket.crop_counts.find((item) => item.crop === crop)?.count || 0,
    })),
  ];
  const visibleSeries = series.filter((item) => !hiddenSeries.includes(item.key));
  const maxCount = Math.max(1, ...series.flatMap((item) => buckets.map(item.count)));
  const plot = { left: 64, right: 738, top: 26, bottom: 270 };
  const plotWidth = plot.right - plot.left;
  const plotHeight = plot.bottom - plot.top;
  const xFor = (index) => buckets.length === 1
    ? plot.left + plotWidth / 2
    : plot.left + (index / (buckets.length - 1)) * plotWidth;
  const yFor = (count) => plot.bottom - (count / maxCount) * plotHeight;
  const tickIndexes = new Set(Array.from({ length: Math.min(7, buckets.length) }, (_, index) => (
    Math.round(index * (buckets.length - 1) / (Math.min(7, buckets.length) - 1 || 1))
  )));
  const yTicks = [...new Set(Array.from({ length: 5 }, (_, step) => (
    Math.round(maxCount * (4 - step) / 4)
  )))];
  const axisTitle = granularity === "daily" ? "Date" : granularity === "monthly" ? "Month" : "Year";

  return <div className="time-trend-chart">
    <svg className="time-trend-svg" viewBox="0 0 760 338" role="img" aria-label={`${granularity} prediction counts across ${buckets.length} periods`}>
      <title>{`${granularity[0].toUpperCase()}${granularity.slice(1)} prediction counts from saved database records`}</title>
      {yTicks.map((count) => {
        const y = yFor(count);
        return <g key={count}>
          <line x1={plot.left} y1={y} x2={plot.right} y2={y} className="chart-grid-line" />
          <text x={plot.left - 10} y={y + 4} textAnchor="end">{count}</text>
        </g>;
      })}
      {visibleSeries.map((item) => {
        const points = buckets.map((bucket, index) => `${xFor(index)},${yFor(item.count(bucket))}`).join(" ");
        return <g key={item.key}>
          {buckets.length > 1 && <motion.polyline
            points={points}
            fill="none"
            stroke={item.color}
            strokeWidth={item.key === "total" ? 3.5 : 2}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduceMotion ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: reduceMotion ? 0 : 0.65, ease: "easeOut" }}
          />}
          {buckets.map((bucket, index) => {
            const count = item.count(bucket);
            return <circle
              key={`${item.key}-${bucket.period}`}
              cx={xFor(index)}
              cy={yFor(count)}
              r={item.key === "total" ? 4 : 3}
              fill={item.color}
              className="time-trend-point"
            ><title>{`${formatTrendPeriod(bucket.period, granularity)} · ${item.label}: ${count} ${count === 1 ? "prediction" : "predictions"}`}</title></circle>;
          })}
        </g>;
      })}
      {buckets.map((bucket, index) => tickIndexes.has(index) && <text
        key={bucket.period}
        x={xFor(index)}
        y={plot.bottom + 22}
        textAnchor="middle"
      >{formatTrendPeriod(bucket.period, granularity)}</text>)}
      <text x="17" y={(plot.top + plot.bottom) / 2} textAnchor="middle" transform={`rotate(-90 17 ${(plot.top + plot.bottom) / 2})`}>Predictions</text>
      <text x={(plot.left + plot.right) / 2} y="329" textAnchor="middle">{axisTitle}</text>
    </svg>
    <div className="time-trend-legend" aria-label="Toggle chart series">
      {series.map((item) => <button
        key={item.key}
        type="button"
        aria-pressed={!hiddenSeries.includes(item.key)}
        className={hiddenSeries.includes(item.key) ? "muted" : ""}
        onClick={() => setHiddenSeries((current) => current.includes(item.key)
          ? current.filter((key) => key !== item.key)
          : [...current, item.key])}
      ><i style={{ backgroundColor: item.color }} /><AppIcon icon={item.key === "total" ? ChartLine : Sprout} size={13} />{item.label}</button>)}
    </div>
    <small className="chart-footnote">Counts are grouped in the selected local time zone; missing dates are zero-filled.</small>
  </div>;
}

function HorizontalCropBars({ items }) {
  const reduceMotion = useReducedMotion();
  const topItems = items.slice(0, 8);
  const maxCount = Math.max(0, ...topItems.map((item) => item.count));
  return <article className="overview-panel chart-panel">
    <ChartPanelHeading eyebrow="ALL SAVED PREDICTIONS" title="Most recommended crops" icon={TrendingUp} />
    {topItems.length ? <div className="crop-bar-list">{topItems.map((item, index) => <div className="crop-bar-row" key={item.crop} title={`${item.crop}: ${item.count} saved recommendations`}>
      <div><span>{item.crop}</span><b>{item.count}</b></div><span className="crop-bar-track"><motion.i initial={reduceMotion ? false : { width: 0 }} whileInView={{ width: `${(item.count / maxCount) * 100}%` }} viewport={{ once: true }} transition={{ duration: reduceMotion ? 0 : 0.65, delay: reduceMotion ? 0 : index * 0.04 }} /></span>
    </div>)}</div> : <ChartEmptyState empty="No saved crop recommendations yet." />}
    <small className="chart-footnote">Horizontal bars compare actual database counts; displaying the top {topItems.length} crop classes.</small>
  </article>;
}

function AboutPage({ onStart }) {
  return <div className="about-page">
    <Reveal as="section" className="about-hero"><img src="/fieldwise-logo.png" alt="" /><div><div className="eyebrow"><span className="eyebrow-line" />ABOUT FIELDWISE</div><h1 className="glow-heading">Technology in service<br /><em>of better decisions.</em></h1><p>We connect measured field inputs with local context. Missing values are never guessed.</p></div></Reveal>
    <Reveal className="about-grid">
      <article className="overview-panel"><div className="about-card-heading"><span className="about-icon"><AppIcon icon={BrainCircuit} size={20} /></span><div><span className="panel-eyebrow">FIELD INSIGHTS</span><h2>Crop recommendations</h2></div></div><div className="about-visual-values" title="Suggestions use seven measured soil and climate values. The confidence indicator is not a guarantee of suitability or yield."><span><AppIcon icon={Database} size={14} />7 measurements</span><span><AppIcon icon={Sprout} size={14} />Crop suggestion</span><span><AppIcon icon={Gauge} size={14} />Confidence</span></div></article>
      <article className="overview-panel"><div className="about-card-heading"><span className="about-icon"><AppIcon icon={Database} size={20} /></span><div><span className="panel-eyebrow">YOUR FIELD RECORDS</span><h2>Your saved recommendations</h2></div></div><div className="about-visual-values" title="Your recommendations use saved field details. Farmer-entered soil values and forecast weather remain separate."><span><AppIcon icon={History} size={14} />Your history</span><span><AppIcon icon={Sprout} size={14} />Measured soil</span><span><AppIcon icon={CloudRain} size={14} />Forecast separate</span></div></article>
      <article className="overview-panel"><div className="about-card-heading"><span className="about-icon"><AppIcon icon={MapPin} size={20} /></span><div><span className="panel-eyebrow">LOCAL CONTEXT</span><h2>Designed for your region</h2></div></div><div className="about-visual-values" title="Location comes from GPS or place search. Weather comes from WeatherAPI.com; regional season calendars provide metadata only."><span><AppIcon icon={LocateFixed} size={14} />GPS / search</span><span><AppIcon icon={CloudSun} size={14} />Weather</span><span><AppIcon icon={Wheat} size={14} />Season metadata</span></div></article>
      <article className="overview-panel"><div className="about-card-heading"><span className="about-icon"><AppIcon icon={Layers} size={20} /></span><div><span className="panel-eyebrow">FIELDWISE WORKFLOW</span><h2>Your field, your context</h2></div></div><ul className="tech-stack-list">
        <li><AppIcon icon={Layers} size={16} /> Measured soil and climate</li>
        <li><AppIcon icon={Server} size={16} /> Local weather context</li>
        <li><AppIcon icon={Database} size={16} /> Saved recommendations</li>
        <li><AppIcon icon={BrainCircuit} size={16} /> Regional season information</li>
      </ul></article>
    </Reveal>
    <Reveal as="section" className="about-cta glow-frame"><div><h2 className="glow-heading">Ready to assess your field?</h2><p>Bring measured soil values to start.</p></div><button className="button button-dark glow-button" onClick={onStart}>New recommendation <AppIcon icon={ArrowUpRight} size={16} /></button></Reveal>
  </div>;
}

function RecommendationPage({
  startPhotoMethod = false,
  form,
  states,
  season,
  seasonNote,
  seasonDetectionStatus,
  location,
  locationSearch,
  locationOptions,
  locationLoading,
  detectingLocation,
  weather,
  weatherLoading,
  useWeatherInputs,
  loading,
  onLocationChange,
  onSearchChange,
  onChooseLocation,
  onDetectLocation,
  onSearchLocation,
  onFetchWeather,
  onUseWeatherInputs,
  onChange,
  onSeason,
  onSubmit,
  onSubmitExtracted,
  onDetectPhotoLocation,
  onSearchPhotoLocation,
  onResolvePhotoLocation,
  onDetectPhotoSeason,
  manualMethodVersion,
}) {
  const seasonStatuses = {
    idle: "Choose a state to detect season.",
    loading: "Detecting season…",
    detected: "Detected automatically; edit if needed.",
    manual: "Selected manually.",
    unconfigured: "No local calendar; choose manually.",
    none: "No season detected; choose manually.",
    error: "Detection unavailable; choose manually.",
  };
  const seasonStatus = seasonStatuses[seasonDetectionStatus] || seasonStatuses.idle;

  return (
    <div className="recommendation-page">
      <Reveal><div className="page-intro"><div className="eyebrow"><span className="eyebrow-line" />FIELD ASSESSMENT</div><h1 className="glow-heading">Tell us about<br /><em>your field.</em></h1></div></Reveal>
      <GeminiRecommendationTools
        states={states}
        loading={loading}
        onSubmitValues={onSubmitExtracted}
        onDetectLocation={onDetectPhotoLocation}
        onSearchLocation={onSearchPhotoLocation}
        onResolveLocation={onResolvePhotoLocation}
        onDetectSeason={onDetectPhotoSeason}
        forceManualVersion={manualMethodVersion}
        startPhotoMethod={startPhotoMethod}
      >
      <Reveal delay={0.1}><form className="recommend-form glow-frame" onSubmit={onSubmit}>
        <div className="form-section-title"><span className="glow-badge">01</span><AppIcon className="form-section-icon" icon={MapPin} size={19} /><div><b>Field location</b><small>Detect location or enter it below.</small></div></div>
        <div className="location-tools">
          <motion.button className="button button-outline" type="button" onClick={onDetectLocation} disabled={detectingLocation} whileHover={{ y: -2 }} whileTap={{ scale: 0.97}}><AppIcon icon={LocateFixed} size={17} />{detectingLocation ? "Detecting…" : "Detect location"}</motion.button>
          <p className="location-attribution" title="Address labels may be approximate."><span>Coordinates sent to OpenStreetMap and WeatherAPI.com.</span> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a></p>
          <p className="field-note">A state and district are enough; exact coordinates and live weather are optional.</p>
          <div className="location-grid">
            <label className="location-field"><span className="location-field-label">State / UT</span>
              <select value={location.state} onChange={(event) => onLocationChange("state", event.target.value)}>
                <option value="">Choose state or UT</option>{indianStates.map((stateName) => <option key={stateName}>{stateName}</option>)}
              </select>
            </label>
            <label className="location-field"><span className="location-field-label">District</span>
              <input value={locationSearch.district} onChange={(event) => onSearchChange("district", event.target.value)} placeholder="District" />
            </label>
            <label className="location-field"><span className="location-field-label">Town / village <span className="location-field-optional">OPTIONAL</span></span>
              <input value={locationSearch.locality} onChange={(event) => onSearchChange("locality", event.target.value)} placeholder="Town or village" />
            </label>
          </div>
          <motion.button className="button button-outline" type="button" onClick={onSearchLocation} disabled={locationLoading} whileHover={{ y: -2 }} whileTap={{ scale: 0.97 }}><AppIcon icon={Search} size={17} />{locationLoading ? "Searching…" : "Search place"}</motion.button>
          {locationOptions.length > 0 && <div className="location-results" aria-label="Location search results">
            {locationOptions.map((option) => <button className="location-option" type="button" key={option.id} onClick={() => onChooseLocation(option)}>
              <b>{option.name}</b><span>{[option.admin2, option.admin1, "India"].filter(Boolean).join(", ")}</span>
              <small>{option.latitude.toFixed(4)}, {option.longitude.toFixed(4)}</small>
            </button>)}
          </div>}
          {location.latitude != null &&           <div className="selected-location">
            <b>{locationLabel(location.name, location.district, location.state)}</b>
            <span>{formatCoordinate(location.latitude, "N", "S")}, {formatCoordinate(location.longitude, "E", "W")}</span>
          </div>}
          {!location.state && <p className="field-note">Choose a state for season detection.</p>}
        </div>

        <div className="form-section-title section-gap"><span className="glow-badge">02</span><AppIcon className="form-section-icon" icon={CloudSun} size={19} /><div><b>Weather</b><small>Current conditions and daily forecast.</small></div></div>
        <div className="weather-toolbar"><motion.button className="button button-outline" type="button" onClick={onFetchWeather} disabled={weatherLoading || location.latitude == null} whileHover={{ y: -2 }} whileTap={{ scale: 0.97 }}><AppIcon icon={CloudSun} size={17} />{weatherLoading ? "Fetching…" : "Fetch weather"}</motion.button>
          {!weather && <span>{location.latitude == null ? "Choose a location to fetch weather." : "Weather not loaded; enter climate values below."}</span>}
          {weather && <span className="weather-source">{weatherFreshnessLabel(weather)} · WeatherAPI.com</span>}
        </div>
        {weather && <div className="weather-grid">
          <WeatherValue label="Temperature" value={weather.temperature_2m == null ? "Unavailable" : `${weather.temperature_2m} °C`} detail={`Current · ${weather.current_time}`} />
          <WeatherValue label="Humidity" value={weather.relative_humidity_2m == null ? "Unavailable" : `${weather.relative_humidity_2m} %`} detail="Relative humidity" />
          <WeatherValue label="Rain forecast" value={weather.daily_precipitation_sum_mm == null ? "Unavailable" : `${weather.daily_precipitation_sum_mm} mm`} detail={`${weather.daily_precipitation_date} · forecast only`} />
          <WeatherValue label="Wind" value={weather.wind_speed_10m == null ? "Unavailable" : `${weather.wind_speed_10m} m/s`} detail="Current · converted from km/h" />
          <WeatherValue label="Cloud cover" value={weather.cloud_cover_pct == null ? "Unavailable" : `${weather.cloud_cover_pct}%`} detail="Current" />
        </div>}
        {weather?.forecast?.length > 0 && <div className="weather-forecast-grid" aria-label="Three-day forecast">
          {weather.forecast.map((day) => <article className="weather-forecast-day" key={day.forecast_date}>
            <b>{day.forecast_date}</b>
            <span>{day.condition_text || "Forecast"}</span>
            <small>{day.min_temperature_c == null || day.max_temperature_c == null ? "Temperature unavailable" : `${day.min_temperature_c}–${day.max_temperature_c} °C`}</small>
            <small>{day.precipitation_sum_mm == null ? "Precipitation unavailable" : `${day.precipitation_sum_mm} mm forecast precipitation`}</small>
          </article>)}
        </div>}
        {weather && <label className="weather-consent"><input type="checkbox" checked={useWeatherInputs} onChange={(event) => onUseWeatherInputs(event.target.checked)} /><span title="These are current conditions, not crop-cycle averages. Use them only if they represent your field.">Use current temperature and humidity values <AppIcon icon={Info} size={14} /></span></label>}

        <div className="form-section-title section-gap"><span className="glow-badge">03</span><AppIcon className="form-section-icon" icon={Sprout} size={19} /><div><b>Soil test</b><small>Use measured values from your Soil Health Card or lab report.</small></div></div>
        <div className="form-grid soil-input-grid">{fields.filter((field) => ["N", "P", "K", "ph"].includes(field.key)).map((field) => <MeasurementField key={field.key} field={field} value={form[field.key]} onChange={onChange} />)}</div>
        <div className="form-section-title section-gap"><span className="glow-badge">04</span><AppIcon className="form-section-icon" icon={Thermometer} size={19} /><div><b>Climate inputs</b><small>Enter crop-relevant values; weather estimates are optional.</small></div></div>
        <div className="form-grid">{fields.filter((field) => ["temperature", "humidity", "rainfall"].includes(field.key)).map((field) => <MeasurementField key={field.key} field={field} value={form[field.key]} onChange={onChange} />)}</div>
        <p className="field-note rainfall-note" title="Enter measured rainfall. A daily forecast is not a seasonal rainfall measurement."><AppIcon icon={CloudRain} size={14} />Entered rainfall is separate; the daily forecast is not used.</p>
        <div className="season-field">
          <label htmlFor="season"><AppIcon icon={Wheat} size={16} /><span>Season</span><span className="season-editable">EDITABLE</span></label>
          <p className="season-status" title={`${seasonNote} Season is saved for context only; it does not affect the model.`}>{seasonStatus}</p>
          <select id="season" value={season} onChange={(event) => onSeason(event.target.value)}><option value="">Not specified</option>{["Kharif", "Rabi", "Zaid"].map((item) => <option key={item}>{item}</option>)}</select>
        </div>
        <div className="form-bottom"><span>Crop name only · no yield estimate.</span><motion.button className="button button-dark glow-button" type="submit" disabled={loading} whileHover={{ y: -2, scale: 1.02 }} whileTap={{ scale: 0.97 }}><AppIcon className={loading ? "recommendation-spinner" : ""} icon={loading ? LoaderCircle : Sprout} size={18} />{loading ? "Recommending…" : "Recommend crop"}{!loading && <AppIcon icon={ArrowRight} size={16} />}</motion.button></div>
      </form></Reveal>
      </GeminiRecommendationTools>
    </div>
  );
}

function WeatherValue({ label, value, detail }) {
  const icon = label === "Temperature"
    ? Thermometer
    : label === "Humidity"
      ? Droplets
      : label === "Wind"
        ? Wind
        : label === "Cloud cover"
          ? Cloud
          : CloudRain;
  return <article className="weather-value"><span><AppIcon icon={icon} size={16} />{label}</span><b>{value}</b><small>{detail}</small></article>;
}

function MeasurementField({ field, value, onChange }) {
  const fieldIcons = {
    N: Leaf,
    P: Sprout,
    K: Sprout,
    temperature: Thermometer,
    humidity: Droplets,
    ph: FlaskConical,
    rainfall: CloudRain,
  };
  const helper = ["N", "P", "K", "ph"].includes(field.key)
    ? "Measured value"
    : field.key === "rainfall"
      ? "Forecast is separate"
      : "Current weather optional";
  const validationLabel = field.key === "ph" ? "pH" : field.label.toLowerCase();
  const inputTitle = `Allowed entry range: ${field.min} to ${field.max}${field.unit ? ` ${field.unit}` : ""}`;
  return <motion.div className="measurement-field" initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.45 }} whileHover={{ y: -3 }}><label htmlFor={`measurement-${field.key}`}><AppIcon icon={fieldIcons[field.key]} size={15} /><span>{field.label} {field.unit && <span>{field.unit}</span>}</span></label><input id={`measurement-${field.key}`} type="number" required min={field.min} max={field.max} step={field.step === 1 ? 1 : "any"} value={value} onChange={(event) => onChange(field.key, event.target.value)} onInvalid={(event) => { const input = event.currentTarget; input.setCustomValidity(input.validity.valueMissing ? `Enter ${validationLabel} value.` : `Enter a valid ${validationLabel} value.`); }} onInput={(event) => event.currentTarget.setCustomValidity("")} placeholder={["N", "P", "K", "ph"].includes(field.key) ? "Soil report value" : "Enter value"} title={inputTitle} /><small title={inputTitle}>{helper}</small></motion.div>;
}

function ResultCropImage({ crop }) {
  const source = getCropImageSrc(crop);
  return (
    <div className="result-crop-image-frame">
      <img
        className="result-crop-image"
        src={source}
        alt={`${crop} crop illustration`}
        decoding="async"
        onError={(event) => {
          if (event.currentTarget.getAttribute("src") !== CROP_FALLBACK_IMAGE) {
            event.currentTarget.src = CROP_FALLBACK_IMAGE;
          }
        }}
      />
    </div>
  );
}

function UnavailablePredictionPage({ message, onHistory }) {
  return <Reveal as="section" className="unavailable-result overview-panel">
    <div className="eyebrow"><span className="eyebrow-line" />PREDICTION RECORD</div>
    <h1>Record unavailable</h1>
    <p>{message}</p>
    <button className="button button-dark" type="button" onClick={onHistory}><AppIcon icon={ArrowLeft} size={16} />Back to History</button>
  </Reveal>;
}

function ResultPage({
  result,
  onAgain,
  onHistory,
  onSaveArea,
  loadSoilHealth,
}) {
  const percent = result.confidence == null ? null : (result.confidence * 100).toFixed(1);
  const primaryCropInfo = cropCatalog.find(
    (crop) => crop.id === result.recommended_crop.toLocaleLowerCase().replace(/[\s_-]+/g, ""),
  );
  const modelInputs = [
    ["Nitrogen (N)", result.nitrogen],
    ["Phosphorus (P)", result.phosphorus],
    ["Potassium (K)", result.potassium],
    ["Temperature", `${result.temperature} °C`],
    ["Humidity", `${result.humidity}%`],
    ["Soil pH", result.ph],
    ["Rainfall", `${result.rainfall} mm`],
  ];
  return (
    <motion.section className="result-layout" initial={{ opacity: 0, scale: 0.985 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.55 }}>
      <motion.div className="result-main glow-frame" initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.08, duration: 0.55 }}>
        <div className="eyebrow"><span className="eyebrow-line" />YOUR FIELD RECOMMENDATION</div>
        <div className="result-crop-hero">
          <ResultCropImage
            key={result.recommended_crop}
            crop={result.recommended_crop}
          />
          <div className="result-crop-copy">
            <motion.div className="result-icon" animate={{ rotate: [0, 8, -8, 0], scale: [1, 1.08, 1] }} transition={{ duration: 1.2, delay: 0.35 }}><AppIcon icon={Sprout} size={24} /></motion.div>
            <p className="result-label">FIELDWISE RECOMMENDATION</p>
            <h1 className="glow-heading">{result.recommended_crop}</h1>
            <p className="result-description">A crop suggestion based on the soil and climate values you provided.</p>
          </div>
        </div>
        {percent != null && <div className="confidence-card glow-frame glow-stat">
          <div className="confidence-heading"><IconLabel icon={Gauge}>Recommendation confidence</IconLabel><motion.b initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 }}>{percent}%</motion.b></div>
          <div className="confidence-track"><motion.i initial={{ width: 0 }} animate={{ width: `${Math.min(100, result.confidence * 100)}%` }} transition={{ duration: 1, delay: 0.35, ease: [0.22, 1, 0.36, 1] }} /></div>
          <small>This score is not a calibrated probability of suitability or yield.</small>
        </div>}
        {result.recommendation_note && <p className={`recommendation-note ${result.recommendation_source === "uncertain" ? "uncertain" : ""}`} role="status">{result.recommendation_note}</p>}
        {primaryCropInfo && <CropCatalogEvidence crop={primaryCropInfo} />}
        <div className="result-actions">
          <motion.button className="button button-dark glow-button" onClick={onAgain} whileHover={{ y: -2 }} whileTap={{ scale: 0.97 }}><AppIcon icon={Sprout} size={17} />New recommendation</motion.button>
          <motion.button className="button button-outline" onClick={onHistory} whileHover={{ y: -2 }} whileTap={{ scale: 0.97 }}><AppIcon icon={ArrowLeft} size={16} />Back to History</motion.button>
        </div>
      </motion.div>
      <Reveal delay={0.18} className="result-side glow-frame">
        <div className="result-side-label">PREDICTION RECORD</div>
        <div className="record-row"><IconLabel icon={Database}>Record ID</IconLabel><b>#{result.id}</b></div>
        <div className="record-row"><IconLabel icon={CalendarDays}>Prediction date</IconLabel><b>{new Date(result.predicted_at).toLocaleString()}</b></div>
        <div className="record-row"><IconLabel icon={MapPin}>Location</IconLabel><b>{locationLabel(result.location_name, result.district, result.state) || "Not recorded"}</b></div>
        <div className="record-row"><IconLabel icon={Wheat}>Season</IconLabel><b>{result.season || "Not specified"}</b></div>
        <div className="record-row"><IconLabel icon={CloudSun}>Current weather</IconLabel><b>{result.weather_temperature_2m == null ? "Not recorded" : `${result.weather_temperature_2m} °C`} · {result.weather_relative_humidity == null ? "—" : `${result.weather_relative_humidity}% RH`}</b></div>
        <div className="record-row"><IconLabel icon={CloudRain}>Daily rainfall forecast</IconLabel><b>{result.weather_daily_precipitation_mm == null ? "Not recorded" : `${result.weather_daily_precipitation_mm} mm · ${result.weather_daily_precipitation_date || "date unavailable"}`}</b></div>
        <div className="season-note"><b><AppIcon icon={Wheat} size={15} />Seasonal suitability</b><p>{result.seasonal_suitability || "Seasonal crop suitability has not been evaluated."}</p></div>
        <section className="result-inputs" aria-label="Seven field measurement values">
          <h2><AppIcon icon={FlaskConical} size={15} />FIELD MEASUREMENTS</h2>
          <dl>{modelInputs.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </section>
        <div className="season-note muted"><b><AppIcon icon={CloudRain} size={15} />Rainfall note</b><p>Entered rainfall is shown separately from the daily forecast.</p></div>
        <div className="season-note muted"><b><AppIcon icon={Info} size={15} />Productivity / yield</b><p>Fieldwise does not predict productivity or yield.</p></div>
      </Reveal>
      <Reveal className="result-soil-reveal">
        <Suspense fallback={<p className="soil-health-loading" role="status">Loading soil health section…</p>}>
          <SoilHealthFertilizerPanel
            result={result}
            onSaveArea={onSaveArea}
            loadSoilHealth={loadSoilHealth}
            formatError={friendlyError}
          />
        </Suspense>
      </Reveal>
    </motion.section>
  );
}

function CropCatalogEvidence({ crop }) {
  return (
    <Reveal as="section" className="primary-crop-evidence" aria-label="Crop information and suitability">
      <h2>Crop information</h2>
      <p>{crop.description}</p>
      <dl className="crop-info-details">
        <div><dt>Typical growing season</dt><dd>{crop.season}</dd></div>
        <div><dt>Field suitability</dt><dd>The recommendation uses the soil and climate values you entered. Confirm crop-specific requirements with local agricultural guidance.</dd></div>
      </dl>
    </Reveal>
  );
}

function DashboardPage({ data, loading, records, recordsLoading, recordsError, timeAnalytics, timeAnalyticsLoading, timeAnalyticsError, analyticsRange, onRangeChange, onRefresh, onOpenRecord }) {
  return (
    <div className="dashboard-page">
      <Reveal><div className="page-header"><div><div className="eyebrow"><span className="eyebrow-line" />FIELD ANALYTICS</div><h1 className="glow-heading">Crop intelligence<br /><em>dashboard.</em></h1></div><motion.button className="button button-outline" onClick={onRefresh} disabled={loading || recordsLoading || timeAnalyticsLoading} whileHover={{ y: -2 }} whileTap={{ scale: 0.97 }}><AppIcon icon={RefreshCw} size={16} />Refresh</motion.button></div></Reveal>
      {loading && !data ? <div className="overview-skeleton" aria-label="Loading saved data" aria-busy="true"><div /><div /><div /><div /></div> : data && <>
        <Reveal className="metric-grid"><Metric icon={Database} label="TOTAL PREDICTIONS" value={<AnimatedNumber value={data.total_predictions} />} note="Saved recommendations" /><Metric icon={Sprout} label="MOST RECOMMENDED" value={data.top_crop || "—"} note={data.top_crop ? "In saved history" : "No crop records yet"} /><Metric icon={Wheat} label="CROPS IN HISTORY" value={data.crop_distribution.length} note="Distinct crops in saved history" /><Metric icon={Gauge} label="AVERAGE CONFIDENCE" value={data.average_confidence == null ? "—" : `${(data.average_confidence * 100).toFixed(1)}%`} note="Not a guarantee of suitability" /></Reveal>
        <Reveal as="section" className="dashboard-visual-grid">
          <CropTreemap items={data.crop_distribution} />
          <PredictionConfidenceGauge value={data.average_confidence} />
        </Reveal>
        <DashboardTimeAnalytics
          data={timeAnalytics}
          loading={timeAnalyticsLoading}
          error={timeAnalyticsError}
          range={analyticsRange}
          onRangeChange={onRangeChange}
        />
        <Reveal as="section" className="dashboard-visual-grid">
          <SoilParameterRadar records={records} loading={recordsLoading} error={recordsError} />
          <SoilRelationshipScatter records={records} loading={recordsLoading} error={recordsError} />
        </Reveal>
        <Reveal as="section" className="dashboard-visual-grid">
          <CropSeasonHeatmap records={records} loading={recordsLoading} error={recordsError} />
          <SavedLocationPlot records={records} loading={recordsLoading} error={recordsError} />
        </Reveal>
        <Reveal as="section" className="dashboard-visual-grid dashboard-single-visual">
          <InteractivePredictionTimeline records={records} loading={recordsLoading} error={recordsError} />
        </Reveal>
        {data.recent.length ? <HistoryTable items={data.recent} onOpenRecord={onOpenRecord} /> : <Reveal className="empty-state"><b>No saved recommendations yet</b><p>Saved activity appears after your first recommendation.</p></Reveal>}
      </>}
    </div>
  );
}

function DashboardTimeAnalytics({ data, loading, error, range, onRangeChange }) {
  const comparison = data?.comparison;
  return <Reveal as="section" className="overview-panel dashboard-time-analytics">
    <div className="dashboard-time-heading">
      <ChartPanelHeading eyebrow="COMPLETE PREDICTION HISTORY" title="Daily, monthly and yearly trends" icon={ChartLine} />
      <div className="time-range-controls">
        <label>From<input type="date" value={range.startDate} onChange={(event) => onRangeChange((current) => ({ ...current, startDate: event.target.value }))} /></label>
        <label>To<input type="date" value={range.endDate} onChange={(event) => onRangeChange((current) => ({ ...current, endDate: event.target.value }))} /></label>
        <button type="button" className="button button-outline" onClick={() => onRangeChange({ startDate: "", endDate: "" })} disabled={!range.startDate && !range.endDate}>All time</button>
      </div>
    </div>
    <p className="time-range-note">{data?.timezone ? `Times use ${data.timezone}.` : "Times use your browser's local time zone."} Choose both dates to compare with the preceding period of equal length.</p>
    {error ? <div className="time-analytics-error" role="alert">{error}</div> : <>
      {comparison ? <div className="time-comparison-cards">
        <TimeComparisonCard label="SELECTED PERIOD" range={comparison.current_start} rangeEnd={comparison.current_end} count={comparison.current_predictions} />
        <TimeComparisonCard label="PREVIOUS PERIOD" range={comparison.previous_start} rangeEnd={comparison.previous_end} count={comparison.previous_predictions} />
        <div className="time-comparison-card">
          <span>CHANGE</span>
          <b>{comparison.current_predictions - comparison.previous_predictions > 0 ? "+" : ""}{comparison.current_predictions - comparison.previous_predictions}</b>
          <small>predictions vs previous period</small>
        </div>
      </div> : <div className="time-comparison-hint">Choose a start and end date to compare periods.</div>}
      <div className="time-trend-grid">
        {timeGranularities.map((item, index) => <article className={`time-trend-card ${index === 2 ? "time-trend-card-wide" : ""}`} key={item.key}>
          <h3>{item.label} predictions</h3>
          <TimeTrendChart
            buckets={data?.[item.key]}
            granularity={item.key}
            loading={loading}
            empty="No predictions are available for this period."
          />
        </article>)}
      </div>
    </>}
  </Reveal>;
}

function TimeComparisonCard({ label, range, rangeEnd, count }) {
  const formatter = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
  const formatDate = (value) => formatter.format(new Date(`${value}T12:00:00`));
  return <div className="time-comparison-card">
    <span>{label}</span>
    <b>{count.toLocaleString()}</b>
    <small>{formatDate(range)} – {formatDate(rangeEnd)}</small>
  </div>;
}

function layoutTreemap(items, x, y, width, height, splitVertical = true) {
  if (!items.length) return [];
  if (items.length === 1) return [{ ...items[0], x, y, width, height }];
  const total = items.reduce((sum, item) => sum + item.count, 0);
  let splitIndex = 1;
  let leadingTotal = items[0].count;
  let bestDifference = Math.abs(total / 2 - leadingTotal);
  for (let index = 2; index < items.length; index += 1) {
    const candidateTotal = items.slice(0, index).reduce((sum, item) => sum + item.count, 0);
    const difference = Math.abs(total / 2 - candidateTotal);
    if (difference < bestDifference) {
      splitIndex = index;
      leadingTotal = candidateTotal;
      bestDifference = difference;
    }
  }
  const leading = items.slice(0, splitIndex);
  const trailing = items.slice(splitIndex);
  const proportion = leadingTotal / total;
  if (splitVertical) {
    const leadingWidth = width * proportion;
    return [
      ...layoutTreemap(leading, x, y, leadingWidth, height, false),
      ...layoutTreemap(trailing, x + leadingWidth, y, width - leadingWidth, height, false),
    ];
  }
  const leadingHeight = height * proportion;
  return [
    ...layoutTreemap(leading, x, y, width, leadingHeight, true),
    ...layoutTreemap(trailing, x, y + leadingHeight, width, height - leadingHeight, true),
  ];
}

function CropTreemap({ items }) {
  const [activeCrop, setActiveCrop] = useState(null);
  const colors = ["#527653", "#789562", "#a9ba84", "#c5a75f", "#8d7955", "#83a9a0", "#b27a5c", "#8d9eb0", "#b17d83", "#738b72"];
  const sortedItems = [...items].filter((item) => item.count > 0).sort((a, b) => b.count - a.count);
  const rectangles = layoutTreemap(sortedItems, 4, 4, 592, 312);
  return <article className="overview-panel chart-panel">
    <ChartPanelHeading eyebrow="SAVED DATABASE RECORDS" title="Crop distribution treemap" icon={ChartPie} />
    {sortedItems.length ? <>
      <svg className="treemap-svg" viewBox="0 0 600 320" role="img" aria-label="Crop classes sized by their saved recommendation counts">
        <title>Treemap areas are proportional to actual saved recommendations</title>
        {rectangles.map((item) => {
          const index = sortedItems.findIndex((entry) => entry.crop === item.crop);
          const dimmed = activeCrop && activeCrop !== item.crop ? 0.35 : 1;
          return <g key={item.crop} opacity={dimmed} onMouseEnter={() => setActiveCrop(item.crop)} onMouseLeave={() => setActiveCrop(null)} onFocus={() => setActiveCrop(item.crop)} onBlur={() => setActiveCrop(null)}>
            <rect x={item.x + 2} y={item.y + 2} width={Math.max(0, item.width - 4)} height={Math.max(0, item.height - 4)} rx="5" fill={colors[index % colors.length]} tabIndex="0" aria-label={`${item.crop}: ${item.count} saved recommendations`}><title>{`${item.crop}: ${item.count} saved recommendations`}</title></rect>
            {item.width > 78 && item.height > 39 && <><text x={item.x + 12} y={item.y + 25} className="treemap-label">{item.crop}</text><text x={item.x + 12} y={item.y + 46} className="treemap-count">{item.count} saved</text></>}
          </g>;
        })}
      </svg>
      <div className="treemap-legend" aria-label="Crop treemap legend">{sortedItems.map((item, index) => <button key={item.crop} type="button" className={activeCrop === item.crop ? "active" : ""} aria-pressed={activeCrop === item.crop} onClick={() => setActiveCrop(activeCrop === item.crop ? null : item.crop)}><i style={{ backgroundColor: colors[index % colors.length] }} /><AppIcon icon={Sprout} size={13} /><span>{item.crop}</span><b>{item.count}</b></button>)}</div>
    </> : <ChartEmptyState empty="No saved crop counts are available for the treemap." />}
    <small className="chart-footnote">Each rectangle's area represents saved recommendation count.</small>
  </article>;
}

function PredictionConfidenceGauge({ value }) {
  const reduceMotion = useReducedMotion();
  const radius = 78;
  const arcLength = Math.PI * radius;
  const percent = value == null ? null : Math.max(0, Math.min(100, value * 100));
  const offset = percent == null ? arcLength : arcLength * (1 - percent / 100);
  return <article className="overview-panel chart-panel">
    <ChartPanelHeading eyebrow="SAVED RECOMMENDATION SCORES" title="Average confidence" icon={Gauge} />
    {percent == null ? <ChartEmptyState empty="No saved confidence values are available yet." /> : <>
      <svg className="gauge-svg" viewBox="0 0 220 145" role="img" aria-label={`Average saved confidence: ${percent.toFixed(1)} percent`}>
        <title>Average confidence score from saved recommendations; not a guarantee of suitability</title>
        <path d="M32 112 A78 78 0 0 1 188 112" className="gauge-track" />
        <motion.path d="M32 112 A78 78 0 0 1 188 112" className="gauge-value" strokeDasharray={arcLength} initial={reduceMotion ? false : { strokeDashoffset: arcLength }} animate={{ strokeDashoffset: offset }} transition={{ duration: reduceMotion ? 0 : 0.85, ease: "easeOut" }} />
        <text x="110" y="99" className="gauge-percent">{percent.toFixed(1)}%</text><text x="110" y="121" className="gauge-caption">average confidence</text>
      </svg>
      <p className="gauge-note">This score is not a guarantee of crop suitability, productivity or yield.</p>
    </>}
  </article>;
}

const soilRadarFeatures = [
  { key: "nitrogen", label: "N", min: 0, max: 140 },
  { key: "phosphorus", label: "P", min: 5, max: 145 },
  { key: "potassium", label: "K", min: 5, max: 205 },
  { key: "ph", label: "pH", min: 3.504752314, max: 9.93509073 },
];

function SoilParameterRadar({ records, loading, error }) {
  const entries = records?.slice(0, 3) || [];
  const colors = ["#527653", "#c29c4d", "#8a7297"];
  const centerX = 180;
  const centerY = 132;
  const radius = 78;
  const angleFor = (index) => -Math.PI / 2 + (index * 2 * Math.PI) / soilRadarFeatures.length;
  const gridPoints = (scale) => soilRadarFeatures.map((_, index) => {
    const angle = angleFor(index);
    return `${centerX + Math.cos(angle) * radius * scale},${centerY + Math.sin(angle) * radius * scale}`;
  }).join(" ");
  const valuesFor = (record) => soilRadarFeatures.map((feature) => {
    const value = Number(record[feature.key]);
    return Math.max(0, Math.min(1, (value - feature.min) / (feature.max - feature.min)));
  });
  const polygonFor = (record) => valuesFor(record).map((value, index) => {
    const angle = angleFor(index);
    return `${centerX + Math.cos(angle) * radius * value},${centerY + Math.sin(angle) * radius * value}`;
  }).join(" ");

  return <article className="overview-panel chart-panel">
    <ChartPanelHeading eyebrow="RECENT SAVED SOIL INPUTS" title="Soil parameter radar" icon={FlaskConical} />
    {!records || entries.length < 2 ? <ChartEmptyState loading={loading} error={error} empty="At least two saved predictions are needed to compare soil readings." /> : <>
      <svg className="radar-svg" viewBox="0 0 360 270" role="img" aria-label={`Radar comparison of N, P, K and pH across ${entries.length} saved predictions, normalized to model input ranges`}>
        <title>Recent saved soil readings displayed on a common comparison scale</title>
        {[0.2, 0.4, 0.6, 0.8, 1].map((scale) => <polygon key={scale} points={gridPoints(scale)} className="radar-grid" />)}
        {soilRadarFeatures.map((feature, index) => {
          const angle = angleFor(index);
          const x = centerX + Math.cos(angle) * radius;
          const y = centerY + Math.sin(angle) * radius;
          const labelX = centerX + Math.cos(angle) * (radius + 20);
          const labelY = centerY + Math.sin(angle) * (radius + 20);
          return <g key={feature.key}><line x1={centerX} y1={centerY} x2={x} y2={y} className="radar-axis" /><text x={labelX} y={labelY} textAnchor="middle" className="radar-label">{feature.label}</text></g>;
        })}
        {entries.map((record, index) => <polygon key={record.id} points={polygonFor(record)} fill={colors[index]} fillOpacity=".13" stroke={colors[index]} strokeWidth="2.5"><title>{`${record.recommended_crop} · ${new Date(record.predicted_at).toLocaleDateString()} · N ${record.nitrogen}, P ${record.phosphorus}, K ${record.potassium}, pH ${record.ph}`}</title></polygon>)}
      </svg>
      <div className="chart-legend radar-legend">{entries.map((record, index) => <span key={record.id}><i style={{ backgroundColor: colors[index] }} /><AppIcon icon={Sprout} size={13} />#{record.id} · {record.recommended_crop}</span>)}</div>
      <small className="chart-footnote">Values are displayed on a common scale; hover a trace for raw readings.</small>
    </>}
  </article>;
}

function SoilRelationshipScatter({ records, loading, error }) {
  const samples = records?.slice(0, 50) || [];
  const enough = samples.length >= 2;
  const nitrogen = samples.map((record) => Number(record.nitrogen));
  const phosphorus = samples.map((record) => Number(record.phosphorus));
  const minN = enough ? Math.min(...nitrogen) : 0;
  const maxN = enough ? Math.max(...nitrogen) : 1;
  const minP = enough ? Math.min(...phosphorus) : 0;
  const maxP = enough ? Math.max(...phosphorus) : 1;
  const rangeN = Math.max(maxN - minN, 1);
  const rangeP = Math.max(maxP - minP, 1);
  const points = samples.map((record, index) => ({
    record,
    color: ["#527653", "#819966", "#b29852", "#947a9a", "#638e8a"][index % 5],
    x: 58 + ((Number(record.nitrogen) - minN) / rangeN) * 408,
    y: 228 - ((Number(record.phosphorus) - minP) / rangeP) * 180,
  }));

  return <article className="overview-panel chart-panel scroll-chart-panel">
    <ChartPanelHeading eyebrow="RECENT SAVED SOIL INPUTS" title="N vs P relationship" icon={CircleDot} />
    {!records || !enough ? <ChartEmptyState loading={loading} error={error} empty="At least two saved predictions are needed for a soil-input scatter plot." /> : <>
      <svg className="scatter-svg" viewBox="0 0 500 285" role="img" aria-label={`Scatter plot of nitrogen and phosphorus values for ${samples.length} most recent saved predictions`}>
        <title>Actual nitrogen and phosphorus input values; the plot does not imply correlation or causation</title>
        {[0, 1, 2, 3, 4].map((step) => {
          const x = 58 + step * 102;
          const y = 48 + step * 45;
          return <g key={step}><line x1={x} y1="48" x2={x} y2="228" className="chart-grid-line" /><line x1="58" y1={y} x2="466" y2={y} className="chart-grid-line" /></g>;
        })}
        <line x1="58" y1="228" x2="466" y2="228" className="chart-axis" /><line x1="58" y1="48" x2="58" y2="228" className="chart-axis" />
        {points.map(({ record, x, y, color }) => <circle key={record.id} cx={x} cy={y} r="6" fill={color} fillOpacity=".85" stroke="#fff" strokeWidth="2"><title>{`Record #${record.id} · ${record.recommended_crop} · N ${record.nitrogen}, P ${record.phosphorus} · ${new Date(record.predicted_at).toLocaleDateString()}`}</title></circle>)}
        <text x="260" y="270" textAnchor="middle" className="scatter-axis-label">Nitrogen (N)</text><text x="16" y="140" transform="rotate(-90 16 140)" textAnchor="middle" className="scatter-axis-label">Phosphorus (P)</text>
        <text x="58" y="247">{minN.toFixed(0)}</text><text x="466" y="247" textAnchor="end">{maxN.toFixed(0)}</text><text x="50" y="228" textAnchor="end">{minP.toFixed(0)}</text><text x="50" y="55" textAnchor="end">{maxP.toFixed(0)}</text>
      </svg>
      <div className="chart-legend"><i className="legend-scatter" /><AppIcon icon={CircleDot} size={14} />Each point is a saved prediction (latest {samples.length})</div>
      <small className="chart-footnote">Axes show actual field measurements; no correlation or causal claim is inferred.</small>
    </>}
  </article>;
}

function CropSeasonHeatmap({ records, loading, error }) {
  const [activeSeason, setActiveSeason] = useState(null);
  const tagged = (records || []).filter((record) => typeof record.season === "string" && record.season.trim());
  const crops = [...new Set(tagged.map((record) => record.recommended_crop))];
  const seasons = [...new Set(tagged.map((record) => record.season))].sort((a, b) => a.localeCompare(b));
  const isSufficient = tagged.length >= 6 && crops.length >= 2 && seasons.length >= 2;
  const cropTotals = new Map();
  const seasonTotals = new Map();
  const matrix = new Map();
  tagged.forEach((record) => {
    const key = `${record.recommended_crop}\u0000${record.season}`;
    matrix.set(key, (matrix.get(key) || 0) + 1);
    cropTotals.set(record.recommended_crop, (cropTotals.get(record.recommended_crop) || 0) + 1);
    seasonTotals.set(record.season, (seasonTotals.get(record.season) || 0) + 1);
  });
  const rows = [...cropTotals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7).map(([crop]) => crop);
  const maxCount = Math.max(0, ...matrix.values());

  return <article className="overview-panel chart-panel">
    <ChartPanelHeading eyebrow="SAVED CROP + SEASON LABELS" title="Crop-season heatmap" icon={CalendarDays} />
    {!records || !isSufficient ? <ChartEmptyState loading={loading} error={error} empty={`Heatmap needs at least 6 season-tagged predictions across 2 crops and 2 seasons; ${tagged.length} tagged records are loaded.`} /> : <>
      <div className="heatmap-legend" aria-label="Highlight a season">{seasons.map((item) => <button type="button" key={item} className={activeSeason === item ? "active" : ""} aria-pressed={activeSeason === item} onClick={() => setActiveSeason(activeSeason === item ? null : item)}><AppIcon icon={Wheat} size={14} />{item}<b>{seasonTotals.get(item)}</b></button>)}</div>
      <div className="heatmap-scroll"><table className="heatmap-table"><thead><tr><th scope="col">Crop</th>{seasons.map((item) => <th scope="col" key={item}>{item}</th>)}</tr></thead><tbody>
        {rows.map((crop) => <tr key={crop}><th scope="row">{crop}</th>{seasons.map((item) => {
          const count = matrix.get(`${crop}\u0000${item}`) || 0;
          const opacity = count ? 0.16 + (count / maxCount) * 0.76 : 0.06;
          return <td key={item} className={activeSeason && activeSeason !== item ? "heatmap-dimmed" : ""}><span title={`${crop} · ${item}: ${count} saved records`} aria-label={`${crop}, ${item}: ${count} saved records`} style={{ "--heat-opacity": opacity }}>{count || "—"}</span></td>;
        })}</tr>)}
      </tbody></table></div>
      <small className="chart-footnote">Top seven crops; counts come from the latest {records.length} loaded history records.</small>
    </>}
  </article>;
}

function SavedLocationPlot({ records, loading, error }) {
  const saved = (records || []).filter((record) => Number.isFinite(record.latitude) && Number.isFinite(record.longitude));
  const locations = new Map();
  saved.forEach((record) => {
    const latitude = Number(record.latitude);
    const longitude = Number(record.longitude);
    const key = `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
    const existing = locations.get(key) || { latitude, longitude, records: [] };
    existing.records.push(record);
    locations.set(key, existing);
  });
  const points = [...locations.values()];
  const minLongitude = points.length ? Math.min(...points.map((point) => point.longitude)) : 0;
  const maxLongitude = points.length ? Math.max(...points.map((point) => point.longitude)) : 1;
  const minLatitude = points.length ? Math.min(...points.map((point) => point.latitude)) : 0;
  const maxLatitude = points.length ? Math.max(...points.map((point) => point.latitude)) : 1;
  const longitudePadding = Math.max((maxLongitude - minLongitude) * 0.12, 0.02);
  const latitudePadding = Math.max((maxLatitude - minLatitude) * 0.12, 0.02);
  const longitudeRange = Math.max(maxLongitude - minLongitude + 2 * longitudePadding, 0.04);
  const latitudeRange = Math.max(maxLatitude - minLatitude + 2 * latitudePadding, 0.04);
  const positioned = points.map((point) => ({
    ...point,
    x: 56 + ((point.longitude - minLongitude + longitudePadding) / longitudeRange) * 500,
    y: 255 - ((point.latitude - minLatitude + latitudePadding) / latitudeRange) * 205,
  }));

  return <article className="overview-panel chart-panel scroll-chart-panel">
    <ChartPanelHeading eyebrow="SAVED GPS COORDINATES" title="Field locations" icon={MapPinned} />
    {!records || !saved.length ? <ChartEmptyState loading={loading} error={error} empty="No saved predictions include location coordinates yet." /> : <>
      <svg className="location-plot-svg" viewBox="0 0 600 310" role="img" aria-label={`Latitude and longitude plot for ${saved.length} saved predictions`}>
        <title>Saved field coordinates plotted by longitude and latitude; this is not a basemap</title>
        {[0, 1, 2, 3, 4].map((step) => <g key={step}><line x1={56 + step * 125} y1="42" x2={56 + step * 125} y2="255" className="chart-grid-line" /><line x1="56" y1={42 + step * 53} x2="556" y2={42 + step * 53} className="chart-grid-line" /></g>)}
        <line x1="56" y1="255" x2="556" y2="255" className="chart-axis" /><line x1="56" y1="42" x2="56" y2="255" className="chart-axis" />
        {positioned.map((point) => {
          const representative = point.records[0];
          const href = `https://www.openstreetmap.org/?mlat=${point.latitude}&mlon=${point.longitude}#map=12/${point.latitude}/${point.longitude}`;
          return <a key={`${point.latitude},${point.longitude}`} href={href} target="_blank" rel="noreferrer" aria-label={`Open ${point.latitude.toFixed(4)}, ${point.longitude.toFixed(4)} in OpenStreetMap`}>
            <circle cx={point.x} cy={point.y} r={Math.min(7 + point.records.length * 1.5, 15)} className="location-plot-point"><title>{`${locationLabel(representative.location_name, representative.district, representative.state) || "Saved field"} · ${point.latitude.toFixed(4)}, ${point.longitude.toFixed(4)} · ${point.records.length} record(s). Open OpenStreetMap.`}</title></circle>
            {point.records.length > 1 && <text x={point.x} y={point.y + 4} textAnchor="middle" className="location-point-count">{point.records.length}</text>}
          </a>;
        })}
        <text x="306" y="292" textAnchor="middle" className="scatter-axis-label">Longitude</text><text x="16" y="150" transform="rotate(-90 16 150)" textAnchor="middle" className="scatter-axis-label">Latitude</text>
        <text x="56" y="274">{minLongitude.toFixed(2)}°</text><text x="556" y="274" textAnchor="end">{maxLongitude.toFixed(2)}°</text><text x="48" y="255" textAnchor="end">{minLatitude.toFixed(2)}°</text><text x="48" y="48" textAnchor="end">{maxLatitude.toFixed(2)}°</text>
      </svg>
      <div className="chart-legend"><i className="legend-location" /><AppIcon icon={MapPin} size={14} />Saved coordinates; select a marker to open OpenStreetMap</div>
      <small className="chart-footnote">Latest {records.length} loaded history records only; no basemap or unrecorded location is inferred.</small>
    </>}
  </article>;
}

function InteractivePredictionTimeline({ records, loading, error }) {
  const [selectedId, setSelectedId] = useState(null);
  const latest = records?.slice(0, 10) || [];
  return <article className="overview-panel chart-panel prediction-timeline">
    <ChartPanelHeading eyebrow="SAVED RECOMMENDATION HISTORY" title="Prediction timeline" icon={History} />
    {!records || !latest.length ? <ChartEmptyState loading={loading} error={error} empty="No saved prediction history is available yet." /> : <>
      <ol>{latest.map((record) => {
        const expanded = selectedId === record.id;
        return <li key={record.id} className={expanded ? "expanded" : ""}>
          <span className="timeline-node" />
          <button type="button" className="timeline-entry" aria-expanded={expanded} onClick={() => setSelectedId(expanded ? null : record.id)}>
            <span className="timeline-date">{new Date(record.predicted_at).toLocaleString()}</span><b>{record.recommended_crop}</b><span>{record.confidence == null ? "Confidence unavailable" : `${(record.confidence * 100).toFixed(1)}% confidence`}</span>
            {expanded && <span className="timeline-details"><span>{locationLabel(record.location_name, record.district, record.state) || "Location not recorded"} · {record.season || "Season not specified"}</span><span>N {record.nitrogen} · P {record.phosphorus} · K {record.potassium} · pH {record.ph}</span><span>{record.temperature} °C · {record.humidity}% RH · entered rainfall {record.rainfall} mm</span>{record.weather_daily_precipitation_mm != null && <span>Saved daily forecast: {record.weather_daily_precipitation_mm} mm · not observed rainfall</span>}</span>}
          </button>
        </li>;
      })}</ol>
      <small className="chart-footnote">Select a row to inspect saved inputs; showing the latest {latest.length} of {records.length} loaded records.</small>
    </>}
  </article>;
}

function HistoryPage({ data, loading, onRefresh, onPageChange, onOpenRecord }) {
  return (
    <>
      <Reveal><div className="page-header"><div><div className="eyebrow"><span className="eyebrow-line" />YOUR RECORDS</div><h1 className="glow-heading">Prediction<br /><em>history.</em></h1></div><motion.button className="button button-outline" onClick={onRefresh} disabled={loading} whileHover={{ y: -2 }} whileTap={{ scale: 0.97 }}><AppIcon icon={RefreshCw} size={16} />Refresh</motion.button></div></Reveal>
      {loading && !data ? <Reveal className="loading-state">Loading history…</Reveal> : data && <>
        <HistoryTable items={data.items} onOpenRecord={onOpenRecord} />
        {data.total === 0
          ? <Reveal className="empty-state"><b>No records yet</b><p>Submit a recommendation to create real history.</p></Reveal>
          : <div className="history-pagination" aria-label="Prediction history pages">
            <span>Showing {data.offset + 1}–{Math.min(data.offset + data.items.length, data.total)} of {data.total}</span>
            <div className="history-pagination-controls">
              <button type="button" className="button button-outline" onClick={() => onPageChange(Math.max(0, data.offset - data.limit))} disabled={loading || data.offset === 0}>Previous</button>
              <button type="button" className="button button-outline" onClick={() => onPageChange(data.offset + data.limit)} disabled={loading || data.offset + data.items.length >= data.total}>Next</button>
            </div>
          </div>}
      </>}
    </>
  );
}

function Metric({ icon = Database, label, value, note }) {
  const reduceMotion = useReducedMotion();
  return <motion.article className="metric-card glow-frame" initial={reduceMotion ? false : { opacity: 0, y: 18 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: reduceMotion ? 0 : 0.55 }} whileHover={reduceMotion ? undefined : { y: -5 }}><div className="metric-card-top"><span>{label}</span><i className="metric-icon"><AppIcon icon={icon} size={19} /></i></div><b className="glow-text">{value}</b><small>{note}</small></motion.article>;
}

function HistoryTable({ items = [], onOpenRecord }) {
  if (!items.length) return null;
  return <Reveal delay={0.12} className="table-wrap glow-frame"><table><thead><tr><th><IconLabel icon={Sprout}>CROP</IconLabel></th><th><IconLabel icon={Gauge}>CONFIDENCE</IconLabel></th><th><IconLabel icon={MapPin}>LOCATION</IconLabel></th><th><IconLabel icon={Wheat}>SEASON</IconLabel></th><th>N · P · K</th><th><IconLabel icon={CalendarDays}>DATE</IconLabel></th></tr></thead><tbody>{items.map((item) => <motion.tr key={item.id} initial={{ opacity: 0, y: 8 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}><td data-label="Crop"><a className="crop-name crop-name-link" href={`/predictions/${item.id}`} onClick={(event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpenRecord(item.id);
  }}><AppIcon icon={Sprout} size={15} />{item.recommended_crop}</a></td><td data-label="Confidence"><IconLabel icon={Gauge}>{item.confidence == null ? "Unavailable" : `${(item.confidence * 100).toFixed(1)}%`}</IconLabel></td><td data-label="Location"><IconLabel icon={MapPin}>{locationLabel(item.location_name, item.district, item.state) || "—"}</IconLabel></td><td data-label="Season"><IconLabel icon={Wheat}>{item.season || "—"}</IconLabel></td><td data-label="N · P · K">{item.nitrogen} · {item.phosphorus} · {item.potassium}</td><td data-label="Date"><IconLabel icon={CalendarDays}>{new Date(item.predicted_at).toLocaleString()}</IconLabel></td></motion.tr>)}</tbody></table></Reveal>;
}
