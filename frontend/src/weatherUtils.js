export function weatherDescription(conditionText) {
  if (typeof conditionText === "string" && conditionText.trim()) {
    return conditionText.trim();
  }
  return "Condition unavailable";
}

export function geographicLabelsMatch(left, right) {
  const normalize = (value) => String(value || "")
    .normalize("NFKD")
    .toLocaleLowerCase()
    .replace(/\b(district|state|county)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
  const normalizedLeft = normalize(left);
  return normalizedLeft !== "" && normalizedLeft === normalize(right);
}

export function weatherFreshnessLabel(weather) {
  if (!weather) return "Weather unavailable";
  const freshness = weather.cache_status === "stale"
    ? "Cached weather (provider unavailable)"
    : weather.cache_status === "cached"
      ? "Cached weather"
      : "Live weather";
  if (weather.cache_status === "live" || !weather.cached_at) return freshness;

  const cachedAt = new Date(weather.cached_at);
  if (Number.isNaN(cachedAt.getTime())) return freshness;
  return `${freshness} · updated ${cachedAt.toLocaleString()}`;
}
