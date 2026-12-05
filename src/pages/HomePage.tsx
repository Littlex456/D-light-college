import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Download, Mail, MapPin, Phone, X } from 'lucide-react';
import { motion } from 'motion/react';
import { SchoolImage } from '../components/SchoolImage';
import { useSiteData } from '../context/SiteDataContext';
import { AnnouncementItem } from '../types/school';

const EDUCATION_OVERVIEW = [
  {
    code: '01',
    slotKey: 'home_secondary',
    stage: 'Junior Secondary',
    classes: 'JSS 1 · JSS 2 · JSS 3',
    description:
      'Structured foundations across English, Mathematics, Sciences, Humanities, and Computing preparing scholars for BECE and Senior Secondary pathways.',
    imageUrl: '/src/assets/images/hero_campus_courtyard_1796201075925.jpg',
    anchor: '/academics#secondary',
  },
  {
    code: '02',
    slotKey: 'home_sss',
    stage: 'Senior Secondary',
    classes: 'SS1–SS3 · Science, Art & Commercial',
    description:
      'Focused academic streams across Science, Art, and Commercial studies preparing students for WAEC WASSCE, NECO, JAMB UTME, and Cambridge IGCSE.',
    imageUrl: '/src/assets/images/science_lab_secondary_1796201075785.jpg',
    anchor: '/academics#senior-secondary',
  },
  {
    code: '03',
    slotKey: 'home_lab',
    stage: 'STEM & Practical Mastery',
    classes: 'Physics · Chemistry · Biology · Computing',
    description:
      'Weekly laboratory investigations, analytical problem-solving, and guided practical preparation across our dedicated Soyoye campus laboratories.',
    imageUrl: '/src/assets/images/science_lab_secondary_1796201075785.jpg',
    anchor: '/academics#approach',
  },
];

const HIGHLIGHTS = [
  {
    metric: '1:12',
    label: 'Faculty-to-Student Ratio',
    detail: 'Small seminar-sized classes ensuring every learner receives attentive academic guidance.',
  },
  {
    metric: '98.6%',
    label: 'WAEC & IGCSE Distinctions',
    detail: 'Consistent five-year examination track record across core Mathematics, English, and Sciences.',
  },
  {
    metric: '3+',
    label: 'Co-Curricular Clubs',
    detail: 'Active student clubs fostering teamwork, creativity, and leadership beyond the classroom.',
  },
  {
    metric: '100%',
    label: 'Verified Campus Safeguarding',
    detail: 'Gated Soyoye perimeter, nurse-staffed sickbay, and verified family pickup protocols.',
  },
];

const LABORATORY_HIGHLIGHT = {
  title: 'Dedicated Physics, Chemistry & Biology Laboratories',
  detail:
    'Purpose-built science laboratories equipped with modern optical microscopes, glassware, analytical apparatus, and safety stations for individual practical mastery from JSS 1 to SS 3.',
  imageUrl: '/src/assets/images/science_lab_secondary_1796201075785.jpg',
  features: [
    'Hands-on Physics, Chemistry, and Biology practical sessions every week',
    'Equipped for WAEC WASSCE, NECO, and Cambridge IGCSE laboratory assessments',
    'Dedicated fume extraction, chemical storage, and certified safety supervision',
  ],
};

export function HomePage() {
  const { siteData } = useSiteData();
  const { schoolInfo, announcements, gallery, documents, pageImages } = siteData;
  const [selectedNotice, setSelectedNotice] = useState<AnnouncementItem | null>(null);

  const heroImage =
    pageImages?.home_hero?.imageUrl || '/src/assets/images/hero_campus_courtyard_1796201075925.jpg';
  const principalImage =
    pageImages?.home_principal?.imageUrl ||
    '/src/assets/images/principal_wasiu_adio_1796202124319.jpg';
  const labImage = pageImages?.home_lab?.imageUrl || LABORATORY_HIGHLIGHT.imageUrl;

  return (
    <div>
      {/* Hero Section */}
      <section className="relative bg-[#0F213E] text-[#FAF7F0] overflow-hidden">
        <div className="absolute inset-0">
          <SchoolImage
            src={heroImage}
            alt={
              pageImages?.home_hero?.altText ||
              "Students walking across the sunlit courtyard of D'Light College in Soyoye, Abeokuta, Ogun State"
            }
            fallbackTitle="D'Light College — Abeokuta Campus"
            className="w-full h-full object-cover object-center opacity-45"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0F213E]/95 via-[#0F213E]/80 to-[#0F213E]/35" />
        </div>

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 sm:py-28 lg:py-32">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            className="max-w-2xl space-y-6"
          >
            <p className="text-xs sm:text-sm font-medium tracking-widest uppercase text-[#D6B46B]">
              Soyoye, Abeokuta, Ogun State · Junior &amp; Senior Secondary
            </p>
            <h1 className="font-serif text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight leading-[1.1] text-[#FAF7F0]">
              {schoolInfo.motto}
            </h1>
            <p className="text-base sm:text-lg text-[#E2E8F0] leading-relaxed max-w-xl">
              {schoolInfo.shortDescription}
            </p>

            <div className="pt-2 flex flex-wrap items-center gap-4">
              <Link
                to="/admissions#apply"
                className="inline-flex items-center gap-2 px-6 py-3.5 text-sm font-semibold text-[#0F213E] bg-[#C59B43] hover:bg-[#D6AE57] rounded-md transition-colors duration-150 whitespace-nowrap"
              >
                <span>Apply for 2026/2027</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/academics"
                className="inline-flex items-center gap-2 px-6 py-3.5 text-sm font-semibold text-[#FAF7F0] border border-[#FAF7F0]/35 hover:border-[#FAF7F0] hover:bg-white/5 rounded-md transition-colors duration-150 whitespace-nowrap"
              >
                Explore Academics
              </Link>
            </div>
          </motion.div>
        </div>

        {/* Institutional Operational Strip */}
        <div className="relative bg-[#0B182E]/95 border-t border-white/10">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-4 text-xs sm:text-sm text-[#CBD5E1]">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <span>Co-Educational Day School</span>
              <span className="text-[#64748B]" aria-hidden="true">
                ·
              </span>
              <span>Nigerian NERDC &amp; Cambridge Curriculum</span>
              <span className="text-[#64748B]" aria-hidden="true">
                ·
              </span>
              <span>{schoolInfo.address}</span>
            </div>
            <Link
              to="/contact"
              className="text-[#D6B46B] hover:text-white font-medium transition-colors whitespace-nowrap"
            >
              Book a Campus Tour
            </Link>
          </div>
        </div>
      </section>

      {/* School Introduction & Principal Welcome */}
      <section className="py-16 sm:py-24 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
            <div className="lg:col-span-5">
              <div className="bg-white p-3 border border-[#E4DFD5] rounded-lg">
                <SchoolImage
                  src={principalImage}
                  alt={
                    pageImages?.home_principal?.altText ||
                    `${schoolInfo.principalName}, ${schoolInfo.principalTitle} at ${schoolInfo.schoolName}`
                  }
                  fallbackTitle={schoolInfo.principalName}
                  className="w-full aspect-[3/4] object-cover rounded-sm"
                />
                <div className="pt-3 px-1 flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <p className="font-serif text-lg font-semibold text-[#0F213E]">
                      {schoolInfo.principalName}
                    </p>
                    <p className="text-xs text-[#64748B] mt-0.5">{schoolInfo.principalTitle}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-serif text-sm font-semibold text-[#0F213E]">
                      {schoolInfo.directorName}
                    </p>
                    <p className="text-xs text-[#8A651D]">{schoolInfo.directorTitle}</p>
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-6">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
                Welcome to D'Light College
              </p>
              <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F213E] leading-tight">
                {schoolInfo.welcomeHeading}
              </h2>
              <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
                {schoolInfo.welcomeMessage}
              </p>
              <p className="text-base text-[#475569] leading-relaxed">
                Led by Director {schoolInfo.directorName} and Principal {schoolInfo.principalName},
                our teachers cultivate disciplined study habits, eloquent communication, and
                compassionate citizenship in every student across Junior and Senior Secondary.
              </p>
              <div className="pt-2 flex flex-wrap items-center gap-6">
                <Link
                  to="/about"
                  className="inline-flex items-center gap-2 text-sm font-semibold text-[#0F213E] hover:text-[#8A651D] transition-colors"
                >
                  <span>Read Our History &amp; Leadership</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  to="/admissions"
                  className="inline-flex items-center gap-2 text-sm font-semibold text-[#475569] hover:text-[#0F213E] transition-colors"
                >
                  <span>View Admission Requirements</span>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Junior & Senior Secondary Overview */}
      <section className="py-16 sm:py-24 bg-[#F3EFE6]/60 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
                Academic Pathways
              </p>
              <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F213E]">
                Focused Learning from Junior Secondary to University Readiness
              </h2>
            </div>
            <Link
              to="/academics"
              className="inline-flex items-center gap-2 text-sm font-semibold text-[#0F213E] hover:text-[#8A651D] transition-colors whitespace-nowrap"
            >
              <span>Full Curriculum Overview</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {EDUCATION_OVERVIEW.map((item) => (
              <article
                key={item.stage}
                className="bg-white border border-[#E4DFD5] rounded-lg overflow-hidden flex flex-col"
              >
                <SchoolImage
                  src={pageImages?.[item.slotKey]?.imageUrl || item.imageUrl}
                  alt={pageImages?.[item.slotKey]?.altText || item.stage}
                  fallbackTitle={item.stage}
                  className="w-full aspect-[4/3] object-cover"
                />
                <div className="p-6 flex-1 flex flex-col justify-between space-y-5">
                  <div className="space-y-2.5">
                    <p className="text-xs font-medium text-[#64748B]">
                      <span className="font-mono text-[#8A651D]">{item.code}</span> · {item.classes}
                    </p>
                    <h3 className="font-serif text-2xl font-semibold text-[#0F213E]">
                      {item.stage}
                    </h3>
                    <p className="text-sm text-[#475569] leading-relaxed">{item.description}</p>
                  </div>
                  <Link
                    to={item.anchor}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F213E] hover:text-[#8A651D] transition-colors pt-2 border-t border-[#E4DFD5]"
                  >
                    <span>Explore {item.stage}</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Why Choose D'Light College & Academic Highlights */}
      <section className="py-16 sm:py-24 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
            <div className="lg:col-span-5 space-y-5">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
                Why Choose D'Light College
              </p>
              <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F213E]">
                Measured Excellence Paired with Moral Grounding
              </h2>
              <p className="text-base text-[#475569] leading-relaxed">
                Parents across Abeokuta and Ogun State choose D'Light College for our steady
                academic outcomes, calm classroom culture, and genuine partnership between families
                and educators.
              </p>
              <ul className="space-y-3 pt-2 text-sm text-[#334155]">
                <li className="py-2 border-b border-[#E4DFD5]">
                  Qualified, TRCN-certified teachers supported by ongoing subject coaching
                </li>
                <li className="py-2 border-b border-[#E4DFD5]">
                  Structured literacy, Singapore-inspired numeracy, and practical laboratory science
                </li>
                <li className="py-2 border-b border-[#E4DFD5]">
                  Termly parent-teacher progress briefings and transparent continuous assessment
                </li>
              </ul>
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-6">
              {HIGHLIGHTS.map((item) => (
                <div
                  key={item.label}
                  className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-2.5"
                >
                  <p className="font-serif text-4xl font-semibold text-[#0F213E] tabular-nums">
                    {item.metric}
                  </p>
                  <h3 className="font-sans text-base font-semibold text-[#0F213E]">
                    {item.label}
                  </h3>
                  <p className="text-sm text-[#475569] leading-relaxed">{item.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Science Laboratory Facility */}
      <section className="py-16 sm:py-24 bg-[#0F213E] text-[#FAF7F0]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
            <div className="lg:col-span-6">
              <div className="bg-[#162C4F] border border-white/10 rounded-lg p-3">
                <SchoolImage
                  src={labImage}
                  alt={pageImages?.home_lab?.altText || LABORATORY_HIGHLIGHT.title}
                  fallbackTitle={LABORATORY_HIGHLIGHT.title}
                  className="w-full aspect-[4/3] object-cover rounded-sm"
                />
              </div>
            </div>

            <div className="lg:col-span-6 space-y-5">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#D6B46B]">
                Campus Facility
              </p>
              <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#FAF7F0]">
                {LABORATORY_HIGHLIGHT.title}
              </h2>
              <p className="text-base text-[#CBD5E1] leading-relaxed">
                {LABORATORY_HIGHLIGHT.detail}
              </p>
              <ul className="space-y-3 pt-2 border-t border-white/10 text-sm text-[#E2E8F0]">
                {LABORATORY_HIGHLIGHT.features.map((feat) => (
                  <li key={feat} className="py-1.5 border-b border-white/10 last:border-b-0">
                    {feat}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Gallery Preview */}
      <section className="py-16 sm:py-24 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
                Life at D'Light
              </p>
              <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F213E]">
                Campus Gallery Preview
              </h2>
            </div>
            <Link
              to="/gallery"
              className="inline-flex items-center gap-2 text-sm font-semibold text-[#0F213E] hover:text-[#8A651D] transition-colors whitespace-nowrap"
            >
              <span>View Full Gallery</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {gallery.slice(0, 4).map((photo) => (
              <Link
                key={photo.id}
                to="/gallery"
                className="group bg-white border border-[#E4DFD5] rounded-lg overflow-hidden block"
              >
                <div className="overflow-hidden">
                  <SchoolImage
                    src={photo.imageUrl}
                    alt={photo.title}
                    fallbackTitle={photo.title}
                    className="w-full aspect-[4/3] object-cover group-hover:scale-[1.03] transition-transform duration-300"
                  />
                </div>
                <div className="p-4 space-y-1">
                  <p className="text-xs text-[#64748B]">{photo.category}</p>
                  <p className="font-serif text-base font-medium text-[#0F213E] line-clamp-1">
                    {photo.title}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Latest Announcements & Downloadable Documents */}
      <section className="py-16 sm:py-24 bg-[#F3EFE6]/60 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
            {/* Announcements Column */}
            <div className="lg:col-span-7 space-y-6">
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
                  School Noticeboard
                </p>
                <h2 className="font-serif text-3xl font-semibold text-[#0F213E]">
                  Latest Announcements
                </h2>
              </div>

              <div className="space-y-4">
                {announcements.map((item) => (
                  <article
                    key={item.id}
                    className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                      {item.priority && item.priority !== 'normal' && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase bg-[#0F213E] text-[#FAF7F0] rounded-sm">
                          {item.priority}
                        </span>
                      )}
                      <span className="font-semibold text-[#8A651D]">{item.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{item.publishedAt}</span>
                    </div>
                    {item.imageUrl && (
                      <img
                        src={item.imageUrl}
                        alt={item.title}
                        className="w-full max-h-48 object-cover rounded-md border border-[#E4DFD5]"
                      />
                    )}
                    <h3 className="font-serif text-xl font-semibold text-[#0F213E]">
                      {item.title}
                    </h3>
                    <p className="text-sm text-[#475569] leading-relaxed">{item.summary}</p>
                    <button
                      type="button"
                      onClick={() => setSelectedNotice(item)}
                      className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F213E] hover:text-[#8A651D] transition-colors cursor-pointer"
                    >
                      <span>Read Full Announcement</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </article>
                ))}
              </div>
            </div>

            {/* School Documents & Resources Column */}
            <div className="lg:col-span-5 space-y-6">
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
                  Parent Resources
                </p>
                <h2 className="font-serif text-3xl font-semibold text-[#0F213E]">
                  Documents &amp; Guides
                </h2>
              </div>

              <div className="bg-white border border-[#E4DFD5] rounded-lg divide-y divide-[#E4DFD5]">
                {documents.map((doc) => (
                  <div key={doc.id} className="p-5 space-y-2">
                    <p className="text-xs text-[#64748B]">
                      {doc.category} · {doc.fileSizeLabel}
                    </p>
                    <h3 className="font-serif text-lg font-medium text-[#0F213E]">
                      {doc.title}
                    </h3>
                    <p className="text-sm text-[#475569] leading-relaxed">{doc.description}</p>
                    <a
                      href={`/api/resources/${doc.slug}`}
                      download
                      className="inline-flex items-center gap-2 pt-1 text-sm font-semibold text-[#0F213E] hover:text-[#8A651D] transition-colors"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download Document</span>
                    </a>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Admissions Call-To-Action & Contact Strip */}
      <section className="py-16 sm:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="bg-[#0F213E] text-[#FAF7F0] rounded-lg p-8 sm:p-12 lg:p-14 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 space-y-4">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#D6B46B]">
                Admissions 2026 / 2027
              </p>
              <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#FAF7F0]">
                Begin Your Child’s Journey at D'Light College
              </h2>
              <p className="text-base text-[#CBD5E1] leading-relaxed max-w-xl">
                We welcome applications across Junior Secondary (JSS 1–3) and Senior Secondary
                (SS1–SS3: Science, Art, and Commercial). Submit an online admission application or
                schedule a guided family visit to our Soyoye campus in Abeokuta.
              </p>
              <div className="pt-2 flex flex-wrap items-center gap-4">
                <Link
                  to="/admissions#apply"
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-[#0F213E] bg-[#C59B43] hover:bg-[#D6AE57] rounded-md transition-colors whitespace-nowrap"
                >
                  <span>Complete Admission Form</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  to="/contact"
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-[#FAF7F0] border border-white/30 hover:border-white rounded-md transition-colors whitespace-nowrap"
                >
                  <span>Contact Admissions</span>
                </Link>
              </div>
            </div>

            <div className="lg:col-span-5 bg-[#162C4F] border border-white/10 rounded-lg p-6 space-y-4 text-sm text-[#E2E8F0]">
              <h3 className="font-serif text-xl font-semibold text-[#FAF7F0]">
                Direct School Contact
              </h3>
              <div className="space-y-3">
                <p className="flex items-start gap-3">
                  <MapPin className="w-4 h-4 text-[#D6B46B] shrink-0 mt-1" />
                  <span>
                    {schoolInfo.address}, {schoolInfo.city}
                  </span>
                </p>
                <p className="flex items-center gap-3">
                  <Phone className="w-4 h-4 text-[#D6B46B] shrink-0" />
                  <span className="tabular-nums">{schoolInfo.phone}</span>
                </p>
                <p className="flex items-center gap-3">
                  <Mail className="w-4 h-4 text-[#D6B46B] shrink-0" />
                  <span className="break-all">{schoolInfo.admissionsEmail}</span>
                </p>
              </div>
              <p className="text-xs text-[#94A3B8] pt-2 border-t border-white/10">
                {schoolInfo.officeHoursWeekday}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Announcement Reader Modal */}
      {selectedNotice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="selected-notice-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F213E]/60 backdrop-blur-xs"
        >
          <div className="bg-white border border-[#E4DFD5] rounded-lg max-w-xl w-full p-6 sm:p-8 shadow-xl space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs text-[#64748B]">
                  {selectedNotice.category} ·{' '}
                  <span className="font-mono tabular-nums">{selectedNotice.publishedAt}</span>
                </p>
                <h2
                  id="selected-notice-title"
                  className="font-serif text-2xl font-semibold text-[#0F213E]"
                >
                  {selectedNotice.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNotice(null)}
                aria-label="Close announcement"
                className="p-2 text-[#64748B] hover:text-[#0F213E] rounded-md hover:bg-[#FAF7F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {selectedNotice.imageUrl && (
              <img
                src={selectedNotice.imageUrl}
                alt={selectedNotice.title}
                className="w-full max-h-56 object-cover rounded-md border border-[#E4DFD5]"
              />
            )}
            <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
              {selectedNotice.body}
            </p>
            <div className="pt-4 border-t border-[#E4DFD5] flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setSelectedNotice(null)}
                className="px-4 py-2 text-sm font-medium text-[#0F213E] border border-[#E4DFD5] rounded-md hover:bg-[#FAF7F0] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
