"""Dashboard screen. Kept separate so the visual language (hero, sparkline stats, chart) is easy to reuse."""
from common import app
from helpers import spark, stat, hero, badge, tbl


def chart_bars():
    inc = [5.1, 5.9, 6.6, 7.2, 8.2, 8.9]
    exp = [3.9, 4.2, 4.5, 4.6, 5.0, 5.21]
    mo = ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov']
    aria = 'Income and expenses, June to November 2026. Income rises from 5.1 to 8.9 million naira, expenses from 3.9 to 5.2 million.'
    s = (f'<svg viewBox="0 0 560 300" role="img" aria-label="{aria}" style="inline-size:100%;block-size:auto" class="chart">'
         '<defs><linearGradient id="gi" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f8a5a"/><stop offset="1" stop-color="#1f6b45"/></linearGradient>'
         '<linearGradient id="ge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e6c943"/><stop offset="1" stop-color="#d5b523"/></linearGradient></defs>'
         '<g stroke="#dbe4de" stroke-dasharray="3 5"><line x1="44" x2="550" y1="35" y2="35"/><line x1="44" x2="550" y1="147.5" y2="147.5"/></g>'
         '<line x1="44" x2="550" y1="260" y2="260" stroke="#b9c8be"/>'
         '<g font-size="11" fill="#52645a" font-family="Poppins"><text x="36" y="39" text-anchor="end">10M</text>'
         '<text x="36" y="151" text-anchor="end">5M</text><text x="36" y="264" text-anchor="end">0</text></g>')
    for i, (a, b, m) in enumerate(zip(inc, exp, mo)):
        x = 66 + i * 82
        ha, hb = round(a * 22.5, 1), round(b * 22.5, 1)
        last = i == len(mo) - 1
        op = '' if last else ' opacity=".78"'
        fill = '#14241b' if last else '#52645a'
        wt = 600 if last else 400
        s += (f'<g><title>{m}: income {a} million, expenses {b} million naira</title>'
              f'<rect x="{x}" y="{round(260 - ha, 1)}" width="24" height="{ha}" rx="6" fill="url(#gi)"{op}/>'
              f'<rect x="{x + 28}" y="{round(260 - hb, 1)}" width="24" height="{hb}" rx="6" fill="url(#ge)"{op}/>'
              f'<text x="{x + 26}" y="284" text-anchor="middle" font-size="11" fill="{fill}" font-weight="{wt}" font-family="Poppins">{m}</text></g>')
    return s + '</svg>'


SW = '<i style="display:inline-block;inline-size:12px;block-size:12px;background:{c};border-radius:4px"></i>'

app('dashboard', 'Dashboard', 'dashboard', f'''
<section class="hero-card pattern" aria-labelledby="hi">
  <span class="eyebrow">Saturday 7 Nov 2026 · <span class="hijri">27 Jumada al-Awwal 1448 AH</span></span>
  <h1 id="hi">Good morning, Amina</h1>
  <p>Al-Amin Stores made a profit of <b class="money">₦3,690,000.00</b> this month, up 8.1% on October. Three items are waiting for your approval.</p>
  <div class="actions">
    <a class="btn btn-light" href="accounting-invoice-new.html"><i data-icon="plus" class="ico-sm"></i>New invoice</a>
    <a class="btn btn-accent" href="accounting-quick-sale.html"><i data-icon="shopping-cart" class="ico-sm"></i>Quick sale</a>
    <a class="btn btn-ghost" style="color:#fff" href="approvals.html">Review approvals</a>
  </div>
</section>
<div class="stats">
  {stat('wallet', '', 'Cash and bank', '₦8,420,300.00', '12.4% on last month', [5.2, 5.6, 5.9, 6.8, 7.4, 8.4])}
  {stat('file-text', 'gold', 'Receivables', '₦3,261,750.00', '₦96,250.00 overdue', [2.9, 3.1, 3.0, 3.4, 3.3, 3.26], False)}
  {stat('credit-card', 'blue', 'Payables', '₦1,904,000.00', '3 bills due this week', [2.2, 2.0, 2.3, 2.1, 1.95, 1.9])}
  {stat('trending-up', '', 'Profit this month', '₦3,690,000.00', '8.1% on last month', [1.2, 1.7, 2.1, 2.6, 3.2, 3.69])}
</div>
<div class="cols-3-1" style="align-items:start">
  <div style="display:grid;grid-template-columns:minmax(0,1fr);gap:20px;align-content:start">
  <div class="card">
    <div class="card-head"><div><h2>Income and expenses</h2><span class="muted small">Last 6 months</span></div><a class="link small" href="accounting-reports.html">All reports</a></div>
    {chart_bars()}
    <div class="row small" style="display:flex;gap:16px"><span>{SW.format(c='#1f6b45')} Income</span><span>{SW.format(c='#d5b523')} Expenses</span></div>
  </div>
  <div class="card" style="padding-block-end:var(--s-3)">
    <div class="card-head"><div><h2>Recent invoices</h2><span class="muted small">Latest activity from your customers</span></div><a class="link small" href="accounting-invoices.html">All invoices</a></div>
    <div class="table-wrap" style="box-shadow:none;border:0"><table class="table"><caption class="visually-hidden">Recent invoices</caption><thead><tr><th>Invoice</th><th>Customer</th><th>Status</th><th class="num-col">Amount</th></tr></thead><tbody>
      <tr><td><a class="link" href="accounting-invoice-view.html">INV-00132</a></td><td>Zainab Textiles</td><td>{badge('Submitted')}</td><td class="num-col money">₦204,250.00</td></tr>
      <tr><td><a class="link" href="accounting-invoices.html">INV-00131</a></td><td>Kano Grain Co.</td><td>{badge('Draft')}</td><td class="num-col money">₦2,310,000.00</td></tr>
      <tr><td><a class="link" href="accounting-invoices.html">INV-00130</a></td><td>Noor Pharmacy</td><td>{badge('Overdue')}</td><td class="num-col money">₦96,250.00</td></tr>
      <tr><td><a class="link" href="accounting-invoices.html">INV-00128</a></td><td>Al-Amin Stores</td><td>{badge('Paid')}</td><td class="num-col money">₦1,250,000.00</td></tr>
    </tbody></table></div>
  </div>
  </div>
  <div style="display:grid;grid-template-columns:minmax(0,1fr);gap:20px;align-content:start">
    <div class="card"><div class="card-head"><h2>Needs your approval</h2><span class="badge badge-warning">3</span></div>
      <ul class="list">
        <li><span>Payroll run · October<br><span class="muted small">Prepared by Bashir · <span class="money">₦4,812,300.00</span></span></span><a class="btn btn-sm btn-secondary" href="approvals.html">Review</a></li>
        <li><span>Requisition · Generator fuel<br><span class="muted small">Sani · <span class="money">₦85,000.00</span></span></span><a class="btn btn-sm btn-secondary" href="approvals.html">Review</a></li>
      </ul></div>
    <div class="card"><div class="card-head"><h2>Zakah</h2><span class="stat"><span class="chip"><i data-icon="moon"></i></span></span></div>
      <p class="small">Your hawl completes on <b>7 Dec 2026</b> (<span class="hijri">27 Jumada al-Thani 1448 AH</span>), in 30 days.</p>
      <p class="muted small" style="margin-block:8px">Draft assessment built from your books.</p>
      <a class="btn btn-secondary btn-sm" href="islamic-zakah.html">Review assessment</a></div>
    <div class="card"><div class="card-head"><h2>Finance readiness</h2><b style="font-size:var(--text-xl)">68<span class="muted small"> / 100</span></b></div>
      <div class="progress" role="img" aria-label="68 percent"><i style="inline-size:68%"></i></div>
      <p class="muted small" style="margin-block:8px">Reconcile your bank account to add 6 points.</p>
      <a class="link small" href="funding-readiness.html">See what to improve</a></div>
    <div class="card"><div class="card-head"><h2>Low stock</h2><a class="link small" href="inventory-items.html">Inventory</a></div><ul class="list">
      <li><span>Ankara fabric (6 yards)</span><span class="badge badge-danger">3 left</span></li>
      <li><span>Cotton thread, white</span><span class="badge badge-warning">12 left</span></li></ul></div>
  </div>
</div>
<div class="cols-2">
  <div class="card"><div class="card-head"><h2>Recent activity</h2></div><ul class="list">
    <li><span>Invoice <b>INV-00131</b> saved as draft</span><span class="muted small">10 min ago</span></li>
    <li><span>Payment of <span class="money">₦1,250,000.00</span> from Al-Amin Stores</span><span class="muted small">2 h ago</span></li>
    <li><span>Bashir Musa joined as Accountant</span><span class="muted small">Yesterday</span></li></ul></div>
  <div class="card"><div class="card-head"><h2>Needs attention</h2></div><ul class="list">
    <li><span>Overdue invoice · Noor Pharmacy</span><span class="badge badge-danger">₦96,250.00</span></li>
    <li><span>3 supplier bills due this week</span><span class="badge badge-warning">₦1,904,000.00</span></li></ul></div>
</div>''')
