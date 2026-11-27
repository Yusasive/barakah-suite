'use client';
import {
  Alert,
  Button,
  formatNaira,
  Icon,
  Modal,
  parseNairaToKobo,
  SelectField,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { lagosToday } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { type Job, type JobQuestion, JOB_TYPES } from '@/lib/talent-types';
import { useSubmit } from '@/lib/use-submit';

const naira = (k: string | null) => (k ? formatNaira(k, { symbol: false }) : '');

/** Creates or edits a vacancy: the details applicants read, and any extra questions for the application form. */
export function JobForm({ job, open, onClose }: { job?: Job; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const router = useRouter();
  const s = useSubmit();
  const depts = useApi<{ departments: Array<{ id: string; name: string; isActive: boolean }> }>(
    '/hr/departments',
    undefined,
    { enabled: open },
  );
  const [f, setF] = useState(() => ({
    title: job?.title ?? '',
    departmentId: job?.departmentId ?? '',
    employmentType: job?.employmentType ?? 'full_time',
    location: job?.location ?? '',
    deadline: job?.deadline ?? '',
    positions: String(job?.positions ?? 1),
    salaryMin: naira(job?.salaryMin ?? null),
    salaryMax: naira(job?.salaryMax ?? null),
    showSalary: job?.showSalary ?? false,
    description: job?.description ?? '',
    requirements: job?.requirements ?? '',
  }));
  const [questions, setQuestions] = useState<JobQuestion[]>(job?.questions ?? []);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const kobo = (v: string) => (v.trim() ? (parseNairaToKobo(v)?.toString() ?? null) : null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const body = {
        title: f.title.trim(),
        departmentId: f.departmentId || null,
        employmentType: f.employmentType,
        location: f.location.trim() || null,
        deadline: f.deadline || null,
        positions: Number(f.positions) || 1,
        salaryMin: kobo(f.salaryMin),
        salaryMax: kobo(f.salaryMax),
        showSalary: f.showSalary,
        description: f.description.trim(),
        requirements: f.requirements.trim() || null,
        questions: questions
          .filter((q) => q.label.trim())
          .map((q) => ({ ...q, label: q.label.trim() })),
      };
      const saved = job
        ? await api<Job>(`/hr/recruitment/jobs/${job.id}`, { method: 'PATCH', body })
        : await api<Job>('/hr/recruitment/jobs', { method: 'POST', body });
      await qc.invalidateQueries();
      toast(job ? 'Job saved' : 'Job created as a draft. Publish it to start taking applications.');
      onClose();
      if (!job) router.push(`/hr/recruitment/jobs/${saved.id}`);
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={job ? `Edit: ${job.title}` : 'New job opening'}
      wide
    >
      <form onSubmit={submit}>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <div className="form-grid">
          <div className="full">
            <TextField
              label="Job title"
              value={f.title}
              onChange={set('title')}
              required
              maxLength={160}
            />
          </div>
          <SelectField label="Department" value={f.departmentId} onChange={set('departmentId')}>
            <option value="">None</option>
            {(depts.data?.departments ?? [])
              .filter((d) => d.isActive)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </SelectField>
          <SelectField
            label="Employment type"
            value={f.employmentType}
            onChange={set('employmentType')}
          >
            {Object.entries(JOB_TYPES).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Location"
            value={f.location}
            onChange={set('location')}
            placeholder="e.g. Ikeja, Lagos (on site)"
          />
          <TextField
            label="Application deadline"
            type="date"
            min={lagosToday()}
            value={f.deadline}
            onChange={set('deadline')}
            hint="Blank: open until you close it."
          />
          <TextField
            label="Positions available"
            inputMode="numeric"
            value={f.positions}
            onChange={set('positions')}
            required
          />
          <TextField
            label="Salary from (₦, monthly)"
            inputMode="decimal"
            value={f.salaryMin}
            onChange={set('salaryMin')}
            hint="Optional."
          />
          <TextField
            label="Salary to (₦, monthly)"
            inputMode="decimal"
            value={f.salaryMax}
            onChange={set('salaryMax')}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={f.showSalary}
              onChange={(e) => setF((x) => ({ ...x, showSalary: e.target.checked }))}
            />
            Show the salary range to applicants
          </label>
          <div className="full">
            <TextAreaField
              label="Job description"
              rows={7}
              value={f.description}
              onChange={set('description')}
              required
              hint="What the person will do. Line breaks are kept."
            />
          </div>
          <div className="full">
            <TextAreaField
              label="Qualifications and requirements"
              rows={5}
              value={f.requirements}
              onChange={set('requirements')}
            />
          </div>
        </div>

        <h3>Extra questions for applicants</h3>
        <p className="muted small">
          Every application already asks for name, contact details, address, education, work
          experience, CV, an optional cover letter and supporting documents.
        </p>
        {questions.map((q, i) => (
          <div className="question-row" key={q.id}>
            <TextField
              label={`Question ${i + 1}`}
              value={q.label}
              onChange={(e) =>
                setQuestions((qs) =>
                  qs.map((x) => (x.id === q.id ? { ...x, label: e.target.value } : x)),
                )
              }
            />
            <SelectField
              label="Answer"
              value={q.type}
              onChange={(e) =>
                setQuestions((qs) =>
                  qs.map((x) =>
                    x.id === q.id ? { ...x, type: e.target.value as JobQuestion['type'] } : x,
                  ),
                )
              }
            >
              <option value="text">Short text</option>
              <option value="long_text">Paragraph</option>
              <option value="yes_no">Yes or no</option>
              <option value="number">Number</option>
            </SelectField>
            <label className="check">
              <input
                type="checkbox"
                checked={q.required}
                onChange={(e) =>
                  setQuestions((qs) =>
                    qs.map((x) => (x.id === q.id ? { ...x, required: e.target.checked } : x)),
                  )
                }
              />
              Required
            </label>
            <Button
              type="button"
              small
              variant="ghost"
              aria-label={`Remove question ${i + 1}`}
              onClick={() => setQuestions((qs) => qs.filter((x) => x.id !== q.id))}
            >
              <Icon name="trash-2" size="sm" />
            </Button>
          </div>
        ))}
        {questions.length < 20 && (
          <Button
            type="button"
            small
            variant="secondary"
            onClick={() =>
              setQuestions((qs) => [
                ...qs,
                {
                  id: `q-${Math.random().toString(36).slice(2, 10)}`,
                  label: '',
                  type: 'text',
                  required: false,
                },
              ])
            }
          >
            <Icon name="plus" size="sm" /> Add a question
          </Button>
        )}
        <div className="form-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending}>
            {job ? 'Save job' : 'Create job'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
