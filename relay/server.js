"use strict";
/* Relay Tapo V2: la nube V2 de TP-Link (n-*.i.tplinkcloud.com) usa una CA
   privada, asi que Cloudflare Workers devuelve HTTP 526 y no puede hablar
   con ella. Este relay Node minimo corre fuera de Cloudflare (Render,
   Vercel, Railway, un equipo en casa...), confia en las CA raiz publicas de
   TP-Link incluidas en esta carpeta y hace login/lista/passthrough V2.
   El Worker del panel le llama con un secreto compartido; las credenciales
   Tapo viven solo en el entorno del relay, nunca en el repo. */
const https = require("https");
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const HOST = "https://n-wap.i.tplinkcloud.com";
const ACCESS_KEY = "4d11b6b9d5ea4d19a829adbb9714b057";
const SECRET_KEY = "6ed7d97f3e73467f8a5bab90b577ba4c";
const termID = crypto.randomUUID();
const ca = ["tplink-root-ca.pem", "tplink-legacy-root-ca.pem"]
  .map((f) => { try { return fs.readFileSync(path.join(__dirname, f), "utf8"); } catch (_) { return ""; } })
  .filter(Boolean).join("\n");
const agent = new https.Agent({ ca: ca || undefined, keepAlive: true });

let session = null; // {token, regional, expires}
let queue = Promise.resolve();
const serial = (fn) => { const run = queue.then(fn, fn); queue = run.then(() => {}, () => {}); return run; };

function signedHeaders(bodyJson, urlPath) {
  const md5 = crypto.createHash("md5").update(bodyJson).digest("base64");
  const nonce = crypto.randomUUID();
  const ts = "9999999999";
  const sig = crypto.createHmac("sha1", SECRET_KEY)
    .update(md5 + "\n" + ts + "\n" + nonce + "\n" + urlPath).digest("hex");
  return {
    "Content-Type": "application/json;charset=UTF-8",
    "Accept": "application/json",
    "User-Agent": "Dalvik/2.1.0 (Linux; U; Android 14; Pixel Build/UP1A)",
    "Content-MD5": md5,
    "X-Authorization": "Timestamp=" + ts + ", Nonce=" + nonce +
      ", AccessKey=" + ACCESS_KEY + ", Signature=" + sig
  };
}
function query(token) {
  const q = new URLSearchParams({
    appName: "TP-Link_Tapo_Android", appVer: "3.4.451", netType: "wifi",
    termID, ospf: "Android 14", brand: "TPLINK", locale: "en_US",
    model: "Pixel", termName: "Pixel", termMeta: "Pixel"
  });
  if (token) q.set("token", token);
  return q.toString();
}
function validBase(value, fallback) {
  try {
    const u = new URL(String(value || ""));
    if (u.protocol === "https:" && /(^|\.)tplinkcloud\.com$/i.test(u.hostname)) return u.origin;
  } catch (_) {}
  return fallback;
}
function v2(base, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const bodyJson = JSON.stringify(body);
    const url = new URL(base.replace(/\/?$/, "") + urlPath + "?" + query(token));
    const req = https.request(url, { method: "POST", headers: signedHeaders(bodyJson, urlPath), agent, timeout: 15000 }, (res) => {
      let data = "";
      res.on("data", (c) => { data += c; if (data.length > 2e6) req.destroy(); });
      res.on("end", () => {
        let json = null;
        try { json = JSON.parse(data); } catch (_) {}
        const code = json && Number(json.error_code || 0);
        if (!json || code !== 0) {
          const err = new Error("TAPO_CLOUD_ERROR");
          err.code = json ? code : null;
          err.httpStatus = res.statusCode;
          err.server = url.hostname;
          err.upstreamMessage = (json && (json.msg || json.message)) || ("HTTP " + res.statusCode);
          reject(err);
        } else resolve(json);
      });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", (e) => {
      const err = new Error("TAPO_CLOUD_ERROR");
      err.server = url.hostname;
      err.upstreamMessage = "relay no pudo contactar con TP-Link (" + (e.code || e.message) + ")";
      reject(err);
    });
    req.end(bodyJson);
  });
}
async function login(force) {
  if (!force && session && Date.now() < session.expires) return session;
  const email = String(process.env.TAPO_EMAIL || "").trim();
  const password = String(process.env.TAPO_PASSWORD || "").trim();
  if (!email || !password) { const e = new Error("TAPO_NOT_CONFIGURED"); e.code = null; throw e; }
  let regional = HOST;
  try {
    const st = await v2(HOST, "/api/v2/account/getAccountStatusAndUrl",
      { appType: "TP-Link_Tapo_Android", cloudUserName: email }, null);
    regional = validBase(st.result && st.result.appServerUrl, HOST);
  } catch (e) {
    if ([-20601, -20675, -20677].includes(Number(e.code))) throw e;
  }
  const data = await v2(regional, "/api/v2/account/login", {
    appType: "TP-Link_Tapo_Android", appVersion: "3.4.451",
    cloudPassword: password, cloudUserName: email, platform: "Android",
    refreshTokenNeeded: true, supportBindAccount: false,
    terminalUUID: termID, terminalName: "Pixel", terminalMeta: "Pixel"
  }, null);
  const token = data.result && data.result.token;
  if (!token) { const e = new Error("TAPO_AUTH_FAILED"); throw e; }
  session = { token, regional, expires: Date.now() + 50 * 60 * 1000 };
  return session;
}
async function listDevices() {
  const call = async () => {
    const s = await login(false);
    const data = await v2(s.regional, "/", { method: "getDeviceList" }, s.token);
    const all = data.result && Array.isArray(data.result.deviceList) ? data.result.deviceList : [];
    return all.map((d) => Object.assign({}, d, { _route: "relay-v2", _regional: s.regional }));
  };
  try { return await call(); } catch (e) {
    if (![-20651, -20655].includes(Number(e.code))) throw e;
    session = null;
    return call();
  }
}
async function passthrough(deviceId, appServerUrl, request) {
  const call = async () => {
    const s = await login(false);
    const base = validBase(appServerUrl, s.regional);
    const data = await v2(base, "/api/v2/common/passthrough",
      { deviceId, requestData: JSON.stringify(request) }, s.token);
    let inner = data.result && data.result.responseData;
    if (typeof inner === "string") { try { inner = JSON.parse(inner); } catch (_) { inner = null; } }
    if (!inner || Number(inner.error_code || 0) !== 0) {
      const err = new Error("TAPO_DEVICE_ERROR");
      err.code = inner && inner.error_code;
      err.server = new URL(base).hostname;
      err.upstreamMessage = (inner && (inner.msg || inner.message)) || null;
      throw err;
    }
    return inner.result || inner;
  };
  try { return await call(); } catch (e) {
    if (![-20651, -20655].includes(Number(e.code))) throw e;
    session = null;
    return call();
  }
}
function authorized(req) {
  const secret = String(process.env.TAPO_RELAY_SECRET || "");
  if (secret.length < 16) return false;
  const given = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(given), b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(body);
}
const ALLOWED_METHODS = ["get_device_info", "set_device_info", "get_energy_usage"];
async function handler(req, res) {
  const url = new URL(req.url, "http://relay");
  if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true, service: "tapo-relay" });
  if (!authorized(req)) return send(res, 401, { error: "UNAUTHORIZED" });
  let body = "";
  req.on("data", (c) => { body += c; if (body.length > 65536) req.destroy(); });
  req.on("end", async () => {
    let json = {};
    try { json = JSON.parse(body || "{}"); } catch (_) { return send(res, 400, { error: "INVALID_JSON" }); }
    try {
      const result = await serial(async () => {
        if (req.method === "POST" && url.pathname === "/devices") return { devices: await listDevices() };
        if (req.method === "POST" && url.pathname === "/passthrough") {
          const deviceId = String(json.deviceId || "");
          const request = json.request || {};
          const method = request.method || (request.system && "system");
          if (!/^[A-Za-z0-9_-]{6,80}$/.test(deviceId) ||
              !(ALLOWED_METHODS.includes(method) || (request.system && request.system.set_relay_state))) {
            const e = new Error("INVALID_VALUE"); e.httpStatus = 400; throw e;
          }
          return { result: await passthrough(deviceId, json.appServerUrl, request) };
        }
        const e = new Error("NOT_FOUND"); e.httpStatus = 404; throw e;
      });
      send(res, 200, result);
    } catch (e) {
      send(res, e.httpStatus && e.httpStatus < 500 ? e.httpStatus : 502, {
        error: e.message || "TAPO_CLOUD_ERROR",
        code: e.code != null ? Number(e.code) : null,
        server: e.server || null,
        message: e.upstreamMessage || null
      });
    }
  });
}
if (require.main === module) {
  const port = Number(process.env.PORT) || 8787;
  http.createServer(handler).listen(port, () => console.log("tapo-relay en :" + port));
}
module.exports = handler;
