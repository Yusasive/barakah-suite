'use client';
import { useParams } from 'next/navigation';
import { AppraisalView } from '@/components/appraisal-view';

export default function AppraisalPage() {
  const { id } = useParams<{ id: string }>();
  return <AppraisalView id={id} />;
}
