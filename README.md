# Samsung xCloud Virtual Gamepad

Phone-first Xbox-layout controller bridge for Samsung Tizen TVs and Xbox Cloud Gaming / OpenXCloud.

## Run in Termux

```sh
pkg update -y
pkg install nodejs-lts git -y
git clone https://github.com/MohammedRiyashB/samsunggamepad.git
cd samsunggamepad
npm install
npm start
```

Open `http://127.0.0.1:8787` on the phone. Enter the TV IP and current TV channel token in Settings.

## Input paths

- Samsung gamepad channel: `samsung.gamepad.control`; `ms.gamepad.control` with `gamepad_key`. A/B/X/Y are the buttons previously confirmed by the user in Fortnite.
- Samsung remote channel: `samsung.remote.control`; D-pad uses the verified `SendRemoteKey` Press/Release envelope and `KEY_UP/DOWN/LEFT/RIGHT`.
- Analog axes use the Samsung `SendGamepadMove` / `gamepad_abs` route and signed 16-bit axis values (left X/Y 0x00/0x01; right X/Y 0x03/0x04). This payload encoding is firmware-dependent and MUST be tested on the target UA32T4310BKXXL; connection success does not prove axis delivery.

The backend opens both channels and reports packet telemetry. It never stores the TV token on disk. Do not commit a TV token or expose the bridge to the public internet.

## Notes

The TV's `ms.gamepad.control` channel is separate from the remote-control channel. The remote-control gamepad move handler is based on reverse-engineered Samsung protocol strings; Samsung does not publish a stable third-party WebSocket axis schema. The current analog packet is therefore an implementation candidate, not a claim of confirmed Fortnite analog support. If the target firmware rejects it, capture its response and update the encoder from observed device behavior.

## Safety

Use only on your trusted local network. The bridge disables TLS certificate validation for the TV's local self-signed certificate.
