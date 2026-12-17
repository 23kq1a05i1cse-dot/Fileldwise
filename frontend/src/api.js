import axios from "axios";
import { API_TIMEOUT_MS, getNetworkRetryDelay } from "./apiRetry.js";

const defaultApiUrl = import.meta.env.PROD
  ? "https://fieldwise-backend-sogi.onrender.com/api"
  : `${window.location.protocol}//${window.location.hostname}:8000/api`;

export const API_BASE_URL = import.meta.env.VITE_API_URL || defaultApiUrl;

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: API_TIMEOUT_MS,
  withCredentials: true,
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const retryDelay = getNetworkRetryDelay(error);
    if (retryDelay === null) return Promise.reject(error);

    error.config.__networkRetryCount = (error.config.__networkRetryCount || 0) + 1;
    await new Promise((resolve) => setTimeout(resolve, retryDelay));
    return api.request(error.config);
  }
);
