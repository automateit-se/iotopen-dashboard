import { useMemo } from 'react';
import qrcode from 'qrcode-generator';
import { appUrl } from '../api/config.js';

const QUIET = 4; // modules of white around the code, as the standard asks
const LOGO = 0.22; // the logo's share of the code's width; error correction H tolerates it

/** The dark modules of a text as a QR code (error correction H, so a logo can cover the middle). */
export function qrModules(text) {
  const q = qrcode(0, 'H');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  const dark = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) dark.push([r, c]);
  return { n, dark };
}

/** The modules hidden behind the logo are left out, so it sits on white. */
const logoBox = (n) => {
  const size = Math.ceil(n * LOGO);
  const at = Math.floor((n - size) / 2);
  return { at, size };
};

/** A QR code with the IoT Open icon in the middle. */
export function QrCode({ text, size = 260, label = 'QR-kod' }) {
  const { n, dark, box } = useMemo(() => {
    const m = qrModules(text);
    const b = logoBox(m.n);
    const inLogo = ([r, c]) => r >= b.at - 1 && r < b.at + b.size + 1 && c >= b.at - 1 && c < b.at + b.size + 1;
    return { ...m, dark: m.dark.filter((d) => !inLogo(d)), box: b };
  }, [text]);
  const total = n + QUIET * 2;
  const path = dark.map(([r, c]) => `M${c + QUIET} ${r + QUIET}h1v1h-1z`).join('');
  return (
    <svg className="qr" width={size} height={size} viewBox={`0 0 ${total} ${total}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={total} height={total} fill="#ffffff" />
      <path d={path} fill="#0d3e53" />
      <image href={appUrl('favicon.svg')} x={box.at + QUIET} y={box.at + QUIET} width={box.size} height={box.size} />
    </svg>
  );
}

/** The QR code as a PNG file (for printing or sending), drawn at `px` pixels. */
export async function qrPng(text, px = 1024) {
  const { n, dark } = qrModules(text);
  const b = logoBox(n);
  const total = n + QUIET * 2;
  const scale = px / total;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = px;
  const g = canvas.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, px, px);
  g.fillStyle = '#0d3e53';
  for (const [r, c] of dark) {
    if (r >= b.at - 1 && r < b.at + b.size + 1 && c >= b.at - 1 && c < b.at + b.size + 1) continue;
    g.fillRect(Math.floor((c + QUIET) * scale), Math.floor((r + QUIET) * scale), Math.ceil(scale), Math.ceil(scale));
  }
  const img = new Image();
  img.src = appUrl('favicon.svg');
  await img.decode().catch(() => {});
  if (img.naturalWidth || img.width) g.drawImage(img, (b.at + QUIET) * scale, (b.at + QUIET) * scale, b.size * scale, b.size * scale);
  return new Promise((res) => canvas.toBlob(res, 'image/png'));
}
