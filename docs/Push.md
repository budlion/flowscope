# Optional Apple push alerts

[中文](Push.zh-CN.md) · [iPhone and iPad signing](../iPad/README.md)

Remote alerts are off by default. The relay and the mobile app each need explicit configuration. Local notifications, the menu bar and foreground Live Activity updates work independently.

## Configure a private relay

1. Run a current RelayComb relay with an HTTPS web origin. Install an HTTP/2 build of `/usr/bin/curl` and current CA certificates in the relay environment.
2. Provision an [Apple push provider certificate](https://developer.apple.com/documentation/usernotifications/establishing-a-certificate-based-connection-to-apns) for the main app. Mount the PEM certificate and matching private key outside the web root and Git checkout. The unattended client needs a readable, unencrypted key. Give only the relay service user access to the key (mode 0400 or 0600). In the supplied container the service UID is 10001. Keep the mount read-only.
3. Pass these settings to the relay process, then restart the service. Use absolute paths visible inside its runtime. The topic must match the signed **main app** bundle ID.

```sh
RELAYCOMB_APNS_ENV=sandbox
RELAYCOMB_APNS_TOPIC=org.example.RelayComb
RELAYCOMB_APNS_CERT=/run/relaycomb/apns/certificate.pem
RELAYCOMB_APNS_KEY=/run/relaycomb/apns/private-key.pem
```

4. Enable the Push Notifications capability and sign with a matching provisioning profile. Set `RELAYCOMB_REMOTE_PUSH=YES` in the app. Use `RELAYCOMB_APS_ENVIRONMENT=development` with relay `sandbox`, or `production` on both sides. Install the signed build on a test device.
5. Sign in over HTTPS and opt into remote alerts from the mobile notification settings. The native client posts a device token directly to the relay. A 503 at subscription time means the provider is unavailable. A successful subscription only confirms local registration. Verify delivery on the device using the [Apple APNs workflow](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns).

## Scope and verification

The relay compares consecutive snapshots from each reporter. Start a synthetic task and publish a second snapshot with a newly failed or interrupted node, a new confirmation request, or new evidence of a workspace conflict, five retries or failed CI. An initial report and unchanged issues stay quiet. A new failing node on an already affected task can trigger a fresh alert. The alert counts tasks with new issues in that report. No titles, task IDs, node paths, names, raw events or credentials are in the alert. Apple receives the device token, app topic, notification and, on compatible clients, a random reference.

### Opening a notification

A 4.4 client on a compatible relay asks for notification references during subscription. When you tap a banner, the app posts the reference to the original HTTPS session using the existing native push endpoint. Each subscription keeps at most ten references in memory, each valid for ten minutes. The relay checks current access and whether the task and node still exist. Signing out or unsubscribing drops the references. A cold start without the original session cannot recover a route.

For example, if only `/root/review` fails on a sample task, tapping the alert opens that task and focuses the review node. Multiple new nodes in the same report open the task. Several affected tasks, an expired link or an older relay open the attention center when still connected. A missing or ambiguous node never selects a different branch.

### Optional background Live Activity

This is a separate opt-in for one live task. Configure normal push first. To enable the additional transport, set `RELAYCOMB_ACTIVITY_JWT` to the absolute path of an operator-rotated, short-lived APNs provider token file. Keep it outside the repository, readable only by the relay account (0400 or 0600), with exactly the token and no prefix. The relay reads it at send time and never generates or stores signing keys. Missing or invalid configuration leaves foreground updates available. The operator owns rotation and verification of the ActivityKit topic `<main-app-id>.push-type.liveactivity`.

In **实时活动与通知**, subscribe to remote alerts, select one task, then choose **显示实时活动并允许后台更新** and confirm. The app sends a separate ActivityKit token and the task ID to that relay. Apple receives this activity token, topic, counters and timestamps. The relay samples only new reports for this task, at most once a minute. The background attention count covers reported problem nodes and an additional task-level flag for engineering issues. Foreground analysis can also include derived issues such as inactivity. A snapshot goes stale after 90 seconds. No background polling or automatic activity start is enabled.

Switching tasks, replay, ending the activity or unsubscribing stops the local activity and requests deregistration. The server expires remaining registrations with the viewing session. Remove the optional token path and restart the relay to disable background updates. A successful registration confirms receipt by the relay only. Check actual alert and ActivityKit delivery separately on a signed test device.

### Session limits

Subscriptions are held in memory for the signed-in browser session, up to 30 minutes. The relay checks session validity and viewer authorization again before sending. It attempts at most one banner and one separately authorized activity update per minute per subscription and discards stale queued work. Alerts are best effort. Delivery failures do not stop collection. The provider uses immediate expiration to avoid APNs queueing. An in-flight notification may arrive after logout. Signing out, unsubscribing, revoking access or restarting the relay stops further alerts. Remove the four settings and restart to disable remote delivery.

For the supplied Dockerfile use --build-arg RELAYCOMB_PUSH=1 when building a push-enabled image. Regular images omit curl.
