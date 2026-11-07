/* Builds the app shell (sidebar and top bar) around a page's <main id="content">.
   Usage: <body data-app="business|admin" data-active="accounting"> ... <main id="content"> ...
   Requires icons.js (loaded first). */
(function () {
  const I = (n) => window.BIcons.svg(n);
  const business = [
    ['Dashboard', 'dashboard', 'dashboard.html', 'layout-dashboard'],
    ['Accounting', 'accounting', 'accounting-invoices.html', 'receipt'],
    ['Inventory', 'inventory', 'inventory-items.html', 'package'],
    ['label', 'People'],
    ['HR', 'hr', 'hr-employees.html', 'users'],
    ['Payroll', 'payroll', 'payroll-runs.html', 'banknote'],
    ['CRM', 'crm', 'crm-leads.html', 'handshake'],
    ['label', 'Operations'],
    ['Fixed assets', 'assets', 'assets-register.html', 'building-2'],
    ['Projects', 'projects', 'projects-list.html', 'folder-kanban'],
    ['label', 'Islamic finance'],
    ['Zakah', 'zakah', 'islamic-zakah.html', 'moon'],
    ['Funds and donations', 'funds', 'islamic-funds.html', 'heart-handshake'],
    ['Waqf and qard hasan', 'waqf', 'islamic-waqf-qard.html', 'landmark'],
    ['label', 'Finance'],
    ['Readiness and funding', 'funding', 'funding-readiness.html', 'trending-up'],
    ['Approvals', 'approvals', 'approvals.html', 'check-check'],
    ['label', 'Settings'],
    ['Users and roles', 'users', 'settings-users.html', 'user-cog'],
    ['Plan and billing', 'billing', 'billing-plan.html', 'credit-card'],
  ];
  const locked = {}; // demo tenant is on Growth Standard (all P0 modules). The locked state is shown in upgrade-prompt.html
  const admin = [
    ['Overview', 'overview', 'admin-overview.html', 'gauge'],
    ['Companies', 'companies', 'admin-companies.html', 'building'],
    ['Plans', 'plans', 'admin-plans.html', 'layout-dashboard'],
    ['Finance', 'finance', 'admin-finance.html', 'wallet'],
    ['label', 'Review'],
    ['KYC review', 'kyc', 'admin-kyc.html', 'shield-check'],
    ['Funding and investments', 'funding', 'admin-funding.html', 'trending-up'],
    ['label', 'Partners'],
    ['Agents and commissions', 'agents', 'admin-agents.html', 'handshake'],
    ['label', 'Operations'],
    ['Support', 'support', 'admin-support.html', 'life-buoy'],
    ['Broadcasts', 'broadcasts', 'admin-broadcasts.html', 'bell'],
    ['Audit log', 'audit', 'admin-audit.html', 'file-text'],
    ['Settings and staff', 'settings', 'admin-settings.html', 'settings'],
  ];

  const body = document.body;
  const isAdmin = body.dataset.app === 'admin';
  const active = body.dataset.active;
  const items = isAdmin ? admin : business;
  const content = document.getElementById('content');
  if (!content) return;

  const nav = items
    .map((i) => {
      if (i[0] === 'label') return `<div class="nav-label">${i[1]}</div>`;
      const cur = i[1] === active ? ' aria-current="page"' : '';
      const lock = !isAdmin && locked[i[1]] ? `<span class="lock">${locked[i[1]]}</span>` : '';
      return `<a class="nav-item${lock ? ' locked' : ''}" href="${i[2]}"${cur}>${I(i[3])}<span>${i[0]}</span>${lock}</a>`;
    })
    .join('');

  const sideCard = isAdmin
    ? `<div class="side-card"><b>Staff session</b><span>Ends after 15 minutes of inactivity.</span></div>`
    : `<div class="side-card"><b>Free trial</b><span>9 days left on Growth Standard</span><div class="bar"><i style="inline-size:36%"></i></div><a class="btn btn-accent btn-sm" href="billing-plan.html">Choose a plan</a></div>`;

  const search = `<label class="search"><span class="visually-hidden">Search</span>${I('search')}<input type="search" placeholder="${isAdmin ? 'Search companies, tickets…' : 'Search invoices, customers, items…'}"></label>`;
  const topRight = isAdmin
    ? `<span class="env-tag">Mtech staff</span><div class="who"><span class="who-name">Hauwa Bello<small>Platform Admin</small></span><span class="avatar" aria-hidden="true">HB</span></div>`
    : `<a class="icon-btn" href="notifications.html" aria-label="Notifications, 2 unread">${I('bell')}<span class="dot"></span></a><div class="who"><span class="who-name">Amina Yusuf<small>Owner</small></span><span class="avatar" aria-hidden="true">AY</span></div>`;
  const title = isAdmin ? 'Barakah Admin' : 'Al-Amin Stores';

  const shell = document.createElement('div');
  shell.className = 'shell';
  shell.innerHTML = `
    <aside class="sidebar${isAdmin ? ' admin' : ''}" aria-label="Main navigation">
      <div class="brand"><span data-logo></span><span>Barakah <span style="font-weight:400;opacity:.7">${isAdmin ? 'Admin' : 'Suite'}</span></span></div>
      ${nav}
      ${sideCard}
    </aside>
    <div style="min-inline-size:0">
      <header class="topbar">
        <div style="display:flex;align-items:center;gap:12px;min-inline-size:0">
          <button class="btn btn-ghost btn-sm menu-btn" aria-label="Open menu" aria-expanded="false">${I('menu')}</button>
          <strong class="co-name">${title}</strong>
          ${search}
        </div>
        <div style="display:flex;align-items:center;gap:16px">${topRight}</div>
      </header>
      <div class="main" id="main-slot"></div>
    </div>`;
  const slot = shell.querySelector('#main-slot');
  while (content.firstChild) slot.appendChild(content.firstChild);
  content.replaceWith(shell);
  window.BIcons.run();

  const btn = shell.querySelector('.menu-btn');
  btn.addEventListener('click', () => {
    const open = shell.classList.toggle('open');
    btn.setAttribute('aria-expanded', String(open));
  });
  shell.addEventListener('click', (e) => {
    if (shell.classList.contains('open') && !e.target.closest('.sidebar') && !e.target.closest('.menu-btn')) {
      shell.classList.remove('open');
      btn.setAttribute('aria-expanded', 'false');
    }
  });
})();
