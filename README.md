# Samsung Virtual Gamepad

A phone-friendly Xbox-style controller UI with a Node.js bridge to the Samsung Tizen gamepad WebSocket channel.

## Target setup

- Phone: Android + Termux + Node.js 18+
- TV: Samsung Tizen TV on the same local network
- Channel: `/api/v2/channels/samsung.gamepad.control`
- Default port: `8002`

## Run in Termux

```bash
pkg update -y
pkg install nodejs-lts git -y
git clone https://github.com/MohammedRiyashB/samsunggamepad.git
cd samsunggamepad
npm install
npm start
```

Open `http://127.0.0.1:8787` on the phone. For another device on the same LAN, open `http://PHONE_IP:8787`.

## Connect the TV

1. Ensure the phone and TV can reach each other on the same local network.
2. Find the TV IP address.
3. Open **Settings** in the controller UI.
4. Enter TV IP, port `8002`, and the TV channel token if token authentication is enabled.
5. Tap **Save & Connect**.

You can also set environment variables before starting:

```bash
TV_HOST=10.0.0.10 TV_PORT=8002 TV_TOKEN=your_token npm start
```

The UI-entered token is kept in server memory and is not written to disk. Do not publish your TV token or commit it to Git.

## Current protocol scope

The bridge sends the Tizen gamepad-channel message:

```json
{"method":"ms.gamepad.control","params":{"gamepad_key":"A"}}
```

The A-button path was observed working on the target TV during earlier testing. Other key labels are mapped as common gamepad names but must be verified on the target firmware. Tizen channel support and app/game compatibility vary.

The sticks currently provide touch-responsive visual controls only. Raw analog axis forwarding is not enabled because the target TV's analog payload schema has not yet been verified. This avoids sending guessed protocol messages.

## Troubleshooting

- **TV disconnected:** verify IP, port 8002, TV power state, local network routing, and token.
- **Connects but buttons do nothing:** the TV channel may be connected while the foreground TV app does not accept gamepad input. Test A first.
- **Token errors:** retrieve the current token from your own TV connection workflow; never share it publicly.
- **Phone and TV on hotspot:** confirm the hotspot permits client-to-client traffic. Some phone hotspots isolate clients.

## Security

This is a local-network controller. Do not expose port 8787 to the public internet. The TV TLS certificate is self-signed on some models, so certificate verification is disabled for this local TV socket. Use only on a trusted LAN.
