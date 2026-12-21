export type RequestItem = { name: string; publisher: string | null; packageName: string; count: number };

export function parseRequests(data: unknown): RequestItem[] {
  if (!data || typeof data !== "object" || !("items" in data) || !Array.isArray(data.items)) return [];
  const rows: unknown[] = data.items;
  return rows.filter((item): item is RequestItem =>
    !!item && typeof item === "object" && "name" in item && typeof item.name === "string"
    && "packageName" in item && typeof item.packageName === "string"
    && "publisher" in item && (item.publisher === null || typeof item.publisher === "string")
    && "count" in item && typeof item.count === "number" && Number.isSafeInteger(item.count) && item.count >= 0
  ).slice(0, 5);
}

export function requestedPackages(names: string[], packageName: string, requested: boolean) {
  return requested ? [...new Set([...names, packageName])] : names.filter((name) => name !== packageName);
}
