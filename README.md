# ton-llm

**A language model stored in TON smart contracts, downloaded from the chain and run on your device.**

The weights of a small LLM live in 18 contracts on TON mainnet. A client reads them back, checks every SHA-256 and runs the model locally: no server, no API, nothing you type leaves the device. The same model runs in a web page, in TON Browser's messenger (a **Bot** tab) and in a TON Messenger bot.

![TON Browser: the Bot tab answering with the on-chain model](report/browser-ai-owner-5.png)

## On mainnet now

| | |
|---|---|
| Manifest | [`EQC12sq_RLRSRcp7Xr-IpRTf4UfGiXHbtEghC0_jRGkukqus`](https://tonviewer.com/EQC12sq_RLRSRcp7Xr-IpRTf4UfGiXHbtEghC0_jRGkukqus) |
| Model | `stories260K` + `tok512` from [karpathy/llama2.c](https://github.com/karpathy/llama2.c) (MIT), 1,062,767 bytes |
| Contracts | 18 chunk contracts + 1 manifest, deployed 2026-12-14 |
| Cost | 1.503 TON: deploy + 1 year of storage rent |
| Licence on chain | the MIT notice is stored inside the manifest, next to the bytes |

The model is tiny on purpose: 260K parameters, it continues short English children's stories and knows no facts. It was chosen as the cheapest real model that proves the whole path. Any model is a parameter (the manifest address), not part of the design.

## How it works

```
model files ──split──▶ 62 KB chunks ──deploy──▶ chunk contracts (address = hash of the bytes)
                                                      │
manifest (names, sizes, sha256, chunk addresses) ─────┘──▶ manifest contract  ← the one address to publish

client: manifest address ─▶ read manifest ─▶ read 18 chunks ─▶ sha256 per chunk and per file ─▶ cache ─▶ run locally
```

- **Chunk contract** (`contracts/chunk.tolk`, Tolk): immutable. Its data is `[sealed:1][ref: payload tree]`, so the address is a function of the bytes it holds. Deploy is two steps: pre-fund the address, then one external message carrying the code and data. The contract accepts that external once and rejects every later one for free, so nobody can drain the prepaid rent.
- **Layout:** 127 bytes per cell in a 4-ary tree (depth far below 512); 490 cells = 62,230 bytes per chunk, so the deploy message is 64,310 bytes, under the 65,535 limit.
- **Reader** (`src/reader.js`, `src/boc-lite.js`): no dependencies, browser and Node. Reads account data through toncenter v2 `getAddressInformation` (or a local snapshot), rebuilds the bytes, refuses anything whose SHA-256 differs from the manifest. Retries the public API's ~1 request/s limit (HTTP 429 or `code: 429` in the body).
- **Inference** (`src/llama2.js`): the llama2.c forward pass, BPE tokenizer and sampler in plain JS.

## Where it runs

| Client | What it does | Code |
|---|---|---|
| Web page | open `web/index.html`, pick mainnet, load, generate | `web/` (no CDN, works from `file://` and from a TON Storage bag) |
| TON Browser | **Bot** tab in the messenger: downloads from the contracts with progress, verifies, caches, chats on the device; optional AI draft button in chats | branch [designervoid/Tonnet-Browser:onchain-llm](https://github.com/designervoid/Tonnet-Browser/tree/onchain-llm) · proposal [Tonnet-Browser#155](https://github.com/TONresistor/Tonnet-Browser/issues/155) |
| TON Messenger | a bot process on the unmodified core: answers DMs and @mentions with the on-chain model | [`bot/`](bot/) · proposal [tonnet-messenger#3](https://github.com/TONresistor/tonnet-messenger/issues/3) |

## What it costs (measured on the live mainnet config)

Deploy **0.59 TON per MB** once; rent **0.52 TON per MB per year** (config 18 charges rent per cell). Rent can be topped up any time by sending TON to the chunk contracts; a contract that runs out freezes and anyone holding the bytes can restore it by paying the debt.

| Size | Contracts | Deploy | Rent / year |
|---|---|---|---|
| 1 MB | 17 | 0.63 TON | 0.55 TON |
| this demo, 1.06 MB | 19 | 0.67 TON | 0.58 TON |
| 8.17 MB (size of Brok, the model inscribed on Bitcoin for ~0.021 BTC) | 132 | 4.9 TON | 4.25 TON |
| 100 MB | 1,607 | 59.5 TON | 51.8 TON |
| gpt-oss-20b, 13.76 GB | 221,137 | ~8,200 TON | ~7,100 TON |

For anything over a few MB, a TON Storage bag with its SHA-256 anchored on chain is the sensible form; contracts are the only option the protocol itself keeps alive. Full method and comparison: [`report/report.html`](report/report.html) (Russian).

## Run it

```sh
npm install
npm test                              # pack/unpack round trip, deploy on a local chain with the live mainnet config, inference
npm run build                         # compile the contract, build web/ton-llm.js
open "web/index.html?chain=https%3A%2F%2Ftoncenter.com%2Fapi%2Fv2&manifest=EQC12sq_RLRSRcp7Xr-IpRTf4UfGiXHbtEghC0_jRGkukqus"
npm run costs -- <TON price in USD>   # re-measure fees on the live config
```

Deploy your own (testnet by default; mainnet with `NETWORK=mainnet`):

```sh
YEARS=1 node scripts/deploy.mjs <secret-dir>   # creates a wallet in <secret-dir> (mnemonic mode 600, never printed), prints its address and the amount
# fund the address (testnet: @testgiver_ton_bot), run the same command again: it funds the chunks, deploys, reads back and verifies
```

`TONCENTER_API_KEY` lifts the 1 request/s limit.

## Layout

```
contracts/chunk.tolk   chunk contract
src/                   pack (chunker), reader + boc-lite, llama2, attribution
scripts/               compile, deploy, costs, local run, mainnet funding watcher
web/                   static demo page
bot/                   TON Messenger bot on the unmodified core
drafts/                proposal drafts for TON Browser and TON Messenger
report/                cost report and screenshots
```

## License

Apache-2.0 for this repository's code (LICENSE, NOTICE). The model files and the llama2.c port are MIT, Copyright (c) 2023 Andrej (karpathy/llama2.c); see NOTICE.
