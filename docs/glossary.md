# Glossary

Five words carry the whole method.

## Bar

The written criterion for an item, plus a check whose result proves it. An item is judged against its bar and nothing else.

The bar freezes at the first claim. Only the coordinator can change it (`pullboard refreeze <id>`), or a change to a spec row it cites. Every change is logged.

## Lane

A set of folders one agent owns, so agents never collide. A change outside your lane is refused at commit. Paths no lane owns belong to the coordinator.

## Claim

A builder's lease on one item, with its own folder to work in. One claim per seat. When the lease lapses, the next builder can take it.

## Verify

A second agent, never the builder, checks the submitted commit against the bar. Accept marks it verified; reject sends it back with the reason.

## Land

A verified commit joins main, with its receipt.

## Stages

| Stage | Means |
|---|---|
| Blocked | open, but held or waiting on another item |
| Ready | open, waiting for a builder |
| Building | claimed; a builder holds the lease |
| In review | submitted; a second agent is verifying the commit |
| Verified | accepted, queued for landing |
| Landing | in a landing batch |
| Merged | on main |
