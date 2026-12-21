import { listCatalog } from "../server/catalog-service";
import { CatalogClient } from "./catalog/CatalogClient";
import { toCatalogListing } from "./catalog/catalog-listings";
import { CatalogueExperience } from "./components/CatalogueExperience";
import styles from "./catalog/Home.module.css";

export const dynamic = "force-dynamic";

export default async function CataloguePage() {
  const apps = await listCatalog({ channel: "approved" });
  return (
    <main className={styles.page}>
      <CatalogClient apps={apps.map(toCatalogListing)} intro={<CatalogueExperience />} />
    </main>
  );
}
