# TON Messenger AI bot (prototype)

A separate process that runs the unmodified tonnet-messenger core (`run --stdio`, JSON-RPC) and answers with the on-chain model.
The model bytes are read from the TON chunk contracts (mainnet manifest `EQC12sq_RLRSRcp7Xr-IpRTf4UfGiXHbtEghC0_jRGkukqus`) and refused unless every sha256 matches.

- Replies to DMs others start, and in rooms only when mentioned (`@name`). Every reply starts with `AI · stories260K · sha256 <8 hex>`; messages carrying that marker are ignored (no bot loops).
- Rate limits: 1 reply per sender per 20 s, 30 per room per hour (env `BOT_SENDER_MAX`, `BOT_SENDER_WINDOW_MS`, `BOT_ROOM_MAX`); `BOT_MAX_TOKENS` (64).
- `--greet <key|name.ton>` sends one DM so the bot shows up under Messages.

    CORE=/path/to/tonnet-messenger ./build-core.sh     # builds the core into bin/
    node bot.mjs --state ./state [--join <room>] [--greet alice.ton]
    node --test test/policy.test.mjs && node test/e2e.mjs   # e2e: local relay + bot + user core, offline except the model download
