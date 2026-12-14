# When the pipeline cannot pass its own fix

Sometimes the gate, review or landing is broken, and the only fix is a change that the broken pipeline cannot pass. The first part of this page is the one tested way out. The rest covers slow gates, landing early and listed reviewers.

## When it applies

Use it only when the pipeline cannot pass its own fix: a fix to the gate, review or landing keeps going red or stalling because of the very fault it repairs. If an ordinary resubmit can pass, do that instead.

## The person decides

The person decides, every time. It is never an agent's routine. An agent that thinks the path applies stops and asks:

```
pullboard escalate <id> --note "what was tried"
```

## Prove the fix on runners

Run every test that imports a changed module on a runner, against main:

```
pullboard test --compare-main --wait <files>
```

Reds that main also has are not yours. Any new red blocks the landing.

## Land it by hand

`pullboard land` only batches items that passed the gate, so it cannot land this fix. Merge the item's candidate commit onto main yourself. The landing is the merge commit that `HEAD` points to after the merge, not the candidate sha, so read it and record that:

```
git merge --no-ff <candidate-sha>
git rev-parse HEAD
pullboard merged <id> <HEAD-sha> --forced "why the pipeline could not pass its own fix; the runner proof"
```

`<candidate-sha>` is the item's commit you proved on runners; `<HEAD-sha>` is the new merge commit that contains it.
`--forced` records the work as landed without a verify, and keeps your reason on the item.

Once the fix is on main, the pipeline passes ordinary work again.

## Gates that run long and go red on timing

A submit gate takes about 45 minutes and goes red on timing or load-bound tests that pass alone.

The cause: `submit.composeOnRunner` is on, the default. The runner composes the item with main, and a composed gate does not shard its proof. Every test file runs on one runner at once, and the `@pullboard-test-timing` files lose their own shard.

Turn it off in the machine settings, `~/.pullboard/settings.json`:

```json
{ "submit": { "composeOnRunner": false } }
```

The submit then composes the item itself, and the gate shards across runners again. A composed gate also runs its timing files alone, after the rest of the proof (#13168).

## Land before the gate is green

Sometimes the person decides work must land before its gate is green or reviewed. Only the person decides this, with an explicit yes. The coordinator then lands it by hand:

```
git merge --no-ff <candidate-sha>
git rev-parse HEAD
```

Record the landing with `pullboard merged <id> <HEAD-sha> --forced "<why>" --waive-proof "<why>"`.
Then run `pullboard test --census` on main. File each red as a new item and fix it there.

Sprint pace is the built-in form of this: an item lands on a green check before its review, and a rejected item is pulled back off main. See [Land sooner](landing.md#land-sooner).

## A reviewer limited to a list of items

A reviewer limited to a list of items releases any other item as outside its list. The board then keeps that reviewer off the item for a while.

After you add an item, restart the reviewer with the new list.
