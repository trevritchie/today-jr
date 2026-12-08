# Security Policy

## Reporting a Vulnerability

Today Jr! runs 100% locally in your browser with zero external servers and strictly minimal permissions:

- `storage`, `https://www.youtube.com/*`, and `https://www.youtube-nocookie.com/*` for core YouTube watch and embed pacing
- `activeTab`, `scripting`, and `optional_host_permissions` (`https://*/*`, `http://*/*`) used solely on explicit user opt-in per non-YouTube origin

If you discover a security or privacy issue:

1. Please open an issue via [GitHub Issues](https://github.com/trevritchie/today-jr/issues) or use GitHub's private **Security Advisories** feature on this repository if the issue is sensitive.
2. Include steps to reproduce, browser version, and extension version.

We aim to acknowledge reports within 72 hours.
