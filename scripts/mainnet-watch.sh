#!/bin/zsh
# waits for the mainnet wallet to be funded, deploys, verifies, updates the report
cd "${0:A:h}/.."
S=~/.config/ton-llm/mainnet; A=$(head -1 $S/address.txt)
report/update.sh "Ждём пополнения кошелька <code>$A</code> на $(sed -n 2p $S/address.txt) TON (QR: ~/Desktop/ton-llm-topup-qr.png). Как придут деньги, выкладка запустится сама."
while true; do
  NETWORK=mainnet YEARS=${YEARS:-1} nice -n 10 node scripts/deploy.mjs $S > logs/mainnet.log 2>&1; rc=$?
  [ $rc -eq 0 ] && break
  [ $rc -ne 2 ] && { report/update.sh "Ошибка выкладки (код $rc), смотрю: $(tail -1 logs/mainnet.log | sed 's/[<>&]//g')"; sleep 120; continue; }
  sleep 60
done
M=$(python3 -c "import json;print(json.load(open('build/mainnet.json'))['manifest'])")
report/update.sh "<b>Модель в mainnet.</b> 19 контрактов, sha256 сверен по сети. Манифест: <code>$M</code>. Открыть: web/index.html?chain=https%3A%2F%2Ftoncenter.com%2Fapi%2Fv2&amp;manifest=$M"
