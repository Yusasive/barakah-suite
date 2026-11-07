from common import auth, app, page

PW_SCRIPT = '''
const pw = document.getElementById('password');
if (pw) {
  const rules = {
    len: v => v.length >= 10,
    common: v => v.length > 0 && !['password123','1234567890','qwertyuiop'].includes(v.toLowerCase()),
    mix: v => /[a-zA-Z]/.test(v) && /\\d/.test(v),
  };
  const update = () => { for (const [k, fn] of Object.entries(rules)) document.querySelector('[data-rule="'+k+'"]').classList.toggle('ok', fn(pw.value)); };
  pw.addEventListener('input', update); update();
}
'''
RULES = '''<ul class="rules-list" aria-live="polite">
<li data-rule="len">At least 10 characters</li><li data-rule="common">Not a common password</li><li data-rule="mix">Letters and numbers</li></ul>'''

# Sign up (AUTH-001, 002)
auth('auth-signup', 'Create your account', f'''
<div><h1>Start your 14-day free trial</h1><p class="sub">No card needed. Set up your business in about 15 minutes.</p></div>
<div class="plan-banner"><span>Selected plan: <b>Growth Standard</b></span><a class="link" href="#">Change</a></div>
<form onsubmit="event.preventDefault();location.href='auth-verify-email.html'">
  <div class="field"><label for="biz">Business name</label><input id="biz" class="input" autocomplete="organization" required></div>
  <div class="form-grid">
    <div class="field"><label for="name">Your name</label><input id="name" class="input" autocomplete="name" required></div>
    <div class="field"><label for="phone">Phone</label><input id="phone" class="input" type="tel" inputmode="tel" placeholder="+234 …" required></div>
  </div>
  <div class="field"><label for="email">Work email</label><input id="email" class="input" type="email" autocomplete="email" required></div>
  <div class="field"><label for="password">Password</label><input id="password" class="input" type="password" autocomplete="new-password" aria-describedby="rules" required>{RULES}</div>
  <div class="field"><label for="ref">Referral code <span class="muted">(optional)</span></label><input id="ref" class="input" placeholder="e.g. AGT-2041"></div>
  <label class="check"><input type="checkbox" required> I agree to the Terms and the Privacy Notice</label>
  <button class="btn btn-primary" type="submit">Create account</button>
</form>
<p class="auth-foot">Already have an account? <a href="auth-login.html">Log in</a></p>
''', script=PW_SCRIPT)

# Verify email (AUTH-001: cannot use product until verified)
auth('auth-verify-email', 'Verify your email', '''
<div><h1>Check your email</h1><p class="sub">We sent a verification link to <b>amina@alamin.ng</b>. Open it to continue. The link works once.</p></div>
<div class="alert alert-info" role="status">You cannot use Barakah Suite until your email is verified.</div>
<a class="btn btn-primary" href="onboarding.html">I have verified my email</a>
<button class="btn btn-ghost" type="button" id="resend">Resend email</button>
<p class="auth-foot" id="msg" role="status"></p>
<p class="auth-foot">Wrong address? <a href="auth-signup.html">Start again</a></p>
''', script="document.getElementById('resend').onclick=()=>{document.getElementById('msg').textContent='Sent again. It may take a minute to arrive.'}")

# Login (AUTH-004): generic error, lockout state
auth('auth-login', 'Log in', '''
<div><h1>Welcome back</h1><p class="sub">Log in to your business.</p></div>
<div id="err" class="alert alert-danger" role="alert" hidden>Email or password is not correct. After 5 failed attempts your account is locked for 15 minutes.</div>
<div id="lock" class="alert alert-warning" role="alert" hidden>Too many attempts. Try again in 15 minutes or <a href="auth-forgot-password.html">reset your password</a>.</div>
<form onsubmit="event.preventDefault();location.href='auth-two-factor.html'">
  <div class="field"><label for="email">Email</label><input id="email" class="input" type="email" autocomplete="username" required></div>
  <div class="field"><label for="password">Password</label><input id="password" class="input" type="password" autocomplete="current-password" required></div>
  <div style="display:flex;justify-content:space-between;align-items:center"><label class="check"><input type="checkbox"> Keep me signed in on this device</label><a class="link small" href="auth-forgot-password.html">Forgot password?</a></div>
  <button class="btn btn-primary" type="submit">Log in</button>
</form>
<p class="auth-foot">New here? <a href="auth-signup.html">Start your free trial</a></p>
''', script="const q=new URLSearchParams(location.search);document.getElementById('err').hidden=!q.has('error');document.getElementById('lock').hidden=!q.has('locked');")

# 2FA (AUTH-007)
auth('auth-two-factor', 'Two-factor check', '''
<div><h1>Enter your 6-digit code</h1><p class="sub">Open your authenticator app and type the code for Barakah Suite.</p></div>
<form onsubmit="event.preventDefault();location.href='dashboard.html'">
  <fieldset style="border:0;padding:0;margin:0"><legend class="visually-hidden">6-digit code</legend>
  <div class="otp">''' + ''.join(f'<input class="input" inputmode="numeric" maxlength="1" aria-label="Digit {i}" autocomplete="one-time-code">' for i in range(1, 7)) + '''</div></fieldset>
  <button class="btn btn-primary" type="submit">Verify and continue</button>
</form>
<p class="auth-foot"><a href="#" onclick="alert('Prototype: recovery code entry replaces the 6-digit code.');return false">Use a recovery code instead</a> · <a href="auth-login.html">Back to log in</a></p>
''')

# Forgot password (AUTH-006)
auth('auth-forgot-password', 'Reset password', '''
<div id="ask"><h1>Reset your password</h1><p class="sub">Enter your email. If an account exists, we will send a link that works once and expires in 30 minutes.</p></div>
<form id="f"><div class="field"><label for="email">Email</label><input id="email" class="input" type="email" required></div>
<button class="btn btn-primary" type="submit">Send reset link</button></form>
<div id="done" hidden><div class="alert alert-success" role="status">If that email has an account, a reset link is on its way. Check your inbox and spam folder.</div>
<p class="auth-foot" style="margin-block-start:16px"><a href="auth-reset-password.html">Prototype: open the link from the email</a></p></div>
<p class="auth-foot"><a href="auth-login.html">Back to log in</a></p>
''', script="document.getElementById('f').onsubmit=e=>{e.preventDefault();document.getElementById('f').hidden=true;document.getElementById('ask').hidden=true;document.getElementById('done').hidden=false}")

# Reset password incl. expired state
auth('auth-reset-password', 'Choose a new password', f'''
<div id="expired" hidden><h1>This link has expired</h1><p class="sub">Reset links work once and expire after 30 minutes.</p><a class="btn btn-primary" style="margin-block-start:16px" href="auth-forgot-password.html">Send a new link</a></div>
<div id="ok"><div><h1>Choose a new password</h1><p class="sub">You will be signed out on all other devices.</p></div>
<form onsubmit="event.preventDefault();location.href='auth-login.html'">
  <div class="field"><label for="password">New password</label><input id="password" class="input" type="password" autocomplete="new-password" required>{RULES}</div>
  <button class="btn btn-primary" type="submit">Save password</button></form></div>
''', script=PW_SCRIPT + "if(new URLSearchParams(location.search).has('expired')){document.getElementById('ok').hidden=true;document.getElementById('expired').hidden=false}")

# Invitation (AUTH-011)
auth('auth-invitation', 'Accept invitation', f'''
<div><h1>You are invited</h1><p class="sub">Set a password to join the team.</p></div>
<div class="invite-box"><b>Al-Amin Stores</b><span>Invited by Amina Yusuf (Owner)</span><span>Role: <b>Accountant</b> · Branch: Kano Main</span></div>
<form onsubmit="event.preventDefault();location.href='dashboard.html'">
  <div class="field"><label for="email">Email</label><input id="email" class="input" value="bashir@alamin.ng" disabled></div>
  <div class="field"><label for="name">Your name</label><input id="name" class="input" required></div>
  <div class="field"><label for="password">Password</label><input id="password" class="input" type="password" autocomplete="new-password" required>{RULES}</div>
  <button class="btn btn-primary" type="submit">Accept and join</button>
</form>
''', quote='Good records are a team effort.', script=PW_SCRIPT)

# Onboarding wizard (AUTH-013, provisioning)
page('onboarding', 'Set up your business', '', '''<div class="wizard-top"><div><span data-logo></span><span>Barakah <span style="font-weight:400;opacity:.7">Suite</span></span></div><a class="link small" href="auth-login.html">Log out</a></div><main class="wizard">
<div class="page-head"><div><h1>Set up Al-Amin Stores</h1><p class="sub">Three short steps. You can change everything later in Settings.</p></div></div>
<ol class="stepper" aria-label="Setup progress" id="stepper"><li class="current">1. Business details</li><li>2. Your accounts</li><li>3. First customer and item</li></ol>
<form class="card" id="s1" style="display:grid;gap:16px">
  <h2>Tell us about the business</h2>
  <div class="form-grid">
    <div class="field"><label for="cat">Category</label><select id="cat" class="select"><option>Retail and wholesale</option><option>Services</option><option>Manufacturing</option><option>Foundation or charity</option></select></div>
    <div class="field"><label for="cur">Currency</label><select id="cur" class="select"><option>Nigerian Naira (NGN)</option></select><span class="hint">Other currencies arrive on higher plans later.</span></div>
    <div class="field full"><label for="addr">Address</label><input id="addr" class="input" value="12 Zaria Road, Kano"></div>
    <div class="field"><label for="st">State</label><select id="st" class="select"><option>Kano</option><option>Lagos</option><option>Abuja (FCT)</option></select></div>
    <div class="field"><label for="fy">Financial year starts</label><select id="fy" class="select"><option>1 January</option><option>1 April</option><option>1 July</option></select></div>
  </div>
  <div class="actions"><button class="btn btn-primary" type="button" data-go="2">Continue</button></div>
</form>
<div class="card" id="s2" hidden style="display:none;gap:16px">
  <h2>We have prepared your books</h2>
  <p class="muted">Everything below was created automatically. You can rename or add to it.</p>
  <ul class="list">
    <li><span><b>Chart of accounts</b><br><span class="muted small">Assets, liabilities, equity, income and expenses, with a consistent code pattern</span></span><span class="badge badge-success">Ready</span></li>
    <li><span><b>Islamic accounts</b><br><span class="muted small">Zakah Payable, Waqf Fund, Sadaqah Fund, Qard Hasan Fund, Purification and more</span></span><span class="badge badge-success">Ready</span></li>
    <li><span><b>Fiscal year and periods</b><br><span class="muted small">Jan to Dec 2026, monthly periods open</span></span><span class="badge badge-success">Ready</span></li>
    <li><span><b>Roles</b><br><span class="muted small">Owner, Admin, Accountant, HR, Payroll, Store, Sales, Read-only</span></span><span class="badge badge-success">Ready</span></li>
    <li><span><b>Document numbering</b><br><span class="muted small">INV-00001 and similar, with no gaps</span></span><span class="badge badge-success">Ready</span></li>
    <li><span><b>Stock policy</b><br><span class="muted small">Block sales that would take stock below zero</span></span><span class="badge badge-success">Ready</span></li>
  </ul>
  <div class="actions"><button class="btn btn-ghost" type="button" data-go="1">Back</button><button class="btn btn-primary" type="button" data-go="3">Continue</button></div>
</div>
<form class="card" id="s3" hidden style="display:none;gap:16px" onsubmit="event.preventDefault();location.href='accounting-invoice-new.html'">
  <h2>Add one customer and one item</h2>
  <p class="muted">That is all you need to issue your first invoice.</p>
  <div class="form-grid">
    <div class="field"><label for="cn">Customer name</label><input id="cn" class="input" value="Zainab Textiles"></div>
    <div class="field"><label for="ce">Customer email</label><input id="ce" class="input" type="email" value="zainab@textiles.ng"></div>
    <div class="field"><label for="in">Item or service</label><input id="in" class="input" value="Ankara fabric (6 yards)"></div>
    <div class="field"><label for="ip">Price</label><div class="input-group"><span class="affix">₦</span><input id="ip" class="input num" value="18,500.00" style="text-align:end"></div></div>
  </div>
  <div class="actions"><button class="btn btn-ghost" type="button" data-go="2">Back</button><button class="btn btn-primary" type="submit">Create my first invoice</button><a class="btn btn-ghost" href="dashboard.html">Skip for now</a></div>
</form>
</main>''', script='''
const steps = [...document.querySelectorAll('#stepper li')];
const panels = {1: document.getElementById('s1'), 2: document.getElementById('s2'), 3: document.getElementById('s3')};
function go(n){ for (const [k,p] of Object.entries(panels)) { const on = +k===n; p.hidden=!on; p.style.display = on ? 'grid' : 'none'; }
  steps.forEach((s,i)=>{ s.className = i+1<n ? 'done' : i+1===n ? 'current' : ''; }); window.scrollTo(0,0); }
document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>go(+b.dataset.go));
go(1);
''')
