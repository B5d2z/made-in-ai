const IMAGE_DATA = /^data:image\/(?:png|jpe?g|webp|gif|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/i;

export function isLogoData(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 8_000_000 && IMAGE_DATA.test(value);
}

export async function logoPng(source: string): Promise<string> {
  const image = new Image();
  image.src = source;
  try { await image.decode(); }
  catch { throw new Error('الملف المختار ليس صورة شعار صالحة.'); }
  const size = 256;
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx || !w || !h) throw new Error('الملف المختار ليس صورة شعار صالحة.');
  const scale = size / Math.max(w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, (size - w * scale) / 2, (size - h * scale) / 2, w * scale, h * scale);
  return canvas.toDataURL('image/png');
}
