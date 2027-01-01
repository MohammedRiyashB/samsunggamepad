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

let gamepadSocket = null;
let remoteSocket = null;
let state = "disconnected";
let errorText = "";
let config = { host: DEFAULT_TV_HOST, port: DEFAULT_TV_PORT, token: DEFAULT_TV_TOKEN };
let reconnectTimer = null;
let manualClose = false;
const clients = new Set();
const stats = { sent: 0, failed: 0, lastInput: "", lastAt: 0, axes: 0, buttons: 0 };

app.use(express.json({ limit: "32kb" }));
app.use(express.static(path.join(__dirname, "public")));

function status() {
  return {
    tvState: state,
    tvHost: config.host,
    tvPort: config.port,
    tokenConfigured: Boolean(config.token),
    tvError: errorText,
    phoneClients: clients.size,
    channels: {
      gamepad: Boolean(gamepadSocket && gamepadSocket.readyState === WebSocket.OPEN),
      remote: Boolean(remoteSocket && remoteSocket.readyState === WebSocket.OPEN)
    },
    stats
  };
}

function broadcast(data) {
  const packet = JSON.stringify(data);
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) client.send(packet);
  }
}

function setState(next, error = "") {
  state = next;
  errorText = error;
  broadcast({ type: "status", status: status() });
}

function wsUrl(channel) {
  const name = Buffer.from(DEVICE_NAME, "utf8").toString("base64");
  return "wss://" + config.host + ":" + config.port +
    "/api/v2/channels/" + channel +
    "?name=" + encodeURIComponent(name) +
    "&token=" + encodeURIComponent(config.token);
}

function closeSockets() {
  for (const socket of [gamepadSocket, remoteSocket]) {
    if (socket) {
      try {
        socket.removeAllListeners();
        socket.close();
      } catch {}
    }
  }
  gamepadSocket = null;
  remoteSocket = null;
}

function connectTV() {
  clearTimeout(reconnectTimer);
  if (!config.host || !config.token) {
    setState("needs_config", "Enter the TV IP and channel token.");
    return;
  }

  manualClose = false;
  closeSockets();
  setState("connecting");
  let opened = 0;

  const onOpen = () => {
    opened++;
    if (opened === 2) setState("connected");
    else broadcast({ type: "status", status: status() });
  };

  const onMessage = (data) => {
    const raw = data.toString();
    broadcast({ type: "tv_message", data: raw });
    try {
      const message = JSON.parse(raw);
      if (message.event === "ms.channel.unauthorized" ||
          message.event === "ms.channel.disconnect") {
        setState("error", message.event);
      }
    } catch {}
  };

  const onClose = (code, reason) => {
    if (manualClose) return;
    setState("disconnected", reason?.toString() || "TV socket closed (" + code + ")");
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connectTV, 3500);
  };

  for (const channel of ["samsung.gamepad.control", "samsung.remote.control"]) {
    const socket = new WebSocket(wsUrl(channel), {
      rejectUnauthorized: false,
      handshakeTimeout: 7000
    });
    if (channel === "samsung.gamepad.control") gamepadSocket = socket;
    else remoteSocket = socket;

    socket.on("open", onOpen);
    socket.on("message", onMessage);
    socket.on("error", error => setState("error", error.message));
    socket.on("close", onClose);
  }
}

function send(socket, method, params, label, kind) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    stats.failed++;
    return { ok: false, error: "TV gamepad channel is not connected." };
  }

  socket.send(JSON.stringify({ method, params }));
  stats.sent++;
  if (kind === "axis") stats.axes++;
  if (kind === "button") stats.buttons++;
  stats.lastInput = label;
  stats.lastAt = Date.now();
  broadcast({ type: "telemetry", stats });
  return { ok: true };
}

/*
 * Samsung's virtual gamepad channel is used for every Xbox control.
 * The previously working A/B/X/Y key packet shape is retained.
 * D-pad/shoulders/triggers/stick-click/Guide use the same key path.
 * A release is intentionally not translated into an invented wire field:
 * the TV's exact key-up schema still needs confirmation on Tizen 5.5.
 */
const VALID_KEYS = new Set([
  "A", "B", "X", "Y",
  "LB", "RB", "LT", "RT",
  "START", "BACK", "L3", "R3",
  "UP", "DOWN", "LEFT", "RIGHT", "GUIDE"
]);

function inputButton(key, pressed) {
  key = String(key || "").toUpperCase();
  if (!VALID_KEYS.has(key)) {
    return { ok: false, error: "Unsupported Xbox button: " + key };
  }
  if (!pressed) {
    return { ok: true, queued: false, released: true };
  }

  const tvKey = key === "GUIDE" ? "BIGBUTTON" : key;
  return send(
    gamepadSocket,
    "ms.gamepad.control",
    { gamepad_key: tvKey },
    key,
    "button"
  );
}

/*
 * W3C standard gamepad axis order:
 * 0 = left X, 1 = left Y, 2 = right X, 3 = right Y.
 * Positive Y is down, matching navigator.getGamepads() conventions.
 * The 16-bit payload is an implementation candidate until verified on Tizen 5.5.
 */
function inputAxis(stick, x, y) {
  stick = stick === "right" ? "right" : "left";
  x = Math.max(-1, Math.min(1, Number(x) || 0));
  y = Math.max(-1, Math.min(1, Number(y) || 0));

  const base = stick === "left" ? 0 : 2;
  const packet = {
    gamepad_abs: [
      { axis: base, value: Math.round(x * 32767) },
      { axis: base + 1, value: Math.round(y * 32767) }
    ]
  };
  return send(gamepadSocket, "ms.gamepad.control", packet, stick + " stick", "axis");
}

app.get("/api/status", (_req, res) => res.json(status()));

app.post("/api/connect", (req, res) => {
  const body = req.body || {};
  if (body.host !== undefined) config.host = String(body.host).trim();
  if (body.port !== undefined) config.port = Number(body.port) || 8002;
  if (body.token !== undefined && body.token !== "") config.token = String(body.token).trim();

  if (!config.host || !Number.isInteger(config.port) ||
      config.port < 1 || config.port > 65535) {
    return res.status(400).json({ ok: false, error: "Enter a valid TV host and port." });
  }
  connectTV();
  res.json({ ok: true, status: status() });
});

app.post("/api/disconnect", (_req, res) => {
  manualClose = true;
  clearTimeout(reconnectTimer);
  closeSockets();
  setState("disconnected");
  res.json({ ok: true });
});

app.post("/api/input", (req, res) => {
  const key = String(req.body?.key || "").toUpperCase();
  const result = inputButton(key, req.body?.pressed !== false);
  res.status(result.ok ? 200 : 503).json(result);
});

app.post("/api/axis", (req, res) => {
  const result = inputAxis(req.body?.stick, req.body?.x, req.body?.y);
  res.status(result.ok ? 200 : 503).json(result);
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "samsung-xbox-gamepad-bridge", ...status() });
});

phoneWss.on("connection", socket => {
  clients.add(socket);
  socket.send(JSON.stringify({ type: "status", status: status() }));

  socket.on("message", raw => {
    try {
      const message = JSON.parse(raw.toString());
      let result;
      if (message.type === "button") {
        result = inputButton(message.key, message.pressed !== false);
      } else if (message.type === "axis") {
        result = inputAxis(message.stick, message.x, message.y);
      } else {
        return;
      }
      socket.send(JSON.stringify({ type: "input_result", ...result }));
    } catch {
      socket.send(JSON.stringify({ type: "error", error: "Invalid input packet." }));
    }
  });

  socket.on("close", () => clients.delete(socket));
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("Samsung Xbox Gamepad: http://127.0.0.1:" + PORT);
  console.log("LAN: http://<phone-ip>:" + PORT);
  if (config.token) connectTV();
  else setState("needs_config", "Set TV_TOKEN or enter it in Settings.");
});
