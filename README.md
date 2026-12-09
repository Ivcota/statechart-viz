# statechart-viz

An agent skill that writes a statechart and a single HTML file that draws it. The page is dark, with state cards, event pills, an initial dot, and a bullseye on final states. The page does not load a state-machine library.

The skill runs only when you name it.

## Install

```bash
npx skills add Ivcota/statechart-viz --skill statechart-viz
```

That installs it for the agents on this machine. To install it for your user and skip the prompts:

```bash
npx skills add Ivcota/statechart-viz --skill statechart-viz -g -y
```

Ask the agent for a statechart. It writes one HTML file and opens it.

## Render a chart yourself

```bash
git clone https://github.com/Ivcota/statechart-viz.git
cd statechart-viz
node skills/statechart-viz/scripts/render-statechart.mjs skills/statechart-viz/templates/coffee.json -o coffee.html
```

Open `coffee.html`.
