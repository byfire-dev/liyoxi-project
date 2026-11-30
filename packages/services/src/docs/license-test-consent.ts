import type { LicenseLetter, LicenseLetterRevision } from "@liyoxi/db";
import { readLicenseTestConsent } from "../audit/index.js";
import type { Tx } from "../kernel/index.js";
import type { LicenseFacts } from "./license-facts.js";
import { LicenseLetterSnapshotSchema } from "./license-facts.js";
import { licenseContentFingerprint, licenseLetterMatchesFacts } from "./license-convergence.js";
import { LICENSE_TEST_TERMS_FP } from "./license-test-terms.js";

export function currentTestLicenseRevision(
  letter: LicenseLetter, revision: LicenseLetterRevision | undefined, fact: LicenseFacts | undefined,
) {
  if (!revision || !fact || revision.licenseLetterId !== letter.id || !licenseLetterMatchesFacts(letter, fact)) return null;
  const snapshot = LicenseLetterSnapshotSchema.safeParse(revision.letterSnapshot);
  const account = fact.accounts.find((a) => a.channelAccountId === letter.channelAccountId);
  if (!snapshot.success || !account || snapshot.data.orderNo !== fact.orderNo ||
    snapshot.data.letterNo !== letter.letterNo || snapshot.data.revNo !== revision.revNo ||
    snapshot.data.account.platform !== account.platform || snapshot.data.account.accountId !== account.accountNo ||
    snapshot.data.period.start !== fact.usageStartDate || snapshot.data.period.end !== fact.usageEndDate ||
    licenseContentFingerprint(snapshot.data) !== revision.contentFp) return null;
  return revision;
}
export function testLicenseAcceptedAt(tx: Tx, letter: LicenseLetter, revision: LicenseLetterRevision) {
  return readLicenseTestConsent(tx, { letterId: letter.id, entityId: letter.entityId, storeId: letter.storeId,
    revisionId: revision.id, contentFp: revision.contentFp, termsFp: LICENSE_TEST_TERMS_FP });
}
