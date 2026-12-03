---
title: CLI
---

```
node apps/cli/dist/open-factory.js login|status|logout|help
```

Config lives at `${XDG_CONFIG_HOME:-~/.config}/open-factory/cli.json` (mode 0600). `OPEN_FACTORY_URL` and `OPEN_FACTORY_TOKEN` override the file.

`login` must use the server's exact `PUBLIC_URL` origin (`localhost` is not `127.0.0.1`): the CLI sends that origin to satisfy better-auth's origin checks.
