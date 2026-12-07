import React, { useRef, useState } from 'react';
import {
  APILoadingStatus,
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useApiLoadingStatus,
} from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Mail,
  MapPin,
  Phone,
} from 'lucide-react';
import { FaqAccordion, FaqEntry } from '../components/FaqAccordion';
import { useSiteData } from '../context/SiteDataContext';
import { ContactEnquiryPayload } from '../types/school';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
const CAMPUS_COORDINATES = { lat: 7.168, lng: 3.32 };

function CampusMapPreviewInner() {
  const loadingStatus = useApiLoadingStatus();

  if (loadingStatus === APILoadingStatus.FAILED || loadingStatus === APILoadingStatus.AUTH_FAILURE) {
    return (
      <iframe
        title="D'Light College Soyoye, Abeokuta, Ogun State Location Map"
        src="https://www.openstreetmap.org/export/embed.html?bbox=3.2950%2C7.1450%2C3.3500%2C7.1900&layer=mapnik&marker=7.1680%2C3.3200"
        className="w-full h-full border-0"
        loading="lazy"
      />
    );
  }

  return (
    <GoogleMap
      defaultCenter={CAMPUS_COORDINATES}
      defaultZoom={16}
      mapId="DEMO_MAP_ID"
      gestureHandling="cooperative"
      streetViewControl={false}
      fullscreenControl={true}
      mapTypeControl={true}
      internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
      style={{ width: '100%', height: '100%' }}
    >
      <AdvancedMarker
        position={CAMPUS_COORDINATES}
        title="D'Light College Campus — Soyoye, Abeokuta, Ogun State"
      >
        <Pin
          background="#0F213E"
          borderColor="#B58D3D"
          glyphColor="#FAF7F0"
          scale={1.2}
        />
      </AdvancedMarker>
    </GoogleMap>
  );
}

const CONTACT_FAQS: FaqEntry[] = [
  {
    question: 'How do I book an in-person tour of the Soyoye, Abeokuta campus?',
    answer:
      'Use the contact form on this page and select "Campus Tour" as your enquiry type, or call our Front Office directly. Guided parent tours run Tuesday to Friday mornings and selected Saturday mornings.',
  },
  {
    question: 'What are your school hours for Junior and Senior Secondary?',
    answer:
      'Morning arrival opens at 7:15 AM and classes begin promptly at 8:00 AM. Junior and Senior Secondary regular classes dismiss at 3:15 PM, with optional supervised study period until 4:15 PM.',
  },
  {
    question: 'Which Abeokuta areas are covered by the school bus service?',
    answer:
      'Our vetted, GPS-monitored school buses cover Soyoye, Lafenwa, Ita-Oshin, Oke-Mosan, Panseke, Ibara, and surrounding Abeokuta neighbourhoods in Ogun State.',
  },
];

const SOCIAL_LINKS = [
  { label: 'Instagram', handle: '@dlightcollegeabeokuta', href: 'https://instagram.com' },
  { label: 'LinkedIn', handle: "D'Light College Ogun State", href: 'https://linkedin.com' },
  { label: 'X (Twitter)', handle: '@dlightogun', href: 'https://x.com' },
  { label: 'YouTube', handle: "D'Light College Channel", href: 'https://youtube.com' },
];

export function ContactPage() {
  const { siteData } = useSiteData();
  const { schoolInfo } = siteData;

  const [form, setForm] = useState<ContactEnquiryPayload>({
    fullName: '',
    email: '',
    phone: '',
    enquiryType: 'General',
    subject: '',
    message: '',
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle');
  const [feedback, setFeedback] = useState<string | null>(null);
  const submitLockRef = useRef(false);

  function validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    if (form.fullName.trim().length < 2) errors.fullName = 'Please enter your full name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      errors.email = 'Enter a valid email address.';
    }
    if (!/^[+\d\s()-]{7,20}$/.test(form.phone.trim())) {
      errors.phone = 'Enter a valid phone number.';
    }
    if (form.subject.trim().length < 3) errors.subject = 'Enter a short subject line.';
    if (form.message.trim().length < 10) {
      errors.message = 'Please enter a message of at least 10 characters.';
    }
    return errors;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitLockRef.current || status === 'submitting') return;
    const errs = validate();
    setFieldErrors(errs);
    setFeedback(null);

    if (Object.keys(errs).length > 0) {
      setStatus('error');
      setFeedback('Please check the highlighted fields and try again.');
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setStatus('error');
      setFeedback(
        'Sending an enquiry requires an internet connection. Your message was not sent or saved offline.'
      );
      return;
    }

    submitLockRef.current = true;
    setStatus('submitting');
    try {
      const response = await fetch('/api/enquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await response.json();

      if (!response.ok) {
        if (data.fieldErrors) setFieldErrors(data.fieldErrors);
        throw new Error(data.error || 'Could not send enquiry.');
      }

      setStatus('success');
      setFeedback(data.message || 'Thank you. Your message has been sent.');
      setForm({
        fullName: '',
        email: '',
        phone: '',
        enquiryType: 'General',
        subject: '',
        message: '',
      });
      setFieldErrors({});
    } catch (err: unknown) {
      setStatus('error');
      setFeedback(
        typeof navigator !== 'undefined' && !navigator.onLine
          ? 'You are offline. Reconnect to send your enquiry.'
          : err instanceof Error
            ? err.message
            : 'Submission failed. Please try again.'
      );
    } finally {
      submitLockRef.current = false;
    }
  }

  return (
    <div>
      {/* Header */}
      <section className="bg-[#0F213E] text-[#FAF7F0] py-16 sm:py-24 border-b border-[#1D355C]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl space-y-4">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#D6B46B]">
            Contact &amp; Campus Visits
          </p>
          <h1 className="font-serif text-4xl sm:text-5xl font-semibold text-[#FAF7F0]">
            Connect with D'Light College
          </h1>
          <p className="text-base sm:text-lg text-[#CBD5E1] leading-relaxed">
            Our Front Office and Admissions teams are delighted to assist parents, prospective
            families, and community partners in Abeokuta and across Ogun State.
          </p>
        </div>
      </section>

      {/* Contact Details + Contact Form */}
      <section className="py-16 sm:py-24 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12">
          {/* Left: Details & Office Hours */}
          <div className="lg:col-span-5 space-y-8">
            <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 sm:p-8 space-y-6">
              <h2 className="font-serif text-2xl font-semibold text-[#0F213E]">
                Campus Address &amp; Direct Lines
              </h2>

              <div className="space-y-4 text-sm text-[#334155]">
                <div className="flex items-start gap-3">
                  <MapPin className="w-5 h-5 text-[#8A651D] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-[#0F213E]">Campus Location</p>
                    <p className="text-[#475569]">
                      {schoolInfo.address}, {schoolInfo.city}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <Phone className="w-5 h-5 text-[#8A651D] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-[#0F213E]">Telephone</p>
                    <p className="text-[#475569] tabular-nums">
                      Admissions:{' '}
                      <a
                        href={`tel:${schoolInfo.phone.replace(/\s+/g, '')}`}
                        className="hover:text-[#0F213E] underline underline-offset-2"
                      >
                        {schoolInfo.phone}
                      </a>
                    </p>
                    <p className="text-[#475569] tabular-nums">
                      Front Desk:{' '}
                      <a
                        href={`tel:${schoolInfo.secondaryPhone.replace(/\s+/g, '')}`}
                        className="hover:text-[#0F213E] underline underline-offset-2"
                      >
                        {schoolInfo.secondaryPhone}
                      </a>
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <Mail className="w-5 h-5 text-[#8A651D] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-[#0F213E]">Email</p>
                    <p className="text-[#475569] break-all">
                      <a
                        href={`mailto:${schoolInfo.admissionsEmail}`}
                        className="hover:text-[#0F213E] underline underline-offset-2"
                      >
                        {schoolInfo.admissionsEmail}
                      </a>
                    </p>
                    <p className="text-[#475569] break-all">
                      <a
                        href={`mailto:${schoolInfo.generalEmail}`}
                        className="hover:text-[#0F213E] underline underline-offset-2"
                      >
                        {schoolInfo.generalEmail}
                      </a>
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 pt-2 border-t border-[#E4DFD5]">
                  <Clock className="w-5 h-5 text-[#8A651D] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-[#0F213E]">Office Hours</p>
                    <p className="text-[#475569]">{schoolInfo.officeHoursWeekday}</p>
                    <p className="text-[#475569]">{schoolInfo.officeHoursWeekend}</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Social Media Channels */}
            <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 sm:p-8 space-y-4">
              <h3 className="font-serif text-xl font-semibold text-[#0F213E]">
                Official School Channels
              </h3>
              <ul className="divide-y divide-[#E4DFD5] text-sm">
                {SOCIAL_LINKS.map((item) => (
                  <li key={item.label} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="font-medium text-[#0F213E]">{item.label}</p>
                      <p className="text-xs text-[#64748B]">{item.handle}</p>
                    </div>
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A651D] hover:text-[#0F213E]"
                    >
                      <span>Visit</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Right: Contact Form */}
          <div className="lg:col-span-7">
            <form
              onSubmit={handleSubmit}
              noValidate
              className="bg-white border border-[#E4DFD5] rounded-lg p-6 sm:p-10 space-y-6"
            >
              <div className="space-y-1.5 border-b border-[#E4DFD5] pb-4">
                <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#0F213E]">
                  Send Us a Message
                </h2>
                <p className="text-sm text-[#475569]">
                  Whether you are inquiring about admissions, scheduling a tour, or contacting our
                  administration, we respond within one school day.
                </p>
              </div>

              {status === 'success' && feedback && (
                <div
                  role="status"
                  className="flex items-start gap-3 p-4 rounded-md bg-[#F0FDF4] border border-[#BBF7D0] text-[#166534] text-sm"
                >
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                  <span>{feedback}</span>
                </div>
              )}

              {status === 'error' && feedback && (
                <div
                  role="alert"
                  className="flex items-start gap-3 p-4 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-sm"
                >
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                  <span>{feedback}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label
                    htmlFor="contact-name"
                    className="block text-sm font-medium text-[#0F213E] mb-1.5"
                  >
                    Full Name <span className="text-[#991B1B]">*</span>
                  </label>
                  <input
                    id="contact-name"
                    type="text"
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                    placeholder="e.g. Dr. Olusegun Balogun"
                  />
                  {fieldErrors.fullName && (
                    <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.fullName}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="contact-email"
                    className="block text-sm font-medium text-[#0F213E] mb-1.5"
                  >
                    Email Address <span className="text-[#991B1B]">*</span>
                  </label>
                  <input
                    id="contact-email"
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                    placeholder="name@example.com"
                  />
                  {fieldErrors.email && (
                    <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.email}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label
                    htmlFor="contact-phone"
                    className="block text-sm font-medium text-[#0F213E] mb-1.5"
                  >
                    Phone Number <span className="text-[#991B1B]">*</span>
                  </label>
                  <input
                    id="contact-phone"
                    type="tel"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                    placeholder="+234 809 000 0000"
                  />
                  {fieldErrors.phone && (
                    <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.phone}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="contact-type"
                    className="block text-sm font-medium text-[#0F213E] mb-1.5"
                  >
                    Enquiry Category <span className="text-[#991B1B]">*</span>
                  </label>
                  <select
                    id="contact-type"
                    value={form.enquiryType}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        enquiryType: e.target.value as ContactEnquiryPayload['enquiryType'],
                      })
                    }
                    className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md bg-white focus:outline-none focus:border-[#0F213E]"
                  >
                    <option value="General">General Enquiry</option>
                    <option value="Admissions">Admissions</option>
                    <option value="Campus Tour">Book a Campus Tour</option>
                    <option value="Academics">Academics &amp; Curriculum</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="contact-subject"
                  className="block text-sm font-medium text-[#0F213E] mb-1.5"
                >
                  Subject <span className="text-[#991B1B]">*</span>
                </label>
                <input
                  id="contact-subject"
                  type="text"
                  value={form.subject}
                  onChange={(e) => setForm({ ...form, subject: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                  placeholder="e.g. JSS 1 Admission Tour Request"
                />
                {fieldErrors.subject && (
                  <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.subject}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="contact-message"
                  className="block text-sm font-medium text-[#0F213E] mb-1.5"
                >
                  Message <span className="text-[#991B1B]">*</span>
                </label>
                <textarea
                  id="contact-message"
                  rows={5}
                  value={form.message}
                  onChange={(e) => setForm({ ...form, message: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                  placeholder="Share how our team can help you..."
                />
                {fieldErrors.message && (
                  <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.message}</p>
                )}
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={status === 'submitting'}
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] px-7 py-3 text-sm font-semibold text-[#FAF7F0] bg-[#0F213E] hover:bg-[#19335D] disabled:opacity-60 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
                >
                  {status === 'submitting' && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                  <span>{status === 'submitting' ? 'Sending Message...' : 'Send Message'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      </section>

      {/* Embedded Map & Directions */}
      <section className="py-16 sm:py-20 bg-[#F3EFE6]/60 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
                Campus Map
              </p>
              <h2 className="font-serif text-3xl font-semibold text-[#0F213E]">
                Finding Us in Soyoye, Abeokuta
              </h2>
            </div>

            <a
              href="https://www.google.com/maps/dir/?api=1&destination=7.1680,3.3200"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#FAF7F0] bg-[#0F213E] hover:bg-[#19335D] rounded-md transition-colors whitespace-nowrap w-fit"
            >
              <span>Get Directions</span>
              <ExternalLink className="w-4 h-4" />
            </a>
          </div>

          <div className="bg-white border border-[#E4DFD5] rounded-lg overflow-hidden">
            <div className="h-[360px] sm:h-[420px] w-full bg-[#E8E2D5] relative">
              {MAPS_API_KEY ? (
                <APIProvider apiKey={MAPS_API_KEY} language="en" region="NG">
                  <CampusMapPreviewInner />
                </APIProvider>
              ) : (
                <iframe
                  title="D'Light College Soyoye, Abeokuta, Ogun State Location Map"
                  src="https://www.openstreetmap.org/export/embed.html?bbox=3.2950%2C7.1450%2C3.3500%2C7.1900&layer=mapnik&marker=7.1680%2C3.3200"
                  className="w-full h-full border-0"
                  loading="lazy"
                />
              )}
            </div>
            <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-sm text-[#475569] border-t border-[#E4DFD5]">
              <span>
                <strong className="text-[#0F213E]">{schoolInfo.schoolName}</strong> ·{' '}
                {schoolInfo.address}, {schoolInfo.city}
              </span>
              <span className="font-mono text-xs text-[#64748B] tabular-nums">
                7.1680° N, 3.3200° E
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Contact FAQ Accordion */}
      <section className="py-16 sm:py-24">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
              Quick Answers
            </p>
            <h2 className="font-serif text-3xl font-semibold text-[#0F213E]">
              Frequently Asked Questions
            </h2>
          </div>
          <FaqAccordion items={CONTACT_FAQS} />
        </div>
      </section>
    </div>
  );
}
