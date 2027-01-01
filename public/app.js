"use strict";

const $ = id => document.getElementById(id);
const settingsDialog = $("settings");
const calibrationDialog = $("calibration");

let socket = null;
let currentStatus = {};
let calibration = {
  deadzone: 0.08,
  leftSensitivity: 1,
  rightSensitivity: 1,
  invertY: false,
  haptics: true
};

const api = async (url, body) => {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Request failed");
  return data;
};

// Prefer the persistent phone WebSocket for controller input. HTTP remains a
// fallback while the socket is reconnecting.
function sendInput(packet, fallback) {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(packet));
    return;
  }
  fallback().catch(error => feedback(error.message));
}

function feedback(message) {
  $("feedback").textContent = message;
}

function loadCalibration() {
  try {
    const saved = JSON.parse(localStorage.getItem("sweep-gamepad-calibration") || "null");
    if (saved && typeof saved === "object") calibration = { ...calibration, ...saved };
  } catch {}
  renderCalibration();
}

function saveCalibration() {
  localStorage.setItem("sweep-gamepad-calibration", JSON.stringify(calibration));
  renderCalibration();
}

function renderCalibration() {
  $("deadzone").value = Math.round(calibration.deadzone * 100);
  $("deadzoneValue").textContent = Math.round(calibration.deadzone * 100) + "%";
  $("leftSensitivity").value = Math.round(calibration.leftSensitivity * 100);
  $("leftSensitivityValue").textContent = calibration.leftSensitivity.toFixed(2) + "×";
  $("rightSensitivity").value = Math.round(calibration.rightSensitivity * 100);
  $("rightSensitivityValue").textContent = calibration.rightSensitivity.toFixed(2) + "×";
  $("invertY").checked = Boolean(calibration.invertY);
  $("haptics").checked = Boolean(calibration.haptics);
}

function setCalibrationValue(key, value) {
  calibration[key] = value;
  saveCalibration();
}

function renderStatus(status) {
  currentStatus = status;
  const connected = status.tvState === "connected";
  $("dot").className = "dot " + (connected ? "online" : status.tvState === "error" ? "bad" : "");
  const channels = status.channels || {};
  $("connectionText").textContent = connected
    ? "SAMSUNG GAMEPAD CHANNEL READY"
    : status.tvState === "connecting"
      ? "CONNECTING TO TV…"
      : status.tvState === "awaiting_tv_ready"
        ? "WAITING FOR SAMSUNG CHANNEL READY…"
        : status.tvState === "unverified"
          ? "GAMEPAD INPUT NOT VERIFIED"
          : status.tvState === "needs_config"
            ? "TV SETUP REQUIRED"
            : "TV DISCONNECTED";
  const gamepadState = channels.gamepadReady
    ? "READY"
    : channels.gamepad
      ? "SOCKET OPEN · UNVERIFIED"
      : "OFFLINE";
  const remoteState = channels.remoteReady
    ? "READY"
    : channels.remote
      ? "SOCKET OPEN"
      : "OFFLINE";
  const eventText = channels.gamepadLastEvent || "NO TV EVENT";
  $("connectionSub").textContent =
    (status.tvError ? status.tvError + " · " : "") +
    (status.tvHost || "TV") + ":" + (status.tvPort || 8002) +
    " · GAMEPAD " + gamepadState +
    " · REMOTE " + remoteState +
    " · LAST EVENT " + eventText;
  if (status.stats) {
    $("sentCount").textContent = status.stats.sent || 0;
    $("axisCount").textContent = status.stats.axes || 0;
    $("lastInput").textContent = status.stats.lastInput || "—";
  }
}

async function refresh() {
  try {
    renderStatus(await api("/api/status"));
  } catch (error) {
    feedback(error.message);
  }
}

function haptic(kind = "tap") {
  if (!calibration.haptics || typeof navigator.vibrate !== "function") return;
  const patterns = {
    tap: 8,
    face: 12,
    shoulder: 16,
    trigger: [12, 20, 12],
    menu: 18
  };
  navigator.vibrate(patterns[kind] || patterns.tap);
}

function sendButton(key, pressed = true) {
  sendInput(
    { type: "button", key, pressed },
    () => api("/api/input", { key, pressed })
  );
  if (pressed) {
    haptic(key === "LT" || key === "RT" ? "trigger" :
      key === "START" || key === "BACK" || key === "GUIDE" ? "menu" :
        key === "LB" || key === "RB" ? "shoulder" : "face");
  }
}

function sendAxis(stick, x, y) {
  sendInput(
    { type: "axis", stick, x, y },
    () => api("/api/axis", { stick, x, y })
  );
}

function sendTrigger(side, value) {
  sendInput(
    { type: "trigger", side, value },
    () => api("/api/trigger", { side, value })
  );
}

function calibratedAxis(x, y, stick) {
  const magnitude = Math.min(1, Math.hypot(x, y));
  const deadzone = Math.max(0, Math.min(0.35, calibration.deadzone));
  if (magnitude <= deadzone) return { x: 0, y: 0 };

  const sensitivity = stick === "left"
    ? calibration.leftSensitivity
    : calibration.rightSensitivity;
  const scaledMagnitude = Math.min(1, ((magnitude - deadzone) / (1 - deadzone)) * sensitivity);
  const scale = scaledMagnitude / (magnitude || 1);
  return {
    x: Math.max(-1, Math.min(1, x * scale)),
    y: Math.max(-1, Math.min(1, y * scale * (calibration.invertY ? -1 : 1)))
  };
}

function bindButton(element) {
  const key = element.dataset.key;
  let down = false;

  const press = event => {
    event.preventDefault();
    if (down) return;
    down = true;
    element.classList.add("pressed");
    if (element.setPointerCapture) element.setPointerCapture(event.pointerId);
    sendButton(key, true);
  };

  const release = () => {
    if (!down) return;
    down = false;
    element.classList.remove("pressed");
    sendButton(key, false);
  };

  element.addEventListener("pointerdown", press);
  ["pointerup", "pointercancel", "lostpointercapture"].forEach(type => {
    element.addEventListener(type, release);
  });
  element.addEventListener("contextmenu", event => event.preventDefault());
}

document.querySelectorAll("[data-key]").forEach(bindButton);

function bindTrigger(element) {
  const side = element.dataset.trigger;
  const fill = element.querySelector(".trigger-fill");
  const valueLabel = element.querySelector(".trigger-value");
  let active = false;
  let lastSent = 0;
  let lastHaptic = false;

  function paint(value) {
    const percent = Math.round(value * 100);
    fill.style.transform = "scaleX(" + value + ")";
    valueLabel.textContent = percent + "%";
    element.setAttribute("aria-valuenow", String(percent));
    element.classList.toggle("trigger-active", value > 0.02);
  }

  function update(event) {
    if (!active) return;
    const rect = element.getBoundingClientRect();
    const value = Math.max(0, Math.min(1, 1 - (event.clientY - rect.top) / rect.height));
    paint(value);
    if (value > 0.04 && !lastHaptic) haptic("trigger");
    lastHaptic = value > 0.04;
    const now = performance.now();
    if (now - lastSent >= 20 || value === 0 || value === 1) {
      lastSent = now;
      sendTrigger(side, value);
    }
  }

  function release() {
    if (!active) return;
    active = false;
    lastHaptic = false;
    paint(0);
    sendTrigger(side, 0);
  }

  element.addEventListener("pointerdown", event => {
    event.preventDefault();
    active = true;
    if (element.setPointerCapture) element.setPointerCapture(event.pointerId);
    update(event);
  });
  element.addEventListener("pointermove", update);
  element.addEventListener("pointerup", release);
  element.addEventListener("pointercancel", release);
  element.addEventListener("lostpointercapture", release);
  element.addEventListener("keydown", event => {
    if (!["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const current = Number(element.getAttribute("aria-valuenow") || 0) / 100;
    const next = event.key === "Home" ? 0 :
      event.key === "End" ? 1 :
        Math.max(0, Math.min(1, current + (event.key === "ArrowUp" || event.key === "ArrowRight" ? 0.05 : -0.05)));
    paint(next);
    sendTrigger(side, next);
  });
  element.addEventListener("keyup", event => {
    if (["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft"].includes(event.key)) {
      event.preventDefault();
      paint(0);
      sendTrigger(side, 0);
    }
  });
}

document.querySelectorAll("[data-trigger]").forEach(bindTrigger);

function bindStick(id, name) {
  const element = $(id);
  const knob = element.querySelector(".knob");
  let active = false;
  let lastSend = 0;

  function move(event) {
    if (!active) return;
    const rect = element.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    let dx = event.clientX - centerX;
    let dy = event.clientY - centerY;
    const radius = Math.min(rect.width, rect.height) * 0.34;
    const length = Math.hypot(dx, dy);

    if (length > radius) {
      dx = dx / length * radius;
      dy = dy / length * radius;
    }

    knob.style.transform = "translate(" + dx + "px, " + dy + "px)";
    const rawX = Math.max(-1, Math.min(1, dx / radius));
    const rawY = Math.max(-1, Math.min(1, dy / radius));
    const axis = calibratedAxis(rawX, rawY, name);
    const now = performance.now();
    if (now - lastSend >= 18) {
      lastSend = now;
      sendAxis(name, axis.x, axis.y);
    }
  }

  function reset() {
    if (!active) return;
    active = false;
    knob.style.transform = "translate(0, 0)";
    sendAxis(name, 0, 0);
  }

  element.addEventListener("pointerdown", event => {
    event.preventDefault();
    active = true;
    if (element.setPointerCapture) element.setPointerCapture(event.pointerId);
    haptic("tap");
    move(event);
  });
  element.addEventListener("pointermove", move);
  element.addEventListener("pointerup", reset);
  element.addEventListener("pointercancel", reset);
  element.addEventListener("lostpointercapture", reset);
}

bindStick("leftStick", "left");
bindStick("rightStick", "right");

function openSettings() {
  $("host").value = currentStatus.tvHost || localStorage.getItem("sweep-gamepad-tv-host") || "10.97.167.198";
  $("port").value = currentStatus.tvPort || localStorage.getItem("sweep-gamepad-tv-port") || 8002;
  settingsDialog.showModal();
}

function openCalibration() {
  renderCalibration();
  calibrationDialog.showModal();
}

$("settingsOpen").addEventListener("click", openSettings);
$("settingsOpenDock").addEventListener("click", openSettings);
$("calibrateDock").addEventListener("click", openCalibration);
$("closeSettings").addEventListener("click", () => settingsDialog.close());
$("closeCalibration").addEventListener("click", () => calibrationDialog.close());

$("saveConnect").addEventListener("click", async () => {
  try {
    const result = await api("/api/connect", {
      host: $("host").value,
      port: Number($("port").value),
      token: $("token").value
    });
    $("token").value = "";
    localStorage.setItem("sweep-gamepad-tv-host", $("host").value.trim());
    localStorage.setItem("sweep-gamepad-tv-port", String(Number($("port").value) || 8002));
    settingsDialog.close();
    renderStatus(result.status);
    feedback("Connecting to Samsung gamepad + remote channels…");
  } catch (error) {
    feedback(error.message);
  }
});

$("reconnect").addEventListener("click", async () => {
  try {
    await api("/api/connect", {
      host: currentStatus.tvHost,
      port: currentStatus.tvPort
    });
    feedback("Reconnecting to TV…");
  } catch {
    openSettings();
  }
});

$("deadzone").addEventListener("input", event => {
  setCalibrationValue("deadzone", Number(event.target.value) / 100);
});
$("leftSensitivity").addEventListener("input", event => {
  setCalibrationValue("leftSensitivity", Number(event.target.value) / 100);
});
$("rightSensitivity").addEventListener("input", event => {
  setCalibrationValue("rightSensitivity", Number(event.target.value) / 100);
});
$("invertY").addEventListener("change", event => {
  setCalibrationValue("invertY", event.target.checked);
});
$("haptics").addEventListener("change", event => {
  setCalibrationValue("haptics", event.target.checked);
});
$("resetCalibration").addEventListener("click", () => {
  calibration = {
    deadzone: 0.08,
    leftSensitivity: 1,
    rightSensitivity: 1,
    invertY: false,
    haptics: true
  };
  saveCalibration();
  feedback("Stick calibration reset to default.");
});

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen({ navigationUI: "hide" });
      if (screen.orientation && screen.orientation.lock) {
        try {
          await screen.orientation.lock("landscape");
        } catch {}
      }
      feedback("Landscape fullscreen enabled.");
    } else {
      await document.exitFullscreen();
      if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
      feedback("Fullscreen closed.");
    }
  } catch {
    feedback("Use your browser menu to enter fullscreen, then rotate to landscape.");
  }
}

$("fullscreenBtn").addEventListener("click", toggleFullscreen);
document.addEventListener("fullscreenchange", () => {
  $("fullscreenBtn").textContent = document.fullscreenElement ? "EXIT FULLSCREEN" : "FULLSCREEN";
});

let socketRetryTimer = null;
let socketRetryDelay = 500;

function connectSocket() {
  if (socket && (socket.readyState === WebSocket.OPEN ||
      socket.readyState === WebSocket.CONNECTING)) return;

  const protocol = location.protocol === "https:" ? "wss" : "ws";
  const nextSocket = new WebSocket(protocol + "://" + location.host + "/ws");
  socket = nextSocket;

  nextSocket.onopen = () => {
    socketRetryDelay = 500;
    if (socketRetryTimer) clearTimeout(socketRetryTimer);
    socketRetryTimer = null;
    refresh();
  };

  nextSocket.onmessage = event => {
    try {
      const message = JSON.parse(event.data);
      if (message.type === "status") renderStatus(message.status);
      if (message.type === "telemetry" && message.stats) {
        $("sentCount").textContent = message.stats.sent || 0;
        $("axisCount").textContent = message.stats.axes || 0;
        $("lastInput").textContent = message.stats.lastInput || "—";
      }
      if (message.type === "input_result" && message.ok === false) {
        feedback(message.error || "TV input was rejected.");
      }
      if (message.type === "error") feedback(message.error || "Input socket error.");
    } catch {}
  };

  nextSocket.onclose = () => {
    if (socket === nextSocket) socket = null;
    if (!socketRetryTimer) {
      socketRetryTimer = setTimeout(() => {
        socketRetryTimer = null;
        connectSocket();
      }, socketRetryDelay);
      socketRetryDelay = Math.min(8000, socketRetryDelay * 1.7);
    }
  };

  nextSocket.onerror = () => {
    // onclose owns the retry so a single reconnect timer is maintained.
  };
}

loadCalibration();
connectSocket();
refresh();
setInterval(refresh, 4000);

function neutralizeControls() {
  fetch("/api/neutral", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
    keepalive: true
  }).catch(() => {});
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") neutralizeControls();
});
window.addEventListener("pagehide", neutralizeControls);

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
