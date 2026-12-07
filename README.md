# Session Lights

With a few Claude sessions going at once, you can't tell from the sidebar which one is working, which one is stuck on a permission prompt, and which one is done and waiting on you. This puts a status emoji at the front of each session's title so you can see it at a glance.

| Emoji | Means |
|---|---|
| ⚙️ | Working, including after a reply while helper agents are still running. Background shell commands, monitors and workflows are not shown, since Claude Code 2.1.317 no longer tells plugins about them |
| 🔐 | Waiting for you to allow a tool, including one a background helper wants |
| ❓ | Waiting for you to answer a question or approve a plan, including a turn that ended on a question for you |
| 🟢 🟡 🔴 ⏰ ⏳ ⚙️ | Done. The light is the last 🟢, 🟡, 🔴, ⏰, ⏳ or ⚙️ in Claude's reply; ⏰ means a timed check is set to look again, ⏳ means it is waiting on someone or something else with no check set, and a reply that ends on ⚙️ keeps the gear for background work the plugin cannot see |
| ⚪ | Done, and the reply had no light in it |
| ⚠️ | The turn ended on an error |

The title itself never changes, only the emoji in front of it. Rename a session any time and the light keeps working on the new name.

## The traffic light

The green, yellow and red come from Claude's own reply. If you ask Claude to end every reply with one of them (green when it's done, yellow when it's done with optional add-ons, red only when it needs you, the gear while something it started is still running, the alarm clock when nothing runs and a timed check is set, the hourglass when it's waiting on someone else with no check set), the sidebar shows that too. A line like this in your CLAUDE.md or AGENTS.md is enough:

```
End every reply with 🟢 if the task is done, 🟡 if done with optional follow-ups, 🔴 if you need me, ⚙️ if something you started is still running, ⏰ if nothing runs and a timed check is set to look again, or ⏳ if the only thing left waits on someone else and no check is set.
```

Without it, finished sessions show ⚪.

## Install

Needs the Claude desktop app (the Code tab) or T3 Code, plus Claude Code 2.1.308 or newer, since it's built on Claude Code's plugin hooks modules, which are early access.

```bash
claude plugin marketplace add DHRlabs/session-lights
```

```bash
claude plugin install session-lights@session-lights
```

New sessions pick it up. Sessions already open get it the next time they start.

## Hermes

The same lights work in Hermes as a plugin in [hermes/](hermes). From this repo's folder, link it into your Hermes plugins folder (or copy it), then turn it on, since Hermes plugins are off until you enable them:

```bash
ln -s "$(pwd)/hermes" ~/.hermes/plugins/session-lights
```

```bash
hermes plugins enable session-lights
```

Restart the Hermes gateway if it's running. The light is part of the stored session title, so it shows up in `hermes sessions list`, the terminal UI and the desktop sidebar. The emoji and their meaning are the same as above, with two differences:

- A session shows no light until Hermes has given it a title, since the light goes in front of the title.
- Writing the title tells Hermes you named the session, so it stops retitling it on its own once the first light lands. Rename it yourself any time.

Hermes has no list of background tasks at the end of a turn, so ⚙️ clears when the reply lands, even if something is still running.

## T3 Code

The lights work in T3 Code with no extra setup. T3 runs Claude Code, so once the Claude plugin above is installed, threads get the same lights, with the same meanings. The light goes in front of the thread title, through T3's own thread tools.

T3 can close a run before the plugin's turn-end rename lands. T3 then refuses the rename, and the title keeps ⚙️. A Stop hook that renames the thread while the run is still open covers this. The plugin logs each refused rename.

The ❓ for a turn that ended on a question doesn't appear in T3, because that signal comes from the desktop app's wrap_up tool, which T3 lacks. ❓ during a question or plan approval still works.

It only applies to threads that use the Claude provider, since other providers don't run this plugin. As in Hermes, a thread shows no light until it has a title.

## How it works

It's one small hooks module, [claude/hooks/register.ts](claude/hooks/register.ts). It listens for a turn starting, a permission prompt, a question or plan approval, and a turn ending, then renames the session through the desktop app's own session tools (or T3 Code's thread tools), so it only ever touches the session it's running in. Those four calls are allowed without a prompt, and nothing else is.

In the terminal, with neither the desktop app nor T3 Code around, it leaves titles alone (it can still write its local log).

## License

Session Lights is licensed under the [GNU General Public License v3.0](LICENSE).
