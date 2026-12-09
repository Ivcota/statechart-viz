# statechart-viz

A statechart you can hand to someone. One HTML file, dark canvas, cards and pills. Click the bright pill and the chart moves. Step back through every click. Copy link puts the steps in the URL, so the person you send it to opens the same step. Nothing to install in the page, and no state-machine library.

<p align="center">
  <img src="docs/coffee.png" width="380" alt="A coffee chart. Ready is lit, ORDER is the bright pill, and CANCEL is dim until brewing starts.">
</p>

## Install

```bash
npx skills add Ivcota/statechart-viz --skill statechart-viz
```

For your user, and no prompts:

```bash
npx skills add Ivcota/statechart-viz --skill statechart-viz -g -y
```

Then name the skill and describe the flow in plain language. The agent writes the page.

## Walk someone through a flow

A counter. One order in flight. You can cancel only while it is brewing.

<p align="center">
  <img src="docs/coffee.png" width="380" alt="Ready points to Brewing through ORDER, then to Served. CANCEL returns to Ready.">
</p>

```json
{
  "id": "coffee",
  "initial": "Ready",
  "states": {
    "Ready": { "on": { "ORDER": "Brewing" } },
    "Brewing": { "on": { "BREWED": "Served", "CANCEL": "Ready" } },
    "Served": { "type": "final" }
  }
}
```

Open the page and click **ORDER**. Ready goes quiet, Brewing lights up, and **BREWED** and **CANCEL** become the pills you can press. **Restart**, or the R key, puts the cup back on the counter.

The same shape is a signup, a kettle, or a door. Idle, the one thing happening, and done.

## A step with steps inside it

A latte is not one action. Grinding, brewing, and steaming sit inside Preparing. Cancel works from any of those, because it lives on the parent.

<p align="center">
  <img src="docs/latte.png" width="320" alt="Preparing holds Grinding, Brewing, and Steaming milk. CANCEL on the outside returns to Ready.">
</p>

Ask for this when a process has a name people use ("Preparing", "Checkout", "Review") and smaller steps inside it. Put the shared exit on the parent so you do not copy it onto every child.

The file is [templates/latte.json](skills/statechart-viz/templates/latte.json).

## Two things at once

The coffee and the donut do not wait on each other. Pickup lights up only when both regions are finished.

<p align="center">
  <img src="docs/order.png" width="720" alt="Coffee and Donut run side by side. A done pill leads to Ready for pickup.">
</p>

This is a deploy (build and tests), a kitchen ticket, or a move-in checklist. Each region has its own events. The outside waits until every region is done.

The file is [templates/order.json](skills/statechart-viz/templates/order.json).

## A door that needs a key

A guard that reads context decides whether a pill works. The door opens only after UNLOCK sets `key` to true.

```json
{
  "id": "door",
  "initial": "Shut",
  "context": { "key": false },
  "states": {
    "Shut": {
      "description": "Shut. It opens only with the key.",
      "on": {
        "UNLOCK": { "target": "Shut", "assign": { "key": true } },
        "OPEN": { "target": "Open", "guard": "key" }
      }
    },
    "Open": {
      "description": "Open.",
      "on": { "CLOSE": "Shut" }
    }
  }
}
```

Open the page. **OPEN** is dashed, and a click does nothing. Click **UNLOCK**. The panel shows `"key": true`, and **OPEN** lights up.

A guard can compare and combine values, as in `cups > 0`, `status == "waiting"`, or `cups > 0 && !paid`. A bare name reads that key from context, and a missing key is false. A phrase that is not an expression, such as `still warm`, stays a caption and blocks nothing. To count, write the assign value as an expression, as in `"cups": "= cups + 1"`. Any other assign value is copied as it is. A `description` is the line under the status while that state is active.

The file is [templates/door.json](skills/statechart-viz/templates/door.json).

## Play it back

The page keeps every step you take. These keys and buttons work on any chart.

- Press 1 through 9 to send the bright pills in order. The status line numbers them.
- Press the left and right arrows, or click **Back** and **Forward**, to move through the steps. Home goes to the start, and End goes to the latest step.
- Click a step in the panel to jump to it.
- Click a pill or press a digit while you stand on an earlier step. The page continues from there and drops the steps after it.
- Click **Copy link**. The steps go into the URL hash, and opening that URL replays them.
- Press R, or click **Restart**, to start over.

## Prompts worth trying

Paste one of these after you name the skill.

**A checkout that gives up.** Cart, paying, paid. A decline returns to the cart. If paying sits there for 15 minutes, it returns to the cart on its own.

**A deploy you can watch.** Build and tests run together. Ship only when both pass. Either one failing returns to the start.

**A ticket you can leave.** Working contains Investigating and Waiting on the customer. Leaving the ticket and coming back restores the step you were on.

**An onboarding that moves itself.** Welcome, then account, then done. Welcome does not wait for a click.

Those last two use a delay, a history state, and an `always` edge. The page runs them. A delay waits, and you cannot click past it. History restores the child you left, and deep history restores the exact step. An `always` edge fires as soon as you arrive.

## Render one yourself

```bash
git clone https://github.com/Ivcota/statechart-viz.git
cd statechart-viz
node skills/statechart-viz/scripts/render-statechart.mjs skills/statechart-viz/templates/coffee.json -o coffee.html
```

Open `coffee.html`. The other templates sit next to that one: [latte](skills/statechart-viz/templates/latte.json), [order](skills/statechart-viz/templates/order.json), [a door with a key](skills/statechart-viz/templates/door.json), [a delay](skills/statechart-viz/templates/after.json), [a free move](skills/statechart-viz/templates/always.json), and [coming back](skills/statechart-viz/templates/recall.json).

State names are the words on the cards. Events are `UPPER_SNAKE`. A guard is drawn as a caption. A guard that reads context also blocks the pill until it is true.
