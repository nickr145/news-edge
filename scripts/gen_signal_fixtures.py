#!/usr/bin/env python3
"""Rewrites the expected values in data/signal_cases.json from the independent reference (scripts/signal_reference.py).

When the rule changes in the spec:
  1. update scripts/signal_reference.py from the spec text (not from signal.js),
  2. add or edit cases and sweeps in data/signal_cases.json (inputs, notes, checks; the expected values are filled in here),
  3. run   python3 scripts/gen_signal_fixtures.py          to rewrite every expected value from the reference,
     or    python3 scripts/gen_signal_fixtures.py --check   to only report what would change (exit status 1 if anything),
  4. review the diff of the cases file against the spec, then run the web tests.
The generator also asserts each sweep's stated properties (non_decreasing, max_step, min_at_least, zero_between), so a
property that does not hold under the reference is never written to the file.

Provenance: the reference's old mode reproduced the 21 cases and 4 sweeps at commit 62ceeee with zero mismatches (see the
header of scripts/signal_reference.py); the new values were derived with mode b and then compared with signal.js by the tests.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from signal_reference import run_input, sweep_values  # noqa: E402

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'signal_cases.json')


def num(x, places):
    if x is None: return None
    x = round(x, places)
    return int(x) if float(x).is_integer() else x


def expected(inp):
    o = run_input(inp)
    return dict(recommendation=o['recommendation'], strength=num(o['strength'], 3), strength_label=o['strength_label'],
                votes=dict(sentiment=num(o['votes']['sentiment'], 3), price=num(o['votes']['price'], 3)),
                sentiment_weight=num(o['sentiment_weight'], 3), agreement=o['agreement'], rsi_note=o['rsi_note'],
                price_lookback_bars=o['price_lookback_bars'], price_return=num(o['price_return'], 4),
                price_typical_move=num(o['price_typical_move'], 4))


def assert_checks(s, t):
    for ck in s['checks']:
        if ck['type'] == 'non_decreasing': assert all(b >= a - 1e-9 for a, b in zip(t, t[1:])), (s['name'], t)
        if ck['type'] == 'max_step': assert all(abs(b - a) <= ck['value'] + 1e-9 for a, b in zip(t, t[1:])), (s['name'], t)
        if ck['type'] == 'min_at_least': assert all(x >= ck['value'] - 1e-9 for x in t), (s['name'], t)
        if ck['type'] == 'zero_between':
            assert all(x == 0 for v, x in zip(s['values'], t) if ck['from'] <= v <= ck['to']), (s['name'], t)


def main(check_only):
    raw = open(PATH).read()
    d = json.loads(raw)
    assert json.dumps(d, indent=1, ensure_ascii=False) + '\n' == raw, 'the file is not in the canonical format (indent 1)'
    for c in d['cases']:
        c['expected'] = expected(c['input'])
    for s in d['sweeps']:
        t = sweep_values(d, s)
        assert_checks(s, t)
        s['expected'] = [num(x, 3) for x in t]
    out = json.dumps(d, indent=1, ensure_ascii=False) + '\n'
    if out == raw:
        print('data/signal_cases.json already matches the reference')
        return 0
    if check_only:
        print('data/signal_cases.json differs from what the reference gives; run without --check to rewrite it')
        return 1
    open(PATH, 'w').write(out)
    print('rewrote data/signal_cases.json from the reference')
    return 0


if __name__ == '__main__':
    sys.exit(main('--check' in sys.argv))
