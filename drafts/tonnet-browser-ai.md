# Proposal (draft): local AI models in TON Browser, named on chain and delivered by TON Storage

*Status: draft for discussion, not filed. Line references are to `tonnet-browser-multidomain`. "Assumption" marks claims not checked in code.*

## Problem
Pages and users have no way to use an AI model without a hosted API. TON already has the parts for a serverless path:
- names (TON DNS),
- content-addressed delivery (TON Storage; the browser bundles `resources/bin/mac/tonutils-storage`),
- on-chain hashes for integrity.

## User story
"I type `stories.ton` or `<bagid>.bag`. The browser shows: *Model stories260K, 1.06 MB, sha256 b0a5..., run locally?* I accept. It downloads over TON Storage, verifies, and runs in a sandboxed worker. A ton:// page can ask it for completions through a small permissioned API. Nothing leaves my machine."

## What exists today (code)
- **Storage daemon.** It is started with a random API login and password on 127.0.0.1:5555 (`src/main/storage/daemon.ts:136-175`). The client wraps `/api/v1/list`, `/details`, `/add`, `/remove` and `/stop` (`src/main/storage/http-client.ts:82-125`). Progress fields are already in the IPC contract (`src/shared/ipc-contract/storage.ts:25-50`). I found no size cap.
- **Bags as sites.**
  - `<64hex>.bag` becomes `ton://storage/browse/<id>` (`src/renderer/src/lib/url-utils.ts:28-35`).
  - With an `index.html` in the bag, `renderBag` calls `webContents.loadFile(...)` (`src/main/windows/tabs-storage.ts:312-333`), so the page runs as **file://**.
  - The tab is `sandbox:true`, `contextIsolation:true` and `webSecurity:true` (`src/main/windows/browser-view.ts:148-154`). Classic `<script src>` works there. `fetch()` of sibling files and ES modules probably does not (assumption: not tested).
  - `resolveBagDetails` waits only for the file list, not for the download to finish (`tabs-storage.ts:273-305`).
- **DNS.**
  - Resolution goes through the bridge `dns.resolve` (`src/main/ton-bridge/ws-bridge-client.ts:283`).
  - The result schema has fixed fields plus `text_records` (`src/wallet-engine/schemas.ts:61-76`), shown in `DnsPage.tsx:197`.
  - A `.ton` storage record is learned by parsing tonutils-proxy logs (`src/main/proxy/manager.ts:290-298`), which is fragile.

## Design
1. **Model record.** A `.ton` domain carries a text record, for example `ai_model={"bag":"<hex>","sha256":"<hex>","bytes":N,"format":"llama2c-fp32|gguf"}`. It is read from `text_records` (exists) and needs no new bridge call. The chain can also carry the bytes themselves: our prototype stores them in content-addressed chunk contracts and reads them with plain toncenter calls.
2. **Model manager (main process).**
   - Adds the bag through the existing `addBag`.
   - Shows progress from `/details` and waits for **completion**, not just the file list.
   - Computes SHA-256 over the files, compares it with the record, and only then marks the model "verified".
   - Keeps it in `userData/models/`. The UI is a page under Settings next to Storage.
3. **Runtime.** A dedicated utility process or worker runs inference, with WASM/JS for tiny models and llama.cpp for big ones (assumption: an extra binary under `resources/bin`). Memory and token limits are set per request.
4. **Page API.** The preload (`resources/preload/tonsite.js`, already attached at `browser-view.ts:148`) exposes `window.ton.ai.complete({model, prompt, maxTokens})`. A per-site permission prompt (like geolocation) asks first. The API returns text only. Pages never get file paths or raw weights.
5. **Fallback for bag pages.** A demo page that wants zero new API can ship its own JS engine and read weights from chain contracts. Our `web/` does this today, with classic scripts and relative URLs, so it fits the file:// constraint.

## Backward compatibility
Everything is additive: a new settings page, a new optional preload API, and an optional text record. Sites that do not ask are unaffected.

## Privacy and security
- Inference is local. Prompts never leave the machine.
- Integrity is enforced by sha256 from DNS or the chain before the first load, so a swapped bag fails closed.
- Weights are data, but the parsers are attack surface. Run them in the sandboxed utility process and bound the sizes from the record.
- The per-site permission and per-request token cap stop pages from burning CPU silently. Show an indicator while a model runs.

## Costs (measured on the live mainnet config, TON = $0.778, 2026-12-14)

| Item | Upfront | Per year |
|---|---|---|
| Demo model in chunk contracts (1.06 MB, 19 contracts) | 0.67 TON | 0.58 TON rent |
| gpt-oss-20b (13,761,300,984 B) in contracts | 8,194 TON (~$6.4k), 221,137 contracts | 7,125 TON (~$5.5k) |
| gpt-oss-20b as a bag | — | 4.8-16 TON with the cheapest 13.8 GB+ providers (self-declared rates); ~5,000 TON at the median rate |
| Hash and bag anchor (a tiny contract or DNS record) | <0.01-0.05 TON | ~0.0002 TON rent |

## Phased plan
1. Make the demo work as a bag site: upload `web/` as a bag and open `<bagid>.bag`. No code change; it validates the file:// path. Effort: hours.
2. Add the model manager: add bag, wait for completion, verify sha256, list models. Effort: 3-4 days.
3. Add model-by-name via the `ai_model` text record. Effort: 1 day.
4. Add the `window.ton.ai` preload API with a permission prompt and a tiny-model runtime. Effort: about 1 week.
5. Add a large-model runtime (llama.cpp binary) for gpt-oss-20b. Effort: about 1 week plus packaging.

## Open questions
- Should the storage-record path stop parsing proxy logs (`manager.ts:290`) and use a bridge DNS call instead?
- Text record or a dedicated DNS category?
- Which runtime ships by default, and is a 13 GB model in scope for a browser at all?
