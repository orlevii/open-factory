---
title: Form requests
description: How an agent asks a person for input, including secrets that never pass through chat.
---

An agent can ask a person for input with a **form request**: a short form instead of a back-and-forth in chat. Your [Chief of Staff](../chief-of-staff/) uses one whenever it needs a secret, such as an API token.

## Who sees it

Any agent can send a form request. It goes to the first person up the agent's [reporting line](../reporting-line/) (for a Chief of Staff, its owner), and only that person sees it and answers it.

The request appears as a card in the agent's chat and as an item in your Inbox, and a push notification if you've turned them on. The notification never includes the form's title, its fields or the name of a secret.

## What a form can ask

A form has up to 8 fields, each one of three types:

- **Text:** a free-text answer.
- **Choice:** pick one of the agent's options.
- **Secret:** a new value, or an existing factory secret picked by name.

Text and choice answers go back to the agent. You can also decline the request, with a note. A request expires after 24 hours, and an agent can have up to 10 open at a time.

## How secrets are handled

When you fill in a secret field, the value is saved as an ordinary factory secret, marked with who provided it. It is granted to the agent as an environment variable, and the agent restarts to pick it up.

The factory never shows secret values in chats, messages, the Inbox, push notifications or the request history, and never writes them into the conversation. The agent gets the value as an environment variable, as it does for any secret it was granted. See [Secrets](../../self-hosting/secrets/).
