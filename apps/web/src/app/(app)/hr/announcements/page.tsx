'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm';
import { SearchBox } from '@/components/list-kit';
import { api } from '@/lib/api';
import type { Department, Employee } from '@/lib/hr-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';
import { useSubmit } from '@/lib/use-submit';

type Category = 'announcement' | 'memo' | 'policy' | 'event';
type Audience = 'all' | 'department' | 'employee';

interface Announcement {
  id: string;
  title: string;
  body: string;
  category: Category;
  audience: Audience;
  departmentId: string | null;
  departmentName: string | null;
  employeeId: string | null;
  employeeName: string | null;
  employeeStaffNo: string | null;
  pinned: boolean;
  authorId: string;
  authorName: string;
  createdAt: string;
  updatedAt: string;
}

const CATEGORIES: Array<{
  key: Category;
  label: string;
  tone: 'info' | 'warning' | 'success' | 'neutral';
}> = [
  { key: 'announcement', label: 'Announcement', tone: 'info' },
  { key: 'memo', label: 'Memo', tone: 'warning' },
  { key: 'policy', label: 'Policy update', tone: 'success' },
  { key: 'event', label: 'Event', tone: 'neutral' },
];

const CAT_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.key, c])) as Record<
  Category,
  (typeof CATEGORIES)[number]
>;

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Lagos',
  });

function audienceLabel(a: Announcement): string {
  if (a.audience === 'department') return `Department: ${a.departmentName ?? 'Unknown'}`;
  if (a.audience === 'employee')
    return `Individual: ${a.employeeName ?? 'Employee'}${a.employeeStaffNo ? ` (${a.employeeStaffNo})` : ''}`;
  return 'All staff';
}

export default function HrAnnouncementsPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const canPost = can('hr:employee:create');
  const canManage = can('hr:employee:edit');

  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [catFilter, setCatFilter] = useState<'' | Category>('');
  const [audFilter, setAudFilter] = useState<'' | Audience>('');

  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<Category>('memo');
  const [audience, setAudience] = useState<Audience>('all');
  const [departmentId, setDepartmentId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [body, setBody] = useState('');
  const [pinned, setPinned] = useState(false);
  const [deleting, setDeleting] = useState<Announcement | null>(null);

  const q = useApi<{ announcements: Announcement[] }>(
    '/hr/announcements',
    {
      search: term || undefined,
      category: catFilter || undefined,
      audience: audFilter || undefined,
    },
    { enabled: can('hr:employee:read') },
  );
  const deptsQ = useApi<{ departments: Department[] }>('/hr/departments', undefined, {
    enabled: open && can('hr:employee:read'),
  });
  const empsQ = useApi<{ employees: Employee[] }>(
    '/hr/employees',
    { status: 'active', limit: 200 },
    { enabled: open && can('hr:employee:read') },
  );

  if (!can('hr:employee:read')) {
    return (
      <Alert tone="warning">
        Announcements for you appear under <strong>My HR</strong>. Only HR staff can manage company
        announcements here.
      </Alert>
    );
  }

  const announcements = q.data?.announcements ?? [];
  const departments = deptsQ.data?.departments ?? [];
  const employees = empsQ.data?.employees ?? [];

  const post = (e: React.FormEvent) => {
    e.preventDefault();
    if (audience === 'department' && !departmentId) {
      s.fail('Choose a department for this announcement.');
      return;
    }
    if (audience === 'employee' && !employeeId) {
      s.fail('Choose an employee for this announcement.');
      return;
    }
    void s.run(async () => {
      const res = await api<{ notifiedCount: number }>('/hr/announcements', {
        method: 'POST',
        body: {
          title: title.trim(),
          body: body.trim(),
          category,
          audience,
          departmentId: audience === 'department' ? departmentId : null,
          employeeId: audience === 'employee' ? employeeId : null,
          pinned,
        },
      });
      toast(
        res.notifiedCount > 0
          ? `Announcement published and ${res.notifiedCount} staff notified`
          : 'Announcement published',
      );
      setOpen(false);
      setTitle('');
      setBody('');
      setAudience('all');
      setDepartmentId('');
      setEmployeeId('');
      setPinned(false);
      await qc.invalidateQueries();
    });
  };

  const togglePin = (a: Announcement) =>
    void s.run(async () => {
      await api(`/hr/announcements/${a.id}`, {
        method: 'PATCH',
        body: { pinned: !a.pinned },
      });
      toast(a.pinned ? 'Announcement unpinned' : 'Announcement pinned');
      await qc.invalidateQueries();
    });

  const confirmDelete = () => {
    if (!deleting) return;
    const target = deleting;
    setDeleting(null);
    void s.run(async () => {
      await api(`/hr/announcements/${target.id}`, { method: 'DELETE' });
      toast('Announcement deleted');
      await qc.invalidateQueries();
    });
  };

  return (
    <>
      <PageHead
        title="Announcements & memos"
        sub="Post company-wide, department, or individual notices. Targeted staff receive a notification and see it under My HR."
        actions={
          canPost && (
            <Button
              onClick={() => {
                s.clear();
                setOpen(true);
              }}
            >
              <Icon name="plus" size="sm" /> Post announcement
            </Button>
          )
        }
      />

      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <Card>
        <div className="toolbar">
          <SearchBox value={search} onChange={setSearch} placeholder="Search title or message..." />
          <SelectField
            label="Audience"
            value={audFilter}
            onChange={(e) => setAudFilter(e.target.value as '' | Audience)}
          >
            <option value="">All audiences</option>
            <option value="all">All staff</option>
            <option value="department">By department</option>
            <option value="employee">Individual</option>
          </SelectField>
          <SelectField
            label="Category"
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value as '' | Category)}
          >
            <option value="">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </SelectField>
        </div>

        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : announcements.length === 0 ? (
          <EmptyState icon="bell" title="No announcements yet">
            Post a memo, policy update, or notice to all staff, a specific department, or an
            individual employee.
          </EmptyState>
        ) : (
          <div style={{ display: 'grid', gap: 16 }}>
            {announcements.map((a) => {
              const meta = CAT_MAP[a.category] ?? CATEGORIES[0]!;
              return (
                <article key={a.id} className="card" style={{ boxShadow: 'none' }}>
                  <div className="card-head" style={{ marginBlockEnd: 0 }}>
                    <div>
                      <div
                        style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
                      >
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        <Badge tone="neutral">{audienceLabel(a)}</Badge>
                        {a.pinned && <Badge tone="warning">Pinned</Badge>}
                        <span className="muted small">
                          Posted by {a.authorName} · {fmtDate(a.createdAt)}
                        </span>
                      </div>
                      <h3 style={{ marginBlockStart: 8 }}>{a.title}</h3>
                    </div>
                    {canManage && (
                      <div className="actions">
                        <Button small variant="ghost" onClick={() => togglePin(a)}>
                          {a.pinned ? 'Unpin' : 'Pin'}
                        </Button>
                        <Button small variant="ghost" onClick={() => setDeleting(a)}>
                          Delete
                        </Button>
                      </div>
                    )}
                  </div>
                  <p className="prewrap">{a.body}</p>
                </article>
              );
            })}
          </div>
        )}
      </Card>

      <Modal
        open={open}
        onClose={() => {
          setOpen(false);
          s.clear();
        }}
        title="Post announcement or memo"
        error={s.message}
      >
        <form onSubmit={post}>
          <div className="form-grid">
            <div className="full">
              <TextField
                label="Title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Public holiday notice or department briefing"
                required
              />
            </div>
            <SelectField
              label="Category"
              value={category}
              onChange={(e) => setCategory(e.target.value as Category)}
            >
              {CATEGORIES.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Audience"
              value={audience}
              onChange={(e) => {
                const next = e.target.value as Audience;
                setAudience(next);
                if (next !== 'department') setDepartmentId('');
                if (next !== 'employee') setEmployeeId('');
              }}
            >
              <option value="all">All staff</option>
              <option value="department">Specific department</option>
              <option value="employee">Individual employee</option>
            </SelectField>
            {audience === 'department' && (
              <div className="full">
                <SelectField
                  label="Department"
                  value={departmentId}
                  onChange={(e) => setDepartmentId(e.target.value)}
                  required
                >
                  <option value="">Choose department…</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </SelectField>
              </div>
            )}
            {audience === 'employee' && (
              <div className="full">
                <SelectField
                  label="Employee"
                  value={employeeId}
                  onChange={(e) => setEmployeeId(e.target.value)}
                  required
                >
                  <option value="">Choose employee…</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.staffNo})
                    </option>
                  ))}
                </SelectField>
              </div>
            )}
            <div className="full">
              <label className="check">
                <input
                  type="checkbox"
                  checked={pinned}
                  onChange={(e) => setPinned(e.target.checked)}
                />
                Pin to top for recipients
              </label>
            </div>
            <div className="full">
              <TextAreaField
                label="Message"
                rows={6}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Write the memo or announcement details…"
                required
              />
            </div>
          </div>
          <div className="form-actions">
            <Button
              allowReadOnly
              type="button"
              variant="ghost"
              onClick={() => {
                setOpen(false);
                s.clear();
              }}
            >
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Publish &amp; notify
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `Delete "${deleting.title}"?` : 'Delete announcement?'}
        confirmLabel="Delete"
        danger
        pending={s.pending}
        onClose={() => setDeleting(null)}
        onConfirm={confirmDelete}
      >
        This announcement will be removed for all recipients and cannot be restored.
      </ConfirmDialog>
    </>
  );
}
