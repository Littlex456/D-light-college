import React, { useRef, useState } from 'react';
import { CheckCircle2, Download, AlertCircle, Loader2 } from 'lucide-react';
import { FaqAccordion, FaqEntry } from '../components/FaqAccordion';
import { OFFICIAL_SECTION_CLASSES } from '../lib/academic-helpers';
import { AcademicSection } from '../types/school';

const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno',
  'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT Abuja', 'Gombe',
  'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos',
  'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto',
  'Taraba', 'Yobe', 'Zamfara', 'Other / Non-Nigerian',
];

const ADMISSION_STEPS = [
  {
    step: '01',
    title: 'Submit Online Application',
    detail:
      'Complete the admission application form below to register your child’s interest and receive an application reference code.',
  },
  {
    step: '02',
    title: 'Document Submission & Assessment',
    detail:
      'Admissions schedules a Saturday diagnostic assessment in English, Mathematics, and Verbal Reasoning for prospective Junior and Senior Secondary students.',
  },
  {
    step: '03',
    title: 'Parent & Student Conversation',
    detail:
      'Meet with the Principal or Vice Principal to discuss your child’s academic strengths, subject stream (Science, Art, or Commercial), and transition needs.',
  },
  {
    step: '04',
    title: 'Offer & Enrolment Confirmation',
    detail:
      'Successful applicants receive an official Offer Letter with fee schedule, uniform guide, and resumption orientation dates.',
  },
];

const ADMISSION_FAQS: FaqEntry[] = [
  {
    question: 'How is class placement determined for Junior and Senior Secondary applicants?',
    answer:
      'Placement is guided by academic readiness, prior school report cards, and an entrance screening across JSS 1–3 and SS1–SS3 (Science, Art, and Commercial streams).',
  },
  {
    question: 'Do you accept mid-year transfers from other Nigerian or international schools?',
    answer:
      'Yes, subject to seat availability in the requested class. Transfer applicants are required to submit their two most recent academic report cards and a transfer clearance letter from their current school.',
  },
  {
    question: "Is boarding available at D'Light College?",
    answer:
      "D'Light College is currently a day school serving families across Soyoye, Abeokuta, and wider Ogun State, with optional vetted school bus routes across key Abeokuta corridors.",
  },
  {
    question: 'When are tuition fees and sibling discounts communicated?',
    answer:
      'A transparent fee schedule covering tuition, books, uniform, and optional bus or lunch plans is provided upon application review and included with every provisional Offer Letter. Sibling discounts apply from the second enrolled child.',
  },
];

interface FormState {
  studentFirstName: string;
  studentMiddleName: string;
  studentLastName: string;
  dateOfBirth: string;
  gender: 'Male' | 'Female' | '';
  nationality: string;
  stateOfOrigin: string;
  applyingForSection: AcademicSection;
  applyingForClass: string;
  academicSession: string;
  previousSchool: string;
  lastClassCompleted: string;
  parentFullName: string;
  parentRelationship: 'Father' | 'Mother' | 'Legal Guardian';
  parentEmail: string;
  parentPhone: string;
  residentialAddress: string;
  medicalNotes: string;
  guardianConsent: boolean;
}

const INITIAL_FORM: FormState = {
  studentFirstName: '',
  studentMiddleName: '',
  studentLastName: '',
  dateOfBirth: '',
  gender: '',
  nationality: 'Nigerian',
  stateOfOrigin: 'Ogun',
  applyingForSection: 'Junior Secondary',
  applyingForClass: 'JSS 1',
  academicSession: '2026/2027',
  previousSchool: '',
  lastClassCompleted: '',
  parentFullName: '',
  parentRelationship: 'Mother',
  parentEmail: '',
  parentPhone: '',
  residentialAddress: '',
  medicalNotes: '',
  guardianConsent: false,
};

export function AdmissionsPage() {
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const appSubmitLockRef = useRef(false);
  const [submittedReceipt, setSubmittedReceipt] = useState<{
    referenceCode: string;
    studentName: string;
    applyingForClass: string;
  } | null>(null);

  // Quick Enquiry State
  const [enquiryForm, setEnquiryForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    message: '',
  });
  const [enquiryErrors, setEnquiryErrors] = useState<Record<string, string>>({});
  const [enquiryStatus, setEnquiryStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle');
  const [enquiryFeedback, setEnquiryFeedback] = useState<string | null>(null);
  const enquirySubmitLockRef = useRef(false);

  function handleSectionChange(nextSection: AcademicSection) {
    const classes = OFFICIAL_SECTION_CLASSES[nextSection];
    setForm((prev) => ({
      ...prev,
      applyingForSection: nextSection,
      applyingForClass: classes[0],
    }));
  }

  function validateApplication(): Record<string, string> {
    const errors: Record<string, string> = {};
    if (form.studentFirstName.trim().length < 2) errors.studentFirstName = 'Enter the pupil’s first name.';
    if (form.studentLastName.trim().length < 2) errors.studentLastName = 'Enter the pupil’s surname.';
    if (!form.dateOfBirth) errors.dateOfBirth = 'Select date of birth.';
    if (!form.gender) errors.gender = 'Select gender.';
    if (form.nationality.trim().length < 2) errors.nationality = 'Enter nationality.';
    if (!form.stateOfOrigin) errors.stateOfOrigin = 'Select state of origin.';
    if (!form.applyingForClass) errors.applyingForClass = 'Select class applying for.';
    if (form.parentFullName.trim().length < 3) errors.parentFullName = 'Enter parent or guardian full name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.parentEmail.trim())) {
      errors.parentEmail = 'Enter a valid email address.';
    }
    if (!/^[+\d\s()-]{7,20}$/.test(form.parentPhone.trim())) {
      errors.parentPhone = 'Enter a valid phone number (e.g. +234 803 123 4567).';
    }
    if (form.residentialAddress.trim().length < 6) {
      errors.residentialAddress = 'Enter residential address in Abeokuta, Ogun State or current city.';
    }
    if (!form.guardianConsent) {
      errors.guardianConsent = 'Please confirm the accuracy of the details provided.';
    }
    return errors;
  }

  async function handleApplicationSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (appSubmitLockRef.current || isSubmitting) return;
    setSubmitError(null);
    const errors = validateApplication();
    setFieldErrors(errors);

    if (Object.keys(errors).length > 0) {
      setSubmitError('Please review the highlighted fields before submitting.');
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSubmitError(
        'Submitting an admission application requires an internet connection. Your form was not submitted or queued offline.'
      );
      return;
    }

    appSubmitLockRef.current = true;
    setIsSubmitting(true);
    try {
      const response = await fetch('/api/admissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await response.json();

      if (!response.ok) {
        if (data.fieldErrors) setFieldErrors(data.fieldErrors);
        throw new Error(data.error || 'Could not submit application.');
      }

      setSubmittedReceipt({
        referenceCode: data.referenceCode,
        studentName: `${form.studentFirstName.trim()} ${form.studentLastName.trim()}`,
        applyingForClass: form.applyingForClass,
      });
      setForm(INITIAL_FORM);
      setFieldErrors({});
    } catch (err: unknown) {
      const message =
        typeof navigator !== 'undefined' && !navigator.onLine
          ? 'You are offline. Reconnect to submit your admission application.'
          : err instanceof Error
            ? err.message
            : 'Unable to submit application.';
      setSubmitError(message);
    } finally {
      appSubmitLockRef.current = false;
      setIsSubmitting(false);
    }
  }

  async function handleQuickEnquirySubmit(e: React.FormEvent) {
    e.preventDefault();
    if (enquirySubmitLockRef.current || enquiryStatus === 'submitting') return;
    const errs: Record<string, string> = {};
    if (enquiryForm.fullName.trim().length < 2) errs.fullName = 'Full name is required.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(enquiryForm.email.trim())) errs.email = 'Valid email is required.';
    if (!/^[+\d\s()-]{7,20}$/.test(enquiryForm.phone.trim())) errs.phone = 'Valid phone number is required.';
    if (enquiryForm.message.trim().length < 10) errs.message = 'Message must be at least 10 characters.';

    setEnquiryErrors(errs);
    if (Object.keys(errs).length > 0) return;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setEnquiryStatus('error');
      setEnquiryFeedback('Sending an enquiry requires an active internet connection.');
      return;
    }

    enquirySubmitLockRef.current = true;
    setEnquiryStatus('submitting');
    setEnquiryFeedback(null);

    try {
      const res = await fetch('/api/enquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: enquiryForm.fullName,
          email: enquiryForm.email,
          phone: enquiryForm.phone,
          enquiryType: 'Admissions',
          subject: 'Admissions Enquiry (Web Page)',
          message: enquiryForm.message,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.fieldErrors) setEnquiryErrors(data.fieldErrors);
        throw new Error(data.error || 'Could not submit enquiry.');
      }
      setEnquiryStatus('success');
      setEnquiryFeedback(data.message);
      setEnquiryForm({ fullName: '', email: '', phone: '', message: '' });
    } catch (err: unknown) {
      setEnquiryStatus('error');
      setEnquiryFeedback(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      enquirySubmitLockRef.current = false;
    }
  }

  return (
    <div>
      {/* Header */}
      <section className="bg-[#0F213E] text-[#FAF7F0] py-16 sm:py-24 border-b border-[#1D355C]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col lg:flex-row lg:items-end justify-between gap-8">
          <div className="max-w-2xl space-y-4">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#D6B46B]">
              Admissions · 2026 / 2027 Academic Session
            </p>
            <h1 className="font-serif text-4xl sm:text-5xl font-semibold text-[#FAF7F0]">
              Joining D'Light College
            </h1>
            <p className="text-base sm:text-lg text-[#CBD5E1] leading-relaxed">
              We welcome thoughtful families seeking a nurturing, high-expectation school in Ogun
              State across Junior Secondary (JSS 1–3) and Senior Secondary (SS1–SS3: Science, Art,
              and Commercial).
            </p>
          </div>

          <a
            href="/api/resources/admissions-requirements-checklist"
            download
            className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#0F213E] bg-[#C59B43] hover:bg-[#D6AE57] rounded-md transition-colors whitespace-nowrap shrink-0 w-fit"
          >
            <Download className="w-4 h-4" />
            <span>Download Checklist</span>
          </a>
        </div>
      </section>

      {/* Admission Information & Requirements */}
      <section className="py-16 sm:py-20 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12">
          <div className="lg:col-span-6 space-y-4">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
              Admission Information
            </p>
            <h2 className="font-serif text-3xl font-semibold text-[#0F213E]">
              Entry Classes &amp; Eligibility
            </h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Main entry points open each September into JSS 1 and SS1 (Science, Art, or
              Commercial). Places in JSS 2–3 and SS2–3 streams are offered subject to seat
              availability and entrance assessment.
            </p>
            <div className="bg-white border border-[#E4DFD5] rounded-lg divide-y divide-[#E4DFD5] text-sm">
              <div className="p-4 flex justify-between gap-4">
                <span className="font-semibold text-[#0F213E]">Junior Secondary</span>
                <span className="text-[#475569]">JSS 1 · JSS 2 · JSS 3</span>
              </div>
              <div className="p-4 flex justify-between gap-4">
                <span className="font-semibold text-[#0F213E]">Senior Secondary (SS1)</span>
                <span className="text-[#475569]">SS1 Science · SS1 Art · SS1 Commercial</span>
              </div>
              <div className="p-4 flex justify-between gap-4">
                <span className="font-semibold text-[#0F213E]">Senior Secondary (SS2)</span>
                <span className="text-[#475569]">SS2 Science · SS2 Art · SS2 Commercial</span>
              </div>
              <div className="p-4 flex justify-between gap-4">
                <span className="font-semibold text-[#0F213E]">Senior Secondary (SS3)</span>
                <span className="text-[#475569]">SS3 Science · SS3 Art · SS3 Commercial</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 space-y-4">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
              Documentation
            </p>
            <h2 className="font-serif text-3xl font-semibold text-[#0F213E]">
              Admission Requirements
            </h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Following online registration, parents will be asked to bring or email copies of the
              following items prior to the assessment date:
            </p>
            <ul className="bg-white border border-[#E4DFD5] rounded-lg divide-y divide-[#E4DFD5] text-sm text-[#334155]">
              <li className="p-4">Photocopy of the student’s Birth Certificate or International Passport data page</li>
              <li className="p-4">Two recent colour passport photographs of the prospective student</li>
              <li className="p-4">Last two academic term report cards (for JSS 1 to SS 3 applicants)</li>
              <li className="p-4">Transfer Certificate / clearance letter from previous school (where applicable)</li>
              <li className="p-4">Childhood immunisation record and any relevant medical allergy notes</li>
              <li className="p-4">Valid means of identification for parent or legal guardian</li>
            </ul>
          </div>
        </div>
      </section>

      {/* Admission Process */}
      <section id="process" className="py-16 sm:py-20 bg-[#F3EFE6]/60 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl space-y-2 mb-10">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
              Step-by-Step
            </p>
            <h2 className="font-serif text-3xl font-semibold text-[#0F213E]">
              The Admission Process
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {ADMISSION_STEPS.map((item) => (
              <div
                key={item.step}
                className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3"
              >
                <span className="font-mono text-sm font-semibold text-[#8A651D] tabular-nums">
                  Step {item.step}
                </span>
                <h3 className="font-serif text-xl font-semibold text-[#0F213E]">{item.title}</h3>
                <p className="text-sm text-[#475569] leading-relaxed">{item.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Main Nigerian School Admission Application Form */}
      <section id="apply" className="scroll-mt-20 py-16 sm:py-24 border-b border-[#E4DFD5]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl space-y-3 mb-10">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
              Official Application
            </p>
            <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F213E]">
              Student Admission Application Form
            </h2>
            <p className="text-base text-[#475569]">
              Completed applications are logged directly for review by the Admissions Office and
              Principal. Fields marked with <span className="text-[#991B1B]">*</span> are required.
            </p>
          </div>

          {submittedReceipt ? (
            <div className="bg-white border border-[#B58D3D] rounded-lg p-8 sm:p-10 space-y-5">
              <div className="flex items-start gap-4">
                <CheckCircle2 className="w-7 h-7 text-[#166534] shrink-0 mt-0.5" />
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-widest text-[#166534]">
                    Application Received
                  </p>
                  <h3 className="font-serif text-2xl sm:text-3xl font-semibold text-[#0F213E]">
                    Thank You — Your Application Has Been Submitted
                  </h3>
                  <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
                    We have recorded the admission application for{' '}
                    <strong className="text-[#0F213E]">{submittedReceipt.studentName}</strong> (
                    {submittedReceipt.applyingForClass}). Our Admissions Registrar will contact you
                    within two working days with assessment scheduling details.
                  </p>
                </div>
              </div>

              <div className="bg-[#FAF7F0] border border-[#E4DFD5] rounded-md p-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs text-[#64748B]">Application Reference Code</p>
                  <p className="font-mono text-xl font-semibold text-[#0F213E] tabular-nums">
                    {submittedReceipt.referenceCode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSubmittedReceipt(null)}
                  className="px-4 py-2 text-sm font-semibold text-[#0F213E] bg-white border border-[#E4DFD5] hover:bg-[#EFEAE0] rounded-md transition-colors cursor-pointer"
                >
                  Submit Another Application
                </button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleApplicationSubmit}
              noValidate
              className="bg-white border border-[#E4DFD5] rounded-lg p-6 sm:p-10 space-y-10"
            >
              {submitError && (
                <div
                  role="alert"
                  className="flex items-start gap-3 p-4 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-sm"
                >
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
              )}

              {/* Section 1: Student Information */}
              <div className="space-y-6">
                <div className="border-b border-[#E4DFD5] pb-3">
                  <h3 className="font-serif text-2xl font-semibold text-[#0F213E]">
                    1. Student Information
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
                  <div>
                    <label
                      htmlFor="studentLastName"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      Surname <span className="text-[#991B1B]">*</span>
                    </label>
                    <input
                      id="studentLastName"
                      type="text"
                      value={form.studentLastName}
                      onChange={(e) => setForm({ ...form, studentLastName: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E] focus:ring-1 focus:ring-[#0F213E]"
                      placeholder="e.g. Adebayo"
                    />
                    {fieldErrors.studentLastName && (
                      <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.studentLastName}</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="studentFirstName"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      First Name <span className="text-[#991B1B]">*</span>
                    </label>
                    <input
                      id="studentFirstName"
                      type="text"
                      value={form.studentFirstName}
                      onChange={(e) => setForm({ ...form, studentFirstName: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E] focus:ring-1 focus:ring-[#0F213E]"
                      placeholder="e.g. Tolu"
                    />
                    {fieldErrors.studentFirstName && (
                      <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.studentFirstName}</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="studentMiddleName"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      Middle Name
                    </label>
                    <input
                      id="studentMiddleName"
                      type="text"
                      value={form.studentMiddleName}
                      onChange={(e) => setForm({ ...form, studentMiddleName: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E] focus:ring-1 focus:ring-[#0F213E]"
                      placeholder="Optional"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                  <div>
                    <label
                      htmlFor="dateOfBirth"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      Date of Birth <span className="text-[#991B1B]">*</span>
                    </label>
                    <input
                      id="dateOfBirth"
                      type="date"
                      value={form.dateOfBirth}
                      onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E] focus:ring-1 focus:ring-[#0F213E]"
                    />
                    {fieldErrors.dateOfBirth && (
                      <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.dateOfBirth}</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="gender"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      Gender <span className="text-[#991B1B]">*</span>
                    </label>
                    <select
                      id="gender"
                      value={form.gender}
                      onChange={(e) =>
                        setForm({ ...form, gender: e.target.value as FormState['gender'] })
                      }
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md bg-white focus:outline-none focus:border-[#0F213E]"
                    >
                      <option value="">Select gender</option>
                      <option value="Female">Female</option>
                      <option value="Male">Male</option>
                    </select>
                    {fieldErrors.gender && (
                      <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.gender}</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="nationality"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      Nationality <span className="text-[#991B1B]">*</span>
                    </label>
                    <input
                      id="nationality"
                      type="text"
                      value={form.nationality}
                      onChange={(e) => setForm({ ...form, nationality: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                    />
                    {fieldErrors.nationality && (
                      <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.nationality}</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="stateOfOrigin"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      State of Origin <span className="text-[#991B1B]">*</span>
                    </label>
                    <select
                      id="stateOfOrigin"
                      value={form.stateOfOrigin}
                      onChange={(e) => setForm({ ...form, stateOfOrigin: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md bg-white focus:outline-none focus:border-[#0F213E]"
                    >
                      {NIGERIAN_STATES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                    {fieldErrors.stateOfOrigin && (
                      <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.stateOfOrigin}</p>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 2: Academic Placement */}
              <div className="space-y-6">
                <div className="border-b border-[#E4DFD5] pb-3">
                  <h3 className="font-serif text-2xl font-semibold text-[#0F213E]">
                    2. Academic Placement &amp; Previous School
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
                  <div>
                    <label
                      htmlFor="applyingForSection"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      School Section <span className="text-[#991B1B]">*</span>
                    </label>
                    <select
                      id="applyingForSection"
                      value={form.applyingForSection}
                      onChange={(e) => handleSectionChange(e.target.value as AcademicSection)}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md bg-white focus:outline-none focus:border-[#0F213E]"
                    >
                      <option value="Junior Secondary">Junior Secondary</option>
                      <option value="Senior Secondary">Senior Secondary</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="applyingForClass"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      Class Applying For <span className="text-[#991B1B]">*</span>
                    </label>
                    <select
                      id="applyingForClass"
                      value={form.applyingForClass}
                      onChange={(e) => setForm({ ...form, applyingForClass: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md bg-white focus:outline-none focus:border-[#0F213E]"
                    >
                      {OFFICIAL_SECTION_CLASSES[form.applyingForSection].map((cls) => (
                        <option key={cls} value={cls}>
                          {cls}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="academicSession"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      Academic Session <span className="text-[#991B1B]">*</span>
                    </label>
                    <select
                      id="academicSession"
                      value={form.academicSession}
                      onChange={(e) => setForm({ ...form, academicSession: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md bg-white focus:outline-none focus:border-[#0F213E]"
                    >
                      <option value="2026/2027">2026/2027 Session (September)</option>
                      <option value="2025/2026 Mid-Year Transfer">
                        2025/2026 Mid-Year Transfer
                      </option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label
                      htmlFor="previousSchool"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      Current / Previous School Name
                    </label>
                    <input
                      id="previousSchool"
                      type="text"
                      value={form.previousSchool}
                      onChange={(e) => setForm({ ...form, previousSchool: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                      placeholder="Leave blank if first school entry"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="lastClassCompleted"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      Last Class Completed
                    </label>
                    <input
                      id="lastClassCompleted"
                      type="text"
                      value={form.lastClassCompleted}
                      onChange={(e) => setForm({ ...form, lastClassCompleted: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                      placeholder="e.g. JSS 3"
                    />
                  </div>
                </div>
              </div>

              {/* Section 3: Parent / Guardian Information */}
              <div className="space-y-6">
                <div className="border-b border-[#E4DFD5] pb-3">
                  <h3 className="font-serif text-2xl font-semibold text-[#0F213E]">
                    3. Parent / Guardian &amp; Medical Details
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label
                      htmlFor="parentFullName"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      Parent / Guardian Full Name <span className="text-[#991B1B]">*</span>
                    </label>
                    <input
                      id="parentFullName"
                      type="text"
                      value={form.parentFullName}
                      onChange={(e) => setForm({ ...form, parentFullName: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                      placeholder="e.g. Mr. Babatunde Adebayo"
                    />
                    {fieldErrors.parentFullName && (
                      <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.parentFullName}</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="parentRelationship"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      Relationship to Child <span className="text-[#991B1B]">*</span>
                    </label>
                    <select
                      id="parentRelationship"
                      value={form.parentRelationship}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          parentRelationship: e.target.value as FormState['parentRelationship'],
                        })
                      }
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md bg-white focus:outline-none focus:border-[#0F213E]"
                    >
                      <option value="Mother">Mother</option>
                      <option value="Father">Father</option>
                      <option value="Legal Guardian">Legal Guardian</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label
                      htmlFor="parentEmail"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      Email Address <span className="text-[#991B1B]">*</span>
                    </label>
                    <input
                      id="parentEmail"
                      type="email"
                      value={form.parentEmail}
                      onChange={(e) => setForm({ ...form, parentEmail: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                      placeholder="parent@example.com"
                    />
                    {fieldErrors.parentEmail && (
                      <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.parentEmail}</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="parentPhone"
                      className="block text-sm font-medium text-[#0F213E] mb-1.5"
                    >
                      Mobile / WhatsApp Number <span className="text-[#991B1B]">*</span>
                    </label>
                    <input
                      id="parentPhone"
                      type="tel"
                      value={form.parentPhone}
                      onChange={(e) => setForm({ ...form, parentPhone: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                      placeholder="+234 803 000 0000"
                    />
                    {fieldErrors.parentPhone && (
                      <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.parentPhone}</p>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="residentialAddress"
                    className="block text-sm font-medium text-[#0F213E] mb-1.5"
                  >
                    Residential Address <span className="text-[#991B1B]">*</span>
                  </label>
                  <input
                    id="residentialAddress"
                    type="text"
                    value={form.residentialAddress}
                    onChange={(e) => setForm({ ...form, residentialAddress: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                    placeholder="Street address, Soyoye / Neighbourhood, Abeokuta, Ogun State"
                  />
                  {fieldErrors.residentialAddress && (
                    <p className="mt-1 text-xs text-[#991B1B]">{fieldErrors.residentialAddress}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="medicalNotes"
                    className="block text-sm font-medium text-[#0F213E] mb-1.5"
                  >
                    Allergies, Medical Conditions, or Learning Support Notes
                  </label>
                  <textarea
                    id="medicalNotes"
                    rows={3}
                    value={form.medicalNotes}
                    onChange={(e) => setForm({ ...form, medicalNotes: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                    placeholder="Optional notes to assist our school nurse and teachers."
                  />
                </div>

                <div className="pt-2">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.guardianConsent}
                      onChange={(e) => setForm({ ...form, guardianConsent: e.target.checked })}
                      className="mt-1 w-4 h-4 rounded border-[#CBD5E1] text-[#0F213E] focus:ring-[#B58D3D]"
                    />
                    <span className="text-sm text-[#475569] leading-relaxed">
                      I confirm that the information provided in this application is true and
                      accurate, and I consent to D'Light College contacting me regarding
                      entrance assessments and enrolment. <span className="text-[#991B1B]">*</span>
                    </span>
                  </label>
                  {fieldErrors.guardianConsent && (
                    <p className="mt-1.5 text-xs text-[#991B1B]">{fieldErrors.guardianConsent}</p>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-[#E4DFD5] flex flex-wrap items-center justify-between gap-4">
                <p className="text-xs text-[#64748B]">
                  Your submission receives an instant reference code upon completion.
                </p>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] px-7 py-3 text-sm font-semibold text-[#FAF7F0] bg-[#0F213E] hover:bg-[#19335D] disabled:opacity-60 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
                >
                  {isSubmitting && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                  <span>
                    {isSubmitting ? 'Submitting Application...' : 'Submit Admission Application'}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* Quick Enquiry & FAQs */}
      <section className="py-16 sm:py-24 bg-[#F3EFE6]/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
          {/* Quick Admissions Enquiry Form */}
          <div className="lg:col-span-5 bg-white border border-[#E4DFD5] rounded-lg p-6 sm:p-8 space-y-5">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
                Have a Question First?
              </p>
              <h2 className="font-serif text-2xl font-semibold text-[#0F213E]">
                Quick Admissions Enquiry
              </h2>
              <p className="text-sm text-[#475569]">
                Ask about tuition, school bus routes, or scheduling a campus tour.
              </p>
            </div>

            {enquiryStatus === 'success' && enquiryFeedback && (
              <div
                role="status"
                className="p-3.5 rounded-md bg-[#F0FDF4] border border-[#BBF7D0] text-[#166534] text-sm"
              >
                {enquiryFeedback}
              </div>
            )}
            {enquiryStatus === 'error' && enquiryFeedback && (
              <div
                role="alert"
                className="p-3.5 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-sm"
              >
                {enquiryFeedback}
              </div>
            )}

            <form onSubmit={handleQuickEnquirySubmit} noValidate className="space-y-4">
              <div>
                <label htmlFor="qe-name" className="block text-sm font-medium text-[#0F213E] mb-1">
                  Full Name *
                </label>
                <input
                  id="qe-name"
                  type="text"
                  value={enquiryForm.fullName}
                  onChange={(e) => setEnquiryForm({ ...enquiryForm, fullName: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                />
                {enquiryErrors.fullName && (
                  <p className="mt-1 text-xs text-[#991B1B]">{enquiryErrors.fullName}</p>
                )}
              </div>

              <div>
                <label htmlFor="qe-email" className="block text-sm font-medium text-[#0F213E] mb-1">
                  Email *
                </label>
                <input
                  id="qe-email"
                  type="email"
                  value={enquiryForm.email}
                  onChange={(e) => setEnquiryForm({ ...enquiryForm, email: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                />
                {enquiryErrors.email && (
                  <p className="mt-1 text-xs text-[#991B1B]">{enquiryErrors.email}</p>
                )}
              </div>

              <div>
                <label htmlFor="qe-phone" className="block text-sm font-medium text-[#0F213E] mb-1">
                  Phone Number *
                </label>
                <input
                  id="qe-phone"
                  type="tel"
                  value={enquiryForm.phone}
                  onChange={(e) => setEnquiryForm({ ...enquiryForm, phone: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                />
                {enquiryErrors.phone && (
                  <p className="mt-1 text-xs text-[#991B1B]">{enquiryErrors.phone}</p>
                )}
              </div>

              <div>
                <label htmlFor="qe-message" className="block text-sm font-medium text-[#0F213E] mb-1">
                  Your Question *
                </label>
                <textarea
                  id="qe-message"
                  rows={3}
                  value={enquiryForm.message}
                  onChange={(e) => setEnquiryForm({ ...enquiryForm, message: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#0F213E]"
                />
                {enquiryErrors.message && (
                  <p className="mt-1 text-xs text-[#991B1B]">{enquiryErrors.message}</p>
                )}
              </div>

              <button
                type="submit"
                disabled={enquiryStatus === 'submitting'}
                className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-5 py-2.5 text-sm font-semibold text-[#FAF7F0] bg-[#0F213E] hover:bg-[#19335D] disabled:opacity-60 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
              >
                {enquiryStatus === 'submitting' && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                <span>
                  {enquiryStatus === 'submitting' ? 'Sending Enquiry...' : 'Send Admissions Enquiry'}
                </span>
              </button>
            </form>
          </div>

          {/* Admissions FAQs */}
          <div className="lg:col-span-7 space-y-5">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
                Frequently Asked Questions
              </p>
              <h2 className="font-serif text-3xl font-semibold text-[#0F213E]">
                Admissions Questions Answered
              </h2>
            </div>
            <FaqAccordion items={ADMISSION_FAQS} />
          </div>
        </div>
      </section>
    </div>
  );
}
