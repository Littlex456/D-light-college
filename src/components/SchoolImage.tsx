import { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';

interface SchoolImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
}

export function SchoolImage({ src, alt, className = '', fallbackTitle }: SchoolImageProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (hasError || !src) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#0F213E] via-[#172F54] to-[#233E68] text-[#FAF7F0] p-6 text-center ${className}`}
      >
        <BookOpen className="w-8 h-8 text-[#C59B43] mb-3" strokeWidth={1.5} />
        <p className="font-serif text-base font-medium tracking-wide max-w-xs">
          {fallbackTitle || alt}
        </p>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={className}
    />
  );
}
