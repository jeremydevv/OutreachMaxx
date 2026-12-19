<p align="center">
  <img src="website/public/icon.png" alt="" width="84" height="84">
</p>

<h1 align="center">OutreachMaxx</h1>

<p align="center">
  Find research groups, internships and jobs. Keep the emails, replies and follow-ups for each search together.
</p>

<p align="center">
  <a href="https://outreachmaxx.org/download"><strong>Download for desktop</strong></a>
  &nbsp; · &nbsp;
  <a href="https://outreachmaxx.org/connections">Set up connections</a>
  &nbsp; · &nbsp;
  <a href="https://github.com/jeremydevv/OutreachMaxx/releases">Release notes</a>
  &nbsp; · &nbsp;
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

[![Desktop](https://github.com/jeremydevv/OutreachMaxx/actions/workflows/desktop.yml/badge.svg?branch=main)](https://github.com/jeremydevv/OutreachMaxx/actions/workflows/desktop.yml)
[![Website](https://github.com/jeremydevv/OutreachMaxx/actions/workflows/website.yml/badge.svg?branch=main)](https://github.com/jeremydevv/OutreachMaxx/actions/workflows/website.yml)

![Opening a meeting invitation and reviewing a reply in OutreachMaxx](website/public/app/workspace.gif)

## Start a search

Choose **Continue locally** to work without an OutreachMaxx account. Select **Continue without AI** and **Set up email later** to start with a blank workspace.

1. **Create a Space** for a research topic, an internship search or a job hunt. Each Space keeps its own filters, contacts and conversations.
2. **Open Reach** to search public faculty directories and job listings. Follow the source links to check a match before contacting someone.
3. **Write an introduction** using the coursework and projects you choose. You can import a résumé or transcript and review the details before saving them.
4. **Review the email** with its sender, recipient, subject and attachments. Sending requires your approval. Follow the conversation in Inbox and update its status as you hear back.

[Search](website/public/app/search.webp) · [Profile](website/public/app/details.webp) · [Drafts](website/public/app/writing.webp) · [Status board](website/public/app/progress.webp)

## Install

Choose the file for your computer on the [downloads page](https://outreachmaxx.org/download). The [GitHub releases](https://github.com/jeremydevv/OutreachMaxx/releases) include SHA-256 checksums and release notes.

| System | Installer |
| --- | --- |
| Windows, x64 | `win-x64.exe` |
| macOS, Apple silicon | `mac-arm64.dmg` |
| macOS, Intel | `mac-x64.dmg` |
| Linux, x64 | `linux-x64.AppImage` |

The Windows installer has no verified publisher signature. Mac builds are ad hoc signed and have not been notarized. Some devices may warn or prevent installation. On Linux, use a desktop session with Secret Service or KWallet unlocked to protect your profile.

To verify a release with the [GitHub CLI](https://cli.github.com/), replace `FILE` with the installer path.

```sh
gh attestation verify FILE --repo jeremydevv/OutreachMaxx
```

## Accounts and privacy

A Space is stored on your computer. Signing in to OutreachMaxx uses Google and asks you to approve a pairing code. Sending accounts are separate. You can connect more than one address and choose the sender before you send.

Searches contact public sources. Connecting mail lets the app read messages and send approved emails. Optional cloud drafting shares selected context with the provider you choose. ChatGPT and API connections are separate, and API providers can charge for usage. On supported devices, local drafting downloads model files only when you choose to install one.

See [Connections](https://outreachmaxx.org/connections) and the [privacy policy](https://outreachmaxx.org/privacy) for details.

## Updates

In the native app choose **Settings → Check for Updates…** or use the application menu on Mac. Stable versions skip beta releases. Confirm to download, verify and restart. Older Electron installations need a one-time [profile import](DESKTOP.md#opening-an-existing-workspace) and manual replacement before they can use this updater.

## Connect a mailbox

In official Tauri builds, open **Settings → Sending accounts → Add email account**. Choose **Connect Outlook** to authorize Microsoft directly. For **Connect Gmail**, sign in to OutreachMaxx and review the notice first. Our account service briefly processes Google authorization codes and tokens over HTTPS for exchange and renewal. It does not log or store them. Mail goes directly between the provider and the desktop app.

Choose **Use your own Gmail app** or **Use your own Outlook app** for a direct connection. Builds without an official registration show the setup form. Changing registration affects future connections. Existing accounts retain their original settings until reconnected.

### Optional custom Gmail registration

1. In [Google Cloud](https://console.cloud.google.com/), enable the Gmail API and configure the OAuth consent screen. If the project is in testing, add the Google accounts that will use it as test users.
2. Create an [OAuth client for desktop apps](https://developers.google.com/identity/protocols/oauth2/native-app). Use the desktop client type so the provider accepts the app's loopback redirect.
3. Choose **Set up Gmail** and enter the desktop client ID and client secret. The app requests your email address, read access for replies and permission to send mail.

### Optional custom Outlook registration

1. Register an application in [Microsoft Entra](https://entra.microsoft.com/). Choose the account types you need, including personal Microsoft accounts if you use Outlook.com.
2. Under **Authentication**, add the **Mobile and desktop applications** platform with the [loopback redirect](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url#localhost-exceptions) `http://localhost`.
3. Add delegated Microsoft Graph permissions `User.Read`, `Mail.Read` and `Mail.Send`. The app also requests `openid`, `email` and `offline_access`.
4. Choose **Set up Outlook** and enter the application (client) ID. A Microsoft client secret is unnecessary for this desktop flow.

You can also provide `OUTREACH_GMAIL_CLIENT_ID`, `OUTREACH_GMAIL_CLIENT_SECRET` and `OUTREACH_OUTLOOK_CLIENT_ID` in the desktop process environment. Saved registrations take precedence. Never put these values in a pull request or issue.

## Run from source

Install [Node.js 24](https://nodejs.org/), [Go 1.26](https://go.dev/dl/) and a current stable [Rust toolchain](https://rustup.rs/). Follow the [native desktop setup](DESKTOP.md) for the Tauri system dependencies. Native builds use the compiler for your platform. Apple helpers use the macOS SDK. Windows builds use the MSVC toolchain.

```sh
git clone https://github.com/jeremydevv/OutreachMaxx.git
cd OutreachMaxx
npm ci
npm run dev
```

`npm run dev` and `npm start` run the Tauri development client. For an existing encrypted Electron workspace, quit the previous client and follow the [one-time import instructions](DESKTOP.md#opening-an-existing-workspace) for its release channel. For local packages and verification, see [Build and check](DESKTOP.md#build-and-check).

On supported devices, the native build stages the checksum-verified local inference engine. You choose model weights in the app. For the Electron reference, use `npm run build:inference` before `npm run dev:electron` to enable this option.

### Website

```sh
cd website
npm ci
npm run dev
```

Open the local URL printed by Wrangler. The preview uses local bindings. Account sign-in is restricted to its registered site origins. The website tests run the account and provider flows in isolated browser sessions.

## Project

| Directory | Contents |
| --- | --- |
| [src/renderer](src/renderer) | Desktop interface, written in React and TypeScript |
| [src-tauri](src-tauri) and [src/desktop](src/desktop) | Rust application host, worker processes and desktop integrations |
| [src/main](src/main) and [src/preload](src/preload) | Shared services, storage, account connections and the desktop bridge |
| [native/reach](native/reach) | Go search service and Rust parser for contact evidence |
| [website](website) | Website, account pages and Cloudflare Worker |

[Report a bug](https://github.com/jeremydevv/OutreachMaxx/issues/new/choose) · [Security reports](SECURITY.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

This repository has no project-wide license. Third-party software and data retain their own licenses.
