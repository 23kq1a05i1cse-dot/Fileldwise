export function weatherDescription(code) {
  if (code == null) return "Condition unavailable";
  if (code === 0) return "Clear sky";
  if ([1, 2].includes(code)) return "Partly cloudy";
  if (code === 3) return "Overcast";
  if ([45, 48].includes(code)) return "Fog";
  if ([51, 53, 55, 56, 57].includes(code)) return "Drizzle";
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return "Rain";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "Snow";
  if ([95, 96, 99].includes(code)) return "Thunderstorm";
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
    ? "Cached after provider rate limit"
    : weather.cache_status === "cached"
      ? "Cached weather"
      : "Live weather";
  if (weather.cache_status === "live" || !weather.cached_at) return freshness;

  const cachedAt = new Date(weather.cached_at);
  if (Number.isNaN(cachedAt.getTime())) return freshness;
  return `${freshness} · updated ${cachedAt.toLocaleString()}`;
}
