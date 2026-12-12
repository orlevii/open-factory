---
title: CLI
---

```
node apps/cli/dist/bwn.js login|status|logout|help
```

Config lives at `${XDG_CONFIG_HOME:-~/.config}/brownie/cli.json` (mode 0600). `BROWNIE_URL` and `BROWNIE_TOKEN` override the file.

`login` must use the server's exact `PUBLIC_URL` origin (`localhost` is not `127.0.0.1`): the CLI sends that origin to satisfy better-auth's origin checks.
