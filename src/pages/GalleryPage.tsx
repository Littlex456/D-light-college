import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { SchoolImage } from '../components/SchoolImage';
import { useSiteData } from '../context/SiteDataContext';
import { GalleryCategory } from '../types/school';

const CATEGORIES: GalleryCategory[] = [
  'All',
  'Campus',
  'Junior Secondary',
  'Senior Secondary',
  'STEM & Labs',
];

export function GalleryPage() {
  const { siteData } = useSiteData();
  const [activeCategory, setActiveCategory] = useState<GalleryCategory>('All');
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  const filteredItems =
    activeCategory === 'All'
      ? siteData.gallery
      : siteData.gallery.filter((item) => item.category === activeCategory);

  useEffect(() => {
    if (selectedIndex === null) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setSelectedIndex(null);
      } else if (e.key === 'ArrowRight') {
        setSelectedIndex((prev) =>
          prev === null ? null : (prev + 1) % filteredItems.length
        );
      } else if (e.key === 'ArrowLeft') {
        setSelectedIndex((prev) =>
          prev === null
            ? null
            : (prev - 1 + filteredItems.length) % filteredItems.length
        );
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedIndex, filteredItems.length]);

  const activePhoto = selectedIndex !== null ? filteredItems[selectedIndex] : null;

  return (
    <div>
      {/* Header */}
      <section className="bg-[#0F213E] text-[#FAF7F0] py-16 sm:py-24 border-b border-[#1D355C]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl space-y-4">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#D6B46B]">
            Campus Life
          </p>
          <h1 className="font-serif text-4xl sm:text-5xl font-semibold text-[#FAF7F0]">
            School Photography &amp; Gallery
          </h1>
          <p className="text-base sm:text-lg text-[#CBD5E1] leading-relaxed">
            Explore everyday learning across our Junior and Senior Secondary classrooms, science
            laboratories, and campus spaces in Soyoye, Abeokuta, Ogun State.
          </p>
        </div>
      </section>

      {/* Filter & Grid */}
      <section className="py-14 sm:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          {/* Interactive Category Filter Controls */}
          <div
            role="tablist"
            aria-label="Filter gallery by category"
            className="flex flex-wrap items-center gap-2 p-1.5 bg-[#EFEAE0] rounded-lg w-fit border border-[#E4DFD5]"
          >
            {CATEGORIES.map((category) => {
              const isSelected = activeCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => {
                    setActiveCategory(category);
                    setSelectedIndex(null);
                  }}
                  className={`px-4 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    isSelected
                      ? 'bg-[#0F213E] text-[#FAF7F0] shadow-xs'
                      : 'text-[#475569] hover:text-[#0F213E]'
                  }`}
                >
                  {category}
                </button>
              );
            })}
          </div>

          {filteredItems.length === 0 ? (
            <div className="bg-white border border-[#E4DFD5] rounded-lg p-12 text-center space-y-2">
              <p className="font-serif text-xl font-medium text-[#0F213E]">
                No photographs in this category yet
              </p>
              <p className="text-sm text-[#64748B]">
                Select another category above to view more campus scenes.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8">
              {filteredItems.map((item, idx) => (
                <article
                  key={item.id}
                  className="bg-white border border-[#E4DFD5] rounded-lg overflow-hidden flex flex-col"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedIndex(idx)}
                    aria-label={`Preview ${item.title}`}
                    className="group relative overflow-hidden text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#B58D3D]"
                  >
                    <SchoolImage
                      src={item.imageUrl}
                      alt={item.title}
                      fallbackTitle={item.title}
                      className="w-full aspect-[4/3] object-cover group-hover:scale-[1.03] transition-transform duration-300"
                    />
                  </button>
                  <div className="p-5 space-y-1.5 flex-1">
                    <p className="text-xs font-medium text-[#8A651D]">{item.category}</p>
                    <h2 className="font-serif text-xl font-semibold text-[#0F213E]">
                      {item.title}
                    </h2>
                    <p className="text-sm text-[#475569] leading-relaxed">{item.caption}</p>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Lightbox Modal */}
      {activePhoto && selectedIndex !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activePhoto.title}
          className="fixed inset-0 z-50 bg-[#0B182E]/90 backdrop-blur-xs flex items-center justify-center p-4 sm:p-8"
        >
          <div className="relative max-w-4xl w-full bg-white rounded-lg overflow-hidden border border-[#E4DFD5] shadow-2xl">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E4DFD5]">
              <div>
                <p className="text-xs font-medium text-[#8A651D]">
                  {activePhoto.category} ·{' '}
                  <span className="font-mono tabular-nums">
                    {selectedIndex + 1} / {filteredItems.length}
                  </span>
                </p>
                <h3 className="font-serif text-lg sm:text-xl font-semibold text-[#0F213E]">
                  {activePhoto.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedIndex(null)}
                aria-label="Close image preview"
                className="p-2 text-[#64748B] hover:text-[#0F213E] rounded-md hover:bg-[#FAF7F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="relative bg-[#0F213E]">
              <SchoolImage
                src={activePhoto.imageUrl}
                alt={activePhoto.title}
                fallbackTitle={activePhoto.title}
                className="w-full max-h-[65vh] object-contain mx-auto"
              />
              {filteredItems.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedIndex(
                        (selectedIndex - 1 + filteredItems.length) % filteredItems.length
                      )
                    }
                    aria-label="Previous photograph"
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/90 hover:bg-white text-[#0F213E] flex items-center justify-center shadow-md cursor-pointer"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedIndex((selectedIndex + 1) % filteredItems.length)
                    }
                    aria-label="Next photograph"
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/90 hover:bg-white text-[#0F213E] flex items-center justify-center shadow-md cursor-pointer"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>

            <div className="px-6 py-4 bg-[#FAF7F0] border-t border-[#E4DFD5]">
              <p className="text-sm text-[#475569]">{activePhoto.caption}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
