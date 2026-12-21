import type { Metadata } from "next";
import Link from "next/link";
import { hubConfig } from "@/server/runtime";

export const metadata: Metadata = {
  title: "Publisher distribution terms",
  description: "The authorization publishers grant when listing an Android release on Dapport."
};

export default function DistributionTermsPage() {
  return (
    <main className="legal-page">
      <section className="hero compact">
        <p className="eyebrow">Publisher distribution authorization</p>
        <h1>Dapport distribution terms</h1>
        <p>Version {hubConfig.consentTermsVersion}</p>
      </section>

      <article className="panel legal-copy">
        <h2>What you authorize</h2>
        <p>By signing Dapport&apos;s distribution consent message for an App NFT, you authorize Dapport to list that app, use its public publisher-provided metadata and artwork, facilitate installation of its published Android APK, and monitor future Release NFTs for updates.</p>

        <h2>What you keep</h2>
        <p>You keep ownership of your app, intellectual property, signing keys, NFTs, accounts, funds, and hosting. This is a non-exclusive, worldwide, revocable permission limited to operating the Dapport catalogue and Android installation flow.</p>

        <h2>Your confirmations</h2>
        <p>You confirm that you control the App NFT authority used for the claim, may distribute the APK and supplied content, and that the release metadata accurately identifies the package, version, hash, signing certificate, permissions, and download location.</p>

        <h2>Validation and publication</h2>
        <p>Dapport may temporarily download an APK to an ephemeral validator and to a user&apos;s Android device. Publication is conditional on metadata and binary checks. Dapport may reject, quarantine, suspend, or withdraw a release that fails those checks, conflicts with policy, or presents a security, legal, or operational risk.</p>

        <h2>Automatic publication</h2>
        <p>New authorizations cover the current release and future updates for this app. Dapport may publish a version automatically only after confirming that version in the official Solana Mobile dApp Store catalogue and completing its own metadata and APK checks. Creating a Release NFT alone does not qualify a version for publication.</p>
        <p>If you previously chose manual publication, each release waits for you to publish it. You can switch by signing in the publisher workspace or by separately confirming automatic distribution with Dapport. A separate confirmation applies only to the existing authorization for that app. Removing the app ends both permissions.</p>

        <h2>Revocation</h2>
        <p>You may revoke permission at any time by choosing Remove in the publisher workspace and confirming removal. Dapport removes the listing and stops distributing updates. This does not remove copies users already installed or affect files held by third-party hosting providers.</p>

        <h2>Relationship to Solana Mobile</h2>
        <p>Dapport is an independent service. It may read public publishing data to find your app and verify your authority before you sign. Distribution on Dapport requires your separate consent. Solana Mobile does not operate or endorse Dapport.</p>

        <p className="legal-return"><Link href="/publisher">Return to the publisher workspace</Link></p>
      </article>
    </main>
  );
}
