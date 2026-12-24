import type { CollegeBrandingAssets } from '../types/domain';

const BRANDING_CACHE_PREFIX = 'hed_college_branding_v1::';
const MAX_DATA_URL_LENGTH = 42_000;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']);

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode the selected image file.'));
    img.src = src;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Unable to read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });
}

function validateImageFile(file: File): void {
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new Error('Please upload a PNG, JPG, WebP, or SVG image file.');
  }
  if (file.size > 6 * 1024 * 1024) {
    throw new Error('Image file is too large (max 6 MB).');
  }
}

/**
 * Resizes and optimizes a college logo so it looks sharp inside the DMC header
 * and stays strictly within Google Sheets' 50,000-character cell limit.
 */
export async function processCollegeLogoFile(file: File): Promise<string> {
  validateImageFile(file);
  const rawUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(rawUrl);
  const natW = img.naturalWidth || img.width || 220;
  const natH = img.naturalHeight || img.height || 220;

  const sizeSteps = [220, 180, 150, 128];
  for (const maxDim of sizeSteps) {
    const scale = Math.min(maxDim / natW, maxDim / natH, 1);
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas image processing is unavailable in this browser.');
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);

    // Prefer PNG first to preserve transparent logo backgrounds
    const pngUrl = canvas.toDataURL('image/png');
    if (pngUrl.length <= MAX_DATA_URL_LENGTH) return pngUrl;

    // Fallback to high-quality WebP or white-backed JPEG if PNG is heavy
    const webpUrl = canvas.toDataURL('image/webp', 0.88);
    if (webpUrl.startsWith('data:image/webp') && webpUrl.length <= MAX_DATA_URL_LENGTH) {
      return webpUrl;
    }

    const jpgCanvas = document.createElement('canvas');
    jpgCanvas.width = w;
    jpgCanvas.height = h;
    const jctx = jpgCanvas.getContext('2d');
    if (jctx) {
      jctx.fillStyle = '#FFFFFF';
      jctx.fillRect(0, 0, w, h);
      jctx.drawImage(canvas, 0, 0);
      const jpgUrl = jpgCanvas.toDataURL('image/jpeg', 0.86);
      if (jpgUrl.length <= MAX_DATA_URL_LENGTH) return jpgUrl;
    }
  }

  throw new Error('Could not compress logo under storage limit. Please try a simpler PNG or JPG.');
}

/**
 * Optimizes an uploaded handwritten signature image:
 * - Removes light/white paper backgrounds so the signature blends cleanly onto the DMC
 * - Auto-crops blank margins around the ink
 * - Preserves crisp ink color (dark navy/black/blue)
 * - Keeps the resulting PNG strictly under Google Sheets' cell limit
 */
export async function processSignatureFile(file: File): Promise<string> {
  validateImageFile(file);
  const rawUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(rawUrl);
  const natW = img.naturalWidth || img.width || 400;
  const natH = img.naturalHeight || img.height || 150;

  // First draw onto a working canvas for background cleaning & auto-crop
  const workScale = Math.min(600 / natW, 240 / natH, 1);
  const workW = Math.max(1, Math.round(natW * workScale));
  const workH = Math.max(1, Math.round(natH * workScale));
  const work = document.createElement('canvas');
  work.width = workW;
  work.height = workH;
  const wctx = work.getContext('2d');
  if (!wctx) throw new Error('Canvas image processing is unavailable in this browser.');
  wctx.drawImage(img, 0, 0, workW, workH);

  const imgData = wctx.getImageData(0, 0, workW, workH);
  const d = imgData.data;

  // Sample average border brightness so slightly gray/cream phone photos still clean up properly
  let borderLumSum = 0;
  let borderCount = 0;
  for (let x = 0; x < workW; x += Math.max(1, Math.floor(workW / 40))) {
    for (const y of [0, workH - 1]) {
      const idx = (y * workW + x) * 4;
      if (d[idx + 3] > 200) {
        borderLumSum += 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
        borderCount += 1;
      }
    }
  }
  const hasOpaquePaper = borderCount > 4 && borderLumSum / borderCount > 155;
  const paperThreshold = hasOpaquePaper
    ? Math.max(140, Math.min(225, borderLumSum / borderCount - 28))
    : 225;

  let minX = workW;
  let minY = workH;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < workH; y++) {
    for (let x = 0; x < workW; x++) {
      const idx = (y * workW + x) * 4;
      const a = d[idx + 3];
      if (a < 25) {
        d[idx + 3] = 0;
        continue;
      }
      const r = d[idx];
      const g = d[idx + 1];
      const b = d[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxCh = Math.max(r, g, b);
      const minCh = Math.min(r, g, b);
      const sat = maxCh - minCh;

      // Remove light neutral paper background while preserving colored stamps / blue-ink signatures
      if (hasOpaquePaper && lum >= paperThreshold && sat < 36) {
        d[idx + 3] = 0;
      } else if (hasOpaquePaper && lum > paperThreshold - 28 && sat < 28) {
        // Soft feather near ink edges
        const ratio = Math.max(0, Math.min(1, (paperThreshold - lum) / 28));
        d[idx + 3] = Math.round(a * ratio);
      }

      if (d[idx + 3] > 30) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  wctx.putImageData(imgData, 0, 0);

  // Fallback to full canvas if image was already mostly empty/uniform
  if (maxX <= minX || maxY <= minY) {
    minX = 0;
    minY = 0;
    maxX = workW - 1;
    maxY = workH - 1;
  } else {
    const pad = 6;
    minX = Math.max(0, minX - pad);
    minY = Math.max(0, minY - pad);
    maxX = Math.min(workW - 1, maxX + pad);
    maxY = Math.min(workH - 1, maxY + pad);
  }

  const cropW = Math.max(1, maxX - minX + 1);
  const cropH = Math.max(1, maxY - minY + 1);

  const steps: Array<[number, number]> = [
    [380, 120],
    [320, 100],
    [260, 84],
    [220, 72],
  ];
  for (const [maxW, maxH] of steps) {
    const scale = Math.min(maxW / cropW, maxH / cropH, 1);
    const outW = Math.max(1, Math.round(cropW * scale));
    const outH = Math.max(1, Math.round(cropH * scale));
    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const octx = out.getContext('2d');
    if (!octx) throw new Error('Canvas image processing is unavailable.');
    octx.clearRect(0, 0, outW, outH);
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(work, minX, minY, cropW, cropH, 0, 0, outW, outH);

    const pngUrl = out.toDataURL('image/png');
    if (pngUrl.length <= MAX_DATA_URL_LENGTH) return pngUrl;

    const webpUrl = out.toDataURL('image/webp', 0.85);
    if (webpUrl.startsWith('data:image/webp') && webpUrl.length <= MAX_DATA_URL_LENGTH) {
      return webpUrl;
    }
  }

  throw new Error('Signature image is too detailed to fit storage limit. Please upload a clearer cropped signature.');
}

export function readCachedCollegeBranding(collegeId: string): CollegeBrandingAssets | null {
  if (!collegeId) return null;
  try {
    const raw = window.localStorage.getItem(`${BRANDING_CACHE_PREFIX}${collegeId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CollegeBrandingAssets;
    if (!parsed || parsed.college_id !== collegeId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedCollegeBranding(branding: CollegeBrandingAssets): void {
  if (!branding?.college_id) return;
  try {
    const hasAny =
      Boolean(branding.logo_data_url) ||
      Boolean(branding.controller_signature_data_url) ||
      Boolean(branding.principal_signature_data_url);
    if (!hasAny) {
      window.localStorage.removeItem(`${BRANDING_CACHE_PREFIX}${branding.college_id}`);
      return;
    }
    window.localStorage.setItem(
      `${BRANDING_CACHE_PREFIX}${branding.college_id}`,
      JSON.stringify(branding)
    );
  } catch {
    // Ignore localStorage quota errors
  }
}
