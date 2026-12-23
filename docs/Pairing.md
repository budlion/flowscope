# RelayComb 5.9.0 · Device pairing

[中文](Pairing.zh-CN.md)

Android viewers can [scan the same QR](../android/README.md#scan-to-sign-in) or enter the eight-digit code. Confirm the server and compare the six digits before approval. Android uses a temporary web session and cannot approve other devices.

If you already paired devices in Preview 1, retain the database and the existing management key. Skip key issuance during the upgrade.

Back up the SQLite relay and deploy all server Python modules plus index.html together. Reuse the original configuration directory. Never re-initialize a live database. Existing reporters and readers still work. The relay adds two tables at startup. Only on first setup, run the following once as the relay user to issue the management credential.

    ./relaycomb server pairing-owner --web-origin https://sync.example.org

Transfer the owner file privately to one trusted Mac, iPhone or iPad. Enter the exact host and port, open 设备与授权 and import the file. Reissuing invalidates the old management key and pending invitations. It does not revoke viewers. Choose 添加设备, scan the QR inside RelayComb or type the eight digits on the new viewer. Check the server and compare the six confirmation digits on both devices. Only approve known requests. Codes expire in two minutes. Use 撤销 to block a paired device on its next read. Authorization covers every reported project. New viewers cannot publish, rename or manage devices.

The hosted site grants a 30-minute browser session by default. On a private HTTPS device, choose 信任此设备 30 天 before requesting approval. The server grants this session without passing a viewer bearer token to scripts. The local Web viewer shares a user-only configuration with CLI and MCP. Linux users can run ./relaycomb pair --host sync.example.org. Mac and iOS store new native HTTPS grants locally in Keychain, separate from the CLI. A previous reader.json can still be imported from 高级设置. Existing CLI files remain intact.

### Troubleshooting on Apple devices

Keep the invitation open on the manager until you approve the matching digits. Closing it before approval cancels the invitation. Enter the eight digits only on the new viewer. A Mac with a saved reader for the same address can reconnect with the code field empty.

- For an invalid, expired or used code (410), create a fresh invitation. Each code works once and expires two minutes after creation.
- For access denied (401 or 403), check the exact HTTPS host, port and proxy settings. If pairing is unavailable, check whether the manager can add a device. Keep the management file on the manager.
- For a missing endpoint (404), check the address and relay version. Existing readers can be imported in Advanced.

### Address discovery

Use a linked iCloud Drive profile for address-only discovery. For automatic discovery configure Apple iCloud Key-value storage on both signed targets with the same identifier. See iPad/Discovery.entitlements. Set RELAYCOMB_KVS_BUNDLE_ID and use a matching provisioning profile, plus RELAYCOMB_CLOUD_DISCOVERY=YES on iOS. Local ad hoc and simulator builds use the linked file path instead. No secret goes to iCloud.

To roll back, revoke grants that must not survive a later upgrade, then stop the candidate and restore the old software. Do not restore stale authorization data.
