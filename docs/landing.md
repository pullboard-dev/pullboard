# Landing

Accepted work lands by itself, as a job on a runner. The lander takes accepted items in the order they were accepted, proves the exact tree that lands, and moves main. Your trunk remote refuses a push to main with no landing receipt.

## What holds an item

```sh
pullboard why 12
```

`why` names what holds an item. With no id, it shows the whole release on one screen.

An accepted item that no longer merges goes back to its lane, with the conflicting files named. An item whose landing goes red goes back with the failing test.

## How landings went

```sh
pullboard land --stats
```

It counts the last 7 days of landings: those that landed on the tree that was proved, and those proved again.

## Land sooner

```json
{ "pace": "sprint" }
```

An item claimed at sprint pace lands on a green check at the tip of main, before its review. A rejected sprint item is pulled back off main.

## Land by hand

```json
{ "landing": { "manualOverride": true } }
```

This stops automatic landing. The coordinator then runs `pullboard land` to start a land job. Only the person sets it, on main.

When the pipeline cannot pass its own fix, see [unblock.md](unblock.md).
