import { Icon } from '@barakah/ui';

interface DashboardMockupProps {
  compact?: boolean;
}

export function DashboardMockup({ compact = false }: DashboardMockupProps) {
  return (
    <div className={`dash-window${compact ? ' compact' : ''}`}>
      {/* Window Titlebar */}
      <div className="dash-window-bar">
        <div className="dash-window-dots">
          <span className="dot dot-red" />
          <span className="dot dot-yellow" />
          <span className="dot dot-green" />
        </div>
        <div className="dash-window-url">
          <span className="lock-icon">
            <Icon name="lock" size="sm" />
          </span>
          <span>app.barakahsuite.ng/dashboard</span>
        </div>
        <div className="dash-window-actions">
          <span className="dash-badge-trial">Free Trial: 14 Days</span>
        </div>
      </div>

      {/* Small-width app bar: stands in for the sidebar so the logo stays visible on phones. */}
      <div className="dash-mobile-bar">
        <Icon name="menu" size="sm" />
        <img
          className="dash-brand-logo"
          src="/brand/logo-white.png"
          alt=""
          width={97}
          height={24}
        />
        <span className="dash-avatar">CC</span>
      </div>

      <div className="dash-body">
        {/* Sidebar */}
        <aside className="dash-sidebar">
          <div className="dash-sidebar-brand">
            <img
              className="dash-brand-logo"
              src="/brand/logo-white.png"
              alt=""
              width={113}
              height={28}
            />
          </div>

          <div className="dash-nav-section">
            <span className="dash-nav-label">General</span>
            <div className="dash-nav-item active">
              <Icon name="layout-dashboard" size="sm" />
              <span>Dashboard</span>
            </div>
            <div className="dash-nav-item">
              <Icon name="receipt" size="sm" />
              <span>Invoices</span>
            </div>
            <div className="dash-nav-item">
              <Icon name="shopping-cart" size="sm" />
              <span>Bills</span>
            </div>
            <div className="dash-nav-item">
              <Icon name="landmark" size="sm" />
              <span>Banking</span>
            </div>
            <div className="dash-nav-item">
              <Icon name="truck" size="sm" />
              <span>Stock & Waybills</span>
            </div>
          </div>

          {!compact && (
            <div className="dash-nav-section">
              <span className="dash-nav-label">Ethical & Reports</span>
              <div className="dash-nav-item">
                <Icon name="moon" size="sm" />
                <span>Zakah & Funds</span>
              </div>
              <div className="dash-nav-item">
                <Icon name="trending-up" size="sm" />
                <span>Reports & P&L</span>
              </div>
              <div className="dash-nav-item">
                <Icon name="settings" size="sm" />
                <span>Settings</span>
              </div>
            </div>
          )}

          <div className="dash-sidebar-footer">
            <div className="dash-user-chip">
              <span className="dash-avatar">CC</span>
              <div className="dash-user-info">
                <span className="dash-user-name">Chika Catalogue</span>
                <span className="dash-user-role">Demo Traders Ltd</span>
              </div>
            </div>
          </div>
        </aside>

        {/* Main Content Area */}
        <main className="dash-main">
          {/* Top Bar */}
          <div className="dash-topbar">
            <div className="dash-company-pill">
              <Icon name="building-2" size="sm" />
              <span>Demo Traders Ltd</span>
            </div>
            <div className="dash-topbar-right">
              <div className="dash-date-badge">13 Nov 2026</div>
              <div className="dash-bell">
                <Icon name="bell" size="sm" />
                <span className="dash-bell-dot" />
              </div>
            </div>
          </div>

          {/* Page Head */}
          <div className="dash-head">
            <div>
              <h4 className="dash-welcome">Welcome, Chika</h4>
              <p className="dash-sub">Good morning. Here is where Demo Traders Ltd stands today.</p>
            </div>
            <button type="button" className="dash-btn-primary">
              <Icon name="plus" size="sm" />
              <span>New invoice</span>
            </button>
          </div>

          {/* 4 Stats Grid */}
          <div className="dash-stats-grid">
            <div className="dash-stat-card">
              <div className="dash-stat-top">
                <span className="dash-stat-lbl">Owed to you</span>
                <span className="dash-chip gold">Receivables</span>
              </div>
              <div className="dash-stat-val">₦1,420,000.00</div>
              <span className="dash-stat-hint">Open customer invoices</span>
            </div>

            <div className="dash-stat-card">
              <div className="dash-stat-top">
                <span className="dash-stat-lbl">Cash and bank</span>
                <Icon name="wallet" size="sm" className="dash-stat-icon" />
              </div>
              <div className="dash-stat-val">₦5,840,500.00</div>
              <span className="dash-stat-hint">All cash & bank accounts</span>
            </div>

            <div className="dash-stat-card">
              <div className="dash-stat-top">
                <span className="dash-stat-lbl">Profit this month</span>
                <Icon name="trending-up" size="sm" className="dash-stat-icon green" />
              </div>
              <div className="dash-stat-val">₦890,000.00</div>
              <span className="dash-stat-hint">1 to 13 Nov 2026</span>
            </div>

            <div className="dash-stat-card danger">
              <div className="dash-stat-top">
                <span className="dash-stat-lbl">Overdue invoices</span>
                <span className="dash-chip red">2 late</span>
              </div>
              <div className="dash-stat-val danger-text">2</div>
              <span className="dash-stat-hint">Past their due date</span>
            </div>
          </div>

          {/* Receivables Ageing Bar */}
          <div className="dash-card ageing-preview">
            <div className="dash-card-header">
              <span className="dash-card-title">Who owes you, and how late</span>
              <span className="dash-card-link">
                Full report <Icon name="chevron-right" size="sm" />
              </span>
            </div>
            <div className="dash-ageing-bar">
              <span
                className="bar-seg b-current"
                style={{ flex: 67 }}
                title="Not yet due: ₦950,000"
              />
              <span className="bar-seg b-30" style={{ flex: 23 }} title="1 to 30 days: ₦320,000" />
              <span className="bar-seg b-60" style={{ flex: 10 }} title="31 to 60 days: ₦150,000" />
            </div>
            <div className="dash-ageing-legend">
              <div className="legend-item">
                <span className="dot b-current" />
                <span>Not yet due</span>
                <strong>₦950,000.00</strong>
              </div>
              <div className="legend-item">
                <span className="dot b-30" />
                <span>1-30 days late</span>
                <strong>₦320,000.00</strong>
              </div>
              <div className="legend-item">
                <span className="dot b-60" />
                <span>31-60 days late</span>
                <strong>₦150,000.00</strong>
              </div>
            </div>
          </div>

          {/* Recent Invoices Table */}
          <div className="dash-card">
            <div className="dash-card-header">
              <span className="dash-card-title">Recent invoices</span>
              <span className="dash-card-link">
                View all invoices <Icon name="chevron-right" size="sm" />
              </span>
            </div>
            <div className="dash-table-wrap">
              <table className="dash-table">
                <thead>
                  <tr>
                    <th>Number</th>
                    <th>Customer</th>
                    <th>Due</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right' }}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="doc-num">INV-0084</td>
                    <td className="doc-customer">
                      Al-Madina Supermarket
                      {/* Number and due date move under the customer when the table narrows. */}
                      <span className="dash-row-meta">INV-0084 · 18 Nov 2026</span>
                    </td>
                    <td>18 Nov 2026</td>
                    <td className="doc-status">
                      <span className="status-badge paid">Paid</span>
                    </td>
                    <td className="doc-amount">
                      ₦420,000.00
                      <span className="status-badge paid dash-row-status">Paid</span>
                    </td>
                  </tr>
                  <tr>
                    <td className="doc-num">INV-0083</td>
                    <td className="doc-customer">
                      Kano Agro Ventures
                      {/* Number and due date move under the customer when the table narrows. */}
                      <span className="dash-row-meta">INV-0083 · 10 Nov 2026</span>
                    </td>
                    <td className="text-danger">10 Nov 2026</td>
                    <td className="doc-status">
                      <span className="status-badge overdue">Overdue</span>
                    </td>
                    <td className="doc-amount">
                      ₦150,000.00
                      <span className="status-badge overdue dash-row-status">Overdue</span>
                    </td>
                  </tr>
                  <tr>
                    <td className="doc-num">INV-0082</td>
                    <td className="doc-customer">
                      Arewa Commerce Hub
                      {/* Number and due date move under the customer when the table narrows. */}
                      <span className="dash-row-meta">INV-0082 · 22 Nov 2026</span>
                    </td>
                    <td>22 Nov 2026</td>
                    <td className="doc-status">
                      <span className="status-badge awaiting">Awaiting payment</span>
                    </td>
                    <td className="doc-amount">
                      ₦850,000.00
                      <span className="status-badge awaiting dash-row-status">
                        Awaiting payment
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
