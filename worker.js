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
const validateTasksIdentity = async (request, env) => {
  const homeIps = homeIpList(env);
  if (!homeIps.length) return { ok: false, code: "TASKS_HOME_LOCK_REQUIRED", status: 503 };
  if (!isHomeIp(clientIp(request), homeIps)) return { ok: false, code: "HOME_NETWORK_ONLY", status: 403 };
  return { ok: true, email: "home" };
};

/* ===== PANEL CASA: acceso solo desde casa + Mi casa (Smart Life / escenas) ===== */
const clientIp = (request) => String(request.headers.get("CF-Connecting-IP") || "").trim().toLowerCase();
const homeIpList = (env) => String(env.HOME_IPS || "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean);
const expandIpv6 = (ip) => {
  let value = String(ip || "").toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (value.indexOf("::ffff:") === 0 && value.indexOf(".") > -1) return value.slice(7);
  if (value.indexOf(":") < 0) return value;
  const halves = value.split("::");
  if (halves.length > 2) return value;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0) return value;
  return left.concat(Array(missing).fill("0"), right).map(part => part.padStart(4, "0")).join(":");
};
const isHomeIp = (ip, list) => {
  if (!ip) return false;
  const client = expandIpv6(ip);
  return list.some((rule) => {
    if (rule.endsWith("*")) return ip.startsWith(rule.slice(0, -1)) || client.startsWith(expandIpv6(rule.slice(0, -1)));
    const slash = rule.lastIndexOf("/");
    if (slash > 0 && /^\d+$/.test(rule.slice(slash + 1))) {
      const network = expandIpv6(rule.slice(0, slash));
      const bits = Number(rule.slice(slash + 1));
      if (network.indexOf(":") > -1 && client.indexOf(":") > -1) {
        const groups = Math.min(8, Math.floor(bits / 16));
        return client.split(":").slice(0, groups).join(":") === network.split(":").slice(0, groups).join(":");
      }
      if (network.indexOf(".") > -1 && client.indexOf(".") > -1 && bits >= 0 && bits <= 32) {
        const toInt = (v) => v.split(".").reduce((n, p) => ((n << 8) + Number(p)) >>> 0, 0);
        const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
        return (toInt(client) & mask) === (toInt(network) & mask);
      }
      return false;
    }
    const expected = expandIpv6(rule);
    if (client === expected) return true;
    /* IPv6 de casa: cada aparato y cada rotación de privacidad cambia la
       segunda mitad; la red doméstica es el prefijo /64. */
    return client.indexOf(":") > -1 && expected.indexOf(":") > -1 &&
      client.split(":").slice(0, 4).join(":") === expected.split(":").slice(0, 4).join(":");
  });
};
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

/* ===== Tapo (TP-Link cloud, API no oficial) =====
   Secretos en Cloudflare: TAPO_EMAIL + TAPO_PASSWORD. Nunca en el repo ni en chat.
   Solo se sirve con HOME_IPS definido (mismo candado que /api/home). */
const tapoRelayConfigured = (env) => /^https:\/\//.test(String(env.TAPO_RELAY_URL || "").trim()) && String(env.TAPO_RELAY_SECRET || "").trim().length >= 16;
const tapoConfigured = (env) => tapoRelayConfigured(env) || !!(String(env.TAPO_EMAIL || "").trim() && String(env.TAPO_PASSWORD || "").trim());
/* Relay externo Tapo V2: la nube V2 usa CA privada de TP-Link y un Worker
   recibe HTTP 526 al hablar con ella (sin opcion de CA propia ni de saltar
   la verificacion). El relay (carpeta relay/, Node fuera de Cloudflare)
   hace login/lista/passthrough V2; aqui solo se le llama con secreto. */
const tapoRelayCall = async (env, path, body) => {
  const base = String(env.TAPO_RELAY_URL || "").trim().replace(/\/$/, "");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25000);
  try {
    const upstream = await fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + String(env.TAPO_RELAY_SECRET || "").trim() },
      body: JSON.stringify(body || {}), signal: ctl.signal
    });
    const data = await upstream.json().catch(() => null);
    if (!upstream.ok || !data) {
      const err = new Error("TAPO_CLOUD_ERROR");
      err.code = data && data.code != null ? Number(data.code) : null;
      err.route = "relay-v2"; err.server = data && data.server || null;
      err.httpStatus = upstream.status;
      err.upstreamMessage = (data && data.message) || ("relay Tapo HTTP " + upstream.status);
      throw err;
    }
    return data;
  } catch (e) {
    if (e && e.message === "TAPO_CLOUD_ERROR") throw e;
    const err = new Error("TAPO_CLOUD_ERROR");
    err.route = "relay-v2";
    err.upstreamMessage = e && e.name === "AbortError" ? "relay Tapo tardó demasiado (¿despertando?)" : "no se pudo contactar con el relay Tapo";
    throw err;
  } finally { clearTimeout(timer); }
};
let tapoCache = { tokens: {}, v2: null, devices: null, devicesExpires: 0, terminalUUID: null, queue: Promise.resolve() };
/* Serializa Tapo: logins/passthrough en paralelo invalidan tokens entre si. */
const tapoSerial = (fn) => { const run = tapoCache.queue.then(fn, fn); tapoCache.queue = run.then(() => {}, () => {}); return run; };
const tapoBases = (env) => {
  const configured = String(env.TAPO_CLOUD_URL || "").trim();
  const bases = configured ? [configured] : [
    "https://eu-wap.tplinkcloud.com/",
    "https://wap.tplinkcloud.com/",
    "https://use1-wap.tplinkcloud.com/",
    "https://aps1-wap.tplinkcloud.com/"
  ];
  return bases.map(v => v.replace(/\/?$/, "/")).filter((v, i, a) => a.indexOf(v) === i);
};
const TAPO_ERROR_MESSAGES = {
  "-20104": "TP-Link rechazó la petición (parámetro no válido)",
  "-20571": "TP-Link no alcanza el dispositivo por esta ruta de nube; si en la app Tapo funciona sin Wi-Fi, es la ruta/API, no el dispositivo",
  "-20601": "email o contraseña de Tapo incorrectos",
  "-20651": "sesión de Tapo caducada",
  "-20655": "sesión de Tapo caducada",
  "-20675": "cuenta Tapo bloqueada temporalmente o sesión no válida",
  "-20677": "Tapo pide verificación en dos pasos; desactívala o crea una contraseña de app si TP-Link lo permite"
};
const tapoErrorDetail = (e) => {
  const code = e && e.code != null ? Number(e.code) : null;
  return {
    error: e && e.http === 403 ? "DEVICE_NOT_ALLOWED" : "TAPO_CLOUD_ERROR",
    code: isFinite(code) ? code : null,
    stage: e && e.stage ? String(e.stage) : null,
    route: e && e.route ? String(e.route) : null,
    server: e && e.server ? String(e.server) : null,
    http: e && e.httpStatus ? Number(e.httpStatus) : null,
    attempts: e && Array.isArray(e.attempts) ? e.attempts.slice(0, 6) : null,
    message: (code != null && TAPO_ERROR_MESSAGES[String(code)]) ||
      (e && e.upstreamMessage ? String(e.upstreamMessage).slice(0, 160) : null) ||
      (e && e.message === "TAPO_AUTH_FAILED" ? "Tapo no devolvió sesión; revisa email, contraseña y verificación en dos pasos" : null) ||
      (e && e.message === "TAPO_BAD_SERVER" ? "TP-Link devolvió un servidor de dispositivo no válido" : null) ||
      (Number(e && e.httpStatus) === 526 ? "la nube Tapo V2 usa CA privada y Cloudflare la rechaza (526): falta desplegar el relay Tapo (relay/) y poner TAPO_RELAY_URL/TAPO_RELAY_SECRET" : null) ||
      "error de la nube de TP-Link"
  };
};
const tapoFetchJson = async (url, body, stage) => {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const upstream = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "Accept": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
    const data = await upstream.json().catch(() => null);
    const inner = data && data.result && typeof data.result === "object" ? data.result : null;
    const code = data && Number(data.error_code || 0) !== 0 ? Number(data.error_code)
      : (inner && Number(inner.error_code || 0) !== 0 ? Number(inner.error_code) : 0);
    if (!data || code !== 0) {
      const err = new Error("TAPO_CLOUD_ERROR");
      err.code = data ? code : null;
      err.stage = stage || null;
      err.httpStatus = upstream.status;
      err.upstreamMessage = data && (data.msg || data.message || (inner && (inner.msg || inner.message))) || (upstream.status >= 400 ? "HTTP " + upstream.status : null);
      throw err;
    }
    return data;
  } catch (e) {
    if (e && e.message === "TAPO_CLOUD_ERROR") throw e;
    const err = new Error("TAPO_CLOUD_ERROR");
    err.stage = stage || null;
    err.upstreamMessage = e && e.name === "AbortError" ? "TP-Link tardó demasiado en responder" : "no se pudo contactar con la nube de TP-Link";
    throw err;
  } finally { clearTimeout(timer); }
};
const tapoLogin = async (env, base) => {
  if (!tapoCache.terminalUUID) tapoCache.terminalUUID = crypto.randomUUID();
  const data = await tapoFetchJson(base, {
    method: "login",
    params: {
      appType: "Tapo_Android",
      cloudUserName: String(env.TAPO_EMAIL || "").trim(),
      cloudPassword: String(env.TAPO_PASSWORD || "").trim(),
      terminalUUID: tapoCache.terminalUUID
    }
  }, "login");
  const token = data.result && data.result.token;
  if (!token) { const err = new Error("TAPO_AUTH_FAILED"); err.stage = "login"; throw err; }
  tapoCache.tokens[base] = { token, expires: Date.now() + 50 * 60 * 1000 };
  return token;
};
const tapoToken = async (env, base, force) => {
  const b = base || tapoBases(env)[0];
  const hit = tapoCache.tokens[b];
  if (!force && hit && Date.now() < hit.expires) return hit.token;
  return tapoLogin(env, b);
};
/* ===== Tapo V2 cloud (la que usa la app Tapo actual) =====
   Los dispositivos Tapo actuales viven en la nube V2
   (n-wap.i.tplinkcloud.com, regional por cuenta) con peticiones firmadas
   HMAC-SHA1. El passthrough V1 (eu-wap/wap) lista los dispositivos pero
   devuelve -20571 "Device is offline" aunque en la app funcionen sin
   Wi-Fi: esa ruta no alcanza la plataforma IoT nueva. Claves de app
   publicas extraidas del APK de Tapo (identifican la app, no al usuario). */
const TAPO_V2_HOST = "https://n-wap.i.tplinkcloud.com";
const TAPO_V2_ACCESS_KEY = "4d11b6b9d5ea4d19a829adbb9714b057";
const TAPO_V2_SECRET_KEY = "6ed7d97f3e73467f8a5bab90b577ba4c";
const tapoMd5Bytes = (input) => {
  const bytes = new TextEncoder().encode(input);
  const origLen = bytes.length;
  const padded = new Uint8Array((((origLen + 9 + 63) >> 6) << 6));
  padded.set(bytes); padded[origLen] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, (origLen << 3) >>> 0, true);
  dv.setUint32(padded.length - 4, Math.floor(origLen / 536870912), true);
  const S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  const K = [];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const rotl = (x, c) => ((x << c) | (x >>> (32 - c))) >>> 0;
  for (let off = 0; off < padded.length; off += 64) {
    const M = [];
    for (let i = 0; i < 16; i++) M[i] = dv.getUint32(off + i * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + rotl(F, S[i])) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, a0, true); odv.setUint32(4, b0, true); odv.setUint32(8, c0, true); odv.setUint32(12, d0, true);
  return out;
};
const tapoB64 = (bytes) => btoa(String.fromCharCode.apply(null, Array.from(bytes)));
const tapoHex = (bytes) => Array.from(bytes).map(b => b.toString(16).padStart(2, "0")).join("");
const tapoV2SignedHeaders = async (bodyJson, path) => {
  const contentMd5 = tapoB64(tapoMd5Bytes(bodyJson));
  const nonce = crypto.randomUUID();
  const ts = "9999999999";
  const sigString = contentMd5 + "\n" + ts + "\n" + nonce + "\n" + path;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(TAPO_V2_SECRET_KEY), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(sigString));
  return {
    "Content-Type": "application/json;charset=UTF-8",
    "Accept": "application/json",
    "User-Agent": "Dalvik/2.1.0 (Linux; U; Android 14; Pixel Build/UP1A)",
    "Content-MD5": contentMd5,
    "X-Authorization": "Timestamp=" + ts + ", Nonce=" + nonce + ", AccessKey=" + TAPO_V2_ACCESS_KEY + ", Signature=" + tapoHex(new Uint8Array(sig))
  };
};
const tapoV2Query = (env, token) => {
  if (!tapoCache.terminalUUID) tapoCache.terminalUUID = crypto.randomUUID();
  const q = new URLSearchParams({
    appName: "TP-Link_Tapo_Android", appVer: "3.4.451", netType: "wifi",
    termID: tapoCache.terminalUUID, ospf: "Android 14", brand: "TPLINK",
    locale: "en_US", model: "Pixel", termName: "Pixel", termMeta: "Pixel"
  });
  if (token) q.set("token", token);
  return q.toString();
};
const tapoV2Fetch = async (env, base, path, body, token, stage) => {
  const bodyJson = JSON.stringify(body);
  const headers = await tapoV2SignedHeaders(bodyJson, path);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  let host = null;
  try { host = new URL(base).hostname; } catch (_) {}
  try {
    const upstream = await fetch(base.replace(/\/?$/, "") + path + "?" + tapoV2Query(env, token),
      { method: "POST", headers, body: bodyJson, signal: ctl.signal });
    const data = await upstream.json().catch(() => null);
    const inner = data && data.result && typeof data.result === "object" ? data.result : null;
    const code = data && Number(data.error_code || 0) !== 0 ? Number(data.error_code)
      : (inner && Number(inner.error_code || 0) !== 0 ? Number(inner.error_code) : 0);
    if (!data || code !== 0) {
      const err = new Error("TAPO_CLOUD_ERROR");
      err.code = data ? code : null; err.stage = stage || null; err.route = "tapo-v2"; err.server = host; err.httpStatus = upstream.status;
      err.upstreamMessage = data && (data.msg || data.message || (inner && (inner.msg || inner.message))) || ("HTTP " + upstream.status);
      throw err;
    }
    return data;
  } catch (e) {
    if (e && e.message === "TAPO_CLOUD_ERROR") throw e;
    const err = new Error("TAPO_CLOUD_ERROR");
    err.stage = stage || null; err.route = "tapo-v2"; err.server = host;
    err.upstreamMessage = e && e.name === "AbortError" ? "TP-Link V2 tardó demasiado" : "no se pudo contactar con la nube Tapo V2 (" + host + ")";
    throw err;
  } finally { clearTimeout(timer); }
};
const tapoV2ValidBase = (value, fallback) => {
  try {
    const u = new URL(String(value || ""));
    if (u.protocol === "https:" && /(^|\.)tplinkcloud\.com$/i.test(u.hostname)) return u.origin;
  } catch (_) {}
  return fallback;
};
/* Los hosts V2 n-*.i.tplinkcloud.com usan CA privada de TP-Link: desde un
   Worker el TLS falla (Cloudflare HTTP 526). Su equivalente publico V1 es
   el mismo regional sin "n-" ni ".i" (n-euw1-wap.i -> euw1-wap). */
const tapoPublicHost = (host) => String(host || "").toLowerCase()
  .replace(/^n-/, "").replace(/\.i\.tplinkcloud\.com$/, ".tplinkcloud.com");
const tapoV2CandidateBases = (device, regional) => {
  const out = [];
  const add = (v) => { const b = tapoV2ValidBase(v, null); if (b && out.indexOf(b) < 0) out.push(b); };
  add(device && device.appServerUrl);
  try { add("https://" + tapoPublicHost(new URL(String(device.appServerUrl || "")).hostname)); } catch (_) {}
  add(regional);
  try { add("https://" + tapoPublicHost(new URL(String(regional || "")).hostname)); } catch (_) {}
  add(TAPO_V2_HOST);
  return out;
};
const tapoRetryableRouteError = (e) => Number(e && e.code) === -20571 ||
  [404, 405, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526].indexOf(Number(e && e.httpStatus)) > -1 ||
  (!e || e.code == null) && /no se pudo contactar|tardó demasiado|HTTP 5\d\d/i.test(String(e && e.upstreamMessage || ""));
const tapoV2Session = async (env, force) => {
  if (!force && tapoCache.v2 && Date.now() < tapoCache.v2.expires) return tapoCache.v2;
  if (!tapoCache.terminalUUID) tapoCache.terminalUUID = crypto.randomUUID();
  const email = String(env.TAPO_EMAIL || "").trim();
  let regional = TAPO_V2_HOST;
  try {
    const status = await tapoV2Fetch(env, TAPO_V2_HOST, "/api/v2/account/getAccountStatusAndUrl",
      { appType: "TP-Link_Tapo_Android", cloudUserName: email }, null, "account_status");
    regional = tapoV2ValidBase(status.result && status.result.appServerUrl, TAPO_V2_HOST);
  } catch (e) {
    if ([-20601, -20675, -20677].indexOf(Number(e.code)) > -1) throw e;
  }
  const data = await tapoV2Fetch(env, regional, "/api/v2/account/login", {
    appType: "TP-Link_Tapo_Android", appVersion: "3.4.451",
    cloudPassword: String(env.TAPO_PASSWORD || "").trim(), cloudUserName: email,
    platform: "Android", refreshTokenNeeded: true, supportBindAccount: false,
    terminalUUID: tapoCache.terminalUUID, terminalName: "Pixel", terminalMeta: "Pixel"
  }, null, "login");
  const token = data.result && data.result.token;
  if (!token) { const err = new Error("TAPO_AUTH_FAILED"); err.stage = "login"; err.route = "tapo-v2"; throw err; }
  tapoCache.v2 = { token, regional, expires: Date.now() + 50 * 60 * 1000 };
  return tapoCache.v2;
};
const tapoV2List = async (env) => {
  const call = async () => {
    const s = await tapoV2Session(env);
    const data = await tapoV2Fetch(env, s.regional, "/", { method: "getDeviceList" }, s.token, "device_list");
    const all = data.result && Array.isArray(data.result.deviceList) ? data.result.deviceList : [];
    return all.map(d => Object.assign({}, d, { _route: "tapo-v2", _regional: s.regional }));
  };
  try { return await call(); } catch (e) {
    if ([-20651, -20655].indexOf(Number(e.code)) < 0) throw e;
    tapoCache.v2 = null;
    return call();
  }
};
const tapoV2PassthroughOnce = async (env, device, request) => {
  const s = await tapoV2Session(env);
  /* appServerUrl exacto primero; si su TLS da 526 (CA privada V2), probar
     el host publico equivalente y el regional antes de rendirse. */
  const attempts = [];
  let data = null, base = null, lastError = null;
  for (const candidate of tapoV2CandidateBases(device, s.regional)) {
    try {
      data = await tapoV2Fetch(env, candidate, "/api/v2/common/passthrough",
        { deviceId: device.deviceId, requestData: JSON.stringify(request) }, s.token, "passthrough");
      base = candidate;
      break;
    } catch (e) {
      lastError = e;
      attempts.push({ route: "tapo-v2", server: e.server || null, http: e.httpStatus || null, code: e.code != null ? Number(e.code) : null });
      if (!tapoRetryableRouteError(e)) { e.attempts = attempts; throw e; }
    }
  }
  if (!data) { if (lastError) lastError.attempts = attempts; throw lastError || new Error("TAPO_CLOUD_ERROR"); }
  let inner = data.result && data.result.responseData;
  if (typeof inner === "string") { try { inner = JSON.parse(inner); } catch (_) { inner = null; } }
  if (!inner || Number(inner.error_code || 0) !== 0) {
    const err = new Error("TAPO_DEVICE_ERROR");
    err.code = inner && inner.error_code; err.stage = "passthrough"; err.route = "tapo-v2";
    try { err.server = new URL(base).hostname; } catch (_) {}
    err.upstreamMessage = inner && (inner.msg || inner.message) || null;
    throw err;
  }
  return inner.result || inner;
};
const tapoDecodeAlias = (value) => {
  const raw = String(value || "").trim();
  /* Alias Tapo viene en base64; un nombre en claro no debe decodificarse a basura. */
  if (/^[A-Za-z0-9+/=_-]+$/.test(raw) && raw.length % 4 === 0) {
    try {
      const decoded = decodeURIComponent(escape(atob(raw.replace(/-/g, "+").replace(/_/g, "/"))));
      if (decoded && !/[\u0000-\u001f\ufffd]/.test(decoded) && btoa(unescape(encodeURIComponent(decoded))).replace(/=+$/, "") === raw.replace(/=+$/, "")) return decoded.slice(0, 60);
    } catch (_) {}
  }
  return raw.slice(0, 60);
};
const tapoIsPlug = (d) => {
  const type = String(d.deviceType || "").toUpperCase();
  const model = String(d.deviceModel || d.model || "").toUpperCase();
  const name = String(d.deviceName || "").toUpperCase();
  /* Enchufes y bombillas Tapo: ambos aceptan set_device_info/device_on. */
  return /(PLUG|BULB|LIGHT)/.test(type) || /^P1(00|05|10|15|25)/.test(model) ||
    /^L(510|520|530|535|610|615|630)/.test(model) ||
    (type.indexOf("TAPO") > -1 && /(PLUG|BULB|P110|P100|L510|L530)/.test(name + " " + model));
};
const tapoListFromBase = async (env, base) => {
  await tapoToken(env, base);
  const call = async () => tapoFetchJson(
    base + "?token=" + encodeURIComponent(tapoCache.tokens[base].token),
    { method: "getDeviceList" }, "device_list");
  let data;
  try { data = await call(); } catch (e) {
    if ([-20651, -20655, -20675].indexOf(Number(e.code)) < 0) throw e;
    delete tapoCache.tokens[base];
    await tapoToken(env, base, true);
    data = await call();
  }
  const all = data.result && Array.isArray(data.result.deviceList) ? data.result.deviceList : [];
  return { all, plugs: all.filter(d => d && tapoIsPlug(d)).slice(0, 12).map(d => Object.assign({}, d, { _route: "v1" })) };
};
const tapoListRaw = async (env) => {
  if (tapoCache.devices && Date.now() < tapoCache.devicesExpires) return tapoCache.devices;
  if (tapoRelayConfigured(env)) {
    const data = await tapoRelayCall(env, "/devices", {});
    const plugs = (Array.isArray(data.devices) ? data.devices : []).filter(d => d && tapoIsPlug(d)).slice(0, 12);
    if (plugs.length) { tapoCache.devices = plugs; tapoCache.devicesExpires = Date.now() + 60 * 1000; }
    return plugs;
  }
  /* Ruta principal: nube Tapo V2 (la de la app). Si falla por red/TLS o
     lista vacia, se cae a la V1; credenciales/MFA/bloqueo no se reintentan. */
  let v2Error = null;
  try {
    const all = await tapoV2List(env);
    const plugs = all.filter(d => d && tapoIsPlug(d)).slice(0, 12);
    if (plugs.length) {
      tapoCache.devices = plugs;
      tapoCache.devicesExpires = Date.now() + 60 * 1000;
      return plugs;
    }
  } catch (e) {
    if ([-20601, -20675, -20677].indexOf(Number(e.code)) > -1) throw e;
    v2Error = e;
  }
  let lastError = v2Error;
  let emptyResult = null;
  for (const base of tapoBases(env)) {
    try {
      const result = await tapoListFromBase(env, base);
      if (result.plugs.length) {
        tapoCache.devices = result.plugs;
        tapoCache.devicesExpires = Date.now() + 60 * 1000;
        return result.plugs;
      }
      if (!emptyResult) emptyResult = result;
    } catch (e) {
      lastError = e;
      /* No probar regiones con credenciales rechazadas, MFA o cuenta
         bloqueada: repetir el login puede bloquear la cuenta. */
      if ([-20601, -20675, -20677].indexOf(Number(e.code)) > -1) throw e;
    }
  }
  if (emptyResult) {
    const err = new Error("TAPO_NO_PLUGS");
    err.stage = "device_list";
    err.upstreamMessage = emptyResult.all.length
      ? "Tapo responde, pero no devuelve enchufes P110 en esta cuenta (" + emptyResult.all.length + " dispositivos de otro tipo)"
      : "Tapo responde, pero la lista de dispositivos está vacía en todas las regiones; revisa que el email sea el de la app Tapo";
    throw err;
  }
  throw lastError || new Error("TAPO_CLOUD_ERROR");
};
const tapoPassthroughOnce = async (env, device, request) => {
  const server = new URL(String(device.appServerUrl || tapoBases(env)[0]));
  if (server.protocol !== "https:" || !/(^|\.)tplinkcloud\.com$/i.test(server.hostname)) throw new Error("TAPO_BAD_SERVER");
  server.hostname = tapoPublicHost(server.hostname);
  /* El token es de la region donde se hizo login: si el enchufe vive en
     otro servidor, login ahi (una vez, cacheado) en vez de reintentar. */
  const serverBase = server.origin + "/";
  const token = await tapoToken(env, serverBase);
  const data = await tapoFetchJson(server.toString() + (server.search ? "&" : "?") + "token=" + encodeURIComponent(token),
    { method: "passthrough", params: { deviceId: device.deviceId, requestData: JSON.stringify(request) } }, "passthrough");
  let inner = data.result && data.result.responseData;
  if (typeof inner === "string") { try { inner = JSON.parse(inner); } catch (_) { inner = null; } }
  if (!inner || Number(inner.error_code || 0) !== 0) {
    const err = new Error("TAPO_DEVICE_ERROR");
    err.code = inner && inner.error_code;
    err.stage = "passthrough";
    err.upstreamMessage = inner && (inner.msg || inner.message) || null;
    throw err;
  }
  return inner.result || inner;
};
const tapoPassthroughV1 = async (env, device, request) => {
  try { return await tapoPassthroughOnce(env, device, request); } catch (e) {
    e.route = e.route || "v1";
    try { e.server = e.server || new URL(String(device.appServerUrl || "")).hostname; } catch (_) {}
    if ([-20651, -20655].indexOf(Number(e.code)) < 0) throw e;
    tapoCache.tokens = {};
    return tapoPassthroughOnce(env, device, request);
  }
};
const tapoPassthrough = async (env, device, request) => {
  if (tapoRelayConfigured(env)) {
    const data = await tapoRelayCall(env, "/passthrough",
      { deviceId: device.deviceId, appServerUrl: device.appServerUrl || device._regional || null, request });
    return data.result;
  }
  /* Primero la ruta de la lista (V2 si vino de ahi); si esa ruta dice
     -20571, probar la otra nube antes de darlo por offline: el mismo
     dispositivo puede estar registrado en ambas con distinto alcance. */
  const v2First = device._route !== "v1";
  const attempts = v2First
    ? [() => tapoV2PassthroughOnce(env, device, request), () => tapoPassthroughV1(env, device, request)]
    : [() => tapoPassthroughV1(env, device, request), () => tapoV2PassthroughOnce(env, device, request)];
  let lastError = null;
  for (const attempt of attempts) {
    try { return await attempt(); } catch (e) {
      lastError = e;
      if ([-20651, -20655].indexOf(Number(e.code)) > -1 && e.route === "tapo-v2") {
        tapoCache.v2 = null;
        try { return await tapoV2PassthroughOnce(env, device, request); } catch (e2) { lastError = e2; }
      }
      if (!tapoRetryableRouteError(e)) throw lastError;
    }
  }
  throw lastError;
};
const tapoDevicesPublic = (env) => tapoSerial(async () => {
  const raw = await tapoListRaw(env);
  const out = [];
  for (const d of raw) {
    const model = String(d.deviceModel || d.model || "Tapo").slice(0, 20);
    const cloudOnline = Number(d.status) === 1;
    let serverHost = null;
    try { serverHost = new URL(String(d.appServerUrl || "")).hostname; } catch (_) {}
    const item = { id: String(d.deviceId), source: "tapo", name: tapoDecodeAlias(d.alias) || ("Tapo " + model), category: "tapo " + model.toLowerCase(), model, device_type: String(d.deviceType || "").slice(0, 40), cloud_status: d.status == null ? null : Number(d.status), server: serverHost, route: d._route || null, access_platform: d.accessPlatform ? String(d.accessPlatform).slice(0, 20) : null, online: cloudOnline, cloud_online: cloudOnline, status: [], energy: null, error: null };
    let infoError = null;
    const info = await tapoPassthrough(env, d, { method: "get_device_info" }).catch((e) => { infoError = e; return null; });
    if (info && typeof info.device_on === "boolean") {
      item.online = true;
      item.status.push({ code: "switch", value: info.device_on });
    } else if (infoError) {
      item.online = false;
      item.error = tapoErrorDetail(infoError);
    }
    out.push(item);
  }
  return out;
});
const tapoCommand = (env, deviceId, on) => tapoSerial(async () => {
  const raw = await tapoListRaw(env);
  const device = raw.find(d => String(d.deviceId) === deviceId);
  if (!device) { const err = new Error("DEVICE_NOT_ALLOWED"); err.http = 403; err.stage = "command"; throw err; }
  try {
    await tapoPassthrough(env, device, { method: "set_device_info", params: { device_on: !!on } });
  } catch (e) {
    if ([-20571, -20601, -20675, -20677].indexOf(Number(e.code)) > -1) throw e;
    /* Algunos firmwares/Kasa solo aceptan el payload clásico. */
    await tapoPassthrough(env, device, { system: { set_relay_state: { state: on ? 1 : 0 } } });
  }
  tapoCache.devicesExpires = 0;
});
const handleTapo = async (request, env, url, origin) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(origin) });
  if (!isValidOrigin(request)) return jsonResponse({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin);
  if (!homeIpList(env).length) return jsonResponse({ configured: false, status: "HOME_LOCK_REQUIRED", devices: [] }, 503, origin);
  if (!tapoConfigured(env)) return jsonResponse({ configured: false, status: "TAPO_NOT_CONFIGURED", devices: [] }, 503, origin);
  try {
    if (url.pathname === "/api/tapo/devices" && request.method === "GET") {
      return jsonResponse({ configured: true, status: "OK", devices: await tapoDevicesPublic(env) }, 200, origin);
    }
    if (url.pathname === "/api/tapo/command" && request.method === "POST") {
      let body;
      try { body = await parseJsonBody(request); } catch (_) { return jsonResponse({ error: "INVALID_JSON_BODY" }, 400, origin); }
      if (typeof body.on !== "boolean" || !/^[A-Za-z0-9_-]{6,80}$/.test(String(body.device_id || ""))) return jsonResponse({ error: "INVALID_VALUE" }, 400, origin);
      await tapoCommand(env, String(body.device_id), body.on);
      return jsonResponse({ ok: true }, 200, origin);
    }
    return jsonResponse({ error: "METHOD_NOT_ALLOWED" }, 405, origin);
  } catch (e) {
    return jsonResponse({ configured: true, status: "TAPO_ERROR", devices: [], ...tapoErrorDetail(e) }, e.http || 502, origin);
  }
};

const deviceNames = async (env) => {
  if (!env.DB) return {};
  try {
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS device_names (device_id TEXT PRIMARY KEY, name TEXT NOT NULL, updated_at TEXT NOT NULL)").run();
    const rows = await env.DB.prepare("SELECT device_id,name FROM device_names").all();
    const out = {}; for (const r of (rows.results || [])) out[r.device_id] = r.name; return out;
  } catch (_) { return {}; }
};
const handleHome = async (request, env, url, origin) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(origin) });
  if (!isValidOrigin(request)) return jsonResponse({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin);
  /* Los mandos no llevan login: solo se sirven si el acceso está limitado a la IP de casa. */
  if (!homeIpList(env).length) return jsonResponse({ configured: false, status: "HOME_LOCK_REQUIRED", devices: [], scenes: [] }, 503, origin);
  const scenes = homeScenes(env);
  if (url.pathname === "/api/home" && request.method === "GET") {
    const publicScenes = scenes.map(s => ({ id: String(s.id), label: String(s.label || s.id).slice(0, 40), group: String(s.group || "Escenas").slice(0, 30) }));
    let devices = [], tuyaError = false, tapoError = false, tapoErrorInfo = null, tapoCount = 0;
    if (tuyaConfigured(env)) {
      try {
        const data = await tuyaCall(env, "GET", "/v1.0/devices?device_ids=" + tuyaDeviceIds(env).join(","), "");
        if (!data || !data.success) tuyaError = true;
        else {
          const raw = Array.isArray(data.result) ? data.result : (data.result && Array.isArray(data.result.devices) ? data.result.devices : (data.result && Array.isArray(data.result.list) ? data.result.list : []));
          devices = devices.concat(raw.map(d => ({ id: String(d.id), source: "tuya", name: String(d.name || "").slice(0, 60), category: String(d.category || ""), online: d.online === true, status: Array.isArray(d.status) ? d.status.slice(0, 40).map(s => ({ code: String(s.code), value: s.value })) : [] })));
        }
      } catch (_) { tuyaError = true; }
    }
    if (tapoConfigured(env)) {
      try { const tapoDevices = await tapoDevicesPublic(env); tapoCount = tapoDevices.length; devices = devices.concat(tapoDevices); }
      catch (e) { tapoError = true; tapoErrorInfo = tapoErrorDetail(e); }
    }
    const anyConfigured = tuyaConfigured(env) || tapoConfigured(env);
    return jsonResponse({ configured: anyConfigured, status: anyConfigured ? "OK" : "NOT_CONFIGURED", tuya_configured: tuyaConfigured(env), tapo_configured: tapoConfigured(env), tuya_error: tuyaError, tapo_error: tapoError, tapo_error_detail: tapoErrorInfo, tapo_count: tapoCount, devices, device_names: await deviceNames(env), scenes: publicScenes, feed_max: Math.max(1, Number(env.FEED_MAX_PORTIONS) || 2) }, 200, origin);
  }
  if (url.pathname === "/api/home/name" && request.method === "POST") {
    let body;
    try { body = await parseJsonBody(request); } catch (_) { return jsonResponse({ error: "INVALID_JSON_BODY" }, 400, origin); }
    const deviceId = String(body.device_id || ""), name = String(body.name || "").trim().slice(0, 40);
    if (!/^[A-Za-z0-9_-]{6,80}$/.test(deviceId) || !name) return jsonResponse({ error: "INVALID_VALUE" }, 400, origin);
    if (!env.DB) return jsonResponse({ error: "DATABASE_NOT_CONFIGURED" }, 503, origin);
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS device_names (device_id TEXT PRIMARY KEY, name TEXT NOT NULL, updated_at TEXT NOT NULL)").run();
    await env.DB.prepare("INSERT OR REPLACE INTO device_names VALUES (?,?,?)").bind(deviceId, name, new Date().toISOString()).run();
    return jsonResponse({ ok: true, device_id: deviceId, name }, 200, origin);
  }
  if (url.pathname === "/api/home/command" && request.method === "POST") {
    let body;
    try { body = await parseJsonBody(request); } catch (_) { return jsonResponse({ error: "INVALID_JSON_BODY" }, 400, origin); }
    const deviceId = String(body.device_id || "");
    if (body.source === "tapo" || (tapoConfigured(env) && tuyaDeviceIds(env).indexOf(deviceId) < 0)) {
      if (!tapoConfigured(env)) return jsonResponse({ error: "TAPO_NOT_CONFIGURED" }, 503, origin);
      if (String(body.code || "") !== "switch" || typeof body.value !== "boolean") return jsonResponse({ error: "INVALID_VALUE" }, 400, origin);
      try { await tapoCommand(env, deviceId, body.value); return jsonResponse({ ok: true }, 200, origin); }
      catch (e) { return jsonResponse(tapoErrorDetail(e), e.http || 502, origin); }
    }
    if (!tuyaConfigured(env)) return jsonResponse({ error: "SMARTLIFE_NOT_CONFIGURED" }, 503, origin);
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


/* PWA icons (beige/black/gold house). Served by the Worker because the
   GitHub connector push is text-only; PNGs travel as base64. */
const PWA_ICONS = {
  "/icons/apple-touch-icon.png": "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",
  "/icons/icon-192.png": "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",
  "/icons/icon-512.png": "iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAMAAADDpiTIAAAAkFBMVEX28Obr6OLs5t7q5t/p5Nzq49rp49vp49rp49no49np4tno4tnp4tjo4tjn4tnn4Nbl39fh2MvcyKzXvZrOsIjQq3nOq3vOqnrOqnnMqnvOqXnNqXnNqXjNqXe1qZfNqHfMqHjMpnTLpHDDpHh6d3MsMjkeJS4bIywZISsYISoZICoYICoYICkXICoVHScJEx+JtaPdAAAk0klEQVR42u2dC3OiyhKAx8CNT9YYjVpKomQ1cja7+v//3Z2eASWJD2aYR4M9Vbfqnko2Iv1N99cNImvTuuvF6BQQALQIAFoEAC0CgBYBQIsAoEUA0CIAaBEAtAgAWgQALQKAFgFAiwCgRQDQIgBoEQC0CABaBAAtAoAWAUCLAKBFANAiAGgRALQIAFoEAC0CgBYBQIsAoEUA0CIAcK1BxNcgaofnlvhhFPUIgKatHkRdxLglVzg8t7IfBvCLbY7JgABoQOQh8AHEVcT4Wa7xbHpmZT8cRfwXBSoShAEBUM/Qt2Xkh8NoBHEVMX6XK1mdW9kPV/z3ZmP4JxkIojoMCID6xH4gQh8OeyMZeBFaEeOZXMuzK/thDL+YwD/JQJDVQWQDAgC95LUh9mLTj5ci8jya8THoWYxn5xJA/IWO7LcSwcFUYBACBYOGSWKDABgMQPLaEHux6RMZ00I0j1n+/ZwCrIr1IS4gI/+dyAaQCwKeCnoEAMbgg+SNpzHs+vgY+TzuRc97PtMDSFPIDXGVkVD8Own8EZDEdoMgaAAAPZ72ZfBB8pIsZqedm8W92Om1zo0BgkKPKGgAEo6ZRGIAfzGejiUEj01oEOoOQG/wGPCQyeCD5Ik4xXnos8AfY57NegaXpgXHKVEgSTi5RFL444mEoMN/pR0RAP6WMD6u+uNlIfgQ+1Ue+izwg0hV4HsZCcdugqeDQnoBCFb8NbgY8r/eIwD8RL/1GI3Gk9V78noKS1amh4b69+M8ISwIRv5q7+/LMXghLwY9AsBt5ufR54l/PH1955tyuYyPiTkTdbOjG4nBscUQECxjnm5eEw7ceNTjDPQ6BIDDug/RX4qUDIHgaf81UzOLrXo+ZJDGAa8dL8VrrybjUSeopw/UDoBOj1sfz/wzSPwQfNj6sAuz5syymIsxo4BAZJ9Vln1ACMAH2j0CwHbqDzqi7kP0xamHrQ912GFnLqYO4B+QCPIDScAHwtqVAlazzc9TP2/KVnEWfUi+0aMPExflYCgLkUhFS+4DM340Qb3SAKvV5ofUL+r+Mo9+r+Wv9vYgEYQFBmavshTwNEAAmM66vWzzv/KiuzxF33cDFrVPDMgjS2QaqEtjWA8ABmErkJs/22c4ov+NAZmbljINtIJejwAwU/p5+Pn5TWCLLWdLWWlxDV8yBsBOZjJBTZ9HQS0QQA8AjHz4qX1PlqLhf0+ka6PLsJHoT74cKEcAvwwgB6AnS/+XjYW12xYTimKqSqQMEABVwi9L/yyOj6W1g/iM9r7IylIeMW4EGPbww37iPX9t5PrYrizznIUbAYY9/FlFrVF7nQ0sioeOGAGsAESn8OfbqD4DNrCBQvISh4/16HECwEtpHv5jIa3XiL2oLwKBdgtnU4gRgB40frEoojVR6esNjEBgAnOBDgFQ4sR1AjhvcR7+oE6T9bMjDIGAeCthRADcLJ88dRbPWU0mqhfezUAikNMctcIeAXDV/UKQp2LWrPvd94NiPeM2E3R6BMDlnNkaSvdD7U36RsvfFYc6IgAuZP9W+3kqOz/UnZNuTyvyGi9rqOoAHgB6PPtP3lei84vRT1A1msIJmI18c0G7QwD8cP8o2ySJ2CQN+yR2T6Q3YYMx1AE0/QASACBJTrMyOcFWJs0JjrRBqANoChzDsf1Bk1aZKDfE/S7Z4PFt4qCcodj+7ecFuq1hP9G1MHSE/gHo8O0/eV+iK462VYfLIIYk4B2AXtjllTE7I5j02GqzIy9z8STQ79w5ALAjTqcjvIOHNHZ6rRz5JOEZr3fPAERtqImIEqIz5xVJYBYn48hzzfMKQBSEmRVjUSKH2iuSwDKZ8TfeuVMA+rAR5sv72v7fksAyWTx3fZYBfwBA+gcfvrvt/zUJ8LfvtQwwfyeAp394xALfAne2/YtJYA4u6LMM+AKg/+Xd99r3uIp7wFsZ8ANA75T+vWuw5ybodBp69wNAL0SAPor1JRH27wWAXhiN/Rc/ZGVgtRoFPq6CMC/Uz5Llvaf/H2UgTsahh2zoHAAo/6vVktL/jzIw9yICrgGQ5X+JYASGrQxk5yRqNgAQf6B9Sun/WxlYwQ2Dq8S5CjLH8ef6J9uekNL/1zIgRMC9CjoFIMr0b0Xl/2cZGE28qCBzG39x7Q8SHZX/HwQE40wFnRLgEIB+Fn8fqlMHAjI9nrklwBkAefs38zf1RL78nCFXAOTt35T070aOnLnNkcxd/KHCkf7ftKQkawejJgEg4j8j/S/dDLgjgDmNP+l/qWbAJQHMcfxJ/0s0Ay5PFqP4Y2sG3J4uRvG/bwIYxf++CWAU//smgFH875sARvG/bwKsAtCh+KMnwG4GoPibIMDq56ZsAhAFFH/0BFgEAK5sUPwrEzBLJjafIsFsxn8Vo49/v9/HT4DNK6jWAMju/8Ed/+7Tw0M4xE3AXN4j1KkZAP1QxH+xwBz/fp+9bVrsCTUBiSCg260XAL0wmq3g/p9nxPF/euhvPg7bN9QE2D6PdgDo2Ce3+ho+PGwO6cdh/8aGaEXAeia1lAFE7ZrbrF3V49962hw+0n+7PSfgf2jzlHCpOLbWDFoBQA4A5gni+/+6T+ztY7/75Gv377B5CNGWAd5NLRb2xgHMErQwAJjhvf8b9G8v4//5me4OmFUwaj2/T+U4oFMLAHjZygYAIdbSCvqX5vHnC7cKdruiGUysCJV5ADpSXEFbsMZf6l/6eVo7zCqYKbWdVsBCBrB4tCb1789ncaFWwd5xT5nXAOMAREHWAGBtAAv694UAzCoomkE7rYBpAOQVINEA4GwAv+hfcaFWwb5oBbgIhsgzQBSMEvEIZKwNwHf9Ky7MKgitwAwma6ZTgOkMEMInm3ixQtoA/NS/z5qoIG8FYLZq/NoaM5wAxPVLtAJ4Tv9qooLQXCXLODatAUYBOAoATgG8oH81UUEugjY0gBnd/0cBwCiAF/WvJipoRwOMZgDUAnBN/+qhglY0wCAAXdQCcF3/aqGCBQ3oIwSgH2AWgFv6VwsVPGpAu4sPAI7ndIVVAEroXy1UMNcAg0nWGACyQOEUgFL6VwsVNH+WGV42netfDVSwkGdxAcAFIF5wATBZndzrXw1UEEwLTvQ46KICoNueQGqKTfqpB/2rgQryXgvOtLFOwAwAeAuAov7VQAVFEYhXU0NFgBnKS0gLgLL+4VfBUxHoowGgK24CQVgAdPQPvQqaLQLMEJNzjAVAT//Qq6AoAqbyLcN2QAj0D7sKyiJgaMMxE8cDKSnGVgAq6B92FcyKgJEzznDxiET/sKtgOISc+25iGGCiBMAIYDXF9TH7qvqHWwVl2z3nHtjxDoA8loWJY0Glf9hV0NSuY2aykbnRJBr9Q62CMHmJjdTdqgBIH+EohnjOjiH9Q62CMvEaMG9WmUR0BmhM/3CrYO6BkVcARAKAEUAz9Q+xCnbk1qs8D2QojgKt/iFWQUN7rxoAoaE85E//0l1dVdBQ9a0EgDET8aZ/u71KtsClgmb8m1VOAIgMUFX/0vSw3R5U/gEqFRTXYKqeflY5AeBpAVX1b/d52IiUoVAyMKlgfv4r3RpSAQBzwwg/+ieeEPgQMS4NCiaASQVFBl5WG8JVAgBuA0GTABT1b5eKvdzn/+7X5u/ho44qeBrD9z0AID8JhCUBqOrfbp9uHmUuj7g5bA+7tIYqeJzD+wEA0QxIUf+4/X28sV/5pZQnxouHwr9Go4Kd7P7ACimAVUkA82qv7U3/hP21nk6V86mt5oJoVDCbBo29AJC9NIICoKh/0v6evmUQJRfEooLVtyFrQAJQ07+j/X2HSMkFsahgv2oKYL5e2Jf+Fezvm1KruSASFay8EVndE4Ca/n2zv28moeSCSFTwuBO7TgHohkgSgJr+/bC/b39MzQVRqKC8JqQ/C9AEIBzOY4OfUHSkf2fs70c6UXFBFCooGgH9cYweAFHrOYEptO/9r6R/F+yvigtiUMGKV2SYZgKQ16H89oBq+nfR/qq4IAYVrHZNlnmAzof+XbW/Ci6IQAWrRYO5Z86H/t2wvyou6F8FK+VjVtcEoKR/N+2vigt6V8E8Hn1XGUB6Z+I1ASg996+M/VVwQe8qKFKAZk+mAYDsPOO5xwSgpH8l7a+CC/pWQZECNIdBGgDkQ6DQ24fBVPRPwf70XdCzClYZBjGdhON5CKSif0r2V8EF/apghWGQOgBR4HkIpKJ/ivZXwQW9qmAFLddxAL9DIAX907A/fRf0qoL6jbkyALLeeOsBVfRPy/70XdCnCorZvJYGKgMgFNDbEEhB/7TtT9sFfaqgtpgxZ6/kWP8q2J++C/pTQe19qQqAUEBfDwRR0L9K9qfvgt5UULsyq5cAf5cByutfZfvTdkF/KhhNtALDlEFbLeJ45kEBFfTPgP1pu6AvFYxaYzENVB3PMTcv41L/DNmfrgt6UsGsBigP6Jl6oln6UMDy+mfM/rRd0I8Kak4DmTpmy9XEeY0rr38G7U/bBb2ooOYVITUAsmZj7FoBS+ufYfvTdUEvKsgbdI2LwkzxNWZxvFg5rgDl9c+4/em6oA8V1NudTDnLxKuJ2+RWWv+s2J+mC3pQQb3oMPuMudI/S/an64LuVVDWAMX8zKy/giv9s2Z/ui7oXAW19ieznmPc6J9V+9N0QdcqqBUftQzgugKU1j/L9qfpgq5V8JihO3YAEM+lc1kByuqfA/vTc0HHKqhzSVABALgOEC8dVoCy+ufE/jRd0KkKihqwVBvUM5U/P36fOawAZfXPkf1puqBTFYQasFS7HqBSAvqT1TJ2VgFK6p9D+9NzQZcqCDVgqVYDygPQEVeCjX1nrSH9c2p/ei7oUAXz6wFWMoDGH7euf87tT8sF3amgxiZlNtOLbf3zYH96LuhOBbtTxTJdHoBwuOCC4eR28JL658X+9FzQlQqKNK0k6kzpT7v5PEA5/fNmf1ou6EgF1aPE7LFlV/882p+WCzpSQeU8zcr/5amTJrCc/nm2Px0XdKOCyqamBoD9JrCc/nm3Py0XdKGCWaI2D0A+ZXzEoH8I7E/LBR2oIG8EX2OVGsBskWVP/5DYn44LOlBBuGJnAwCpAK9WvyO8nP6hsT8dF3Sggo9qEqAEgF0FKKV/qOxPwwWtq6BqqmYKf9auApTSP2T2p+OCllWwIy/al64BzA5XlvQPnf3puKBtFZQSYLoLeLR8IaCM/qG0Pw0XtKuCx4FNxyQAqm5pQ/+Q2p+GC1pVQcVkXQ4A5e7SvP4htj91F7Spgsf7wkyWALsKUEb/UNufhgtaVEHZsJV9hAMCAMroH3L703BBeyoYDmcK5ZqVhypeWRkDldC/GtifugvaU0Gl60Fl20Cl1sKw/tXC/tRd0JYKqqXrUgD0FYcLRvWvNvan7IKWVFDNApl5pszqX43sT90F7aigtMCSnw7wCkAJ/auV/am7oBUVzK7b9M1lAEs3BN/Wv9rZn7IL2lBBpZu3WLm/ODc/ByyhfzW0P2UXtKCCSgm7XBfQNz8Ivq1/NbU/VRc0r4LGAbDRBNzWv9ran7ILmlZBpQ8JM9NEmdK/GtufsguaVkGVNsAPADf1r+b2p+qChlUwawPQAnBb/2pvf6ouaFYFTQOg8vdM6F8j7E/RBY2qoMqOdQ/ATf1riP2puqBBFTQNgNEu8Kb+Ncb+VF3QnAoaBsBoF3hL/xplf4ouaEwFVfpAZpanqvrXMPtTdEFjKqjQBzoF4Jb+NdD+1FzQlAoqWJtLAG7pXyPtT9EFzaggTgBu6V/B/vrNXGVc0IgKmgXAUBfYZ32ufx+7C+ujYH//e2jmKrrg7vKJ+Mv3QTUCFPasMwB+td4OV1e6aWe5L3waNXP1Cy54dW1HYb9pAIS/NtfXG+sPM1Pa7LcfDVzbUbaxn3gyvHEyWr+aBgB/qRvr6ajKvEjuG7g+cgDaw1sno9W8EsDf9dPVFbULAHykjVu7AgDt/vVz8fSrjQcANw+H+dIsbw6lviG2XistAmB7ld+0BAABQAAQAAQAAUAAEAAEAAFAADQKgBIvdxsAl18UQQCYBKDUp8NYib81d/VFEQSAqVU+bTOD5YQAIAAIAAKAACAACAACgAAgAAgAAoAAIAAIAAKAACAACAACgAAgAAgAAoAAIAAIAAKAACAACAACgAAgAAiA2gDg7rFNBABCAMo+fZ4AwAFA+Tt56bbwRgJQ/k5eAqChANAHQwiAZgKwO/d4pQ8PwKTnn/GUEgA2Adj9vfBYpb+OEUg/9+cPZP+ZEgC2AEjTfXrhqUr8J6nD+O/2++35A9leehQqAVAZgHR/2IzCsw9VCkebwz51Wc/f+ucf79R/+zh/IE4BkA94nxsBQD4svORXENkEIE138ATFsw9V6j+wt52zHLDbb55a4dmHXg3D1tPmbA5wCYBCzJhJmuwC8HHYXH6OfF88W8xV/D8uP9K4y3909oHoLgHA+Zi4igDsDtv+r8snkP9s66h7TPdvrSvPc35qvZ0rAgRAZQA2Vx+j7Wx8kO637WtPcu2H7e0ZAuoMwNzp1aDzkbx5/voPow8nHggkXv1Kg6HeG0ALgLiw4PBqUB0AeLLwBkxfCyoXMrdfGUMAOL0WZOjbwwmAGgKA8itjCABng6C+cQAcToIIADNzIGMAKH0ZNQGAAADcXx1LANQQAKeDAAIAGwCOBwEEgMMxQCkAHLcBBIDDMQAB0Mg2UOHr3ksD4K4PJAAcdoGlAHDcBxIADh1QBYBp8y4GpX/gC93+EABlAHDWBjgCIN3tPrNvdIS7uf80BwClb3hgxpGqAwApxP5w2Gff6Qp3c+93aVMAUPqGh3sEYJfuD393cFv3+rdY/P9xCvZ/yzFQg2sBUxsAQBvQBAdI0wPc05/MX15e4H9ycQq2/AdlEMAOQEelCSgHQGaBMzdtgFUA0hQ+0rHmIY+TZB2v5UrWAoLNR5kPF2AHQC1flwVg5u5ykE0ARPj5zl+v469LQsARuP0Jo3sEoO3ym8PsAcC3/wcP/4/oHyHgCGz3tyjCDsCxZ+uYA8CpBVoDgKv/9vfF8OcIbHb73Z96zwGEA5YMlQIA3AIf61wCdvs9bP/46uIIJNvD1TKAHAA1ByxdAuQsMArrC8DucGP75wi8rOGzxrUFQDFbqwAQv5asKxgB4PG/uf3zJDDZ7P+l9XUAJV9jVrDCBwDEf14q/pyA5OUaAcgBUOzY7gSA3b58/EUZ2OzrC4DSzKYkANwsXmNHk4BL52/7FF4FIHzaXopa+m//+6V8/IGAyx81xg2A6tSWleUqcnZn8IWP+cKHsqOr7/zt4q5Nuf+rxD9eLy4TwAG4Hsj+g28AFHJ1WQDaj85GQeY/Hs6zh1r8IQX8/kz/O//X/qajhyunIXoY8V/xBYCqrjNLYFnIAPCEmKcr/+riM2L4qf+tCkCcTC7ytNtfeVSJeFaJxyeEqDbsZQFwKAGXtjIXecaeonb/52pHT4xtLyeAjXL849U6vqwUhzf266l/dj39Ym+H1NszgpRHdqVLgDsJuJjLOQFvjIUPP1fI2NvWYAG40Qmk+92mzx7OLtbf7PaeAVDJ1KUBcCcBl4v57rDbvD2Nfq6nt83uorVrJQDZCVwkID1sN6Oza3NpkOyoBHQVJ3ZMCa25i5tCrtjc7vOw3378XNv94XN3ZQSkE//rw4CPw+Hj7DpcelaZEwDgQsAiVpnZM3t/2gIA/MTnN3J+XZ+XnxD3n2YC4BpwOQVwrnZnD2S/u5yIHACgvk2ZYnJxcGvwjcd9pefW1Wd6red6APAUoHwg6ZUDcQBAV/nGDaYG1+x9bF0CzD7vbXfQTQAwC0j/GfuoiRMAwuFCUdUVAYgd9AFGAUg//2kDcL0GYARAI0ZMha65k0bQLAA6Q6CSNQApAGpZmqnVl7mDRtAwANt5XAGA/WetSgB8ImCh5GlMEa+5/Q8JGwWgggJwAOZrc583dQAAfCx4ofghTgUAXH1IGBEAL793/2oEQNQaK1+wUQUgtl8DzHYB+yoAmLRAFyWgP1EOEFMFzH4NMAkAP+u6UwDTFmgfgL6c1amlaGb7BbwDoN8E1A0ArQ3KbKcYAsChBGqEh7XR1QACwGEFUAPATQ0gABxWAMUSABeErNcAAsBhBVAEIAqeE+s1gACoUgFUR/WKGUBebVpYrQEEQJXrAKrZWbUEiOsByXMQEQDIABBjuoXy/RpMAzOeZ6gEYAMgi8xE9RWYMmezWIMzAsA2ANm1WuX7dZje69jsAwgAvQqw4BUgUd6ZqgBw10wWdu8LIgB0KkDWnwVdyyVA3HNgdxRAAGh1gZphYc5QIwAsAqCfmJlGsZnHOsWGALAIQDfQVTN1AIQG2pwGEgCaCUBrVzLNF4vtXREiAPSGAHp1menwBr5hbxpIAOhNAfXMXAMAroFiGkgOgAWAKp/ZYbq82dNAAkBPAROt1pxVqTgEAAoAKlkZ037Bua0UQAAox6NCX8a0U461FEAAqO/HufZ+ZO5fkgCwYADa25G5TzoEAJYhUBUALA6DCABXQyB9AI7DIBvXBAkAV0OgCgDkwyAbKYAAcDUEqpIBLH5SmABwGQjmCTwCAEcC0AbAYgogAFyGgbXRpQACwGUUWBtdCiAAFIIQVQ0CqwhfHBsfBxIASkPAZbU0zCqWn/n7mADwBYCcx1XLwqxq/ZkZvyJAAChN5Ct6GKt0BBN5FSIiAHwAIK/JwVWAjh8ALF0UJABULwNWuSRXKQNE8ggm5AA+AOhIA6i4/1jVHLQw3goSAC4lnFVPQqanQQSAyzacVaQwMj8NIgBcnnqGAkMCwEsLaACAUyHqEgAuATCmX1UB6JhvBVE9Lh7r9wV05QymegPGKh9JMH6fG/06OQKgbOk18eksZiAX8VNl8kMCBECpk74wc9IZIhhtANDML43K066B9psZOBzhgbwcdQkANwDIGbyZ7tsAAB3D80A8Xxw5X+P83kAxAjA0gmdmEhJclTI1DDALAHx5/Er/W+P++8QHgDzfhoYvzAiRRouAYQD+pbo1wGgFMAeA2SswRgDIbg0xdEhmAfhMdWuA0R7AIACiAIABtrGUAFgTc0XANAC6Gmg2ARgDICu41W4DMQ1A3pcaKQKGAdDVwPXcaAIwBUD+dA5Tw3dDGcBkETANgGYKSF6MH4YJAPICYGryaqoEwGx6JopAhA0A0QisNQzg81+KDgBxE5bJO3FNAQCZCSbCkxBdBoBzr1wE1ut4axpDAwBELdkBmLv6agqAwqFFCAH4SBQJWE8sHERlACJz28w4AKfkVFUDzAMARWC9Xqt1AOl//6EDoB0aK7TmAeB6MkuWXJ6qHp0FAKATmCQq8U92JjsAQwDwPWZw3mIcgH44WsBtylXzkw0A0jRV0ID1/GW7N34IlQGAKjuDDrBr8NlcBgE49oIVNcAGAPz0gwiuS+7/l62NI6gIgBSAZTKLwg5OANrdrgkNsALAZ/qPExCXIGCdvCRbGwdQOQNIAViMQpOfLjAKQMeIBtgBAAjYvrwkt/u/yWa3t/H6FQGwIQCmATCjAZYA4B5w2P6eXC8DfPvHm3Rv5eWrAWBFAIwDYEQDbAEAvcDnJr5iAuv1fPJ7e/gv/UQHgB0BMA+ACQ2wB8DnjieBzcvLOlmfDf/Ly+/Np63XrgRAJwxsCIAFAEADVlwDVvoaAAB8pFbWn3S33wMCL/G3PADR5+H/OKS7TzuvXS0DhGMe/6mFJzKZBgA0YMVz1aqcCIZnFgDAuzZL6/PfgWeB34uXL2MB/p/Jhod//8faC/8DALpn3u9jaQE0LgA2AGj3ha1wEQxKVKvhmcUB2H9YXZ/7D85AgYA5j/72w/KrfmxHnXPv9/Y+iVROqXcABK6gAeObrUA4nEzPrfVvF2terABOXvHsm13dTOtcABWSqn8ARMGal2kFwuE0WZ1Z8xcX64sEOHnFc+91cbOuQwPAtYoLoI0v6rMBQCaCt1sBcTfx+X7M/nL/imfbz5uTnZ5sAKaWvq/bSgbgIpjIVuD6MV8E4I7WLQA6oWgAeD7tWvmuXisAgAiWqVoEQIkMEGYNQGheAO0BkHnrLQIIgJsA5A0gbwB67RoBUO7ACYBbAJTbSBgBKKauHgGgCUDUstgAWgYA5OVdNIOXCSAArgMA+5/L9Kr6fZY+MkAvzMcBFwngACxmd76ml796LYv/YmEx/hYB4ATIccBlAsJh8n7vK7mYAbL42xoA2AcgHwdcISB6pvV84UM+WfytDQAcACCuC10noEWrdf5TvlHh3HXqCsCXd3GWgEFEq6d15uoBgLv30bDl7ryxNhFwz/G3DgARgPycsTYRcM/xdwAAEYD6fLE2EXDP8XcCABFgdHZSQwAKBEREwLXVawejldO94gYAScAMPtpk88JG/eMPF9BimP87y5WOABAEZLc2EAEXT5K8hB4vHdZK5uzNBaNJTkCnQ8E+e4rEbVTL1eK566xSsma/vXrF38cWYQ7fICS4abxcUjNwSf/h/m/HRdIhAEJx3pdCcagZOKv/cBOlY0liTt9l2H1e8CaHmoFz2RH0f5ZM7N3/6R+AdqeTtYOkgj/9iOs/z42B2/g7BqDQDpIKfin/Qv+EHTnOjMw97KNJpoJRSGUAzggv/1L/fGwK5v79BlIFZyACVAbE+UjiTP/cnw/m4R0LFYS5MJUBmf5l+Z94EWMPAEgVzGrenZeBPP2L8h/4OBXMz/vOsL/3MpCnf5kMvWwFhuGd32kZ6PQR7APmi/1C7ouC9j0mgV4YIKiEzNv7P+E/HQX3lwQ67SDCkAT9AXAqA6vk/pIAbP8pPFndtwZ5BKBQBu4tCcjtD1dFvDdCzOuJEGVguby3JJBtf7j1L/btwH4B4GWg/bxIlnkSuIuZQK+Tb/85DH88d8HM+9lojWZJlgSGrXbz60AUZNsf3rGf4Q8mAGAynJfDZPrcDqKmb//W6Ph2R0Hb+9tlCM5JeNwSkBKbLIOdXqv7vBCXwoT1IJAehuG0CCfm7YCQomHQaSoCURhk0hu/Y+l7GIoz0/t6ZoJeE/uBXtj6wjmOpgcHAN9yYxP7Ae7+w2eElY7hOUHCjsRYiJfHVjhoVPh74P7vCF2X4TlJoj96j7NzNGyQDXYg/IJuuO8HV7fLMG0TyJKxnAy+T5tjg+B+vPiL+sazP676xlCdKu5Jo8yTVtIG64/AQLpfZrjP7RYuw2XYdksA/YBIlsIG644AD3/ufktwf3SzTmwAcF1qtZ9zXZII1FYHezL8pzeDUG0ZwtPWPm0agUBNOwJu/jL8p3SGsLllGE9doWwCAtARDGoY/mB0DD9eoWE4T99JnDkC76IpHNRJBgay8TuGH29LgxSAvHUWCMgz2Ao6NUkDUPrlwR/Dj3eowfCexhyB/CwKGcB/kUCW/q/sIq5gDPepLOZRKQO4bxnp9B5l6f9avRAfMcO+mzKTWi5n8nSGwSNaG4jaYRBJZGvjr7gBKPRSsUioyWw8inDaAFT+kB/q6h2K1vK1Jh0sdgCO05T8vL6vJuLEtiNcB/koKv8yKZBaixkWfgDEXKCQWWNpAyEeBkT0e6Lyvy4LtaoWU+xaAMDP8dGtOANwhpdYGMiiP56sJJ81sdW6AXDqrrLT/FpgwN+ZHhSiH2do1qZfrRkA+XxFJNqvDPC+wEOt7XHnb7U6efT5AWXFqT4Tq5oBADuuI1XrXYyHcgZGnZbrRCC2Pnd+kFOIvkj9mZ7WamZdMwCOzRaUgjhnYDV9FonAEQSDQSi2PoBYOAqe+nv12vy1BECOW2DUntddkXpFIojaHILQZjmAtM+DP5Rbn5ciGFDltaiFeETVKACyUiDdK/MBCEI8BQiGvBzwVDAwH3u+8SHtQ/CnYuvDTX4ZfGCjg1reu1RPAE69N/iAUDBIBFANoBzwcHAKwoEZDHoR7PuAb/yIv94Mgr+ayY5vlZcfZHOpOwAgZwB8YPoqQyIg4DtyOhsDBTwXSAx0OeCbPgt9OOSs8Y3PM87plXjZn44zAa3vWawxAHkr9hiNxtN8X0JNXvHY8ODwvZlhABwACOVI4DteBB4in4V+vOSx5y8AaT8LPhSc4dBTC0oAfHXCoHWszHmMOAU8ZBkGwIEAQZCQ0/B1yZiHWdyh1vOEn4c+gb97okvaxiP/a4Pa37ZefwBkb5i7eSFL82hlGAAHAgRBwpGGbyuUPxJxh1oPkT+Fnv+1Y32R/Ua7EZ9fbAQAp+786GnFwAkOBAiChCMN3xbEHJb4Tf7v4Q98AelomIHX+TMBcBWCrFM7pu5VFkUBgiDhSMO3lWQ/g7gf/0lcKCXHHrNJzy9oFACFWU0mbzMQAxna2TGuOQ3f1rL4wzjDZFWQSctTJgLAYCo4tm+QDWRyF7u8uMl/rOyHyXsWeIg83/XHdrKRDy5pJgCFAU6Y652o89NCmf+x5M9giCADD5EPzA2UCABfYiAbPGH6RdH/sbIOQfxmkDWLjX9sXfMBOJWFCMb5p1b/Zx8oVzu6h8DfHwDfqsPPNbjLU3GfANAiAGgRALQIAFoEAAFAiwCgRQDQIgBoEQC0CABaBAAtAoAWAUCLAKBFANAiAGgRALQIAFoEAC0CgBYBQIsAoEUA0CIAaBEAtAgAWgQALQKAFgFAiwCgRQDQqtf6Pyzee52UmxozAAAAAElFTkSuQmCC",
};
const pwaIconResponse = (path) => {
  const b64 = PWA_ICONS[path];
  if (!b64) return null;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=604800", "X-Content-Type-Options": "nosniff" } });
};



function amsterdamDate(date=new Date()){const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);const o={};p.forEach(x=>o[x.type]=x.value);return `${o.year}-${o.month}-${o.day}`;}
function weekStartOf(dateStr){const d=new Date(dateStr+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));return d.toISOString().slice(0,10);}
async function ensureXp(env){
 await env.DB.prepare("CREATE TABLE IF NOT EXISTS xp_events (task_id TEXT PRIMARY KEY, profile TEXT NOT NULL, points INTEGER NOT NULL, week_start TEXT NOT NULL, created_at TEXT NOT NULL)").run();
 await env.DB.prepare("CREATE TABLE IF NOT EXISTS xp_archive (week_start TEXT PRIMARY KEY, alina INTEGER NOT NULL, pedro INTEGER NOT NULL, winner TEXT NOT NULL, loser TEXT NOT NULL, archived_at TEXT NOT NULL)").run();
 const cur=weekStartOf(amsterdamDate());
 const old=await env.DB.prepare("SELECT week_start,SUM(CASE WHEN profile='Alina' THEN points ELSE 0 END) alina,SUM(CASE WHEN profile='Pedro' THEN points ELSE 0 END) pedro FROM xp_events WHERE week_start<? GROUP BY week_start").bind(cur).all();
 for(const r of (old.results||[])){const a=r.alina||0,p=r.pedro||0;await env.DB.prepare("INSERT OR IGNORE INTO xp_archive VALUES (?,?,?,?,?,?)").bind(r.week_start,a,p,a===p?'Empate':(a>p?'Alina':'Pedro'),a===p?'Empate':(a>p?'Pedro':'Alina'),new Date().toISOString()).run();}
 return cur;
}
async function xpSummary(env){
 const cur=await ensureXp(env);
 const rows=await env.DB.prepare("SELECT profile,SUM(points) points FROM xp_events WHERE week_start=? GROUP BY profile").bind(cur).all();
 const scores={Alina:0,Pedro:0};(rows.results||[]).forEach(r=>{if(scores[r.profile]!==undefined)scores[r.profile]=r.points||0;});
 const arch=await env.DB.prepare("SELECT * FROM xp_archive ORDER BY week_start DESC LIMIT 4").all();
 const acts=await env.DB.prepare("SELECT task_id,profile,points FROM xp_events WHERE week_start=? AND task_id LIKE 'xp:%'").bind(cur).all();
 return {week_start:cur,today:amsterdamDate(),actions:acts.results||[],scores,leader:scores.Alina===scores.Pedro?'Empate':(scores.Alina>scores.Pedro?'Alina':'Pedro'),loser:scores.Alina===scores.Pedro?'Empate':(scores.Alina>scores.Pedro?'Pedro':'Alina'),archive:arch.results||[]};
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    if (url.pathname.indexOf("/icons/") === 0) { const icon = pwaIconResponse(url.pathname); if (icon) return icon; }
    /* Diagnóstico: devuelve solo la IP de quien pregunta, para configurar HOME_IPS. */
    if (url.pathname === "/api/whoami") {
      if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(origin) });
      const list = homeIpList(env);
      return jsonResponse({ ip: clientIp(request), lock_enabled: list.length > 0, allowed: list.length ? isHomeIp(clientIp(request), list) : true }, 200, origin);
    }
    /* HOME_IPS solo bloquea los mandos de casa (Tapo/SmartLife), no el panel:
       buses y el resto deben seguir funcionando desde el móvil fuera. */
    const homeIps = homeIpList(env);
    const isHomeControl = url.pathname === "/api/home" || url.pathname.startsWith("/api/home/") || url.pathname.startsWith("/api/tapo/");
    if (isHomeControl && homeIps.length && !isHomeIp(clientIp(request), homeIps)) {
      if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(origin) });
      return jsonResponse({ error: "HOME_NETWORK_ONLY", message: "Los mandos de casa solo funcionan desde el Wi-Fi de casa." }, 403, origin);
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

    if (url.pathname === "/api/tapo/devices" || url.pathname === "/api/tapo/command") return handleTapo(request, env, url, origin);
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

    if (url.pathname === "/api/xp/action") {
      if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(origin) });
      if (!isValidOrigin(request)) return jsonResponse({ error: "ORIGIN_NOT_ALLOWED" }, 403, origin);
      const identity = await validateTasksIdentity(request, env);
      if (!identity.ok) return jsonResponse({ error: identity.code }, identity.status, origin);
      if (!env.DB) return jsonResponse({ error: "TASKS_DATABASE_NOT_CONFIGURED" }, 503, origin);
      if (request.method !== "POST") return jsonResponse({ error: "METHOD_NOT_ALLOWED" }, 405, origin);
      let body; try { body = await parseJsonBody(request); } catch (_) { return jsonResponse({ error: "INVALID_JSON_BODY" }, 400, origin); }
      const actions = {
        "no-platos": { points: 10, period: "day" },
        "sin-pedir-comida": { points: 25, period: "week", joint: true },
        "archi-jugar": { points: 10, period: "day" },
        "archi-cepillar": { points: 10, period: "day" },
        "archi-arenero": { points: 10, period: "day" }
      };
      const action = actions[body.action];
      const profile = ["Alina","Pedro"].includes(body.profile) ? body.profile : null;
      if (!action || !profile) return jsonResponse({ error: "INVALID_XP_ACTION" }, 400, origin);
      const cur = await ensureXp(env);
      const stamp = action.period === "week" ? cur : amsterdamDate();
      const profiles = action.joint ? ["Alina","Pedro"] : [profile];
      const ids = profiles.map(p => "xp:" + body.action + ":" + stamp + ":" + p);
      const existing = await env.DB.prepare("SELECT task_id FROM xp_events WHERE task_id=?").bind(ids[0]).first();
      const now = new Date().toISOString();
      if (existing) {
        for (const id of ids) await env.DB.prepare("DELETE FROM xp_events WHERE task_id=?").bind(id).run();
      } else {
        for (let i=0;i<ids.length;i++) await env.DB.prepare("INSERT OR IGNORE INTO xp_events VALUES (?,?,?,?,?)").bind(ids[i],profiles[i],action.points,cur,now).run();
      }
      return jsonResponse({ ok:true, action:body.action, active:!existing, xp: await xpSummary(env) }, 200, origin);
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
          const seedTasks = [
            ["seed-archi-comedero","🐱 Rellenar comedero automático Archi","ARCHIBALD","2026-12-28","biweekly",1],
            ["seed-archi-agua","🐱 Cambiar agua fuente Archi","ARCHIBALD","2026-12-23","weekly",1],
            ["seed-archi-bolsa","🐱 Vaciar bolsa arenero automático","ARCHIBALD","2026-12-24","weekly",0],
            ["seed-robot","🤖 Limpiar robot aspirador","HOUSE","2026-12-22","every3",1],
            ["seed-archi-arenero","🐱 Cambiar y limpiar arenero Archi","ARCHIBALD","2027-01-03","biweekly",1],
            ["seed-bano","🛁 Limpiar baño","HOUSE","2026-12-26","weekly",1],
            ["seed-cocina","🍳 Limpiar cocina a fondo","HOUSE","2026-12-26","weekly",1],
            ["seed-suelos","🧹 Fregar suelos","HOUSE","2026-12-27","weekly",1],
            ["seed-polvo","✨ Quitar polvo salón y dormitorio","HOUSE","2026-12-27","weekly",0],
            ["seed-sabanas","🛏️ Cambiar sábanas","HOUSE","2026-12-27","weekly",1],
            ["seed-toallas","🧺 Cambiar toallas","HOUSE","2026-12-24","weekly",1],
            ["seed-lavadora-ropa","👕 Lavadora de ropa","HOUSE","2026-12-27","weekly",1],
            ["seed-doblar","👚 Doblar y guardar ropa","HOUSE","2026-12-27","weekly",1],
            ["seed-compra","🛒 Compra grande","ERRANDS","2026-12-27","weekly",0],
            ["seed-nevera","🧊 Revisar nevera y caducidades","HOUSE","2026-12-22","weekly",0],
            ["seed-plantas","🌿 Regar plantas","PLANTS","2026-12-23","weekly",0],
            ["seed-filtro-fuente","🐱 Cambiar filtro fuente Archi","ARCHIBALD","2027-01-05","monthly",0],
            ["seed-stock-archi","🐱 Revisar comida y arena Archi y pedir","ARCHIBALD","2027-01-05","monthly",0],
            ["seed-lavadora-limpieza","🧼 Limpiar lavadora","HOUSE","2027-01-06","monthly",0]
          ];
          const seedNow = new Date().toISOString();
          for (const [sid,title,cat,due,rec,alt] of seedTasks) {
            await env.DB.prepare("INSERT OR IGNORE INTO tasks (id,title,category,due_date,due_time,priority,recurrence,status,created_at,updated_at,subtasks) VALUES (?,?,?,?,NULL,'normal',?,'open',?,?,?)")
              .bind(sid,title,cat,due,rec,seedNow,seedNow,JSON.stringify(alt?[{id:"meta",title:"__alternate__",done:false}]:[])).run();
          }
          const result = await env.DB.prepare("SELECT id,title,category,due_date,due_time,priority,recurrence,reminder_at,status,created_at,completed_at,subtasks FROM tasks ORDER BY CASE WHEN status='open' THEN 0 ELSE 1 END, COALESCE(due_date,'9999-12-31'), created_at DESC").all();
          const tasks = (result.results || []).map(t => {
            let subtasks = [];
            try { subtasks = JSON.parse(t.subtasks || "[]"); } catch (_) {}
            return { ...t, subtasks };
          });
          await ensureXp(env);
          for(const t of tasks){if(t.status==="done"&&t.completed_at){const prof=/pedro/i.test(t.title)?"Pedro":/alina/i.test(t.title)?"Alina":null;const ws=weekStartOf(amsterdamDate(new Date(t.completed_at)));if(prof)await env.DB.prepare("INSERT OR IGNORE INTO xp_events VALUES (?,?,?,?,?)").bind(t.id,prof,10,ws,t.completed_at).run();else{await env.DB.prepare("INSERT OR IGNORE INTO xp_events VALUES (?,?,?,?,?)").bind(t.id+":alina","Alina",5,ws,t.completed_at).run();await env.DB.prepare("INSERT OR IGNORE INTO xp_events VALUES (?,?,?,?,?)").bind(t.id+":pedro","Pedro",5,ws,t.completed_at).run();}}}
          return jsonResponse({ tasks, xp: await xpSummary(env) }, 200, origin);
        }
        if (request.method === "POST" && !id) {
          const body = await parseJsonBody(request);
          const title = String(body.title || "").trim().slice(0,160);
          const categories = ["PLANTS","HOUSE","ERRANDS","ADMIN","ARCHIBALD","PERSONAL"];
          const priorities = ["low","normal","high"];
          const recurrences = ["daily","every3","weekly","biweekly","monthly"];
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
            await ensureXp(env);
            if(body.status==="done"){const prof=["Alina","Pedro"].includes(body.completed_by)?body.completed_by:(/pedro/i.test(current.title)?"Pedro":"Alina");await env.DB.prepare("INSERT OR REPLACE INTO xp_events VALUES (?,?,?,?,?)").bind(id,prof,10,weekStartOf(amsterdamDate()),now).run();await env.DB.prepare("DELETE FROM xp_events WHERE task_id IN (?,?)").bind(id+":alina",id+":pedro").run();}
            else await env.DB.prepare("DELETE FROM xp_events WHERE task_id IN (?,?,?)").bind(id,id+":alina",id+":pedro").run();
            if (body.status === "done" && current.status !== "done" && ["daily","every3","weekly","biweekly","monthly"].includes(current.recurrence)) {
              const today = now.slice(0,10);
              const base = current.due_date && current.due_date > today ? current.due_date : today;
              const d = new Date(base + "T12:00:00Z");
              if (current.recurrence === "daily") d.setUTCDate(d.getUTCDate()+1);
              if (current.recurrence === "every3") d.setUTCDate(d.getUTCDate()+3);
              if (current.recurrence === "weekly") d.setUTCDate(d.getUTCDate()+7);
              if (current.recurrence === "biweekly") d.setUTCDate(d.getUTCDate()+14);
              if (current.recurrence === "monthly") { const day=d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth()+1); const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate(); d.setUTCDate(Math.min(day,last)); }
              const nextDate = d.toISOString().slice(0,10);
              await env.DB.prepare("INSERT INTO tasks (id,title,category,due_date,due_time,priority,recurrence,status,created_at,updated_at,subtasks) VALUES (?,?,?,?,?,?,?,'open',?,?,?)")
                .bind(crypto.randomUUID(),(current.subtasks||"").includes("__alternate__")?(current.title.endsWith("")?current.title.replace(/· Alina$/,""):current.title.replace(/· Pedro$/,"")):current.title,current.category,nextDate,current.due_time || null,current.priority,current.recurrence,now,now,current.subtasks || "[]").run();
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
            const recurrences = ["daily","every3","weekly","biweekly","monthly"];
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