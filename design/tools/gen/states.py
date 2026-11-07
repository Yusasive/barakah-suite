from common import app
from helpers import tbl, head
from accounting import tabs as acc_tabs

app('accounting-invoices-empty','Invoices, empty','accounting',acc_tabs('Invoices')+head('Sales invoices','Invoices you have issued.','<a class="btn btn-primary" href="accounting-invoice-new.html">New invoice</a>')+
 '<div class="card"><div class="empty"><div class="art"><i data-icon="receipt"></i></div><h2>No invoices yet</h2><p>Create your first invoice. It will post to your books automatically and appear here, ready to send.</p><a class="btn btn-primary" href="accounting-invoice-new.html">Create invoice</a></div></div>')

app('accounting-reports-loading','Reports, loading','accounting',acc_tabs('Reports')+head('Profit and loss','Preparing your report…')+
 '<div class="card" aria-busy="true" role="status" aria-label="Loading report" style="display:grid;gap:14px">'+''.join(f'<div class="skeleton" style="inline-size:{w}%"></div>' for w in (30,100,92,100,76,100,60))+'</div><p class="muted small">Large reports run in the background. You can leave this page and we will notify you when it is ready.</p>')

app('error-forbidden','No permission','dashboard','<div class="card"><div class="empty"><div class="art"><i data-icon="ban"></i></div><h2>You do not have permission to open this</h2><p>Payroll runs are available to Payroll Officers and the Owner. Ask your owner to change your role if you need access.</p><a class="btn btn-primary" href="dashboard.html">Back to dashboard</a></div></div>')

app('error-server','Something went wrong','dashboard','<div class="card"><div class="empty"><div class="art"><i data-icon="triangle-alert"></i></div><h2>We could not load this page</h2><p>Nothing you entered was lost. Try again, and if it keeps happening, send us this reference so we can find it quickly.</p><div class="invite-box"><b>Reference</b><span class="num">01JC3Q8S2H7XV9T4N6M0</span></div><div class="actions"><button class="btn btn-primary" onclick="location.reload()">Try again</button><a class="btn btn-ghost" href="support-tickets.html">Contact support</a></div></div></div>')

app('error-offline','Connection lost','dashboard','''<div class="alert alert-warning" role="status"><b>You are offline.</b> We will keep your changes on this page and send them when you reconnect. Slow connection? Large reports load in the background.</div>
<div class="card"><h2>New invoice (unsaved)</h2><p class="muted small" style="margin-block:8px">Drafts are kept on this device until the connection returns. Posting an invoice needs a connection.</p><div class="actions"><button class="btn btn-secondary">Save draft on this device</button><button class="btn btn-primary" disabled>Submit invoice</button></div></div>''')

app('session-expiring','Session expiring','dashboard','''<div class="card"><h2>New invoice (unsaved changes)</h2><p class="muted small" style="margin-block:8px">You have been inactive. A warning appears before you are signed out so a long form is never lost silently.</p></div>
<dialog class="modal" id="m" aria-labelledby="mt"><div class="modal-head"><h3 id="mt">Are you still there?</h3></div><div class="modal-body"><p>For your security you will be signed out in <b id="s">60</b> seconds. You have unsaved changes.</p></div><div class="modal-foot"><a class="btn btn-ghost" href="auth-login.html">Sign out now</a><button class="btn btn-primary" onclick="this.closest('dialog').close()">Stay signed in</button></div></dialog>''',
 "document.getElementById('m').showModal();let n=60;const e=document.getElementById('s');setInterval(()=>{if(n>0)e.textContent=--n},1000)")
