# SWEEP GAMEPAD

Landscape Xbox-style virtual controller for Samsung Tizen TVs. The phone sends input over the TV's local Samsung WebSocket channels so compatible TV apps, including OpenXCloud, can read it through the TV's gamepad input stack.

## Install and run in Termux

Current package version: **2.1.0**.

\`\`\`sh
pkg update -y
pkg install nodejs-lts git -y
git clone https://github.com/MohammedRiyashB/samsunggamepad.git
cd samsunggamepad
npm install
npm start
\`\`\`

Open http://127.0.0.1:8787 on the phone. Open TV CONNECTION, enter the Samsung TV's local IP address, port 8002, and the current TV channel token. The token is kept in server memory; it is not saved in localStorage or committed to the repository.

For an existing clone:

\`\`\`sh
cd ~/samsunggamepad
git pull
npm install
npm start
\`\`\`

## Controller layout

The touch deck provides the 17 common Xbox-style controls:

- A, B, X, Y
- LB, RB, LT, RT
- View, Menu, Guide
- Left-stick click (L3), right-stick click (R3)
- D-pad Up, Down, Left, Right
- Left and right analog sticks (axes 0, 1, 3, 4), analog triggers LT/RT (axes 2, 5), and D-pad X/Y (axes 16, 17)

The app is tuned for landscape use. Use FULLSCREEN in the browser, or install it as a PWA from the browser's Add to Home screen option. The manifest requests fullscreen display and landscape orientation; the browser and Android version decide whether those requests can be honoured.

## Analog calibration

Open CALIBRATION in the dock to adjust:
- Radial stick deadzone (0-25%).
- Independent left and right stick sensitivity.
- Y-axis inversion.
- Phone haptic feedback toggle.

Calibration values are stored in this browser on this phone. TV connection tokens are not stored there.

## Haptics and triggers

Button taps and stick touches use the phone's browser vibration API when supported and permitted by Android/browser settings. This is phone-side touch feedback, not Xbox controller rumble.

LT and RT are pressure controls: touch near the upper edge for more pressure and slide vertically to adjust the value; release to return to zero. This uses Samsung's documented absolute-axis codes 0x02 and 0x05. The WebSocket envelope and value range remain unverified on this exact Tizen 5.5 TV. Trigger resistance and TV-to-phone rumble are not implemented.

## Samsung TV and OpenXCloud input path

OpenXCloud's Tizen build uses the TV's HTML5/Emscripten Gamepad API. This project therefore sends input to the Samsung TV gamepad channel instead of trying to create a fake browser Gamepad object on the phone.

The bridge opens:
- samsung.gamepad.control for the virtual gamepad input path.
- samsung.remote.control as the TV remote channel and connection-status path.

## V2 transport upgrade

V2 sends phone-to-bridge button, stick, and trigger packets over one persistent phone WebSocket instead of creating a separate HTTP request for every movement. HTTP endpoints remain as a fallback while the WebSocket reconnects. The phone socket uses bounded automatic reconnect backoff and reports bridge-side input errors in the UI. This reduces request overhead; it does not prove that the TV firmware accepts the private gamepad command envelope.

No controller input has been verified on the target UA32T4310BKXXL / Tizen 5.5 TV yet. A successful WebSocket open or a packet-sent counter is not proof that a virtual gamepad was created or that GamepadChecker received an event. The app now distinguishes a gamepad-channel lifecycle acknowledgement from a socket-only connection, and reports the last event received from the TV.

**OpenXCloud integration:** Keep the WebSocket device name at its default `Phone WiFi Gamepad`. The OpenXCloud Tizen adapter recognizes this label as the phone bridge and can consume its standard Xbox layout even on older Tizen builds that omit the Gamepad API `standard` mapping string (only when all 4 axes and 17 buttons are present). Input then flows through Samsung's TV Gamepad Service and W3C Gamepad API into OpenXCloud; Bluetooth HID and OpenXCloud Companion pairing are not part of this route. Implementation: [OpenXCloud PR #1](https://github.com/MohammedRiyashB/openxcloud/pull/1).

Axis code mapping follows Samsung's Gamepad Accessory table: left stick 0x00/0x01, LT 0x02, right stick 0x03/0x04, RT 0x05, and D-pad 0x10/0x11. The bridge sends signed 16-bit values in ms.gamepad.control / gamepad_abs. Samsung publishes these driver/platform codes, but not a stable public JSON schema for the private WebSocket command, so the envelope and axis value range must still be verified on this TV's firmware. A successful WebSocket connection is not proof that a control reaches the game.

## Important safety

- Keep the phone and TV on the same trusted local Wi-Fi/hotspot.
- Do not expose this bridge to the public internet.
- Never publish your current TV token or screenshots containing it.
- The bridge accepts a self-signed local TV TLS certificate by disabling certificate validation for that TV connection only.
- Do not commit TV_TOKEN, private IPs, account details, or raw connection logs.

## GamepadChecker compatibility note

Samsung's official Gamepad Accessory guide tells developers to connect a USB or Bluetooth gamepad to the TV before opening GamepadChecker. This project instead attempts the private Samsung MSF virtual-gamepad WebSocket channel. Samsung does not publish a stable public JSON schema for that private channel, so GamepadChecker enumeration and button delivery must be verified on the exact TV firmware. See the [Samsung Gamepad Accessory guide](https://developer.samsung.com/smarttv/accessory/gamepad.html).

## Current verification status

The bridge can report WebSocket transport status and Samsung channel lifecycle events, but it cannot independently inspect the TV's `/dev/uinput` device list or Gamepad API state. Do not treat `PACKETS SENT` as TV-side success. Full compatibility on UA32T4310BKXXL / Tizen 5.5 remains unverified until GamepadChecker visibly lists the controller and reacts to button and axis events.


## V3: W3C Gamepad + Samsung Tizen input diagnostics

V3 adds two separate native input adapters and a live diagnostics panel:

- **W3C Gamepad API on the phone:** listens for `gamepadconnected` / `gamepaddisconnected`, reads `navigator.getGamepads()`, uses the `length` property correctly, and reports controller ID, mapping, button count and axis count. A standard-mapped controller paired to the phone can drive the existing virtual deck bridge: ABXY, bumpers, View/Menu, stick clicks, D-pad, both sticks and analog LT/RT.
- **Gamepad vibration:** attempts `gamepad.vibrationActuator.playEffect("dual-rumble", ...)` when the connected controller exposes that capability. It is optional and silently unavailable on unsupported browsers/controllers. Phone haptics remain a separate feature.
- **Samsung Tizen TVInputDevice:** feature-detects `tizen.tvinputdevice`, reads supported keys, registers supported keys in batch and reports keydown activity when the page is running inside an eligible packaged Tizen TV application with the required privilege. A normal Android/phone browser will correctly report that this API is unavailable.
- **Lifecycle and safety:** releases mapped controls and neutralizes axes/triggers when the phone-side controller disconnects. It only selects the first connected standard-mapped controller for forwarding; unmapped controllers are reported but not guessed.

### Tizen packaged-app configuration

A sample `tizen-tv/config.xml` is included with the Samsung TV input-device privilege. This is a descriptor template for a separately packaged Tizen TV application, not something a normal hosted webpage or Android PWA can activate. The app still needs a valid Tizen application ID, signing certificate, package build and TV installation. Do not copy the sample ID into a production package without replacing it with your own valid ID.

### Important API boundary

The W3C Gamepad API reads controllers visible to the browser where SWEEP is running. When SWEEP is open on the phone, it reads a controller paired to the phone, not a controller attached to the TV. The Tizen TVInputDevice API reads supported TV remote key events inside a privileged TV app; it does not inject virtual HID/gamepad events. Samsung's public Gamepad API is also a read interface for a controller the TV has already enumerated. These APIs do not turn the existing private Samsung WebSocket channel into a documented public virtual-HID protocol.

The existing phone-to-TV `samsung.gamepad.control` WebSocket envelope remains firmware-dependent and must be tested on the target UA32T4310BKXXL / Tizen 5.5. The new diagnostics do not claim TV-side Gamepad API enumeration or GamepadChecker success unless independently observed.
