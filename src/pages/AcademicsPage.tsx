import { Link } from 'react-router-dom';
import { ArrowRight, Download } from 'lucide-react';
import { SchoolImage } from '../components/SchoolImage';
import { useSiteData } from '../context/SiteDataContext';

const ACADEMIC_STAGES = [
  {
    id: 'secondary',
    slotKey: 'academics_jss',
    code: 'Stage 01',
    title: 'Junior Secondary Education',
    subtitle: 'JSS 1 · JSS 2 · JSS 3',
    imageUrl: '/src/assets/images/hero_campus_courtyard_1796201075925.jpg',
    overview:
      'Junior Secondary broadens students’ intellectual horizons across sciences, humanities, pre-vocational technology, and civic studies in preparation for the Basic Education Certificate Examination (BECE).',
    pillars: [
      'Core Subjects: English Language, Mathematics, Basic Science, Basic Technology, Business Studies, Civic Education',
      'Humanities & Languages: Social Studies, Religious Studies (CRS/IRS), French Language, Yoruba, Cultural and Creative Arts',
      'STEM & Computing: Agricultural Science, Computer Studies, Physical and Health Education, and guided lab practicals',
      'Pastoral mentoring, study skills workshops, and house leadership roles',
    ],
  },
  {
    id: 'senior-secondary',
    slotKey: 'academics_sss',
    code: 'Stage 02',
    title: 'Senior Secondary Education',
    subtitle: 'SS1–SS3 · Science, Art & Commercial',
    imageUrl: '/src/assets/images/science_lab_secondary_1796201075785.jpg',
    overview:
      'Senior scholars select tailored academic streams (Science, Art, or Commercial) aligned with their university aspirations, receiving intensive preparation for WAEC WASSCE, NECO, JAMB UTME, and optional Cambridge IGCSE.',
    pillars: [
      'Science Stream (SS1–SS3 Science): English Language, Mathematics, Physics, Chemistry, Biology, Further Mathematics, Computer Studies, Economics',
      'Art Stream (SS1–SS3 Art): English Language, Mathematics, Literature in English, Government, History, Religious Studies (CRS/IRS), Yoruba, Economics',
      'Commercial Stream (SS1–SS3 Commercial): English Language, Mathematics, Economics, Commerce, Financial Accounting, Business Studies, Government, Computer Studies',
      'Dedicated university & career counselling for Nigerian, UK, North American, and European admissions',
    ],
  },
];

export function AcademicsPage() {
  const { siteData } = useSiteData();
  const pageImages = siteData.pageImages;

  return (
    <div>
      {/* Header */}
      <section className="bg-[#0F213E] text-[#FAF7F0] py-16 sm:py-24 border-b border-[#1D355C]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl space-y-4">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#D6B46B]">
              Curriculum &amp; Teaching
            </p>
            <h1 className="font-serif text-4xl sm:text-5xl font-semibold leading-tight text-[#FAF7F0]">
              Structured Academics from JSS 1 to SS 3
            </h1>
            <p className="text-base sm:text-lg text-[#CBD5E1] leading-relaxed">
              Every stage at D'Light College balances Nigerian national curriculum rigour with
              hands-on scientific inquiry, fluent communication, and thoughtful assessment.
            </p>
          </div>

          <div className="mt-8 flex flex-wrap gap-3">
            {ACADEMIC_STAGES.map((stage) => (
              <a
                key={stage.id}
                href={`#${stage.id}`}
                className="px-4 py-2 text-xs sm:text-sm font-medium bg-[#162C4F] hover:bg-[#1E3B68] border border-white/15 rounded-md text-[#FAF7F0] transition-colors whitespace-nowrap"
              >
                {stage.title}
              </a>
            ))}
          </div>
        </div>
      </section>

      {/* Stages */}
      <section className="py-16 sm:py-24 border-b border-[#E4DFD5]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-20">
          {ACADEMIC_STAGES.map((stage, index) => (
            <article
              key={stage.id}
              id={stage.id}
              className="scroll-mt-24 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center"
            >
              <div className={`lg:col-span-6 ${index % 2 === 1 ? 'lg:order-2' : ''}`}>
                <div className="bg-white p-3 border border-[#E4DFD5] rounded-lg">
                  <SchoolImage
                    src={pageImages?.[stage.slotKey]?.imageUrl || stage.imageUrl}
                    alt={pageImages?.[stage.slotKey]?.altText || stage.title}
                    fallbackTitle={stage.title}
                    className="w-full aspect-[4/3] object-cover rounded-sm"
                  />
                </div>
              </div>

              <div className={`lg:col-span-6 space-y-5 ${index % 2 === 1 ? 'lg:order-1' : ''}`}>
                <p className="font-mono text-xs font-medium text-[#8A651D] uppercase tracking-wider">
                  {stage.code}
                </p>
                <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F213E]">
                  {stage.title}
                </h2>
                <p className="text-sm font-semibold text-[#475569]">{stage.subtitle}</p>
                <p className="text-base text-[#475569] leading-relaxed">{stage.overview}</p>

                <ul className="space-y-2.5 pt-2 border-t border-[#E4DFD5] text-sm text-[#334155]">
                  {stage.pillars.map((pillar) => (
                    <li key={pillar} className="py-1.5 border-b border-[#E4DFD5]/60 last:border-b-0">
                      {pillar}
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Academic Approach & Teaching Information */}
      <section id="approach" className="scroll-mt-24 py-16 sm:py-24 bg-[#F3EFE6]/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
            <div className="lg:col-span-5 space-y-4">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#8A651D]">
                Teaching &amp; Learning
              </p>
              <h2 className="font-serif text-3xl sm:text-4xl font-semibold text-[#0F213E]">
                Our Academic Approach
              </h2>
              <p className="text-base text-[#475569] leading-relaxed">
                Instruction is deliberately calm, structured, and responsive to individual pace.
                Teachers blend direct conceptual clarity with guided group work, regular homework
                feedback, and mid-term diagnostic check-ins.
              </p>
              <div className="pt-2 flex flex-wrap gap-3">
                <a
                  href="/api/resources/dlight-prospectus-2026"
                  download
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#FAF7F0] bg-[#0F213E] hover:bg-[#19335D] rounded-md transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Curriculum Prospectus</span>
                </a>
                <Link
                  to="/admissions#apply"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#0F213E] bg-white border border-[#E4DFD5] hover:bg-[#FAF7F0] rounded-md transition-colors"
                >
                  <span>Apply Now</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-2">
                <h3 className="font-serif text-xl font-semibold text-[#0F213E]">
                  Continuous Assessment
                </h3>
                <p className="text-sm text-[#475569] leading-relaxed">
                  Classwork, laboratory practicals, projects, and two formal assessments per term
                  give parents clear visibility before end-of-term examinations.
                </p>
              </div>
              <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-2">
                <h3 className="font-serif text-xl font-semibold text-[#0F213E]">
                  Academic Support &amp; Stretch
                </h3>
                <p className="text-sm text-[#475569] leading-relaxed">
                  Afternoon study clinics assist pupils needing reinforcement while Olympiad and
                  essay competitions challenge top scholars.
                </p>
              </div>
              <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-2">
                <h3 className="font-serif text-xl font-semibold text-[#0F213E]">
                  Co-Curricular Enrichment
                </h3>
                <p className="text-sm text-[#475569] leading-relaxed">
                  Students participate in 3+ active co-curricular clubs designed to build curiosity,
                  teamwork, and practical leadership alongside classroom study.
                </p>
              </div>
              <div className="bg-white border border-[#E4DFD5] rounded-lg p-6 space-y-2">
                <h3 className="font-serif text-xl font-semibold text-[#0F213E]">
                  Parent Partnerships
                </h3>
                <p className="text-sm text-[#475569] leading-relaxed">
                  Mid-term Open Days, detailed report narratives, and scheduled faculty consultation
                  hours keep home and school aligned.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
