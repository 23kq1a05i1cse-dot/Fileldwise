import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowDown,
  ArrowRight,
  BarChart3,
  BrainCircuit,
  Check,
  CloudSun,
  Database,
  Droplets,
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

function SiteIcon({ icon: Icon, size = 20 }) {
  return <Icon className="app-icon" size={size} strokeWidth={1.8} aria-hidden="true" focusable="false" />;
}

export function WelcomePage({ onStart }) {
  const reduceMotion = useReducedMotion();
  const leaves = [
    { className: "welcome-leaf welcome-leaf-one", Icon: Leaf, delay: 0 },
    { className: "welcome-leaf welcome-leaf-two", Icon: Sprout, delay: 0.35 },
    { className: "welcome-leaf welcome-leaf-three", Icon: Leaf, delay: 0.7 },
    { className: "welcome-leaf welcome-leaf-four", Icon: Wheat, delay: 1.05 },
  ];

  return (
    <main className="welcome-screen">
      <div className="welcome-decoration" aria-hidden="true">
        {leaves.map(({ className, Icon, delay }) => (
          <motion.span
            key={className}
            className={className}
            initial={reduceMotion ? false : { opacity: 0, y: 18, rotate: -12 }}
            animate={reduceMotion ? { opacity: 0.16 } : { opacity: [0.12, 0.3, 0.12], y: [0, -16, 0], rotate: [-8, 8, -8] }}
            transition={reduceMotion ? { duration: 0 } : { duration: 7, delay, repeat: Infinity, ease: "easeInOut" }}
          >
            <Icon size={34} strokeWidth={1.25} />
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
        <span className="welcome-overline"><span /> YOUR FIELD. YOUR NEXT DECISION.</span>
        <motion.img
          className="welcome-logo"
          src="/fieldwise-logo.svg"
          alt="Fieldwise — Smart Farming. Better Tomorrow."
          initial={reduceMotion ? false : { opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: reduceMotion ? 0 : 0.16, duration: reduceMotion ? 0 : 0.65 }}
        />
        <p>Thoughtful crop recommendations, grounded in your field data.</p>
        <motion.button
          className="welcome-start"
          onClick={onStart}
          whileHover={reduceMotion ? undefined : { y: -3, boxShadow: "0 18px 34px rgba(22, 55, 37, .22)" }}
          whileTap={reduceMotion ? undefined : { scale: 0.98 }}
        >
          GET STARTED <SiteIcon icon={ArrowRight} size={19} />
        </motion.button>
        <span className="welcome-footnote"><SiteIcon icon={Sprout} size={15} /> Built around measured soil and local context</span>
      </motion.section>
    </main>
  );
}

export function PublicLandingPage({ onNavigate }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const reduceMotion = useReducedMotion();
  const navItems = [
    ["Home", "public-home"],
    ["Features", "features"],
    ["Overview", "analytics"],
    ["Resources", "how-it-works"],
    ["Crop Library", "crop-library"],
    ["About", "about"],
  ];
  const closeMenu = () => setMenuOpen(false);

  return (
    <main className="public-landing-page" id="public-home">
      <div className="public-frame">
        <header className="public-nav">
          <button className="public-brand" type="button" onClick={() => window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" })} aria-label="Fieldwise home">
            <img src="/fieldwise-mark.svg" alt="" />
            <span><b>Fieldwise</b><small>Smart Farming for Smarter Agriculture</small></span>
          </button>
          <button className="public-menu-toggle" type="button" aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
            <SiteIcon icon={menuOpen ? X : Menu} size={21} />
          </button>
          <nav className={`public-nav-links ${menuOpen ? "is-open" : ""}`} aria-label="Main navigation">
            {navItems.map(([label, target]) => (
              <a key={target} href={`#${target}`} onClick={closeMenu}>{label}</a>
            ))}
            <button type="button" className="public-login-link" onClick={() => { closeMenu(); onNavigate("login"); }}>Login</button>
            <button type="button" className="public-register-link" onClick={() => { closeMenu(); onNavigate("register"); }}>Get Started</button>
          </nav>
        </header>

        <section className="public-hero" aria-label="Fieldwise agricultural AI introduction">
          <div className="public-hero-copy">
            <div className="public-hero-eyebrow"><span /> THE FUTURE OF FARMING</div>
            <h1>Smarter Farming<br />Better Crop Choices<br /><em>Powered by AI</em></h1>
          </div>
          <motion.aside
            className="public-stat-card"
            initial={reduceMotion ? false : { opacity: 0, y: 16, rotate: 2 }}
            animate={{ opacity: 1, y: 0, rotate: 0 }}
            transition={{ delay: reduceMotion ? 0 : 0.4, duration: reduceMotion ? 0 : 0.65 }}
            aria-label="Model coverage: 22 crop classes and seven model inputs"
          >
            <span className="public-stat-kicker"><SiteIcon icon={Sprout} size={16} /> MODEL COVERAGE</span>
            <div className="public-stat-main"><b>22</b><span>supported<br />crop classes</span></div>
            <div className="public-stat-bottom"><span><SiteIcon icon={Check} size={15} /> Seven measured model inputs</span><span className="public-stat-sun"><SiteIcon icon={Wheat} size={19} /></span></div>
          </motion.aside>
          <div className="public-hero-detail">
            <p>Fieldwise combines AI-driven crop recommendations, soil parameters and seasonal information to help farmers make smarter cultivation decisions.</p>
            <div className="public-hero-actions">
              <a className="public-button public-button-light" href="#features">Explore Features <SiteIcon icon={ArrowDown} size={16} /></a>
              <button className="public-button public-button-outline" type="button" onClick={() => onNavigate("register")}>Get Started <SiteIcon icon={ArrowRight} size={16} /></button>
            </div>
          </div>
          <span className="public-hero-caption"><SiteIcon icon={Leaf} size={15} /> Decision support rooted in real inputs</span>
          <span className="public-photo-credit">Photo by <a href="https://unsplash.com/@ausy" target="_blank" rel="noreferrer">Paddy Pohlod</a> on <a href="https://unsplash.com/photos/black-tractor-on-green-fields-during-daytime-xAhHMujq8Gw" target="_blank" rel="noreferrer">Unsplash</a></span>
        </section>
      </div>

      <div className="public-content">
        <section className="public-section public-about-section" id="about">
          <div className="public-section-heading">
            <span className="public-eyebrow">ABOUT FIELDWISE</span>
            <h2>Clearer decisions<br /><em>start with your field.</em></h2>
          </div>
          <div className="public-about-copy">
            <p>Fieldwise brings measured soil values, local weather context and regional season information into one practical crop recommendation workflow.</p>
            <p>The existing Random Forest model predicts crop names from seven inputs. Fieldwise does not invent soil data or claim to estimate yield.</p>
            <button className="public-inline-link" type="button" onClick={() => onNavigate("register")}>Explore your workspace <SiteIcon icon={ArrowRight} size={16} /></button>
          </div>
        </section>

        <section className="public-section public-feature-section" id="features">
          <div className="public-section-title">
            <span className="public-eyebrow">FIELDWISE, AT A GLANCE</span>
            <h2>Tools for a more<br /><em>informed next step.</em></h2>
          </div>
          <div className="public-feature-grid">
            <PublicFeature icon={MapPin} number="01" title="Local context" text="Use browser location or search a place, then view weather and a configurable regional season." />
            <PublicFeature icon={Sprout} number="02" title="Measured soil" text="Enter N, P, K and pH from your own soil report. Missing values are never guessed." />
            <PublicFeature icon={BrainCircuit} number="03" title="Crop classification" text="Get a crop class from the trained Random Forest using its exact seven-feature input." />
          </div>
        </section>

        <section className="public-section public-process-section" id="how-it-works">
          <div className="public-section-title">
            <span className="public-eyebrow">HOW FIELDWISE WORKS</span>
            <h2>Three steps.<br /><em>One grounded recommendation.</em></h2>
          </div>
          <div className="public-process-grid">
            <ProcessStep number="01" title="Set your location" text="Detect your position or search your town to load weather and regional season context." />
            <ProcessStep number="02" title="Add field measurements" text="Enter the seven model inputs, using your Soil Health Card for N, P, K and pH." />
            <ProcessStep number="03" title="Review your result" text="See the predicted crop, model probability and the saved input details in your history." />
          </div>
        </section>

        <section className="public-section public-crop-section" id="crop-library">
          <div className="public-section-title public-crop-title">
            <div><span className="public-eyebrow">THE MODEL'S CROP CLASSES</span><h2>22 crops in the<br /><em>Fieldwise library.</em></h2></div>
            <p>Browse the crop classes supported by the existing training dataset. Growing seasons vary by region.</p>
          </div>
          <div className="public-crop-grid">
            {cropCatalog.map((crop) => (
              <article className="public-crop-card" key={crop.id}>
                <div className="public-crop-image">
                  <img src={getCropImageSrc(crop.id)} alt={`${crop.name} crop illustration`} loading="lazy" />
                </div>
                <div className="public-crop-copy"><span>{crop.type}</span><h3>{crop.name}</h3><p>{crop.description}</p></div>
              </article>
            ))}
          </div>
        </section>

        <section className="public-section public-context-section" id="soil-weather">
          <div className="public-context-intro">
            <span className="public-eyebrow">SOIL + WEATHER CONTEXT</span>
            <h2>Measured inputs.<br /><em>Clear boundaries.</em></h2>
            <p>Current modeled weather is shown separately from the farmer-entered rainfall value used by the classifier.</p>
          </div>
          <div className="public-context-grid">
            <ContextCard icon={Droplets} title="Soil nutrients" text="N, P and K come from farmer-entered measurements, such as a Soil Health Card." />
            <ContextCard icon={Thermometer} title="Soil pH" text="Enter measured pH; Fieldwise does not fill missing soil values." />
            <ContextCard icon={CloudSun} title="Local weather" text="Open-Meteo provides current temperature and humidity plus separate daily forecast rainfall." />
            <ContextCard icon={Wheat} title="Regional season" text="Kharif, Rabi and Zaid calendars are configurable by region and can be changed." />
          </div>
        </section>

        <section className="public-model-band" id="model">
          <span className="public-model-icon"><SiteIcon icon={BrainCircuit} size={27} /></span>
          <div><span className="public-eyebrow">THE EXISTING AI MODEL</span><h2>Random Forest crop classification</h2><p>Seven inputs: N, P, K, temperature, humidity, pH and rainfall. The output is a crop name and its highest class probability—not yield or productivity.</p></div>
          <button type="button" className="public-model-button" onClick={() => onNavigate("register")}>Try Fieldwise <SiteIcon icon={ArrowRight} size={17} /></button>
        </section>

        <section className="public-section public-analytics-section" id="analytics">
          <div className="public-analytics-copy">
            <span className="public-eyebrow">YOUR FIELDWISE ANALYTICS</span>
            <h2>Visualize your<br /><em>saved history.</em></h2>
            <p>Crop mix, recommendation activity and field-input comparisons use your own saved prediction records. Charts appear as your history grows—no sample records or invented trends.</p>
            <button className="public-inline-link" type="button" onClick={() => onNavigate("login")}>Sign in to your analytics <SiteIcon icon={ArrowRight} size={16} /></button>
          </div>
          <div className="public-chart-preview" aria-label="Saved-record analytics appear after you save recommendations">
            <div className="public-chart-top"><span><SiteIcon icon={BarChart3} size={18} /> RECORD-BASED ANALYTICS</span></div>
            <div className="public-chart-empty">
              <SiteIcon icon={Database} size={22} />
              <strong>Your saved recommendations will appear here</strong>
              <span>Make a prediction to start your analytics.</span>
            </div>
          </div>
        </section>

        <section className="public-section public-benefits-section" id="benefits">
          <div className="public-section-title"><span className="public-eyebrow">DESIGNED FOR FARMERS</span><h2>Useful context.<br /><em>No invented certainty.</em></h2></div>
          <div className="public-benefits-list">
            {["Use your measured soil values", "Keep forecast rainfall separate", "Review the model's actual probability", "Return to your own prediction history"].map((item) => <span key={item}><SiteIcon icon={Check} size={17} />{item}</span>)}
          </div>
        </section>

        <section className="public-contact-section" id="contact">
          <div><span className="public-eyebrow">CONTACT FIELDWISE</span><h2>Need a hand with your<br /><em>next step?</em></h2></div>
          <div><p>For account or application support, contact your Fieldwise project administrator.</p><button className="public-button public-button-light" type="button" onClick={() => onNavigate("register")}>Create your account <SiteIcon icon={ArrowRight} size={16} /></button></div>
        </section>
      </div>

      <footer className="public-footer">
        <button className="public-footer-brand" type="button" onClick={() => window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" })}><img src="/fieldwise-mark.svg" alt="" /><span>Fieldwise<small>Smart Farming. Better Tomorrow.</small></span></button>
        <span>Crop recommendations are decision support, not a guarantee of suitability or yield.</span>
        <span>Hero photograph © Paddy Pohlod / Unsplash.</span>
      </footer>
    </main>
  );
}

function PublicFeature({ icon, number, title, text }) {
  return <article className="public-feature-card"><span className="public-feature-icon"><SiteIcon icon={icon} size={22} /></span><small>{number}</small><h3>{title}</h3><p>{text}</p></article>;
}

function ProcessStep({ number, title, text }) {
  return <article className="public-process-step"><span>{number}</span><div><h3>{title}</h3><p>{text}</p></div></article>;
}

function ContextCard({ icon, title, text }) {
  return <article className="public-context-card"><SiteIcon icon={icon} size={20} /><div><h3>{title}</h3><p>{text}</p></div></article>;
}

export function AuthPage({ mode, onSubmit, onNavigate, error, loading }) {
  const isRegister = mode === "register";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const reduceMotion = useReducedMotion();

  function submit(event) {
    event.preventDefault();
    onSubmit({ email: email.trim(), password });
  }

  return (
    <main className="fieldwise-auth">
      <div className="auth-photo-panel">
        <img className="auth-photo" src="/assets/fieldwise-hero.jpg" alt="" />
        <div className="auth-photo-overlay" />
        <button className="auth-logo" type="button" onClick={() => onNavigate("landing")}><img src="/fieldwise-logo.svg" alt="Fieldwise — Smart Farming. Better Tomorrow." /></button>
        <div className="auth-photo-caption"><span className="public-eyebrow">YOUR FIELD. YOUR NEXT DECISION.</span><h2>Smarter choices<br />start with what<br /><em>you measure.</em></h2></div>
        <span className="auth-photo-credit">Photo by Paddy Pohlod / Unsplash</span>
      </div>
      <motion.section
        className="auth-form-panel"
        initial={reduceMotion ? false : { opacity: 0, x: 14 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: reduceMotion ? 0 : 0.45 }}
      >
        <button className="auth-back-link" type="button" onClick={() => onNavigate("landing")}><SiteIcon icon={ArrowRight} size={15} /> Back to Fieldwise</button>
        <span className="public-eyebrow">{isRegister ? "START YOUR FIELDWISE ACCOUNT" : "WELCOME BACK"}</span>
        <h1>{isRegister ? "Create your account." : "Sign in to Fieldwise."}</h1>
        <p className="auth-intro">{isRegister ? "Your saved recommendations stay private to your account." : "Continue to your recommendations and saved field history."}</p>
        {error && <div className="auth-error" role="alert">{error}</div>}
        <form className="auth-form" onSubmit={submit}>
          <label htmlFor="auth-email">Email address</label>
          <input id="auth-email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
          <label htmlFor="auth-password">Password</label>
          <input id="auth-password" type="password" autoComplete={isRegister ? "new-password" : "current-password"} required minLength={isRegister ? 10 : 1} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
          {isRegister && <small className="auth-password-note">Use at least 10 characters.</small>}
          <button className="auth-submit" type="submit" disabled={loading}>{loading ? "Please wait…" : isRegister ? "Create account" : "Sign in"} <SiteIcon icon={LockKeyhole} size={17} /></button>
        </form>
        <p className="auth-switch">{isRegister ? "Already have an account?" : "New to Fieldwise?"} <button type="button" onClick={() => onNavigate(isRegister ? "login" : "register")}>{isRegister ? "Sign in" : "Create an account"}</button></p>
        <p className="auth-public-note">The public crop library is available without signing in.</p>
      </motion.section>
    </main>
  );
}
