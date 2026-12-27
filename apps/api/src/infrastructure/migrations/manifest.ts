import { simplifyAgentMigration } from '#infrastructure/migrations/versions/0128-simplify-agent';
import { deepseekEstimatesMigration } from '#infrastructure/migrations/versions/0127-deepseek-estimates';
import { qualityReviewsMigration } from '#infrastructure/migrations/versions/0126-quality-reviews';
import { opsExceptionsMigration } from '#infrastructure/migrations/versions/0125-ops-exceptions';
import { siteReleasesMigration } from '#infrastructure/migrations/versions/0124-site-releases';
import { providerEvidenceMigration } from '#infrastructure/migrations/versions/0123-provider-evidence';
import { chartBookmarksMigration } from '#infrastructure/migrations/versions/0122-chart-bookmarks';
import { readingJournalMigration } from '#infrastructure/migrations/versions/0121-reading-journal';
import { scopedSharesMigration } from '#infrastructure/migrations/versions/0120-scoped-shares';
import { memoryAttemptsMigration } from '#infrastructure/migrations/versions/0119-memory-attempts';
import { historyAndSectionsMigration } from '#infrastructure/migrations/versions/0118-history-and-sections';
import { capabilityReleasesMigration } from '#infrastructure/migrations/versions/0117-capability-releases';
import { sharedTurnsMigration } from '#infrastructure/migrations/versions/0116-shared-turns';
import { independentLedgersMigration } from '#infrastructure/migrations/versions/0115-independent-ledgers';
import { initialProfileMigration } from '#infrastructure/migrations/versions/0114-agent-initial-profile';
import { memoryFeedbackMigration } from '#infrastructure/migrations/versions/0113-memory-feedback';
import { officialAgentMigration } from '#infrastructure/migrations/versions/0112-official-agent';
import type { DatabaseBaseline, DatabaseMigration } from './types.js';
import { currentSchemaBaseline } from '#infrastructure/migrations/baselines/0077-current-schema';
import { legacySchemaMigration } from '#infrastructure/migrations/versions/0001-core-baseline';
import { agentRuntimeAndBillingPerfMigration } from '#infrastructure/migrations/versions/0070-agent-runtime-and-billing-perf';
import { cleanupInvalidPhoneUsersMigration } from '#infrastructure/migrations/versions/0071-cleanup-invalid-phone-users';
import { purgeOrphanBundleSubscriptionsMigration } from '#infrastructure/migrations/versions/0072-purge-orphan-bundle-subscriptions';
import { dropDeadFeatureTablesMigration } from '#infrastructure/migrations/versions/0073-drop-dead-feature-tables';
import { dropRemovedFeatureTablesMigration } from '#infrastructure/migrations/versions/0074-drop-removed-feature-tables';
import { addRedemptionCodesMigration } from '#infrastructure/migrations/versions/0075-add-redemption-codes';
import { durableAgentRequestsMigration } from '#infrastructure/migrations/versions/0076-durable-agent-requests';
import { dropBaziCasesMigration } from '#infrastructure/migrations/versions/0077-drop-bazi-cases';
import { dropPublicFinancialLedgerMigration } from '#infrastructure/migrations/versions/0078-drop-public-financial-ledger';
import { dropAnnouncementsMigration } from '#infrastructure/migrations/versions/0079-drop-announcements';
import { dropRedemptionCodesMigration } from '#infrastructure/migrations/versions/0080-drop-redemption-codes';
import { skillContentRevisionsMigration } from '#infrastructure/migrations/versions/0081-skill-content-revisions';
import { unifyMembershipIdentityMigration } from '#infrastructure/migrations/versions/0082-unify-membership-identity';
import { officialModelPoolMigration } from '#infrastructure/migrations/versions/0083-official-model-pool';
import { officialModelPoolPrimaryMigration } from '#infrastructure/migrations/versions/0084-official-model-pool-primary';
import { aiServiceStatusMigration } from '#infrastructure/migrations/versions/0085-ai-service-status';
import { issuesMigration } from '#infrastructure/migrations/versions/0086-issues';
import { benefitModelPoolMigration } from '#infrastructure/migrations/versions/0087-benefit-model-pool';
import { benefitUserDeletionMigration } from '#infrastructure/migrations/versions/0088-benefit-user-deletion';
import { benefitNodeCooldownMigration } from '#infrastructure/migrations/versions/0089-benefit-node-cooldown';
import { benefitTurnsAndConcurrencyMigration } from '#infrastructure/migrations/versions/0090-benefit-turns-and-concurrency';
import { popupAnnouncementsMigration } from '#infrastructure/migrations/versions/0091-popup-announcements';
import { registrationInvitesMigration } from '#infrastructure/migrations/versions/0092-registration-invites';
import { registrationInviteTiersMigration } from '#infrastructure/migrations/versions/0093-registration-invite-tiers';
import { piSessionFramesMigration } from '#infrastructure/migrations/versions/0094-pi-session-frames';
import { benefitFailureBudgetMigration } from '#infrastructure/migrations/versions/0095-benefit-failure-budget';
import { userDeletionOrdersMigration } from '#infrastructure/migrations/versions/0096-user-deletion-orders';
import { runtimeIpcReceiptsMigration } from '#infrastructure/migrations/versions/0097-runtime-ipc-receipts';
import { runtimeConfigMigration } from '#infrastructure/migrations/versions/0098-runtime-config';
import { issueReadMarkersMigration } from '#infrastructure/migrations/versions/0099-issue-read-markers';
import { announcementPollsMigration } from '#infrastructure/migrations/versions/0100-announcement-polls';
import { announcementMultipleChoiceMigration } from '#infrastructure/migrations/versions/0101-announcement-multiple-choice';
import { serviceNetworkStatusMigration } from '#infrastructure/migrations/versions/0102-service-network-status';
import { directPaipanCommitsMigration } from '#infrastructure/migrations/versions/0103-direct-paipan-commits';
import { failedModelChargeMigration } from '#infrastructure/migrations/versions/0104-failed-model-charge';
import { crossConversationMemoryMigration } from '#infrastructure/migrations/versions/0105-cross-conversation-memory';
import { platformSkillTrashMigration } from '#infrastructure/migrations/versions/0111-platform-skill-trash';
import { siteSkillDraftsMigration } from '#infrastructure/migrations/versions/0110-site-skill-drafts';
import { platformSkillsMigration } from '#infrastructure/migrations/versions/0109-platform-skills';
import { chatSubmissionsMigration } from '#infrastructure/migrations/versions/0108-submissions';
import { previewDestinationsMigration } from '#infrastructure/migrations/versions/0107-preview-destinations';
import { memoryReliabilityMigration } from '#infrastructure/migrations/versions/0106-memory-reliability';

export const MIGRATIONS: readonly DatabaseMigration[] = [
  legacySchemaMigration,
  agentRuntimeAndBillingPerfMigration,
  cleanupInvalidPhoneUsersMigration,
  purgeOrphanBundleSubscriptionsMigration,
  dropDeadFeatureTablesMigration,
  dropRemovedFeatureTablesMigration,
  addRedemptionCodesMigration,
  durableAgentRequestsMigration,
  dropBaziCasesMigration,
  dropPublicFinancialLedgerMigration,
  dropAnnouncementsMigration,
  dropRedemptionCodesMigration,
  skillContentRevisionsMigration,
  unifyMembershipIdentityMigration,
  officialModelPoolMigration,
  officialModelPoolPrimaryMigration,
  aiServiceStatusMigration,
  issuesMigration,
  benefitModelPoolMigration,
  benefitUserDeletionMigration,
  benefitNodeCooldownMigration,
  benefitTurnsAndConcurrencyMigration,
  popupAnnouncementsMigration,
  registrationInvitesMigration,
  registrationInviteTiersMigration,
  piSessionFramesMigration,
  benefitFailureBudgetMigration,
  userDeletionOrdersMigration,
  runtimeIpcReceiptsMigration,
  runtimeConfigMigration,
  issueReadMarkersMigration,
  announcementPollsMigration,
  announcementMultipleChoiceMigration,
  serviceNetworkStatusMigration,
  directPaipanCommitsMigration,
  failedModelChargeMigration,
  crossConversationMemoryMigration,
  memoryReliabilityMigration,
  previewDestinationsMigration,
  chatSubmissionsMigration,
  platformSkillsMigration,
  siteSkillDraftsMigration,
  platformSkillTrashMigration,
  officialAgentMigration,
  memoryFeedbackMigration,
  initialProfileMigration,
  independentLedgersMigration,
  sharedTurnsMigration,
  capabilityReleasesMigration,
  historyAndSectionsMigration,
  memoryAttemptsMigration,
  scopedSharesMigration,
  readingJournalMigration,
  chartBookmarksMigration,
  providerEvidenceMigration,
  siteReleasesMigration,
  opsExceptionsMigration,
  qualityReviewsMigration,
  deepseekEstimatesMigration,
  simplifyAgentMigration,
];

export const BASELINES: readonly DatabaseBaseline[] = [currentSchemaBaseline];

export function validateMigrationManifest(
  migrations: readonly DatabaseMigration[],
  baselines: readonly DatabaseBaseline[],
): void {
  const ids = new Set<string>();
  let previousId = '';
  for (const migration of migrations) {
    if (ids.has(migration.id)) {
      throw new Error(`Duplicate database migration ID: ${migration.id}`);
    }
    if (migration.id <= previousId) {
      throw new Error('Database migrations must remain in increasing ID order');
    }
    ids.add(migration.id);
    previousId = migration.id;
  }

  if (baselines.length === 0) {
    throw new Error('No database baseline registered');
  }
  let previousBoundary = -1;
  for (const baseline of baselines) {
    const boundary = migrations.findIndex(
      (migration) => migration.id === baseline.throughMigrationId,
    );
    if (boundary < 0) {
      throw new Error(
        `Unknown baseline migration boundary: ${baseline.throughMigrationId}`,
      );
    }
    if (boundary <= previousBoundary) {
      throw new Error(
        'Database baselines must have increasing migration boundaries',
      );
    }
    previousBoundary = boundary;
  }
}
