#!/bin/zsh
# usage: report/update.sh "<status html>"  -> rewrites the STATUS block and re-renders ~/Desktop/ton-llm-report.pdf
cd "${0:A:h}"
python3 - "$1" <<'PY'
import re,sys,datetime
s=open('report.html').read()
t=datetime.datetime.now().strftime('%d.%m %H:%M')
blk=f'<!--STATUS--><div style="border:2px solid #2aa9f0;padding:8px 12px;margin:10px 0"><b>Статус {t}:</b> {sys.argv[1]}</div><!--/STATUS-->'
open('report.html','w').write(re.sub(r'<!--STATUS-->.*?<!--/STATUS-->',blk,s,flags=re.S))
PY
P=$(mktemp -d)
nice -n 19 "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --disable-gpu --user-data-dir=$P/prof --no-pdf-header-footer --print-to-pdf=$P/r.pdf "file://$PWD/report.html" 2>/dev/null
[ -s $P/r.pdf ] && cp $P/r.pdf ~/Desktop/ton-llm-report.pdf
rm -rf $P
