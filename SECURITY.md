# Security Policy

Trespass is a security tool, and we take the security of Trespass itself seriously.

## Reporting a Vulnerability

**Please do not open a public GitHub issue for security vulnerabilities.**

Instead, report vulnerabilities privately via GitHub Security Advisories:

- **Private Advisory**: https://github.com/carvalhocaio/trespass/security/advisories/new

Include as much detail as possible so we can reproduce and fix the issue quickly:

- Affected component or file path
- Steps to reproduce or proof-of-concept
- Potential impact and suggested remediation (if known)

## Scope

Areas of particular interest include:

- Authentication, session cookies, and CSRF/CORS boundaries (`packages/auth`, `apps/server`, `apps/web/server`)
- Encryption at rest for GitHub PATs and LLM API keys (`packages/crypto`, `apps/server/src/routes/secrets.ts`)
- Secret redaction in logs, SSE streams, SARIF exports, and Sentry events
- Tarball extraction, path traversal, and ReDoS resistance in `packages/github` and `packages/scanner`
- GitHub Action (`action.yml`) and CLI (`packages/cli`)

## Response Expectations

- We aim to acknowledge private reports within **72 hours** and provide a remediation timeline once triaged.
- Please allow reasonable time for a fix and release before public disclosure.
