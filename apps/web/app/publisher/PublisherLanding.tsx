"use client";

import Form from "next/form";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { ArrowRight } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { CheckCircle } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { MinusCircle } from "@phosphor-icons/react/dist/csr/MinusCircle";
import { Question } from "@phosphor-icons/react/dist/csr/Question";
import { Wallet } from "@phosphor-icons/react/dist/csr/Wallet";
import { X } from "@phosphor-icons/react/dist/csr/X";
import artwork from "../../public/publisher-hero.webp";
import { appHref } from "../catalog/catalog-links";
import { StoreIcon } from "../components/StoreIcon";
import { loadListingPreview, type ListingPreview } from "./publisher-preview";
import styles from "./PublisherLanding.module.css";

const steps = [
  {
    title: "Connect your wallet",
    text: "Use the publisher wallet that controls your App NFT. Sign a one-time message to open the workspace, where you can manage apps and edit your public profile."
  },
  {
    title: "Find your app",
    text: "Choose an app Dapport finds for your wallet, or enter its App NFT mint address. Dapport checks that your wallet can publish for that app."
  },
  {
    title: "Authorize distribution",
    text: "Sign once for this app. Current and future releases go live automatically once Dapport confirms the version in the Solana Mobile dApp Store and checks the APK."
  },
];

type LandingProps = {
  previewPackage: string;
  busy?: boolean;
  walletCount?: number;
  onConnect?: () => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
};

export function PublisherLanding({ previewPackage, busy = false, walletCount = 0, onConnect, triggerRef }: LandingProps) {
  const [activeStep, setActiveStep] = useState(0);
  const [help, setHelp] = useState<"wallet" | "mint">("wallet");
  const helpDialog = useRef<HTMLDialogElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  function openHelp(topic: typeof help) {
    setHelp(topic);
    helpDialog.current?.showModal();
  }

  function navigateSteps(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next;
    switch (event.key) {
      case "ArrowLeft": next = (index + steps.length - 1) % steps.length; break;
      case "ArrowRight": next = (index + 1) % steps.length; break;
      case "Home": next = 0; break;
      case "End": next = steps.length - 1; break;
      default: return;
    }
    event.preventDefault();
    setActiveStep(next);
    tabs.current[next]?.focus({ preventScroll: true });
  }

  return (
    <div className={styles.landing}>
      <section className={styles.hero} data-publisher-hero aria-labelledby="publish-title">
        <div className={styles.spread}>
          <div className={styles.intro}>
            <h1 id="publish-title">Publish your app <span>on Dapport.</span></h1>
            <p>Reach Android users beyond Seeker. Authorize your app once with your publisher wallet and Dapport keeps it up to date.</p>
            <div className={styles.heroActions}>
              <button
                type="button"
                className={styles.connect}
                ref={triggerRef}
                disabled={busy || !onConnect}
                aria-haspopup={onConnect && walletCount !== 1 ? "dialog" : undefined}
                aria-describedby={onConnect ? undefined : "publisher-availability"}
                onClick={() => walletCount > 0 ? onConnect?.() : openHelp("wallet")}
              >
                <Wallet aria-hidden="true" />
                {busy ? "Connecting…" : "Connect wallet"}
              </button>
              <a className={styles.guideLink} href="#publishing-guide">
                Publishing guide <ArrowRight aria-hidden="true" />
              </a>
            </div>
            {!onConnect && (
              <p id="publisher-availability" className={styles.availability}>
                Publisher onboarding is currently unavailable here. You can still use the guide below.
              </p>
            )}
          </div>
          <section className={styles.preview} aria-label="App availability">
            <Form action="/publisher" scroll={false} className={styles.lookup}>
              <label htmlFor="preview-package">Check where your app is available</label>
              <div>
                <input key={previewPackage} id="preview-package" name="package" defaultValue={previewPackage}
                  aria-label="Android package name" placeholder="com.example.app"
                  autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={255} required />
                <button type="submit" disabled={busy}>Check <ArrowRight aria-hidden="true" /></button>
              </div>
            </Form>
            {previewPackage ? <PackageCheck key={previewPackage} packageName={previewPackage} /> : (
              <>
                <p className={styles.hint}>Enter your Android package name to compare releases on Solana Mobile and Dapport. No wallet needed.</p>
                <div className={styles.art}>
                  <Image src={artwork} alt="" fill preload sizes="(max-width: 760px) 94vw, 48vw" />
                </div>
              </>
            )}
          </section>
        </div>
      </section>

      <section id="publishing-guide" className={styles.guide} aria-labelledby="guide-title" tabIndex={-1}>
        <div className={styles.guideInner}>
          <div className={styles.guideIntro}>
            <h2 id="guide-title">Publishing guide</h2>
            <p>Dapport lists your app with your permission. You keep your signing keys and can withdraw consent in your workspace.</p>
          </div>
          <div className={styles.reader}>
            <div className={styles.tabs} role="tablist" aria-label="Steps to list your app">
              {steps.map((step, index) => (
                <button type="button" role="tab" key={step.title} id={`guide-tab-${index}`}
                  aria-selected={activeStep === index} aria-controls={`guide-panel-${index}`}
                  ref={(node) => { tabs.current[index] = node; }}
                  tabIndex={activeStep === index ? 0 : -1}
                  onClick={() => setActiveStep(index)} onKeyDown={(event) => navigateSteps(event, index)}>
                  <span className={styles.number} aria-hidden="true">{index + 1}</span>
                  <span>{step.title}</span>
                </button>
              ))}
            </div>
            <div className={styles.panels}>
              {steps.map((step, index) => (
                <p key={step.title} role="tabpanel" id={`guide-panel-${index}`} aria-labelledby={`guide-tab-${index}`}
                  aria-hidden={activeStep !== index} tabIndex={activeStep === index ? 0 : -1}>
                  {step.text}
                </p>
              ))}
            </div>
          </div>
          <div className={styles.resources}>
            <button type="button" aria-haspopup="dialog" onClick={() => openHelp("mint")}>
              New to App NFTs?
            </button>
            <Link href="/publisher/distribution-terms">Distribution terms <ArrowRight aria-hidden="true" /></Link>
            <Link href="/security">FAQ &amp; security <ArrowRight aria-hidden="true" /></Link>
          </div>
        </div>
      </section>

      <dialog className={styles.help} ref={helpDialog} aria-labelledby="publisher-help-title"
        onClick={(event) => { if (event.target === event.currentTarget) helpDialog.current?.close(); }}>
        <div className={styles.dialogBody}>
          <button type="button" className={styles.close} aria-label="Close" onClick={() => helpDialog.current?.close()}>
            <X size={21} aria-hidden="true" />
          </button>
          <h2 id="publisher-help-title">{help === "wallet" ? "No compatible wallet detected" : "New to App NFTs?"}</h2>
          {help === "wallet" ? <p>Install or unlock a Wallet Standard wallet such as Phantom, Solflare or Backpack, then select Connect wallet again. On a phone, open Dapport in your wallet’s browser.</p> : (
            <p>Create your App NFT in the <a href="https://publish.solanamobile.com" target="_blank" rel="noreferrer">Solana Mobile Publisher Portal</a>, then return with the same wallet. <a href="https://docs.solanamobile.com/dapp-store/submit-new-app" target="_blank" rel="noreferrer">Read the Solana Mobile walkthrough</a>.</p>
          )}
        </div>
      </dialog>
    </div>
  );
}

function PackageCheck({ packageName }: { packageName: string }) {
  const [result, setResult] = useState<ListingPreview | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void loadListingPreview(packageName, controller.signal).then((preview) => {
      if (!controller.signal.aborted) setResult(preview);
    });
    return () => controller.abort();
  }, [packageName, attempt]);

  return (
    <div role="status" aria-busy={!result} className={styles.result}>
      {!result && <p>Checking Solana Mobile and Dapport…</p>}
      {result?.kind === "invalid" && <p>Enter an Android package name such as com.example.app.</p>}
      {result?.kind === "unavailable" && (
        <p>We couldn’t check this package. <button type="button" onClick={() => { setResult(null); setAttempt(attempt + 1); }}>Try again</button></p>
      )}
      {result?.kind === "checked" && <ListingStatus result={result} />}
      {result?.kind === "checked" && result.store.status === "unavailable" && (
        <button type="button" onClick={() => { setResult(null); setAttempt(attempt + 1); }}>Check again</button>
      )}
    </div>
  );
}

type Checked = Extract<ListingPreview, { kind: "checked" }>;

export function ListingStatus({ result }: { result: Checked }) {
  const { name, packageName, store, live, count, publisher, iconUrl } = result;
  const visible = store.status === "visible";
  const StoreIndicator = visible ? CheckCircle : store.status === "not_visible" ? MinusCircle : Question;
  const DapportIndicator = live ? CheckCircle : MinusCircle;
  const nextStep = store.status === "unavailable"
    ? "We couldn’t verify the Solana Mobile listing right now."
    : store.status === "not_visible"
      ? "Check the package name. Your release needs to be visible on the Solana Mobile dApp Store before Dapport can list it."
      : !live
        ? "Connect your publisher wallet to review distribution. Your app can go live once you authorize it and the APK passes Dapport’s checks."
        : visible && live.versionCode !== store.versionCode
          ? "The stores show different versions. Connect your wallet to see the release checks."
          : null;
  return <>
    <div className={styles.previewIdentity}>
      <StoreIcon name={name ?? packageName} url={iconUrl} />
      <div>
        <h2>{name ?? packageName}</h2>
        {name && <p>{publisher || packageName}</p>}
      </div>
    </div>
    <dl className={styles.stores}>
      <div>
        <dt><StoreIndicator weight="fill" data-active={visible} aria-hidden="true" />Solana Mobile</dt>
        <dd>{visible ? (store.versionName ? `v${store.versionName}` : `Build ${store.versionCode}`)
          : store.status === "not_visible" ? "Not found" : "Check unavailable"}</dd>
      </div>
      <div>
        <dt><DapportIndicator weight="fill" data-active={!!live} aria-hidden="true" />Dapport</dt>
        <dd>{live ? `v${live.versionName}` : "Not listed"}</dd>
      </div>
    </dl>
    {!live && count > 0 && <strong>{count.toLocaleString("en-US")} {count === 1 ? "request" : "requests"} on Dapport</strong>}
    {nextStep && <p>{nextStep}</p>}
    {live && <Link href={appHref(live.slug)}>View live listing <ArrowRight aria-hidden="true" /></Link>}
  </>;
}
