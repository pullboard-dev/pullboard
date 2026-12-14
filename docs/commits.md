# Commit messages

Every commit Pullboard lands names its item and the spec rows it serves. Anyone with only the repository can trace a line of code to its item and the requirement behind it.

Write a typed header and, when needed, a short body. Pullboard writes the `Pullboard-` trailers itself; don't type them.

## Header

```text
<type>(merge): <title> [<rows>]
```

At most 72 characters. Rows that don't fit end in `+N`, as in `[A1,A2,+3]`; the trailer still lists them all. An item with no rows has no brackets. A commit outside an item, such as a config change, uses `chore(config): ...` and has no trailer.

## Trailers

The last paragraph, in this order:

1. `Pullboard-Item: #<id>`: one item per commit.
2. `Pullboard-Rows: <row>,<row>`: every row, in spec order. Left out when there are none.
3. `Co-authored-by:` and `Signed-off-by:`, when they apply.

Nothing follows the trailers.

```text
feat(merge): person-only moves are signed [E22]

Pullboard-Item: #408
Pullboard-Rows: E22
```

## Read the history

```sh
git log --grep='^Pullboard-Item: #1325$'
git log --format='%h %s %(trailers:key=Pullboard-Rows,valueonly)'
```

`pullboard why <file>` reads the same trailers.
