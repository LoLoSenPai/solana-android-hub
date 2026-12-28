import type { Metadata } from "next";
import { hubConfig } from "@/server/runtime";
import { isPublisherOnboardingEnabled } from "@/server/publisher-availability";
import { PublisherClient } from "./PublisherClient";
import { PublisherLanding } from "./PublisherLanding";
import styles from "./PublisherLanding.module.css";

export const metadata: Metadata = {
  title: "For publishers",
  description: "List your Solana app on Dapport, manage Android releases and edit your public publisher profile.",
  alternates: { canonical: "/publisher" }
};

export default async function PublisherPage({ searchParams }: { searchParams: Promise<{ package?: string | string[] }> }) {
  const onboardingEnabled = isPublisherOnboardingEnabled(hubConfig.heliusApiKey);
  const query = (await searchParams).package;
  const previewPackage = typeof query === "string" ? query.trim() : "";

  return (
    <main className={styles.page}>
      {onboardingEnabled
        ? <PublisherClient termsVersion={hubConfig.consentTermsVersion} previewPackage={previewPackage} hubOrigin={hubConfig.hubOrigin} />
        : <PublisherLanding previewPackage={previewPackage} />}
    </main>
  );
}
