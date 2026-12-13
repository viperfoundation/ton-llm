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
1. Build `tonnet-ai-bot`, a separate repo (about 300 lines of Go). It spawns the core over stdio, does the rate limiting and marker, and runs a stories260K demo bot. Effort: about 2 days.
2. Add a model record parser next to `ParseTextRecord` and a "model by name" resolver shared with the browser. Effort: about 1 day.
3. Optional: the `kind: bot` identity flag plus a badge and mute in the TUI and browser UI. Effort: about 2-3 days.
4. Larger models (gpt-oss-20b) for operators with GPUs, using the same flow with a different runtime.

## Open questions
- Should bots be allowed in DMs at all, or only in communities by default?
- Which record format: `dns_text` with JSON, or a new category such as `ai_model`?
- Should the core rate-limit per identity so that a rogue bot cannot flood a room?
