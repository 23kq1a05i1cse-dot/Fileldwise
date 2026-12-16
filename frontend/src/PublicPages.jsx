import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowDown,
  ArrowRight,
  BarChart3,
  BrainCircuit,
  Check,
  CloudRain,
  CloudSun,
  Database,
  Droplets,
  Eye,
  EyeOff,
  FlaskConical,
  Leaf,
  LockKeyhole,
  MapPin,
  Menu,
  Sprout,
  Thermometer,
  Wheat,
  X,
} from "lucide-react";
import { cropCatalog } from "./cropCatalog.js";
import { getCropImageSrc } from "./cropImages.js";
import { AnimatedNumber, ScrollReveal as Reveal } from "./Motion.jsx";
import { api } from "./api.js";

function SiteIcon({ icon: Icon, size = 20 }) {
  return <Icon className="app-icon" size={size} strokeWidth={1.8} aria-hidden="true" focusable="false" />;
}

const cropModelInputs = [
  { label: "Nitrogen", unit: "N", icon: Leaf },
  { label: "Phosphorus", unit: "P", icon: Sprout },
  { label: "Potassium", unit: "K", icon: Wheat },
  { label: "Temperature", unit: "°C", icon: Thermometer },
  { label: "Humidity", unit: "%", icon: Droplets },
  { label: "Soil pH", unit: "pH", icon: FlaskConical },
  { label: "Rainfall", unit: "mm", icon: CloudRain },
];

function normalizeRegistrationPhone(value) {
  const compact = value.replace(/[\s().-]/g, "");
  const digits = compact.startsWith("+91")
    ? compact.slice(3)
    : compact.startsWith("91") && compact.length === 12
      ? compact.slice(2)
      : compact;
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : "";
}

export function WelcomePage({ onStart }) {
  const reduceMotion = useReducedMotion();
  const leaves = [
    { className: "welcome-leaf welcome-leaf-one", Icon: Leaf, delay: 0, duration: 7.5, drift: -16, rotation: 12 },
    { className: "welcome-leaf welcome-leaf-two", Icon: Sprout, delay: 0.35, duration: 9, drift: -12, rotation: -10 },
    { className: "welcome-leaf welcome-leaf-three", Icon: Leaf, delay: 0.7, duration: 8.2, drift: -19, rotation: 15 },
    { className: "welcome-leaf welcome-leaf-four", Icon: Wheat, delay: 1.05, duration: 10, drift: -13, rotation: -12 },
  ];

  return (
    <main className="welcome-screen">
      <div className="welcome-decoration" aria-hidden="true">
        {leaves.map(({ className, Icon, delay, duration, drift, rotation }) => (
          <motion.span
            key={className}
            className={className}
            initial={reduceMotion ? false : { opacity: 0, y: 18, rotate: -12 }}
            animate={reduceMotion ? { opacity: 0.64 } : { opacity: [0.62, 0.92, 0.62], y: [0, drift, 0], rotate: [-rotation, rotation, -rotation] }}
            transition={reduceMotion ? { duration: 0 } : { duration, delay, repeat: Infinity, ease: "easeInOut" }}
          >
            <Icon size={34} strokeWidth={1.5} />
          </motion.span>
        ))}
        <i className="welcome-orbit welcome-orbit-one" />
        <i className="welcome-orbit welcome-orbit-two" />
        <i className="welcome-particle welcome-particle-one" />
        <i className="welcome-particle welcome-particle-two" />
        <i className="welcome-particle welcome-particle-three" />
      </div>
      <motion.section
        className="welcome-content"
        initial={reduceMotion ? false : { opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduceMotion ? 0 : 0.8, ease: [0.22, 1, 0.36, 1] }}
      >
        <span className="welcome-overline glow-badge"><span /> YOUR FIELD. YOUR NEXT DECISION.</span>
        <motion.img
          className="welcome-logo"
          src="/fieldwise-logo.png"
          alt=""
          initial={reduceMotion ? false : { opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: reduceMotion ? 0 : 0.16, duration: reduceMotion ? 0 : 0.65 }}
        />
        <h1 className="welcome-brand-name glow-heading">Fieldwise</h1>
        <span className="welcome-brand-tagline">Smart Farming. Better Tomorrow.</span>
        <p>Crop guidance grounded in your soil and local conditions.</p>
        <div className="welcome-highlights" aria-label="Fieldwise at a glance">
          <motion.article className="glow-frame glow-card" whileHover={reduceMotion ? undefined : { y: -3 }} transition={{ duration: reduceMotion ? 0 : 0.18 }}>
            <SiteIcon icon={Sprout} size={18} />
            <b><AnimatedNumber value={cropCatalog.length} /></b>
            <small>crop classes</small>
          </motion.article>
          <motion.article className="glow-frame glow-card" whileHover={reduceMotion ? undefined : { y: -3 }} transition={{ duration: reduceMotion ? 0 : 0.18 }}>
            <SiteIcon icon={FlaskConical} size={18} />
            <b><AnimatedNumber value={7} /></b>
            <small>field values</small>
          </motion.article>
          <motion.article className="glow-frame glow-card" whileHover={reduceMotion ? undefined : { y: -3 }} transition={{ duration: reduceMotion ? 0 : 0.18 }}>
            <SiteIcon icon={CloudSun} size={18} />
            <b>Local</b>
            <small>field context</small>
          </motion.article>
        </div>
        <motion.button
          className="welcome-start glow-button"
          onClick={onStart}
          whileHover={reduceMotion ? undefined : { y: -3, boxShadow: "0 18px 34px rgba(22, 55, 37, .22)" }}
          whileTap={reduceMotion ? undefined : { scale: 0.98 }}
        >
          GET STARTED <SiteIcon icon={ArrowRight} size={19} />
        </motion.button>
      </motion.section>
    </main>
  );
}

export function PublicLandingPage({ onNavigate }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [publicAnalytics, setPublicAnalytics] = useState(null);
  const [analyticsError, setAnalyticsError] = useState("");
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    let active = true;
    api.get("/public/analytics")
      .then(({ data }) => {
        if (active) setPublicAnalytics(data);
      })
      .catch(() => {
        if (active) setAnalyticsError("Analytics are temporarily unavailable.");
      });
    return () => { active = false; };
  }, []);
  const navItems = [
    ["Home", "public-home"],
    ["Features", "features"],
    ["Overview", "analytics"],
    ["Resources", "how-it-works"],
    ["Crop Library", "crop-library"],
    ["About", "about"],
  ];
  const closeMenu = () => setMenuOpen(false);
  const navigateToSection = (event, target) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    closeMenu();
    window.history.pushState({ page: "landing" }, "", `/#${target}`);
    document.getElementById(target)?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
  };

  return (
    <main className="public-landing-page" id="public-home">
      <div className="public-frame">
        <header className="public-nav">
          <button className="public-brand" type="button" onClick={() => window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" })} aria-label="Fieldwise home">
            <img src="/fieldwise-logo.png" alt="" />
            <span><b>Fieldwise</b><small>Smart Farming for Smarter Agriculture</small></span>
          </button>
          <button className="public-menu-toggle" type="button" aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
            <SiteIcon icon={menuOpen ? X : Menu} size={21} />
          </button>
          <nav className={`public-nav-links ${menuOpen ? "is-open" : ""}`} aria-label="Main navigation">
            {navItems.map(([label, target]) => (
              <a key={target} className="glow-underline" href={`/#${target}`} onClick={(event) => navigateToSection(event, target)}>{label}</a>
            ))}
            <button type="button" className="public-login-link glow-underline" onClick={() => { closeMenu(); onNavigate("login"); }}>Login</button>
            <button type="button" className="public-register-link glow-button" onClick={() => { closeMenu(); onNavigate("register"); }}>Get Started</button>
          </nav>
        </header>

        <section className="public-hero" aria-label="Fieldwise agricultural AI introduction">
          <div className="public-hero-copy">
            <div className="public-hero-eyebrow"><span /> THE FUTURE OF FARMING</div>
            <h1 className="glow-text">Smarter Farming<br />Better Crop Choices<br /><em>Powered by AI</em></h1>
          </div>
          <motion.aside
            className="public-stat-card public-model-input-card glow-frame glow-card"
            initial={reduceMotion ? false : { opacity: 0, y: 16, rotate: 2 }}
            animate={{ opacity: 1, y: 0, rotate: 0 }}
            transition={{ delay: reduceMotion ? 0 : 0.4, duration: reduceMotion ? 0 : 0.65 }}
            aria-label="The seven inputs used by the crop recommendation model"
          >
            <div className="public-model-input-heading">
              <span className="public-stat-kicker"><SiteIcon icon={Sprout} size={15} /> MODEL INPUTS</span>
              <b>07</b>
            </div>
            <div className="public-model-input-grid">
              {cropModelInputs.map(({ label, unit, icon }, index) => (
                <motion.div
                  className="public-model-input"
                  key={unit}
                  initial={reduceMotion ? false : { opacity: 0, y: 7 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: reduceMotion ? 0 : 0.3, delay: reduceMotion ? 0 : 0.48 + index * 0.045 }}
                >
                  <span className="public-model-input-icon"><SiteIcon icon={icon} size={14} /></span>
                  <span className="public-model-input-copy"><b>{label}</b><small>{unit}</small></span>
                </motion.div>
              ))}
            </div>
          </motion.aside>
          <div className="public-hero-detail">
            <p>Crop guidance from your measured inputs, local weather and regional season.</p>
            <div className="public-hero-actions">
              <a className="public-button public-button-light" href="/#features" onClick={(event) => navigateToSection(event, "features")}>Explore Features <SiteIcon icon={ArrowDown} size={16} /></a>
              <button className="public-button public-button-outline" type="button" onClick={() => onNavigate("register")}>Get Started <SiteIcon icon={ArrowRight} size={16} /></button>
            </div>
          </div>
          <span className="public-hero-caption"><SiteIcon icon={Leaf} size={15} /> Decision support rooted in real inputs</span>
          <span className="public-photo-credit">Photo by <a href="https://unsplash.com/@ausy" target="_blank" rel="noreferrer">Paddy Pohlod</a> on <a href="https://unsplash.com/photos/black-tractor-on-green-fields-during-daytime-xAhHMujq8Gw" target="_blank" rel="noreferrer">Unsplash</a></span>
        </section>
      </div>

      <div className="public-content">
        <Reveal as="section" className="public-section public-about-section" id="about">
          <div className="public-section-heading">
            <span className="public-eyebrow">ABOUT FIELDWISE</span>
            <h2 className="glow-heading">Clearer decisions<br /><em>start with your field.</em></h2>
          </div>
          <div className="public-about-copy">
            <p>Connect measured soil, local weather and regional season context in one crop workflow. Missing values are never guessed.</p>
            <button className="public-inline-link" type="button" onClick={() => onNavigate("register")}>Explore your workspace <SiteIcon icon={ArrowRight} size={16} /></button>
          </div>
        </Reveal>

        <Reveal as="section" className="public-section public-feature-section" id="features">
          <div className="public-section-title">
            <span className="public-eyebrow">FIELDWISE, AT A GLANCE</span>
            <h2 className="glow-heading">Tools for a more<br /><em>informed next step.</em></h2>
          </div>
          <div className="public-feature-grid">
            <PublicFeature icon={MapPin} number="01" title="Local context" text="Find local weather and regional season information." delay={0.04} />
            <PublicFeature icon={Sprout} number="02" title="Measured soil" text="Use values from your soil report; missing data stays blank." delay={0.09} />
            <PublicFeature icon={BrainCircuit} number="03" title="Crop recommendation" text="Review a crop suggestion based on your field inputs." delay={0.14} />
          </div>
        </Reveal>

        <Reveal as="section" className="public-section public-process-section" id="how-it-works">
          <div className="public-section-title">
            <span className="public-eyebrow">HOW FIELDWISE WORKS</span>
            <h2 className="glow-heading">Three steps.<br /><em>One grounded recommendation.</em></h2>
          </div>
          <div className="public-process-grid">
            <ProcessStep number="01" title="Set your location" text="Find weather and regional season context." delay={0.04} />
            <ProcessStep number="02" title="Add field measurements" text="Enter seven soil and climate values." delay={0.09} />
            <ProcessStep number="03" title="Review your result" text="See the crop suggestion and confidence score." delay={0.14} />
          </div>
        </Reveal>

        <Reveal as="section" className="public-section public-crop-section" id="crop-library">
          <div className="public-section-title public-crop-title">
            <div><span className="public-eyebrow">CROPS IN AGRICULTURE</span><h2 className="glow-heading">Explore the<br /><em>Fieldwise crop library.</em></h2></div>
            <p>{cropCatalog.length} supported crop classes. Seasons vary by region.</p>
          </div>
          <div className="public-crop-grid">
            {cropCatalog.map((crop, index) => (
              <Reveal as="article" className="public-crop-card glow-frame" delay={(index % 4) * 0.035} hoverLift key={crop.id}>
                <div className="public-crop-image">
                  <img src={getCropImageSrc(crop.id)} alt={`${crop.name} crop illustration`} loading="lazy" />
                </div>
                <div className="public-crop-copy"><span>{crop.type}</span><h3>{crop.name}</h3><p>{crop.description}</p></div>
              </Reveal>
            ))}
          </div>
        </Reveal>

        <Reveal as="section" className="public-section public-context-section" id="soil-weather">
          <div className="public-context-intro">
            <span className="public-eyebrow">SOIL + WEATHER CONTEXT</span>
            <h2 className="glow-heading">Measured inputs.<br /><em>Clear boundaries.</em></h2>
            <p>Live weather stays separate from your measured rainfall input.</p>
          </div>
          <div className="public-context-grid">
            <ContextCard icon={Droplets} title="Soil nutrients" text="Enter N, P and K from your soil report." delay={0.04} />
            <ContextCard icon={Thermometer} title="Soil pH" text="Use a measured value; missing data stays blank." delay={0.08} />
            <ContextCard icon={CloudSun} title="Local weather" text="View current conditions and daily forecast rainfall." delay={0.12} />
            <ContextCard icon={Wheat} title="Regional season" text="Review editable Kharif, Rabi and Zaid context." delay={0.16} />
          </div>
        </Reveal>

        <Reveal as="section" className="public-model-band" id="model">
          <span className="public-model-icon"><SiteIcon icon={BrainCircuit} size={27} /></span>
          <div><span className="public-eyebrow">FIELDWISE RECOMMENDATIONS</span><h2>A clearer next step for your field</h2><p>Explore a crop suggestion from measured inputs. No yield estimates or guarantees.</p></div>
          <button type="button" className="public-model-button" onClick={() => onNavigate("register")}>Try Fieldwise <SiteIcon icon={ArrowRight} size={17} /></button>
        </Reveal>

        <Reveal as="section" className="public-section public-analytics-section" id="analytics">
          <div className="public-analytics-copy">
            <span className="public-eyebrow">FIELDWISE ANALYTICS</span>
            <h2 className="glow-heading">Explore real<br /><em>crop trends.</em></h2>
            <p>See aggregate crop mix and prediction totals from saved records—never sample data.</p>
            <button className="public-inline-link" type="button" onClick={() => onNavigate("login")}>Sign in for personal analytics <SiteIcon icon={ArrowRight} size={16} /></button>
          </div>
          <div className="public-chart-preview glow-frame" aria-label="Aggregate analytics from saved recommendations">
            <div className="public-chart-top"><span><SiteIcon icon={BarChart3} size={18} /> ALL SAVED PREDICTIONS</span></div>
            {analyticsError
              ? <div className="public-chart-empty" role="status">{analyticsError}</div>
              : !publicAnalytics
                ? <div className="public-chart-empty" role="status">Loading saved recommendation analytics…</div>
                : publicAnalytics.total_predictions === 0
                  ? <div className="public-chart-empty">
                    <SiteIcon icon={Database} size={22} />
                    <strong>No saved recommendations yet</strong>
                    <span>Recommendations will appear here after the first prediction.</span>
                  </div>
                  : <div className="public-chart-data">
                    <div className="public-chart-total">
                      <strong>{publicAnalytics.total_predictions.toLocaleString()}</strong>
                      <span>saved recommendations</span>
                    </div>
                    <div className="public-crop-bars" aria-label="Most recommended crops">
                      {publicAnalytics.top_crops.map(({ crop, count }) => (
                        <div className="public-crop-bar-row" key={crop}>
                          <div><span>{crop.replaceAll("_", " ")}</span><b>{count}</b></div>
                          <span className="public-crop-bar-track">
                            <i style={{ width: `${(count / publicAnalytics.top_crops[0].count) * 100}%` }} />
                          </span>
                        </div>
                      ))}
                    </div>
                    <small>Aggregated totals across saved predictions; no personal records are shown.</small>
                  </div>}
          </div>
        </Reveal>

        <Reveal as="section" className="public-section public-benefits-section" id="benefits">
          <div className="public-section-title"><span className="public-eyebrow">DESIGNED FOR FARMERS</span><h2 className="glow-heading">Useful context.<br /><em>No invented certainty.</em></h2></div>
          <div className="public-benefits-list">
            {["Use your measured soil values", "Keep forecast rainfall separate", "Review the recommendation confidence", "Return to your own prediction history"].map((item) => <span key={item}><SiteIcon icon={Check} size={17} />{item}</span>)}
          </div>
        </Reveal>

        <Reveal as="section" className="public-contact-section" id="contact">
          <div><span className="public-eyebrow">CONTACT FIELDWISE</span><h2 className="glow-heading">Need a hand with your<br /><em>next step?</em></h2></div>
          <div><p>Contact your project administrator for support.</p><button className="public-button public-button-light" type="button" onClick={() => onNavigate("register")}>Create your account <SiteIcon icon={ArrowRight} size={16} /></button></div>
        </Reveal>
      </div>

      <Reveal as="footer" className="public-footer">
        <button className="public-footer-brand" type="button" aria-label="Fieldwise home" onClick={() => window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" })}><img src="/fieldwise-logo.png" alt="" /><span>Fieldwise<small>Smart Farming. Better Tomorrow.</small></span></button>
        <span>Crop recommendations are decision support, not a guarantee of suitability or yield.</span>
        <span>Hero photograph © Paddy Pohlod / Unsplash.</span>
      </Reveal>
    </main>
  );
}

function PublicFeature({ icon, number, title, text, delay = 0 }) {
  return <Reveal as="article" delay={delay} hoverLift className="public-feature-card glow-frame"><span className="public-feature-icon"><SiteIcon icon={icon} size={22} /></span><small>{number}</small><h3>{title}</h3><p>{text}</p></Reveal>;
}

function ProcessStep({ number, title, text, delay = 0 }) {
  return <Reveal as="article" delay={delay} hoverLift className="public-process-step glow-frame"><span>{number}</span><div><h3>{title}</h3><p>{text}</p></div></Reveal>;
}

function ContextCard({ icon, title, text, delay = 0 }) {
  return <Reveal as="article" delay={delay} hoverLift className="public-context-card glow-frame"><SiteIcon icon={icon} size={20} /><div><h3>{title}</h3><p>{text}</p></div></Reveal>;
}

export function AuthPage({ mode, onSubmit, onNavigate, error, loading }) {
  const isRegister = mode === "register";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [state, setState] = useState("");
  const [district, setDistrict] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const reduceMotion = useReducedMotion();

  function updateField(field, setter, value, clearFields = []) {
    setter(value);
    setFieldErrors((current) => {
      const fieldsToClear = [field, ...clearFields];
      if (!fieldsToClear.some((name) => current[name])) return current;
      const next = { ...current };
      fieldsToClear.forEach((name) => delete next[name]);
      return next;
    });
  }

  function submit(event) {
    event.preventDefault();
    const credentials = { email: email.trim(), password };
    if (!isRegister) {
      onSubmit(credentials);
      return;
    }

    const errors = {};
    const normalizedEmail = email.trim();
    const normalizedPhone = normalizeRegistrationPhone(phoneNumber);
    if (!fullName.trim()) errors.full_name = "Enter your full name.";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalizedEmail)) {
      errors.email = "Enter a valid email address.";
    }
    if (!normalizedPhone) errors.phone_number = "Enter a valid 10-digit Indian mobile number.";
    if (password.length < 10) errors.password = "Use at least 10 characters.";
    if (!confirmPassword) errors.confirm_password = "Confirm your password.";
    else if (confirmPassword !== password) errors.confirm_password = "Passwords do not match.";
    if (!state.trim()) errors.state = "Enter your state.";
    if (!district.trim()) errors.district = "Enter your district.";
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    onSubmit({
      ...credentials,
      full_name: fullName.trim(),
      phone_number: normalizedPhone,
      state: state.trim(),
      district: district.trim(),
    });
  }

  function openRegistration() {
    onNavigate(isRegister ? "login" : "register");
  }

  return (
    <main className={`fieldwise-auth${isRegister ? "" : " login-motion"}`}>
      <div className="auth-photo-panel">
        <img className="auth-photo" src="/assets/fieldwise-hero.jpg" alt="" />
        <div className="auth-photo-overlay" />
        <button className="auth-logo" type="button" onClick={() => onNavigate("landing")} aria-label="Fieldwise home"><img src="/fieldwise-logo.png" alt="" /><span><b>Fieldwise</b><small>Smart Farming. Better Tomorrow.</small></span></button>
        <div className="auth-photo-caption"><span className="public-eyebrow">YOUR FIELD. YOUR NEXT DECISION.</span><h2>Smarter choices<br />start with what<br /><em>you measure.</em></h2></div>
        <span className="auth-photo-credit">Photo by Paddy Pohlod / Unsplash</span>
      </div>
      <motion.section
        className={`auth-form-panel glow-frame glow-card${isRegister ? " auth-register-panel" : ""}`}
        initial={reduceMotion ? false : { opacity: 0, x: 14 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: reduceMotion ? 0 : 0.45 }}
      >
        <button className="auth-back-link" type="button" onClick={() => onNavigate("landing")}><SiteIcon icon={ArrowRight} size={15} /> Back to Fieldwise</button>
        <span className="public-eyebrow">{isRegister ? "START YOUR FIELDWISE ACCOUNT" : "WELCOME BACK"}</span>
        <h1 className="glow-heading">{isRegister ? "Create your account." : "Sign in to Fieldwise."}</h1>
        <p className="auth-intro">{isRegister ? "Your saved recommendations stay private to your account." : "Continue to your recommendations and saved field history."}</p>
        {error && <div className="auth-error" role="alert">{error}</div>}
        <form className={`auth-form${isRegister ? " auth-form-register" : ""}`} onSubmit={submit} noValidate={isRegister}>
          {isRegister && (
            <>
              <div className="auth-field auth-field-wide">
                <label htmlFor="auth-full-name">Full name</label>
                <input id="auth-full-name" autoComplete="name" required maxLength={120} value={fullName} onChange={(event) => updateField("full_name", setFullName, event.target.value)} aria-invalid={Boolean(fieldErrors.full_name)} aria-describedby={fieldErrors.full_name ? "auth-full-name-error" : undefined} />
                {fieldErrors.full_name && <small className="auth-field-error" id="auth-full-name-error" role="alert">{fieldErrors.full_name}</small>}
              </div>
              <div className="auth-field auth-field-wide">
                <label htmlFor="auth-email">Email address</label>
                <input id="auth-email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => updateField("email", setEmail, event.target.value)} aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? "auth-email-error" : undefined} />
                {fieldErrors.email && <small className="auth-field-error" id="auth-email-error" role="alert">{fieldErrors.email}</small>}
              </div>
              <div className="auth-field auth-field-wide">
                <label htmlFor="auth-phone">Mobile number</label>
                <input id="auth-phone" type="tel" inputMode="tel" autoComplete="tel" required maxLength={32} placeholder="10-digit Indian mobile number" value={phoneNumber} onChange={(event) => updateField("phone_number", setPhoneNumber, event.target.value)} aria-invalid={Boolean(fieldErrors.phone_number)} aria-describedby={fieldErrors.phone_number ? "auth-phone-error" : undefined} />
                {fieldErrors.phone_number && <small className="auth-field-error" id="auth-phone-error" role="alert">{fieldErrors.phone_number}</small>}
              </div>
              <div className="auth-field">
                <label htmlFor="auth-state">State</label>
                <input id="auth-state" autoComplete="address-level1" required maxLength={100} value={state} onChange={(event) => updateField("state", setState, event.target.value)} aria-invalid={Boolean(fieldErrors.state)} aria-describedby={fieldErrors.state ? "auth-state-error" : undefined} />
                {fieldErrors.state && <small className="auth-field-error" id="auth-state-error" role="alert">{fieldErrors.state}</small>}
              </div>
              <div className="auth-field">
                <label htmlFor="auth-district">District</label>
                <input id="auth-district" autoComplete="address-level2" required maxLength={100} value={district} onChange={(event) => updateField("district", setDistrict, event.target.value)} aria-invalid={Boolean(fieldErrors.district)} aria-describedby={fieldErrors.district ? "auth-district-error" : undefined} />
                {fieldErrors.district && <small className="auth-field-error" id="auth-district-error" role="alert">{fieldErrors.district}</small>}
              </div>
              <div className="auth-field">
                <label htmlFor="auth-password">Password</label>
                <div className="auth-password-input">
                  <input id="auth-password" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={10} maxLength={128} value={password} onChange={(event) => updateField("password", setPassword, event.target.value, ["confirm_password"])} aria-invalid={Boolean(fieldErrors.password)} aria-describedby={fieldErrors.password ? "auth-password-error" : "auth-password-note"} />
                  <button className="auth-password-toggle" type="button" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={() => setShowPassword((visible) => !visible)}><SiteIcon icon={showPassword ? EyeOff : Eye} size={17} /></button>
                </div>
                {fieldErrors.password
                  ? <small className="auth-field-error" id="auth-password-error" role="alert">{fieldErrors.password}</small>
                  : <small className="auth-password-note" id="auth-password-note">Use at least 10 characters.</small>}
              </div>
              <div className="auth-field">
                <label htmlFor="auth-confirm-password">Confirm password</label>
                <div className="auth-password-input">
                  <input id="auth-confirm-password" type={showConfirmPassword ? "text" : "password"} autoComplete="new-password" required maxLength={128} value={confirmPassword} onChange={(event) => updateField("confirm_password", setConfirmPassword, event.target.value)} aria-invalid={Boolean(fieldErrors.confirm_password)} aria-describedby={fieldErrors.confirm_password ? "auth-confirm-password-error" : undefined} />
                  <button className="auth-password-toggle" type="button" aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"} aria-pressed={showConfirmPassword} onClick={() => setShowConfirmPassword((visible) => !visible)}><SiteIcon icon={showConfirmPassword ? EyeOff : Eye} size={17} /></button>
                </div>
                {fieldErrors.confirm_password && <small className="auth-field-error" id="auth-confirm-password-error" role="alert">{fieldErrors.confirm_password}</small>}
              </div>
            </>
          )}
          {!isRegister && (
            <>
              <label htmlFor="auth-email">Email address</label>
              <input id="auth-email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
              <label htmlFor="auth-password">Password</label>
              <input id="auth-password" type="password" autoComplete="current-password" required maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
            </>
          )}
          <button className={`auth-submit glow-button${isRegister ? " auth-field-wide" : ""}`} type="submit" disabled={loading}>{loading ? "Please wait…" : isRegister ? "Create account" : "Sign in"} <SiteIcon icon={LockKeyhole} size={17} /></button>
        </form>
        <p className="auth-switch">{isRegister ? "Already have an account?" : "New to Fieldwise?"} <button type="button" onClick={openRegistration}>{isRegister ? "Sign in" : "Create an account"}</button></p>
        <p className="auth-public-note">The public crop library is available without signing in.</p>
      </motion.section>
    </main>
  );
}
