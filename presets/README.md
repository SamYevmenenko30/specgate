# Presets — a dialect, as data

A preset is the config that makes this framework read ONE repository's specs
exactly as that repository writes them today. They are the proof that the seam
in [config contract](../packages/core/src/config.mjs) is in the right place:
every difference between the four corpora this was extracted from is
expressible as data, and none of them needed a fork of the gate.

Three of those four presets name a private repository and stay with it.
`physarum.mjs` is here because it describes a dialect rather than a corpus —
the spec shape two of those repositories share — and its header names the four
sections this framework does not enforce yet.

They are also the adoption path. A repository's own `specgate.config.mjs` is

```js
import physarum from 'specgate/presets/physarum.mjs';
export default { ...physarum, ticketPrefixes: ['ABC'] };
```

and from there you override what differs. `node tools/adoption-report.mjs`
counts what a preset finds in a corpus you point it at.

## The keys SG-A2 added, and why each one is a key rather than a rule

Each of these was measured on the corpora before it existed. A key is how a
corpus's convention enters a gate without forking it; a rule the gate hardcodes
is how the next adoption becomes a fifth copy.

| key | default | what the measurement said |
|---|---|---|
| `acRowHome` | `'statement'` | 317 criteria in the largest corpus cite no statement. 294 open with `out of scope:` / `deferred:` / `blocked:`, the rest name the module that proves them. Only **four rows in 161 specs** leave both columns empty, so `'declared'` is a corpus's real convention and not a concession |
| `acRowHomeMarkers` | `blocked`, `deferred`, `out of scope` | not invented here: this is the vocabulary that corpus's own `spec-gate` prints in its failure message |
| `citationScope` | `'spec'` | eleven tickets carry more than one spec file and cite across them — 27 findings' worth |
| `fileNameRule` | `'id-prefix'` | 42 spec files are `<ID>-slug.md`; the id is still in the name, so the strict form is available and not the default |
