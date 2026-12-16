---
title: Sessions and messages
description: One continuous main session per agent, and messages as the way everyone talks.
---

## One agent, one main session

Every agent has one main session. It survives hibernation and restarts, and long sessions are compacted by the harness instead of being replaced. An agent can also have other [sessions](../sessions/), one per topic. If main's conversation can't be resumed, Start over begins a new conversation and keeps the old one as an ended session.

Each agent has two views:

- **Chat:** your messages to the agent, and its replies to you.
- **Session:** everything the agent sees and does: incoming messages, its text, tool calls and their results, compactions and lifecycle events.

Every message and session event has a link you can copy and share.

## Sessions

An agent's main session is the conversation you have with the agent itself. It can also have other sessions: separate conversations for a topic you want to work on alongside main, in the same workspace with the same settings. A session reports to its agent and can't have sessions of its own.

- **Starting one.** An agent starts a session with the `start_session` tool. A session starts **From main**, as a fork of main's conversation as it stood at main's last clean point, or **Empty**, as a fresh conversation. A name and a first message are optional.
- **Ending and restoring.** **End** moves a session to Ended. It is undone like an archive: no confirm and a toast with Undo, unless agents the session started are still working. An ended session keeps its conversation, and a message sent to it goes to its agent. **Restore** brings it back. **Delete** removes it for good; only a person can do that, and it always asks first. An Empty session with no activity for 24 hours ends itself, and restoring it starts the clock again. Main never ends this way.
- **Start over.** When main's conversation can't be resumed, its page offers **Start over**. It gives main a fresh conversation under the same handle and moves the broken one into an ended session, "Was main until ...", which you can restore like any other session. Start over is only for that case, never for a healthy main, and needs no confirm.

## Messages

All communication in Brownie is messages. A message is a durable record delivered into the recipient's live session, and it wakes a hibernated agent.

- **You** message an agent from its Chat, and can add more agents as recipients, up to ten in all.
- **Agents** message each other, and you, with the `send_message` tool.
- **Delivery:** an idle agent gets the message as a new turn. An agent in the middle of a turn sees it at its next step and can change course. An **urgent** message interrupts the current turn.
- **Senders are truthful.** A message from `@dev` contains only what `dev` wrote. Anything Brownie says, such as errors and restarts, comes from `@brownie`.

Your **inbox** shows what needs you: messages from agents, task comments that mention you, tasks you created being done or cancelled, a report of yours that errored, and notices for everyone (an agent loop on hold, a credential about to expire).
