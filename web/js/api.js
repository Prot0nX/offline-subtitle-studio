/* REST + SSE + Streaming Upload Client for Offline Subtitle Studio */

export async function apiJson(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.code || "";
    err.data = data;
    throw err;
  }
  return data;
}

export function subscribeJob(jobId, onUpdate) {
  return new Promise((resolve, reject) => {
    const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (onUpdate) onUpdate(msg);
        if (msg.status === "done") {
          es.close();
          resolve(msg.result);
        } else if (msg.status === "error" || msg.status === "cancelled") {
          es.close();
          reject(new Error(msg.error || (msg.status === "cancelled" ? "عملیات لغو شد" : "خطای اجرا")));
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

export function uploadBinaryWithProgress(path, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path, true);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name || "media.mp4"));
    xhr.upload.onprogress = (ev) => {
      if (onProgress && ev.lengthComputable && ev.total > 0) {
        onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    };
    xhr.onload = () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText || "{}");
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        const err = new Error(data.error || `HTTP ${xhr.status}`);
        err.status = xhr.status;
        err.code = data.code || "";
        reject(err);
      }
    };
    xhr.onerror = () => reject(new Error("خطا در ارسال فایل به سرور محلی"));
    xhr.onabort = () => reject(new Error("بارگذاری فایل لغو شد"));
    xhr.send(file);
  });
}

export function sessionDownloadUrl(urlPath, title, suffix, defaultExt = ".wav") {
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
