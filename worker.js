const UPSTREAM = {
  churchilllaan: {
    stopid: "NL:S:64051510",
    town: "Eindhoven",
    name: "Churchilllaan",
    page: "https://www.hermes.nl/nl/resultaten/halte-informatie?stop=%7B%22stopid%22:%22NL:S:64051510%22,%22town%22:%22Eindhoven%22,%22name%22:%22Churchilllaan%22%7D"
  },
  woensxl: {
    stopid: "NL:S:64052010",
    town: "Eindhoven",
    name: "WoensXL/ZH Catharina",
    page: "https://www.hermes.nl/nl/resultaten/halte-informatie?stop=%7B%22stopid%22:%22NL:S:64052010%22,%22town%22:%22Eindhoven%22,%22name%22:%22WoensXL/ZH%20Catharina%22%7D"
  },
  bic: {
    stopid: "NL:S:64100160",
    town: "Eindhoven",
    name: "BIC",
    page: "https://www.hermes.nl/nl/resultaten/halte-informatie?stop=%7B%22stopid%22:%22NL:S:64100160%22,%22town%22:%22Eindhoven%22,%22name%22:%22BIC%22%7D"
  }
};
const ALLOWED_ORIGINS = new Set([
  "https://alinageorgia1993-cpu.github.io",
  "http://localhost:8787",
  "http://127.0.0.1:8787"
]);
const corsHeaders = (origin) => ({
  "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://alinageorgia1993-cpu.github.io",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Vary": "Origin"
});
const response = (body, status = 200, type = "text/plain; charset=utf-8", origin = "") =>
  new Response(body, { status, headers: { ...corsHeaders(origin), "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
const jsonResponse = (body, status = 200, origin = "") =>
  response(JSON.stringify(body), status, "application/json; charset=utf-8", origin);
const isValidOrigin = (request) => {
  const origin = request.headers.get("Origin");
  return !origin || ALLOWED_ORIGINS.has(origin) || origin === new URL(request.url).origin;
};
const isValidDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isValidTime = (value) => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const parseJsonBody = async (request) => {
  const text = await request.text();
  if (text.length > 16384) throw new Error("BODY_TOO_LARGE");
  let body;
  try {
    body = JSON.parse(text);
  } catch (_) {
    throw new Error("INVALID_JSON_BODY");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("INVALID_JSON_BODY");
  return body;
};
const GOOGLE_TASK_CLIENT_ID = "338582084819-v6mm7auokf0ct40rni42h73nkcha0du2.apps.googleusercontent.com";
const validateTasksIdentity = async (request, env) => {
  const authorization = request.headers.get("Authorization") || "";
  if (!/^Bearer [A-Za-z0-9._~+\/=-]+$/.test(authorization)) return { ok: false, code: "UNAUTHORIZED", status: 401 };
  const allowedEmails = String(env.TASKS_ALLOWED_EMAILS || "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean);
  if (!allowedEmails.length) return { ok: false, code: "TASKS_AUTH_NOT_CONFIGURED", status: 503 };
  const token = authorization.slice(7);
  try {
    const upstream = await fetch("https://oauth2.googleapis.com/tokeninfo?access_token=" + encodeURIComponent(token), {
      headers: { "Accept": "application/json" },
      cf: { cacheTtl: 0, cacheEverything: false }
    });
    if (!upstream.ok) return { ok: false, code: "UNAUTHORIZED", status: 401 };
    const identity = await upstream.json();
    const email = String(identity.email || "").trim().toLowerCase();
    const audience = String(identity.aud || "");
    const expectedAudience = String(env.GOOGLE_CLIENT_ID || GOOGLE_TASK_CLIENT_ID);
    const verified = identity.email_verified === true || identity.email_verified === "true";
    if (!audience || audience !== expectedAudience) return { ok: false, code: "INVALID_TOKEN_AUDIENCE", status: 401 };
    if (!email || !verified || allowedEmails.indexOf(email) < 0) return { ok: false, code: "FORBIDDEN", status: 403 };
    return { ok: true, email: email };
  } catch (_) {
    return { ok: false, code: "IDENTITY_PROVIDER_ERROR", status: 502 };
  }
};

/* ===== PANEL CASA: acceso solo desde casa + Mi casa (Smart Life / escenas) ===== */
const clientIp = (request) => String(request.headers.get("CF-Connecting-IP") || "").trim().toLowerCase();
const homeIpList = (env) => String(env.HOME_IPS || "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean);
const isHomeIp = (ip, list) => !!ip && list.some(rule => rule.endsWith("*") ? ip.startsWith(rule.slice(0, -1)) : ip === rule);
const hexOf = (buffer) => Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, "0")).join("");
const sha256Hex = async (text) => hexOf(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const hmacHexUpper = async (secret, text) => {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hexOf(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text))).toUpperCase();
};
const tuyaConfigured = (env) => !!(env.TUYA_CLIENT_ID && env.TUYA_CLIENT_SECRET && env.TUYA_DEVICE_IDS);
const tuyaDeviceIds = (env) => String(env.TUYA_DEVICE_IDS || "").split(",").map(v => v.trim()).filter(v => /^[A-Za-z0-9]{6,40}$/.test(v));
let tuyaTokenCache = { token: null, expires: 0 };
const tuyaFetch = async (env, method, path, bodyText, token) => {
  const base = String(env.TUYA_BASE_URL || "https://openapi.tuyaeu.com").replace(/\/+$/, "");
  const t = Date.now().toString();
  const stringToSign = [method, await sha256Hex(bodyText || ""), "", path].join("\n");
  const sign = await hmacHexUpper(env.TUYA_CLIENT_SECRET, env.TUYA_CLIENT_ID + (token || "") + t + stringToSign);
  const headers = { "client_id": env.TUYA_CLIENT_ID, "sign": sign, "t": t, "sign_method": "HMAC-SHA256" };
  if (token) headers["access_token"] = token;
  if (bodyText) headers["Content-Type"] = "application/json";
  const upstream = await fetch(base + path, { method, headers, body: bodyText || undefined });
  return upstream.json();
};
const tuyaToken = async (env) => {
  if (tuyaTokenCache.token && Date.now() < tuyaTokenCache.expires) return tuyaTokenCache.token;
  const data = await tuyaFetch(env, "GET", "/v1.0/token?grant_type=1", "", "");
  if (!data || !data.success || !data.result || !data.result.access_token) throw new Error("TUYA_AUTH_FAILED");
  tuyaTokenCache = { token: data.result.access_token, expires: Date.now() + Math.max(60, Number(data.result.expire_time) - 120) * 1000 };
  return tuyaTokenCache.token;
};
const tuyaCall = async (env, method, path, bodyText) => {
  let data = await tuyaFetch(env, method, path, bodyText, await tuyaToken(env));
  if (data && data.success === false && Number(data.code) === 1010) {
    tuyaTokenCache = { token: null, expires: 0 };
    data = await tuyaFetch(env, method, path, bodyText, await tuyaToken(env));
  }
  return data;
};
const HOME_CODES = ["control", "percent_control", "manual_feed", "switch", "switch_1", "switch_led", "switch_go", "power_go"];
const homeAllowedCodes = (env) => HOME_CODES.concat(String(env.TUYA_EXTRA_CODES || "").split(",").map(v => v.trim()).filter(v => /^[a-z0-9_]{1,40}$/.test(v)));
const homeScenes = (env) => {
  try {
    const list = JSON.parse(env.HOME_SCENES_JSON || "[]");
    return Array.isArray(list) ? list.filter(s => s && /^[A-Za-z0-9_-]{1,40}$/.test(String(s.id || "")) && /^https:\/\//.test(String(s.url || ""))) : [];
  } catch (_) { return []; }
};
const handleHome = async (request, env, url, origin) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(origin) });
  if (!isValidOrigin(request)) return jsonResponse({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin);
  /* Los mandos no llevan login: solo se sirven si el acceso está limitado a la IP de casa. */
  if (!homeIpList(env).length) return jsonResponse({ configured: false, status: "HOME_LOCK_REQUIRED", devices: [], scenes: [] }, 503, origin);
  const scenes = homeScenes(env);
  if (url.pathname === "/api/home" && request.method === "GET") {
    const publicScenes = scenes.map(s => ({ id: String(s.id), label: String(s.label || s.id).slice(0, 40), group: String(s.group || "Escenas").slice(0, 30) }));
    if (!tuyaConfigured(env)) return jsonResponse({ configured: false, status: "SMARTLIFE_NOT_CONFIGURED", devices: [], scenes: publicScenes }, 200, origin);
    try {
      const data = await tuyaCall(env, "GET", "/v1.0/devices?device_ids=" + tuyaDeviceIds(env).join(","), "");
      if (!data || !data.success) return jsonResponse({ configured: true, status: "SMARTLIFE_ERROR", code: data && data.code || null, devices: [], scenes: publicScenes }, 502, origin);
      const raw = Array.isArray(data.result) ? data.result : (data.result && Array.isArray(data.result.devices) ? data.result.devices : (data.result && Array.isArray(data.result.list) ? data.result.list : []));
      const devices = raw.map(d => ({ id: String(d.id), name: String(d.name || "").slice(0, 60), category: String(d.category || ""), online: d.online === true, status: Array.isArray(d.status) ? d.status.slice(0, 40).map(s => ({ code: String(s.code), value: s.value })) : [] }));
      return jsonResponse({ configured: true, status: "OK", devices, scenes: publicScenes, feed_max: Math.max(1, Number(env.FEED_MAX_PORTIONS) || 2) }, 200, origin);
    } catch (_) {
      return jsonResponse({ configured: true, status: "SMARTLIFE_ERROR", devices: [], scenes: publicScenes }, 502, origin);
    }
  }
  if (url.pathname === "/api/home/command" && request.method === "POST") {
    if (!tuyaConfigured(env)) return jsonResponse({ error: "SMARTLIFE_NOT_CONFIGURED" }, 503, origin);
    let body;
    try { body = await parseJsonBody(request); } catch (_) { return jsonResponse({ error: "INVALID_JSON_BODY" }, 400, origin); }
    const deviceId = String(body.device_id || "");
    const code = String(body.code || "");
    let value = body.value;
    if (tuyaDeviceIds(env).indexOf(deviceId) < 0) return jsonResponse({ error: "DEVICE_NOT_ALLOWED" }, 403, origin);
    if (homeAllowedCodes(env).indexOf(code) < 0) return jsonResponse({ error: "CODE_NOT_ALLOWED" }, 403, origin);
    const kind = typeof value;
    if (!(kind === "boolean" || (kind === "number" && isFinite(value)) || (kind === "string" && /^[A-Za-z0-9_-]{1,24}$/.test(value)))) return jsonResponse({ error: "INVALID_VALUE" }, 400, origin);
    if (code === "manual_feed") {
      const max = Math.max(1, Number(env.FEED_MAX_PORTIONS) || 2);
      if (kind !== "number" || value < 1) return jsonResponse({ error: "INVALID_VALUE" }, 400, origin);
      value = Math.min(Math.round(value), max);
    }
    if (code === "percent_control") {
      if (kind !== "number") return jsonResponse({ error: "INVALID_VALUE" }, 400, origin);
      value = Math.max(0, Math.min(100, Math.round(value)));
    }
    try {
      const data = await tuyaCall(env, "POST", "/v1.0/devices/" + deviceId + "/commands", JSON.stringify({ commands: [{ code, value }] }));
      if (!data || !data.success) return jsonResponse({ error: "SMARTLIFE_ERROR", code: data && data.code || null }, 502, origin);
      return jsonResponse({ ok: true }, 200, origin);
    } catch (_) {
      return jsonResponse({ error: "SMARTLIFE_ERROR" }, 502, origin);
    }
  }
  if (url.pathname === "/api/home/scene" && request.method === "POST") {
    let body;
    try { body = await parseJsonBody(request); } catch (_) { return jsonResponse({ error: "INVALID_JSON_BODY" }, 400, origin); }
    const scene = scenes.find(s => String(s.id) === String(body.id || ""));
    if (!scene) return jsonResponse({ error: "SCENE_NOT_FOUND" }, 404, origin);
    try {
      const upstream = await fetch(String(scene.url), { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!upstream.ok) return jsonResponse({ error: "SCENE_UPSTREAM_ERROR", http_status: upstream.status }, 502, origin);
      return jsonResponse({ ok: true }, 200, origin);
    } catch (_) {
      return jsonResponse({ error: "SCENE_UPSTREAM_ERROR" }, 502, origin);
    }
  }
  return jsonResponse({ error: "METHOD_NOT_ALLOWED" }, 405, origin);
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    /* Diagnóstico: devuelve solo la IP de quien pregunta, para configurar HOME_IPS. */
    if (url.pathname === "/api/whoami") {
      if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(origin) });
      const list = homeIpList(env);
      return jsonResponse({ ip: clientIp(request), lock_enabled: list.length > 0, allowed: list.length ? isHomeIp(clientIp(request), list) : true }, 200, origin);
    }
    /* Si HOME_IPS está definido, todo el panel y sus APIs responden solo a esa conexión. */
    const homeIps = homeIpList(env);
    if (homeIps.length && !isHomeIp(clientIp(request), homeIps)) {
      if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(origin) });
      return jsonResponse({ error: "HOME_NETWORK_ONLY", message: "Panel Casa solo funciona desde el Wi-Fi de casa." }, 403, origin);
    }
    if (url.pathname === "/api/home" || url.pathname.startsWith("/api/home/")) return handleHome(request, env, url, origin);
    if (url.pathname === "/api/hermes") {
      if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(origin) });
      if (!isValidOrigin(request)) return jsonResponse({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin);
      if (request.method !== "GET") return jsonResponse({ error: "METHOD_NOT_ALLOWED" }, 405, origin);
      const key = url.searchParams.get("stop");
      const stop = UPSTREAM[key];
      if (!stop) return jsonResponse({ error: "UNKNOWN_STOP" }, 400, origin);

      if (url.searchParams.get("direct") === "1") {
        try {
          const upstream = await fetch(stop.page, {
            headers: {
              "Accept": "text/html,application/xhtml+xml",
              "Accept-Language": "nl-NL,nl;q=0.9,en;q=0.8",
              "User-Agent": "Mozilla/5.0 (compatible; PanelCasa/1.0)"
            },
            cf: { cacheTtl: 0, cacheEverything: false }
          });
          const body = await upstream.text();
          const marker = body.toLowerCase().indexOf("actuele vertrektijden");
          const diagnostic = marker >= 0
            ? body.slice(Math.max(0, marker - 2500), marker + 18000)
            : "MARKER_NOT_FOUND\\nHTML_LENGTH=" + body.length + "\\n" + body.slice(-12000);
          return response("DIRECT_STATUS=" + upstream.status + "\nCONTENT_TYPE=" + (upstream.headers.get("content-type") || "") + "\n\n" + diagnostic, upstream.ok ? 200 : 502, "text/plain; charset=utf-8", origin);
        } catch (error) {
          return response("DIRECT_FETCH_ERROR: " + String(error), 502, "text/plain; charset=utf-8", origin);
        }
      }

      try {
        const apiUrl = new URL("https://www.hermes.nl/api/travelplanner/stops/departures");
        apiUrl.searchParams.set("stop", JSON.stringify({ stopid: stop.stopid, town: stop.town, name: stop.name }));
        const upstream = await fetch(apiUrl.toString(), {
          headers: {
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "nl-NL,nl;q=0.9,en;q=0.8",
            "Referer": stop.page,
            "User-Agent": "Mozilla/5.0 (compatible; PanelCasa/1.0)"
          },
          cf: { cacheTtl: 0, cacheEverything: false }
        });
        const body = await upstream.text();
        if (upstream.ok) return response(body, 200, "application/json; charset=utf-8", origin);
      } catch (error) {
        // Fall through to the reader fallback.
      }

      try {
        const target = "https://r.jina.ai/http://" + stop.page.replace(/^https?:\/\//, "");
        const upstream = await fetch(target, {
          headers: {
            "Accept": "text/plain",
            "X-Return-Format": "text",
            "User-Agent": "PanelCasa/1.0"
          },
          cf: { cacheTtl: 0, cacheEverything: false }
        });
        const body = await upstream.text();
        if (!upstream.ok) return jsonResponse({ error: "HERMES_UPSTREAM_ERROR", status: upstream.status }, 502, origin);
        return response(body, 200, "text/plain; charset=utf-8", origin);
      } catch (error) {
        return jsonResponse({ error: "HERMES_API_ERROR" }, 502, origin);
      }
    }

    if (url.pathname === "/api/tapo/monthly") {
      if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(origin) });
      if (!isValidOrigin(request)) return jsonResponse({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin);
      if (request.method !== "GET") return jsonResponse({ error: "METHOD_NOT_ALLOWED" }, 405, origin);
      if (!env.TAPO_MONTHLY_PROXY_URL) {
        return jsonResponse({ configured: false, month: url.searchParams.get("month") || new Date().toISOString().slice(0,7), devices: [], total_kwh: null, status: "EXTERNAL_AUTH_REQUIRED" }, 503, origin);
      }
      try {
        const proxyUrl = new URL(env.TAPO_MONTHLY_PROXY_URL);
        if (url.searchParams.get("month")) proxyUrl.searchParams.set("month", url.searchParams.get("month"));
        const upstream = await fetch(proxyUrl.toString(), {
          headers: {
            "Accept": "application/json",
            ...(env.TAPO_MONTHLY_PROXY_TOKEN ? { "Authorization": "Bearer " + env.TAPO_MONTHLY_PROXY_TOKEN } : {})
          },
          cf: { cacheTtl: 300, cacheEverything: false }
        });
        const body = await upstream.text();
        if (!upstream.ok) return jsonResponse({ configured: true, status: "UPSTREAM_ERROR", http_status: upstream.status }, 502, origin);
        try {
          const payload = JSON.parse(body);
          const devices = Array.isArray(payload.devices) ? payload.devices : [];
          const total = devices.reduce((sum, device) => sum + (Number(device.kwh) || 0), 0);
          return jsonResponse({ configured: true, month: payload.month || url.searchParams.get("month") || new Date().toISOString().slice(0,7), devices: devices, total_kwh: total, status: "OK" }, 200, origin);
        } catch (_) {
          return jsonResponse({ configured: true, status: "INVALID_UPSTREAM_RESPONSE" }, 502, origin);
        }
      } catch (_) {
        return jsonResponse({ configured: true, status: "UPSTREAM_ERROR" }, 502, origin);
      }
    }

    if (url.pathname === "/api/tasks" || url.pathname.startsWith("/api/tasks/")) {
      if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(origin) });
      if (!isValidOrigin(request)) return jsonResponse({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin);
      const identity = await validateTasksIdentity(request, env);
      if (!identity.ok) return jsonResponse({ error: identity.code }, identity.status, origin);
      if (!env.DB) return jsonResponse({ error: "TASKS_DATABASE_NOT_CONFIGURED" }, 503, origin);
      const parts = url.pathname.split("/").filter(Boolean);
      const id = parts[2];
      if (parts.length > 3) return jsonResponse({ error: "INVALID_TASK_PATH" }, 404, origin);
      if (id && !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return jsonResponse({ error: "INVALID_TASK_ID" }, 400, origin);
      try {
        if (request.method === "GET" && !id) {
          const result = await env.DB.prepare("SELECT id,title,category,due_date,due_time,priority,recurrence,reminder_at,status,created_at,completed_at,subtasks FROM tasks ORDER BY CASE WHEN status='open' THEN 0 ELSE 1 END, COALESCE(due_date,'9999-12-31'), created_at DESC").all();
          const tasks = (result.results || []).map(t => {
            let subtasks = [];
            try { subtasks = JSON.parse(t.subtasks || "[]"); } catch (_) {}
            return { ...t, subtasks };
          });
          return jsonResponse({ tasks }, 200, origin);
        }
        if (request.method === "POST" && !id) {
          const body = await parseJsonBody(request);
          const title = String(body.title || "").trim().slice(0,160);
          const categories = ["PLANTS","HOUSE","ERRANDS","ADMIN","ARCHIBALD","PERSONAL"];
          const priorities = ["low","normal","high"];
          const recurrences = ["daily","weekly","monthly"];
          if (!title) return jsonResponse({ error: "TITLE_REQUIRED" }, 400, origin);
          if (body.due_date != null && !isValidDate(body.due_date)) return jsonResponse({ error: "INVALID_DUE_DATE" }, 400, origin);
          if (body.due_time != null && body.due_time !== "" && !isValidTime(body.due_time)) return jsonResponse({ error: "INVALID_DUE_TIME" }, 400, origin);
          if (body.category != null && !categories.includes(body.category)) return jsonResponse({ error: "INVALID_CATEGORY" }, 400, origin);
          if (body.priority != null && !priorities.includes(body.priority)) return jsonResponse({ error: "INVALID_PRIORITY" }, 400, origin);
          if (body.recurrence != null && body.recurrence !== "" && !recurrences.includes(body.recurrence)) return jsonResponse({ error: "INVALID_RECURRENCE" }, 400, origin);
          const taskId = crypto.randomUUID();
          const now = new Date().toISOString();
          await env.DB.prepare("INSERT INTO tasks (id,title,category,due_date,due_time,priority,recurrence,status,created_at,updated_at,subtasks) VALUES (?,?,?,?,?,?,?,'open',?,?,?)")
            .bind(taskId,title,categories.includes(body.category)?body.category:"HOUSE",body.due_date || null,body.due_time || null,priorities.includes(body.priority)?body.priority:"normal",recurrences.includes(body.recurrence)?body.recurrence:null,now,now,JSON.stringify([])).run();
          return jsonResponse({ ok: true, id: taskId }, 201, origin);
        }
        if (id && request.method === "PATCH") {
          const body = await parseJsonBody(request);
          const current = await env.DB.prepare("SELECT id,title,category,due_date,due_time,priority,recurrence,reminder_at,status,subtasks FROM tasks WHERE id=?").bind(id).first();
          if (!current) return jsonResponse({ error: "TASK_NOT_FOUND" }, 404, origin);
          const now = new Date().toISOString();
          if (Object.prototype.hasOwnProperty.call(body, "status")) {
            if (!["open","done"].includes(body.status)) return jsonResponse({ error: "INVALID_STATUS" }, 400, origin);
            const completedAt = body.status === "done" ? now : null;
            await env.DB.prepare("UPDATE tasks SET status=?, completed_at=?, updated_at=? WHERE id=?").bind(body.status,completedAt,now,id).run();
            if (body.status === "done" && current.status !== "done" && ["daily","weekly","monthly"].includes(current.recurrence)) {
              const base = current.due_date || now.slice(0,10);
              const d = new Date(base + "T12:00:00Z");
              if (current.recurrence === "daily") d.setUTCDate(d.getUTCDate()+1);
              if (current.recurrence === "weekly") d.setUTCDate(d.getUTCDate()+7);
              if (current.recurrence === "monthly") { const day=d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth()+1); const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate(); d.setUTCDate(Math.min(day,last)); }
              const nextDate = d.toISOString().slice(0,10);
              await env.DB.prepare("INSERT INTO tasks (id,title,category,due_date,due_time,priority,recurrence,status,created_at,updated_at,subtasks) VALUES (?,?,?,?,?,?,?,'open',?,?,?)")
                .bind(crypto.randomUUID(),current.title,current.category,nextDate,current.due_time || null,current.priority,current.recurrence,now,now,current.subtasks || "[]").run();
            }
          }
          if (Object.prototype.hasOwnProperty.call(body, "title")) {
            const title = String(body.title || "").trim().slice(0,160);
            if (!title) return jsonResponse({ error: "TITLE_REQUIRED" }, 400, origin);
            await env.DB.prepare("UPDATE tasks SET title=?, updated_at=? WHERE id=?").bind(title,now,id).run();
          }
          if (Object.prototype.hasOwnProperty.call(body, "category")) {
            const categories = ["PLANTS","HOUSE","ERRANDS","ADMIN","ARCHIBALD","PERSONAL"];
            if (!categories.includes(body.category)) return jsonResponse({ error: "INVALID_CATEGORY" }, 400, origin);
            await env.DB.prepare("UPDATE tasks SET category=?, updated_at=? WHERE id=?").bind(body.category,now,id).run();
          }
          if (Object.prototype.hasOwnProperty.call(body, "priority")) {
            const priorities = ["low","normal","high"];
            if (!priorities.includes(body.priority)) return jsonResponse({ error: "INVALID_PRIORITY" }, 400, origin);
            await env.DB.prepare("UPDATE tasks SET priority=?, updated_at=? WHERE id=?").bind(body.priority,now,id).run();
          }
          if (Object.prototype.hasOwnProperty.call(body, "recurrence")) {
            const recurrences = ["daily","weekly","monthly"];
            if (body.recurrence !== null && !recurrences.includes(body.recurrence)) return jsonResponse({ error: "INVALID_RECURRENCE" }, 400, origin);
            await env.DB.prepare("UPDATE tasks SET recurrence=?, updated_at=? WHERE id=?").bind(body.recurrence || null,now,id).run();
          }
          if (Object.prototype.hasOwnProperty.call(body, "due_date")) {
            if (body.due_date != null && !isValidDate(body.due_date)) return jsonResponse({ error: "INVALID_DUE_DATE" }, 400, origin);
            await env.DB.prepare("UPDATE tasks SET due_date=?, updated_at=? WHERE id=?").bind(body.due_date || null,now,id).run();
          }
          if (Object.prototype.hasOwnProperty.call(body, "due_time")) {
            if (body.due_time != null && body.due_time !== "" && !isValidTime(body.due_time)) return jsonResponse({ error: "INVALID_DUE_TIME" }, 400, origin);
            await env.DB.prepare("UPDATE tasks SET due_time=?, updated_at=? WHERE id=?").bind(body.due_time || null,now,id).run();
          }
          if (Object.prototype.hasOwnProperty.call(body, "subtasks")) {
            const subtasks = Array.isArray(body.subtasks) ? body.subtasks.slice(0,30).map(s => ({ id:String(s.id || crypto.randomUUID()), title:String(s.title || "").trim().slice(0,120), done:!!s.done })).filter(s=>s.title) : [];
            await env.DB.prepare("UPDATE tasks SET subtasks=?, updated_at=? WHERE id=?").bind(JSON.stringify(subtasks),now,id).run();
          }
          return jsonResponse({ ok: true }, 200, origin);
        }
        if (id && request.method === "DELETE") {
          const result = await env.DB.prepare("DELETE FROM tasks WHERE id=?").bind(id).run();
          return jsonResponse({ ok: true, changes: result.meta && result.meta.changes || 0 }, 200, origin);
        }
        return jsonResponse({ error: "METHOD_NOT_ALLOWED" }, 405, origin);
      } catch (error) {
        const code = error && error.message === "BODY_TOO_LARGE" ? "BODY_TOO_LARGE"
          : error && error.message === "INVALID_JSON_BODY" ? "INVALID_JSON_BODY"
          : "TASKS_API_ERROR";
        return jsonResponse({ error: code }, code === "TASKS_API_ERROR" ? 500 : 400, origin);
      }
    }

    return env.ASSETS.fetch(request);
  }
};