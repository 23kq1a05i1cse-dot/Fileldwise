import axios from "axios";

const defaultApiUrl = import.meta.env.PROD
  ? "https://fieldwise-backend-sogi.onrender.com/api"
  : `${window.location.protocol}//${window.location.hostname}:8000/api`;

export const API_BASE_URL = import.meta.env.VITE_API_URL || defaultApiUrl;

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 12000,
  withCredentials: true,
});
