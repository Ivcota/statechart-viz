---
name: statechart-viz
description: >-
  Builds a statechart and a self-contained HTML diagram: dark canvas, state
  cards, event pills, an initial dot, and a final bullseye. Use when the user
  asks for a state machine, statechart, or state machine visualizer, or names
  this skill.
disable-model-invocation: true
---

# Statechart viz

The diagram is the HTML file `scripts/render-statechart.mjs` writes. Run that script. Do not draw, restyle, or reimplement the page. Do not edit the script to change one chart.

The page keeps the active leaves and remembers, for each compound a transition leaves, the leaf that was active. A light pill takes its edge and a dim pill does not. An always edge fires on its own while its source is active. An after edge waits the delay on that edge, then takes it only if that source is still active. Neither of those is a pill you click. A history state restores the child you left, and a deep history state restores the leaf. Both use the parent's initial child when nothing was remembered.

The page keeps a context object from the input, or an empty object when the input has none. A guard that parses as an expression over context gates its edge. `key`, `cups > 0`, `status == "waiting"`, and `!paid` are guards of that kind. A bare name reads that context key, and a missing key is false. While its source is active and the guard is false, the pill is dashed and does not take a click. A phrase that does not parse, such as `still warm`, is only a caption and does not gate. A transition may include a code line and an assign object. An assign string that starts with `=` is an expression, such as `= cups + 1`. Any other assign value is copied onto context. The code line is text, and the page does not run it. `description` on a state is one line shown under the status while that state is active.

The page keeps every step. Back, Forward, and the arrow keys move through them. Home goes to the start, and End goes to the latest step. A click or a digit key while standing on an earlier step continues from that step and drops the later ones. Keys 1 through 9 send the bright pills in order. Restart and the R key clear the memory, the waits, and the steps, and put the starting context back. An after wait pauses while you look at an earlier step and resumes when you return to the latest one. Copy link writes the steps into the URL hash. Opening that URL replays them. A panel beside the chart shows State, the context as JSON, and the steps. Each step names the label, the leaf you left, the leaf you entered, and the code line when there is one. On a narrow window the panel sits under the chart.

The script is next to this file, in `scripts/render-statechart.mjs`. It does not import a state-machine library. The page steps events with the same player function the self-test runs.

## Produce

1. A machine config as JSON. Copy the shape in [templates/coffee.json](templates/coffee.json).
2. Save that object as `machine.json`. That file is the input. Do not pass a diagram drawn by hand.
3. Render and open the page:

```bash
node scripts/render-statechart.mjs machine.json -o machine.html
```

`machine.html` is the deliverable. Open it in the browser.

## Machine

State keys are the words on the cards (`Ready`, `Steaming milk`). Events are `UPPER_SNAKE`. One `initial` per machine and per compound or parallel region. `type: "final"` ends a region. Put an event on the parent when every child handles it the same way. Write a guard as an expression over context when it should block the pill. Keep invoked work as names in the JSON so the chart can label it.

The script draws `on`, `after`, `always`, `onDone`, `invoke.onDone`, `invoke.onError`, and `type` of `final`, `parallel`, or `history`. It also reads `context`, `description` on a state, and `code` and `assign` on a transition object. A string target has no code and no assign. A guard is the caption `if <name>`. Copy [templates/door.json](templates/door.json) for a guard and an assign. Copy [templates/latte.json](templates/latte.json) or [templates/order.json](templates/order.json) when the shape matches.

## Check

Before handing the page over, run:

```bash
node scripts/render-statechart.mjs --self-test
```

The script also exits with an error if a state cannot be reached from the initial state, a transition names a missing target, or an assign expression does not parse. The page it writes is the chart. The active state is bright. A light pill is an event you can send, and the pointer appears on that pill. A dashed pill has a guard that is false right now. A dim pill is not available. Restart, or the R key, returns to the initial state.
