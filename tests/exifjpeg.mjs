// Primi byte di un JPEG con la data EXIF, per le prove (Passo 21). `le` = ordine dei byte little endian.
export function exifJpeg(date, { le = true } = {}) {
  const u16 = (n) => (le ? [n & 255, n >> 8] : [n >> 8, n & 255]);
  const u32 = (n) => (le ? [n & 255, (n >> 8) & 255, n >> 16, 0] : [0, n >> 16, (n >> 8) & 255, n & 255]);
  const dir = (tag, type, count, value) => [...u16(1), ...u16(tag), ...u16(type), ...u32(count), ...u32(value), ...u32(0)];
  const tiff = [...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...dir(0x8769, 4, 1, 26), ...dir(0x9003, 2, 20, 44), ...[...date].map((c) => c.charCodeAt(0)), 0];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = body.length + 2;
  return [0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...body];
}
