import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { X } from 'lucide-react';
import { useSiteData } from '../context/SiteDataContext';

export function AnnouncementBanner() {
  const { siteData, isLoading } = useSiteData();
  const location = useLocation();
  const [barDismissed, setBarDismissed] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  const bannerNotice =
    !isLoading
      ? siteData.announcements.find((item) => item.isBanner) ||
        siteData.announcements.find((item) => item.priority === 'urgent') ||
        null
      : null;

  const storageKey = bannerNotice ? `dlc_popup_dismissed_${bannerNotice.id}` : '';
  const isPublicPage = !location.pathname.startsWith('/portal') && location.pathname !== '/login';

  useEffect(() => {
    if (isLoading || !bannerNotice || !bannerNotice.isBanner || !isPublicPage) {
      setModalOpen(false);
      return;
    }
    try {
      const seen = sessionStorage.getItem(storageKey);
      if (!seen) {
        setModalOpen(true);
      }
    } catch {
      // sessionStorage unavailable
    }
  }, [isLoading, bannerNotice, isPublicPage, storageKey]);

  function closePopupModal() {
    setModalOpen(false);
    if (storageKey) {
      try {
        sessionStorage.setItem(storageKey, '1');
      } catch {
        // ignore storage errors
      }
    }
  }

  if (isLoading || !bannerNotice || barDismissed) {
    return null;
  }

  return (
    <>
      <div className="bg-[#0F213E] text-[#FAF7F0] border-b border-[#1D355C]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between gap-4 text-xs sm:text-sm">
          <div className="flex items-center gap-3 min-w-0">
            {bannerNotice.priority && bannerNotice.priority !== 'normal' && (
              <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-[#B58D3D] text-[#0F213E] rounded-sm shrink-0">
                {bannerNotice.priority}
              </span>
            )}
            <span className="font-semibold text-[#D6B46B] whitespace-nowrap shrink-0">
              {bannerNotice.category} Notice
            </span>
            <span className="text-[#94A3B8]" aria-hidden="true">
              /
            </span>
            <p className="truncate text-[#E2E8F0]">{bannerNotice.title}</p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="text-xs font-semibold text-[#D6B46B] hover:text-[#FAF7F0] underline underline-offset-4 whitespace-nowrap cursor-pointer"
            >
              Read Notice
            </button>
            <button
              type="button"
              onClick={() => {
                setBarDismissed(true);
                closePopupModal();
              }}
              aria-label="Dismiss announcement notice"
              className="p-1 text-[#94A3B8] hover:text-white rounded transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="notice-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F213E]/65 backdrop-blur-xs"
        >
          <div className="bg-white border border-[#E4DFD5] rounded-lg max-w-xl w-full p-6 sm:p-8 shadow-xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {bannerNotice.priority && bannerNotice.priority !== 'normal' && (
                    <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-[#0F213E] text-[#FAF7F0] rounded-sm">
                      {bannerNotice.priority} Priority
                    </span>
                  )}
                  <p className="text-xs font-medium text-[#64748B]">
                    {bannerNotice.category} · Published{' '}
                    <span className="font-mono tabular-nums">{bannerNotice.publishedAt}</span>
                  </p>
                </div>
                <h2
                  id="notice-modal-title"
                  className="font-serif text-2xl font-semibold text-[#0F213E]"
                >
                  {bannerNotice.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={closePopupModal}
                aria-label="Close notice"
                className="p-2 text-[#64748B] hover:text-[#0F213E] rounded-md hover:bg-[#FAF7F0] transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {bannerNotice.imageUrl && (
              <img
                src={bannerNotice.imageUrl}
                alt={bannerNotice.title}
                className="w-full max-h-56 object-cover rounded-md border border-[#E4DFD5]"
              />
            )}

            <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
              {bannerNotice.body}
            </p>

            <div className="pt-4 border-t border-[#E4DFD5] flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                onClick={closePopupModal}
                className="px-4 py-2 text-sm font-medium text-[#475569] hover:text-[#0F213E] rounded-md border border-[#E4DFD5] transition-colors cursor-pointer"
              >
                Dismiss
              </button>
              <Link
                to="/admissions#apply"
                onClick={closePopupModal}
                className="px-5 py-2 text-sm font-semibold text-[#FAF7F0] bg-[#0F213E] hover:bg-[#19335D] rounded-md transition-colors"
              >
                Start Admission Form
              </Link>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
