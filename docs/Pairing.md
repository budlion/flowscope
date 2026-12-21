# FlowScope 3.0.0 · Device pairing

[中文](Pairing.zh-CN.md)

If you already paired devices in Preview 1, retain the database and the existing management key. Skip key issuance during the upgrade.

Back up the SQLite relay and deploy all five server Python modules plus index.html together. Reuse the original configuration directory. Never re-initialize a live database. Existing reporters and readers still work. The relay adds two tables at startup. Only on first setup, run the following once as the relay user to issue the management credential.

    ./flowscope server pairing-owner --web-origin https://sync.example.org

Transfer the owner file privately to one trusted Mac, iPhone or iPad. Enter the exact host and port, open 设备与授权 and import the file. Reissuing invalidates the old management key and pending invitations. It does not revoke viewers. Choose 添加设备, scan the QR inside FlowScope or type the eight digits on the new viewer. Check the server and compare the six confirmation digits on both devices. Only approve known requests. Codes expire in two minutes. Use 撤销 to block a paired device on its next read. Authorization covers every reported project. New viewers cannot publish, rename or manage devices.

The hosted site grants a 30-minute browser session without passing a viewer bearer token to scripts. The local Web viewer shares a user-only configuration with CLI and MCP. Linux users can run ./flowscope pair --host sync.example.org. Mac and iOS store new native HTTPS grants locally in Keychain, separate from the CLI. A previous reader.json can still be imported from 高级设置. Existing CLI files remain intact.

Use a linked iCloud Drive profile for address-only discovery. For automatic discovery configure Apple iCloud Key-value storage on both signed targets with the same identifier. See iPad/Discovery.entitlements. Set FLOWSCOPE_KVS_BUNDLE_ID and use a matching provisioning profile, plus FLOW_CLOUD_DISCOVERY=YES on iOS. Local ad hoc and simulator builds use the linked file path instead. No secret goes to iCloud.

To roll back, revoke grants that must not survive a later upgrade, then stop the candidate and restore the old software. Do not restore stale authorization data.
