import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { SchoolImage } from '../components/SchoolImage';
import { useSiteData } from '../context/SiteDataContext';

const CORE_VALUES = [
  {
    number: '01',
    title: 'Intellectual Integrity',
    description:
      'We nurture honest scholarship, critical reasoning, and original thinking rather than rote memorisation.',
  },
  {
    number: '02',
    title: 'Moral Character',
    description:
      'Respect, truthfulness, self-discipline, and accountability are woven into daily assemblies, house systems, and classroom conduct.',
  },
  {
    number: '03',
    title: 'Purposeful Curiosity',
    description:
      'Students are encouraged to ask deeper questions in science laboratories, humanities seminars, and creative studios.',
  },
  {
    number: '04',
    title: 'Community & Service',
    description:
      'Grounded in Nigerian hospitality and civic duty, learners participate in mentoring, environmental stewardship, and Ogun State community outreach.',
  },
  {
    number: '05',
    title: 'Steady Resilience',
    description:
      'Through leadership prefectships, creative endeavour, and academic stretch, students learn to respond to challenges with poise and perseverance.',
  },
];

const LEADERSHIP_TEAM = [
  {
    name: 'Mr. Sulaimon Adio',
    role: 'Director',
    bio: "Provides strategic stewardship, institutional governance, and campus development oversight to uphold D'Light College's founding standards in Ogun State.",
  },
  {
    name: 'Mr. Wasiu Adio',
    role: 'Principal',
    bio: 'Leads daily academic delivery, faculty mentoring, student welfare, and parent partnerships across Junior and Senior Secondary classes.',
  },
  {
    name: 'Mr. Tijani',
    role: 'Vice Principal, Academics (Secondary)',
    bio: 'Leads Junior Secondary (JSS 1–3) and Senior Secondary (Science, Art, Commercial) faculty, WAEC/IGCSE readiness, and laboratory science standards.',
  },
];

export function AboutPage() {
  const { siteData } = useSiteData();
  const { schoolInfo, pageImages } = siteData;

  return (
    <div>
      {/* Page Header */}
      <section className="bg-[#0F213E] text-[#FAF7F0] py-16 sm:py-24 border-b border-[#1D355C]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#D6B46B] mb-3">
            About D'Light College
          </p>
          <h1 className="font-serif text-4xl sm:text-5xl font-semibold leading-tight text-[#FAF7F0]">
            Rooted in Abeokuta, Built for Purposeful Learning
          </h1>
          <p className="mt-5 text-base sm:text-lg text-[#CBD5E1] leading-relaxed max-w-2xl">
            D'Light College is an independent co-educational secondary day school in Ogun State
            dedicated to raising articulate, principled, and academically curious young Nigerians
            from JSS 1 to Senior Secondary graduation.
          </p>
        </div>
      </section>

      {/* History & Introduction */}
      <section className="py-16 sm:py-24 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-6 space-y-5">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
              Our History &amp; Heritage
            </p>
            <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F213E]">
              Established to Bridge Academic Rigour and Holistic Care
            </h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Founded in Soyoye, Abeokuta by seasoned Nigerian educators and community leaders,
              D'Light College grew out of a shared desire for a school where high academic
              expectations never come at the expense of warmth, moral formation, or childhood joy.
            </p>
            <p className="text-base text-[#475569] leading-relaxed">
              With focused Junior Secondary (JSS 1–3) foundations and dedicated Senior Secondary
              streams in Science, Art, and Commercial studies, our alumni progress smoothly into
              leading Nigerian and international universities across Medicine, Engineering, Law,
              Architecture, Economics, and the Humanities.
            </p>
          </div>

          <div className="lg:col-span-6">
            <div className="bg-white p-3 border border-[#E4DFD5] rounded-lg">
              <SchoolImage
                src={
                  pageImages?.about_campus?.imageUrl ||
                  '/src/assets/images/hero_campus_courtyard_1796201075925.jpg'
                }
                alt={pageImages?.about_campus?.altText || "D'Light College Abeokuta Campus Courtyard"}
                fallbackTitle="D'Light College Campus"
                className="w-full aspect-[16/10] object-cover rounded-sm"
              />
              <p className="text-xs text-[#64748B] pt-3 px-1">
                Main Academic Hall &amp; Courtyard, {schoolInfo.address}, {schoolInfo.city}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Vision, Mission & Philosophy */}
      <section className="py-16 sm:py-24 bg-[#F3EFE6]/60 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="bg-white border border-[#E4DFD5] rounded-lg p-8 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
              Our Vision
            </p>
            <h3 className="font-serif text-2xl font-semibold text-[#0F213E]">
              Confident Thinkers, Ethical Leaders
            </h3>
            <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
              To be a benchmark Nigerian school recognised for cultivating intellectually agile,
              morally anchored, and globally competent graduates who uplift their communities.
            </p>
          </div>

          <div className="bg-white border border-[#E4DFD5] rounded-lg p-8 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
              Our Mission
            </p>
            <h3 className="font-serif text-2xl font-semibold text-[#0F213E]">
              Inspiring Minds, Shaping Futures
            </h3>
            <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
              To deliver disciplined, engaging teaching within a safe and inclusive Ogun State
              campus—partnering closely with parents to unlock each learner’s academic, creative,
              and civic potential.
            </p>
          </div>

          <div className="bg-white border border-[#E4DFD5] rounded-lg p-8 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
              Educational Philosophy
            </p>
            <h3 className="font-serif text-2xl font-semibold text-[#0F213E]">
              Every Child Known &amp; Challenged
            </h3>
            <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
              Children learn best when expectations are clear, curiosity is welcomed, and character
              is modelled daily by trusted adults. We balance structured mastery with hands-on
              exploration.
            </p>
          </div>
        </div>
      </section>

      {/* Core Values */}
      <section className="py-16 sm:py-24 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl space-y-3 mb-12">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
              What Guides Us
            </p>
            <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F213E]">
              Core Values of D'Light College
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {CORE_VALUES.map((val) => (
              <div
                key={val.number}
                className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-3"
              >
                <span className="font-mono text-sm font-medium text-[#8A651D] tabular-nums">
                  {val.number}
                </span>
                <h3 className="font-serif text-xl font-semibold text-[#0F213E]">{val.title}</h3>
                <p className="text-sm text-[#475569] leading-relaxed">{val.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Leadership Introduction */}
      <section className="py-16 sm:py-24 bg-[#F3EFE6]/60 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <div className="bg-white border border-[#E4DFD5] rounded-lg p-4">
              <SchoolImage
                src={
                  pageImages?.about_director?.imageUrl ||
                  '/src/assets/images/director_sulaimon_adio_1796202124245.jpg'
                }
                alt={pageImages?.about_director?.altText || schoolInfo.directorName}
                fallbackTitle={schoolInfo.directorName}
                className="w-full aspect-[3/4] object-cover rounded-sm"
              />
              <div className="pt-4 px-1 space-y-1">
                <h3 className="font-serif text-xl font-semibold text-[#0F213E]">
                  {schoolInfo.directorName}
                </h3>
                <p className="text-xs font-medium text-[#8A651D]">{schoolInfo.directorTitle}</p>
                <p className="text-sm text-[#475569] pt-2 leading-relaxed">
                  “We built D'Light College in Abeokuta so families have a trusted, principled
                  academy where character and academic mastery walk hand in hand.”
                </p>
              </div>
            </div>

            <div className="bg-white border border-[#E4DFD5] rounded-lg p-4">
              <SchoolImage
                src={
                  pageImages?.about_principal?.imageUrl ||
                  '/src/assets/images/principal_wasiu_adio_1796202124319.jpg'
                }
                alt={pageImages?.about_principal?.altText || schoolInfo.principalName}
                fallbackTitle={schoolInfo.principalName}
                className="w-full aspect-[3/4] object-cover rounded-sm"
              />
              <div className="pt-4 px-1 space-y-1">
                <h3 className="font-serif text-xl font-semibold text-[#0F213E]">
                  {schoolInfo.principalName}
                </h3>
                <p className="text-xs font-medium text-[#8A651D]">{schoolInfo.principalTitle}</p>
                <p className="text-sm text-[#475569] pt-2 leading-relaxed">
                  “Our duty is to ensure every family experiences transparent communication, safe
                  classrooms, and teaching that prepares young people for life beyond examinations.”
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-6">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
                School Leadership
              </p>
              <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F213E]">
                Experienced Academic Stewardship
              </h2>
            </div>

            <div className="divide-y divide-[#E4DFD5] bg-white border border-[#E4DFD5] rounded-lg">
              {LEADERSHIP_TEAM.map((leader) => (
                <div key={leader.name} className="p-6 space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-serif text-xl font-semibold text-[#0F213E]">
                      {leader.name}
                    </h3>
                    <span className="text-xs font-semibold text-[#8A651D]">{leader.role}</span>
                  </div>
                  <p className="text-sm text-[#475569] leading-relaxed">{leader.bio}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* School Environment */}
      <section className="py-16 sm:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-6">
            <SchoolImage
              src={
                pageImages?.about_lab?.imageUrl ||
                '/src/assets/images/science_lab_secondary_1796201075785.jpg'
              }
              alt={pageImages?.about_lab?.altText || "Science Laboratory at D'Light College"}
              fallbackTitle="Science Laboratory"
              className="w-full aspect-[16/10] object-cover rounded-lg border border-[#E4DFD5]"
            />
          </div>
          <div className="lg:col-span-6 space-y-5">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
              Campus Environment
            </p>
            <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F213E]">
              Safe, Calm, and Purposefully Equipped
            </h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Situated in Soyoye, Abeokuta, Ogun State, our campus features bright ventilated
              classrooms, dedicated science laboratories, reliable backup power, clean filtered
              water stations, an on-site medical bay staffed by a registered nurse, and strict
              visitor sign-in verification.
            </p>
            <div className="pt-2 flex flex-wrap gap-4">
              <Link
                to="/admissions#apply"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#FAF7F0] bg-[#0F213E] hover:bg-[#19335D] rounded-md transition-colors"
              >
                <span>Apply for Admission</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/contact"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#0F213E] border border-[#E4DFD5] bg-white hover:bg-[#FAF7F0] rounded-md transition-colors"
              >
                <span>Schedule a Campus Tour</span>
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
