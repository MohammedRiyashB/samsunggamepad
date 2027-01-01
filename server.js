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
const stats = { sent: 0, failed: 0, lastInput: "", lastAt: 0 };

app.use(express.json({ limit: "32kb" }));
app.use(express.static(path.join(__dirname, "public")));

function status() {
  return { tvState: state, tvHost: config.host, tvPort: config.port,
    tokenConfigured: Boolean(config.token), tvError: errorText,
    phoneClients: clients.size, stats };
}
function broadcast(data) {
  const packet = JSON.stringify(data);
  for (const client of clients) if (client.readyState === WebSocket.OPEN) client.send(packet);
}
function setState(next, error = "") {
  state = next; errorText = error; broadcast({ type: "status", status: status() });
}
function wsUrl(channel) {
  const name = Buffer.from(DEVICE_NAME, "utf8").toString("base64");
  return `wss://${config.host}:${config.port}/api/v2/channels/${channel}?name=${encodeURIComponent(name)}&token=${encodeURIComponent(config.token)}`;
}
function closeSockets() {
  for (const s of [gamepadSocket, remoteSocket]) {
    if (s) { try { s.removeAllListeners(); s.close(); } catch {} }
  }
  gamepadSocket = remoteSocket = null;
}
function connectTV() {
  clearTimeout(reconnectTimer);
  if (!config.host || !config.token) return setState("needs_config", "Enter the TV IP and channel token.");
  manualClose = false; closeSockets(); setState("connecting");
  let opened = 0;
  const onOpen = () => { opened++; if (opened === 2) setState("connected"); };
  const onMessage = (data) => {
    const raw = data.toString();
    broadcast({ type: "tv_message", data: raw });
    try {
      const m = JSON.parse(raw);
      if (m.event === "ms.channel.unauthorized" || m.event === "ms.channel.disconnect") setState("error", m.event);
    } catch {}
  };
  const onClose = (code, reason) => {
    if (manualClose) return;
    setState("disconnected", reason?.toString() || `TV socket closed (${code})`);
    clearTimeout(reconnectTimer); reconnectTimer = setTimeout(connectTV, 3500);
  };
  for (const channel of ["samsung.gamepad.control", "samsung.remote.control"]) {
    const socket = new WebSocket(wsUrl(channel), { rejectUnauthorized: false, handshakeTimeout: 7000 });
    if (channel === "samsung.gamepad.control") gamepadSocket = socket; else remoteSocket = socket;
    socket.on("open", onOpen);
    socket.on("message", onMessage);
    socket.on("error", e => { setState("error", e.message); });
    socket.on("close", onClose);
  }
}
function send(socket, method, params, label) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    stats.failed++; return { ok: false, error: "TV channel is not connected." };
  }
  socket.send(JSON.stringify({ method, params }));
  stats.sent++; stats.lastInput = label; stats.lastAt = Date.now();
  broadcast({ type: "telemetry", stats });
  return { ok: true };
}
const DPAD = { UP:"KEY_UP", DOWN:"KEY_DOWN", LEFT:"KEY_LEFT", RIGHT:"KEY_RIGHT" };
const VALID_KEYS = new Set(["A","B","X","Y","LB","RB","LT","RT","START","BACK","L3","R3"]);
function inputButton(key, pressed) {
  key = String(key || "").toUpperCase();
  if (DPAD[key]) {
    return send(remoteSocket, "ms.remote.control", {
      Cmd: pressed ? "Press" : "Release", DataOfCmd: DPAD[key],
      Option: "false", TypeOfRemote: "SendRemoteKey"
    }, key + (pressed ? " down" : " up"));
  }
  if (!VALID_KEYS.has(key)) return { ok:false, error:"Unsupported button." };
  // The gamepad channel is the path verified in the user's Fortnite test.
  if (!pressed) return { ok:true, queued:false };
  return send(gamepadSocket, "ms.gamepad.control", { gamepad_key:key }, key);
}
function inputAxis(stick, x, y) {
  stick = stick === "right" ? "right" : "left";
  x = Math.max(-1, Math.min(1, Number(x) || 0));
  y = Math.max(-1, Math.min(1, Number(y) || 0));
  // Samsung firmware exposes SendGamepadMove / gamepad_abs. Values are signed
  // 16-bit axes: left X/Y = 0x00/0x01, right X/Y = 0x03/0x04.
  const base = stick === "left" ? 0x00 : 0x03;
  const packet = { TypeOfRemote:"SendGamepadMove",
    gamepad_abs: [{ axis:base, value:Math.round(x*32767) },
                  { axis:base+1, value:Math.round(-y*32767) }] };
  return send(remoteSocket, "ms.remote.control", packet, stick + " stick");
}

app.get("/api/status", (_req,res)=>res.json(status()));
app.post("/api/connect", (req,res)=>{
  const {host,port,token}=req.body||{};
  if(host!==undefined) config.host=String(host).trim();
  if(port!==undefined) config.port=Number(port)||8002;
  if(token!==undefined && token!=="") config.token=String(token).trim();
  if(!config.host || !Number.isInteger(config.port) || config.port<1 || config.port>65535)
    return res.status(400).json({ok:false,error:"Enter a valid TV host and port."});
  connectTV(); res.json({ok:true,status:status()});
});
app.post("/api/disconnect", (_req,res)=>{
  manualClose=true; clearTimeout(reconnectTimer); closeSockets(); setState("disconnected"); res.json({ok:true});
});
app.post("/api/input", (req,res)=>{
  const key=String(req.body?.key||"").toUpperCase();
  const result=inputButton(key, req.body?.pressed !== false);
  res.status(result.ok?200:503).json(result);
});
app.post("/api/axis", (req,res)=>{
  const result=inputAxis(req.body?.stick,req.body?.x,req.body?.y);
  res.status(result.ok?200:503).json(result);
});
app.get("/health",(_req,res)=>res.json({ok:true,service:"samsung-xcloud-gamepad-bridge",...status()}));

phoneWss.on("connection", socket=>{
  clients.add(socket); socket.send(JSON.stringify({type:"status",status:status()}));
  socket.on("message", raw=>{
    try {
      const m=JSON.parse(raw.toString());
      let result;
      if(m.type==="button") result=inputButton(m.key,m.pressed!==false);
      else if(m.type==="axis") result=inputAxis(m.stick,m.x,m.y);
      else return;
      socket.send(JSON.stringify({type:"input_result",...result}));
    } catch { socket.send(JSON.stringify({type:"error",error:"Invalid input packet."})); }
  });
  socket.on("close",()=>clients.delete(socket));
});
server.listen(PORT,"0.0.0.0",()=>{
  console.log(`Samsung xCloud Gamepad: http://127.0.0.1:${PORT}`);
  console.log(`LAN: http://<phone-ip>:${PORT}`);
  if(config.token) connectTV(); else setState("needs_config","Set TV_TOKEN or enter it in Settings.");
});
