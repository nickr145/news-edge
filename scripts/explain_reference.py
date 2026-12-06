#!/usr/bin/env python3
"""Independent reference for explainKind, the "what the news did" state shown on the card.

Derived from the spec (docs/superpowers/specs/2026-11-30-honest-signal-design.md, "What the news did") and written
without reading frontend/src/lib/signalView.js. It sits on scripts/signal_reference.py (mode d, rule_v5 with the verdict and label decided from the stored 3-place strength): the call with news is the rule's
output, and the call without news is the same rule run with no events and a zero signal.

Checked against the app on 48 live predictions (16 tickers x 1, 5 and 14 days) five times, zero mismatches each: rule_v4
at b400fd8 (taken 2026-12-06 02:36Z), rule_v5 on a replay of those inputs and on a fresh snapshot (15:31Z), and rule_v5
with the verdict and label decided from the stored strength (mode d) on replays of both snapshots and on another fresh
one (15:58Z). Fields compared: verdict, strength, strength label, agreement label, both votes, explainKind and the direction-row
text. Its kinds for the 25 cases also match the KIND map in frontend/src/lib/signalView.test.js. The snapshot (inputs plus the app's outputs) is
not kept in the repo; to repeat the check, build a JSON file of {"rows": [{"input": {horizon_days, signal, events,
closes, rsi}, "app": {recommendation, strength, agreement, explainKind, agreementText (optional)}}]} from the app's predict path and run:
  python3 scripts/explain_reference.py check snapshot.json      # exit status 1 on any mismatch
List the kind for every case in the cases file:
  python3 scripts/explain_reference.py cases [path/to/signal_cases.json]

Kinds, in the order they are tried:
  no_data          neither vote exists
  one_input        only one vote exists
  verdict_changed  the verdict with news differs from the news-free verdict
  same_direction   same verdict, strengths within EXPLAIN_SAME (0.02, compared in thousandths), news agrees
  quiet            same verdict, strengths within EXPLAIN_SAME, news does not agree (nothing is shown)
  raised           same verdict, strength up by more than EXPLAIN_SAME
  opposite         same verdict, strength down by more than EXPLAIN_SAME, news against the price vote
  diluted          same verdict, strength down by more than EXPLAIN_SAME, news too small to count as a vote
Agreeing news (labels same and weaker) can never lower a call, so there is no kind for it.

The direction row's text (agreement_text) is here too, so the interim card strings have a second source. A neutral label
(either vote under VOTE_FLOOR, 0.10) has three wordings, by which vote is small: news, price, or both. None of them says
the news is ignored.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import signal_reference as R

EXPLAIN_SAME = 0.02
AGREEMENT_TEXT = {'same': 'same', 'weaker': 'same, news weaker', 'opposite': 'opposite', 'one_input': 'one input', 'none': 'none'}
NEUTRAL_TEXT = {'news': 'News is within its typical range', 'price': 'Price move is within its typical range',
                'both': 'News and price are both within their typical range'}


def neutral_variant(o):
    """Which vote is under the floor, for a neutral label: 'news', 'price' or 'both'."""
    news_small = abs(o['votes']['sentiment']) < R.C['VOTE_FLOOR']
    price_small = abs(o['votes']['price']) < R.C['VOTE_FLOOR']
    return 'both' if news_small and price_small else 'news' if news_small else 'price'


def agreement_text(o):
    return NEUTRAL_TEXT[neutral_variant(o)] if o['agreement'] == 'neutral' else AGREEMENT_TEXT[o['agreement']]


def explain_kind(o, alone):
    """o: the reference's output with news; alone: its output with no news (events 0, signal 0)."""
    s, p = o['votes']['sentiment'], o['votes']['price']
    if s is None and p is None: return 'no_data'
    if s is None or p is None: return 'one_input'
    if o['recommendation'] != alone['recommendation']: return 'verdict_changed'
    # strengths are 3-place values: compare whole thousandths so a gap of exactly 0.020 never depends on float noise
    delta = round(o['strength'] * 1000) - round(alone['strength'] * 1000)
    if abs(delta) <= round(EXPLAIN_SAME * 1000): return 'same_direction' if o['agreement'] in ('same', 'weaker') else 'quiet'
    if delta > 0: return 'raised'
    return 'opposite' if o['agreement'] == 'opposite' else 'diluted'


def kind_for(inp, mode='d'):
    """The kind for one case-shaped input {horizon_days, signal, events, closes, rsi}."""
    o = R.evaluate(inp['horizon_days'], inp['signal'], inp['events'], inp['closes'], inp['rsi'], mode)
    alone = R.evaluate(inp['horizon_days'], 0, 0, inp['closes'], inp['rsi'], mode)
    for x in (o, alone): x['strength'] = round(x['strength'], 3)   # the app reports strength to 3 places
    return explain_kind(o, alone), o


def check(path):
    rows = json.load(open(path))['rows']
    bad = 0
    for r in rows:
        kind, o = kind_for(r['input'])
        a = r['app']
        got = (o['recommendation'], o['strength'], o['agreement'], kind, agreement_text(o))
        want = (a['recommendation'], a['strength'], a['agreement'], a['explainKind'], a.get('agreementText', got[4]))  # the text only when the snapshot has it
        if got[0] != want[0] or abs(got[1] - want[1]) > 1e-9 or got[2:] != want[2:]:
            bad += 1; print('MISMATCH', r.get('t'), r.get('h'), got, want)
    print(f'explain reference vs {path}: mismatches = {bad}  ({len(rows)} predictions)')
    return bad


if __name__ == '__main__':
    args = sys.argv[1:]
    default = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'signal_cases.json')
    if args and args[0] == 'check' and len(args) > 1: sys.exit(1 if check(args[1]) else 0)
    if args and args[0] == 'cases':
        for c in json.load(open(args[1] if len(args) > 1 else default))['cases']: print(f"{kind_for(c['input'])[0]:16} {c['name']}")
        sys.exit(0)
    sys.exit(__doc__)
