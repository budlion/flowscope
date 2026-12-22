# Deploying RelayComb 5.0.3

[简体中文](Migration.zh-CN.md)

For 5.0.2 installations, update the standalone app or the hub serving the viewer. The preview uses the existing data policy. No new pairing or database migration is required. For asynchronous Claude Code links and improved summaries, upgrade the reporter too. For direct SSH, rerun `Remote.command`. To roll back, restore the previous app or hub image and retain the current state directory.

Already on RelayComb 5.0.1? Keep the existing service settings, device pairings and data. Update the hub, restart the reporter from the new source directory with the same environment, then update the viewers. Earlier app identities require the following migration.

1. **Hub.** For an existing installation, back up the live database with `sudo sh hub backup`. Record the image, proxy and settings. Follow UPGRADE.md in the server archive. Use the initialized state directory with one running hub. Keep your authorization records and opt-in settings. Avoid issuing new owner or reader credentials. Configure a single trusted HTTPS origin with `--web-origin https://sync.example.org`. Forward the original Host and HTTPS scheme. Verify the certificate and the RelayComb product name at `/v1/health` before moving devices.
2. **Reporter.** Disable automatic startup and stop the previous service before enabling another. Keep a private backup. Place the complete configuration under `~/.config/relaycomb` with owner-only access or set `RELAYCOMB_CONFIG_DIR`. Preserve device ID, local writer endpoint and tunnel. Check the HTTPS viewer URL and use only `RELAYCOMB_*` environment variables for product settings. Run `./relaycomb service enable --now` and `./relaycomb service status`. Verify a single fresh snapshot from the device. Reinstall any CLI wrappers, SSH helpers and MCP plugins in use.
3. **Viewers.** Use the new URL to sign in. Quit the previous app and install the notarized Mac DMG manually. The Mac app (`app.relaycomb.macos`) has its own update signature and supports automatic updates within RelayComb. iPhone and iPad use `app.relaycomb`. Pair again or import an authorized file. Keep management credentials private and local. Confirm management access before retiring the previous installation. The simulator archive runs only in Simulator.

Keep the prior apps, settings, image and database backup for recovery. To roll back, stop the new services before restoring previous definitions and proxy settings. Preserve the latest access revocations and check device privileges again.
