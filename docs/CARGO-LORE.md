# Dependency-aware cargo lore

When generated lore is available, the Bridge shows what each stream produces and what it receives in the waterfall. A transfer ship's manifest shows the planet's finished product on a trip to Fleet HQ or the upstream products on a supply run back to the planet. Hover over a product for its description. The manifest shows its manufacturer and designation when provided.

## Configuration

To enable generated cargo lore, add the following to `.nexus/config.json` and restart `nexus serve`.

```json
{
  "cargo_lore": { "provider": "claude" }
}
```

`provider` names an existing `claude-sdk` provider. The optional `model` field overrides that provider's `models.fast` value. The SDK's `haiku` alias is the default when neither is set. Each attempt requires an `ok` fuel reading for the chosen provider and model; a provider with no `pool` block (or `pool.kind: "free"`) needs no reading and is held only after it hits the wall. Remove `cargo_lore` to disable further generation. Previously generated products remain visible, and the Bridge omits lore for streams without a generated product.

## Lifecycle

- The server scans open systems at startup and listens for committed `planet.assigned` events from the Bridge and CLI. A 500 ms debounce groups assignments. Once all stream references resolve and the graph is acyclic, the worker sends one request for the whole graph. Only stream IDs and dependencies, planet names and kinds, the system's naming theme, configured fleet factions, and retained lore go in the prompt. The SDK runs a single turn with tools and project settings disabled in a temporary directory.
- The worker checks the pool before each of at most two attempts, each with an eight-second deadline. A fuel reading or voyage return can wake a graph deferred before its first attempt. The worker validates all requested IDs and text fields, rejects extra fields and prompts above 32 KiB, and supplies plain text to the Bridge. A voyage's standard catalogue draw remains available as its fallback.
- The SQLite event log records each completed revision, including attempted revisions with no usable output. A canonical graph fingerprint identifies the revision. The commit rechecks the graph and any existing manifest in the same transaction. On a graph change, each stream whose planet and upstream inputs still match keeps its generated product. The model receives those products as fixed context for downstream outputs.
- The Bridge reads lore for both directions of existing `carry` voyages. Delivery and customs rows keep their existing displays. Fleet HQ map approval can queue generation after it commits an authoritative graph once that lifecycle is implemented.

## Example manifests

These sample model responses illustrate a linear chain and a graph with branching, convergence, and independent products.

**Orbital navigation**

| Stream | Receives from | Cargo | Manufacturer and designation |
| --- | --- | --- | --- |
| `optics` | | Interferometer lens blanks | Atlas Optical · AO-14 |
| `sensors` | `optics` | Stellar alignment heads | Meridian Instruments · MI-23 |
| `navigation` | `sensors` | Orbital approach beacon kit | Meridian Instruments · MI-80 |

**Survey instruments and harbor data**

| Stream | Receives from | Cargo | Description |
| --- | --- | --- | --- |
| `lenses` | | Calibrated lens blanks | Standard optics for survey and observatory instruments. |
| `detectors` | | Radiation-shielded detector tiles | Imaging tiles rated for long exposures in orbit. |
| `observatory` | `lenses`, `detectors` | Long-baseline observatory heads | Lens and detector assemblies for deep-space arrays. |
| `glaciers` | `lenses` | Glacier mapping cameras | Wide-field cameras for seasonal surveys from orbit. |
| `harbor` | | Harbor current atlas | An independent navigation dataset for local pilots. |
