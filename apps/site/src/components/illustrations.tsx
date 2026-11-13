/**
 * Original flat illustrations in the brand's green and gold, matching the artwork on the home page. They are inline SVG
 * (no network request, crisp at any size) and purely decorative, so each is hidden from assistive technology.
 */
import type { ReactNode } from 'react';

const G9 = '#17402b';
const G8 = '#185637';
const G7 = '#1f6b45';
const G5 = '#4a8a68';
const G3 = '#9fc2ad';
const G1 = '#e3f3ea';
const Y5 = '#d5b523';
const Y3 = '#ecd36a';
const Y1 = '#fbf3cf';
const PAPER = '#ffffff';

function Frame({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <svg
      className="illo"
      viewBox="0 0 400 320"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <ellipse cx="200" cy="270" rx="150" ry="22" fill={G1} />
      {children}
    </svg>
  );
}

function Coin({ x, y, r = 16 }: { x: number; y: number; r?: number }) {
  return (
    <g>
      <ellipse cx={x} cy={y + 5} rx={r} ry={r * 0.45} fill={Y5} />
      <ellipse cx={x} cy={y} rx={r} ry={r * 0.45} fill={Y3} stroke={Y5} strokeWidth="2" />
      <ellipse
        cx={x}
        cy={y}
        rx={r * 0.55}
        ry={r * 0.22}
        fill="none"
        stroke={Y5}
        strokeWidth="1.5"
      />
    </g>
  );
}

function Sparkle({ x, y, s = 1, fill = Y5 }: { x: number; y: number; s?: number; fill?: string }) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${s})`}
      d="M0-10 2.5-2.5 10 0 2.5 2.5 0 10-2.5 2.5-10 0-2.5-2.5Z"
      fill={fill}
    />
  );
}

/** Accounting: a ledger book with a rising chart, invoice and coins. */
export function AccountingArt() {
  return (
    <Frame>
      <rect x="92" y="150" width="216" height="110" rx="10" fill={G9} />
      <rect x="100" y="142" width="96" height="110" rx="6" fill={PAPER} stroke={G3} />
      <rect x="204" y="142" width="96" height="110" rx="6" fill={PAPER} stroke={G3} />
      {[160, 176, 192, 208, 224].map((y) => (
        <g key={y}>
          <line x1="110" y1={y} x2="186" y2={y} stroke={G1} strokeWidth="2" />
          <line x1="214" y1={y} x2="290" y2={y} stroke={G1} strokeWidth="2" />
        </g>
      ))}
      <rect x="114" y="196" width="14" height="40" rx="2" fill={G7} />
      <rect x="134" y="180" width="14" height="56" rx="2" fill={Y5} />
      <rect x="154" y="166" width="14" height="70" rx="2" fill={G7} />
      <rect x="174" y="150" width="14" height="86" rx="2" fill={Y5} />
      <polyline
        points="214,226 240,200 258,210 288,168"
        fill="none"
        stroke={G8}
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="m280 166 11 0-3 11Z" fill={G8} />
      <circle cx="240" cy="200" r="5" fill={Y5} />
      <circle cx="258" cy="210" r="5" fill={Y5} />
      <rect
        x="40"
        y="198"
        width="70"
        height="56"
        rx="5"
        fill={PAPER}
        stroke={G3}
        transform="rotate(-8 75 226)"
      />
      <rect x="50" y="210" width="34" height="5" rx="2" fill={G7} transform="rotate(-8 75 226)" />
      <rect x="50" y="222" width="48" height="4" rx="2" fill={G1} transform="rotate(-8 75 226)" />
      <rect x="50" y="232" width="40" height="4" rx="2" fill={G1} transform="rotate(-8 75 226)" />
      <Coin x={336} y={236} />
      <Coin x={336} y={224} />
      <Coin x={316} y={252} r={14} />
      <Sparkle x={332} y={120} s={1.1} />
      <Sparkle x={64} y={130} s={0.8} fill={G5} />
    </Frame>
  );
}

/** Cash and bank: a bank building, a statement and matched ticks. */
export function BankingArt() {
  return (
    <Frame>
      <polygon points="200,70 300,120 100,120" fill={G8} />
      <rect x="100" y="120" width="200" height="12" fill={G9} />
      {[120, 160, 200, 240, 276].map((x) => (
        <rect
          key={x}
          x={x}
          y="136"
          width="16"
          height="84"
          rx="3"
          fill={PAPER}
          stroke={G3}
          strokeWidth="2"
        />
      ))}
      <rect x="88" y="220" width="224" height="16" rx="3" fill={G9} />
      <rect x="76" y="236" width="248" height="14" rx="3" fill={G8} />
      <circle cx="200" cy="106" r="9" fill={Y5} />
      <path
        d="m196 106 3 3 6-6"
        fill="none"
        stroke={G9}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <g transform="translate(300 150) rotate(8)">
        <rect width="74" height="92" rx="6" fill={PAPER} stroke={G3} strokeWidth="2" />
        {[16, 32, 48, 64].map((y) => (
          <g key={y}>
            <rect x="8" y={y} width="30" height="5" rx="2" fill={G1} />
            <path
              d={`m50 ${y + 3} 4 4 8-8`}
              fill="none"
              stroke={G7}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        ))}
      </g>
      <Coin x={62} y={238} r={15} />
      <Sparkle x={52} y={110} s={0.9} />
    </Frame>
  );
}

/** Stock and delivery: a delivery truck with parcels. */
export function StockArt() {
  return (
    <Frame>
      <rect x="60" y="120" width="170" height="110" rx="8" fill={G7} />
      <rect x="60" y="120" width="170" height="16" rx="8" fill={G8} />
      <path d="M230 150h50l32 40v40h-82Z" fill={Y5} />
      <path d="M244 160h30l20 28h-50Z" fill={G1} />
      <rect x="60" y="222" width="252" height="12" rx="3" fill={G9} />
      <rect x="86" y="148" width="42" height="36" rx="3" fill={Y1} stroke={Y5} strokeWidth="2" />
      <line x1="107" y1="148" x2="107" y2="184" stroke={Y5} strokeWidth="2" />
      <rect x="138" y="156" width="42" height="28" rx="3" fill={G1} stroke={G3} strokeWidth="2" />
      <line x1="138" y1="170" x2="180" y2="170" stroke={G3} strokeWidth="2" />
      <rect
        x="100"
        y="188"
        width="56"
        height="28"
        rx="3"
        fill={PAPER}
        stroke={G3}
        strokeWidth="2"
      />
      <path d="M112 202h32" stroke={G5} strokeWidth="3" strokeLinecap="round" />
      <circle cx="110" cy="240" r="18" fill={G9} />
      <circle cx="110" cy="240" r="7" fill={G3} />
      <circle cx="270" cy="240" r="18" fill={G9} />
      <circle cx="270" cy="240" r="7" fill={G3} />
      <g stroke={G3} strokeWidth="4" strokeLinecap="round">
        <line x1="20" y1="150" x2="46" y2="150" />
        <line x1="10" y1="170" x2="40" y2="170" />
        <line x1="24" y1="190" x2="46" y2="190" />
      </g>
      <Sparkle x={332} y={110} s={1} />
    </Frame>
  );
}

/** Staff and payroll: three people around a payslip. */
export function PeopleArt() {
  const Person = ({ x, y, shirt, skin }: { x: number; y: number; shirt: string; skin: string }) => (
    <g transform={`translate(${x} ${y})`}>
      <path d="M-34 70c0-30 14-46 34-46s34 16 34 46Z" fill={shirt} />
      <circle cx="0" cy="0" r="20" fill={skin} />
      <path d="M-20-4c2-18 38-18 40 0-10-8-30-8-40 0Z" fill={G9} />
    </g>
  );
  return (
    <Frame>
      <Person x={110} y={150} shirt={G7} skin="#8a5a3c" />
      <Person x={290} y={150} shirt={Y5} skin="#b57a54" />
      <Person x={200} y={130} shirt={G9} skin="#6b4429" />
      <rect
        x="150"
        y="196"
        width="100"
        height="62"
        rx="6"
        fill={PAPER}
        stroke={G3}
        strokeWidth="2"
      />
      <rect x="162" y="208" width="44" height="6" rx="3" fill={G7} />
      <rect x="162" y="222" width="76" height="4" rx="2" fill={G1} />
      <rect x="162" y="232" width="60" height="4" rx="2" fill={G1} />
      <circle cx="226" cy="244" r="6" fill={Y5} />
      <Sparkle x={60} y={90} s={0.9} />
      <Sparkle x={344} y={96} s={1.1} fill={G5} />
    </Frame>
  );
}

/** Customers and projects: two parties and a handshake over a project timeline. */
export function CustomersArt() {
  return (
    <Frame>
      <rect
        x="70"
        y="70"
        width="260"
        height="120"
        rx="10"
        fill={PAPER}
        stroke={G3}
        strokeWidth="2"
      />
      <rect x="70" y="70" width="260" height="22" rx="10" fill={G8} />
      <rect x="70" y="82" width="260" height="10" fill={G8} />
      <rect x="86" y="108" width="90" height="12" rx="6" fill={G7} />
      <rect x="130" y="128" width="120" height="12" rx="6" fill={Y5} />
      <rect x="196" y="148" width="100" height="12" rx="6" fill={G5} />
      <rect x="86" y="168" width="60" height="12" rx="6" fill={G3} />
      <circle cx="140" cy="226" r="26" fill={G7} />
      <circle cx="260" cy="226" r="26" fill={Y5} />
      <path
        d="M118 226h24l12 10M282 226h-24l-12 10m-20-22 14 14 14-14"
        fill="none"
        stroke={PAPER}
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Sparkle x={340} y={60} s={1} />
      <Sparkle x={50} y={210} s={0.8} fill={G5} />
    </Frame>
  );
}

/** Zakah and ethical finance: a crescent over a coin stack and a hand. */
export function IslamicArt() {
  return (
    <Frame>
      <circle cx="200" cy="120" r="64" fill={Y1} />
      <path d="M222 78a46 46 0 1 0 0 84 38 38 0 1 1 0-84Z" fill={G7} />
      <Sparkle x={236} y={104} s={1.4} />
      <Coin x={120} y={236} r={20} />
      <Coin x={120} y={224} r={20} />
      <Coin x={120} y={212} r={20} />
      <Coin x={280} y={236} r={20} />
      <Coin x={280} y={224} r={20} />
      <rect x="170" y="196" width="60" height="60" rx="30" fill={G8} />
      <path
        d="m186 226 10 10 20-20"
        fill="none"
        stroke={Y3}
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Frame>
  );
}

/** Control and trust: a shield with a lock and an audit trail. */
export function ControlArt() {
  return (
    <Frame>
      <path d="M200 52 290 84v62c0 56-38 90-90 108-52-18-90-52-90-108V84Z" fill={G8} />
      <path d="M200 66 276 92v54c0 46-31 76-76 92-45-16-76-46-76-92V92Z" fill={G7} />
      <rect x="168" y="146" width="64" height="54" rx="8" fill={Y5} />
      <path d="M180 146v-14a20 20 0 0 1 40 0v14" fill="none" stroke={Y5} strokeWidth="9" />
      <circle cx="200" cy="170" r="7" fill={G9} />
      <rect x="197" y="172" width="6" height="14" rx="3" fill={G9} />
      <g transform="translate(300 160)">
        <rect width="72" height="84" rx="6" fill={PAPER} stroke={G3} strokeWidth="2" />
        {[14, 30, 46, 62].map((y) => (
          <g key={y}>
            <circle cx="14" cy={y + 3} r="4" fill={G7} />
            <rect x="24" y={y} width="38" height="6" rx="3" fill={G1} />
          </g>
        ))}
      </g>
      <Sparkle x={70} y={80} s={1} />
    </Frame>
  );
}

/** Contact: an envelope and a speech bubble. */
export function ContactArt() {
  return (
    <Frame>
      <rect
        x="80"
        y="120"
        width="190"
        height="124"
        rx="10"
        fill={PAPER}
        stroke={G3}
        strokeWidth="2"
      />
      <path
        d="m84 126 91 66 91-66"
        fill="none"
        stroke={G7}
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M84 238l62-62M266 238l-62-62" stroke={G3} strokeWidth="3" strokeLinecap="round" />
      <path
        d="M232 70h110a14 14 0 0 1 14 14v52a14 14 0 0 1-14 14h-58l-26 22v-22h-26a14 14 0 0 1-14-14V84a14 14 0 0 1 14-14Z"
        fill={G8}
      />
      <circle cx="262" cy="110" r="6" fill={Y3} />
      <circle cx="288" cy="110" r="6" fill={Y3} />
      <circle cx="314" cy="110" r="6" fill={Y3} />
      <Sparkle x={60} y={90} s={1} />
      <Sparkle x={350} y={220} s={0.9} fill={G5} />
    </Frame>
  );
}

/** Pricing: a stack of plan cards rising in steps, with coins. */
export function PricingArt() {
  return (
    <Frame>
      <rect x="64" y="170" width="76" height="90" rx="8" fill={G3} />
      <rect x="162" y="130" width="76" height="130" rx="8" fill={G7} />
      <rect x="260" y="84" width="76" height="176" rx="8" fill={G9} />
      {[64, 162, 260].map((x, i) => (
        <g key={x}>
          <rect
            x={x + 14}
            y={[188, 148, 102][i]}
            width="30"
            height="6"
            rx="3"
            fill={PAPER}
            opacity="0.9"
          />
          <rect
            x={x + 14}
            y={[202, 162, 116][i]}
            width="46"
            height="4"
            rx="2"
            fill={PAPER}
            opacity="0.5"
          />
          <rect
            x={x + 14}
            y={[212, 172, 126][i]}
            width="38"
            height="4"
            rx="2"
            fill={PAPER}
            opacity="0.5"
          />
        </g>
      ))}
      <circle cx="298" cy="62" r="18" fill={Y5} />
      <path
        d="m298 52 3.5 7 7.5 1-5.5 5.2 1.4 7.5-6.9-3.7-6.9 3.7 1.4-7.5-5.5-5.2 7.5-1Z"
        fill={Y1}
      />
      <Coin x={60} y={140} r={14} />
      <Coin x={360} y={240} r={14} />
      <Sparkle x={200} y={90} s={1} />
    </Frame>
  );
}

/** Not found: a ledger page with a magnifier and a question mark. */
export function NotFoundArt() {
  return (
    <Frame>
      <rect
        x="110"
        y="60"
        width="160"
        height="196"
        rx="8"
        fill={PAPER}
        stroke={G3}
        strokeWidth="2"
      />
      {[90, 112, 134, 156].map((y) => (
        <line
          key={y}
          x1="128"
          y1={y}
          x2="252"
          y2={y}
          stroke={G1}
          strokeWidth="3"
          strokeLinecap="round"
        />
      ))}
      <circle cx="238" cy="196" r="42" fill={Y1} stroke={G8} strokeWidth="8" />
      <line
        x1="268"
        y1="228"
        x2="312"
        y2="264"
        stroke={G8}
        strokeWidth="12"
        strokeLinecap="round"
      />
      <path
        d="M224 184a14 14 0 1 1 20 12c-6 3-6 6-6 12"
        fill="none"
        stroke={G7}
        strokeWidth="6"
        strokeLinecap="round"
      />
      <circle cx="238" cy="222" r="4" fill={G7} />
      <Sparkle x={90} y={80} s={1} />
      <Sparkle x={330} y={90} s={0.8} fill={G5} />
    </Frame>
  );
}
