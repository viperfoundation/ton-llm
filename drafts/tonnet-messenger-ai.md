# Proposal (draft): an opt-in local AI participant for tonnet-messenger

*Status: draft for discussion, not filed. Line references are to the `tonnet-messenger-multidomain-main` snapshot. "Assumption" marks claims I did not check in code.*

## Problem
Communities and DMs have no automation. There is no bot concept in the core: the only programmatic surface is the headless JSON-RPC client. Hosted AI bots would add a server, an API key and a party that reads every message, which goes against the messenger's model.

## User story
"As a community owner I add `helper.ton` to my room. It answers questions in the room with a small open model. The model is named on chain and checked by hash. It runs on the machine of whoever operates `helper.ton`. No message leaves that machine for an AI provider."
"As a user I DM `helper.ton` and get an answer, or nothing if its operator is offline."

## Design
**1. The participant is an ordinary client.** The bot is a separate process that runs `tonnet-messenger --state <botdir> run --stdio`. The browser starts the core the same way (`src/main/messenger/client-manager.ts:89-106` in tonnet-browser). The core speaks newline-delimited JSON-RPC 2.0 on stdio. That transport is set up in `internal/clientcli/root.go:97-113`, and stdio is the only transport it supports (`:103`). The bot has its own identity. It publishes its key under a `.ton` domain with the existing `msg_id` category (`internal/tondns/tondns.go:25`). Nothing new is needed in the protocol.

**2. Input and output use existing methods.**
- Incoming messages arrive as notifications pumped from `Client.Notifications()` (`internal/clientrpc/server.go:70`):
  - `room.event`, emitted at `internal/client/client.go:1494`
  - `dm.message`, emitted at `internal/client/dm_runtime.go:404` and on replay at `dm_replay.go:74`
- Replies use `room.sendMessage {room,text}` (`server.go:441`) and `dm.send {recipient,text}` (`server.go:514`).
- `room.join` (`:352`), `room.getTimeline` (`:419`) and `identity.resolve` (`:334`) give context and addressing.
- So v1 is an external program (`tonnet-ai-bot`). It needs **zero core changes.**

**3. The model is resolved by name and verified.**
- The bot reads a record on a `.ton` domain: `bag_id`, `sha256`, `bytes` and `format`. The core already reads arbitrary categories with tonutils-go `GetRecord(category)` in `resolveKey` (`internal/tondns/tondns.go:281-306`).
- `ParseTextRecord` (`:150-175`) accepts only `dns_text` (`0x1eda`) and then parses a room key. A model record would need a sibling parser that reuses the same `dns_text` decoding.
- The bot fetches the bytes over TON Storage (bag) or from chunk contracts. It refuses to load them unless SHA-256 matches.
- Inference is local: llama2.c-style C or JS for tiny models, llama.cpp/MLX for larger ones (assumption: the operator's choice, outside the core).

**4. Opt-in and visibility.**
- The bot only acts in rooms it was explicitly joined to, and only in DMs that someone else started.
- Every reply is prefixed with a fixed marker ("AI, model `<name>` sha256 `<8 hex>`"), so humans always know.
- v2 (core change, optional): a `kind: "bot"` flag on the identity record, so clients can badge or mute bots. Today the identity record is a room-key text (assumption: no profile fields exist).

**5. Abuse and spam limits (in the bot, v1).**
- Per-room and per-sender rate limits, for example 1 reply per 20 s per sender and 30 per hour per room.
- Max output tokens. Replies only when mentioned or asked directly.
- Ignore other bots' markers to avoid loops.
- Room moderators can still revoke and mute through the existing moderation events (`server.go`, `EventModeratorRevoke` near `:512`).
- Assumption: rooms have no server-side rate limit today; I found none in `internal/community`.

## Who runs inference
The operator of the bot identity runs it on their own machine. If it is offline, nothing answers. This is deliberate: no relay or server ever sees plaintext beyond what the messenger already exposes.

## Backward compatibility
v1 is a separate binary and an ordinary identity, so existing clients see normal messages. v2's `kind` flag must be optional so that old clients ignore it.

## Privacy and security
- The bot sees what any room member sees. DMs to the bot are readable by its operator, so say that in the bot's profile text.
- Model integrity comes from the on-chain sha256. The weights are data, not code, but the runtime must still bound the token count and memory.
- Prompt injection can only make the bot say things. It holds no wallet and calls no tools in v1.

## Costs (measured on the live mainnet config, TON = $0.778, 2026-12-14)
- Model record on a domain: one DNS record update. This is one transaction, about 0.01-0.05 TON (assumption: not measured).
- Tiny model in contracts, 1.06 MB: 0.67 TON upfront plus 0.58 TON/year rent.
- Same bytes as a TON Storage bag: a provider at the p25 market rate (2,500 nanoTON/MB/day) costs about 0.001 TON/year. The median rate (1,000,000) costs about 0.39 TON/year.
- gpt-oss-20b (13.76 GB) as a bag: 4.8-16 TON/year with the cheapest providers that accept files over 13.8 GB (954-3,256 nanoTON/MB/day). Those rates are self-declared and unverified.
- Inference costs nothing on chain.

## Phased plan
1. Build `tonnet-ai-bot`, a separate repo. It spawns the core over stdio, does the rate limiting and marker, and runs a stories260K demo bot.
   - **Prototype done (2026-12-14, local only):** `~/Desktop/tonnet-ai-bot` is about 130 lines of Node plus tests, with zero core changes.
   - A local e2e test (`node test/e2e.mjs`) starts these processes on 127.0.0.1 with `--direct`:
     - one `tonnet-messenger-server serve --local --dm --sequencer <room>` node,
     - the bot's core,
     - a user core.
   - What it proves:
     - A DM gets an AI-marked reply.
     - A second DM inside the per-sender window gets nothing.
     - An AI-marked DM is ignored.
     - An unmentioned room message gets nothing, and an `@helper` mention gets an AI-marked room message.
   - Not proven: mainnet DHT relay discovery and `.ton` name resolution.
   - Left: a mainnet run with a real relay and a `.ton` name, plus a supervisor and restart. About 1 day.
2. Add a model record parser next to `ParseTextRecord` and a "model by name" resolver shared with the browser. Effort: about 1 day.
3. Optional: the `kind: bot` identity flag plus a badge and mute in the TUI and browser UI. Effort: about 2-3 days.
4. Larger models (gpt-oss-20b) for operators with GPUs, using the same flow with a different runtime.

## Open questions
- Should bots be allowed in DMs at all, or only in communities by default?
- Which record format: `dns_text` with JSON, or a new category such as `ai_model`?
- Should the core rate-limit per identity so that a rogue bot cannot flood a room?

## Mode 2: on-device assistant for every user

*Mode 1 (above) is one operator running a bot identity. Mode 2 is different: every user's own TON Browser runs a small model for that user only. Line references in this section are to `tonnet-browser-multidomain` at `d1da0be`.*

**What the user gets.** Three buttons next to the chat composer, all local, nothing sent anywhere:
- **Summarise chat**: the last N messages of the open room or DM become a short summary.
- **Draft reply**: proposes a reply. It is placed in the composer and never sent automatically, so the user edits and presses Send.
- **Translate**: one message, or the composer text, into the user's language.

**Where each piece already exists**
- *Chat context.* Room history already reaches the main process through `room.getTimeline` (`src/main/ipc/handlers/chat.ts:389`, `:612`, `limit: 100`). Live messages arrive through `room.event` and `dm.message` (`chat.ts:323`, `:338`). DM history is kept by the browser, which renders `dm.messages` (`ChatSidebar.tsx:143`). The assistant reads these and needs **no core change and no new RPC**.
- *Output.* The composer is a plain controlled `<input value={input} onChange=...>` (`src/renderer/src/features/messenger/components/chat/ChatRoomView.tsx:421-440`). "Draft reply" calls `onInput(text)`. Sending stays the existing `room.sendMessage` / `dm.send` path (`chat.ts:508`, `:523`). DMs are capped at 1,400 bytes by the core (`community.MaxDMPlaintextBytes`, core `internal/community/crypto.go:26`), so drafts are cut to that.
- *Model delivery.* The model is a TON Storage bag. The browser's daemon already adds bags with `download_all` (`src/main/storage/http-client.ts:96-105`). It reports `downloaded`/`size` progress (`src/shared/ipc-contract/storage.ts:25-50`, `http-client.ts:90`) and writes into the user's download path (`src/main/storage/daemon.ts:133`). The daemon listens on 127.0.0.1:5555 (see the browser draft). A model manager waits until `downloaded == size`, hashes the file and loads it only if SHA-256 matches.
- *Naming and integrity.* A `.ton` name carries the record `ai_model={"bag":"<hex>","sha256":"<hex>","bytes":N,"format":"gguf"}`. DNS results already expose `text_records` (`src/wallet-engine/schemas.ts:74`). The same sha256 can also be anchored on chain, either in a tiny contract or as the manifest in our chunk-contract reader (`src/reader.js` in ton-llm). A swapped bag then fails closed.
- *Runtime bundling.* The core binary ships under `resources/bin/<platform>` and is resolved by `getBinaryPath` (`src/main/utils/paths.ts:9-22`). It is copied to `Contents/Resources/bin` by `electron-builder.yml:62-66`, with a universal mac build (`:69`, `x64ArchFiles` `:74`). A runtime binary (for example llama.cpp `llama-server` or a small CLI) is bundled the same way. It is spawned like the messenger core (`src/main/messenger/client-manager.ts:89-106`), using the same `NativeProcessSupervisor` that Cocoon uses (`src/main/cocoon/manager.ts:15`).
- *Opt-in.* Add a toggle next to the existing experimental messenger toggle (`src/renderer/src/features/settings/components/sections/ExperimentalSection.tsx:26-30`). The download happens only after the user accepts the size.

**Model choice (assumptions, not measured here).**
- A 1-3B instruct model at 4-bit, for example Qwen2.5-1.5B-Instruct or Llama-3.2-1B/3B-Instruct in GGUF Q4_K_M, is about 1-2 GB on disk. It needs about 1.5-3 GB RAM at 2k context.
- On Apple Silicon it should give tens of tokens per second, and slower on older x86. Summary quality on 100 short chat lines, and translation quality for RU/EN, are unmeasured. Check licences before bundling: Llama has its own licence and Qwen2.5 is Apache-2.0 for most sizes.
- The stories260K demo used in Mode 1 cannot follow instructions. It proves the plumbing only.

**Cost.** One bag of about 1.5 GB at the p25 provider rate (2,500 nanoTON/MB/day) is about 1.4 TON/year. At the median rate (1,000,000) it is about 550 TON/year. This is linear scaling from the measured per-MB rates above, an assumption about the provider market. Each user's download uses peers and providers, not a server we run. Inference is free.

**Privacy.** Chat text goes only to a local process over a pipe and is never written to disk by the assistant. This differs from Cocoon, which the browser already integrates as a separate staking/runner flow (`src/main/cocoon/manager.ts:1-6`) and which sends prompts to remote TEE hosts (assumption: from Cocoon's public design, not checked in this repo). Mode 2 stays fully on the device.

**Effort (assumption).**
- Model manager (add bag, wait for completion, verify sha256, record lookup): 3-4 days. This is shared with the browser draft's phase 2.
- Bundled runtime plus supervisor wiring: 2-3 days, plus signing/notarisation of one more binary.
- Three composer actions and prompt templates: 2 days.
- Evaluation of summary/translation quality on real chats: 2 days.

**Relation to Mode 1.** Mode 1 runs a bot identity that others talk to. Mode 2 is a private helper inside the user's own client. They share the model record format, the sha256 check and the runtime binary.
