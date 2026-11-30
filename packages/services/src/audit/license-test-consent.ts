import type { Tx } from "../kernel/index.js";
export async function readLicenseTestConsent(
  tx: Tx,
  input: {
    letterId: string;
    entityId: string;
    storeId: string;
    revisionId: string;
    contentFp: string;
    termsFp: string;
  },
) {
  const row = await tx.auditLog.findFirst({
    where: {
      stream: "ops",
      category: "docs",
      action: "docs.license.test_consent",
      actorType: "merchant",
      targetType: "license_letter",
      targetId: input.letterId,
      entityId: input.entityId,
      storeId: input.storeId,
      AND: Object.entries({
        revisionId: input.revisionId,
        contentFp: input.contentFp,
        termsFp: input.termsFp,
        mode: "test_checkbox",
        accepted: true,
      }).map(([key, value]) => ({ meta: { path: [key], equals: value } })),
    },
    orderBy: { seq: "desc" },
    select: { createdAt: true },
  });
  return row?.createdAt.toISOString() ?? null;
}
