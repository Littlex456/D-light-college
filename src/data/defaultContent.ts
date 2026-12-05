import {
  AnnouncementItem,
  GalleryItem,
  PublicSiteData,
  SchoolDocument,
  SchoolInfo,
} from '../types/school.ts';

export const DEFAULT_SCHOOL_INFO: SchoolInfo = {
  schoolName: "D'Light College",
  motto: 'Inspiring Minds, Shaping Futures',
  shortDescription:
    'A co-educational Nigerian private secondary school in Soyoye, Abeokuta, Ogun State providing rigorous Junior and Senior Secondary education grounded in character, academic depth, and global readiness.',
  address: 'Soyoye, Abeokuta',
  city: 'Ogun State, Nigeria',
  phone: '+234 809 412 8800',
  secondaryPhone: '+234 802 745 3190',
  admissionsEmail: 'admissions@dlightcollege.edu.ng',
  generalEmail: 'hello@dlightcollege.edu.ng',
  officeHoursWeekday: 'Monday – Friday: 7:30 AM – 4:30 PM',
  officeHoursWeekend: 'Saturday: 9:00 AM – 1:00 PM (Scheduled Campus Tours)',
  welcomeHeading: 'A Foundation Built on Scholarship, Integrity, and Care',
  welcomeMessage:
    "At D'Light College, every student is known by name, challenged to think rigorously, and guided to grow in moral character. Across our Junior Secondary (JSS 1–3) and Senior Secondary Science, Art, and Commercial pathways in Abeokuta, Ogun State, we blend the strength of the Nigerian national curriculum with inquiry-based global standards so our graduates step confidently into top universities and purposeful lives.",
  principalName: 'Mr. Wasiu Adio',
  principalTitle: 'Principal',
  directorName: 'Mr. Sulaimon Adio',
  directorTitle: 'Director',
  logoUrl: null,
};

export const DEFAULT_ANNOUNCEMENTS: AnnouncementItem[] = [
  {
    id: 1,
    title: '2026/2027 Admissions Open for Junior & Senior Secondary',
    summary:
      'Applications are open for September 2026 entry into JSS 1–3 and SS1–SS3 (Science, Art, and Commercial). Entrance assessment dates hold on Saturdays in April and May.',
    body: "D'Light College invites prospective families across Abeokuta and Ogun State to apply for the 2026/2027 academic session across Junior Secondary (JSS 1–3) and Senior Secondary (SS1–SS3 Science, Art, and Commercial). Entrance assessments cover English, Mathematics, and Verbal Reasoning, followed by a family conversation with School Leadership.",
    category: 'Admissions',
    isBanner: true,
    publishedAt: '2026-03-18',
  },
  {
    id: 2,
    title: 'Annual STEM & Literary Exhibition — Term Two',
    summary:
      'Parents and invited guests are welcome to our Main Academic Hall in Soyoye to view student science prototypes and literary presentations.',
    body: 'Our Junior and Senior Secondary scholars will showcase science laboratory investigations, water-filtration models, and original essays curated this term. Doors open at 9:30 AM with guided laboratory demonstrations by Senior Secondary prefects.',
    category: 'Academics',
    isBanner: false,
    publishedAt: '2026-03-04',
  },
  {
    id: 3,
    title: 'First Term & Second Term Academic Calendar Update',
    summary:
      'Updated dates for Mid-Term Break, Open Day parent-teacher conferences, and WAEC / BECE mock examinations are now available in the Resources section.',
    body: 'Families can download the full 2026/2027 Academic Calendar from our Admissions or Home resources list. Kindly ensure all medical clearance updates and emergency contacts are confirmed with the school bursar and clinic before resumption.',
    category: 'Calendar',
    isBanner: false,
    publishedAt: '2026-02-20',
  },
];

export const DEFAULT_GALLERY: GalleryItem[] = [
  {
    id: 1,
    title: 'Main Academic Courtyard, Soyoye Campus',
    caption:
      'Morning arrival across the landscaped courtyard leading into the main academic blocks in Abeokuta.',
    category: 'Campus',
    imageUrl: '/src/assets/images/hero_campus_courtyard_1796201075925.jpg',
    displayOrder: 1,
  },
  {
    id: 2,
    title: 'Junior Secondary Academic Courtyard',
    caption:
      'Structured seminar rooms and quiet study spaces supporting JSS 1–3 foundation scholarship.',
    category: 'Junior Secondary',
    imageUrl: '/src/assets/images/hero_campus_courtyard_1796201075925.jpg',
    displayOrder: 2,
  },
  {
    id: 3,
    title: 'Senior Secondary Science Laboratory',
    caption:
      'Hands-on experimental investigations preparing Science students for WAEC, NECO, and Cambridge IGCSE practicals.',
    category: 'STEM & Labs',
    imageUrl: '/src/assets/images/science_lab_secondary_1796201075785.jpg',
    displayOrder: 3,
  },
  {
    id: 4,
    title: 'Office of the Principal',
    caption:
      'Mr. Wasiu Adio leads academic standards, pastoral welfare, and parent partnerships across all classes.',
    category: 'Campus',
    imageUrl: '/src/assets/images/principal_wasiu_adio_1796202124319.jpg',
    displayOrder: 4,
  },
  {
    id: 5,
    title: 'Office of the Director',
    caption:
      "Mr. Sulaimon Adio oversees institutional vision, campus development, and educational excellence at D'Light College.",
    category: 'Campus',
    imageUrl: '/src/assets/images/director_sulaimon_adio_1796202124245.jpg',
    displayOrder: 5,
  },
];

export const DEFAULT_DOCUMENTS: SchoolDocument[] = [
  {
    id: 1,
    slug: 'dlight-prospectus-2026',
    title: '2026/2027 School Prospectus & Curriculum Guide',
    description:
      'Comprehensive overview of Junior Secondary (JSS 1–3) and Senior Secondary (Science, Art, Commercial) pathways, co-curricular clubs, and school ethos.',
    category: 'Prospectus',
    fileSizeLabel: 'HTML / Print-Ready Guide',
    contentSummary:
      "Covers D'Light College history, Soyoye campus facilities in Abeokuta, Ogun State, Nigerian NERDC & Cambridge enrichment subjects, uniform standards, and school transport routes across Abeokuta.",
  },
  {
    id: 2,
    slug: 'academic-calendar-2026-2027',
    title: '2026/2027 Academic Session Calendar',
    description:
      'Official term resumption dates, mid-term breaks, Open Days, examination schedules, and Speech & Prize-Giving Day.',
    category: 'Academic Calendar',
    fileSizeLabel: 'HTML / Print-Ready Schedule',
    contentSummary:
      'First Term: September 14 – December 11, 2026. Second Term: January 11 – March 26, 2027. Third Term: April 19 – July 16, 2027. Includes Nigerian public holidays and WAEC/BECE windows.',
  },
  {
    id: 3,
    slug: 'admissions-requirements-checklist',
    title: 'Admissions Requirements & Assessment Checklist',
    description:
      'Required documents, class placement guide for JSS 1 to SS 3 pathways, and entrance screening preparation guide for Ogun State families.',
    category: 'Admissions',
    fileSizeLabel: 'HTML / Print-Ready Checklist',
    contentSummary:
      'Lists birth certificate copy, two recent passport photographs, last two term report cards, transfer certificate (where applicable), immunization record, and parent ID.',
  },
  {
    id: 4,
    slug: 'student-code-and-safeguarding-policy',
    title: 'Student Welfare, Conduct & Safeguarding Policy',
    description:
      'Our commitment to student safety, anti-bullying standards, punctuality, uniform expectations, and parent communication channels.',
    category: 'Policies',
    fileSizeLabel: 'HTML / Print-Ready Policy',
    contentSummary:
      'Outlines gated campus security, verified pickup protocols, on-site nursing bay procedures, digital citizenship rules, and restorative student discipline.',
  },
];

export const DEFAULT_PUBLIC_SITE_DATA: PublicSiteData = {
  schoolInfo: DEFAULT_SCHOOL_INFO,
  announcements: DEFAULT_ANNOUNCEMENTS,
  gallery: DEFAULT_GALLERY,
  documents: DEFAULT_DOCUMENTS,
  pageImages: {},
};
