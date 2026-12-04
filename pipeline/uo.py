"""Leak-free urine output rate known at the END of each hourly bin.
Each urine chart at time t (minutes) covers the interval since the previous urine chart (at most 6 h before t; first chart: 1 h).
uo_known(h, W) = volume of charts with t < (h+1)*60 that falls inside [ (h+1-W)*60, (h+1)*60 ), divided by the covered minutes,
returned in mL/kg/h; None when less than half of the window is covered. Only charts already recorded by the end of hour h are used."""
import math
def intervals(chart_times, volumes):
    out=[]; prev=None
    for t,v in sorted(zip(chart_times, volumes)):
        start = t-60 if prev is None else max(prev, t-360)
        if t > start: out.append((start, t, v))
        prev = t
    return out
def uo_known(iv, h, W, wt):
    end=(h+1)*60; beg=end-W*60; vol=0.0; cov=0.0
    for s,t,v in iv:
        if t >= end or t <= beg: continue
        a0,a1=max(s,beg),min(t,end)
        if a1>a0: vol += v*(a1-a0)/(t-s); cov += a1-a0
    if cov < W*60/2: return None
    return round(vol/(cov/60)/wt, 2)
def charts_in(iv, h, W):
    end=(h+1)*60; return sum(1 for s,t,v in iv if end-W*60 <= t < end)
