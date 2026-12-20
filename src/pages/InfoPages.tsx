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
            Every SKART order is tied to verified catalogue stock, delivery serviceability checks,
            and transparent payment rules before dispatch.
          </p>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-6 border-t border-gray-200 pt-8 sm:grid-cols-3">
          <div>
            <h2 className="font-heading text-2xl font-bold text-[#111827]">7</h2>
            <p className="text-xs text-gray-600">Curated product categories</p>
          </div>
          <div>
            <h2 className="font-heading text-2xl font-bold text-[#111827]">Verified</h2>
            <p className="text-xs text-gray-600">Shipping &amp; fulfilment confirmed per item</p>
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
            Have a question about sizing, shipping timelines, or your SKART order? Send a note below.
          </p>

          <dl className="mt-8 space-y-5 text-sm">
            <div className="flex items-start gap-3">
              <Mail className="mt-0.5 h-5 w-5 shrink-0 text-[#7C3AED]" aria-hidden="true" />
              <div>
                <dt className="font-semibold text-[#111827]">Email</dt>
                <dd className="text-gray-600">support@skart.in</dd>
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
                Thanks for reaching out. Your inquiry has been received and our support team will respond during support hours.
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
      intro="SKART respects your privacy and handles your account, delivery address, and order data securely."
      sections={[
        {
          heading: '1. Account & Order Information',
          body: 'Profile details, delivery addresses, saved carts, wishlists, and order records are stored securely in your SKART account powered by Firebase Authentication and Cloud Firestore.',
        },
        {
          heading: '2. Payment & Credential Security',
          body: 'SKART never stores UPI PINs, card CVVs, or banking passwords. Supplier credentials and private pricing data remain isolated on protected server infrastructure.',
        },
        {
          heading: '3. Data Controls',
          body: 'You can update your profile and default shipping PIN code anytime from your Account page or contact support@skart.in for account assistance.',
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
      intro="By browsing and placing order requests on SKART, you agree to the transparent pricing, shipping, and verification terms below."
      sections={[
        {
          heading: '1. Order Verification & Fulfilment',
          body: 'All submitted orders undergo price, stock, and delivery serviceability verification prior to supplier dispatch.',
        },
        {
          heading: '2. Pricing & Availability',
          body: 'Displayed prices are in Indian Rupees (INR) inclusive of applicable taxes. Delivery fees are calculated transparently in both Cart and Checkout summaries.',
        },
        {
          heading: '3. Cash on Delivery Conditions',
          body: 'COD is presented only when supported by the product, assigned fulfilment partner, shipping method, and destination PIN code.',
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
          body: 'Approved UPI refunds settle back to the original source account within 5–7 business days after quality inspection at the fulfilment hub.',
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
          body: 'Shipping charges depend on the verified fulfilment partner, product weight, and destination PIN code. Free shipping is displayed only when explicitly verified for an item or shipping quote.',
        },
        {
          heading: '2. Domestic vs. Cross-Border Dispatch',
          body: 'Domestic warehouses typically deliver within 2–6 business days. Cross-border items require 7–12 business days and are fulfilled on prepaid UPI orders.',
        },
        {
          heading: '3. Order Tracking',
          body: 'Use the Track Order page with your SKT- order ID to follow verification and fulfilment status updates.',
        },
      ]}
    />
  );
}
