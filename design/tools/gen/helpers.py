"""Shared helpers for screen generators."""
STATUS = {'Paid':'success','Partially paid':'warning','Overdue':'danger','Draft':'neutral','Submitted':'info','Approved':'success','Pending approval':'warning','Rejected':'danger','Cancelled':'neutral','Delivered':'success','Partly delivered':'warning','Posted':'success','Reconciled':'success','Open':'success','Closed':'neutral','Active':'success','Calculated':'info','On leave':'warning','Pending':'warning','Under review':'info','Verified':'success','Fully depreciated':'neutral','Planning':'info','On hold':'warning','Completed':'success','Disposed':'neutral','Won':'success','Lost':'danger','In progress':'info','Resolved':'success','Suspended':'danger','Trialing':'warning','Expired':'danger','Not submitted':'neutral','Matched':'success','Payable':'success','Locked':'neutral','Restricted':'warning','Current':'success'}
def badge(s):
    return f'<span class="badge badge-{STATUS.get(s,"neutral")}">{s}</span>'
def tbl(cap,heads,rows,num=()):
    h=''.join(f'<th{" class=\"num-col\"" if i in num else ""}>{x}</th>' for i,x in enumerate(heads))
    r=''.join('<tr>'+''.join(f'<td{" class=\"num-col money\"" if i in num else ""}>{c}</td>' for i,c in enumerate(row))+'</tr>' for row in rows)
    return f'<div class="table-wrap"><table class="table"><caption class="visually-hidden">{cap}</caption><thead><tr>{h}</tr></thead><tbody>{r}</tbody></table></div>'
def head(t,sub='',actions=''):
    return f'<div class="page-head"><div><h1>{t}</h1><p class="sub">{sub}</p></div><div class="actions">{actions}</div></div>'
FMT="const fmt=n=>'₦'+n.toLocaleString('en-NG',{minimumFractionDigits:2,maximumFractionDigits:2});"



def spark(vals, color='#1f6b45'):
    mn, mx = min(vals), max(vals)
    w, h = 96, 36
    pts = [(i * w / (len(vals) - 1), h - 4 - (v - mn) / ((mx - mn) or 1) * (h - 8)) for i, v in enumerate(vals)]
    line = ' '.join(f'{x:.1f},{y:.1f}' for x, y in pts)
    area = f'0,{h} ' + line + f' {w},{h}'
    gid = 'sg' + str(sum(int(v * 100) for v in vals))
    return (f'<svg class="spark" viewBox="0 0 {w} {h}" preserveAspectRatio="none" aria-hidden="true" focusable="false"><defs>'
            f'<linearGradient id="{gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{color}" stop-opacity=".22"/>'
            f'<stop offset="1" stop-color="{color}" stop-opacity="0"/></linearGradient></defs>'
            f'<polygon points="{area}" fill="url(#{gid})"/>'
            f'<polyline points="{line}" fill="none" stroke="{color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>')


def stat(icon, tone, label, value, delta, vals=None, up=True, cls_value='money', vid='', did='', trend=True):
    col = '#1f6b45' if up else '#b3261e'
    arrow = 'arrow-up-right' if up else 'arrow-down-right'
    cls = ('' if up else ' down') if trend else ' flat'
    return (f'<div class="card stat lift"><div class="top"><span class="label">{label}</span>'
            f'<span class="chip {tone}"><i data-icon="{icon}"></i></span></div>'
            f'<div class="value {cls_value}"' + (f' id="{vid}"' if vid else '') + f'>{value}</div>'
            f'<span class="delta{cls}"' + (f' id="{did}"' if did else '') + f'>' + (f'<i data-icon="{arrow}" class="ico-sm"></i>' if trend else '') + f'{delta}</span>' + (spark(vals, col) if vals else '') + '</div>')



def hero(eyebrow, title, text, actions='', aside='', hid='hi', admin=False):
    """Large banner at the top of a main screen. aside is an optional right-hand block (for example an amount)."""
    left = f'<div><span class="eyebrow">{eyebrow}</span><h1 id="{hid}">{title}</h1><p>{text}</p></div>'
    split = f'<div class="hero-split">{left}<div class="hero-aside">{aside}</div></div>' if aside else left
    act = f'<div class="actions">{actions}</div>' if actions else ''
    return f'<section class="hero-card pattern{" hero-admin" if admin else ""}" aria-labelledby="{hid}">{split}{act}</section>'
