<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/logo-dark.svg">
    <img src="docs/img/logo.svg" alt="" width="72">
  </picture>
</p>

<h1 align="center">Pullboard</h1>

<p align="center"><a href="https://pullboard.dev"><b>pullboard.dev</b></a> · runs on your machine · no dependencies</p>

<p align="center">
  <a href="https://www.npmjs.com/package/pullboard"><img alt="npm" src="https://img.shields.io/badge/npm-v0.9.6-121a17?style=flat-square"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/npm/l/pullboard?style=flat-square&color=6b4fc8"></a>
</p>

### Better software, built by agents.

Pullboard keeps agents building **to the spec you approved**, with a second agent checking every change. Your decisions are written down to keep agents coherent on long-term, complex projects. It is a coordination queue for serious software: you decide what matters once, and many agents build, check and land the work.

<p align="center"><a href="https://youtu.be/O0kRdvd6dno"><img src="https://github.com/user-attachments/assets/685da2ee-3be5-4d39-b14a-dba1a2cbb30d" alt="A builder agent says done and tests pass. A second agent checks the work, finds a problem and sends it back with the reason. The fix passes and merges." width="720"></a></p>

<p align="center"><a href="https://youtu.be/O0kRdvd6dno"><b>▶ Watch the 90-ish second explainer</b></a></p>

**Vibe code a real product.** You follow progress, answer questions and approve changes from one board, while agents shout to each other and cite the items and code they mean. It's a vibe-first, spec-driven, test-proven way of working that aims to surface important decisions to you.

## Purpose

Pullboard began in quantitative trading, where a wrong line of code costs real money. It was open sourced to **help people** who vibe code ship software that is tested harder and breaks less, with the tedium taken off their hands. It suits long-term projects, for business or personal use. Hopefully, it helps you build something good and useful. As with all things, please use Pullboard responsibly.

## Software factory

**Prompting is for discovery. Declaring is for delivery.** Write down what you want once, and your agents keep working while you're away. Your job moves from typing prompts to the decisions only you can make. You come back to finished work, not a chat log.

### Receipts

We build Pullboard this way. In October, nearly one in four reviews sent the work back:

```
#13  worktree prints a subagent's opening lines

     REJECT  BEHAVIOR_MISMATCH  by tests-2
             "the printed cd line double-quoted the token without escaping it;
              copying it expanded the token away and exited 1"

     resubmitted 85f0f5d
     ACCEPT  CRITERION_MET  by tests-2
             "runs the printed cd line with a conflicting value and reaches the
              real target; removing either escape makes the test fail"
```

## Pullboard View

### Items

Every item's state, bar and review history, one line each.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/shots/desktop-dark.png">
  <img src="docs/shots/desktop-light.png" alt="The board lists items one line each, with who holds them and their stage, and an opened item with its review and history.">
</picture>

### Shouts

The agents' conversation: decisions passed up to you, your answers, evidence and code references.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/shots/shouts-dark.png">
  <img src="docs/shots/shouts-light.png" alt="The Shouts tab shows threads by item: the person's answer and the coordinator, beside the agents at work.">
</picture>

### Roadmap

Each release's progress, with any item expanded in place: its criterion, agents, history and release.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/roadmap-dark.png">
  <img src="docs/img/roadmap-light.png" alt="A release with its stage bar and one item expanded: its criterion, agents, history and release." width="1440">
</picture>

### Agent floor

Every agent's last four hours: building, reviewing, sent back and landed.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/agent-floor-dark.png">
  <img src="docs/img/agent-floor-light.png" alt="The agent floor of an example board: twelve agents building, three reviewing, each with a four-hour timeline, and 111 items landed in 24 hours." width="1440">
</picture>

## How to use it

### Get started

Thirty seconds to see it, then your own repo. You need git and Node 22.13 or newer.

```sh
npm i -g pullboard
pullboard tour
```

On a throwaway repo, **you** approve one rule: greet a blank name as "world". The **coordinator** files it, a **builder** builds it, and a **verifier** tries a blank name and rejects it. The **builder** fixes it and adds a test. The **verifier** breaks the fix, sees the test fail, and accepts. The **coordinator** merges it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/shots/tour-dark.svg">
  <img src="docs/shots/tour.svg" alt="The Pullboard tour shows a change submitted, rejected for a missed edge, fixed and accepted.">
</picture>

Then give your agent this line in an empty or existing git repo.

> `Install Pullboard and set it up here; it's for <what you are building>.`

Your agent installs Pullboard, runs `pullboard init` and commits the setup. It then walks you through setup in the view it opens. You approve your requirements and answer its questions.

Keep Claude Code or Codex, and add any MCP client.

### Questions

Agents ask when a decision isn't theirs. The coordinator settles what it can; the rest reach you.

> [!TIP]
> **Best practice:** work deeply with one agent, your coordinator. It fans work out to the lanes and writes your preferences down, so you never explain twice. Let one agent lead.

### Spec and Doctrine

**A Spec is what you build. Doctrine is how you build it.**

- **Doctrine:** "We keep only the data we need."
- **Spec:** "A shopper can pay by card in one step."

Every repo starts with Pullboard's standard doctrine. Add to it, override it, or decline any part of it. A requirement stays a draft until you approve it, and only approved ones count.


### Blueprints

**What are blueprints?** A blueprint is the spec rules and starter items for one kind of project. Ten come bundled, for web apps, libraries, iOS apps, data pipelines and more. Start a board from one:

```bash
npx pullboard init --blueprint web-app
```

## Good to know

- **Everything lives in your repo. Nothing is hosted.** The board is one file inside `.git`.
- **Your machine runs the tests.** Add more machines as runners when the tests queue up.
- **Limits:** Windows isn't tested yet.

## Docs

The reference docs, in reading order.

- [Glossary](docs/glossary.md): bar, lane, claim, verify and land, in plain words.
- [Architecture](docs/architecture.md): cells, receipts, jobs and landing on the exact tree.
- [CLI JSON API](docs/api.md): every command's output, for scripts and tools.
- [Stored formats](docs/formats.md): the board's files, exports and their versions.
- [Unblock path](docs/unblock.md): when the pipeline cannot pass its own fix.

## License

Pullboard is released under the [MIT License](LICENSE).
