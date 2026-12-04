"""Reference implementation of contract/RULES.md (v1). Evaluated at the end of hourly bin h using data with t < h+1."""

RULE_IDS = ['MAP_LOW', 'NEE_RISING', 'AGENT_ADDED', 'UO_LOW', 'LACTATE_RISING', 'LACTATE_NOT_CLEARING', 'CRT_DELAYED', 'FLUID_ACCUM']
WEIGHT = {'MAP_LOW': 3, 'NEE_RISING': 2, 'AGENT_ADDED': 2, 'UO_LOW': 1, 'LACTATE_RISING': 2, 'LACTATE_NOT_CLEARING': 1, 'CRT_DELAYED': 2, 'FLUID_ACCUM': 1}


def _lac(labs_lactate, h):
    cur = [o for o in labs_lactate if h + 1 - 8 <= o['h'] < h + 1]
    if not cur:
        return None, None
    last = cur[-1]
    prev = [o for o in labs_lactate if last['h'] - 12 <= o['h'] <= last['h'] - 2]
    return last, (prev[-1] if prev else None)


def evaluate(stay, h, map_lower=65.0):
    s = stay['series']
    mp, nee, ag, uo, fb = s['map'], s['nee'], s['agents'], s['uo'], s['fluidBalanceCum']
    fired = []
    m = mp[h]
    if m is not None and m < map_lower:
        fired.append('MAP_LOW')
    if h >= 6 and nee[h] is not None and nee[h - 6] is not None:
        a, b = nee[h], nee[h - 6]
        if (a - b) >= 0.02 and (b == 0 or a / b >= 1.25):
            fired.append('NEE_RISING')
    if h >= 6 and len(ag[h]) > len(ag[h - 6]):
        fired.append('AGENT_ADDED')
    uo_low = uo[h] is not None and uo[h] < 0.5
    if uo_low:
        fired.append('UO_LOW')
    last, prev = _lac(stay['labs']['lactate'], h)
    rising = bool(last and prev and last['v'] > 2 and last['v'] >= prev['v'] * 1.10)
    if rising:
        fired.append('LACTATE_RISING')
    if last and prev and last['v'] > 2 and last['v'] > prev['v'] * 0.90 and not rising:
        fired.append('LACTATE_NOT_CLEARING')
    crt = [o for o in stay['crt'] if h + 1 - 8 <= o['h'] < h + 1]
    if crt and crt[-1]['v'] == '>2s':
        fired.append('CRT_DELAYED')
    if fb[h] is not None and fb[h] > 5000 and uo_low:
        fired.append('FLUID_ACCUM')
    sig = sum(1 for r in ('UO_LOW', 'LACTATE_RISING', 'LACTATE_NOT_CLEARING', 'CRT_DELAYED') if r in fired)
    pressor_up = ('NEE_RISING' in fired) or ('AGENT_ADDED' in fired)
    disc = m is not None and m >= map_lower and pressor_up and sig >= 1
    if disc:
        fired.append('DISCORDANT')
    if ('MAP_LOW' in fired and pressor_up) or (disc and sig >= 2):
        pr = 'HIGH'
    elif disc or 'MAP_LOW' in fired or sig >= 2:
        pr = 'MODERATE'
    else:
        pr = 'LOW'
    score = sum(WEIGHT.get(r, 0) for r in fired)
    return fired, pr, score
