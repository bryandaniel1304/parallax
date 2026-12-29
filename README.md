# PARALLAX

Spatial Monte-Carlo instrument for financial and strategic decisions. It runs locally in the browser.

## What's inside

- `src/engine`: Monte-Carlo simulation, distributions, causal DAG, sensitivity analysis, black-swan events, and tests
- `src/workers`: background simulation workers
- `src/scene`: 3D horizon view (React Three Fiber)
- `src/store`: local persistence with Dexie (IndexedDB) and Zustand

## Run

```bash
npm install
npm run dev
```

Tests: `npm test`. Type check: `npm run typecheck`.
