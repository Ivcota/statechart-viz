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

The page keeps the active leaves and remembers, for each compound a transition leaves, the leaf that was active. A light pill takes its edge and a dim pill does not. An always edge fires on its own while its source is active. An after edge waits the delay on that edge, then takes it only if that source is still active. Neither of those is a pill you click. A history state restores the child you left, and a deep history state restores the leaf. Both use the parent's initial child when nothing was remembered. Restart and the R key clear that memory and those waits and return to the initial leaves. Guards stay captions. The page keeps a context object from the input, or an empty object when the input has none. A transition may include a code line and an assign object. Taking the transition copies assign onto context and keeps a step. The code line is text, and the page does not run it. The list holds the latest 12 steps. Restart puts the starting context back and clears the steps. An always transition and an after transition record a step the same way when they fire. A panel beside the chart shows the word state, the context as JSON, and each step with the leaf you left, the leaf you entered, the label, and the code line when there is one. On a narrow window the panel sits under the chart.

The script is next to this file, in `scripts/render-statechart.mjs`. It does not import a state-machine library. The page steps events with its own script.

## Produce

1. A machine config as JSON. Copy the shape in [templates/coffee.json](templates/coffee.json).
2. Save that object as `machine.json`. That file is the input. Do not pass a diagram drawn by hand.
3. Render and open the page:

```bash
node scripts/render-statechart.mjs machine.json -o machine.html
```

`machine.html` is the deliverable. Open it in the browser.

## Machine

State keys are the words on the cards (`Ready`, `Steaming milk`). Events are `UPPER_SNAKE`. One `initial` per machine and per compound or parallel region. `type: "final"` ends a region. Put an event on the parent when every child handles it the same way. Keep guards and invoked work as names in the JSON so the chart can label them.

The script draws `on`, `after`, `always`, `onDone`, `invoke.onDone`, `invoke.onError`, and `type` of `final`, `parallel`, or `history`. It also reads `context`, and `code` and `assign` on a transition object. A string target has no code and no assign. A guard is the caption `if <name>`. Copy [templates/latte.json](templates/latte.json) or [templates/order.json](templates/order.json) when the shape matches.

## Check

Before handing the page over, run:

```bash
node scripts/render-statechart.mjs --self-test
```

The script also exits with an error if a state cannot be reached from the initial state, or a transition names a missing target. The page it writes is the chart. The active state is bright. A light pill is an event you can send, and the pointer appears on that pill. A dim pill is not available. Restart, or the R key, returns to the initial state.
