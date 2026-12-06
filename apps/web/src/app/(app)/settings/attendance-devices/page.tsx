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
  TextField,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm';
import { OneTimeSecret } from '@/components/one-time-secret';
import { api, API_URL } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

interface Device {
  id: string;
  name: string;
  protocol: 'zkteco' | 'push';
  serialNumber: string | null;
  tokenPrefix: string | null;
  isActive: boolean;
  lastSeenAt: string | null;
  lastPunchAt: string | null;
  unmatched: number;
  punchesToday: number;
}
interface Data {
  devices: Device[];
  unmatched: Array<{ pin: string; device: string; punches: number; lastAt: string | null }>;
}

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
/** A device that has been in touch in the last 15 minutes is connected. */
const connected = (d: Device) =>
  !!d.lastSeenAt && Date.now() - new Date(d.lastSeenAt).getTime() < 15 * 60_000;

/** Attendance clock-in devices (settings gap): register them, see they are connected, fix unmatched users. */
export default function AttendanceDevicesPage() {
  const toast = useToast();
  const { can } = useSession();
  const manage = can('org:settings:edit');
  const q = useApi<Data>('/hr/attendance-devices', undefined, { refetchMs: 60_000 });
  const act = useSubmit();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [protocol, setProtocol] = useState<'zkteco' | 'push'>('zkteco');
  const [serial, setSerial] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Device | null>(null);
  // where a ZKTeco device's Cloud Server setting points: the API's host, port and whether it uses HTTPS
  const server = (() => {
    try {
      const u = new URL(API_URL);
      const https = u.protocol === 'https:';
      return { host: u.hostname, port: u.port || (https ? '443' : '80'), https };
    } catch {
      return { host: API_URL, port: '443', https: true };
    }
  })();

  const add = (e: FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      const r = await api<{ token: string | null }>('/hr/attendance-devices', {
        method: 'POST',
        body: {
          name: name.trim(),
          protocol,
          ...(protocol === 'zkteco' ? { serialNumber: serial.trim() } : {}),
        },
      });
      setAdding(false);
      setName('');
      setSerial('');
      if (r.token) setToken(r.token);
      else toast('Device added. Point it at Barakah Suite as shown below.', 'success');
      await q.refetch();
    });
  };

  const d = q.data;
  return (
    <>
      <PageHead
        title="Attendance devices"
        sub="Connect biometric or card readers so clock-ins arrive in HR on their own. Each punch is matched to an employee by the user ID on the device, which must be their staff number."
        actions={
          manage ? (
            <Button onClick={() => setAdding(true)}>
              <Icon name="plus" size="sm" />
              Add device
            </Button>
          ) : undefined
        }
      />
      {act.message && !adding && !removing && <Alert tone="danger">{act.message}</Alert>}

      <Card>
        {q.isPending ? (
          <Skeleton lines={4} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : !d?.devices.length ? (
          <EmptyState icon="fingerprint" title="No devices yet">
            Add the clock-in device at your entrance. Until then, staff can clock in from the HR
            page, or you can import attendance from a spreadsheet.
          </EmptyState>
        ) : (
          <ul className="endpoint-list">
            {d.devices.map((v) => (
              <li key={v.id} className="endpoint-row">
                <span className="list-icon" aria-hidden="true">
                  <Icon name="fingerprint" />
                </span>
                <div className="endpoint-main">
                  <b>{v.name}</b>{' '}
                  {!v.isActive ? (
                    <Badge tone="neutral">Off</Badge>
                  ) : connected(v) ? (
                    <Badge tone="success">Connected</Badge>
                  ) : (
                    <Badge tone="warning">
                      {v.lastSeenAt ? 'Not in touch' : 'Waiting for device'}
                    </Badge>
                  )}{' '}
                  {v.unmatched > 0 && <Badge tone="danger">{v.unmatched} unmatched</Badge>}
                  <div className="muted small">
                    {v.protocol === 'zkteco'
                      ? `ZKTeco or compatible · serial ${v.serialNumber}`
                      : `Push API · token ${v.tokenPrefix}…`}
                  </div>
                  <div className="muted small">
                    {v.lastSeenAt ? `Last in touch ${when(v.lastSeenAt)}` : 'Not in touch yet'}
                    {v.lastPunchAt ? ` · last punch ${when(v.lastPunchAt)}` : ''}
                    {` · ${v.punchesToday} punches in the last 24 hours`}
                  </div>
                </div>
                {manage && (
                  <div className="actions">
                    <Button
                      small
                      variant="ghost"
                      onClick={() =>
                        void act.run(async () => {
                          await api(`/hr/attendance-devices/${v.id}`, {
                            method: 'PATCH',
                            body: { isActive: !v.isActive },
                          });
                          await q.refetch();
                        })
                      }
                    >
                      {v.isActive ? 'Switch off' : 'Switch on'}
                    </Button>
                    {v.protocol === 'push' && (
                      <Button
                        small
                        variant="ghost"
                        onClick={() =>
                          void act.run(async () => {
                            const r = await api<{ token: string }>(
                              `/hr/attendance-devices/${v.id}/token`,
                              { method: 'POST', body: {} },
                            );
                            setToken(r.token);
                            await q.refetch();
                          })
                        }
                      >
                        New token
                      </Button>
                    )}
                    <Button small variant="ghost" onClick={() => setRemoving(v)}>
                      <Icon name="trash-2" size="sm" />
                      Remove
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {d && d.unmatched.length > 0 && (
        <Card>
          <div className="card-head">
            <h2>Punches nobody matched</h2>
            {can('hr:attendance:create') && (
              <Button
                small
                variant="secondary"
                loading={act.pending}
                onClick={() =>
                  void act.run(async () => {
                    const r = await api<{ matched: number }>('/hr/attendance-devices/rematch', {
                      method: 'POST',
                      body: {},
                    });
                    toast(
                      r.matched
                        ? `${r.matched} punch${r.matched === 1 ? '' : 'es'} matched`
                        : 'Still no employee with these staff numbers',
                      r.matched ? 'success' : 'info',
                    );
                    await q.refetch();
                  })
                }
              >
                <Icon name="refresh-cw" size="sm" />
                Match again
              </Button>
            )}
          </div>
          <p className="muted small">
            These user IDs are on a device but no employee has them as a staff number. Give the
            employee that staff number in <Link href="/hr">HR</Link>, then match again. Nothing a
            device sent is lost.
          </p>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Unmatched user IDs">
            <table className="table compact">
              <caption className="visually-hidden">User IDs no employee matches</caption>
              <thead>
                <tr>
                  <th>User ID on device</th>
                  <th>Device</th>
                  <th className="num">Punches</th>
                  <th>Last</th>
                </tr>
              </thead>
              <tbody>
                {d.unmatched.map((u) => (
                  <tr key={`${u.device}-${u.pin}`}>
                    <td>
                      <code>{u.pin}</code>
                    </td>
                    <td>{u.device}</td>
                    <td className="num">{u.punches}</td>
                    <td>{when(u.lastAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card title="How to connect a device">
        <div className="api-doc small">
          <p>
            <b>ZKTeco and compatible devices</b> (most biometric readers sold in Nigeria): on the
            device open <b>Comm.</b> then <b>Cloud Server Setting</b>, set the server address to{' '}
            <code>{server.host}</code>, port <code>{server.port}</code>, and turn HTTPS{' '}
            {server.https ? 'on' : 'off'}. Add the device here with the serial number from its{' '}
            <b>System Info</b> screen.
          </p>
          <p>
            <b>Any other device or software</b>: add it as a push API device and send punches to{' '}
            <code>POST {API_URL}/devices/attendance/punches</code> with the header{' '}
            <code>Authorization: Bearer dvc_…</code> and a body such as{' '}
            <code>{'{ "punches": [{ "userId": "EMP-7", "time": "2026-12-06 08:05:00" }] }'}</code>.
            Times without a zone are read as Lagos time.
          </p>
          <p>
            Enrol each person on the device with their <b>staff number</b> as the user ID. The first
            punch of the day is the clock-in and the last is the clock-out. A day HR entered by hand
            is never changed by a device.
          </p>
        </div>
      </Card>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add an attendance device">
        <form onSubmit={add} className="stack">
          {act.message && <Alert tone="danger">{act.message}</Alert>}
          <TextField
            label="Name"
            placeholder="For example, Main entrance"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            required
          />
          <SelectField
            label="Type"
            value={protocol}
            onChange={(e) => setProtocol(e.target.value as 'zkteco' | 'push')}
          >
            <option value="zkteco">ZKTeco or compatible (cloud server, ADMS)</option>
            <option value="push">Other device or software (push API)</option>
          </SelectField>
          {protocol === 'zkteco' && (
            <TextField
              label="Serial number"
              value={serial}
              onChange={(e) => setSerial(e.target.value)}
              hint="On the device: System Info, then Device Info."
              required
            />
          )}
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={act.pending}
              disabled={!name.trim() || (protocol === 'zkteco' && !serial.trim())}
            >
              Add device
            </Button>
          </div>
        </form>
      </Modal>

      <OneTimeSecret title="Device token" value={token} onClose={() => setToken(null)}>
        The device or its software sends this with every batch of punches.
      </OneTimeSecret>

      <ConfirmDialog
        open={removing !== null}
        title={`Remove "${removing?.name ?? ''}"?`}
        confirmLabel="Remove device"
        pending={act.pending}
        error={act.message}
        onClose={() => setRemoving(null)}
        onConfirm={() =>
          void act.run(async () => {
            await api(`/hr/attendance-devices/${removing!.id}`, { method: 'DELETE' });
            toast('Device removed', 'success');
            setRemoving(null);
            await q.refetch();
          })
        }
      >
        It stops being accepted at once, and the punches it sent are removed with it. Attendance
        days already worked out from them stay as they are.
      </ConfirmDialog>
    </>
  );
}
