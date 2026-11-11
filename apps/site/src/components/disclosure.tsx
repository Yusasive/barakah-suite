import { FINANCING_DISCLOSURE } from '@/lib/config';

/** Shown wherever funding is mentioned (PRD WEB-006). */
export function Disclosure() {
  return (
    <p className="disclosure" role="note">
      {FINANCING_DISCLOSURE}
    </p>
  );
}
