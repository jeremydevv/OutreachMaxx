# Native desktop client

`npm run dev` and `npm start` open the Tauri 2 development client. The release workflow packages Tauri. Electron remains available for local comparisons. Choose `npm run package:desktop` to build a native installer locally. Development builds use the development account site and directory permissions. Production builds use the public site and preserve its directory restrictions.

## Opening an existing workspace

Development and production data live in **OutreachMaxx Development** and **OutreachMaxx Desktop** respectively. Close the other client before switching. A new profile uses the operating system credential store directly. An existing Electron profile with a protected key needs a single import in its original OS user account.

1. Quit both applications completely and unlock the desktop credential store.
2. In the checkout, use `npm run profile:import -- --development` for a development workspace or `npm run profile:import -- --production` for the installed release profile.
3. Reopen the native build for that channel. A development build continues to open its own data after importing a production key.

The importer runs only the original credential API, without a renderer. It verifies a new entry in Keychain, Windows Credential Manager or Linux Secret Service before writing a marker. It preserves the original key envelope and encrypted records. If the key is missing or locked, keep the original files and use the previous client to check access. Do not delete or replace the profile to fix this error. A profile first created by the native app should continue to use the native client.

For the full connected test, run `npm --prefix website ci` once to install the local Worker fixture. The suite uses fictional accounts, simulated delivery and a disposable local directory. No live provider, mailbox or deployed Worker is needed.

## How the desktop runs

The Rust host in `src-tauri` owns the native window, menu, dialogs, lifecycle and profile lock. It loads the existing React routes and styles in the [system webview](https://v2.tauri.app/reference/webview-versions/). The macOS adjustments live in the desktop entry and stylesheet. The same contact-list component renders only the rows around the viewport above 120 contacts and keeps keyboard focus, filtering and selection tied to contact IDs.

On macOS the native host waits for the service to report that it is ready before loading the page. A hidden WebKit page can be suspended during a slow launch. The package suite deliberately delays a service by 9.2 seconds and checks that the account screen appears, then quits via AppKit. Allow more time for the first launch of an Intel package under Rosetta.

On macOS, closing the last window runs the workspace save and drafting checks, then hides the window and unloads its page. The service keeps the profile open for background mail sync. Reopening from the Dock loads a fresh page. Use **Quit** to stop the service and release the profile before switching clients. Windows and Linux quit after the final window closes.

The renderer uses one typed API in `src/preload/create-api.ts`. A bundled, checksum-pinned Node 24 service provides the SQLite, mail, account, document and drafting functions. Requests go over private pipes. The bridge checks the window, method, size and framing. An acknowledged large workspace can send a revision-checked change. It still goes through the full storage checks and write transaction. A disconnected service fails pending work and leaves uncertain sends for reconciliation. Check Sent before deciding whether to send again.

Go still performs Reach searches. Rust still checks the evidence. The AI integrations keep their existing provider, download and confirmation rules. The package includes the provider executable and applicable platform helpers. Model weights stay outside the package.

Before sending, each review replaces the previous set of single-use approvals. The client discards outdated selections and submits the remaining review requests in order. The dialog follows the latest drafts in the original order. A selection change or an attachment Undo immediately disables Send pending a fresh review. If a draft, email address or thread is replaced, the user must reopen the review. If a new reply arrives, the open review stops. Read the reply, reopen the saved draft and review the updated message before sending. Clearing a filter keeps previously hidden recipients deselected.

The native test suite holds the approval open while changing a selection or undoing an attachment. The simulated single and batch emails must omit the removed file. The `--review-updates` journey also checks for a new reply during confirmation, verifies the revised draft goes to the latest message and tests draft filtering. After the desktop test build, run `node tests/spaces-connected.mjs --compare --directory --review-updates` and repeat with `--tauri` to capture the same interactions with both clients.

The optional model runtime checks the smaller of physical memory and the [OS memory limit](https://nodejs.org/docs/latest-v24.x/api/process.html#processconstrainedmemory) before a download and again before loading. Generation and prompt processing keep their previous four-thread ceiling and respect the [available CPU parallelism](https://nodejs.org/api/os.html#osavailableparallelism). These checks do not change provider selection, model choice or the approval rules.

## Window shortcuts

Use **⌘** on macOS and **Ctrl** on Linux or Windows. Press **+** or **−** with that modifier to zoom, **0** to return to Actual Size, and **,** to open Settings when the workspace is ready. The View menu also offers zoom controls on Mac and Linux. Use **⌃⌘F** on Mac or **F11** elsewhere to toggle full screen. The Linux menu bar hides in full screen. Close and Quit still run the workspace save and drafting checks.

The Mac suite uses AppKit to compare the three title bar buttons at four sizes and checks the View menu against Electron's zoom levels. The X11 suite drives the shortcuts in its own virtual display, including the full-screen transition, a blocked close and quit, and minimize and restore.

## Build and check

Use Node 24, npm, Go, current stable Rust with Cargo and the [Tauri build prerequisites](https://v2.tauri.app/start/prerequisites/) for the target host. Use a current system webview with the [Popover API](https://webkit.org/blog/14445/). Linux needs WebKitGTK 4.1, a Secret Service desktop session and, for Debian and AppImage packaging, `dpkg-dev`, `file` and `patchelf`. Run the installer build on its target OS.

| Command | Purpose |
| --- | --- |
| `npm ci` | Restore the locked dependencies in a fresh checkout. |
| `npm start` or `npm run dev` | Build if the inputs changed, then open the development app. Restart after editing. |
| `npm run build:desktop` | Type-check and build the development app without launching. |
| `npm run package:desktop` | Produce a local package using the release channel unless the build environment explicitly selects development. |
| `npm run test:desktop:package` | Check the last native build, dependency isolation, shipped helpers, PDF extraction and offline Reach. The Mac check launches a disposable copy with a fixture service. |
| `npm run test:desktop` | Run host tests, single-writer checks, restart, file and workspace round trips, large-list checks and simulated delivery interruption. On Mac compare the connected journeys in both system appearances. |
| `node tests/desktop/x11.mjs` | Run the Linux suite and compare both renderers on a private X11 display with software rendering. |
| `npm run report:desktop` | After either visual comparison, write the offline viewer and its synthetic PNGs into `artifacts/desktop-comparison`. Keep the Captures folder with the HTML file. |
| `npm run bench:desktop` | After the Mac comparison, run five paired trials with 2,000 synthetic contacts. Both clients use the optimized list. Close other benchmark runs first. |
| `npm run dev:electron` | Start the Electron reference with hot reload. Close the corresponding native profile first. |

Output lives under `src-tauri/target/release`. The Mac app is in `bundle/macos` and the disk image is in `bundle/dmg`. Linux uses `bundle/deb` and `bundle/appimage`, and Windows uses `bundle/nsis`. The unpackaged Windows and Linux binaries need their adjacent `runtime` directory. Mac builds sign the outer app ad hoc for local testing. This command does not publish, notarize, modify an installed app or register an update feed.

For visual checks, use `E`, `N` and `S` in the comparison viewer for Electron, native and split views. The tests require the same visible controls, sizes, wrapping and overflow within the tolerances in `tests/desktop/compare.mjs`. They cover desktop and compact sizes and the full-screen layout event. They do not drive the operating system's full-screen animation. The test harness is a separate Cargo feature. Production binaries exclude its input and capture commands.

After a Mac desktop test build, use `node tests/desktop/lifecycle.mjs --stress` for 50 more close and reopen cycles. This exercises native close requests, checks that the old document leaves no history entry and verifies that the saved workspace survives each cycle. Use `node tests/desktop/large.mjs --stress --compact` to verify the full workspace checksum, revision and edited note through 50 reopen cycles with 10,001 contacts, followed by the filter, scroll and resize tests.

The package checks run `node tests/desktop/hardware.mjs` in a temporary profile. This bundles the device detection code with the desktop adapter, uses the packaged Node executable and checks the available runtime and memory budget. It also simulates a 2 GiB limit and requires an empty recommendation. Model processes are disabled. On supported systems the test also checks how a missing engine or inaccessible storage affects availability.

For an optional check of the packaged math libraries, run `node tests/desktop/compute.mjs` after building on Apple silicon or x64 Linux. It downloads six small C headers from the [pinned engine release](https://github.com/ggml-org/llama.cpp/releases/tag/b13358), verifies their SHA-256 checksums and compiles a temporary test using the system C compiler. Pass a local directory containing those six headers as the sole argument to run offline. It checks two matrix shapes with three input sets each against a scalar reference, using the CPU and, on Mac, Accelerate and Metal. It never downloads model weights, starts a server or calls a provider. The result covers arithmetic only.

The optional Linux comparison requires D-Bus, Xvfb with xauth, Openbox, xdotool, ImageMagick and a working Electron sandbox. Run it as a regular desktop user. It launches a dedicated display and takes screenshots only of the test window. WebKitGTK can round individual characters and lines to whole pixels. The report keeps the one-pixel checks and lists deviations. Linux additionally checks control identities, counts, overflow and line counts, with limits of 6 CSS pixels for box differences, 1% changed pixels overall and 2.5% for any screen. Mac limits stay at 1 CSS pixel, 0.65% overall and 1.5% for any screen.


## Official builds and signed updates

Release builds use public desktop IDs from `OUTREACH_PUBLIC_GMAIL_ID` and `OUTREACH_PUBLIC_OUTLOOK_ID`. Only the production account Worker receives `GMAIL_DESKTOP_ID` and `GMAIL_DESKTOP_SECRET`. Never pass the Google secret to the build. A user who selects a custom registration exchanges tokens directly with the provider. Built-in Gmail requires an active OutreachMaxx desktop session for renewal.

Use disposable, isolated self-hosted runners. The `omx-build` label selects builders with stable Rust, platform prerequisites, and the OS and CPU labels in the workflow. Linux checks require Xvfb, browser libraries and WebKitGTK. Publication requires a separate Linux x64 `omx-publisher` runner. Missing capacity queues work. Do not attach a personal workstation to a public repository.

A version tag must point to main and match the package version. Protect the `desktop-release` environment with a release reviewer and tag restrictions before provisioning `TAURI_SIGNING_PRIVATE_KEY` and its password. Keep a protected backup of the signing key. The public key in the Tauri configuration must match. Signed update packages use the same installed application identity. The Mac update archive wraps the sealed app, while Windows and Linux reuse the NSIS installer and AppImage. The release script requires all platforms and produces latest.json and SHA256SUMS.txt. Only published releases appear in update checks.
