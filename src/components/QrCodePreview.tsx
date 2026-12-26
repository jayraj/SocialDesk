import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface QrCodePreviewProps {
  value: string;
  size?: number;
  alt?: string;
  className?: string;
}

export const QrCodePreview: React.FC<QrCodePreviewProps> = ({
  value,
  size = 180,
  alt = 'Payment QR code',
  className = '',
}) => {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    const trimmed = value.trim();
    if (!trimmed) {
      setDataUrl('');
      return;
    }

    const opts = {
      width: size * 2,
      margin: 2,
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
    };

    QRCode.toDataURL(trimmed, { ...opts, errorCorrectionLevel: 'M' })
      .catch(() => QRCode.toDataURL(trimmed, { ...opts, errorCorrectionLevel: 'L' }))
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-center text-[11px] text-[#64748B] ${className}`}
      >
        No QR data
      </div>
    );
  }

  return (
    <img
      src={dataUrl}
      alt={alt}
      width={size}
      height={size}
      className={`rounded-lg border border-[#E2E8F0] bg-white ${className}`}
    />
  );
};
