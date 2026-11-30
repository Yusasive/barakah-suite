'use client';
import {
  Alert,
  Button,
  formatNaira,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
} from '@barakah/ui';
import { useParams } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { API_URL } from '@/lib/api';
import { JOB_TYPES, type JobQuestion } from '@/lib/talent-types';

interface PublicJob {
  company: { name: string; state: string | null };
  title: string;
  department: string | null;
  description: string;
  requirements: string | null;
  employmentType: string;
  location: string | null;
  deadline: string | null;
  positions: number;
  salary: { min: string | null; max: string | null } | null;
  questions: JobQuestion[];
  open: boolean;
}
const MAX = 5 * 1024 * 1024;
const ACCEPT = '.pdf,.docx,.png,.jpg,.jpeg';
const QUALIFICATIONS = [
  'SSCE / WAEC / NECO',
  'OND / National Diploma',
  'NCE (Nigeria Certificate in Education)',
  'HND (Higher National Diploma)',
  "B.Sc / B.A / B.Eng / B.Tech (Bachelor's degree)",
  'PGD (Postgraduate Diploma)',
  "M.Sc / M.A / MBA (Master's degree)",
  'PhD / Doctorate',
  'Professional certification (ICAN, ACCA, CIPM, COREN, etc.)',
  'Vocational / Trade certificate',
  'Other',
];

/** Reads a chosen file as base64 (without the data: prefix). */
const asBase64 = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('The file could not be read'));
    r.readAsDataURL(f);
  });

async function call<T>(path: string, init: RequestInit & { key?: string } = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init.key ? { 'x-upload-key': init.key } : {}),
    },
  });
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok)
    throw new Error(body?.title ?? body?.detail ?? 'Something went wrong. Please try again.');
  return body as T;
}

/**
 * The page an applicant opens from a shared job link: the vacancy, and the application form. No account is needed. The form
 * is sent first, then the CV and documents one by one, then the application is submitted.
 */
export default function CareersPage() {
  const { token } = useParams<{ token: string }>();
  const [job, setJob] = useState<PublicJob | null>(null);
  const [missing, setMissing] = useState(false);
  const [f, setF] = useState({
    fullName: '',
    email: '',
    phone: '',
    address: '',
    education: '',
    experience: '',
    coverLetter: '',
  });
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [cv, setCv] = useState<File | null>(null);
  const [docs, setDocs] = useState<File[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [trap, setTrap] = useState('');

  useEffect(() => {
    call<PublicJob>(`/public/careers/${encodeURIComponent(token)}`).then(setJob, () =>
      setMissing(true),
    );
  }, [token]);

  if (missing)
    return (
      <main id="main" className="main careers">
        <Alert tone="warning">
          This job is not available. The link may be wrong, or the job may have been withdrawn.
        </Alert>
      </main>
    );
  if (!job)
    return (
      <main id="main" className="main careers">
        <Skeleton lines={8} />
      </main>
    );

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const tooBig = [cv, ...docs].find((x) => x && x.size > MAX);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setProblem(null);
    if (!cv) return setProblem('Please attach your CV.');
    if (tooBig) return setProblem(`${tooBig.name} is larger than 5 MB.`);
    try {
      setStep('Sending your details…');
      const started = await call<{ applicationId: string; uploadKey: string }>(
        `/public/careers/${encodeURIComponent(token)}/applications`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...Object.fromEntries(
              Object.entries(f)
                .map(([k, v]) => [k, v.trim()])
                .filter(([k, v]) => k !== 'coverLetter' || v),
            ),
            answers,
            ...(trap ? { website: trap } : {}),
          }),
        },
      );
      const files: Array<[File, 'cv' | 'supporting']> = [
        [cv, 'cv'],
        ...docs.map((d) => [d, 'supporting'] as [File, 'supporting']),
      ];
      for (const [file, kind] of files) {
        setStep(`Uploading ${file.name}…`);
        await call(
          `/public/careers/${encodeURIComponent(token)}/applications/${started.applicationId}/files`,
          {
            method: 'POST',
            key: started.uploadKey,
            body: JSON.stringify({ kind, name: file.name, dataBase64: await asBase64(file) }),
          },
        );
      }
      setStep('Submitting…');
      await call(
        `/public/careers/${encodeURIComponent(token)}/applications/${started.applicationId}/submit`,
        {
          method: 'POST',
          key: started.uploadKey,
        },
      );
      setDone(true);
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setStep(null);
    }
  };

  const salary =
    job.salary && (job.salary.min || job.salary.max)
      ? `${job.salary.min ? formatNaira(job.salary.min) : ''}${job.salary.min && job.salary.max ? ' – ' : ''}${job.salary.max ? formatNaira(job.salary.max) : ''} a month`
      : null;

  return (
    <main id="main" className="main careers">
      <header className="careers-head">
        <p className="muted">{job.company.name}</p>
        <h1>{job.title}</h1>
        <p className="careers-facts">
          {[
            job.department,
            JOB_TYPES[job.employmentType] ?? job.employmentType,
            job.location,
            salary,
            job.deadline ? `Apply by ${job.deadline}` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </header>

      <section className="card">
        <h2>About the role</h2>
        <p className="prewrap">{job.description}</p>
        {job.requirements && (
          <>
            <h3>Qualifications and requirements</h3>
            <p className="prewrap">{job.requirements}</p>
          </>
        )}
      </section>

      {done ? (
        <section className="card careers-done" role="status">
          <h2>Thank you, {f.fullName.split(' ')[0]}</h2>
          <p>
            Your application has been received. We have sent a confirmation to {f.email}.{' '}
            {job.company.name} will contact you if you are shortlisted.
          </p>
        </section>
      ) : !job.open ? (
        <Alert tone="info">Applications for this job have closed.</Alert>
      ) : (
        <form className="card" onSubmit={submit} noValidate={false}>
          <h2>Apply</h2>
          {problem && <Alert tone="danger">{problem}</Alert>}
          <div className="form-grid">
            <TextField
              label="Full name"
              value={f.fullName}
              onChange={set('fullName')}
              required
              autoComplete="name"
            />
            <TextField
              label="E-mail address"
              type="email"
              value={f.email}
              onChange={set('email')}
              required
              autoComplete="email"
            />
            <TextField
              label="Phone number"
              type="tel"
              value={f.phone}
              onChange={set('phone')}
              required
              autoComplete="tel"
            />
            <TextField
              label="Residential address"
              value={f.address}
              onChange={set('address')}
              required
              autoComplete="street-address"
            />
            <div className="full">
              <SelectField
                label="Highest qualification"
                value={f.education}
                onChange={set('education')}
                required
                hint="Select your highest qualification; full details can stay on your CV."
              >
                <option value="">Choose qualification…</option>
                {QUALIFICATIONS.map((q) => (
                  <option key={q} value={q}>
                    {q}
                  </option>
                ))}
              </SelectField>
            </div>
            <div className="full">
              <TextAreaField
                label="Work experience"
                rows={4}
                value={f.experience}
                onChange={set('experience')}
                required
                hint="Employers, roles and years."
              />
            </div>
            {job.questions.map((q) => (
              <div className="full" key={q.id}>
                {q.type === 'yes_no' ? (
                  <SelectField
                    label={q.label}
                    value={answers[q.id] ?? ''}
                    onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
                    required={q.required}
                  >
                    <option value="">Choose…</option>
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </SelectField>
                ) : q.type === 'long_text' ? (
                  <TextAreaField
                    label={q.label}
                    rows={3}
                    value={answers[q.id] ?? ''}
                    onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
                    required={q.required}
                  />
                ) : (
                  <TextField
                    label={q.label}
                    inputMode={q.type === 'number' ? 'decimal' : undefined}
                    value={answers[q.id] ?? ''}
                    onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
                    required={q.required}
                  />
                )}
              </div>
            ))}
            <div className="full">
              <TextAreaField
                label="Cover letter (optional)"
                rows={5}
                value={f.coverLetter}
                onChange={set('coverLetter')}
              />
            </div>
            <div className="field full">
              <label className="label" htmlFor="cv-file">
                CV / résumé (PDF or Word, up to 5 MB)
              </label>
              <input
                id="cv-file"
                type="file"
                accept={ACCEPT}
                required
                onChange={(e) => setCv(e.target.files?.[0] ?? null)}
              />
            </div>
            <div className="field full">
              <label className="label" htmlFor="docs-file">
                Supporting documents (optional, up to 4: certificates, ID, references)
              </label>
              <input
                id="docs-file"
                type="file"
                accept={ACCEPT}
                multiple
                onChange={(e) => setDocs(Array.from(e.target.files ?? []).slice(0, 4))}
              />
            </div>
            {/* left empty by people; filled in by bots */}
            <input
              className="visually-hidden"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              value={trap}
              onChange={(e) => setTrap(e.target.value)}
              name="website"
            />
          </div>
          {tooBig && (
            <Alert tone="warning">
              {tooBig.name} is larger than 5 MB. Please choose a smaller file.
            </Alert>
          )}
          <p className="muted small">
            Your details go only to {job.company.name}, to consider your application.
          </p>
          <div className="form-actions">
            <Button type="submit" loading={step !== null} disabled={Boolean(tooBig)}>
              {step ?? 'Submit application'}
            </Button>
          </div>
        </form>
      )}
      <footer className="muted small public-foot">
        <span className="public-brand">
          <span>Created with</span>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="brand-footer-logo brand-footer-logo-light"
            src="/brand/logo.png"
            alt="Barakah Suite"
            width={73}
            height={18}
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="brand-footer-logo brand-footer-logo-dark"
            src="/brand/logo-white.png"
            alt="Barakah Suite"
            width={73}
            height={18}
          />
          <span>· The Ethical Finance Engine for MSMEs</span>
        </span>
      </footer>
    </main>
  );
}
