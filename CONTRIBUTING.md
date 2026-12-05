# Contributing to Today Jr!

Thanks for helping improve **Today Jr! - YouTube WPM Speed Control**.

## Local Setup

```bash
git clone https://github.com/trevritchie/today-jr.git
cd today-jr
npm install
npm run check
```

## Development Workflow

- `npm run build` - Typechecks and builds the production Manifest V3 extension into `dist/`.
- `npm run build:dev` - Builds with `__DEV__` debug logging enabled.
- `npm run check` - Runs ESLint, Prettier check, TypeScript typecheck, and Vitest unit tests.
- `npm run test:e2e` - Runs Playwright E2E and axe-core WCAG 2.2 AA checks against the unpacked extension.
- `npm run package` - Builds and packages `today-jr-v<version>.zip` from `dist/`.

## Loading in Chrome / Brave / Edge

1. Run `npm run build`.
2. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
3. Enable **Developer mode**, click **Load unpacked**, and select the `dist/` directory.

## Pull Request Guidelines

- Keep `permissions` minimal and zero remotely hosted code.
- Ensure `npm run check` and `npm run test:e2e` pass cleanly.
- Follow existing formatting (`npm run format`).
