import { Link } from 'react-router-dom';
import { ArrowUpRight, Mail, MapPin, Phone } from 'lucide-react';
import { useSiteData } from '../context/SiteDataContext';
import { PWAInstallButton } from './PWAInstallButton';

export function Footer() {
  const { siteData, isLoading } = useSiteData();
  const { schoolInfo } = siteData;

  if (isLoading) {
    return (
      <footer className="bg-[#0F213E] text-[#FAF7F0] border-t border-[#1D355C] safe-area-bottom">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="h-5 w-40 rounded bg-white/10 animate-pulse" />
            <div className="h-3.5 w-64 rounded bg-white/10 animate-pulse" />
          </div>
          <div className="h-4 w-48 rounded bg-white/10 animate-pulse" />
        </div>
      </footer>
    );
  }

  return (
    <footer className="bg-[#0F213E] text-[#FAF7F0] border-t border-[#1D355C] safe-area-bottom">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10 lg:gap-12">
          {/* Brand Summary */}
          <div className="lg:col-span-4 space-y-4">
            <div>
              <p className="font-serif text-2xl font-semibold tracking-tight text-[#FAF7F0]">
                {schoolInfo.schoolName}
              </p>
              <p className="text-sm text-[#D6B46B] mt-1 font-medium">
                {schoolInfo.motto}
              </p>
            </div>
            <p className="text-sm text-[#CBD5E1] leading-relaxed max-w-sm">
              {schoolInfo.shortDescription}
            </p>
            <p className="text-xs text-[#94A3B8]">
              Soyoye, Abeokuta, Ogun State · Junior &amp; Senior Secondary (JSS 1 – SS 3)
            </p>
            <div className="pt-1">
              <PWAInstallButton variant="footer" />
            </div>
          </div>

          {/* Explore Links */}
          <div className="lg:col-span-2 space-y-3">
            <h3 className="font-sans text-xs font-semibold uppercase tracking-widest text-[#D6B46B]">
              School
            </h3>
            <ul className="space-y-2.5 text-sm text-[#CBD5E1]">
              <li>
                <Link to="/about" className="hover:text-white transition-colors">
                  About Us
                </Link>
              </li>
              <li>
                <Link to="/academics" className="hover:text-white transition-colors">
                  Academics
                </Link>
              </li>
              <li>
                <Link to="/admissions" className="hover:text-white transition-colors">
                  Admissions
                </Link>
              </li>
              <li>
                <Link to="/gallery" className="hover:text-white transition-colors">
                  Campus Gallery
                </Link>
              </li>
              <li>
                <Link to="/contact" className="hover:text-white transition-colors">
                  Contact Us
                </Link>
              </li>
              <li>
                <Link to="/login" className="hover:text-white transition-colors text-[#D6B46B]">
                  School Portal Login
                </Link>
              </li>
            </ul>
          </div>

          {/* Admissions & Resources */}
          <div className="lg:col-span-3 space-y-3">
            <h3 className="font-sans text-xs font-semibold uppercase tracking-widest text-[#D6B46B]">
              Admissions &amp; Resources
            </h3>
            <ul className="space-y-2.5 text-sm text-[#CBD5E1]">
              <li>
                <Link to="/admissions#apply" className="hover:text-white transition-colors">
                  Online Application Form
                </Link>
              </li>
              <li>
                <Link to="/admissions#process" className="hover:text-white transition-colors">
                  Admission Process &amp; Fees Guide
                </Link>
              </li>
              <li>
                <a
                  href="/api/resources/dlight-prospectus-2026"
                  download
                  className="inline-flex items-center gap-1.5 hover:text-white transition-colors"
                >
                  <span>Download 2026/2027 Prospectus</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </a>
              </li>
              <li>
                <a
                  href="/api/resources/academic-calendar-2026-2027"
                  download
                  className="inline-flex items-center gap-1.5 hover:text-white transition-colors"
                >
                  <span>Academic Calendar</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </a>
              </li>
            </ul>
          </div>

          {/* Contact Information */}
          <div className="lg:col-span-3 space-y-3">
            <h3 className="font-sans text-xs font-semibold uppercase tracking-widest text-[#D6B46B]">
              Campus &amp; Office
            </h3>
            <ul className="space-y-3 text-sm text-[#CBD5E1]">
              <li className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-[#D6B46B] shrink-0 mt-0.5" />
                <span>
                  {schoolInfo.address}, {schoolInfo.city}
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <Phone className="w-4 h-4 text-[#D6B46B] shrink-0" />
                <a
                  href={`tel:${schoolInfo.phone.replace(/\s+/g, '')}`}
                  className="hover:text-white transition-colors tabular-nums"
                >
                  {schoolInfo.phone}
                </a>
              </li>
              <li className="flex items-center gap-2.5">
                <Mail className="w-4 h-4 text-[#D6B46B] shrink-0" />
                <a
                  href={`mailto:${schoolInfo.admissionsEmail}`}
                  className="hover:text-white transition-colors break-all"
                >
                  {schoolInfo.admissionsEmail}
                </a>
              </li>
            </ul>
            <p className="text-xs text-[#94A3B8] pt-1">{schoolInfo.officeHoursWeekday}</p>
          </div>
        </div>

        <div className="mt-12 pt-8 border-t border-[#1D355C] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#94A3B8]">
          <p>
            © {new Date().getFullYear()} {schoolInfo.schoolName}. All rights reserved.
          </p>
          <p>Soyoye, Abeokuta, Ogun State · Co-Educational Private School</p>
        </div>
      </div>
    </footer>
  );
}
