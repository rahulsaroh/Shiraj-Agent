# Mobile Companion: Pairing, Transport & Security

Phase 7 (Mobile Companion Parity) security notes. The mobile app is a
companion client for the desktop WebUI server: it can view organization
status, send directives to the Root CEO, and approve/deny pending
shell/file actions. It never executes commands itself — every action goes
through the desktop main process, which enforces the same depth cap,
idempotency, approval policy, path jail, and audit logging as the desktop
renderer.

## Pairing

1. On desktop: Settings → WebUI → enable WebUI → **Show QR Code**.
2. In the mobile app (Organization-capable build): scan the QR code, or
   paste the QR login link on the connect screen.
3. The QR link carries a short-lived login token
   (WebUI `generate-qr-token`). The app exchanges it for a session and
   stores the refresh token in the OS keychain/keystore
   (`expo-secure-store`), never in plaintext storage or logs.
4. The WebSocket session is authenticated with that token
   (`Sec-WebSocket-Protocol: aionui-token, <token>`). Unauthenticated
   clients cannot call org providers or receive org events.

### Revocation (per-device)

- **Disconnect / change WebUI password** on desktop invalidates existing
  sessions server-side; the mobile app drops to the connect screen.
- **Revoke push tokens**: disable notifications on the device, or revoke
  server-side with the `org:revokeMobilePushToken` bridge provider.
  The desktop also auto-prunes tokens Expo reports as
  `DeviceNotRegistered`.
- There is no separate mobile credential to leak: revoking the WebUI
  session revokes the device.

## Transport

Default WebUI serves `ws://<host>:25808` on the LAN. Rules:

- **LAN only for plain `ws://`.** Do not port-forward 25808 to the
  internet in plaintext.
- For remote access, use one of:
  - **Tailscale / WireGuard** (recommended) — connect the phone to the
    tailnet and pair with the tailnet IP; traffic is encrypted by the VPN.
  - A **TLS-terminating reverse proxy** (Caddy, nginx, Cloudflare Tunnel)
    exposing `wss://` and proxying `/ws` upgrades to the local WebUI port.
- The desktop has a built-in Tailscale helper (Settings → WebUI →
  Tailscale section) that surfaces the tailnet URL/port.

## Approvals from mobile

- Approval requests are relayed by the main process to all authorized
  clients (`org:approval-request` bridge event) **and** pushed via Expo
  Push Service to registered devices (`orgMobilePush`).
- Decisions (`org:approval-decision`) are single-use per `requestId`,
  expire after 120s, and fail closed (deny) on timeout, invalid
  decision values, or unknown ids.
- Push payloads contain only kind/project/reason text — never command
  output, file contents, or secrets. The full command is shown in-app
  over the authenticated WebSocket before the user approves.
- Desktop Electron decisions keep the existing sender-bound check;
  remote decisions are accepted only from authenticated WebSocket
  clients (the same trust level as the WebUI session itself).

## Offline behavior

- Connection state is shown in the Organization tab; directives cannot
  be sent while offline (the create-task screen warns instead of
  silently queueing).
- Org status refreshes on reconnect and polls every 10s while connected;
  approval cards expire client-side at their `expiresAt`.

## Limits / known gaps

- Push delivery is best-effort (Expo Push Service); a device that is
  offline for a long time may receive the approval only as an in-app
  inbox item on reconnect — approvals expire after 120s by design
  (fail-closed), so time-sensitive actions should be approved from an
  online client.
- Budget/spend views are read-only placeholders on mobile; budget
  _enforcement_ lives in the desktop `orgBudgetGuard`.
