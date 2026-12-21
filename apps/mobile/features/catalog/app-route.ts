export function appSlugFromRoute(value: string | readonly string[] | undefined): string | null {
  return typeof value === "string" && /^[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?$/u.test(value) ? value : null;
}
