import { useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSiteData } from '../context/SiteDataContext';
import { PWAInstallButton } from './PWAInstallButton';

const NAV_ITEMS = [
  { label: 'Home', to: '/' },
  { label: 'About', to: '/about' },
  { label: 'Academics', to: '/academics' },
  { label: 'Admissions', to: '/admissions' },
  { label: 'Gallery', to: '/gallery' },
  { label: 'Contact', to: '/contact' },
];

export function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const { user } = useAuth();
  const { siteData, isLoading } = useSiteData();

  useEffect(() => {
    setLogoError(false);
  }, [siteData.schoolInfo.logoUrl]);

  const logoUrl = !logoError ? siteData.schoolInfo.logoUrl : null;

  return (
    <header className="sticky top-0 z-40 bg-[#FAF7F0]/95 backdrop-blur-sm border-b border-[#E4DFD5] safe-area-top">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 sm:gap-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <Link
          to="/"
          onClick={() => setMobileOpen(false)}
          className="flex items-center gap-2.5 text-[#0F213E] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#B58D3D] rounded-sm"
        >
          {isLoading ? (
            <span
              aria-hidden="true"
              className="w-7 h-7 rounded-sm bg-[#EFEAE0] animate-pulse shrink-0"
            />
          ) : logoUrl ? (
            <img
              src={logoUrl}
              alt={`${siteData.schoolInfo.schoolName} crest`}
              onError={() => setLogoError(true)}
              className="w-8 h-8 object-contain rounded-sm shrink-0"
            />
          ) : (
            <svg
              aria-hidden="true"
              viewBox="0 0 32 32"
              className="w-7 h-7 shrink-0 text-[#0F213E]"
              fill="none"
            >
              <path
                d="M5 5.5C5 4.67 5.67 4 6.5 4H25.5C26.33 4 27 4.67 27 5.5V16.5C27 22.8 21.8 26.8 16 28.5C10.2 26.8 5 22.8 5 16.5V5.5Z"
                stroke="currentColor"
                strokeWidth="1.8"
              />
              <path d="M16 9V22" stroke="#B58D3D" strokeWidth="1.8" strokeLinecap="round" />
              <path d="M10.5 13.5H21.5" stroke="#B58D3D" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          )}
          <span className="font-serif text-xl font-semibold tracking-tight">
            {siteData.schoolInfo.schoolName}
          </span>
        </Link>

        {/* Zone 2: Clean Single-Line Navigation Links */}
        <nav aria-label="Primary navigation" className="hidden lg:flex items-center gap-6">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 py-1 border-b-2 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#B58D3D] ${
                  isActive
                    ? 'text-[#0F213E] border-[#B58D3D]'
                    : 'text-[#475569] border-transparent hover:text-[#0F213E] hover:border-[#E4DFD5]'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        {/* Zone 3: Install App, Portal & Apply Actions + Mobile Menu Trigger */}
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton variant="navbar" />

          <Link
            to={user ? '/portal' : '/login'}
            className="hidden sm:inline-flex items-center justify-center min-h-[38px] px-4 py-2 text-sm font-semibold text-[#0F213E] bg-white hover:bg-[#EFEAE0] border border-[#CBD5E1] rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B58D3D]"
          >
            {user ? 'Open Portal' : 'Portal Login'}
          </Link>

          <Link
            to="/admissions#apply"
            className="hidden sm:inline-flex items-center justify-center min-h-[38px] px-4 py-2 text-sm font-semibold text-[#FAF7F0] bg-[#0F213E] hover:bg-[#19335D] rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B58D3D]"
          >
            Apply Now
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="lg:hidden inline-flex items-center justify-center w-11 h-11 rounded-md text-[#0F213E] hover:bg-[#EFEAE0] transition-colors focus-visible:outline-2 focus-visible:outline-[#B58D3D]"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden bg-[#FAF7F0] border-t border-[#E4DFD5] px-4 py-4 space-y-1"
        >
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `block px-3 py-3 text-base font-medium rounded-md transition-colors ${
                  isActive
                    ? 'bg-[#EFEAE0] text-[#0F213E]'
                    : 'text-[#475569] hover:bg-[#EFEAE0]/60 hover:text-[#0F213E]'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
          <div className="pt-3 border-t border-[#E4DFD5] space-y-2">
            <PWAInstallButton variant="mobile-menu" onAction={() => setMobileOpen(false)} />
            <Link
              to={user ? '/portal' : '/login'}
              onClick={() => setMobileOpen(false)}
              className="flex items-center justify-center w-full min-h-[44px] px-5 py-3 text-sm font-semibold text-[#0F213E] bg-white border border-[#CBD5E1] hover:bg-[#EFEAE0] rounded-md transition-colors"
            >
              {user ? 'Open Portal' : 'Portal Login'}
            </Link>
            <Link
              to="/admissions#apply"
              onClick={() => setMobileOpen(false)}
              className="flex items-center justify-center w-full min-h-[44px] px-5 py-3 text-sm font-semibold text-[#FAF7F0] bg-[#0F213E] hover:bg-[#19335D] rounded-md transition-colors"
            >
              Apply Now
            </Link>
          </div>
        </nav>
      )}
    </header>
  );
}
