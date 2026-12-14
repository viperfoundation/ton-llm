# ton-llm: a language model stored in TON contracts, run in the browser

The model bytes live in chunk contracts on TON. A page reads them back, checks SHA-256, and runs inference in the tab.
Demo model: llama2.c `stories260K` (260K params, fp32, 1,056,540 B) + `tok512.bin` (6,227 B), MIT, from huggingface.co/karpathy/tinyllamas.

## Design
- `contracts/chunk.tolk`: an immutable chunk holder. Data = `[sealed:1][ref: payload tree]`, so the address is a hash of the bytes.
  Deploy = pre-fund the address, then ONE external message carrying the StateInit. That external is accepted once; later ones are rejected for free (nobody can drain the prepaid rent).
- Payload: 127 B per cell, 4-ary tree in heap order (depth stays far under 512). 490 cells = 62,230 B per chunk, so the external message is 64,310 B (limit 65,535).
- Manifest: JSON in its own chunk contract (file names, sizes, sha256, chunk addresses). Its address is the one thing to publish.
- `src/reader.js` + `src/boc-lite.js`: no-dependency reader (browser and Node). Sources: toncenter v2 `getAddressInformation` or a local snapshot.
- `src/llama2.js`: llama2.c forward pass, BPE tokenizer and sampler in plain JS.
- `web/`: static page, relative URLs, no CDN. `web/ton-llm.js` is a classic script (built from src) so it also works from `file://` and from a TON Storage bag opened in TON Browser.

## Commands
    npm install                 # local only
    npm run build               # compile contract (tolk-js), build web/ton-llm.js
    npm test                    # round trip + deploy on a local chain with the LIVE mainnet config + inference
    npm run costs -- 0.778      # measure deploy fee + 1-year rent on the live config, print the cost table
    open web/index.html         # loads the model from the sandbox snapshot (web/chain/sandbox-snapshot.js)

## Testnet (needs one human step)
1. `node scripts/deploy.mjs <secret-dir>` creates a test wallet (mnemonic in `<secret-dir>/wallet.mnemonic`, mode 600, never printed) and prints its address.
2. Get ~1.1 testnet TON from the Telegram bot @testgiver_ton_bot (send the address; usually 2 TON per request).
3. Rerun the same command. It funds the 19 chunk addresses in one wallet transfer, sends the 19 external deploys, reads everything back from testnet and checks SHA-256, then prints the page URL (`web/index.html?chain=...&manifest=...`).
Optional: `TONCENTER_API_KEY` raises the 1 request/s limit.

## Mainnet
Deployed 2026-12-14: manifest `EQC12sq_RLRSRcp7Xr-IpRTf4UfGiXHbtEghC0_jRGkukqus` (19 contracts, 1 year of rent prepaid, 1.503 TON). Open `web/index.html?chain=https%3A%2F%2Ftoncenter.com%2Fapi%2Fv2&manifest=EQC12sq_RLRSRcp7Xr-IpRTf4UfGiXHbtEghC0_jRGkukqus`.
Command: `NETWORK=mainnet YEARS=1 node scripts/deploy.mjs <secret-dir>`. Cost for this demo ~0.67 TON upfront + ~0.58 TON per year of rent (see `npm run costs`).

## License
Apache-2.0 for this repository's code (LICENSE, NOTICE). The model files and the llama2.c port are MIT (karpathy/llama2.c), see NOTICE.
