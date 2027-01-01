/* Typed REST + SSE + Streaming Upload client for Offline Subtitle Studio */
import type { JobUpdate } from "@/types";

export interface ApiError extends Error {
  status?: number;
  code?: string;
  data?: unknown;
}

export async function apiJson<T = unknown>(
  path: string,
  options: Omit<RequestInit, "body"> & { body?: unknown } = {},
): Promise<T> {
  const { body, headers, ...rest } = options;
  const res = await fetch(path, {
    ...rest,
    headers: {
      "Content-Type": "application/json",
      ...(headers || {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(
      (data as { error?: string })?.error || `HTTP ${res.status}`,
    ) as ApiError;
    err.status = res.status;
    err.code = (data as { code?: string })?.code || "";
    err.data = data;
    throw err;
  }
  return data as T;
}

export function subscribeJob<T = unknown>(
  jobId: string,
  onUpdate?: (u: JobUpdate) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as JobUpdate;
        onUpdate?.(msg);
        if (msg.status === "done") {
          es.close();
          resolve(msg.result as T);
        } else if (msg.status === "error" || msg.status === "cancelled") {
          es.close();
          reject(
            new Error(
              msg.error ||
                (msg.status === "cancelled" ? "عملیات لغو شد" : "خطای اجرا"),
            ),
          );
        }
      } catch (e) {
        es.close();
        reject(e);
      }
    };
    es.onerror = () => {
      es.close();
      reject(new Error("اتصال استریم وضعیت قطع شد"));
    };
  });
}

export function uploadBinaryWithProgress<T = unknown>(
  path: string,
  file: File,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path, true);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name || "media.mp4"));

    const onAbort = () => xhr.abort();
    signal?.addEventListener("abort", onAbort, { once: true });

    xhr.upload.onprogress = (ev) => {
      if (onProgress && ev.lengthComputable && ev.total > 0) {
        onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    };
    xhr.onload = () => {
      signal?.removeEventListener("abort", onAbort);
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(xhr.responseText || "{}");
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data as T);
      } else {
        const err = new Error(
          String(data.error || `HTTP ${xhr.status}`),
        ) as ApiError;
        err.status = xhr.status;
        err.code = String(data.code || "");
        reject(err);
      }
    };
    xhr.onerror = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("خطا در ارسال فایل به سرور محلی"));
    };
    xhr.onabort = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("بارگذاری فایل لغو شد"));
    };
    xhr.send(file);
  });
}

export function sessionDownloadUrl(
  urlPath: string | undefined,
  title: string | undefined,
  suffix: string,
  defaultExt = ".wav",
): { url: string; filename: string } {
  if (!urlPath) return { url: "", filename: "" };
  const extMatch = String(urlPath).match(/(\.[A-Za-z0-9]+)(?:$|\?)/);
  const ext = extMatch ? extMatch[1].toLowerCase() : defaultExt;
  const rawTitle = String(title || "subtitle-studio")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "_")
    .slice(0, 48);
  const safeSuffix = String(suffix || "output").replace(/[^A-Za-z0-9_-]+/g, "_");
  const filename = `${rawTitle || "subtitle-studio"}_${safeSuffix}${ext}`;
  const sep = String(urlPath).includes("?") ? "&" : "?";
  return {
    url: `${urlPath}${sep}download=1&name=${encodeURIComponent(filename)}`,
    filename,
  };
}
