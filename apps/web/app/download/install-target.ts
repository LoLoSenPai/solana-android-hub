import { downloadHref } from "../catalog/catalog-links";

type App = { name: string; slug: string };

export async function installTarget(
  slug: string | string[] | undefined,
  origin: string,
  findApp: (slug: string) => Promise<App | undefined>
) {
  if (typeof slug !== "string" || slug.length > 128 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
  const app = await findApp(slug);
  if (!app || app.slug !== slug) return null;
  return {
    name: app.name,
    slug: app.slug,
    downloadUrl: new URL(downloadHref(app.slug), origin).href,
    openUrl: `dapport://install/${app.slug}`
  };
}
