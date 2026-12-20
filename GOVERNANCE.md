# Governance

OpenScrape is maintained by its creator with community contributions
welcome under the policies below. This file describes how decisions
are made today; it will evolve if a maintainer team forms.

## Roles

- **Maintainer** (`vardhan23v`): final say on roadmap, releases,
  security advisories, and merges to `main`.
- **Contributors**: anyone with a merged PR or substantive issue
  triage. Recognition is recorded in release notes and
  `CONTRIBUTORS` acknowledgements when merged.

## Decision-making

- Day-to-day changes: maintainer review + green CI on Ubuntu/macOS.
- Security fixes: fast-tracked, private until shipped (see
  `SECURITY.md`).
- Direction changes (new tools, formats, breaking changes): GitHub
  Discussions/Issues first; breaking changes need a documented
  migration path and both SDKs updated in the same release.

## Releases

- Semantic versioning (`0.x` until the API stabilizes; see `ROADMAP.md`).
- Tags (`vX.Y.Z`) trigger `.github/workflows/release.yml`.
- Changelog entries are written from merged PR titles; security fixes
  called out explicitly.

## Code of conduct & support

- `CODE_OF_CONDUCT.md` applies everywhere (issues, PRs, discussions).
- Support channels: see `SUPPORT.md`.
