async function parseResponse(response) {
  const contentType = response.headers.get("content-type") || "";
  const body = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const detail = body?.detail ?? body?.error?.message;
    const message = Array.isArray(detail)
      ? detail.map(({ msg }) => msg).join(" ")
      : detail || "The request could not be completed.";
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  return body;
}

export async function request(url, options = {}) {
  const response = await fetch(url, {
    credentials: "include",
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
  });

  return parseResponse(response);
}
