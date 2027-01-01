"use strict";

const http = require("http");
const path = require("path");
const express = require("express");
const WebSocket = require("ws");

const app = express();
const server = http.createServer(app);
const phoneWss = new WebSocket.Server({ server, path: "/ws" });

const PORT = Number(process.env.PORT || 8787);
const DEFAULT_TV_HOST = process.env.TV_HOST || "10.97.167.198";
const DEFAULT_TV_PORT = Number(process.env.TV_PORT || 8002);
const DEFAULT_TV_TOKEN = process.env.TV_TOKEN || "";
const DEVICE_NAME = process.env.DEVICE_NAME || "Phone WiFi Gamepad";

let tvSocket = null;
let tvState = "disconnected";
let tvError = "";
let tvConfig = { host: DEFAULT_TV_HOST, port: DEFAULT_TV_PORT, token: DEFAULT_TV_TOKEN };
let reconnectTimer = null;
let manualClose = false;
const clients = new Set();

app.use(express.json({ limit: "32kb" }));
app.use(express.static(path.join(__dirname, "public")));

function status() {
  return { tvState, tvHost: tvConfig.host, tvPort: tvConfig.port, tokenConfigured: Boolean(tvConfig.token), tvError, phoneClients: clients.size };
}
function broadcast(data) {
  const packet = JSON.stringify(data);
  for (const client of clients) if (client.readyState === WebSocket.OPEN) client.send(packet);
}
function setState(state, error = "") {
  tvState = state; tvError = error;
  broadcast({ type: "status", status: status() });
}
function tvUrl() {
  const name = Buffer.from(DEVICE_NAME, "utf8").toString("base64");
  return `wss://${tvConfig.host}:${tvConfig.port}/api/v2/channels/samsung.gamepad.control?name=${encodeURIComponent(name)}&token=${encodeURIComponent(tvConfig.token)}`;
}
function connectTV() {
  clearTimeout(reconnectTimer);
  if (!tvConfig.host || !tvConfig.token) {
    setState("needs_config", "Enter the TV IP and channel token.");
    return;
  }
  manualClose = false;
  if (tvSocket) { try { tvSocket.removeAllListeners(); tvSocket.close(); } catch {} tvSocket = null; }
  setState("connecting");
  try {
    tvSocket = new WebSocket(tvUrl(), { rejectUnauthorized: false, handshakeTimeout: 7000 });
    tvSocket.on("open", () => setState("connected"));
    tvSocket.on("message", data => broadcast({ type: "tv_message", data: data.toString() }));
    tvSocket.on("error", err => setState("error", err.message));
    tvSocket.on("close", (code, reason) => {
      tvSocket = null;
      setState(manualClose ? "disconnected" : "disconnected", reason?.toString() || `TV socket closed (${code})`);
      if (!manualClose) reconnectTimer = setTimeout(connectTV, 4000);
    });
  } catch (err) {
    setState("error", err.message);
    reconnectTimer = setTimeout(connectTV, 5000);
  }
}
function sendGamepadKey(key) {
  if (!tvSocket || tvSocket.readyState !== WebSocket.OPEN) return { ok: false, error: "TV is not connected" };
  // Confirmed Tizen gamepad channel method. The TV decides which keys are supported.
  const payload = { method: "ms.gamepad.control", params: { gamepad_key: String(key) } };
  tvSocket.send(JSON.stringify(payload));
  return { ok: true };
}

app.get("/api/status", (_req, res) => res.json(status()));
app.post("/api/connect", (req, res) => {
  const { host, port, token } = req.body || {};
  if (host !== undefined) tvConfig.host = String(host).trim();
  if (port !== undefined) tvConfig.port = Number(port) || 8002;
  if (token !== undefined && token !== "") tvConfig.token = String(token).trim();
  if (!tvConfig.host || !Number.isInteger(tvConfig.port) || tvConfig.port < 1 || tvConfig.port > 65535) {
    return res.status(400).json({ ok: false, error: "Enter a valid TV host and port." });
  }
  connectTV();
  res.json({ ok: true, status: status() });
});
app.post("/api/disconnect", (_req, res) => {
  manualClose = true; clearTimeout(reconnectTimer);
  if (tvSocket) { try { tvSocket.close(); } catch {} tvSocket = null; }
  setState("disconnected");
  res.json({ ok: true });
});
app.post("/api/input", (req, res) => {
  const key = String(req.body?.key || "").toUpperCase();
  const allowed = new Set(["A","B","X","Y","LB","RB","LT","RT","START","BACK","UP","DOWN","LEFT","RIGHT","L3","R3"]);
  if (!allowed.has(key)) return res.status(400).json({ ok: false, error: "Unsupported key name." });
  const result = sendGamepadKey(key);
  res.status(result.ok ? 200 : 503).json(result);
});
app.get("/health", (_req, res) => res.json({ ok: true, service: "samsung-virtual-gamepad", ...status() }));

phoneWss.on("connection", socket => {
  clients.add(socket);
  socket.send(JSON.stringify({ type: "status", status: status() }));
  socket.on("message", raw => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "input") {
        const result = sendGamepadKey(msg.key);
        socket.send(JSON.stringify({ type: "input_result", key: msg.key, ...result }));
      }
    } catch { socket.send(JSON.stringify({ type: "error", error: "Invalid message." })); }
  });
  socket.on("close", () => clients.delete(socket));
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Samsung Virtual Gamepad: http://127.0.0.1:${PORT}`);
  console.log(`LAN access: http://<phone-ip>:${PORT}`);
  if (tvConfig.token) connectTV(); else setState("needs_config", "Set TV_TOKEN or enter it in Settings.");
});
