export const API_TIMEOUT_MS = 70_000;

const NETWORK_RETRY_DELAYS_MS = [5_000, 10_000, 15_000, 20_000, 20_000];

export function getNetworkRetryDelay(error) {
  const config = error?.config;
  const method = config?.method?.toLowerCase();
  const attempt = config?.__networkRetryCount || 0;

  if (
    error?.code !== "ERR_NETWORK" ||
    !config ||
    !["get", "head"].includes(method) ||
    attempt >= NETWORK_RETRY_DELAYS_MS.length
  ) {
    return null;
  }

  return NETWORK_RETRY_DELAYS_MS[attempt];
}
