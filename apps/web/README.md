# OpenScrape Website

Marketing, documentation and playground site for OpenScrape.

## Stack

- Static HTML, CSS and a small dependency-free Node static file server.
- Design tokens in `public/design-tokens.css`.
- Brand asset in `public/favicon.svg`.

## Local development

```bash
pnpm dev:web
# then open http://127.0.0.1:4321
```

## Routes

- `/` — homepage
- `/features.html` — feature coverage
- `/how-it-works.html` — processing pipeline
- `/architecture.html` — architecture
- `/security.html` — security
- `/roadmap.html` — roadmap
- `/docs/`, `/docs/<page>.html` — documentation portal
- `/playground.html` — playground
- any unknown path → `/404.html`

## Notes

- The playground runs in clearly labeled demo mode unless an operator points it
  at a configured deployment; it never sends unverified fake live requests.
- Content must be updated as implementation changes; statuses must reflect
  verified capability only.
