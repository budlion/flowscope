"""Validate the sandboxed Mac target and optionally a built or exported app."""
import argparse
from pathlib import Path
import plistlib
import subprocess

ROOT = Path(__file__).resolve().parent
REQUIRED = {
    'com.apple.security.app-sandbox',
    'com.apple.security.network.client',
    'com.apple.security.files.user-selected.read-write',
    'com.apple.security.files.bookmarks.app-scope',
}


def check_entitlements(values):
    if any(values.get(key) is not True for key in REQUIRED):
        raise ValueError("Missing viewer sandbox permissions")
    for key in ('com.apple.security.get-task-allow', 'com.apple.security.network.server',
                'com.apple.security.automation.apple-events'):
        if values.get(key):
            raise ValueError("Unexpected capability: " + key)


def read(path):
    return plistlib.loads(path.read_bytes())


def verify(app, signed=False):
    contents = app / 'Contents'
    info = read(contents / 'Info.plist')
    if info['CFBundleIdentifier'] != 'app.relaycomb' or info['CFBundleSupportedPlatforms'] != ['MacOSX']:
        raise ValueError("Expected the macOS target of the shared App Store record")
    if any(key.startswith("SU") for key in info):
        raise ValueError("Disable self-updates for TestFlight")
    if not (contents / 'MacOS' / info['CFBundleExecutable']).is_file():
        raise ValueError("Missing viewer executable")
    resources = contents / 'Resources'
    for name in ['Demo.html', 'RelayComb.icns', 'PrivacyInfo.xcprivacy', 'LICENSE', 'NOTICE.txt']:
        if not (resources / name).is_file():
            raise ValueError("Missing " + name)
    if read(resources / 'PrivacyInfo.xcprivacy')['NSPrivacyTracking']:
        raise ValueError("Unexpected tracking declaration")
    if any(p.suffix in {'.py', '.pyc', '.command'} or p.name == 'Sparkle.framework'
           for p in contents.rglob('*')):
        raise ValueError("Unexpected updater or local helper")
    if signed:
        # Xcode signs the embedded profile and CodeResources at export time.
        # A private parent directory is sufficient to protect build outputs.
        for path in (app, *app.rglob('*')):
            if path.is_symlink():
                continue
            required = 0o005 if path.is_dir() or path == contents / 'MacOS' / info['CFBundleExecutable'] else 0o004
            if path.stat().st_mode & required != required:
                raise ValueError("Inaccessible installed resource: " + str(path.relative_to(app)))
        subprocess.run(['codesign', '--verify', '--strict', '--deep', str(app)], check=True)
        signed_data = subprocess.check_output(['codesign', '-d', '--entitlements', ':-', str(app)])
        entitlement = plistlib.loads(signed_data)
        check_entitlements(entitlement)
        profile = plistlib.loads(subprocess.check_output([
            'security', 'cms', '-D', '-i', str(contents / 'embedded.provisionprofile')]))
        if profile.get('ProvisionedDevices') or profile.get('ProvisionsAllDevices'):
            raise ValueError("Expected App Store Connect distribution")
        key = 'com.apple.application-identifier'
        expected = profile['TeamIdentifier'][0] + '.' + info['CFBundleIdentifier']
        if entitlement.get(key) != expected or profile['Entitlements'].get(key) != expected:
            raise ValueError("Unexpected signing identity")
    print("RelayComb Mac viewer", info['CFBundleShortVersionString'], info['CFBundleVersion'], "OK")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('app', type=Path)
    parser.add_argument('--signed', action='store_true', help='Check an expanded distribution package')
    args = parser.parse_args()
    check_entitlements(read(ROOT / 'Viewer.entitlements'))
    verify(args.app, args.signed)
