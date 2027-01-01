"use strict";

/*
 * SWEEP GAMEPAD V3 input adapters.
 * - W3C Gamepad API reads a physical controller paired with the PHONE browser.
 * - Tizen TVInputDevice reads keys inside a packaged Samsung TV web app.
 * These are separate APIs and neither grants system-wide HID injection.
 */
(() => {
  const byId = id => document.getElementById(id);
  const ui = {
    gamepad: byId("apiGamepadState"),
    gamepadDetail: byId("apiGamepadDetail"),
    tv: byId("apiTvInputState"),
    tvDetail: byId("apiTvInputDetail")
  };
  if (!ui.gamepad || !ui.tv) return;

  const previousButtons = new Map();
  let activeIndex = null;
  let lastAxisAt = 0;
  let lastTriggerAt = { LT: 0, RT: 0 };
  let lastTriggerValue = { LT: -1, RT: -1 };
  let tvApi = null;
  let registeredKeys = [];

  const buttonMap = [
    [0, "A"], [1, "B"], [2, "X"], [3, "Y"],
    [4, "LB"], [5, "RB"], [8, "BACK"], [9, "START"],
    [10, "L3"], [11, "R3"], [12, "UP"], [13, "DOWN"],
    [14, "LEFT"], [15, "RIGHT"]
  ];

  function rumble(gamepad) {
    const actuator = gamepad && gamepad.vibrationActuator;
    if (!actuator || typeof actuator.playEffect !== "function") return;
    try {
      const effect = actuator.playEffect("dual-rumble", {
        duration: 35, strongMagnitude: 0.25, weakMagnitude: 0.15
      });
      if (effect && typeof effect.catch === "function") effect.catch(() => {});
    } catch {}
  }

  function setButton(gamepad, index, key, pressed) {
    const id = gamepad.index + ":" + index;
    const wasPressed = previousButtons.get(id) || false;
    if (wasPressed === pressed) return;
    previousButtons.set(id, pressed);
    sendButton(key, pressed);
    if (pressed) rumble(gamepad);
  }

  function releaseAll(gamepad) {
    if (!gamepad) return;
    for (const [index, key] of buttonMap) {
      const id = gamepad.index + ":" + index;
      if (previousButtons.get(id)) sendButton(key, false);
      previousButtons.set(id, false);
    }
    sendTrigger("LT", 0);
    sendTrigger("RT", 0);
    lastTriggerValue.LT = 0;
    lastTriggerValue.RT = 0;
    sendAxis("left", 0, 0);
    sendAxis("right", 0, 0);
  }

  function pollGamepads() {
    let list = [];
    try {
      // length is a property, not a function. Filter sparse slots separately.
      const slots = navigator.getGamepads ? navigator.getGamepads() : [];
      list = Array.from(slots || []).filter(Boolean);
      const slotLength = Number(slots && slots.length) || 0;
      ui.gamepad.textContent = list.length
        ? list.length + " CONTROLLER" + (list.length === 1 ? "" : "S") + " CONNECTED"
        : "NO PHONE GAMEPAD DETECTED";
      if (activeIndex === null && list.length) activeIndex = list[0].index;
      if (activeIndex !== null && !list.some(g => g.index === activeIndex)) {
        const old = { index: activeIndex };
        releaseAll(old);
        activeIndex = list.length ? list[0].index : null;
      }
      const active = list.find(g => g.index === activeIndex);
      ui.gamepadDetail.textContent = "getGamepads().length = " + slotLength +
        " · connected = " + list.length +
        (active ? " · " + (active.id || "Unknown controller") + " · " +
          (active.mapping || "unmapped layout") + " · " + active.buttons.length +
          " buttons / " + active.axes.length + " axes" : "");
      if (!active || active.mapping !== "standard") return;

      buttonMap.forEach(([index, key]) => {
        const button = active.buttons[index];
        setButton(active, index, key, Boolean(button && (button.pressed || button.value > 0.55)));
      });

      for (const [index, side] of [[6, "LT"], [7, "RT"]]) {
        const button = active.buttons[index];
        const value = Math.max(0, Math.min(1, button ? Number(button.value) || 0 : 0));
        const now = performance.now();
        if (Math.abs(value - lastTriggerValue[side]) >= 0.015 ||
            ((value === 0 || value === 1) && value !== lastTriggerValue[side])) {
          if (now - lastTriggerAt[side] >= 16 || value === 0 || value === 1) {
            lastTriggerAt[side] = now;
            lastTriggerValue[side] = value;
            sendTrigger(side, value);
          }
        }
      }

      const now = performance.now();
      if (now - lastAxisAt >= 16) {
        lastAxisAt = now;
        const left = calibratedAxis(active.axes[0] || 0, active.axes[1] || 0, "left");
        const right = calibratedAxis(active.axes[2] || 0, active.axes[3] || 0, "right");
        sendAxis("left", left.x, left.y);
        sendAxis("right", right.x, right.y);
      }
    } catch (error) {
      ui.gamepad.textContent = "GAMEPAD API ERROR";
      ui.gamepadDetail.textContent = error.message || "Unable to read controller state.";
    }
    requestAnimationFrame(pollGamepads);
  }

  window.addEventListener("gamepadconnected", event => {
    activeIndex = event.gamepad.index;
    ui.gamepad.textContent = "GAMEPAD CONNECTED";
    ui.gamepadDetail.textContent = event.gamepad.id || "Controller connected; press a button to activate it.";
    rumble(event.gamepad);
  });

  window.addEventListener("gamepaddisconnected", event => {
    releaseAll(event.gamepad);
    if (activeIndex === event.gamepad.index) activeIndex = null;
    ui.gamepad.textContent = "GAMEPAD DISCONNECTED";
    ui.gamepadDetail.textContent = event.gamepad.id || "Controller removed.";
  });

  function setupTvInputDevice() {
    try {
      tvApi = window.tizen && window.tizen.tvinputdevice;
      if (!tvApi) {
        ui.tv.textContent = "NOT AVAILABLE IN THIS BROWSER";
        ui.tvDetail.textContent = "TVInputDevice is exposed to supported packaged Tizen TV applications, not ordinary phone webpages.";
        return;
      }
      const supported = tvApi.getSupportedKeys ? tvApi.getSupportedKeys() : [];
      registeredKeys = (supported || []).map(item => item.name).filter(Boolean);
      if (registeredKeys.length && tvApi.registerKeyBatch) {
        tvApi.registerKeyBatch(registeredKeys);
      }
      ui.tv.textContent = "TIZEN TVINPUTDEVICE AVAILABLE";
      ui.tvDetail.textContent = registeredKeys.length
        ? registeredKeys.length + " supported keys registered · listening for TV keydown"
        : "API detected · no additional supported keys returned";
      document.addEventListener("keydown", event => {
        ui.tvDetail.textContent = "Last TV/browser key: " + (event.key || event.keyCode) +
          " · registered keys: " + registeredKeys.length;
      }, true);
    } catch (error) {
      ui.tv.textContent = "TVINPUTDEVICE ERROR";
      ui.tvDetail.textContent = error.message || "API call failed or privilege is missing.";
    }
  }

  window.addEventListener("pagehide", () => {
    try {
      if (tvApi && tvApi.unregisterKeyBatch && registeredKeys.length) {
        tvApi.unregisterKeyBatch(registeredKeys);
      }
    } catch {}
  });

  setupTvInputDevice();
  if (typeof navigator.getGamepads === "function") {
    ui.gamepad.textContent = "WAITING FOR PHONE GAMEPAD";
    requestAnimationFrame(pollGamepads);
  } else {
    ui.gamepad.textContent = "W3C GAMEPAD API UNAVAILABLE";
    ui.gamepadDetail.textContent = "This browser does not expose navigator.getGamepads().";
  }
})();
