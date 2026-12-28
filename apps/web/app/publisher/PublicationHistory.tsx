import {
  releaseStatus, releaseSummary, versionLabel,
  type PublisherDistribution, type PublisherRelease, type PublisherReleaseReport
} from "./publisher-releases";
import styles from "./PublisherStudio.module.css";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC"
});

function timestamp(value?: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return <time dateTime={value}>{dateFormat.format(new Date(value))} UTC</time>;
}

function SyncSummary({ sync, canRefresh }: Pick<PublisherReleaseReport, "sync"> & { canRefresh: boolean }) {
  const completed = timestamp(sync?.completed_at);
  const success = timestamp(sync?.last_success_at);
  return (
    <div className={styles.syncSummary} role="status">
      {sync?.status === "running" && <span className="validation-live"><i aria-hidden="true" />Sync in progress</span>}
      {(sync?.status === "partial" || sync?.status === "failed") && (
        <span>Last sync {sync.status === "partial" ? "incomplete" : "failed"}{completed && <> · {completed}</>}{canRefresh && ". Refresh releases to retry."}</span>
      )}
      {success ? <span>Last successful sync · {success}</span> : <span>No successful sync recorded yet.</span>}
    </div>
  );
}

function ReleaseEvents({ release }: { release: PublisherRelease }) {
  // Store confirmation and APK checks can finish in either order. Use only recorded events.
  const events = [
    { label: "Release discovered", at: release.created_at },
    { label: "Release details verified", at: release.metadata_checked_at },
    { label: "First confirmed in the dApp Store", at: release.store_confirmed_at },
    { label: release.validation_run_status === "succeeded" ? "APK checks passed" : "APK checks failed",
      at: ["succeeded", "failed"].includes(release.validation_run_status ?? "") ? release.validation_completed_at : null },
    { label: "First published on Dapport", at: release.published_at }
  ].filter((event): event is { label: string; at: string } => !!event.at && Number.isFinite(Date.parse(event.at)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  if (!events.length) return null;
  return (
    <ol className={styles.events} aria-label="Recorded milestones">
      {events.map(({ label, at }) => <li key={label}><span>{label}</span>{timestamp(at)}</li>)}
    </ol>
  );
}

export function PublicationHistory({ app, report, discovering, busy, onRefresh, onPublish }: {
  app: PublisherDistribution & { id: string };
  report: PublisherReleaseReport | undefined;
  discovering: boolean;
  busy: boolean;
  onRefresh: () => void;
  onPublish: (release: PublisherRelease) => void;
}) {
  const { releases = [], sync = null } = report ?? {};
  const { live } = releaseSummary(app, releases);
  const canRefresh = app.claimStatus === "verified" && !!app.distributionEnabled && !!app.consented;
  return (
    <section className="publisher-manager-section" aria-labelledby={`releases-${app.id}`}>
      <div className="publisher-manager-section-heading">
        <div>
          <p className="step-label">Publication history</p>
          <h2 id={`releases-${app.id}`}>{live ? `Live · ${versionLabel(live)}` : "No version live yet"}</h2>
        </div>
        {canRefresh && <button type="button" className="secondary" onClick={onRefresh} disabled={busy || sync?.status === "running"}>Refresh releases</button>}
      </div>
      {report && <SyncSummary sync={sync} canRefresh={canRefresh} />}
      {releases.map((release, index) => {
        const state = releaseStatus(app, release, sync);
        const blocked = release.validation_status === "quarantined" || release.quarantine_code;
        return (
          <details className={styles.history} key={release.id} open={index === 0}>
            <summary>
              <strong>{versionLabel(release)}</strong>
              <span className={styles.appStatus} data-tone={state.tone}>{state.label}</span>
            </summary>
            <div className={styles.historyBody}>
              {state.detail && <p>{state.detail}{blocked ? ". Review the build details in the publishing portal before submitting a corrected release."
                : state.tone === "warning" && release.is_store_confirmed && !state.action ? ". Refresh releases to retry." : ""}</p>}
              {release.validation_status === "validating_binary" && canRefresh && (
                <span className="validation-live" role="status"><i aria-hidden="true" />APK checks update automatically</span>
              )}
              {state.action && <button type="button" className={styles.primary} onClick={() => onPublish(release)} disabled={busy}>{state.action}</button>}
              <ReleaseEvents release={release} />
            </div>
          </details>
        );
      })}
      {!releases.length && <p role="status">{!canRefresh ? "Distribution is inactive."
        : sync?.status === "running" || (discovering && !sync?.status) ? "Looking for releases…"
          : sync?.status === "failed" || sync?.status === "partial" ? "The latest release list could not be verified."
            : "No release found yet. Dapport checks periodically, or you can refresh now."}</p>}
    </section>
  );
}
