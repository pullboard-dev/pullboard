# Runners

Runners are the machines that run your tests and land your work, so your own machine doesn't overload. With no runner set up, your machine is the runner. Add more when the tests queue up.

## Add a runner

Any machine you reach over SSH with a key, no password prompt, can be a runner.

```sh
pullboard runner add you@build-host
```

`add` measures the runner's cores and memory and gives it slots to match. `--slots` sets a fixed count instead, and `--browser` says how many slots may run tests that launch Chrome.

## A Mac that pulls its jobs

A Mac can pull jobs from the board itself, with no SSH once it is set up. Serve the board on your network, then install the runner on the Mac as a service that restarts by itself.

```sh
pullboard serve --address 192.168.1.20
pullboard runner install-serve you@mac-mini --board <runner address>
```

`serve` prints the runner address and where the board key is kept. Anyone on your network who holds that key can use the board, so keep it private. From another machine, pass the key with `--key`.

## Take a runner out

```sh
pullboard runner drain you@build-host
```

The runner takes no new job, and its running jobs finish. The command prints how to bring it back.

## See your runners

```sh
pullboard stats runners --health
```

`stats runners` shows how busy each runner has been, and `--health` adds each runner's health. `pullboard runner list` shows each runner's slots, cores and memory.

## Tests on runners

An agent tests its change without waiting for the result.

```sh
pullboard test test/checkout.test.js
pullboard test --status <run id>
```

The run goes on the queue and the command returns its id. `--status` reads the result once; `--wait` waits for it.
