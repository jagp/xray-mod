#!/usr/bin/env python3
"""Paired task runs: the same coding task under several arms, billed cost and
pass/fail for each.

    run.py --data <SWE-bench_Pro-os checkout> --out <folder> --arms off,on --ids <file> --budget 100

One run:
  1. copy the task's repository out of its Docker image into a folder of its
     own, its git history dropped (the fix may be in it)
  2. run `claude -p` there, on this machine: the image never sees a
     credential. The project's own commands run inside the image, through
     `in-env`
  3. take the diff, apply it in a fresh container, run the task's tests
Runs bill the API key in ANTHROPIC_API_KEY, and stop before --budget could be
passed. Without a key nothing runs, unless --plan says a Claude plan may pay.
A run already in results.jsonl is skipped, so a stopped batch resumes.

Tasks from the reserved repositories are refused without --final: only the
checking agent, once, runs those (README.md).
"""
import argparse, concurrent.futures as cf, json, os, random, shutil, subprocess, sys, tempfile, threading, time
from pathlib import Path

TUNING = {'internetarchive/openlibrary', 'flipt-io/flipt', 'qutebrowser/qutebrowser', 'NodeBB/NodeBB', 'navidrome/navidrome'}
PLUGIN = Path(__file__).resolve().parent.parent / 'plugins' / 'xray-mod'
PROMPT = """Resolve the issue below in the repository in the current folder. Edit the source code; do not commit.

The project's dependencies are installed in a container that has this folder mounted at /app. Run project commands (tests, builds) there with: in-env '<command>'. Tests that check your work are hidden from you.

<issue>
{issue}
</issue>"""
LOCK = threading.Lock()
STOP = threading.Event()  # set when no further run can succeed: credit gone, key refused
SPENT = {'usd': 0.0, 'held': 0.0}  # finished runs' cost, and the cap of each run under way


def reserve(cap, budget):
    """Hold a run's whole cap before it starts, so runs side by side can't
    pass the budget together. False: it does not fit any more."""
    with LOCK:
        if SPENT['usd'] + SPENT['held'] + cap > budget:
            return False
        SPENT['held'] += cap
        return True


def sh(*args, timeout=600, **kw):
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout, **kw)


def arm_setup(arm, plugin):
    """An arm's extra flags and environment. `clean-` arms load none of the
    account's plugins; `-on` arms trim."""
    env = dict(os.environ, IS_SANDBOX='1')
    if arm.startswith('clean-'):
        for key in ('CLAUDE_CODE_SYNC_PLUGINS', 'CLAUDE_CODE_SYNC_SKILLS'):
            env.pop(key, None)
        env['CLAUDE_CONFIG_DIR'] = str(Path.home() / '.cache' / 'xray-bench-clean')
        os.makedirs(env['CLAUDE_CONFIG_DIR'], exist_ok=True)
    trim = 'on' if arm.endswith('on') else 'off'
    settings = {'pluginConfigs': {'xray-mod@inline': {'options': {'trim': trim}}}}
    return ['--plugin-dir', str(plugin), '--settings', json.dumps(settings)], env


def grade(task, image, patch, run_dir, evaluator):
    """The task's own tests on the patch, in a fresh container."""
    work = run_dir / 'grade'
    work.mkdir(exist_ok=True)
    files, _ = evaluator.assemble_workspace_files(task['instance_id'], 'run_scripts', patch, task)
    for name, text in files.items():
        (work / name).write_text(text)
    sh('docker', 'run', '--rm', '--entrypoint', '/bin/bash', '-v', f'{work}:/workspace', image, '/workspace/entryscript.sh', timeout=3600)
    try:
        passed = {t['name'] for t in json.loads((work / 'output.json').read_text())['tests'] if t['status'] == 'PASSED'}
    except (OSError, ValueError, KeyError):
        return None
    as_list = lambda v: v if isinstance(v, list) else eval(v)
    return (set(as_list(task['FAIL_TO_PASS'])) | set(as_list(task['PASS_TO_PASS']))) <= passed


def run_one(task, arm, args, evaluator, image):
    run_dir = Path(args.out).resolve() / f"{task['instance_id'][:70]}--{arm}"
    shutil.rmtree(run_dir, ignore_errors=True)
    # The working copy sits alone under a random name, away from the task data,
    # the results and the other arm, so no search of a parent folder meets one.
    home = Path(tempfile.mkdtemp(prefix='work-'))
    repo = home / 'project'
    run_dir.mkdir(parents=True)
    name = f'xb-{os.getpid()}-{random.randrange(10**9)}'
    row = {'id': task['instance_id'], 'repo': task['repo'], 'arm': arm, 'model': args.model}
    try:
        sh('docker', 'create', '--name', name + '-src', image)  # 1
        copied = sh('docker', 'cp', name + '-src:/app', str(repo))
        sh('docker', 'rm', name + '-src')
        if copied.returncode:
            raise RuntimeError('copy: ' + copied.stderr[-300:])
        shutil.rmtree(repo / '.git', ignore_errors=True)
        git = lambda *a: sh('git', '-c', 'user.name=bench', '-c', 'user.email=bench@localhost', '-c', 'core.hooksPath=/dev/null', *a, cwd=repo)
        git('init', '-q'), git('add', '-A'), git('commit', '-qm', 'base', '--no-verify')
        started = sh('docker', 'run', '-d', '--name', name, '-v', f'{repo}:/app', '-w', '/app', '--entrypoint', 'sleep', image, 'infinity')
        if started.returncode:
            raise RuntimeError('container: ' + started.stderr[-300:])
        sh('docker', 'exec', name, 'git', 'config', '--global', '--add', 'safe.directory', '/app')
        bin_dir = home / 'bin'
        bin_dir.mkdir()
        (bin_dir / 'in-env').write_text(f'#!/bin/bash\nexec docker exec -w /app {name} bash -lc "$*"\n')
        (bin_dir / 'in-env').chmod(0o755)
        flags, env = arm_setup(arm, args.plugin)
        env['PATH'] = f"{bin_dir}:{env['PATH']}"
        begun = time.time()
        with open(run_dir / 'stream.jsonl', 'w') as out, open(run_dir / 'stderr.txt', 'w') as err:  # 2
            subprocess.run(
                ['claude', '-p', PROMPT.format(issue=task['problem_statement']), '--output-format', 'stream-json', '--verbose',
                 '--model', args.model, '--max-budget-usd', str(args.cap), '--permission-mode', 'acceptEdits',
                 '--allowedTools', 'Bash,Edit,Write,Read,Glob,Grep,Agent,Skill,ToolSearch,NotebookEdit',
                 '--disallowedTools', 'WebSearch,WebFetch', *flags],
                cwd=repo, env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=err, timeout=args.timeout)
        row['seconds'] = round(time.time() - begun)
        events = [json.loads(line) for line in open(run_dir / 'stream.jsonl') if line.startswith('{')]
        result = next(e for e in reversed(events) if e.get('type') == 'result')
        source = next((e.get('apiKeySource') for e in events if e.get('subtype') == 'init'), None)
        if not args.plan and source != 'ANTHROPIC_API_KEY':
            STOP.set()
            raise RuntimeError(f'not billed to the API key (source: {source})')
        if result.get('is_error') and result['subtype'] == 'success':  # the API refused: no credit, bad key, overload
            row['cost'] = result.get('total_cost_usd', 0)
            text = str(result.get('result'))
            if any(word in text.lower() for word in ('credit balance', 'api key', 'authentication')):
                STOP.set()
            raise RuntimeError('API: ' + text)
        first = next(e['message']['usage'] for e in events if e.get('type') == 'assistant')
        row |= {'cost': result['total_cost_usd'], 'turns': result['num_turns'], 'end': result['subtype'], 'modelUsage': result.get('modelUsage'),
                'first': first['input_tokens'] + first['cache_creation_input_tokens'] + first['cache_read_input_tokens']}
        sh('docker', 'exec', name, 'chown', '-R', f'{os.getuid()}:{os.getgid()}', '/app')  # files the container made as root
        git('add', '-A')  # 3
        patch = git('diff', '--cached', '--no-color', 'HEAD').stdout
        (run_dir / 'patch.diff').write_text(patch)
        row['patch_lines'] = patch.count('\n')
        row['passed'] = grade(task, image, patch, run_dir, evaluator) if patch.strip() else False
    except Exception as error:  # an infrastructure failure is a row of its own, never a failed task
        row['error'] = f'{type(error).__name__}: {error}'[:400]
    finally:
        sh('docker', 'rm', '-f', name)
        shutil.rmtree(home, ignore_errors=True)
        # A run whose commands named the data or results folder is not counted.
        stream = run_dir / 'stream.jsonl'
        if stream.exists() and any(str(folder) in stream.read_text() for folder in (Path(args.data).resolve(), Path(args.out))):
            row['error'] = 'saw the benchmark folders'
    with LOCK, open(Path(args.out) / 'results.jsonl', 'a') as out:
        out.write(json.dumps(row) + '\n')
    print(arm, task['instance_id'][:48], {k: row.get(k) for k in ('passed', 'cost', 'turns', 'first', 'seconds', 'error')}, flush=True)
    # A run that died without a cost is counted at its cap.
    return row.get('cost', args.cap)


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--data', required=True), p.add_argument('--out', required=True), p.add_argument('--ids', required=True)
    p.add_argument('--arms', default='off,on'), p.add_argument('--model', default='claude-opus-5-6')
    p.add_argument('--cap', type=float, default=5), p.add_argument('--timeout', type=int, default=3000)
    p.add_argument('--jobs', type=int, default=2), p.add_argument('--plugin', default=str(PLUGIN)), p.add_argument('--final', action='store_true')
    p.add_argument('--budget', type=float, required=True, help='US dollars at list price, earlier rows in --out included')
    p.add_argument('--check', action='store_true', help='test the setup on one task for about five cents, then stop')
    p.add_argument('--plan', action='store_true', help="allow runs that draw on a Claude plan's limits")
    args = p.parse_args()
    if not os.environ.get('ANTHROPIC_API_KEY') and not args.plan:
        sys.exit('refused: no ANTHROPIC_API_KEY, so these runs would use a Claude plan. Set the key, or pass --plan.')
    args.out, args.data = str(Path(args.out).resolve()), str(Path(args.data).resolve())
    os.makedirs(args.out, exist_ok=True)
    ids = [line.strip() for line in open(args.ids) if line.strip()]
    os.chdir(args.data)
    sys.path.insert(0, os.getcwd())
    import swe_bench_pro_eval as evaluator
    tasks = {t['instance_id']: t for t in map(json.loads, open('helper_code/sweap_eval_full_v2.jsonl'))}
    chosen = [tasks[i] for i in ids]
    reserved = [t['instance_id'] for t in chosen if t['repo'] not in TUNING]
    if reserved and not args.final:
        sys.exit(f'refused: {len(reserved)} task(s) from reserved repositories')
    if args.check:
        return check(tasks, ids[0], args, evaluator)
    log = Path(args.out) / 'results.jsonl'
    earlier = [json.loads(line) for line in open(log)] if log.exists() else []
    done = {(r['id'], r['arm']) for r in earlier if not r.get('error')}  # a failed run is tried again
    SPENT['usd'] = sum(r.get('cost', args.cap) for r in earlier)

    def pair(task):
        if STOP.is_set():
            return
        arms = [a for a in args.arms.split(',') if (task['instance_id'], a) not in done]
        random.shuffle(arms)  # neither arm always runs on the other's warm cache
        if not arms:
            return
        image = evaluator.get_dockerhub_image_uri(task['instance_id'], 'jefzda', task['repo'])
        pulled = sh('docker', 'pull', '-q', image, timeout=1800)
        if pulled.returncode:
            return print('pull failed', image, pulled.stderr[-200:], flush=True)
        # Both runs of a pair are held together: half a pair measures nothing.
        if not reserve(args.cap * len(arms), args.budget):
            return print('budget reached, not started:', task['instance_id'][:48], flush=True)
        for arm in arms:
            if STOP.is_set():
                break
            cost = run_one(task, arm, args, evaluator, image)
            with LOCK:
                SPENT['held'] -= args.cap
                SPENT['usd'] += cost
        sh('docker', 'rmi', image)

    with cf.ThreadPoolExecutor(args.jobs) as pool:
        list(pool.map(pair, chosen))
    if STOP.is_set():
        print('\nSTOPPED: the API refused a run (see the error above). Fix it, then run the same command again to carry on.')
    summary(log)


def summary(log):
    """Tasks finished under both arms: cost and passes, side by side."""
    rows = [json.loads(line) for line in open(log)] if log.exists() else []
    good = {(r['id'], r['arm']): r for r in rows if not r.get('error') and r.get('passed') is not None}
    both = sorted({i for i, a in good if a == 'off'} & {i for i, a in good if a == 'on'})
    if both:
        off, on = (sum(good[i, a]['cost'] for i in both) for a in ('off', 'on'))
        won = [sum(good[i, a]['passed'] for i in both) for a in ('off', 'on')]
        print(f'\n{len(both)} pairs: off ${off:.2f}, on ${on:.2f} ({1 - on / off:+.1%} saved); passed off {won[0]}, on {won[1]}')
    print(f"spent so far, list price: ${sum(r.get('cost', 0) for r in rows):.2f}; results: {log}")


def check(tasks, first_id, args, evaluator):
    """Everything a batch needs, for about five cents: Docker, a test grader
    that passes the known fix and fails an empty one, and a key that pays."""
    task = tasks[first_id]
    free = shutil.disk_usage(args.out).free / 1e9
    print(f'disk: {free:.0f} GB free', '' if free > 40 else '- LOW, 40 GB is safer')
    image = evaluator.get_dockerhub_image_uri(first_id, 'jefzda', task['repo'])
    print('docker: downloading one task image, this can take minutes', flush=True)
    pulled = sh('docker', 'pull', '-q', image, timeout=3600)
    if pulled.returncode:
        sys.exit('docker FAILED: ' + pulled.stderr[-300:])
    grades = []
    for name, patch in (('known fix', task['patch']), ('empty', '\n')):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
            grades.append(grade(task, image, patch, Path(folder), evaluator))
        print(f'grader, {name}: {grades[-1]}', flush=True)
    if grades != [True, False]:
        sys.exit('grader FAILED: expected True, then False')
    flags, env = arm_setup('on', args.plugin)
    with tempfile.TemporaryDirectory() as folder:
        out = sh('claude', '-p', 'Reply with the single word: ok', '--output-format', 'stream-json', '--verbose', '--model', args.model, *flags, cwd=folder, env=env, stdin=subprocess.DEVNULL)
    events = [json.loads(line) for line in out.stdout.splitlines() if line.startswith('{')]
    source = next((e.get('apiKeySource') for e in events if e.get('subtype') == 'init'), None)
    result = next((e for e in events if e.get('type') == 'result'), {})
    print(f"claude: {result.get('result') or out.stderr[-300:]!r}, key source: {source}, cost ${result.get('total_cost_usd', 0):.3f}")
    if result.get('is_error') or not result or (source != 'ANTHROPIC_API_KEY' and not args.plan):
        sys.exit('claude FAILED: this run did not go through on the API key')
    print('\nALL CHECKS PASSED')


if __name__ == '__main__':
    main()
