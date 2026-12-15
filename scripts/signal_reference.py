#!/usr/bin/env python3
"""Independent reference implementation of the signal rule (docs/superpowers/specs/2026-11-30-honest-signal-design.md).

Why this file exists: the expected values in data/signal_cases.json must come from something other than the app's own
signal.js, or the shared tests only prove the app agrees with itself. This is written from the spec text, in another
language, and imports no app code. The earlier reference was a scratch script and was lost; keep this one in the repo.

Four modes, one per version of the rule it has had to reproduce:
  d  rule_v5 as the spec now states it (the default). As c, but the strength is rounded to 3 places first and the verdict
     and the Moderate/Strong label are decided from that stored value, so what is shown can never sit on the other side
     of a threshold from the call (a lean of 0.2496 is Rise 0.250, not Stable 0.250). Rounding is half up, like the app's.
  c  rule_v5 as first committed (497b801). Agreeing news lifts the cap only above the vote floor, and the agreement label
     checks "neutral" before "weaker". Verdict and label come from the unrounded lean. Reproduces 497b801:
       git show 497b801:data/signal_cases.json > /tmp/v5c_cases.json
       python3 scripts/signal_reference.py check --mode c /tmp/v5c_cases.json    # prints "mismatches = 0 (25 cases, 7 sweeps)"
  b  rule_v4 (news weight w*|s|, cap lift from zero, "weaker" checked first). Reproduces commit b400fd8:
       git show b400fd8:data/signal_cases.json > /tmp/v4_cases.json
       python3 scripts/signal_reference.py check --mode b /tmp/v4_cases.json     # prints "mismatches = 0 (25 cases, 7 sweeps)"
  a  the rule before the news-weight change (weight w on the news vote, not w*|s|).
     It reproduced all 21 cases and 4 sweeps of data/signal_cases.json at commit 62ceeee with zero mismatches:
       git show 62ceeee:data/signal_cases.json > /tmp/old_cases.json
       python3 scripts/signal_reference.py check --mode a /tmp/old_cases.json     # prints "mismatches = 0"

Check the cases file against the reference (exit status 1 on any mismatch):
  python3 scripts/signal_reference.py check [--mode a|b|c|d] [path/to/signal_cases.json]
To regenerate the expected values after a rule change, see scripts/gen_signal_fixtures.py.
"""
import json
import math
import sys

C = dict(SENT_BIAS=0.09, SENT_FULL=0.20, EVIDENCE_K=3, PRICE_FULL_Z=2, LOOKBACK_MIN=5, LOOKBACK_PER_HORIZON=2, VOL_WINDOW=60,
         MIN_BARS=30, ONE_INPUT_CAP=0.60, CAP_FULL_EVIDENCE=0.50, THRESHOLD=0.25, MODERATE=0.45, STRONG=0.70, VOTE_FLOOR=0.10,
         RSI_HIGH=70, RSI_LOW=30)


def clamp(x, lo, hi): return max(lo, min(hi, x))
def sign(x): return (x > 0) - (x < 0)


def sentiment_vote(signal, events):
    if events <= 0: return None, 0.0
    w = events / (events + C['EVIDENCE_K'])
    if signal > C['SENT_BIAS']: s = (signal - C['SENT_BIAS']) / C['SENT_FULL']
    elif signal >= 0: s = 0.0
    else: s = signal / C['SENT_FULL']
    return clamp(s, -1, 1), w


def price_vote(h, closes):
    L = max(C['LOOKBACK_MIN'], C['LOOKBACK_PER_HORIZON'] * h)
    n = len(closes)
    if n < C['MIN_BARS'] or n <= L: return None
    rets = [closes[i] / closes[i - 1] - 1 for i in range(max(1, n - C['VOL_WINDOW']), n)]
    mean = sum(rets) / len(rets)
    sigma = math.sqrt(sum((r - mean) ** 2 for r in rets) / (len(rets) - 1))
    if not sigma > 0: return None
    r = closes[-1] / closes[-1 - L] - 1
    typical = sigma * math.sqrt(L)
    return dict(p=clamp(r / typical / C['PRICE_FULL_Z'], -1, 1), L=L, r=r, typical=typical)


def floor_branch(s, p):
    """Agreeing news that is weaker than the price vote: the call is the price vote itself, limited only by the cap."""
    return s * p > 0 and abs(s) < abs(p)


def lean_both(s, p, w, mode='d'):
    one = C['ONE_INPUT_CAP']
    if mode == 'a':
        lean0 = (w * s + p) / (1 + w)
    else:
        m = w * abs(s)                       # news weight: evidence times how far the vote is from neutral
        lean0 = (m * s + p) / (1 + m)
    agreeing = max(0.0, sign(lean0) * w * s)
    if mode in ('c', 'd'):   # the lift starts only once the agreeing evidence w*s reaches the vote floor, and is full at CAP_FULL_EVIDENCE
        lift = clamp((agreeing - C['VOTE_FLOOR']) / (C['CAP_FULL_EVIDENCE'] - C['VOTE_FLOOR']), 0.0, 1.0)
    else:
        lift = min(1.0, agreeing / C['CAP_FULL_EVIDENCE'])
    cap = one + (1 - one) * lift
    if mode in ('b', 'c', 'd') and floor_branch(s, p):
        return sign(p) * min(abs(p), cap)
    return clamp(lean0, -cap, cap)


def agreement_label(s, p, w, mode='d'):
    if mode == 'a':   # compared the weighted news vote with the price vote
        return 'neutral' if abs(w * s) < C['VOTE_FLOOR'] or abs(p) < C['VOTE_FLOOR'] else ('same' if w * s * p > 0 else 'opposite')
    small = abs(s) < C['VOTE_FLOOR'] or abs(p) < C['VOTE_FLOOR']
    if mode in ('c', 'd'):   # a vote under the floor is neutral first; "weaker" needs the floor branch and a vote at or above the floor
        if small: return 'neutral'
        if floor_branch(s, p): return 'weaker'
    else:             # rule_v4: the floor branch decided "weaker" before neutral was looked at
        if floor_branch(s, p): return 'weaker'
        if small: return 'neutral'
    return 'same' if s * p > 0 else 'opposite'


def round3(x):
    """Round half up to 3 places, the app's rounding (Math.round(x * 1000) / 1000)."""
    return math.floor(x * 1000 + 0.5) / 1000


def evaluate(h, signal, events, closes, rsi, mode='d'):
    s, w = sentiment_vote(signal, events)
    pv = price_vote(h, closes)
    p = pv['p'] if pv else None
    one = C['ONE_INPUT_CAP']
    if s is not None and p is not None:
        lean, agreement = lean_both(s, p, w, mode), agreement_label(s, p, w, mode)
    elif p is not None: lean, agreement = clamp(p, -one, one), 'one_input'
    elif s is not None: lean, agreement = clamp(w * s, -one, one), 'one_input'
    else: lean, agreement = 0.0, 'none'
    st = round3(abs(lean)) if mode == 'd' else abs(lean)   # d: classify from the stored (rounded) strength
    if mode == 'd': rec = 'STABLE' if st < C['THRESHOLD'] else 'RISE' if lean > 0 else 'FALL'
    else: rec = 'RISE' if lean >= C['THRESHOLD'] else 'FALL' if lean <= -C['THRESHOLD'] else 'STABLE'
    label = 'none' if rec == 'STABLE' else 'strong' if st >= C['STRONG'] else 'moderate' if st >= C['MODERATE'] else 'weak'
    return dict(recommendation=rec, strength=st, strength_label=label, votes=dict(sentiment=s, price=p), sentiment_weight=w,
                agreement=agreement, rsi_note='overbought' if rsi > C['RSI_HIGH'] else 'oversold' if rsi < C['RSI_LOW'] else None,
                price_lookback_bars=pv['L'] if pv else None, price_return=pv['r'] if pv else None,
                price_typical_move=pv['typical'] if pv else None, lean=lean)


def run_input(inp, mode='d', over=None):
    i = {**inp, **(over or {})}
    return evaluate(i['horizon_days'], i['signal'], i['events'], i['closes'], i['rsi'], mode)


def sweep_values(d, sweep, mode='d'):
    base = next(c for c in d['cases'] if c['name'] == sweep['base_case'])['input']
    out = []
    for v in sweep['values']:
        o = run_input({**base, **sweep['fixed']}, mode, {sweep['vary']: v})
        out.append(o['votes']['sentiment'] if sweep['track'] == 'votes.sentiment' else o[sweep['track']])
    return out


def check(path, mode='d'):
    d = json.load(open(path))
    tol, bad = d['tolerance'], 0
    close = lambda a, b: (a is None and b is None) or (a is not None and b is not None and abs(a - b) <= tol + 1e-12)
    for c in d['cases']:
        o = run_input(c['input'], mode)
        for k, want in c['expected'].items():
            got = o[k]
            ok = (close(got['sentiment'], want['sentiment']) and close(got['price'], want['price'])) if k == 'votes' \
                else close(got, want) if isinstance(want, (int, float)) or want is None else got == want
            if not ok: bad += 1; print('MISMATCH', c['name'], k, got, want)
    for s in d['sweeps']:
        for v, got, want in zip(s['values'], sweep_values(d, s, mode), s['expected']):
            if not close(got, want): bad += 1; print('MISMATCH sweep', s['name'], v, got, want)
    print(f"reference (mode {mode}) vs {path}: mismatches = {bad}  ({len(d['cases'])} cases, {len(d['sweeps'])} sweeps)")
    return bad


if __name__ == '__main__':
    args = sys.argv[1:]
    if not args or args[0] != 'check':
        sys.exit(__doc__)
    mode = args[args.index('--mode') + 1] if '--mode' in args else 'd'
    paths = [a for i, a in enumerate(args[1:], 1) if not a.startswith('--') and args[i - 1] != '--mode']
    sys.exit(1 if check(paths[0] if paths else 'data/signal_cases.json', mode) else 0)
