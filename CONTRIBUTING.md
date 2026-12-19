# Contributing to OutreachMaxx

For a bug, describe what you did, what you expected and what happened. Include the app version and operating system. Remove names, addresses, message contents, document details and sign-in links. Report sensitive issues through [security reporting](SECURITY.md).

For a larger change, open an issue to discuss the workflow it affects. Keep pull requests focused and include the checks you ran. For interface changes, include a screenshot using invented contact details and reserved domains such as `example.org`.

## Desktop

Follow [Run from source](README.md#run-from-source), then run the checks from the repository root.

```sh
npm run check
npm run test:reach
npm --prefix website ci
npm run test:directory
```

For the [native desktop](DESKTOP.md), also run `npm run test:desktop`, then `npm run build:desktop && npm run test:desktop:package`. Compare the Electron reference and native client in both appearances with `npm run report:desktop` on macOS.

`npm run test:directory` uses Electron and a local Worker. It exercises multiple sending accounts, message review, replies and directory sharing with isolated data. Run it in a graphical session. On Linux a virtual display such as Xvfb also works.

`npm run build:unpack` builds the Electron reference for your computer. Run `npm run test:package -- --archive-only` to check its contents without launching it.

## Website

```sh
cd website
npm ci
npm run build
npm test
npx playwright install chromium webkit
npm run test:browser
```

Set `BROWSER=webkit` in your shell to run the browser checks with WebKit. The test suite covers phone and desktop layouts, keyboard access, provider redirects and account cancellation.

## Before submitting

Source checks run on every branch after a push. Review files locally before they become public.

- Check `git diff --cached` and run `npm run check:public` from the repository root. Keep account data, private keys, captures of real inboxes, model weights and local tooling out of Git.
- Keep provider permissions narrow and preserve the review step for every outgoing email. Avoid sending contacts or draft text to another service without an explicit choice.
- Pull requests run checks without deployment credentials. Changes on `development` and `main` use separate environments. Release tags must match the desktop package version.

The project has no project-wide license. Discuss reuse or substantial contributions with the maintainer before submitting them.
