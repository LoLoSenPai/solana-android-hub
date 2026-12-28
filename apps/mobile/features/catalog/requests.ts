import { projectHandle, storeIcon } from "@hub/api-client";
import type { BrowseCategory } from "./discovery";

export type RequestItem = {
  name: string;
  publisher: string | null;
  packageName: string;
  count: number;
  iconUrl?: string | undefined;
  xHandle?: string | undefined;
};

const packagePattern = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/;

function isLabel(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= 255 && !/\p{Cc}/u.test(value);
}

export function parseRequests(data: unknown, category: BrowseCategory = "all"): RequestItem[] {
  if (!data || typeof data !== "object" || !("items" in data) || !Array.isArray(data.items)) return [];
  const rows: unknown[] = data.items;
  return rows.slice(0, 20).flatMap((item) => {
    if (!item || typeof item !== "object" || !("name" in item) || !isLabel(item.name)
      || !("packageName" in item) || !isLabel(item.packageName) || !packagePattern.test(item.packageName)
      || !("count" in item) || typeof item.count !== "number" || !Number.isSafeInteger(item.count) || item.count < 0
      || (category !== "all" && (!("category" in item) || item.category !== category))) return [];
    return [{
      name: item.name, packageName: item.packageName, count: item.count,
      publisher: "publisher" in item && isLabel(item.publisher) ? item.publisher : null,
      xHandle: "xHandle" in item ? projectHandle(item.xHandle) : undefined,
      iconUrl: "iconUrl" in item ? storeIcon(item.iconUrl) : undefined
    }];
  });
}

export function nextRequestOffset(data: unknown, offset: number): number | null {
  if (!data || typeof data !== "object" || !("nextOffset" in data)) return null;
  return data.nextOffset === offset + 20 ? data.nextOffset : null;
}

export function requestSuggestions(items: readonly RequestItem[], available: readonly string[]) {
  const seen = new Set(available);
  return items.filter(({ packageName }) => {
    if (seen.has(packageName)) return false;
    seen.add(packageName);
    return true;
  });
}

export function requestedPackages(names: string[], packageName: string, requested: boolean) {
  return requested ? [...new Set([...names, packageName])] : names.filter((name) => name !== packageName);
}
