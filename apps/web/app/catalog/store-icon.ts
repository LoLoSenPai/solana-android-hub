// Only the public asset paths used by the store. Never forward a tracker
// URL with credentials, a query string, or another origin to the optimizer.
const asset = /^https:\/\/solanaappstore\.com\/(?:a\/[a-f0-9]{64}\.(?:png|jpe?g|webp)|(?:i\/)?[a-zA-Z0-9_-]{43}(?:\.(?:png|jpe?g|webp))?)$/;

export function storeIcon(value: unknown): string | undefined {
  return typeof value === "string" && asset.test(value) ? value : undefined;
}
