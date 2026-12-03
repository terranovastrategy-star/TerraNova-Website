import { ipadActive, ipadRequest } from "./ipad.js";

export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

async function request(method, url, body) {
  if (ipadActive()) {
    try {
      return await ipadRequest(method, url, body);
    } catch (err) {
      throw new ApiError(err.status || 0, err.message, err.details);
    }
  }
  const headers = { "X-Requested-With": "cms" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let response;
  try {
    response = await fetch("/api" + url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
  } catch (err) {
    throw new ApiError(0, "The CMS server is not reachable. Is it still running?");
  }
  let data = null;
  try {
    data = await response.json();
  } catch (err) {
    data = null;
  }
  if (!response.ok) {
    if (response.status === 401 && !/^\/(login|session|setup)/.test(url)) {
      window.dispatchEvent(new CustomEvent("cms:logged-out"));
    }
    throw new ApiError(response.status, (data && data.error) || response.statusText, data && data.details);
  }
  return data;
}

export const api = {
  get: (url) => request("GET", url),
  post: (url, body) => request("POST", url, body === undefined ? {} : body),
  put: (url, body) => request("PUT", url, body),
  del: (url) => request("DELETE", url),
};
