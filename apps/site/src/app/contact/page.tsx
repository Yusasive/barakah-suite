import type { Metadata } from 'next';
import { EnquiryForm } from './enquiry-form';

export const metadata: Metadata = {
  title: 'Contact and demo',
  description: 'Ask for a demo of Barakah Suite or send us a question.',
};

export default function Contact() {
  return (
    <section className="section">
      <div className="wrap">
        <h1 style={{ fontSize: 'var(--text-3xl)', margin: '0 0 var(--s-2)' }}>Contact and demo</h1>
        <div className="contact-grid">
          <div>
            <p className="lead">Tell us a little about your business and we will reply by email.</p>
            <EnquiryForm />
          </div>
          <aside className="tile" aria-labelledby="what-next">
            <h2 id="what-next" style={{ marginTop: 0, fontSize: 'var(--text-lg)' }}>
              What happens next
            </h2>
            <p>
              Someone from our team reads every message and replies to the email you give. Your
              details are used only to answer you.
            </p>
          </aside>
        </div>
      </div>
    </section>
  );
}
