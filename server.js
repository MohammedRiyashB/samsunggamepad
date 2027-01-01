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
let channelReadyTimer = null;
let manualClose = false;
const tvChannels = {
  gamepad: { open: false, ready: false, lastEvent: "" },
  remote: { open: false, ready: false, lastEvent: "" }
};
const clients = new Set();
const dpadPressed = new Set();
const stats = { sent: 0, failed: 0, lastInput: "", lastAt: 0, axes: 0, buttons: 0, triggers: 0 };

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
      remote: Boolean(remoteSocket && remoteSocket.readyState === WebSocket.OPEN),
      gamepadReady: tvChannels.gamepad.ready,
      remoteReady: tvChannels.remote.ready,
      gamepadLastEvent: tvChannels.gamepad.lastEvent,
      remoteLastEvent: tvChannels.remote.lastEvent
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
  clearTimeout(channelReadyTimer);
  if (!config.host || !config.token) {
    setState("needs_config", "Enter the TV IP and channel token.");
    return;
  }

  manualClose = false;
  closeSockets();
  tvChannels.gamepad = { open: false, ready: false, lastEvent: "" };
  tvChannels.remote = { open: false, ready: false, lastEvent: "" };
  setState("connecting");
  let opened = 0;

  const onClose = (key, code, reason) => {
    tvChannels[key].open = false;
    tvChannels[key].ready = false;
    if (manualClose) return;
    setState("disconnected", reason?.toString() || "TV " + key + " socket closed (" + code + ")");
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connectTV, 3500);
  };

  for (const [channel, key] of [
    ["samsung.gamepad.control", "gamepad"],
    ["samsung.remote.control", "remote"]
  ]) {
    const socket = new WebSocket(wsUrl(channel), {
      rejectUnauthorized: false,
      handshakeTimeout: 7000
    });
    if (key === "gamepad") gamepadSocket = socket;
    else remoteSocket = socket;

    socket.on("open", () => {
      tvChannels[key].open = true;
      opened++;
      setState(tvChannels.gamepad.ready ? "connected" : opened === 2 ? "awaiting_tv_ready" : "connecting");
      if (opened === 2) {
        clearTimeout(channelReadyTimer);
        channelReadyTimer = setTimeout(() => {
          if (tvChannels.gamepad.open && !tvChannels.gamepad.ready) {
            setState(
              "unverified",
              "TV WebSocket opened, but Samsung sent no gamepad channel-ready event. Input delivery is not verified."
            );
          }
        }, 5000);
      }
    });

    socket.on("message", data => {
      let message;
      try {
        message = JSON.parse(data.toString());
      } catch {
        tvChannels[key].lastEvent = "non-JSON TV message";
        broadcast({ type: "tv_event", channel: key, event: tvChannels[key].lastEvent });
        return;
      }

      const eventName = typeof message.event === "string"
        ? message.event
        : typeof message.data?.event === "string"
          ? message.data.event
          : "TV message";
      tvChannels[key].lastEvent = eventName;

      if (eventName === "ms.channel.connect" || eventName === "ms.channel.ready") {
        tvChannels[key].ready = true;
        if (key === "gamepad") {
          clearTimeout(channelReadyTimer);
          setState("connected");
        } else {
          broadcast({ type: "status", status: status() });
        }
      } else if (eventName === "ms.channel.disconnect" ||
                 eventName === "ms.channel.unauthorized" ||
                 eventName === "ms.channel.timeOut" ||
                 eventName === "ms.error") {
        tvChannels[key].ready = false;
        setState("error", eventName);
      } else {
        broadcast({ type: "status", status: status() });
      }

      broadcast({ type: "tv_event", channel: key, event: eventName });
    });

    socket.on("error", error => {
      setState("error", key + ": " + error.message);
    });
    socket.on("close", (code, reason) => onClose(key, code, reason));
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
  if (kind === "trigger") stats.triggers++;
  stats.lastInput = label;
  stats.lastAt = Date.now();
  broadcast({ type: "telemetry", stats });
  return { ok: true };
}

/*
 * Standard Samsung TV gamepad layout:
 * EV_KEY: A/B/X/Y, LB/RB, L3/R3, Select, Start and Home.
 * EV_ABS: LX=0, LY=1, LT=2, RX=3, RY=4, RT=5, D-pad X=16, Y=17.
 * Samsung publishes these driver/platform codes. The WebSocket envelope below
 * remains a firmware-dependent candidate until confirmed on the target Tizen 5.5 TV.
 */
const DPAD = new Set(["UP", "DOWN", "LEFT", "RIGHT"]);
const VALID_KEYS = new Set([
  "A", "B", "X", "Y", "LB", "RB", "START", "BACK", "L3", "R3", "GUIDE"
]);

function inputDpad(key, pressed) {
  key = String(key || "").toUpperCase();
  if (!DPAD.has(key)) return { ok: false, error: "Unsupported D-pad direction." };
  if (pressed) dpadPressed.add(key);
  else dpadPressed.delete(key);

  const left = dpadPressed.has("LEFT");
  const right = dpadPressed.has("RIGHT");
  const up = dpadPressed.has("UP");
  const down = dpadPressed.has("DOWN");
  const x = left === right ? 0 : left ? -32767 : 32767;
  const y = up === down ? 0 : up ? -32767 : 32767;

  return send(gamepadSocket, "ms.gamepad.control", {
    gamepad_abs: [
      { axis: 0x10, value: x },
      { axis: 0x11, value: y }
    ]
  }, "D-pad " + (pressed ? key + " down" : key + " up"), "axis");
}

function inputButton(key, pressed) {
  key = String(key || "").toUpperCase();
  if (DPAD.has(key)) return inputDpad(key, pressed);
  if (!VALID_KEYS.has(key)) return { ok: false, error: "Unsupported Xbox button: " + key };
  if (!pressed) return { ok: true, queued: false, released: true };

  const tvKey = key === "GUIDE" ? "HOME" : key === "BACK" ? "SELECT" : key;
  return send(gamepadSocket, "ms.gamepad.control", { gamepad_key: tvKey }, key, "button");
}

function inputAxis(stick, x, y) {
  stick = stick === "right" ? "right" : "left";
  x = Math.max(-1, Math.min(1, Number(x) || 0));
  y = Math.max(-1, Math.min(1, Number(y) || 0));

  const base = stick === "left" ? 0x00 : 0x03;
  return send(gamepadSocket, "ms.gamepad.control", {
    gamepad_abs: [
      { axis: base, value: Math.round(x * 32767) },
      { axis: base + 1, value: Math.round(y * 32767) }
    ]
  }, stick + " stick", "axis");
}

function inputTrigger(side, value) {
  side = side === "RT" ? "RT" : "LT";
  value = Math.max(0, Math.min(1, Number(value) || 0));
  const axis = side === "LT" ? 0x02 : 0x05;
  return send(gamepadSocket, "ms.gamepad.control", {
    gamepad_abs: [{ axis, value: Math.round(value * 32767) }]
  }, side + " " + Math.round(value * 100) + "%", "trigger");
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

app.post("/api/trigger", (req, res) => {
  const result = inputTrigger(req.body?.side, req.body?.value);
  res.status(result.ok ? 200 : 503).json(result);
});

app.post("/api/neutral", (_req, res) => {
  dpadPressed.clear();
  const result = send(gamepadSocket, "ms.gamepad.control", {
    gamepad_abs: [
      { axis: 0x00, value: 0 }, { axis: 0x01, value: 0 },
      { axis: 0x02, value: 0 }, { axis: 0x03, value: 0 },
      { axis: 0x04, value: 0 }, { axis: 0x05, value: 0 },
      { axis: 0x10, value: 0 }, { axis: 0x11, value: 0 }
    ]
  }, "NEUTRAL", "axis");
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
      } else if (message.type === "trigger") {
        result = inputTrigger(message.side, message.value);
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
