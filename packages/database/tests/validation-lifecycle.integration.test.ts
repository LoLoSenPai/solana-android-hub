import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectDatabase, type HubSql } from "../src/client.js";
import { parseJsonValue } from "../src/json.js";
import { AuthRepository, CatalogRepository, PublisherOperationsRepository, PublisherRepository, ReleaseRepository } from "../src/index.js";
import { ValidationRepository, type BinaryValidationResult } from "../src/validation-repository.js";

// Opt in only against a disposable, migrated PostgreSQL database.
const databaseUrl = process.env.DATABASE_TEST_URL;
describe.skipIf(!databaseUrl)("binary validation lifecycle (PostgreSQL)", () => {
  let sql: HubSql;
  let repository: ValidationRepository;
  const publishers: string[] = [];

  beforeAll(() => {
    sql = connectDatabase(databaseUrl!);
    repository = new ValidationRepository(sql);
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      for (const publisher of publishers) {
        await sql`delete from hub.release_approvals where release_id in (select r.id from hub.releases r
            join hub.apps a on a.id = r.app_id where a.publisher_id = ${publisher})`;
        await sql`delete from hub.sync_jobs where app_id in (select id from hub.apps where publisher_id = ${publisher})`;
        await sql`delete from hub.distribution_automation_grants where consent_id in (
          select dc.id from hub.distribution_consents dc join hub.apps a on a.id = dc.app_id where a.publisher_id = ${publisher})`;
        await sql`delete from hub.distribution_consents where app_id in (select id from hub.apps where publisher_id = ${publisher})`;
        await sql`delete from hub.releases where app_id in (select id from hub.apps where publisher_id = ${publisher})`;
        await sql`delete from hub.apps where publisher_id = ${publisher}`;
        await sql`delete from hub.publisher_wallets where publisher_id = ${publisher}`;
        await sql`delete from hub.publishers where id = ${publisher}`;
      }
    } finally {
      await sql.end();
    }
  });

  async function fixture(consent = false, environment: "local" | "production" = "local") {
    const publisherId = randomUUID();
    const appId = randomUUID();
    const releaseId = randomUUID();
    const walletId = randomUUID();
    const suffix = randomUUID().replaceAll("-", "");
    // Hex characters excluding zero form a valid base58 fixture mint.
    const mint = suffix.replaceAll("0", "1");
    const digest = "a".repeat(64);
    publishers.push(publisherId);
    await sql`insert into hub.publishers (id, display_name) values (${publisherId}, 'Validation integration QA')`;
    await sql`insert into hub.publisher_wallets (id, publisher_id, wallet_address)
      values (${walletId}, ${publisherId}, ${mint})`;
    await sql`insert into hub.apps (id, publisher_id, app_mint, publisher_mint, package_name, slug,
      name, metadata_uri, source_snapshot, source_snapshot_hash, claim_status, release_policy, distribution_enabled)
      values (${appId}, ${publisherId}, ${mint}, ${mint}, ${`qa.integration.p${suffix}`}, ${`qa-${suffix}`},
        'Validation QA', 'https://qa.example/metadata', '{}'::jsonb, ${digest}, 'verified', 'automatic', true)`;
    await sql`insert into hub.releases (id, app_id, release_mint, metadata_uri, source_snapshot,
      source_snapshot_hash, package_name, version_name, version_code, apk_uri, apk_size, apk_sha256,
      certificate_sha256, min_sdk, permissions, collection_verified, metadata_immutable, discovered_slot, validation_status)
      values (${releaseId}, ${appId}, ${mint}, 'https://qa.example/release', '{}'::jsonb,
        ${digest}, ${`qa.integration.p${suffix}`}, '1.0', 1, 'https://qa.example/app.apk', 1234, ${digest},
        ${digest}, 26, array['android.permission.INTERNET'], true, true, 1, 'metadata_valid')`;
    if (environment === "production") {
      await sql`insert into hub.app_claims (app_id, publisher_wallet_id, status, authority_path, finalized_slot,
        evidence_hash, evidence_snapshot, verified_at)
        values (${appId}, ${walletId}, 'verified', 'update_authority', 1, ${digest}, '{}'::jsonb, now())`;
    }
    if (consent) await insertConsent({ appId, walletId }, environment, "automatic");
    return { publisherId, walletId, appId, releaseId, packageName: `qa.integration.p${suffix}`, mint };
  }

  async function insertConsent(
    app: { appId: string; walletId: string },
    environment: "local" | "production",
    releasePolicy: "automatic" | "manual"
  ) {
    const id = randomUUID();
    await sql`insert into hub.distribution_consents (id, app_id, publisher_wallet_id, environment, message,
      signature, nonce_hash, scopes, release_policy, terms_version, issued_at, signing_expires_at, verified_at)
      values (${id}, ${app.appId}, ${app.walletId}, ${environment}::hub.app_environment, 'QA consent', 'QA signature',
        ${Buffer.from(id.replaceAll("-", ""))}, array['facilitate_apk_installation','list_app','monitor_future_releases','use_public_metadata'],
        ${releasePolicy}::hub.release_policy, 'qa', now(), now() + interval '10 minutes', now())`;
    return id;
  }

  async function releaseState(releaseId: string) {
    const [row] = await sql`select validation_status, publication_status, published_at from hub.releases where id = ${releaseId}`;
    return row;
  }

  async function ageRun(runId: string, running = false) {
    await sql`update hub.release_validation_runs set created_at = now() - interval '2 hours',
      started_at = ${running ? new Date(Date.now() - 46 * 60_000) : null},
      status = ${running ? "running" : "queued"}::hub.job_status where correlation_id = ${runId}`;
  }

  function callback(runId: string, result?: BinaryValidationResult) {
    return {
      runId,
      result: result ?? { status: "succeeded" as const, observed: { packageName: "qa.integration" },
        failureCodes: [], toolVersions: { apkanalyzer: "1" }, logDigest: "b".repeat(64) },
      resultAccepted: true,
      oidcSubject: "repo:qa/validator:ref:refs/heads/main",
      oidcReplayKeyHash: randomUUID().replaceAll("-", ""),
      environment: "local" as const
    };
  }

  it.each([true, false])("requires both production checks in either order (APK first: %s)", async (apkFirst) => {
    const f = await fixture(true, "production");
    const sync = new ReleaseRepository(sql);
    const catalog = new CatalogRepository(sql);
    const store = (versionCode: bigint | null) => sync.reconcileOfficialStoreApproval({
      appId: f.appId, packageName: f.packageName, versionCode, sourceReference: "qa", evidence: { version: String(versionCode) },
      environment: "production"
    });
    const check = async () => {
      const { manifest } = await repository.createBinaryRun(f.releaseId, f.publisherId);
      await repository.completeBinaryRun({ ...callback(manifest.runId), environment: "production" });
    };
    if (apkFirst) await check();
    else await store(1n);
    const live = () => catalog.listReleaseCandidates("production", undefined, undefined, f.publisherId);
    expect(await live()).toHaveLength(0);
    await expect(repository.publishValidatedRelease(f.releaseId, f.publisherId, "production")).rejects.toThrow("RELEASE_NOT_PUBLISHABLE");
    if (apkFirst) await store(1n);
    else await check();
    expect(await live()).toHaveLength(1);
    const operations = new PublisherOperationsRepository(sql);
    const list = () => operations.listReleases(f.appId, f.publisherId);
    const [published] = await list();
    expect(published).toMatchObject({ is_live: true, is_store_confirmed: true });
    expect(published?.published_at).toBeInstanceOf(Date);
    expect(published?.validation_completed_at).toBeInstanceOf(Date);
    expect(published?.store_confirmed_at).toBeInstanceOf(Date);
    expect(await store(2n)).toBe("release_not_found");
    expect(await live()).toHaveLength(1);
    expect((await list())[0]).toMatchObject({ is_live: true, is_store_confirmed: false });
    await store(null);
    expect(await live()).toHaveLength(1);
    await sql`insert into hub.sync_jobs (app_id, kind, status, result, completed_at)
      values (${f.appId}, 'scheduled', 'succeeded', '{"officialApproval":{"status":"not_visible","sourceReference":"qa"}}',
      now() - interval '20 minutes')`;
    const latestJob = await operations.latestSync(f.appId, f.publisherId);
    expect(latestJob).toMatchObject({ status: "succeeded", store_status: "not_visible" });
    expect(latestJob?.completed_at).toBeInstanceOf(Date);
    expect(await operations.latestSync(f.appId, randomUUID())).toBeNull();
    await store(null);
    expect(await live()).toHaveLength(0);
    await store(1n);
    expect(await live()).toHaveLength(1);
    await sql`update hub.distribution_consents set status='revoked' where app_id=${f.appId}`;
    expect(await live()).toHaveLength(0);
  });

  describe.each(["APK first", "store first"] as const)("production automation with signed manual consent (%s)", (order) => {
    it.each([
      "active grant",
      "no grant",
      "revoked grant",
      "grant for another environment",
      "grant for a superseded consent",
      "manual app with grant",
      "manual app without grant"
    ] as const)("handles %s", async (scenario) => {
      const f = await fixture(false, "production");
      let consentId = await insertConsent(f, "production", "manual");
      const manualApp = scenario === "manual app with grant" || scenario === "manual app without grant";
      if (manualApp) await sql`update hub.apps set release_policy = 'manual' where id = ${f.appId}`;

      const grantConsentId = scenario === "grant for another environment"
        ? await insertConsent(f, "local", "manual")
        : consentId;
      if (scenario !== "no grant" && scenario !== "manual app without grant") {
        await sql`insert into hub.distribution_automation_grants (consent_id, recorded_by, reason)
          values (${grantConsentId}, 'QA operator', 'Publisher approved automation')`;
      }

      const releases = new ReleaseRepository(sql);
      const confirmStore = async () => {
        await expect(releases.reconcileOfficialStoreApproval({
          appId: f.appId, packageName: f.packageName, versionCode: 1n, sourceReference: "qa", evidence: {},
          environment: "production"
        })).resolves.toBe("verified");
      };
      const validateApk = async () => {
        const { manifest } = await repository.createBinaryRun(f.releaseId, f.publisherId);
        await expect(repository.completeBinaryRun({ ...callback(manifest.runId), environment: "production" }))
          .resolves.toBe("succeeded");
      };
      const [first, second] = order === "APK first" ? [validateApk, confirmStore] : [confirmStore, validateApk];
      await first();
      expect(await releaseState(f.releaseId)).toMatchObject({ publication_status: "unpublished", published_at: null });

      if (scenario === "revoked grant") {
        await sql`update hub.distribution_automation_grants set revoked_at = now() where consent_id = ${grantConsentId}`;
      }
      if (scenario === "grant for a superseded consent") {
        await sql`update hub.distribution_consents set status = 'superseded', superseded_at = now() where id = ${consentId}`;
        consentId = await insertConsent(f, "production", "manual");
      }

      await second();
      const automaticallyPublished = scenario === "active grant";
      const state = await releaseState(f.releaseId);
      expect(state).toMatchObject({
        validation_status: "server_binary_valid",
        publication_status: automaticallyPublished ? "published" : "unpublished"
      });
      if (automaticallyPublished) expect(state?.published_at).toBeInstanceOf(Date);
      else expect(state?.published_at).toBeNull();
      const [consent] = await sql`select message, signature, release_policy, status from hub.distribution_consents where id = ${consentId}`;
      expect(consent).toMatchObject({ message: "QA consent", signature: "QA signature", release_policy: "manual", status: "active" });

      if (scenario === "manual app without grant") {
        await expect(repository.publishValidatedRelease(f.releaseId, f.publisherId, "production"))
          .resolves.toMatchObject({ id: f.releaseId, publication_status: "published" });
      }
    });
  });

  it.each(["current", "retained", "missing"])("allows a later store confirmation after reconsent with %s approval", async (proof) => {
    const f = await fixture(true, "production");
    const publishers = new PublisherRepository(sql);
    const sync = new ReleaseRepository(sql);
    const store = (versionCode: bigint) => sync.reconcileOfficialStoreApproval({
      appId: f.appId, packageName: f.packageName, versionCode, sourceReference: "qa", evidence: {}, environment: "production"
    });
    const live = () => new CatalogRepository(sql).listReleaseCandidates("production", undefined, undefined, f.publisherId);
    const run = await repository.createBinaryRun(f.releaseId, f.publisherId);
    await repository.completeBinaryRun({ ...callback(run.manifest.runId), environment: "production" });
    await store(1n);
    expect(await live()).toHaveLength(1);
    if (proof === "retained") await store(2n);
    if (proof === "missing") await sql`update hub.release_approvals set superseded_at = now() where release_id = ${f.releaseId}`;
    await new PublisherOperationsRepository(sql).revokeDistribution(f.appId, f.publisherId, "production");
    expect(await releaseState(f.releaseId)).toMatchObject({ publication_status: "withdrawn" });
    const app = await publishers.getAppForPublisher(f.appId, f.publisherId);
    const challenge = await new AuthRepository(sql).createChallenge({
      walletAddress: f.mint, purpose: "distribution_consent", environment: "production",
      nonceHash: Buffer.from(randomUUID().replaceAll("-", "")), message: "Renew QA consent", expiresAt: new Date(Date.now() + 600_000)
    });
    try {
      expect(await publishers.recordConsent({
        app: app!, publisherWalletId: f.walletId, walletAddress: f.mint, challengeId: challenge.id,
        environment: "production", signature: "QA signature", releasePolicy: "automatic", termsVersion: "qa",
        scopes: ["facilitate_apk_installation", "list_app", "monitor_future_releases", "use_public_metadata"], verify: () => true
      })).not.toBeNull();
    } finally {
      await sql`delete from hub.auth_challenges where id = ${challenge.id}`;
    }
    expect(await releaseState(f.releaseId)).toMatchObject({ publication_status: proof === "current" ? "published" : "unpublished" });
    expect(await live()).toHaveLength(proof === "current" ? 1 : 0);
    await store(1n);
    expect(await live()).toHaveLength(1);
  });

  it("recovers a quarantined listing revision without another validation or a metadata log on every poll", async () => {
    const f = await fixture(true, "production");
    const run = await repository.createBinaryRun(f.releaseId, f.publisherId);
    await repository.completeBinaryRun({ ...callback(run.manifest.runId), environment: "production" });
    const sync = new ReleaseRepository(sql);
    const revision = randomUUID().replaceAll("-", "").replaceAll("0", "1");
    await sql`update hub.releases set validation_status='quarantined', quarantine_code='duplicate_binary_identity',
      publication_status='published', published_at=now() - interval '3 days' where id=${f.releaseId}`;
    await sql`insert into hub.releases (app_id,release_mint,metadata_uri,source_snapshot,source_snapshot_hash,package_name,
        version_name,version_code,apk_uri,apk_size,apk_sha256,certificate_sha256,min_sdk,permissions,collection_verified,
        metadata_immutable,discovered_slot,validation_status,quarantine_code)
      select app_id,${revision},metadata_uri,source_snapshot,source_snapshot_hash,package_name,
        version_name,version_code,apk_uri,apk_size,apk_sha256,certificate_sha256,min_sdk,permissions,collection_verified,
        metadata_immutable,discovered_slot,validation_status,quarantine_code from hub.releases where id=${f.releaseId}`;
    const digest = "a".repeat(64);
    const shot = "https://qa.example/new.png";
    const save = (slot: number) => sync.saveMetadataValidRelease({
      app: { id: f.appId, packageName: f.packageName } as Parameters<typeof sync.saveMetadataValidRelease>[0]["app"],
      releaseMint: f.mint, metadataUri: "https://qa.example/release", sourceSnapshotHash: digest,
      sourceSnapshotJson: JSON.stringify({ releaseMetadata: {}, storefront: { mint: revision, screenshots: [shot] }, finalizedSlot: slot }),
      normalized: {
        schemaVersion: "0.4.0", name: "QA", description: "Test", shortDescription: "Test",
        packageName: f.packageName, versionCode: 1n, versionName: "1.0", apkSha256: digest, apkSize: 1234,
        certificateSha256: digest, minSdk: 26, apkUri: "https://qa.example/app.apk", screenshots: [], iconUri: "https://qa.example/icon.png",
        permissions: ["android.permission.INTERNET"], locales: []
      },
      evidence: {} as Parameters<typeof sync.saveMetadataValidRelease>[0]["evidence"],
      initialBackfill: false, environment: "production", previewAllowed: false, finalizedSlot: BigInt(slot), listingMints: [revision]
    });
    expect((await sync.listReleaseMints(f.appId))[0]).toBe(f.mint);
    expect(await save(2)).toMatchObject({ validationStatus: "server_binary_valid", publicationStatus: "published", quarantineCode: null });
    await save(3);
    await sync.reconcileOfficialStoreApproval({ appId: f.appId, packageName: f.packageName, versionCode: 1n, sourceReference: "qa", evidence: {} });
    const [item] = await new CatalogRepository(sql).listReleaseCandidates("production", undefined, undefined, f.publisherId);
    expect(item?.screenshots).toEqual([shot]);
    expect(item!.releaseUpdatedAt.getTime()).toBeLessThan(Date.now() - 2 * 86400000);
    expect(item!.firstPublishedAt).toEqual(item!.releaseUpdatedAt);
    const [history] = await sql`select count(*)::int as n from hub.release_validation_runs where release_id=${f.releaseId}`;
    expect(history?.n).toBe(2);
  });

  it("exclusively leases queued runs, resets the lease on start and preserves the original queue deadline", async () => {
    const f = await fixture(true, "production");
    const run = await repository.createBinaryRun(f.releaseId, f.publisherId);
    const id = run.manifest.runId;
    const reservations = await Promise.all(Array.from({ length: 3 }, () => repository.reserveQueuedBinaryRuns()));
    expect(reservations.flat().filter((value) => value === id)).toEqual([id]);
    await sql`update hub.release_validation_runs set started_at = now() - interval '16 minutes' where correlation_id = ${id}`;
    expect(await repository.reserveQueuedBinaryRuns()).toContain(id);
    await sql`update hub.release_validation_runs set started_at = now() - interval '5 minutes' where correlation_id = ${id}`;
    expect(await repository.getManifest(id)).toEqual(run.manifest);
    const [running] = await sql`select status, started_at > now() - interval '1 minute' as fresh_start
      from hub.release_validation_runs where correlation_id = ${id}`;
    expect(running).toMatchObject({ status: "running", fresh_start: true });
    expect(await repository.reserveQueuedBinaryRuns()).not.toContain(id);

    const stale = await fixture(true, "production");
    const old = await repository.createBinaryRun(stale.releaseId, stale.publisherId);
    const oldId = old.manifest.runId;
    expect(await repository.reserveQueuedBinaryRuns()).toContain(oldId);
    await sql`update hub.release_validation_runs set created_at = now() - interval '46 minutes'
      where correlation_id = ${oldId}`;
    expect(await repository.reserveQueuedBinaryRuns()).not.toContain(oldId);
    await repository.expireStaleBinaryRuns();
    expect(await repository.getManifest(oldId)).toBeNull();
    expect((await repository.createBinaryRun(stale.releaseId, stale.publisherId)).manifest.runId).not.toBe(oldId);
  });

  it("excludes withdrawn releases, revoked apps and consent outside production from the dispatcher", async () => {
    const local = await fixture(true);
    const revoked = await fixture(true, "production");
    const withdrawn = await fixture(true, "production");
    const blocked = await Promise.all([local, revoked, withdrawn].map((f) => repository.createBinaryRun(f.releaseId, f.publisherId)));
    await sql`update hub.apps set revoked_at = now() where id = ${revoked.appId}`;
    await sql`update hub.releases set publication_status = 'withdrawn' where id = ${withdrawn.releaseId}`;
    const reserved = await repository.reserveQueuedBinaryRuns();
    for (const run of blocked) expect(reserved).not.toContain(run.manifest.runId);
  });

  it.each(["ignored", "withdrawn"] as const)("preserves a release marked %s while its runner was in flight", async (publicationStatus) => {
    const f = await fixture(true);
    const run = await repository.createBinaryRun(f.releaseId, f.publisherId);
    await repository.getManifest(run.manifest.runId);
    await sql`update hub.releases set publication_status = ${publicationStatus}::hub.publication_status where id = ${f.releaseId}`;
    expect(await repository.completeBinaryRun(callback(run.manifest.runId))).toBe("succeeded");
    await expect(repository.publishValidatedRelease(f.releaseId, f.publisherId, "local")).rejects.toThrow("RELEASE_NOT_PUBLISHABLE");
    expect(await releaseState(f.releaseId)).toMatchObject({ publication_status: publicationStatus, published_at: null });
  });

  it("serializes concurrent creation and reuses a fresh queued/running run", async () => {
    const f = await fixture();
    const results = await Promise.all(Array.from({ length: 6 }, () => repository.createBinaryRun(f.releaseId, f.publisherId)));
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.manifest.runId)).size).toBe(1);
    const runId = results[0]!.manifest.runId;
    await repository.getManifest(runId);
    const active = await repository.createBinaryRun(f.releaseId, f.publisherId);
    expect(active.created).toBe(false);
    expect(active.manifest.runId).toBe(runId);
    const [countRow] = await sql`select count(*)::int as count from hub.release_validation_runs where release_id = ${f.releaseId}`;
    expect(countRow!.count).toBe(1);
  });

  it.each([false, true])("replaces an expired active run (running=%s) and rejects its late callback", async (running) => {
    const f = await fixture(true);
    const old = await repository.createBinaryRun(f.releaseId, f.publisherId);
    await ageRun(old.manifest.runId, running);
    const replacement = await repository.createBinaryRun(f.releaseId, f.publisherId);
    expect(replacement.created).toBe(true);
    expect(replacement.manifest.runId).not.toBe(old.manifest.runId);
    const [expired] = await sql`select status, failure_codes, completed_at from hub.release_validation_runs where correlation_id = ${old.manifest.runId}`;
    expect(expired!.status).toBe("failed");
    expect(expired!.failure_codes).toContain("VALIDATOR_TIMEOUT");
    expect(expired!.completed_at).not.toBeNull();
    await expect(repository.completeBinaryRun(callback(old.manifest.runId))).rejects.toThrow();
    expect(await repository.getManifest(old.manifest.runId)).toBeNull();
    expect(await releaseState(f.releaseId)).toMatchObject({ validation_status: "validating_binary", publication_status: "unpublished", published_at: null });
  });

  it("measures running timeout from started_at rather than queued creation", async () => {
    const f = await fixture();
    const run = await repository.createBinaryRun(f.releaseId, f.publisherId);
    await sql`update hub.release_validation_runs set created_at = now() - interval '2 hours',
      started_at = now(), status = 'running' where correlation_id = ${run.manifest.runId}`;
    expect((await repository.createBinaryRun(f.releaseId, f.publisherId)).created).toBe(false);
    await repository.expireStaleBinaryRuns();
    expect(await repository.getManifest(run.manifest.runId)).not.toBeNull();
  });

  it("expires queued/running work, resets only validating releases, and never publishes", async () => {
    const first = await fixture(true);
    const second = await fixture(true);
    const untouched = await fixture(true);
    const fresh = await fixture(true);
    for (const [index, f] of [first, second, untouched].entries()) {
      const run = await repository.createBinaryRun(f.releaseId, f.publisherId);
      await ageRun(run.manifest.runId, index > 0);
    }
    const freshRun = await repository.createBinaryRun(fresh.releaseId, fresh.publisherId);
    await sql`update hub.releases set validation_status = 'quarantined' where id = ${untouched.releaseId}`;
    await repository.expireStaleBinaryRuns();
    for (const f of [first, second]) {
      expect(await releaseState(f.releaseId)).toMatchObject({ validation_status: "metadata_valid", publication_status: "unpublished", published_at: null });
      const [run] = await sql`select status, failure_codes, completed_at from hub.release_validation_runs where release_id = ${f.releaseId}`;
      expect(run!.status).toBe("failed");
      expect(run!.failure_codes).toContain("VALIDATOR_TIMEOUT");
      expect(run!.completed_at).not.toBeNull();
    }
    expect(await releaseState(untouched.releaseId)).toMatchObject({ validation_status: "quarantined", publication_status: "unpublished" });
    expect(await repository.getManifest(freshRun.manifest.runId)).not.toBeNull();
    await repository.expireStaleBinaryRuns();
    expect((await releaseState(first.releaseId))!.publication_status).toBe("unpublished");
  });

  it("accepts identical result retries only for the same OIDC identity", async () => {
    const f = await fixture(true);
    const run = await repository.createBinaryRun(f.releaseId, f.publisherId);
    const input = callback(run.manifest.runId);
    await expect(repository.completeBinaryRun(input)).resolves.toBe("succeeded");
    const firstState = await releaseState(f.releaseId);
    await expect(repository.completeBinaryRun(input)).resolves.toBe("succeeded");
    await expect(repository.completeBinaryRun({ ...input, oidcSubject: "repo:other/validator" })).rejects.toThrow();
    await expect(repository.completeBinaryRun({ ...input, oidcReplayKeyHash: "different-identity" })).rejects.toThrow();
    for (const change of [
      { observed: { changed: true } }, { toolVersions: { changed: "2" } },
      { logDigest: "changed" }, { failureCodes: ["DIFFERENT"] }, { status: "failed" as const }
    ]) {
      await expect(repository.completeBinaryRun({ ...input, result: { ...input.result, ...change } })).rejects.toThrow();
    }
    await expect(repository.completeBinaryRun({ ...input, resultAccepted: false })).rejects.toThrow();
    expect(await releaseState(f.releaseId)).toEqual(firstState);
    expect(firstState).toMatchObject({ validation_status: "server_binary_valid", publication_status: "published" });
    expect(firstState!.published_at).not.toBeNull();
  });

  it("keeps owner isolation and requires accepted success plus matching consent to publish", async () => {
    const owner = await fixture(true);
    const outsider = await fixture();
    await expect(repository.createBinaryRun(owner.releaseId, outsider.publisherId)).rejects.toThrow("RELEASE_NOT_FOUND");
    const noConsent = await repository.createBinaryRun(outsider.releaseId, outsider.publisherId);
    await repository.completeBinaryRun(callback(noConsent.manifest.runId));
    expect(await releaseState(outsider.releaseId)).toMatchObject({ validation_status: "server_binary_valid", publication_status: "unpublished" });
    const ownerRun = await repository.createBinaryRun(owner.releaseId, owner.publisherId);
    const rejected = { ...callback(ownerRun.manifest.runId), resultAccepted: false };
    await expect(repository.completeBinaryRun(rejected)).resolves.toBe("failed");
    await expect(repository.completeBinaryRun(rejected)).resolves.toBe("failed");
    expect(await releaseState(owner.releaseId)).toMatchObject({ validation_status: "metadata_valid", publication_status: "unpublished" });
    const retry = await repository.createBinaryRun(owner.releaseId, owner.publisherId);
    await repository.completeBinaryRun({ ...callback(retry.manifest.runId), environment: "staging" });
    expect(await releaseState(owner.releaseId)).toMatchObject({ validation_status: "server_binary_valid", publication_status: "unpublished" });
  });

  it("serializes expiration against a callback without mixed terminal state", async () => {
    // Both winners are valid: the callback commits first, or expiry fences it out.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const f = await fixture(true);
      const run = await repository.createBinaryRun(f.releaseId, f.publisherId);
      await ageRun(run.manifest.runId, true);
      const input = callback(run.manifest.runId);
      const callbackFirst = attempt % 2 === 0;
      const operations = callbackFirst
        ? [repository.completeBinaryRun(input), repository.expireStaleBinaryRuns()]
        : [repository.expireStaleBinaryRuns(), repository.completeBinaryRun(input)];
      const results = await Promise.allSettled(operations);
      const expiry = results[callbackFirst ? 1 : 0]!;
      expect(expiry.status).toBe("fulfilled");
      const completion = results[callbackFirst ? 0 : 1]!;
      const [stored] = await sql`select status, failure_codes, completed_at from hub.release_validation_runs where correlation_id = ${run.manifest.runId}`;
      expect(stored!.completed_at).not.toBeNull();
      if (completion.status === "fulfilled") {
        expect(completion.value).toBe("succeeded");
        expect(stored!.status).toBe("succeeded");
        expect(await releaseState(f.releaseId)).toMatchObject({ validation_status: "server_binary_valid", publication_status: "published" });
      } else {
        expect(stored!.status).toBe("failed");
        expect(stored!.failure_codes).toContain("VALIDATOR_TIMEOUT");
        expect(await releaseState(f.releaseId)).toMatchObject({ validation_status: "metadata_valid", publication_status: "unpublished", published_at: null });
      }
    }
  });

  it("expires a bounded batch and preserves a release with a fresh active run", async () => {
    const fixtures = await Promise.all([fixture(), fixture(), fixture()]);
    for (const f of fixtures) {
      const run = await repository.createBinaryRun(f.releaseId, f.publisherId);
      await ageRun(run.manifest.runId);
    }
    expect(await repository.expireStaleBinaryRuns(1)).toBe(1);
    expect(await repository.expireStaleBinaryRuns()).toBe(2);
    const f = await fixture();
    const fresh = await repository.createBinaryRun(f.releaseId, f.publisherId);
    const legacyId = randomUUID();
    await sql`insert into hub.release_validation_runs (release_id, stage, provider, status, correlation_id, expected, created_at)
      values (${f.releaseId}, 'binary', 'qa', 'queued', ${legacyId}, ${sql.json(parseJsonValue(JSON.stringify(fresh.manifest)))}, now() - interval '2 hours')`;
    expect(await repository.expireStaleBinaryRuns()).toBe(1);
    expect(await releaseState(f.releaseId)).toMatchObject({ validation_status: "validating_binary", publication_status: "unpublished" });
    expect(await repository.getManifest(fresh.manifest.runId)).not.toBeNull();
    expect(await repository.getManifest(legacyId)).toBeNull();
  });

  it("serializes identical concurrent callbacks and keeps stored-manifest reads read-only", async () => {
    const f = await fixture(true);
    const run = await repository.createBinaryRun(f.releaseId, f.publisherId);
    expect(await repository.getStoredManifest(run.manifest.runId)).toEqual(run.manifest);
    const [queued] = await sql`select status, started_at from hub.release_validation_runs where correlation_id = ${run.manifest.runId}`;
    expect(queued).toMatchObject({ status: "queued", started_at: null });
    const input = callback(run.manifest.runId);
    expect(await Promise.all(Array.from({ length: 4 }, () => repository.completeBinaryRun(input))))
      .toEqual(["succeeded", "succeeded", "succeeded", "succeeded"]);
    expect(await repository.getStoredManifest(run.manifest.runId)).toEqual(run.manifest);
    const [finished] = await sql`select status, completed_at from hub.release_validation_runs where correlation_id = ${run.manifest.runId}`;
    expect(finished!.status).toBe("succeeded");
    expect(finished!.completed_at).not.toBeNull();
  });
});
