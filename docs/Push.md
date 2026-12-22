# Optional Apple push alerts

[中文](Push.zh-CN.md) · [iPhone and iPad signing](../iPad/README.md)

Remote alerts are off by default. The relay and the mobile app each need explicit configuration. Local notifications, the menu bar and foreground Live Activity updates work independently.

## Configure a private relay

1. Run a current FlowScope relay with an HTTPS web origin. Install an HTTP/2 build of `/usr/bin/curl` and current CA certificates in the relay environment.
2. Provision an [Apple push provider certificate](https://developer.apple.com/documentation/usernotifications/establishing-a-certificate-based-connection-to-apns) for the main app. Mount the PEM certificate and matching private key outside the web root and Git checkout. The unattended client needs a readable, unencrypted key. Give only the relay service user access to the key (mode 0400 or 0600). In the supplied container the service UID is 10001. Keep the mount read-only.
3. Pass these settings to the relay process, then restart the service. Use absolute paths visible inside its runtime. The topic must match the signed **main app** bundle ID.

```sh
FLOWSCOPE_APNS_ENV=sandbox
FLOWSCOPE_APNS_TOPIC=org.example.FlowScope
FLOWSCOPE_APNS_CERT=/run/flowscope/apns/certificate.pem
FLOWSCOPE_APNS_KEY=/run/flowscope/apns/private-key.pem
```

4. Enable the Push Notifications capability and sign with a matching provisioning profile. Set `FLOW_REMOTE_PUSH=YES` in the app. Use `FLOW_APS_ENVIRONMENT=development` with relay `sandbox`, or `production` on both sides. Install the signed build on a test device.
5. Sign in over HTTPS and opt into remote alerts from the mobile notification settings. The native client posts a device token directly to the relay. A 503 at subscription time means the provider is unavailable. A successful subscription only confirms local registration. Verify delivery on the device using the [Apple APNs workflow](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns).

## Scope and verification

The relay compares consecutive snapshots from each reporter. Start a synthetic task and publish a second snapshot with a newly failed or interrupted node, a new confirmation request, or new evidence of a workspace conflict, five retries or failed CI. Initial snapshots and already affected tasks are quiet. The alert contains the count of newly affected tasks across that report. No titles, paths, names, raw events or credentials are included. Apple receives the device token, app topic and notification.

Subscriptions are held in memory for the signed-in browser session, up to 30 minutes. The relay checks session validity and viewer authorization again before sending. It attempts at most one send per minute per subscription and discards stale queued work. Alerts are best effort. Delivery failures do not stop collection. The provider uses immediate expiration to avoid APNs queueing. An in-flight notification may arrive after logout. Signing out, unsubscribing, revoking access or restarting the relay stops further alerts. Remove the four settings and restart to disable remote delivery.

For the supplied Dockerfile use --build-arg FLOW_PUSH=1 when building a push-enabled image. Regular images omit curl.
