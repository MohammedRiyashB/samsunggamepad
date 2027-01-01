# SWEEP GAMEPAD

Landscape Xbox-style virtual controller for Samsung Tizen TVs. The phone sends input over the TV's local Samsung WebSocket channels so compatible TV apps, including OpenXCloud, can read it through the TV's gamepad input stack.

## Install and run in Termux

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
- Left and right analog sticks (4 axes)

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

LT and RT currently have digital press controls. Progressive analog trigger pressure, trigger resistance, and TV-to-phone rumble are not yet implemented because the Samsung Tizen 5.5 WebSocket input schema and a reverse feedback path have not been verified on the target TV.

## Samsung TV and OpenXCloud input path

OpenXCloud's Tizen build uses the TV's HTML5/Emscripten Gamepad API. This project therefore sends input to the Samsung TV gamepad channel instead of trying to create a fake browser Gamepad object on the phone.

The bridge opens:
- samsung.gamepad.control for the virtual gamepad input path.
- samsung.remote.control as the TV remote channel and connection-status path.

The only input that was confirmed in the original target-TV session was the A/B/X/Y face-button path. The upgraded D-pad, stick axes, Guide, shoulder, trigger, and stick-click paths still require live validation on the exact UA32T4310BKXXL / Tizen 5.5 firmware and inside Fortnite/OpenXCloud.

The current axis candidate uses four standard axes (left X/Y and right X/Y) with signed 16-bit values through ms.gamepad.control / gamepad_abs. Samsung publishes the standard gamepad shape (four axes and up to 17 buttons), but that does not guarantee this private WebSocket packet schema is identical across all TV firmware releases. A successful WebSocket connection is not proof that a control reaches the game.

## Important safety

- Keep the phone and TV on the same trusted local Wi-Fi/hotspot.
- Do not expose this bridge to the public internet.
- Never publish your current TV token or screenshots containing it.
- The bridge accepts a self-signed local TV TLS certificate by disabling certificate validation for that TV connection only.
- Do not commit TV_TOKEN, private IPs, account details, or raw connection logs.

## Current verification status

The repository code and UI are upgraded, but physical input verification still needs to happen on the user's Samsung Tizen 5.5 TV. In particular, analog axis delivery, D-pad mapping, key release behaviour, and analog trigger values must be tested before calling the controller fully hardware-compatible.
