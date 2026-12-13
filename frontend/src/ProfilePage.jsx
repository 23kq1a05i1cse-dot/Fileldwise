import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  CalendarDays,
  Camera,
  Check,
  CircleCheck,
  Clock3,
  KeyRound,
  LockKeyhole,
  Mail,
  Phone,
  Save,
  ShieldCheck,
  Sprout,
  UserRound,
  X,
} from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { API_BASE_URL, api } from "./api.js";
import "./profile.css";

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

function getErrorMessage(error) {
  return error.response?.data?.detail || "The request failed. Please try again.";
}

function formatDate(value, options = { dateStyle: "long" }) {
  if (!value) return "Not available";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Not available"
    : new Intl.DateTimeFormat(undefined, options).format(date);
}

function profilePhotoUrl(profile) {
  return profile?.photo_url ? `${API_BASE_URL}${profile.photo_url}` : "";
}

function ProfileIcon({ icon: Icon, size = 18 }) {
  return <Icon className="app-icon" size={size} strokeWidth={1.8} aria-hidden="true" />;
}

export default function ProfilePage({
  initialProfile,
  onProfileChange,
  scrollTarget,
  onSectionTargetHandled,
  onBack,
  onLogout,
}) {
  const reduceMotion = useReducedMotion();
  const fileInputRef = useRef(null);
  const [profile, setProfile] = useState(initialProfile || null);
  const [fullName, setFullName] = useState(initialProfile?.full_name || "");
  const [phoneNumber, setPhoneNumber] = useState(initialProfile?.phone_number || "");
  const [email, setEmail] = useState(initialProfile?.email || "");
  const [emailPassword, setEmailPassword] = useState("");
  const [loading, setLoading] = useState(!initialProfile);
  const [saving, setSaving] = useState(false);
  const [photoSaving, setPhotoSaving] = useState(false);
  const [photoPreview, setPhotoPreview] = useState("");
  const [error, setError] = useState("");
  const [savedMessage, setSavedMessage] = useState("");
  const [password, setPassword] = useState({ current: "", next: "", confirm: "" });
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState("");
  const [passwordError, setPasswordError] = useState("");

  useEffect(() => {
    let active = true;
    api.get("/profile")
      .then(({ data }) => {
        if (!active) return;
        setProfile(data);
        setFullName(data.full_name || "");
        setPhoneNumber(data.phone_number || "");
        setEmail(data.email);
        onProfileChange(data);
      })
      .catch((requestError) => {
        if (active) setError(getErrorMessage(requestError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [onProfileChange]);

  useEffect(() => () => {
    if (photoPreview) URL.revokeObjectURL(photoPreview);
  }, [photoPreview]);

  useEffect(() => {
    if (!profile || !scrollTarget) return undefined;
    const frame = requestAnimationFrame(() => {
      document.getElementById(scrollTarget)?.scrollIntoView({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "start",
      });
      onSectionTargetHandled(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [onSectionTargetHandled, profile, reduceMotion, scrollTarget]);

  const changed = useMemo(
    () => fullName !== (profile?.full_name || "")
      || phoneNumber !== (profile?.phone_number || "")
      || email.trim().toLowerCase() !== (profile?.email || ""),
    [email, fullName, phoneNumber, profile],
  );
  const emailChanged = email.trim().toLowerCase() !== (profile?.email || "");
  const photoSrc = photoPreview || profilePhotoUrl(profile);
  const initials = (profile?.full_name || profile?.email || "F")
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

  function applyProfile(data) {
    setProfile(data);
    setFullName(data.full_name || "");
    setPhoneNumber(data.phone_number || "");
    setEmail(data.email);
    setEmailPassword("");
    onProfileChange(data);
  }

  async function saveProfile(event) {
    event.preventDefault();
    setError("");
    setSavedMessage("");
    if (emailChanged && !emailPassword) {
      setError("Enter your current password to change your email address.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        full_name: fullName,
        phone_number: phoneNumber,
      };
      if (emailChanged) {
        payload.email = email.trim();
        payload.current_password = emailPassword;
      }
      const { data: updatedProfile } = await api.patch("/profile", payload);
      applyProfile(updatedProfile);
      setSavedMessage("Profile details saved.");
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setSaving(false);
    }
  }

  function cancelProfileChanges() {
    setFullName(profile?.full_name || "");
    setPhoneNumber(profile?.phone_number || "");
    setEmail(profile?.email || "");
    setEmailPassword("");
    setError("");
    setSavedMessage("");
  }

  async function changePhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_PHOTO_BYTES) {
      setError("Choose a profile photo smaller than 5 MB.");
      return;
    }
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Choose a PNG, JPEG, or WebP image.");
      return;
    }
    setError("");
    setSavedMessage("");
    const preview = URL.createObjectURL(file);
    setPhotoPreview(preview);
    setPhotoSaving(true);
    try {
      const formData = new FormData();
      formData.append("photo", file);
      const { data } = await api.post("/profile/photo", formData);
      setPhotoPreview("");
      applyProfile(data);
      setSavedMessage("Profile photo updated.");
    } catch (requestError) {
      setPhotoPreview("");
      setError(getErrorMessage(requestError));
    } finally {
      setPhotoSaving(false);
    }
  }

  async function updatePassword(event) {
    event.preventDefault();
    setPasswordError("");
    setPasswordMessage("");
    if (password.next !== password.confirm) {
      setPasswordError("The new passwords do not match.");
      return;
    }
    if (password.next.length < 10) {
      setPasswordError("Use at least 10 characters for your new password.");
      return;
    }
    setPasswordSaving(true);
    try {
      await api.post("/profile/password", {
        current_password: password.current,
        new_password: password.next,
      });
      setPassword({ current: "", next: "", confirm: "" });
      setPasswordMessage("Password updated securely.");
    } catch (requestError) {
      setPasswordError(getErrorMessage(requestError));
    } finally {
      setPasswordSaving(false);
    }
  }

  if (loading) {
    return <div className="profile-loading" role="status">Loading your account…</div>;
  }

  return (
    <motion.section
      id="profile-page-top"
      className="profile-page"
      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.3 }}
    >
      <header className="profile-page-heading">
        <div>
          <span className="profile-eyebrow"><ProfileIcon icon={UserRound} size={15} /> YOUR FIELDWISE ACCOUNT</span>
          <h1>Profile</h1>
          <p>Manage your personal information and account security.</p>
        </div>
        <button className="profile-back-button" type="button" onClick={onBack}>
          <ProfileIcon icon={ArrowLeft} size={16} /> Back to dashboard
        </button>
      </header>

      {error && <div className="profile-alert" role="alert">{error}</div>}
      {savedMessage && <div className="profile-success" role="status"><ProfileIcon icon={Check} size={15} />{savedMessage}</div>}

      {!profile ? (
        <div className="profile-card profile-error-card">
          <h2>Account details unavailable</h2>
          <p>{error || "Your profile could not be loaded."}</p>
          <button type="button" className="profile-button profile-button-secondary" onClick={() => window.location.reload()}>Retry</button>
        </div>
      ) : (
        <>
          <div className="profile-overview profile-card glow-frame">
            <div className="profile-avatar-wrap">
              <div className="profile-avatar">
                {photoSrc
                  ? <img src={photoSrc} alt={`${profile.full_name || profile.email} profile`} />
                  : <span>{initials}</span>}
              </div>
              <button
                type="button"
                className="profile-photo-button"
                onClick={() => fileInputRef.current?.click()}
                disabled={photoSaving}
                aria-label={photoSaving ? "Uploading profile photo" : "Change profile photo"}
              >
                {photoSaving ? <span className="profile-spinner" /> : <ProfileIcon icon={Camera} size={16} />}
              </button>
              <input
                ref={fileInputRef}
                className="profile-file-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="Upload profile photo"
                onChange={changePhoto}
              />
            </div>
            <div className="profile-overview-copy">
              <span className="profile-status"><span />{profile.status}</span>
              <h2>{profile.full_name || "Add your name"}</h2>
              <p>{profile.email}</p>
              <span className="profile-role">{profile.role || "Not assigned"}</span>
            </div>
            <div className="profile-overview-meta">
              <span><ProfileIcon icon={CalendarDays} size={16} /> Member since</span>
              <strong>{formatDate(profile.created_at, { month: "short", year: "numeric" })}</strong>
            </div>
          </div>

          <div className="profile-grid">
            <section id="account-settings" className="profile-card profile-section-card glow-frame">
              <div className="profile-section-heading">
                <span className="profile-section-icon"><ProfileIcon icon={UserRound} /></span>
                <div><h2>Account settings</h2><p>Your personal and contact details</p></div>
              </div>
              <form className="profile-form" onSubmit={saveProfile}>
                <label>
                  Full name
                  <span className="profile-input-wrap"><ProfileIcon icon={UserRound} size={16} /><input autoComplete="name" maxLength={120} value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="Enter your full name" /></span>
                </label>
                <label>
                  Email address
                  <span className="profile-input-wrap"><ProfileIcon icon={Mail} size={16} /><input autoComplete="email" type="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} /></span>
                  <small id="profile-email-note">Changing this also changes your sign-in email.</small>
                </label>
                {emailChanged && (
                  <label>
                    Current password to confirm email change
                    <span className="profile-input-wrap"><ProfileIcon icon={KeyRound} size={16} /><input type="password" autoComplete="current-password" required maxLength={128} value={emailPassword} onChange={(event) => setEmailPassword(event.target.value)} /></span>
                  </label>
                )}
                <label>
                  Phone number <span className="profile-optional">Optional</span>
                  <span className="profile-input-wrap"><ProfileIcon icon={Phone} size={16} /><input autoComplete="tel" type="tel" maxLength={32} value={phoneNumber} onChange={(event) => setPhoneNumber(event.target.value)} placeholder="Add a phone number" /></span>
                </label>
                <div className="profile-form-actions">
                  <button type="button" className="profile-button profile-button-secondary" onClick={cancelProfileChanges} disabled={!changed || saving}>
                    <ProfileIcon icon={X} size={15} /> Cancel
                  </button>
                  <button type="submit" className="profile-button profile-button-primary" disabled={!changed || saving}>
                    <ProfileIcon icon={Save} size={15} />{saving ? "Saving…" : "Save changes"}
                  </button>
                </div>
              </form>
            </section>

            <div className="profile-side-stack">
              <section id="security-settings" className="profile-card profile-section-card glow-frame">
                <div className="profile-section-heading">
                  <span className="profile-section-icon"><ProfileIcon icon={ShieldCheck} /></span>
                  <div><h2>Security</h2><p>Keep your account protected</p></div>
                </div>
                <form className="profile-form profile-password-form" onSubmit={updatePassword}>
                  <label>
                    Current password
                    <span className="profile-input-wrap"><ProfileIcon icon={KeyRound} size={16} /><input type="password" autoComplete="current-password" required maxLength={128} value={password.current} onChange={(event) => setPassword((current) => ({ ...current, current: event.target.value }))} /></span>
                  </label>
                  <label>
                    New password
                    <span className="profile-input-wrap"><ProfileIcon icon={LockKeyhole} size={16} /><input type="password" autoComplete="new-password" required minLength={10} maxLength={128} value={password.next} onChange={(event) => setPassword((current) => ({ ...current, next: event.target.value }))} /></span>
                  </label>
                  <label>
                    Confirm new password
                    <span className="profile-input-wrap"><ProfileIcon icon={LockKeyhole} size={16} /><input type="password" autoComplete="new-password" required minLength={10} maxLength={128} value={password.confirm} onChange={(event) => setPassword((current) => ({ ...current, confirm: event.target.value }))} /></span>
                  </label>
                  {passwordError && <p className="profile-inline-error" role="alert">{passwordError}</p>}
                  {passwordMessage && <p className="profile-inline-success" role="status"><ProfileIcon icon={CircleCheck} size={15} />{passwordMessage}</p>}
                  <button type="submit" className="profile-button profile-button-primary profile-password-submit" disabled={passwordSaving}>
                    <ProfileIcon icon={LockKeyhole} size={15} />{passwordSaving ? "Updating…" : "Update password"}
                  </button>
                </form>
              </section>

              <section className="profile-card profile-account-card">
                <div className="profile-section-heading">
                  <span className="profile-section-icon"><ProfileIcon icon={Sprout} /></span>
                  <div><h2>Account information</h2><p>Current access and status</p></div>
                </div>
                <dl className="profile-account-list">
                  <div><dt>Account status</dt><dd className="profile-account-active"><span />Active</dd></div>
                  <div><dt>Account role</dt><dd>{profile.role || "Not assigned"}</dd></div>
                  <div><dt>Created</dt><dd>{formatDate(profile.created_at)}</dd></div>
                </dl>
              </section>
            </div>

            <section className="profile-card profile-section-card profile-activity-card glow-frame">
              <div className="profile-section-heading">
                <span className="profile-section-icon"><ProfileIcon icon={Activity} /></span>
                <div><h2>Recent activity</h2><p>Updates and crop recommendations on your account</p></div>
              </div>
              {profile.activity.length ? (
                <ol className="profile-activity-list">
                  {profile.activity.map((item, index) => (
                    <motion.li
                      key={`${item.kind}-${item.occurred_at}-${item.record_id || index}`}
                      initial={reduceMotion ? false : { opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: reduceMotion ? 0 : 0.22, delay: reduceMotion ? 0 : index * 0.04 }}
                    >
                      <span className={`profile-activity-icon is-${item.kind}`}>
                        <ProfileIcon icon={item.kind === "prediction" ? Sprout : item.kind === "profile" ? UserRound : Clock3} size={16} />
                      </span>
                      <span className="profile-activity-label">{item.label}</span>
                      <time dateTime={item.occurred_at}>{formatDate(item.occurred_at, { dateStyle: "medium", timeStyle: "short" })}</time>
                    </motion.li>
                  ))}
                </ol>
              ) : (
                <p className="profile-empty-activity">Your account activity will appear here.</p>
              )}
            </section>
          </div>

          <div className="profile-logout-row">
            <span><ProfileIcon icon={ShieldCheck} size={16} /> Sign out when you’re finished on this device.</span>
            <button type="button" className="profile-button profile-button-secondary" onClick={onLogout}>Sign out</button>
          </div>
        </>
      )}
    </motion.section>
  );
}
