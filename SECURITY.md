# Security Policy (`Colorado-Startups/resourzeus`)

## Reporting a Vulnerability

Report security vulnerabilities, secret leaks, or authentication issues privately via [GitHub Private Vulnerability Reporting](https://github.com/Colorado-Startups/resourzeus/security/advisories/new). Do not open public issues or PRs for suspected vulnerabilities.

## Security Boundaries

| Control | Implementation |
| --- | --- |
| Prompt & URL hygiene | Resource descriptions block agent instructions, embedded URLs, and personal email addresses |
| Strict Edge CSP | Static Assets + Worker enforce `script-src 'self'`, `object-src 'none'`, `X-Content-Type-Options: nosniff` |
| Desktop Keyring | OAuth PKCE & GitHub Device Flow bearer tokens stay write-only in OS Keyring / Rust memory |
| Secret scan | Full-history gitleaks scan runs in CI (`tools/secret_scan.sh`) |
