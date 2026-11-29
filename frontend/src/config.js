const trimTrailingSlash = (value) => value.replace(/\/$/, "");

export const API_BASE_URL = trimTrailingSlash(import.meta.env.VITE_API_BASE_URL || "");

const browserWebSocketBase = `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}`;

export const WS_BASE_URL = import.meta.env.VITE_WS_URL || browserWebSocketBase;
