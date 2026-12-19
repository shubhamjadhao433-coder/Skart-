import { FormEvent, useState } from 'react';
import { CheckCircle2, Mail, MapPin, Phone } from 'lucide-react';
import { Breadcrumb } from '../components/Breadcrumb';
import { validateEmail } from '../utils/commerce';

export function AboutPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'About Us' }]} />
      <article className="rounded-2xl border border-gray-200 bg-white p-6 sm:p-10">
        <h1 className="font-heading text-3xl font-bold text-[#111827]">About SKART</h1>
        <p className="mt-2 text-base font-medium text-[#7C3AED]">Shop Anything, Anywhere</p>

        <div className="mt-6 space-y-4 text-sm leading-relaxed text-gray-700">
          <p>
            SKART is a multi-category online storefront built around a simple promise: shopping
            across everyday categories should feel clear, honest, and effortless. From wireless
            audio and daily footwear to botanical skincare, kitchen tools, toys, and carry goods,
            every product listing keeps pricing, delivery timelines, and Cash on Delivery
            eligibility upfront.
          </p>
          <p>
            Unlike cluttered marketplaces, SKART separates customer-facing catalog details from
            internal fulfilment partner configurations. That clean architecture allows us to
            support both domestic warehouses and future global sourcing partners seamlessly without
            ever promising payment or shipping options that a specific item cannot fulfil.
          </p>
          <p>
            This release represents Phase 1 of the SKART customer storefront. Checkout, account
            registration, wishlist, and order tracking operate using browser-local demo storage and
            do not process live financial transactions.
          </p>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-6 border-t border-gray-200 pt-8 sm:grid-cols-3">
          <div>
            <h2 className="font-heading text-2xl font-bold text-[#111827]">7</h2>
            <p className="text-xs text-gray-600">Curated product categories</p>
          </div>
          <div>
            <h2 className="font-heading text-2xl font-bold text-[#111827]">₹999</h2>
            <p className="text-xs text-gray-600">Free standard delivery threshold</p>
          </div>
          <div>
            <h2 className="font-heading text-2xl font-bold text-[#111827]">100%</h2>
            <p className="text-xs text-gray-600">Transparent per-item COD rules</p>
          </div>
        </div>
      </article>
    </div>
  );
}

export function ContactPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError('Please enter your name.');
      return;
    }
    if (!validateEmail(email)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (message.trim().length < 10) {
      setError('Please write a brief message (at least 10 characters).');
      return;
    }
    setError('');
    setSubmitted(true);
    setName('');
    setEmail('');
    setSubject('');
    setMessage('');
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'Contact Us' }]} />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="rounded-2xl border border-gray-200 bg-white p-6 sm:p-8 lg:col-span-5">
          <h1 className="font-heading text-3xl font-bold text-[#111827]">Contact Us</h1>
          <p className="mt-2 text-sm text-gray-600">
            Have a question about sizing, shipping timelines, or demo orders? Send a note below.
          </p>

          <dl className="mt-8 space-y-5 text-sm">
            <div className="flex items-start gap-3">
              <Mail className="mt-0.5 h-5 w-5 shrink-0 text-[#7C3AED]" aria-hidden="true" />
              <div>
                <dt className="font-semibold text-[#111827]">Email</dt>
                <dd className="text-gray-600">support@skart-demo.example</dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Phone className="mt-0.5 h-5 w-5 shrink-0 text-[#7C3AED]" aria-hidden="true" />
              <div>
                <dt className="font-semibold text-[#111827]">Support Hours</dt>
                <dd className="text-gray-600">Monday – Saturday, 9:30 AM – 6:30 PM IST</dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-[#7C3AED]" aria-hidden="true" />
              <div>
                <dt className="font-semibold text-[#111827]">Registered Office</dt>
                <dd className="text-gray-600">Lower Parel, Mumbai, Maharashtra 400013</dd>
              </div>
            </div>
          </dl>
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-6 sm:p-8 lg:col-span-7">
          <h2 className="font-heading text-xl font-bold text-[#111827]">Send a Message</h2>

          {submitted && (
            <div className="mt-4 flex items-start gap-2 rounded-lg bg-emerald-50 p-3.5 text-sm text-emerald-800">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <span>
                Thanks for reaching out. This Phase 1 demo form validates and confirms locally — no
                external email was dispatched.
              </span>
            </div>
          )}

          {error && (
            <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              {error}
            </p>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="cnt-name" className="block text-sm font-medium text-[#111827]">
                  Name
                </label>
                <input
                  id="cnt-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="cnt-email" className="block text-sm font-medium text-[#111827]">
                  Email
                </label>
                <input
                  id="cnt-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
                />
              </div>
            </div>
            <div>
              <label htmlFor="cnt-subject" className="block text-sm font-medium text-[#111827]">
                Subject
              </label>
              <input
                id="cnt-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Order inquiry, sizing, or feedback"
                className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="cnt-message" className="block text-sm font-medium text-[#111827]">
                Message
              </label>
              <textarea
                id="cnt-message"
                rows={5}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-sm focus:border-[#7C3AED] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg bg-[#7C3AED] px-6 py-3 text-sm font-semibold text-white hover:bg-[#6D28D9]"
            >
              Submit Inquiry
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

interface PolicySection {
  heading: string;
  body: string;
}

function PolicyLayout({
  title,
  updated,
  intro,
  sections,
}: {
  title: string;
  updated: string;
  intro: string;
  sections: PolicySection[];
}) {
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <Breadcrumb items={[{ label: 'Home', href: '/' }, { label: title }]} />
      <article className="rounded-2xl border border-gray-200 bg-white p-6 sm:p-10">
        <h1 className="font-heading text-3xl font-bold text-[#111827]">{title}</h1>
        <p className="mt-1 text-xs text-gray-500">Last updated: {updated}</p>
        <p className="mt-5 text-sm leading-relaxed text-gray-700">{intro}</p>

        <div className="mt-8 space-y-6">
          {sections.map((s) => (
            <section key={s.heading}>
              <h2 className="font-heading text-lg font-semibold text-[#111827]">{s.heading}</h2>
              <p className="mt-2 text-sm leading-relaxed text-gray-700">{s.body}</p>
            </section>
          ))}
        </div>
      </article>
    </div>
  );
}

export function PrivacyPolicyPage() {
  return (
    <PolicyLayout
      title="Privacy Policy"
      updated="December 2026"
      intro="This Phase 1 SKART storefront is a client-side demonstration. We respect your privacy and want you to know exactly how data behaves in this preview."
      sections={[
        {
          heading: '1. Local Browser Storage Only',
          body: 'Shopping cart items, wishlist selections, recently viewed items, demo account profiles, newsletter entries, and demo order receipts are stored strictly inside your own browser using localStorage.',
        },
        {
          heading: '2. No External Payment or Credential Capture',
          body: 'No credit card numbers, UPI PINs, bank credentials, or supplier API keys are collected, transmitted, or persisted by this storefront.',
        },
        {
          heading: '3. Future Production Privacy Controls',
          body: 'Before accepting live customer orders in subsequent phases, SKART will publish complete data processing disclosures, cookie preferences, and account deletion tools backed by secure server infrastructure.',
        },
      ]}
    />
  );
}

export function TermsPage() {
  return (
    <PolicyLayout
      title="Terms & Conditions"
      updated="December 2026"
      intro="By browsing the SKART Phase 1 Customer Frontend, you acknowledge that all catalog products, prices, inventory figures, and checkout flows operate in demo mode."
      sections={[
        {
          heading: '1. Demo Storefront Scope',
          body: 'No binding sales contract is formed when submitting the checkout form in this preview. Order references generated with the SKT- prefix are local demonstration records.',
        },
        {
          heading: '2. Pricing & Availability',
          body: 'Displayed prices are in Indian Rupees (INR) inclusive of illustrative taxes. Delivery fees are calculated separately and displayed clearly in both Cart and Checkout summaries.',
        },
        {
          heading: '3. Cash on Delivery Conditions',
          body: 'COD is presented only when enabled by both the individual product and its assigned fulfilment partner. Orders containing any prepaid-only item require UPI selection.',
        },
      ]}
    />
  );
}

export function ReturnRefundPolicyPage() {
  return (
    <PolicyLayout
      title="Return & Refund Policy"
      updated="December 2026"
      intro="Every SKART product page clearly lists its partner-specific return window (typically 7 to 14 days from delivery) before you add the item to your cart."
      sections={[
        {
          heading: '1. Return Eligibility',
          body: 'Unused items returned in original packaging with intact tags and accessories are eligible for return or size exchange within the stated return window.',
        },
        {
          heading: '2. Hygiene & Non-Returnable Exceptions',
          body: 'Opened skincare, personal grooming tools, and damaged custom items may not qualify for change-of-mind returns unless received defective or incorrect.',
        },
        {
          heading: '3. Refund Processing',
          body: 'In live production releases, approved UPI refunds settle back to the original source account within 5–7 business days after hub inspection. No real refunds apply to Phase 1 demo orders.',
        },
      ]}
    />
  );
}

export function ShippingPolicyPage() {
  return (
    <PolicyLayout
      title="Shipping Policy"
      updated="December 2026"
      intro="Shipping timelines and charges depend on the fulfilment partner assigned to each item and your selected delivery city."
      sections={[
        {
          heading: '1. Delivery Charges',
          body: 'Orders with a subtotal of ₹999 or above qualify for free standard delivery. Orders under ₹999 carry a flat ₹79 standard delivery fee (higher partner fees are displayed transparently prior to checkout).',
        },
        {
          heading: '2. Domestic vs. Cross-Border Dispatch',
          body: 'Domestic partner warehouses typically deliver within 2–6 business days. Cross-border partner items require 7–12 business days and are fulfilled exclusively on prepaid UPI orders.',
        },
        {
          heading: '3. Order Tracking',
          body: 'Use the Track Order page with your SKT- order ID to inspect timeline events. Automated carrier tracking links will be enabled once fulfilment webhooks are connected in Phase 2.',
        },
      ]}
    />
  );
}
