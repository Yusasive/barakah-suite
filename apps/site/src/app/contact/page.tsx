import { Icon } from '@barakah/ui';
import type { Metadata } from 'next';
import { ContactArt } from '@/components/illustrations';
import { PageHero } from '@/components/page-hero';
import { EnquiryForm } from './enquiry-form';

export const metadata: Metadata = {
  title: 'Contact and demo',
  description: 'Ask for a demo of Barakah Suite or send us a question.',
};

export default function Contact() {
  return (
    <>
      <PageHero
        kicker="Direct support and demo"
        title={
          <>
            Contact and demo: <em>talk to a real person</em>
          </>
        }
        lead="Ask for a walkthrough or send a question. A product specialist replies by email within 4 business hours."
        art={<ContactArt />}
      >
        <ul className="hero-chips">
          <li>
            <Icon name="clock" size="sm" />
            <span>Reply within 4 business hours</span>
          </li>
          <li>
            <Icon name="calendar" size="sm" />
            <span>Mon to Fri, 8am to 6pm WAT</span>
          </li>
          <li>
            <Icon name="lock" size="sm" />
            <span>Your details stay private</span>
          </li>
        </ul>
      </PageHero>
      <section className="section">
        <div className="wrap">
          <div className="contact-grid">
            <div>
              {/* Modernized prompt banner */}
              <div className="contact-prompt-banner">
                <div className="prompt-header">
                  <span className="prompt-icon-badge" aria-hidden="true">
                    <Icon name="sparkles" size="lg" />
                  </span>
                  <div>
                    <h2 className="prompt-title">Tell us a little about your business</h2>
                    <p className="prompt-subtitle">
                      Share your workflow or questions below. A product specialist will reply
                      directly by email within 4 business hours.
                    </p>
                  </div>
                </div>
              </div>

              <div className="contact-form-card">
                <EnquiryForm />
              </div>
            </div>

            <aside className="contact-aside-card" aria-labelledby="what-next">
              <div className="aside-badge">
                <Icon name="check-check" size="sm" />
                <span>What happens next</span>
              </div>
              <h2 id="what-next" className="aside-title">
                Our response process
              </h2>
              <p className="aside-intro">
                Someone from our team reads every message and replies to the email you give. Your
                details are used only to answer you.
              </p>

              <div className="contact-steps">
                <div className="contact-step-item">
                  <div className="contact-step-number" aria-hidden="true">
                    1
                  </div>
                  <div>
                    <h3 className="contact-step-heading">Personal Review</h3>
                    <p className="contact-step-text">
                      A dedicated specialist in Nigeria assesses your specific business operations.
                    </p>
                  </div>
                </div>

                <div className="contact-step-item">
                  <div className="contact-step-number" aria-hidden="true">
                    2
                  </div>
                  <div>
                    <h3 className="contact-step-heading">Tailored Response</h3>
                    <p className="contact-step-text">
                      We reply with clear answers, guided walkthroughs, or schedule a 1-on-1 demo.
                    </p>
                  </div>
                </div>

                <div className="contact-step-item">
                  <div className="contact-step-number" aria-hidden="true">
                    3
                  </div>
                  <div>
                    <h3 className="contact-step-heading">14 Days Free to Explore</h3>
                    <p className="contact-step-text">
                      Test every feature risk-free with your own workflows. No bank card required.
                    </p>
                  </div>
                </div>
              </div>

              <div className="contact-trust-card">
                <div className="contact-trust-header">
                  <Icon name="lock" size="sm" />
                  <span>Confidentiality Guarantee</span>
                </div>
                <p>
                  We respect your business confidentiality. Your details will never be shared or
                  sold to third parties.
                </p>
              </div>

              <div className="contact-channels">
                <div className="channel-item">
                  <span className="channel-label">Direct email:</span>
                  <span className="channel-val">support@barakahsuite.com</span>
                </div>
                <div className="channel-item">
                  <span className="channel-label">Headquarters:</span>
                  <span className="channel-val">Lagos, Nigeria</span>
                </div>
                <div className="channel-item">
                  <span className="channel-label">Working hours:</span>
                  <span className="channel-val">Mon – Fri: 8:00 AM – 6:00 PM WAT</span>
                </div>
              </div>
            </aside>
          </div>
        </div>
      </section>
    </>
  );
}
