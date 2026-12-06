export type UserRole = 'director' | 'principal' | 'teacher' | 'student';

export type AcademicSection = 'Junior Secondary' | 'Senior Secondary';

export type GalleryCategory =
  | 'All'
  | 'Campus'
  | 'Junior Secondary'
  | 'Senior Secondary'
  | 'STEM & Labs';

export type AnnouncementPriority = 'normal' | 'high' | 'urgent';

export type FeePaymentStatus = 'unpaid' | 'partially_paid' | 'paid';

export type DocumentCategory =
  | 'School calendar'
  | 'Examination timetable'
  | 'Student handbook'
  | 'Rules and regulations'
  | 'Staff documents'
  | 'Newsletters';

export interface SchoolInfo {
  schoolName: string;
  motto: string;
  shortDescription: string;
  address: string;
  city: string;
  phone: string;
  secondaryPhone: string;
  admissionsEmail: string;
  generalEmail: string;
  officeHoursWeekday: string;
  officeHoursWeekend: string;
  welcomeHeading: string;
  welcomeMessage: string;
  principalName: string;
  principalTitle: string;
  directorName: string;
  directorTitle: string;
  logoUrl?: string | null;
}

export interface AnnouncementItem {
  id: number;
  title: string;
  summary: string;
  body: string;
  category: string;
  audience?: string;
  priority?: AnnouncementPriority;
  startDate?: string | null;
  expiresAt?: string | null;
  imageUrl?: string | null;
  isBanner: boolean;
  publishedAt: string;
}

export interface GalleryItem {
  id: number;
  title: string;
  caption: string;
  category: Exclude<GalleryCategory, 'All'>;
  imageUrl: string;
  displayOrder: number;
}

export interface SchoolDocument {
  id: number;
  slug: string;
  title: string;
  description: string;
  category: string;
  audience?: string;
  fileSizeLabel: string;
  contentSummary: string;
  hasPdf?: boolean;
  pdfFilename?: string | null;
  publishedAt?: string | null;
}

export interface PageImagePublicEntry {
  slotKey: string;
  pageName: string;
  label: string;
  altText: string;
  imageUrl: string;
}

export interface PublicSiteData {
  schoolInfo: SchoolInfo;
  announcements: AnnouncementItem[];
  gallery: GalleryItem[];
  documents: SchoolDocument[];
  pageImages?: Record<string, PageImagePublicEntry>;
}

export interface AdmissionApplicationPayload {
  studentFirstName: string;
  studentMiddleName?: string;
  studentLastName: string;
  dateOfBirth: string;
  gender: 'Male' | 'Female';
  nationality: string;
  stateOfOrigin: string;
  applyingForSection: AcademicSection;
  applyingForClass: string;
  academicSession: string;
  previousSchool?: string;
  lastClassCompleted?: string;
  parentFullName: string;
  parentRelationship: 'Father' | 'Mother' | 'Legal Guardian';
  parentEmail: string;
  parentPhone: string;
  residentialAddress: string;
  medicalNotes?: string;
  guardianConsent: boolean;
}

export interface ContactEnquiryPayload {
  fullName: string;
  email: string;
  phone: string;
  enquiryType: 'Admissions' | 'General' | 'Campus Tour' | 'Academics';
  subject: string;
  message: string;
}

export interface PortalUser {
  id: number;
  uid: string;
  portalId: string | null;
  email: string | null;
  displayName: string | null;
  role: UserRole;
  mustChangePassword: boolean;
}

export interface ClassmateDirectoryItem {
  id: number;
  fullName: string;
  profilePictureUrl: string | null;
  age: number | null;
  className: string;
  arm: string;
}

export interface TeacherDirectoryItem {
  id: number;
  fullName: string;
  qualification: string | null;
  profilePictureUrl: string | null;
  subjects: string[];
}
