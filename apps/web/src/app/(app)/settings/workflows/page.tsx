'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface WorkflowSetting {
  docType: string;
  label: string;
  steps: 1 | 2;
  threshold: string | null;
  approverRoleId: string | null;
  separationOfDuties: boolean;
  enabled: boolean | null;
}

interface RoleRow {
  id: string;
  name: string;
  key: string;
}

export default function WorkflowSettingsPage() {
  const toast = useToast();
  const [settings, setSettings] = useState<WorkflowSetting[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        steps: 1 | 2;
        threshold: string;
        approverRoleId: string;
        separationOfDuties: boolean;
        enabled: boolean;
      }
    >
  >({});

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const [wfRes, rolesRes] = await Promise.all([
        api<{ settings: WorkflowSetting[] }>('/workflow/settings'),
        api<{ roles: RoleRow[] } | RoleRow[]>('/org/roles').catch(() => []),
      ]);
      const roleList = Array.isArray(rolesRes) ? rolesRes : (rolesRes.roles ?? []);
      setSettings(wfRes.settings);
      setRoles(roleList);
      const nextDrafts: typeof drafts = {};
      for (const s of wfRes.settings) {
        nextDrafts[s.docType] = {
          steps: s.steps,
          threshold: s.threshold ?? '',
          approverRoleId: s.approverRoleId ?? '',
          separationOfDuties: s.separationOfDuties,
          enabled: s.enabled ?? true,
        };
      }
      setDrafts(nextDrafts);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(s: WorkflowSetting) {
    const d = drafts[s.docType];
    if (!d) return;
    setSaving(s.docType);
    try {
      const payload: Record<string, unknown> = {
        steps: d.steps,
        threshold: d.threshold.trim() ? d.threshold.trim() : null,
        approverRoleId: d.approverRoleId || null,
        separationOfDuties: d.separationOfDuties,
      };
      if (s.enabled !== null) payload.enabled = d.enabled;
      await api(`/workflow/settings/${s.docType}`, { method: 'PUT', body: payload });
      toast(`Saved ${s.label} workflow settings`, 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setSaving(null);
    }
  }

  return (
    <>
      <PageHead
        title="Approval Workflows"
        sub="Configure single or two-step approval rules, amount thresholds (in kobo), approver roles, and maker-checker separation."
      />

      {error && <Alert tone="danger">{error}</Alert>}
      {loading && <Skeleton lines={6} />}

      {!loading && (
        <div style={{ display: 'grid', gap: 14 }}>
          {settings.map((s) => {
            const d = drafts[s.docType];
            if (!d) return null;
            return (
              <Card key={s.docType} title={s.label}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
                  <span className="small muted">
                    Document key: <code>{s.docType}</code>
                  </span>
                  <Badge tone={s.enabled === false ? 'neutral' : 'success'}>
                    {s.enabled === null ? 'Always required' : d.enabled ? 'Enabled' : 'Bypassed'}
                  </Badge>
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                    gap: 12,
                    alignItems: 'end',
                  }}
                >
                  <SelectField
                    label="Approval steps"
                    value={String(d.steps)}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [s.docType]: { ...d, steps: Number(e.target.value) === 2 ? 2 : 1 },
                      }))
                    }
                  >
                    <option value="1">1-step approval</option>
                    <option value="2">2-step dual approval</option>
                  </SelectField>
                  <TextField
                    label="Two-step threshold (kobo)"
                    placeholder="Leave blank for none"
                    value={d.threshold}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [s.docType]: { ...d, threshold: e.target.value },
                      }))
                    }
                  />
                  <SelectField
                    label="Required approver role"
                    value={d.approverRoleId}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [s.docType]: { ...d, approverRoleId: e.target.value },
                      }))
                    }
                  >
                    <option value="">Any permitted approver</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </SelectField>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={d.separationOfDuties}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [s.docType]: { ...d, separationOfDuties: e.target.checked },
                        }))
                      }
                    />
                    Enforce maker-checker separation
                  </label>
                  {s.enabled !== null && (
                    <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={d.enabled}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [s.docType]: { ...d, enabled: e.target.checked },
                          }))
                        }
                      />
                      Require approval before issue
                    </label>
                  )}
                  <div>
                    <Button loading={saving === s.docType} onClick={() => void save(s)}>
                      Save rule
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
