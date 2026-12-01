"""Build a standalone browser demo, retaining the Python service separately."""
import json
import hashlib
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from server import Game, DEFAULT_BRIEF
from scenario import APPROVAL_REQUEST, APPROVAL_STEP, COMPLETE_MESSAGE, LAST_STEP, STEPS, transfers
from scripts.build_data import build as build_data


def build(destination):
    destination.mkdir(parents=True, exist_ok=True)
    build_data()
    variants = {}
    for reserve in (5, 10):
        for design in ('A', 'B', 'C'):
            game = Game(':memory:')
            game.configure({'reserve': reserve, 'design': design})
            game.action({'action': 'start'})
            steps = []
            for number, (_, tasks) in enumerate(STEPS, 1):
                results = {}
                for table in tasks:
                    before = dict(game.state['order'])
                    output = game.output(number, table)
                    changes = {k: v for k, v in game.state['order'].items() if before.get(k) != v}
                    messages = transfers(number, table, game.state['order'], '{budget}')
                    results[table] = {'output': output, 'changes': changes, 'messages': messages, 'note': tasks[table][0]}
                steps.append(results)
            variants[str(reserve)+design] = steps
            game.db.close()
    template = Game.fresh()
    template['config'].update(speed=2, auto_approve=False)
    data = {'template': template, 'variants': variants, 'brief': DEFAULT_BRIEF, 'last_step': LAST_STEP,
            'approval_step': APPROVAL_STEP, 'approval_request': APPROVAL_REQUEST, 'complete_message': COMPLETE_MESSAGE}
    (destination/'demo-data.js').write_text('window.ZH_DEMO_DATA = '+json.dumps(data, ensure_ascii=False)+';\n')
    for name in ('app.js', 'style.css', 'local-engine.js', 'architecture.svg', 'visualization.js', 'cowork.js', 'guide.js', 'process.svg', 'request.svg', 'states.svg', 'hero-team.png', 'business-data.js', 'workbench.js'):
        shutil.copyfile(ROOT/'static'/name, destination/name)
    html = (ROOT/'static/index.html').read_text()
    html = html.replace('<script src="./app.js">', '<script src="./demo-data.js"></script><script src="./local-engine.js"></script><script src="./app.js">')
    assets = sorted(p for p in destination.iterdir() if p.suffix in ('.js', '.css', '.svg', '.png'))
    version = hashlib.sha256(b''.join(p.read_bytes() for p in assets)).hexdigest()[:12]
    for asset in assets:
        html = html.replace(f'./{asset.name}\"', f'./{asset.name}?v={version}\"')
    (destination/'index.html').write_text(html)
    (destination/'.nojekyll').touch()
    print(f'Built browser demo: {destination}')

if __name__ == '__main__':
    build(Path(sys.argv[1]) if len(sys.argv)>1 else ROOT/'site')
