/** the "Partner Hub" pill shown under the Barakah logo, in the sidebar and on the sign-in panel */
export function PartnerBadge() {
  return (
    <span
      style={{
        display: 'inline-block',
        fontSize: '0.625rem',
        fontWeight: 700,
        letterSpacing: '0.1em',
        lineHeight: 1.4,
        textTransform: 'uppercase',
        whiteSpace: 'nowrap',
        padding: '2px 8px',
        borderRadius: '999px',
        background: 'rgba(16, 185, 129, 0.2)',
        border: '1px solid rgba(16, 185, 129, 0.45)',
        color: '#6ee7b7',
      }}
    >
      Partner Hub
    </span>
  );
}
