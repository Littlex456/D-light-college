import React, { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { AnnouncementBanner } from './AnnouncementBanner';
import { Footer } from './Footer';
import { Navbar } from './Navbar';
import { OfflineIndicator } from './OfflineIndicator';

export function Layout({ children }: { children: React.ReactNode }) {
  const { pathname, hash } = useLocation();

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
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}
