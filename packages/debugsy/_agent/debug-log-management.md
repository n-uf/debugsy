# debugsy v2: how the log is kept

One ring per page holds every event, oldest first. The panel, `getSnapshot()`,
collectors and agents all read that one.

## Limits

| What | Default | Change it with |
| --- | --- | --- |
| Events kept | 4,096 | `configureDebugsy({ maxEvents })` |
| Estimated bytes kept | 8 MB (2²³) | `configureDebugsy({ maxBytes })` |
| Open spans | 256, for five minutes each | fixed |
| One value | depth 6, 50 keys, 50 items, 400 nodes, 2,048 bytes per string | the options of `snapshotValue`, for that call |
| One message | 2,048 characters | fixed |

When either ring limit is passed, the oldest events go. The panel says how many in
its status line, and `getSnapshot().evictedCount` has the number.

The panel draws only the rows in view, so it shows every event that is kept.

## Numbers that never go back

Each event has a `seq` that only grows within a page load, across `clear()` too.

- `dsy.getSnapshot(sinceSeq)` gives the events after that one. Its `droppedCount`
  says how many after it are gone, evicted or cleared.
- Every agent tool that returns `nextSeq` takes it back as `sinceSeq`.
- A reload starts over with a new `bootEpoch`. An agent that sends the old
  `bootEpoch` with its cursor gets everything, and `cursorReset: true`.
- A mark's id names its place (`mark-131`), and still works once the mark itself is
  evicted.

## Keep what matters

- Turn on the points you need, and not `*`.
- Events in the console as well: `dsy.setConsole(true)`.
- Everything, for longer than the ring holds it: `addCollector`.
- A copy to look at later: Export in the panel, or `exportTrace()`.
- An empty log: `dsy.clear()`. Nothing recorded at all: `dsy.emergencyStop(true)`.

Nothing of the log is saved across reloads. Only which points are on, and the
console setting, are kept in localStorage.
