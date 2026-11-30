import { afterAll, beforeAll, expect, it } from "vitest";
import { LicenseLetterDetailSchema, mLicenseLetterTestConsent } from "@liyoxi/contract";
import { runSeed, uuidv7, loadEnv } from "@liyoxi/services";
import {
  createFactories,
  createLicenseConvergenceFixture,
  signInAsStaff,
  openSealed,
  TEST_KEYRING,
} from "@liyoxi/services/testing";
import { useTestApi } from "../src/testing/index.js";
import type { TestApi } from "../src/testing/index.js";
import { seedUserAgreements, signInAsMerchant } from "../src/testing/merchant.js";
import type { SignedInMerchant } from "../src/testing/merchant.js";
import { HANDLERS } from "../src/routes/index.js";

const handle = useTestApi();
let api: TestApi, disabled: TestApi;
let f: Awaited<ReturnType<typeof createLicenseConvergenceFixture>>;
let owner: SignedInMerchant, clerk: SignedInMerchant, other: SignedInMerchant;
let ids: string[];
let count = 0;
const send = (
  id: string,
  body?: unknown,
  headers = owner.withStore(f.merchant.store.id),
  target = api,
  key = uuidv7(),
) =>
  target.request(`/api/v1/m/license-letters/${id}${body === undefined ? "" : "/test-consent"}`, {
    method: body === undefined ? "GET" : "POST",
    ...(body === undefined ? {} : { json: body }),
    headers: { ...headers, "Idempotency-Key": key },
    peer: `198.19.209.${++count}`,
  });
async function detail(response: Response) {
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return LicenseLetterDetailSchema.parse(((await response.json()) as { data: unknown }).data);
}
const bodyOf = (d: Awaited<ReturnType<typeof detail>>) => ({
  revisionId: d.testConsent!.revisionId,
  contentFp: d.testConsent!.contentFp,
  termsFp: d.testConsent!.termsFp,
  accepted: true,
});
const ready = () =>
  f.runtime.tx.run((tx) =>
    f.runtime.licenseLetters.ensureLicenseReadiness(tx, [f.order.itemId], "test:checkbox"),
  );

beforeAll(async () => {
  api = await handle.start({
    portalPublicOrigin: "https://test-license.invalid",
    merchantKeyring: TEST_KEYRING,
    licenseTestConsent: true,
  });
  disabled = await handle.start({
    portalPublicOrigin: "https://test-license.invalid",
    merchantKeyring: TEST_KEYRING,
  });
  const prisma = await handle.db.prisma();
  await runSeed({ tx: api.runtime.tx, clock: api.clock });
  await seedUserAgreements(handle, api);
  f = await createLicenseConvergenceFixture(prisma, {
    databaseUrl: await handle.db.url(),
    redisUrl: api.runtime.env.REDIS_URL,
    redisKeyPrefix: `${handle.redis.prefix}:inputs`,
    clock: api.clock,
    licenseTestConsent: true,
  });
  await f.start();
  await ready();
  owner = await signInAsMerchant(api, {
    phone: openSealed("merchant_user.phone_enc", f.merchant.user.phoneEnc!),
  });
  clerk = await signInAsMerchant(api);
  other = await signInAsMerchant(api);
  const make = createFactories({ db: prisma, clock: api.clock });
  const member = await make.entityMember({
    entityId: f.merchant.entity.id,
    merchantUserId: clerk.merchantUserId,
    role: "clerk",
  });
  await make.storeMember({
    entityMemberId: member.id,
    storeId: f.merchant.store.id,
    addedByMemberId: f.merchant.owner.id,
  });
  ids = (
    await prisma.licenseLetter.findMany({
      where: { orderItemId: f.order.itemId },
      orderBy: { id: "asc" },
    })
  ).map((row) => row.id);
  expect(ids).toHaveLength(2);
}, 120_000);
afterAll(async () => {
  await f?.close();
});

it("真实路由按老板/归属/显式环境开关约束，正式环境拒绝测试配置", async () => {
  expect(HANDLERS.some((h) => h.route.operationId === mLicenseLetterTestConsent.operationId)).toBe(
    true,
  );
  const d = await detail(await send(ids[0]!));
  expect(d.testOnly).toBe(true);
  expect(d.testConsent?.notice).toContain("不构成正式商业授权");
  expect(d.testConsent?.preview.clauses).toHaveLength(3);
  expect(d.testConsent?.preview.signMode).toBe("test_checkbox");
  expect(d.canDownload).toBe(false);
  const body = bodyOf(d);
  expect((await send(ids[0]!, body, clerk.withStore(f.merchant.store.id))).status).toBe(403);
  expect((await send(ids[0]!, body, other.withStore(f.merchant.store.id))).status).toBe(403);
  expect((await send(ids[0]!, { ...body, accepted: false })).status).toBe(400);
  expect((await send(ids[0]!, { ...body, termsFp: "0".repeat(64) })).status).toBe(409);
  expect((await send(ids[0]!, body, owner.withStore(f.merchant.store.id), disabled)).status).toBe(
    404,
  );
  const closed = await detail(
    await send(ids[0]!, undefined, owner.withStore(f.merchant.store.id), disabled),
  );
  expect(closed).not.toHaveProperty("testConsent");
  expect(closed).not.toHaveProperty("testOnly");
  expect(() => loadEnv({ APP_ENV: "prod", LYX_LICENSE_TEST_CONSENT: "1" })).toThrow(
    "勾选测试确认只允许非正式环境",
  );
});

it("并发勾选只追加一条当前版本证据；全部账号确认后放行且不伪造PDF/签章", async () => {
  expect((await ready())[0]).toMatchObject({ ready: false, blockers: ["test_consent_required"] });
  const d = await detail(await send(ids[0]!)),
    body = bodyOf(d),
    key = uuidv7();
  const responses = await Promise.all([
    send(ids[0]!, body, undefined, api, key),
    send(ids[0]!, body),
  ]);
  for (const response of responses)
    expect((await detail(response)).testConsent?.acceptedAt).toBeTruthy();
  expect((await ready())[0]?.ready).toBe(false);
  await detail(await send(ids[0]!, body, undefined, api, key));
  const prisma = await handle.db.prisma();
  expect(
    await prisma.auditLog.count({
      where: { action: "docs.license.test_consent", targetId: ids[0] },
    }),
  ).toBe(1);
  const d2 = await detail(await send(ids[1]!));
  await detail(await send(ids[1]!, bodyOf(d2)));
  expect((await ready())[0]?.ready).toBe(true);
  const productionPolicy = await disabled.runtime.tx.run((tx) =>
    disabled.runtime.licenseLetters.ensureLicenseReadiness(
      tx,
      [f.order.itemId],
      "test:formal-policy",
    ),
  );
  expect(productionPolicy[0]?.ready).toBe(false);
  const revisions = await prisma.licenseLetterRevision.findMany({
    where: { licenseLetterId: { in: ids } },
  });
  for (const row of revisions) {
    expect(row.renderStatus).toBe("queued");
    expect(row.fileId).toBeNull();
    expect(row.signMode).toBeNull();
    expect(row.platformSignedAt).toBeNull();
  }
  expect(
    await prisma.licenseLetter.count({
      where: { id: { in: ids }, currentRevisionId: { not: null } },
    }),
  ).toBe(0);
});

it("当前版次更正后旧勾选与伪造指纹不能放行，必须重新阅读确认", async () => {
  const previous = await detail(await send(ids[0]!));
  await (
    await handle.db.prisma()
  ).store.update({
    where: { id: f.merchant.store.id },
    data: { name: "测试更名后的门店" },
  });
  const admin = await signInAsStaff(await handle.db.prisma(), {
    roleKey: "super_admin",
    now: api.clock.now(),
  });
  const corrected = await api.request(`/api/v1/admin/license-letters/${ids[0]}/correct`, {
    method: "POST",
    json: { correctionKinds: ["store_name"], note: "测试新版重新确认" },
    headers: { ...admin.headers, "Idempotency-Key": uuidv7() },
    peer: "198.19.209.200",
  });
  expect(corrected.status, await corrected.clone().text()).toBe(200);
  expect((await ready())[0]?.ready).toBe(false);
  expect((await send(ids[0]!, bodyOf(previous))).status).toBe(409);
  const current = await detail(await send(ids[0]!));
  expect(current.testConsent?.revisionId).not.toBe(previous.testConsent?.revisionId);
  expect(current.testConsent?.acceptedAt).toBeNull();
  await detail(await send(ids[0]!, bodyOf(current)));
  expect((await ready())[0]?.ready).toBe(true);
});
