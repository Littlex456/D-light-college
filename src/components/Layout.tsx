import React, { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useSiteData } from '../context/SiteDataContext';
import { AnnouncementBanner } from './AnnouncementBanner';
import { Footer } from './Footer';
import { Navbar } from './Navbar';
import { OfflineIndicator } from './OfflineIndicator';

function PublicPageSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite" className="w-full">
      <span className="sr-only">Loading latest school information...</span>
      <section className="bg-[#0F213E] text-[#FAF7F0] py-20 sm:py-28 border-b border-[#1D355C]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl space-y-5 animate-pulse">
            <div className="h-3.5 w-56 rounded bg-white/15" />
            <div className="h-12 w-full max-w-xl rounded bg-white/15" />
            <div className="h-12 w-3/4 rounded bg-white/15" />
            <div className="h-4 w-full max-w-lg rounded bg-white/10" />
            <div className="h-4 w-5/6 max-w-md rounded bg-white/10" />
            <div className="pt-3 flex gap-4">
              <div className="h-11 w-40 rounded-md bg-[#C59B43]/40" />
              <div className="h-11 w-36 rounded-md bg-white/15" />
            </div>
          </div>
        </div>
      </section>

      <section className="py-16 sm:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-3 gap-8 animate-pulse">
          {[1, 2, 3].map((item) => (
            <div
              key={item}
              className="bg-white border border-[#E4DFD5] rounded-lg overflow-hidden p-5 space-y-4"
            >
              <div className="w-full aspect-[4/3] rounded bg-[#EFEAE0]" />
              <div className="h-5 w-2/3 rounded bg-[#EFEAE0]" />
              <div className="h-4 w-full rounded bg-[#EFEAE0]/80" />
              <div className="h-4 w-4/5 rounded bg-[#EFEAE0]/80" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  const { pathname, hash } = useLocation();
  const { isLoading } = useSiteData();
  const bypassSiteDataWait =
    pathname === '/login' || pathname === '/change-password' || pathname === '/offline';

  useEffect(() => {
    if (hash) {
      const target = document.getElementById(hash.slice(1));
      if (target) {
        target.scrollIntoView({ behavior: 'smooth' });
        return;
      }
    }
    window.scrollTo(0, 0);
  }, [pathname, hash]);

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF7F0] text-[#0F213E]">
      <OfflineIndicator />
      <AnnouncementBanner />
      <Navbar />
      <main className="flex-1">
        {isLoading && !bypassSiteDataWait ? <PublicPageSkeleton /> : children}
      </main>
      <Footer />
    </div>
  );
}
