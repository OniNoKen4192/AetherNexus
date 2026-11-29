# Dependency-aware cargo lore

The Bridge displays the product each assigned stream produces and the products it receives from upstream streams. Delivery details show the stream product alongside the existing ship and voyage manifest. Hover over a product for its description. The planet view keeps stream IDs visible, and the delivery view keeps its task IDs, specs, and audit information.

## Configuration

Fictional cargo uses deterministic names and descriptions by default. To generate a manifest, add the following to `.nexus/config.json` and restart `nexus serve`.

```json
{
  "cargo_lore": { "provider": "claude" }
}
```

`provider` names an existing `claude-sdk` provider. The optional `model` field overrides that provider's `models.fast` value. The SDK's `haiku` alias is the default when neither is set. Generation uses the provider's existing authentication, budget, and account quota. Remove `cargo_lore` to disable further generation. The Bridge continues to show previously generated products and falls back to standard freight for other streams.

## Lifecycle

- The server scans open systems at startup and listens for committed `planet.assigned` events from the Bridge and CLI. Once all stream references resolve and the graph is acyclic, the worker sends one request for the whole graph. Existing planet names, planet kinds, the system's naming theme, and configured fleet factions give the model worldbuilding context. The SDK runs a single turn with tools and project settings disabled in a temporary directory.
- The worker validates complete coverage of the requested stream IDs, rejects duplicate or unexpected IDs and fields, and bounds each text field. It makes at most two attempts, each with an eight-second deadline. Unresolved graphs, unsupported providers, and prompts above 32 KiB of text use the same deterministic fallback. The Bridge renders labels and descriptions as plain text.
- The SQLite event log records each completed revision, including attempts that ended in fallback. A canonical graph fingerprint identifies the revision. The commit rechecks the graph and any existing manifest in the same transaction. On a graph change, each stream whose planet and upstream inputs still match keeps its generated product. Models receive those products as fixed context for their downstream outputs. The Bridge uses fallback text while a stream awaits its generated product or until the next graph change after both attempts fail.
- Fleet HQ map approval and planet-to-HQ carrier transfers are future integration points. When map approval exists, queue generation after committing its graph and pass the authoritative revision through the final commit check. When carriers fly, use the producing stream's persisted lore on their manifests. Today, the delivery UI presents the planet's product as stream context alongside the voyage's own catalogue cargo.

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
