# Contributing to Today Jr!

Thanks for helping improve **Today Jr! - YouTube WPM Speed Control**.

## Local Setup

Use Node.js `>= 22.12` (see [`.nvmrc`](.nvmrc)):

```bash
git clone https://github.com/trevritchie/today-jr.git
cd today-jr
npm install
npm run check
```

## Development Workflow

- `npm run build` - Typechecks and builds the Chrome/Edge/Brave MV3 bundle into `dist/`.
- `npm run build:firefox` - Typechecks and builds the Firefox Desktop MV3 bundle into `dist-firefox/`.
- `npm run build:dev` - Builds with `__DEV__` debug logging enabled.
- `npm run lint:firefox` - Validates `dist-firefox/` with Mozilla `addons-linter`.
- `npm run check` - Runs ESLint, Prettier check, TypeScript typecheck, and Vitest unit tests.
- `npm run test:e2e` - Runs Playwright E2E and `axe-core` WCAG 2.2 AA checks.
- `npm run package:all` - Packages Chrome, Firefox, and AMO source ZIP archives.

## Loading Locally

### Chrome / Brave / Edge

1. Run `npm run build`.
2. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
3. Enable **Developer mode**, click **Load unpacked**, and select `dist/`.

### Firefox Desktop (140+)

1. Run `npm run build:firefox`.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on...** and select `dist-firefox/manifest.json`.

## Pull Request Guidelines

- Keep permissions minimal and zero remotely hosted code.
- Route WebExtension API calls through [`src/shared/browser-api.ts`](src/shared/browser-api.ts) rather than bare `chrome.*` calls.
- Ensure `npm audit --audit-level=high`, `npm run check`, `npm run lint:firefox`, and `npm run test:e2e` pass cleanly.
- Follow repository formatting (`npm run format`).
