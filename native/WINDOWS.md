# Windows workspace history

The [current Cloud and Local builds](WORKSPACE-TODO.md) start native Qt directly. Each has its own installer, app directory and shortcuts. The old WebView2 host and Private Sheets shortcut described below apply only to the earlier build.

## Previous Windows release

## Choose a workspace

1. Activate the app with the verified **OGD installer account** on this computer. Review the terms. This step checks the desktop license only.
2. Open **Lenlu BM** from Start for the website workspace. Use the business email, password and any required authenticator or recovery code from [Staff sign-in](https://bm.lenlu.me/staff). The app uses the same site and session rules as Edge, with its own browser profile. Choose **Remember me for 30 days** only on a trusted computer.
3. Use **Alt + Space** or right-click the title bar for Back, Staff workspace, Platform owner, Reload, Desktop license and Check for updates. Platform administrators use the website's owner portal. Business owners normally use Staff sign-in.
4. Open **Lenlu BM (Private Sheets)** only for an existing private workspace. It uses the native Qt client, its own operator directory and owner-paired spreadsheet. If a directory check fails, contact the workspace administrator. A website password reset cannot restore a private directory.

Website and private records, sessions and pending transactions are separate. Keep using the original workspace to reconcile open sales. Switching workspaces does not migrate records. Before uninstalling, verify that each workspace has synced. Never delete the app profile to resolve a login error while changes are pending.

## Build and verify

Use the Windows x64 MSVC 2022 Qt 6.8.3 kit with Multimedia, the Microsoft Edge WebView2 Evergreen Runtime, Microsoft.Web.WebView2 SDK 1.0.2903.40, CMake, Ninja, Node 24 and Inno Setup 6. The [desktop workflow](../.github/workflows/bm-desktop.yml) contains the commands. Use the MSVC developer shell and point `BM_WEBVIEW2_SDK` at the extracted NuGet package. Compare Edge and WebView2 versions if text, table widths or scrollbars look different. Keep the [Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) updated. CI refreshes it on the isolated Windows runner. The loader is statically linked. The private-only MinGW build cannot be packaged by the licensed Windows installer script.

The main executable always requires OGD activation. Its website origin is fixed at build time. It exposes no native objects or message bridge to the page. The isolated `web-test` target links the same view to a loopback-only origin and a temporary profile. The test harness uses WebView2 automation over its parent process's standard input and output. It opens no network debugging port. The installer contains neither test host nor local backend.

The Windows job checks license receipt handling, installed runtime and shortcuts, upgrade protection, repair and uninstall. The browser test runs a separate replica set and disposable credentials. The workspace routes use their canonical URLs. Each page is captured with foreground focus emulated in both renderers and inputs blurred to exclude blinking carets. No pixels are masked. The test saves screenshots for both Edge and WebView2 plus per-view geometry, style and pixel comparison results. Review every changed pixel count before claiming an exact match.

For production checks, run `node native/check-windows-login.mjs` and `node native/release-ready.mjs` from the checkout. A Cloudflare challenge is inconclusive about the underlying directory. Confirm real OGD activation, an authorized staff login, sign-out and private sync separately. The inspection installer is unsigned. Stable OGD distribution requires a trusted timestamped Windows certificate, reviewed version and verified assets. Keep inspection filenames and distribution channels separate.

## Signing on a trusted Windows machine

The website account, OGD installer license, Private Sheets account and Windows publisher identity have separate purposes. The OGD platform owner creates the first Free workspace at [OGD Admin](https://ogd.lenlu.me/admin) under **Owner tools → Desktop licenses → Lenlu BM**. Check the email shown, enter the business and owner names and choose a new 12–128 character password for Private Sheets. The main Windows shortcut continues to use the website account. Confirm a licensed-device sign-in, reload and sign-out with the approved accounts before signing.

Use a publicly trusted code-signing certificate available under the signing user's **Personal** store. This supports hardware tokens or managed key providers that integrate with Windows SignTool. Keep the private key with its provider. Use the Windows SDK, PowerShell 7, Node 24, Git and Inno Setup 6.

1. Select a successful Windows job from a reviewed commit. Verify the 20 screenshot pairs in `bm-windows-comparison` and the corresponding website checks. Download `bm-windows-signing-input`, compare the ZIP SHA-256 with the Actions artifact digest **before extraction**, then extract into a fresh `staged` folder. Confirm its source revision and check out the same source tree. Only sign an artifact from a trusted build. The inspection installer remains unsigned.
2. In a trusted shell set `BM_TIMESTAMP_URL` to the certificate provider's RFC 3161 timestamp service and `$thumbprint` to the selected certificate's thumbprint. Run the command below from the repository root. The packaging step checks both services, signs the application, builds the installer, then signs that installer. Both signatures must be valid, timestamped and from the selected publisher.
3. Transfer only the signed installer and verification metadata to a clean Windows test runner. Supply the expected thumbprint and the signed application digest from the signing host. Run the second command there. Check activation and live sign-in before publishing. Do not rename or promote any inspection artifact.

```powershell
# Signing host
./native/installer/package-desktop.ps1 -FromRuntime -Build staged -Certificate $thumbprint -Output out

# Clean GitHub-hosted Windows test runner with the same source, signed setup in out and the digest file in staged
./native/installer/verify-windows.ps1 -Version '1.0.5' -Publisher $thumbprint -SignedAppHash (Get-Content staged/signed-app.sha256 -Raw).Trim()
```

PR checks exercise the unsigned installer, reject unsigned release inputs and retain the unsigned runtime for seven days. They have no signing key or permission to publish. A passing inspection job does not attest to the publisher or confirm live credentials.
