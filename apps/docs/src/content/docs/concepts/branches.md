---
title: Branches
description: An agent starts a branch to give one topic its own conversation, with everything the agent already knows.
---

A branch is an agent that starts under another agent and owns one topic. It shares its parent's workspace, runtime and configuration, and it starts knowing what its parent knew.

Use a branch when a topic will take its own conversation. The parent stays free for other work, and the branch doesn't need a long brief to catch up.

## What a branch is

A branch is a normal agent with its own session. It starts from a fork of its parent's session, cut at the parent's last finished turn. Whatever the parent was in the middle of is not part of the fork.

- **Same workspace, runtime and configuration as its parent.** The branch works in the parent's folder.
- **It reports to its parent.** The parent is its manager, so the usual [reporting line](../reporting-line/) rules apply.
- **It owns one topic.** To talk about that topic, message the branch.
- **Claude and Codex both work.** A branch uses its parent's harness.

Any persistent agent can start a branch, except the Chief of Staff.

## Branches and spawned agents

A [spawned agent](../spawning/) starts from a profile with a fresh context, so its spawner writes a brief that explains everything. A branch starts from its parent's session, so the brief only says what the topic is and what you want back.

## Starting a branch

- **You** start one with the Branch button on the agent's page. A brief is required and a name is optional.
- **An agent** starts one with the `start_branch` tool, with a name and a brief.

## Ending a branch

A branch that finishes its topic tells its parent the result and is archived. Ending a branch archives it. You can undo that with Restore, which continues the same session. A message sent to an ended branch goes to its parent. A branch also ends itself after 24 hours idle. Only a person can delete a branch.

## Limits and usage

There is no cap on the number of branches. A branch's usage counts toward its parent's total.

## Where branches show up

- The parent's page has a Branches section.
- The agent tree shows branches under their parent.
- The parent's Chat shows an action row each time a branch starts, ends or is restored.
