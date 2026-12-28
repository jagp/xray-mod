#!/usr/bin/env python3
"""Your own first request, with trimming off and on: two one-word `claude -p`
runs in an empty folder, their token counts read from the API's usage fields.
They bill your account like any prompt (about $0.05 to $0.40 together)."""
import json, shutil, subprocess, sys, tempfile
from pathlib import Path

plugin = Path(__file__).resolve().parent.parent / 'plugins' / 'xray-mod'
claude = shutil.which('claude') or sys.exit('claude is not on the PATH')
seen = {}
for trim in ('off', 'on'):
    settings = json.dumps({'pluginConfigs': {'xray-mod@inline': {'options': {'trim': trim}}}})
    with tempfile.TemporaryDirectory() as folder:
        (Path(folder) / 'settings.json').write_text(settings)
        out = subprocess.run([claude, '-p', 'Reply with the single word: ok', '--plugin-dir', str(plugin), '--settings', str(Path(folder) / 'settings.json'), '--output-format', 'json'],
                             cwd=folder, stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding='utf-8')
    try:
        result = json.loads(out.stdout)
    except ValueError:
        sys.exit(f'claude gave no result: {out.stderr[-500:] or out.stdout[-500:]}')
    usage = (result[-1] if isinstance(result, list) else result)['usage']
    seen[trim] = usage['input_tokens'] + usage['cache_creation_input_tokens'] + usage['cache_read_input_tokens']
    print(f'trim {trim:3}  {seen[trim]:>7,} tokens')
print(f"{1 - seen['on'] / seen['off']:.0%} less")
