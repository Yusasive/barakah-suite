from common import app

# ---------- Approvals inbox (WF-003, RBAC-007) ----------
app('approvals','Approvals','approvals','''
<div class="page-head"><div><h1>Approvals</h1><p class="sub">Items waiting for you, with who asked and how long ago.</p></div></div>
<div class="tabs" role="tablist"><button class="tab" role="tab" aria-selected="true">Waiting for me (3)</button><button class="tab" role="tab" aria-selected="false">Approved</button><button class="tab" role="tab" aria-selected="false">Rejected</button></div>
<div class="table-wrap"><table class="table"><caption class="visually-hidden">Pending approvals</caption>
<thead><tr><th>Type</th><th>Description</th><th>Requested by</th><th>Age</th><th class="num-col">Amount</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>
<tr><td>Payroll run</td><td>October 2026, all staff (14)</td><td>Bashir Musa</td><td>2 days</td><td class="num-col money">₦4,812,300.00</td><td><button class="btn btn-sm btn-primary" data-open="m1">Review</button></td></tr>
<tr><td>Requisition</td><td>Generator fuel</td><td>Sani Garba</td><td>5 hours</td><td class="num-col money">₦85,000.00</td><td><button class="btn btn-sm btn-primary" data-open="m1">Review</button></td></tr>
<tr><td>Journal</td><td>Reclass of freight cost</td><td>Bashir Musa</td><td>1 day</td><td class="num-col money">₦210,000.00</td><td><button class="btn btn-sm btn-secondary" disabled aria-describedby="sod">You created this</button></td></tr>
</tbody></table></div>
<p class="muted small" id="sod">Separation of duties: the person who prepares an item cannot approve it.</p>
<dialog class="modal" id="m1" aria-labelledby="t1"><div class="modal-head"><h3 id="t1">Requisition · Generator fuel</h3></div>
<div class="modal-body"><dl class="kv"><dt>Requested by</dt><dd>Sani Garba</dd><dt>Amount</dt><dd class="money">₦85,000.00</dd><dt>Purpose</dt><dd>Diesel for the shop generator, 2 weeks</dd></dl>
<div class="field" style="margin-block-start:16px"><label for="c">Comment (required to reject)</label><textarea id="c" class="textarea"></textarea></div></div>
<div class="modal-foot"><button class="btn btn-ghost" data-close>Close</button><button class="btn btn-danger" data-close>Reject</button><button class="btn btn-primary" data-close>Approve</button></div></dialog>
''', script="document.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>document.getElementById(b.dataset.open).showModal());document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());")

# ---------- Billing: plan ----------
def plan(name, mo, yr, feats, featured=False, current=False):
    btn = '<button class="btn btn-secondary" disabled>Current plan</button>' if current else '<a class="btn btn-primary" href="billing-checkout.html">Choose plan</a>'
    return f'''<div class="card plan{' featured' if featured else ''}"><h3>{name}</h3>{'<span class="badge badge-success">Most popular</span>' if featured else ''}
<div class="price" data-m="{mo}" data-y="{yr}">₦{mo}<small> / month</small></div><ul>{''.join(f'<li>{f}</li>' for f in feats)}</ul>{btn}</div>'''
app('billing-plan','Plan and billing','billing',f'''
<div class="page-head"><div><h1>Plan and billing</h1><p class="sub">Your subscription, limits and invoices.</p></div><div class="actions"><a class="btn btn-ghost" href="billing-history.html">Billing history</a></div></div>
<div class="card"><div class="card-head"><h2>Current subscription</h2><span class="badge badge-warning">Trialing</span></div>
<div class="cols-2"><dl class="kv"><dt>Plan</dt><dd>Growth Standard</dd><dt>Trial ends</dt><dd>16 Nov 2026 (9 days)</dd><dt>After trial</dt><dd>Read-only for 7 days, then access is paused</dd></dl>
<div style="display:grid;gap:12px"><div><div class="small" style="display:flex;justify-content:space-between"><span>Users</span><span>4 of 10</span></div><div class="progress"><i style="inline-size:40%"></i></div></div><div><div class="small" style="display:flex;justify-content:space-between"><span>Storage</span><span>0.4 of 5 GB</span></div><div class="progress"><i style="inline-size:8%"></i></div></div></div></div></div>
<div class="card-head" style="margin-block-end:0"><h2>Choose your plan</h2>
<div class="segmented" role="group" aria-label="Billing period"><button aria-pressed="true" data-p="m">Monthly</button><button aria-pressed="false" data-p="y">Yearly</button></div></div>
<div class="plans">{plan('Starter Premium','12,000','120,000',['Unlimited users','Accounting, HR, payroll, inventory','Zakah and halal finance','Multi-currency'])}
{plan('Growth Standard','25,000','250,000',['Up to 10 users','Adds CRM, assets, projects','Funding applications and readiness','API access'],True,True)}
{plan('Enterprise Standard','60,000','600,000',['Up to 10 users','Everything in Growth','Budgeting and QHSE (coming)','Multi-currency and API'])}</div>
<p class="muted small">Prices shown are examples for design review; real prices come from the plan catalogue. Yearly billing charges the plan's yearly price exactly. Upgrades charge the difference for the current period; downgrades apply at renewal.</p>
<p class="small"><a class="link" href="upgrade-prompt.html">Preview: what a Starter user sees on a locked module</a></p>
''', script='''document.querySelectorAll('[data-p]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-p]').forEach(x=>x.setAttribute('aria-pressed',x===b));
document.querySelectorAll('.price').forEach(p=>{const y=b.dataset.p==='y';p.firstChild.textContent='₦'+(y?p.dataset.y:p.dataset.m);p.querySelector('small').textContent=y?' / year':' / month'})})''')

# ---------- Checkout (BILL-005, 006: callback never trusted) ----------
app('billing-checkout','Checkout','billing','''
<div class="page-head"><div><h1>Subscribe to Growth Standard</h1><p class="sub">You pay on Paystack's secure page. Your plan activates when Paystack confirms the payment.</p></div></div>
<div class="cols-3-1">
<div class="card" id="pay"><h2>Order summary</h2>
<table class="table" style="margin-block:16px"><tbody><tr><td>Growth Standard · yearly</td><td class="num-col money">₦250,000.00</td></tr><tr><td>VAT (7.5%)</td><td class="num-col money">₦18,750.00</td></tr></tbody><tfoot><tr><td>Total due today</td><td class="num-col money">₦268,750.00</td></tr></tfoot></table>
<div class="actions"><button class="btn btn-primary" id="go">Pay ₦268,750.00 with Paystack</button><a class="btn btn-ghost" href="billing-plan.html">Back</a></div><p class="muted small" style="margin-block-start:12px">Card, bank transfer and USSD supported. We never see your card details.</p></div>
<div class="card" id="verify" hidden style="display:none"><div style="display:flex;gap:12px;align-items:center"><div class="spinner" role="status" aria-label="Verifying"></div><h2>Confirming your payment…</h2></div>
<p class="muted" style="margin-block:12px">This can take up to a minute. Please do not pay twice. We are waiting for Paystack to confirm.</p></div>
<div class="card" id="done" hidden style="display:none"><div class="alert alert-success" role="status">Payment received. Growth Standard is active until 7 Nov 2027.</div>
<p style="margin-block:12px">A receipt was emailed to amina@alamin.ng.</p><div class="actions"><a class="btn btn-primary" href="dashboard.html">Back to dashboard</a><a class="btn btn-ghost" href="billing-history.html">View receipt</a></div></div>
<aside class="card"><h3>Need help?</h3><p class="muted small" style="margin-block:8px">If your bank debited you but the plan is not active after 15 minutes, we reconcile with Paystack automatically. You can also contact support.</p><a class="link small" href="support-tickets.html">Contact support</a></aside></div>
''', script='''const q=new URLSearchParams(location.search);const show=id=>{for(const x of ['pay','verify','done']){const e=document.getElementById(x);e.hidden=x!==id;e.style.display=x===id?'':'none'}};
document.getElementById('go').onclick=()=>{show('verify');setTimeout(()=>show('done'),1800)};if(q.has('paid'))show('done');''')

app('billing-history','Billing history','billing','''
<div class="page-head"><div><h1>Billing history</h1><p class="sub">Invoices and receipts for your subscription.</p></div></div>
<div class="table-wrap"><table class="table"><caption class="visually-hidden">Billing invoices</caption><thead><tr><th>Invoice</th><th>Date</th><th>Description</th><th>Status</th><th class="num-col">Amount</th><th><span class="visually-hidden">Download</span></th></tr></thead><tbody>
<tr><td>BSB-000412</td><td>7 Nov 2026</td><td>Growth Standard, yearly</td><td><span class="badge badge-success">Paid</span></td><td class="num-col money">₦268,750.00</td><td><a class="link small" href="#">PDF</a></td></tr>
<tr><td>BSB-000377</td><td>24 Oct 2026</td><td>Growth Standard, monthly</td><td><span class="badge badge-neutral">Void</span></td><td class="num-col money">₦26,875.00</td><td><a class="link small" href="#">PDF</a></td></tr></tbody></table></div>''')

# ---------- Locked module (RBAC-005) ----------
app('upgrade-prompt','Upgrade to use CRM','crm','''
<div class="card upgrade"><span class="tag">Not in your plan</span><h1 style="font-size:var(--text-xl)">CRM is available on Starter Standard and above</h1>
<p class="muted" style="max-inline-size:52ch">Keep contacts, track leads from first call to won deal, and turn a won lead into an invoice in one click. You are on Starter Basic.</p>
<div class="actions"><a class="btn btn-accent" href="billing-plan.html">See plans</a><a class="btn btn-ghost" href="dashboard.html">Back to dashboard</a></div>
<p class="muted small">Only the account owner can change the plan. <a class="link" href="support-tickets.html">Ask your owner or contact support</a></p></div>''')

# ---------- Users and roles ----------
app('settings-users','Users','users','''
<div class="page-head"><div><h1>Users and roles</h1><p class="sub">Invite your team and decide what each person can do.</p></div><div class="actions"><button class="btn btn-primary" id="inv">Invite user</button></div></div>
<div class="tabs" role="tablist"><a class="tab" role="tab" aria-selected="true" href="settings-users.html">Users</a><a class="tab" role="tab" aria-selected="false" href="settings-roles.html">Roles</a><a class="tab" role="tab" aria-selected="false" href="settings-company.html">Company and branches</a></div>
<div class="table-wrap"><table class="table"><caption class="visually-hidden">Users</caption><thead><tr><th>Name</th><th>Role</th><th>Branch</th><th>Two-factor</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>
<tr><td>Amina Yusuf<br><span class="muted small">amina@alamin.ng</span></td><td>Owner</td><td>All</td><td><span class="badge badge-success">On</span></td><td><span class="badge badge-success">Active</span></td><td></td></tr>
<tr><td>Bashir Musa<br><span class="muted small">bashir@alamin.ng</span></td><td>Accountant</td><td>Kano Main</td><td><span class="badge badge-neutral">Off</span></td><td><span class="badge badge-success">Active</span></td><td><button class="btn btn-sm btn-ghost">Edit</button></td></tr>
<tr><td>Sani Garba<br><span class="muted small">sani@alamin.ng</span></td><td>Store Officer</td><td>Kano Main</td><td><span class="badge badge-neutral">Off</span></td><td><span class="badge badge-warning">Invited</span></td><td><button class="btn btn-sm btn-ghost">Resend</button></td></tr>
<tr><td>Fatima Lawal<br><span class="muted small">fatima@alamin.ng</span></td><td>Read-only</td><td>All</td><td><span class="badge badge-neutral">Off</span></td><td><span class="badge badge-neutral">Deactivated</span></td><td><button class="btn btn-sm btn-ghost">Reactivate</button></td></tr></tbody></table></div>
<p class="muted small">Deactivated users cannot log in. Their past actions stay in the audit log.</p>
<dialog class="modal" id="m" aria-labelledby="mt"><form method="dialog"><div class="modal-head"><h3 id="mt">Invite a user</h3></div><div class="modal-body" style="display:grid;gap:16px">
<div class="field"><label for="e">Email</label><input id="e" class="input" type="email"></div>
<div class="field"><label for="r">Role</label><select id="r" class="select"><option>Accountant</option><option>HR Officer</option><option>Payroll Officer</option><option>Store Officer</option><option>Sales</option><option>Read-only</option></select></div>
<div class="field"><label for="b">Branch</label><select id="b" class="select"><option>All branches</option><option>Kano Main</option><option>Kaduna</option></select></div></div>
<div class="modal-foot"><button class="btn btn-ghost" value="x">Cancel</button><button class="btn btn-primary" value="ok">Send invitation</button></div></form></dialog>
''', script="document.getElementById('inv').onclick=()=>document.getElementById('m').showModal()")

perms=['View','Create','Edit','Delete','Approve','Export']
rows=[('Accounting · Invoices',[1,1,1,0,0,1]),('Accounting · Journals',[1,1,0,0,0,1]),('Payroll · Runs',[1,0,0,0,0,0]),('Inventory · Stock',[1,0,0,0,0,1]),('Reports',[1,0,0,0,0,1])]
trs=''.join(f'<tr><td>{n}</td>'+''.join(f'<td style="text-align:center"><input type="checkbox" {"checked" if v else ""} aria-label="{n} {p}"></td>' for v,p in zip(vals,perms))+'</tr>' for n,vals in rows)
app('settings-roles','Roles','users',f'''
<div class="page-head"><div><h1>Users and roles</h1><p class="sub">A role is a named set of permissions. Copy a default role and adjust it.</p></div><div class="actions"><button class="btn btn-secondary">Copy role</button><button class="btn btn-primary">New role</button></div></div>
<div class="tabs" role="tablist"><a class="tab" role="tab" aria-selected="false" href="settings-users.html">Users</a><a class="tab" role="tab" aria-selected="true" href="settings-roles.html">Roles</a><a class="tab" role="tab" aria-selected="false" href="settings-company.html">Company and branches</a></div>
<div class="cols-3-1"><div class="card"><h3>Roles</h3><ul class="list"><li><span><b>Accountant</b><br><span class="muted small">1 user · default</span></span></li><li><span>Owner<br><span class="muted small">1 user · all permissions</span></span></li><li><span>Store Officer<br><span class="muted small">1 user · default</span></span></li><li><span>Read-only<br><span class="muted small">1 user · default</span></span></li><li><span>Senior Accountant<br><span class="muted small">0 users · custom</span></span><span class="badge badge-info">Custom</span></li></ul></div>
<div class="card"><div class="card-head"><h3>Accountant · permissions</h3></div><div class="table-wrap" style="border:0"><table class="table"><thead><tr><th>Area</th>{''.join(f'<th style="text-align:center">{p}</th>' for p in perms)}</tr></thead><tbody>{trs}</tbody></table></div>
<div class="alert alert-info" style="margin-block-start:16px">A role in use cannot be deleted until its users are moved to another role.</div></div></div>''')

app('settings-company','Company settings','users','''
<div class="page-head"><div><h1>Company and branches</h1><p class="sub">Appears on invoices, payslips and reports.</p></div></div>
<div class="tabs" role="tablist"><a class="tab" role="tab" aria-selected="false" href="settings-users.html">Users</a><a class="tab" role="tab" aria-selected="false" href="settings-roles.html">Roles</a><a class="tab" role="tab" aria-selected="true" href="settings-company.html">Company and branches</a></div>
<form class="card" style="display:grid;gap:16px" onsubmit="event.preventDefault()"><h2>Business profile</h2><div class="form-grid">
<div class="field"><label for="n">Business name</label><input id="n" class="input" value="Al-Amin Stores"></div><div class="field"><label for="t">Tax ID (TIN)</label><input id="t" class="input" value="12345678-0001"></div>
<div class="field full"><label for="a">Address</label><input id="a" class="input" value="12 Zaria Road, Kano"></div>
<div class="field full"><label for="note">Invoice note</label><textarea id="note" class="textarea">Payment within 14 days. Jazakallahu khayran.</textarea></div></div><div class="actions"><button class="btn btn-primary">Save changes</button></div></form>
<div class="cols-2"><div class="card"><div class="card-head"><h2>Branches</h2><button class="btn btn-sm btn-secondary">Add branch</button></div><ul class="list"><li>Kano Main<span class="badge badge-neutral">Default</span></li><li>Kaduna<span class="muted small">3 users</span></li></ul></div>
<div class="card"><div class="card-head"><h2>Bank accounts</h2><button class="btn btn-sm btn-secondary">Add account</button></div><ul class="list"><li><span>GTBank · ••••4821</span><span class="muted small">Current</span></li><li><span>Zenith · ••••7730</span><span class="muted small">Savings</span></li></ul></div></div>
<div class="card" style="display:grid;gap:16px"><h2>Inventory policy</h2><fieldset style="border:0;padding:0;margin:0;display:grid;gap:4px"><legend class="small muted">When a sale would take stock below zero</legend>
<label class="check"><input type="radio" name="neg" checked> Block the sale (recommended)</label><label class="check"><input type="radio" name="neg"> Warn, but allow</label><label class="check"><input type="radio" name="neg"> Allow negative stock</label></fieldset>
<div class="alert alert-info">Changing this setting is recorded in the audit log.</div></div>''')

# ---------- Notifications, support, profile ----------
app('notifications','Notifications','dashboard','''
<div class="page-head"><div><h1>Notifications</h1><p class="sub">2 unread</p></div><div class="actions"><button class="btn btn-ghost">Mark all as read</button><a class="btn btn-secondary" href="profile.html">Preferences</a></div></div>
<div class="alert alert-info" role="status"><b>Planned maintenance</b> · Sunday 8 Nov, 02:00 to 03:00. Barakah Suite will be briefly unavailable.</div>
<div class="card"><ul class="list"><li><span><b>Payroll run for October needs approval</b><br><span class="muted small">Bashir Musa submitted it 2 days ago</span></span><a class="btn btn-sm btn-secondary" href="approvals.html">Review</a></li>
<li><span><b>Your trial ends in 9 days</b><br><span class="muted small">Choose a plan to keep adding records</span></span><a class="btn btn-sm btn-secondary" href="billing-plan.html">Plans</a></li>
<li><span>Payment received from Al-Amin Stores<br><span class="muted small">Yesterday</span></span><span class="badge badge-neutral">Read</span></li></ul></div>''')

app('support-tickets','Support','dashboard','''
<div class="page-head"><div><h1>Support</h1><p class="sub">We reply within 1 working day.</p></div><div class="actions"><button class="btn btn-primary" id="nt">New ticket</button></div></div>
<div class="table-wrap"><table class="table"><caption class="visually-hidden">Support tickets</caption><thead><tr><th>Ticket</th><th>Subject</th><th>Status</th><th>Updated</th></tr></thead><tbody>
<tr><td>TCK-0231</td><td>Bank statement import fails on one row</td><td><span class="badge badge-info">In progress</span></td><td>Today</td></tr>
<tr><td>TCK-0214</td><td>How do I add a second branch?</td><td><span class="badge badge-success">Resolved</span></td><td>3 Nov 2026</td></tr></tbody></table></div>
<dialog class="modal" id="m" aria-labelledby="mt"><form method="dialog"><div class="modal-head"><h3 id="mt">New support ticket</h3></div><div class="modal-body" style="display:grid;gap:16px"><div class="field"><label for="s">Subject</label><input id="s" class="input"></div><div class="field"><label for="d">What happened?</label><textarea id="d" class="textarea"></textarea></div><div class="field"><label for="f">Screenshot (optional)</label><input id="f" class="input" type="file" accept="image/*,.pdf"></div></div><div class="modal-foot"><button class="btn btn-ghost" value="x">Cancel</button><button class="btn btn-primary" value="ok">Send</button></div></form></dialog>
''', script="document.getElementById('nt').onclick=()=>document.getElementById('m').showModal()")

app('profile','Profile','dashboard','''
<div class="page-head"><div><h1>Profile and security</h1></div></div>
<div class="cols-2"><form class="card" style="display:grid;gap:16px" onsubmit="event.preventDefault()"><h2>Your details</h2><div class="field"><label for="n">Name</label><input id="n" class="input" value="Amina Yusuf"></div><div class="field"><label for="e">Email</label><input id="e" class="input" value="amina@alamin.ng" disabled></div><div class="field"><label for="p">Phone</label><input id="p" class="input" value="+234 803 000 0000"></div><div class="actions"><button class="btn btn-primary">Save</button></div></form>
<div class="card" style="display:grid;gap:16px;align-content:start"><h2>Two-factor authentication</h2><div class="alert alert-success">On, using an authenticator app.</div><button class="btn btn-secondary">Turn off</button><h2 style="margin-block-start:8px">Email notifications</h2><label class="check"><input type="checkbox" checked> Approvals waiting for me</label><label class="check"><input type="checkbox" checked> Invoices and payment receipts</label><label class="check"><input type="checkbox" disabled checked> Security and billing messages (cannot be turned off)</label></div></div>
<div class="card"><h2>Active sessions</h2><ul class="list"><li><span>Chrome on Mac · Kano<br><span class="muted small">This device · active now</span></span><span class="badge badge-success">Current</span></li><li><span>Android phone · Kano<br><span class="muted small">Last active 2 hours ago</span></span><button class="btn btn-sm btn-secondary">Sign out</button></li></ul></div>''')
