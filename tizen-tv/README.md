# SWEEP GAMEPAD — Samsung TV package template

This folder contains a **configuration template only** for a separate Samsung Tizen TV web application.

## Before building

1. Replace the example widget ID, Tizen application ID and package ID with identifiers assigned to your own Tizen signing profile.
2. Add the actual TV-side application files. The phone-hosted SWEEP GAMEPAD website is not automatically a Tizen TV package.
3. Keep the `http://tizen.org/privilege/tv.inputdevice` privilege in the packaged app descriptor.
4. Build and sign the TV package with a compatible Tizen Studio / Samsung TV extension and install it on the TV.
5. Run the app on the TV and inspect the diagnostics panel. The `tizen.tvinputdevice` API should only report available when the runtime and privilege support it.

## Important

The privilege enables supported TV remote key registration and key event reading. It does not grant arbitrary key injection, Bluetooth pairing control, access to private TV system services, or virtual HID/gamepad creation. A Tizen package must be signed and installed; placing this XML beside the hosted website has no effect on the website running in a phone browser.
