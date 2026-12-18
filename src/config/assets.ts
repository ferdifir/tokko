export function resolveAssetUrl(path: string): string {
  return new URL(path.replace(/^\//, ''), document.baseURI).href;
}

export function formatIDR(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}
