import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { ENV_GROUPS, ENV_KEYS, EnvError, groupIssues, loadEnv } from "./env.js";
import type { EnvGroup, EnvSource } from "./env.js";

// 连接串在这里拼出来：口令是随机的标记串，用来断言“报错里不出现任何值”
const PG_MARK = "pgmark7f3a";
const REDIS_MARK = "rdmark91c2";
const DATABASE_URL = `postgresql://lyx:${PG_MARK}@localhost:5442/liyoxi`;
const REDIS_URL = `redis://:${REDIS_MARK}@localhost:6389/0`;

const temp = mkdtempSync(join(tmpdir(), "lyx-env-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

function fileWith(name: string, content: string): string {
  const path = join(temp, name);
  writeFileSync(path, content);
  return path;
}

/** 跑 loadEnv，必须抛 EnvError；返回它 */
function failure(source: EnvSource, groups?: readonly EnvGroup[]): EnvError {
  try {
    loadEnv(source, groups ? { groups } : {});
  } catch (error) {
    if (error instanceof EnvError) return error;
    throw error;
  }
  throw new Error("loadEnv 没有抛错");
}

const keysOf = (error: EnvError) => error.issues.map((issue) => issue.key);

describe("PORTAL_TICKET_TTL 部署配置", () => {
  const base = { APP_ENV: "local", DATABASE_URL, REDIS_URL };
  it("未配置保持Env原形（装配默认120秒）；明确配置进入真实Env", () => {
    expect(loadEnv(base)).not.toHaveProperty("PORTAL_TICKET_TTL");
    expect(loadEnv({ ...base, PORTAL_TICKET_TTL: "90" }).PORTAL_TICKET_TTL).toBe(90);
  });
  it.each(["0", "-1", "1.5", "NaN", "120s", "2147483648"])("拒绝无效秒数 %s 且不回显", (value) => {
    const error = failure({ ...base, PORTAL_TICKET_TTL: value });
    expect(keysOf(error)).toContain("PORTAL_TICKET_TTL");
    expect(error.issues.find((issue) => issue.key === "PORTAL_TICKET_TTL")?.reason).toBe(
      "须为正整数秒（不超过2147483647）",
    );
  });
});

describe("MinIO 本地端点", () => {
  const base = { APP_ENV: "local", DATABASE_URL, REDIS_URL };
  const endpoint = "http://127.0.0.1:9100";
  const publicEndpoint = "https://minio.example.invalid/";

  it("两个端点独立可选；空白当未配，保留已有缺省配置", () => {
    expect(loadEnv({ ...base, MINIO_ENDPOINT: " ", MINIO_PUBLIC_ENDPOINT: "" })).not.toHaveProperty(
      "MINIO",
    );
    expect(loadEnv({ ...base, MINIO_ENDPOINT: ` ${endpoint} ` }).MINIO).toEqual({ endpoint });
    expect(loadEnv({ ...base, MINIO_PUBLIC_ENDPOINT: publicEndpoint }).MINIO).toEqual({
      publicEndpoint,
    });
  });

  it.each(["local", "test"])("%s 可以给服务端和客户端不同端点；配置冻结", (appEnv) => {
    const env = loadEnv({
      ...base,
      APP_ENV: appEnv,
      MINIO_ENDPOINT: endpoint,
      MINIO_PUBLIC_ENDPOINT: publicEndpoint,
    });
    expect(env.MINIO).toEqual({ endpoint, publicEndpoint });
    expect(Object.isFrozen(env.MINIO)).toBe(true);
  });

  it.each(["stg", "prod"])("%s 拒绝本地 MinIO 覆盖", (appEnv) => {
    const error = failure({
      APP_ENV: appEnv,
      DATABASE_URL_FILE: fileWith(`minio-${appEnv}-pg`, DATABASE_URL),
      REDIS_URL_FILE: fileWith(`minio-${appEnv}-redis`, REDIS_URL),
      MINIO_ENDPOINT: endpoint,
      MINIO_PUBLIC_ENDPOINT: publicEndpoint,
    });
    expect(keysOf(error)).toEqual(["MINIO_ENDPOINT", "MINIO_PUBLIC_ENDPOINT"]);
    expect(error.message).toContain("只允许在 local、test 环境配置");
    expect(error.message).not.toContain(endpoint);
    expect(error.message).not.toContain(publicEndpoint);
  });

  const invalid = [
    "not-a-url",
    "ftp://minio.example.invalid",
    "http:////minio.example.invalid",
    "http://minio.example.invalid:99999",
    "http://minio.example.invalid/photos",
    "http://minio.example.invalid/../",
    "http://minio.example.invalid/%2e/",
    "http://minio.example.invalid?",
    "http://minio.example.invalid?marker=private",
    "http://minio.example.invalid#",
    "http://minio.example.invalid#private",
    "http://fake-user:fake-secret@minio.example.invalid",
    "http://@minio.example.invalid",
    "http://minio.example.invalid\\photos",
    "http://mini\no.example.invalid",
  ];
  for (const key of ["MINIO_ENDPOINT", "MINIO_PUBLIC_ENDPOINT"]) {
    it.each(invalid)(`${key} 拒绝非法 URL：%s；错误不带值`, (value) => {
      const error = failure({ ...base, [key]: value });
      expect(keysOf(error)).toEqual([key]);
      const text = `${error.message}\n${JSON.stringify(error.issues)}`;
      expect(text).not.toContain(value);
      expect(text).not.toContain("minio.example.invalid");
      expect(text).not.toContain("fake-user");
      expect(text).not.toContain("fake-secret");
    });
  }
});

describe("合格的配置", () => {
  it("local 下给明文连接串：通过，LOG_LEVEL 不填按 info", () => {
    const env = loadEnv({ APP_ENV: "local", DATABASE_URL, REDIS_URL });
    expect(env).toEqual({ APP_ENV: "local", LOG_LEVEL: "info", DATABASE_URL, REDIS_URL });
    expect(Object.isFrozen(env)).toBe(true);
  });

  it("test 下同样可以给明文", () => {
    expect(loadEnv({ APP_ENV: "test", DATABASE_URL, REDIS_URL }).APP_ENV).toBe("test");
  });

  it.each(["stg", "prod"])("%s 下用 *_FILE：读文件内容，去掉末尾换行", (appEnv) => {
    const env = loadEnv({
      APP_ENV: appEnv,
      LOG_LEVEL: "warn",
      DATABASE_URL_FILE: fileWith(`${appEnv}-pg`, `${DATABASE_URL}\n`),
      REDIS_URL_FILE: fileWith(`${appEnv}-redis`, `${REDIS_URL}\n`),
    });
    expect(env).toEqual({ APP_ENV: appEnv, LOG_LEVEL: "warn", DATABASE_URL, REDIS_URL });
  });

  it("local 下也可以用 *_FILE", () => {
    const env = loadEnv({
      APP_ENV: "local",
      DATABASE_URL_FILE: fileWith("local-pg", DATABASE_URL),
      REDIS_URL,
    });
    expect(env.DATABASE_URL).toBe(DATABASE_URL);
  });

  it("空串与只有空白的值当没填；首尾空白去掉", () => {
    const env = loadEnv({
      APP_ENV: " local ",
      LOG_LEVEL: "  ",
      DATABASE_URL: ` ${DATABASE_URL} `,
      DATABASE_URL_FILE: "",
      REDIS_URL,
      REDIS_URL_FILE: "   ",
    });
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.DATABASE_URL).toBe(DATABASE_URL);
  });

  it("不带参数时读 process.env", () => {
    const saved = { ...process.env };
    try {
      Object.assign(process.env, { APP_ENV: "test", DATABASE_URL, REDIS_URL });
      delete process.env.DATABASE_URL_FILE;
      delete process.env.REDIS_URL_FILE;
      delete process.env.LOG_LEVEL;
      expect(loadEnv().DATABASE_URL).toBe(DATABASE_URL);
    } finally {
      for (const key of ENV_KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  });
});

describe("缺必填变量即失败", () => {
  it("loadEnv({}) 抛错，列出缺的三个键名", () => {
    const error = failure({});
    expect(keysOf(error)).toEqual(["APP_ENV", "DATABASE_URL", "REDIS_URL"]);
    expect(error.message).toContain("环境变量校验失败");
    expect(error.message).toContain("  - APP_ENV: 必填");
    expect(error.message).toContain("  - DATABASE_URL: 必填，未配置");
    expect(error.message).toContain("  - REDIS_URL: 必填，未配置");
  });

  it("只缺一个连接串：只报它", () => {
    expect(keysOf(failure({ APP_ENV: "local", DATABASE_URL }))).toEqual(["REDIS_URL"]);
  });

  it("值是空串等于没填", () => {
    const error = failure({ APP_ENV: "local", DATABASE_URL: "", REDIS_URL });
    expect(keysOf(error)).toEqual(["DATABASE_URL"]);
  });
});

describe("写错的值", () => {
  it("APP_ENV、LOG_LEVEL 不在取值范围内", () => {
    const error = failure({ APP_ENV: "production", LOG_LEVEL: "verbose", DATABASE_URL, REDIS_URL });
    expect(keysOf(error)).toEqual(["APP_ENV", "LOG_LEVEL"]);
    expect(error.message).toContain("APP_ENV: 必填，只能是 local、test、stg、prod 之一");
  });

  it("连接串的协议不对", () => {
    const error = failure({
      APP_ENV: "local",
      DATABASE_URL: `mysql://lyx:${PG_MARK}@localhost:3306/liyoxi`,
      REDIS_URL: `http://${REDIS_MARK}.example.invalid`,
    });
    expect(keysOf(error)).toEqual(["DATABASE_URL", "REDIS_URL"]);
    expect(error.message).toContain("DATABASE_URL: 不是合法的 postgresql:// 连接串");
  });

  it("连接串不是 URL", () => {
    const error = failure({ APP_ENV: "local", DATABASE_URL: PG_MARK, REDIS_URL });
    expect(keysOf(error)).toEqual(["DATABASE_URL"]);
  });

  it("*_FILE 里的内容同样要过校验", () => {
    const error = failure({
      APP_ENV: "prod",
      DATABASE_URL_FILE: fileWith("bad-pg", `mysql://lyx:${PG_MARK}@db/liyoxi`),
      REDIS_URL_FILE: fileWith("ok-redis", REDIS_URL),
    });
    expect(keysOf(error)).toEqual(["DATABASE_URL"]);
  });
});

describe("stg、prod 只认 *_FILE", () => {
  it.each(["stg", "prod"])("%s 下连接串给明文即抛错", (appEnv) => {
    const error = failure({ APP_ENV: appEnv, DATABASE_URL, REDIS_URL });
    expect(keysOf(error)).toEqual(["DATABASE_URL", "REDIS_URL"]);
    expect(error.message).toContain(
      `DATABASE_URL: ${appEnv} 环境只认 DATABASE_URL_FILE，不接受明文`,
    );
    expect(error.message).toContain(`REDIS_URL: ${appEnv} 环境只认 REDIS_URL_FILE，不接受明文`);
  });

  it("明文与 *_FILE 同时给：任何环境都抛错", () => {
    const error = failure({
      APP_ENV: "local",
      DATABASE_URL,
      DATABASE_URL_FILE: fileWith("both-pg", DATABASE_URL),
      REDIS_URL,
    });
    expect(keysOf(error)).toEqual(["DATABASE_URL"]);
    expect(error.message).toContain("DATABASE_URL: 与 DATABASE_URL_FILE 只能给一个");
  });

  it("*_FILE 指的文件不存在或是空的", () => {
    const error = failure({
      APP_ENV: "prod",
      DATABASE_URL_FILE: join(temp, "no-such-file"),
      REDIS_URL_FILE: fileWith("empty-redis", "\n"),
    });
    expect(error.issues).toEqual([
      { key: "DATABASE_URL_FILE", reason: "所指的文件读不了" },
      { key: "REDIS_URL_FILE", reason: "所指的文件是空的" },
    ]);
  });
});

describe("报错不含任何值", () => {
  const secretFile = fileWith("secret-pg", `mysql://lyx:${PG_MARK}@db/liyoxi`);
  const cases: Array<[string, EnvSource]> = [
    ["写错的值", { APP_ENV: "wrongenv", LOG_LEVEL: "wronglevel", DATABASE_URL: PG_MARK }],
    [
      "协议不对的连接串",
      { APP_ENV: "local", DATABASE_URL: `x://${PG_MARK}`, REDIS_URL: `y://${REDIS_MARK}` },
    ],
    ["prod 下的明文", { APP_ENV: "prod", DATABASE_URL, REDIS_URL }],
    ["明文与文件都给", { APP_ENV: "test", DATABASE_URL, DATABASE_URL_FILE: secretFile, REDIS_URL }],
    [
      "文件内容不合格",
      { APP_ENV: "prod", DATABASE_URL_FILE: secretFile, REDIS_URL_FILE: secretFile },
    ],
    ["文件不存在", { APP_ENV: "prod", DATABASE_URL_FILE: join(temp, "missing-marker") }],
  ];

  it.each(cases)("%s", (_label, source) => {
    const error = failure(source);
    const text = `${error.message}\n${JSON.stringify(error.issues)}`;
    for (const value of Object.values(source)) {
      if (value === undefined || value === "") continue;
      // local、test、stg、prod 这些取值本身会出现在“只能是 … 之一”的说明里，不算泄露
      if (["local", "test", "stg", "prod"].includes(value)) continue;
      expect(text).not.toContain(value);
    }
    for (const mark of [PG_MARK, REDIS_MARK, "wrongenv", "wronglevel", "missing-marker", temp]) {
      expect(text).not.toContain(mark);
    }
  });
});

describe("成组变量成对校验", () => {
  const pay: EnvGroup = {
    name: "微信支付",
    keys: ["WXPAY_MCH_ID", "WXPAY_CERT_SERIAL", "WXPAY_PRIVATE_KEY_FILE"],
  };
  const base = { APP_ENV: "local", DATABASE_URL, REDIS_URL };

  it("登记的组：两份密钥文件（W0-14）与微信完整配置（W2-21）", () => {
    expect(ENV_GROUPS).toEqual([
      {
        name: "腾讯云短信",
        keys: ["SMS_SECRET_ID_FILE", "SMS_SECRET_KEY_FILE", "SMS_SDK_APP_ID", "SMS_REGION"],
      },
      { name: "字段加密与盲索引密钥", keys: ["DATA_KEYS_FILE", "BIDX_KEYS_FILE"] },
      {
        name: "微信小程序与唯一消息接收地址",
        keys: [
          "WECHAT_APPID",
          "WECHAT_SECRET_FILE",
          "WECHAT_MESSAGE_TOKEN_FILE",
          "WECHAT_MESSAGE_AES_KEY_FILE",
        ],
      },
    ]);
  });

  it("全不配：通过", () => {
    expect(groupIssues({}, [pay])).toEqual([]);
    expect(loadEnv(base, { groups: [pay] }).APP_ENV).toBe("local");
  });

  it("全配：通过", () => {
    const source = { WXPAY_MCH_ID: "m", WXPAY_CERT_SERIAL: "s", WXPAY_PRIVATE_KEY_FILE: "f" };
    expect(groupIssues(source, [pay])).toEqual([]);
  });

  it("半配即抛错：逐个报出缺的键，不带已配的值", () => {
    const error = failure({ ...base, WXPAY_MCH_ID: "mch-mark-551" }, [pay]);
    expect(keysOf(error)).toEqual(["WXPAY_CERT_SERIAL", "WXPAY_PRIVATE_KEY_FILE"]);
    expect(error.message).toContain(
      "WXPAY_CERT_SERIAL: 与 WXPAY_MCH_ID、WXPAY_PRIVATE_KEY_FILE 成组（微信支付），这一组只配了一部分，缺这一项",
    );
    expect(error.message).not.toContain("mch-mark-551");
  });

  it("组里的空串当没配", () => {
    const source = { WXPAY_MCH_ID: "m", WXPAY_CERT_SERIAL: " ", WXPAY_PRIVATE_KEY_FILE: "f" };
    expect(groupIssues(source, [pay]).map((issue) => issue.key)).toEqual(["WXPAY_CERT_SERIAL"]);
  });

  it("多个组各自判断；与别的问题一并列出", () => {
    const cos: EnvGroup = {
      name: "对象存储",
      keys: ["TEST_STORAGE_BUCKET", "TEST_STORAGE_REGION"],
    };
    const error = failure({ APP_ENV: "local", REDIS_URL, TEST_STORAGE_REGION: "r" }, [pay, cos]);
    expect(keysOf(error)).toEqual(["DATABASE_URL", "TEST_STORAGE_BUCKET"]);
  });
});

describe("键名清单", () => {
  it("ENV_KEYS 列全了 loadEnv 读的键", () => {
    expect(ENV_KEYS).toEqual([
      "APP_ENV",
      "LOG_LEVEL",
      "DATABASE_URL",
      "DATABASE_URL_FILE",
      "REDIS_URL",
      "REDIS_URL_FILE",
      "MINIO_ENDPOINT",
      "MINIO_PUBLIC_ENDPOINT",
      "DATA_KEYS_FILE",
      "BIDX_KEYS_FILE",
      "AUTH_KEYS_FILE",
      "ADMIN_IP_ALLOWLIST",
      "CERT_DOMAINS",
      "PORTAL_PUBLIC_ORIGIN",
      "PORTAL_TICKET_TTL",
      "LYX_PDF_FONT_DIR",
      "LYX_LICENSE_TEST_CONSENT",
      "ESIGN_SSM_REGION",
      "ESIGN_SSM_SECRET_NAME",
      "ESIGN_SSM_VERSION_ID",
      "ESIGN_SSM_STS_CREDENTIALS_FILE",
      "STAGING_PAY_ENTITY_IDS",
      "BACKUP_FILE",
      "ALERTS_FILE",
      "SMS_SECRET_ID_FILE",
      "SMS_SECRET_KEY_FILE",
      "SMS_SDK_APP_ID",
      "SMS_REGION",
      "WECHAT_PAY_FILE",
      "WECHAT_APPID",
      "WECHAT_SECRET_FILE",
      "WECHAT_MESSAGE_TOKEN_FILE",
      "WECHAT_MESSAGE_AES_KEY_FILE",
      "CLIENT_ERROR_PROJECTS_FILE",
      "SERVER_ERRORS_FILE",
      "COS_REGION",
      "COS_BUCKET_SECURE",
      "COS_BUCKET_ASSET",
      "COS_BUCKET_MEDIA",
      "COS_BUCKET_PUB",
      "COS_SIGNER_KEYS_FILE",
      "COS_STS_ISSUER_KEYS_FILE",
      "COS_WORKER_KEYS_FILE",
      "CI_REGION",
      "CI_BUCKET_SECURE",
      "CI_BUCKET_ASSET",
      "CI_BUCKET_MEDIA",
      "CI_BUCKET_PUB",
      "CI_WORKER_KEYS_FILE",
      "CI_CALLBACK_KEY_FILE",
      "CI_CALLBACK_ORIGIN",
      "MEDIA_PRODUCTION_FILE",
      "ASR_TENCENT_FILE",
      "OCR_TENCENT_FILE",
      "MAIL_TENCENT_FILE",
      "LLM_DOMESTIC_FILE",
      "ASR_CALLBACK_ORIGIN",
      "ASR_CALLBACK_KEY_FILE",
    ]);
    const base = { APP_ENV: "test", DATABASE_URL, REDIS_URL };
    expect(loadEnv(base).OCR_TENCENT).toBeUndefined();
    const config = {
      secretId: "PUBLIC_OCR_ID",
      secretKey: "PUBLIC_OCR_SECRET",
      region: "ap-guangzhou",
    };
    const json = JSON.stringify(config);
    const source = { ...base, OCR_TENCENT_FILE: fileWith("ocr-public.json", json) };
    const parsed = loadEnv(source);
    expect(parsed.OCR_TENCENT).toEqual(config);
    expect(Object.isFrozen(parsed.OCR_TENCENT)).toBe(true);
    const exact = json + " ".repeat(4096 - Buffer.byteLength(json));
    expect(
      loadEnv({ ...base, OCR_TENCENT_FILE: fileWith("ocr-4096.json", exact) }).OCR_TENCENT,
    ).toEqual(config);
    for (const value of [
      JSON.stringify({ secretId: config.secretId }),
      JSON.stringify({ ...config, url: "https://private-ocr.invalid" }),
      JSON.stringify({ ...config, region: "private-region-marker" }),
      "private-json-marker{",
      exact + " ",
    ]) {
      const error = failure({ ...base, OCR_TENCENT_FILE: fileWith("ocr-invalid.json", value) });
      expect(keysOf(error)).toEqual(["OCR_TENCENT_FILE"]);
      for (const marker of [
        temp,
        config.secretId,
        config.secretKey,
        "private-ocr",
        "private-region",
        "private-json",
      ])
        expect(error.message).not.toContain(marker);
    }
    const plaintext = failure({ ...base, OCR_TENCENT: json });
    expect(keysOf(plaintext)).toEqual(["OCR_TENCENT"]);
    expect(plaintext.message).not.toContain(config.secretKey);
  });
});

// W0-14 验收第 10 条：密钥只认文件。密钥是现造的固定字节，不是任何环境在用的密钥
describe("字段加密与盲索引的密钥文件", () => {
  const base = { APP_ENV: "local", DATABASE_URL, REDIS_URL };
  const key = (fill: number) => Buffer.alloc(32, fill).toString("base64");
  const dataKeys = { current: "k2", keys: { k1: key(1), k2: key(2) } };
  const bidxKeys = { phone: key(3), uscc: Buffer.alloc(32, 4).toString("base64url") };
  const dataFile = fileWith("data-keys.json", JSON.stringify(dataKeys));
  const bidxFile = fileWith("bidx-keys.json", `${JSON.stringify(bidxKeys)}\n`);

  it("两份文件都合法：通过，内容原样给出；都不配：通过，Env 里没有这两项", () => {
    const env = loadEnv({ ...base, DATA_KEYS_FILE: dataFile, BIDX_KEYS_FILE: bidxFile });
    expect(env.DATA_KEYS).toEqual(dataKeys);
    expect(env.BIDX_KEYS).toEqual(bidxKeys);
    expect(Object.keys(loadEnv(base))).toEqual([
      "APP_ENV",
      "LOG_LEVEL",
      "DATABASE_URL",
      "REDIS_URL",
    ]);
  });

  it.each(["local", "test", "prod"])("%s 下给明文变量 DATA_KEYS、BIDX_KEYS 即失败", (appEnv) => {
    const source = {
      APP_ENV: appEnv,
      DATABASE_URL_FILE: fileWith(`keys-${appEnv}-pg`, DATABASE_URL),
      REDIS_URL_FILE: fileWith(`keys-${appEnv}-redis`, REDIS_URL),
      DATA_KEYS: JSON.stringify(dataKeys),
      BIDX_KEYS: JSON.stringify(bidxKeys),
    };
    const error = failure(source);
    expect(error.issues).toEqual([
      { key: "DATA_KEYS", reason: "密钥只认 DATA_KEYS_FILE（值是文件路径），任何环境都不接受明文" },
      { key: "BIDX_KEYS", reason: "密钥只认 BIDX_KEYS_FILE（值是文件路径），任何环境都不接受明文" },
    ]);
    // 文件也给了，明文变量照样不收
    const both = failure({ ...source, DATA_KEYS_FILE: dataFile, BIDX_KEYS_FILE: bidxFile });
    expect(keysOf(both)).toEqual(["DATA_KEYS", "BIDX_KEYS"]);
  });

  it("只配一份：成组校验报出缺的那一项", () => {
    expect(keysOf(failure({ ...base, DATA_KEYS_FILE: dataFile }))).toEqual(["BIDX_KEYS_FILE"]);
    expect(keysOf(failure({ ...base, BIDX_KEYS_FILE: bidxFile }))).toEqual(["DATA_KEYS_FILE"]);
  });

  const KEY_MARK = Buffer.alloc(31, 9).toString("base64");
  const bad: Array<[string, string, string, string]> = [
    ["DATA_KEYS_FILE", "不是 JSON", `{ current: ${KEY_MARK}`, "文件内容不是合法的 JSON"],
    [
      "DATA_KEYS_FILE",
      "形状不对",
      JSON.stringify({ keys: dataKeys.keys }),
      "文件内容要是 { current, keys }",
    ],
    [
      "DATA_KEYS_FILE",
      "kid 带冒号",
      JSON.stringify({ current: "a:b", keys: { "a:b": key(1) } }),
      "kid 只能用字母、数字、下划线、连字符",
    ],
    [
      "DATA_KEYS_FILE",
      "密钥只有 31 字节",
      JSON.stringify({ current: "k1", keys: { k1: KEY_MARK } }),
      "每把密钥要是 base64 写的 32 字节",
    ],
    [
      "DATA_KEYS_FILE",
      "current 不在 keys 里",
      JSON.stringify({ current: "k9", keys: dataKeys.keys }),
      "current 指的 kid 不在 keys 里",
    ],
    ["BIDX_KEYS_FILE", "空对象", "{}", "文件内容要是“用途 → 密钥”的映射，至少一项"],
    ["BIDX_KEYS_FILE", "用途写法不对", JSON.stringify({ Phone: key(3) }), "用途只能是小写字母开头"],
    [
      "BIDX_KEYS_FILE",
      "密钥不是 base64",
      JSON.stringify({ phone: "x".repeat(40) }),
      "每把密钥要是",
    ],
  ];

  it.each(bad)("%s %s：失败，报错不带文件内容", (fileKey, label, content, reason) => {
    const source = { ...base, DATA_KEYS_FILE: dataFile, BIDX_KEYS_FILE: bidxFile };
    const error = failure({
      ...source,
      [fileKey]: fileWith(`bad-${fileKey}-${label}.json`, content),
    });
    expect(keysOf(error)).toEqual([fileKey]);
    expect(error.issues[0]?.reason).toContain(reason);
    for (const mark of [KEY_MARK, key(1), key(3), temp]) expect(error.message).not.toContain(mark);
  });

  it("文件不存在：只报键名", () => {
    const error = failure({
      ...base,
      DATA_KEYS_FILE: join(temp, "no-keys"),
      BIDX_KEYS_FILE: bidxFile,
    });
    expect(error.issues).toEqual([{ key: "DATA_KEYS_FILE", reason: "所指的文件读不了" }]);
  });

  it(".env.example 里两项只有占位路径", () => {
    const example = readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8");
    const lines = example.split("\n").filter((line) => /^(DATA|BIDX)_KEYS/.test(line));
    expect(lines).toEqual(["DATA_KEYS_FILE=<文件路径>", "BIDX_KEYS_FILE=<文件路径>"]);
  });
});

// W1-01a：后台登录的三把密钥放一份文件，只认文件路径。密钥是现造的固定字节，不是任何环境在用的密钥
describe("后台登录的密钥文件", () => {
  const base = { APP_ENV: "local", DATABASE_URL, REDIS_URL };
  const key = (fill: number) => Buffer.alloc(32, fill).toString("base64");
  const authKeys = {
    ticket: key(11),
    device: key(12),
    mfa: { current: "m1", keys: { m1: key(13) } },
  };
  const authFile = fileWith("auth-keys.json", JSON.stringify(authKeys));

  it("文件合法：通过，内容原样给出；不配：Env 里没有这一项，也不要求与别的密钥成组", () => {
    expect(loadEnv({ ...base, AUTH_KEYS_FILE: authFile }).AUTH_KEYS).toEqual(authKeys);
    expect(loadEnv(base).AUTH_KEYS).toBeUndefined();
  });

  it.each(["local", "test", "prod"])("%s 下给明文变量 AUTH_KEYS 即失败", (appEnv) => {
    const error = failure({
      APP_ENV: appEnv,
      DATABASE_URL_FILE: fileWith(`auth-${appEnv}-pg`, DATABASE_URL),
      REDIS_URL_FILE: fileWith(`auth-${appEnv}-redis`, REDIS_URL),
      AUTH_KEYS: JSON.stringify(authKeys),
      AUTH_KEYS_FILE: authFile,
    });
    expect(error.issues).toEqual([
      { key: "AUTH_KEYS", reason: "密钥只认 AUTH_KEYS_FILE（值是文件路径），任何环境都不接受明文" },
    ]);
  });

  const SHORT = Buffer.alloc(31, 9).toString("base64");
  const bad: Array<[string, string, string]> = [
    ["不是 JSON", `{ ticket: ${SHORT}`, "文件内容不是合法的 JSON"],
    [
      "缺 device",
      JSON.stringify({ ticket: key(11), mfa: authKeys.mfa }),
      "文件内容要是 { ticket, device, mfa }",
    ],
    [
      "ticket 只有 31 字节",
      JSON.stringify({ ...authKeys, ticket: SHORT }),
      "各是 base64 写的 32 字节",
    ],
    ["缺 mfa", JSON.stringify({ ticket: key(11), device: key(12) }), "mfa 一项不合格"],
    [
      "mfa 的 current 不在 keys 里",
      JSON.stringify({ ...authKeys, mfa: { current: "m9", keys: authKeys.mfa.keys } }),
      "current 指的 kid 不在 keys 里",
    ],
  ];

  it.each(bad)("%s：失败，报错不带文件内容", (label, content, reason) => {
    const error = failure({ ...base, AUTH_KEYS_FILE: fileWith(`bad-auth-${label}.json`, content) });
    expect(keysOf(error)).toEqual(["AUTH_KEYS_FILE"]);
    expect(error.issues[0]?.reason).toContain(reason);
    for (const mark of [SHORT, key(11), key(13), temp]) expect(error.message).not.toContain(mark);
  });

  it(".env.example 里这一项只有占位路径", () => {
    const example = readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8");
    expect(example.split("\n").filter((line) => line.startsWith("AUTH_KEYS"))).toEqual([
      "AUTH_KEYS_FILE=<文件路径>",
    ]);
  });
});

// W222：公开虚构腾讯凭据，FILE-only 与部分配置拒绝。
describe("腾讯短信成组环境配置", () => {
  const base = { APP_ENV: "local", DATABASE_URL, REDIS_URL };
  const idFile = fileWith("sms-id.txt", "AKIDEXAMPLE0000000");
  const keyFile = fileWith("sms-key.txt", "SECRETKEYEXAMPLE0000000");
  it("全组经文件加载；不配则省略SMS", () => {
    expect(loadEnv(base).SMS).toBeUndefined();
    expect(
      loadEnv({
        ...base,
        SMS_SECRET_ID_FILE: idFile,
        SMS_SECRET_KEY_FILE: keyFile,
        SMS_SDK_APP_ID: "1400006666",
        SMS_REGION: "ap-guangzhou",
      }).SMS,
    ).toEqual({
      secretId: "AKIDEXAMPLE0000000",
      secretKey: "SECRETKEYEXAMPLE0000000",
      sdkAppId: "1400006666",
      region: "ap-guangzhou",
    });
  });
  it("半配及任何环境明文拒绝，错误不泄露内容或路径", () => {
    const missing = failure({ ...base, SMS_SDK_APP_ID: "1400006666" });
    expect(keysOf(missing)).toContain("SMS_SECRET_KEY_FILE");
    const error = failure({ ...base, SMS_SECRET_KEY: "private-value", SMS_SECRET_ID_FILE: idFile });
    expect(error.message).not.toContain("private-value");
    expect(error.message).not.toContain(idFile);
  });
  it("密钥文件4KiB实际字节边界、目录和非法内容受控；失败不泄露路径/内容", () => {
    const source = {
      ...base,
      SMS_SECRET_ID_FILE: idFile,
      SMS_SECRET_KEY_FILE: keyFile,
      SMS_SDK_APP_ID: "1400006666",
      SMS_REGION: "ap-guangzhou",
    };
    const secret = "AKIDEXAMPLE0000000";
    const padded = fileWith("sms-4096.txt", " ".repeat(4096 - secret.length) + secret);
    expect(loadEnv({ ...source, SMS_SECRET_ID_FILE: padded }).SMS?.secretId).toBe(
      "AKIDEXAMPLE0000000",
    );
    for (const path of [
      temp,
      fileWith("sms-4097.txt", " ".repeat(4097 - secret.length) + secret),
      fileWith("sms-bad.txt", "private-marker-content!"),
    ]) {
      const error = failure({ ...source, SMS_SECRET_ID_FILE: path });
      expect(keysOf(error)).toContain("SMS_SECRET_ID_FILE");
      expect(error.message).not.toContain(path);
      expect(error.message).not.toContain("private-marker-content");
    }
  });
});

// W2-18：全部是示例 DSN，未连接外部项目。
describe("客户端错误项目 FILE", () => {
  const base = { APP_ENV: "test", DATABASE_URL, REDIS_URL };
  const project = {
    dsn: "https://publickey@example.invalid/42",
    upstreamDsn: "https://upstreamkey@upstream.invalid/sentry/7",
  };
  it("未配置降级；完整 FILE 严格读取", () => {
    expect(loadEnv(base).CLIENT_ERROR_PROJECTS).toBeUndefined();
    expect(
      loadEnv({
        ...base,
        CLIENT_ERROR_PROJECTS_FILE: fileWith(
          "report-projects",
          JSON.stringify({ projects: [project] }),
        ),
      }).CLIENT_ERROR_PROJECTS,
    ).toEqual({ projects: [project] });
  });
  it.each([
    { projects: [] },
    { projects: [project, project] },
    { projects: [project], extra: true },
    { projects: [{ ...project, extra: true }] },
    { projects: [{ dsn: "http://publickey@example.invalid/42" }] },
    { projects: [{ dsn: "https://publickey:secret@example.invalid/42" }] },
    { projects: [{ dsn: "https://publickey@example.invalid/42?query=secret" }] },
    { projects: [{ dsn: "https://publickey@example.invalid/abc" }] },
    { projects: [{ ...project, upstreamDsn: "https://key@upstream.invalid/7#secret" }] },
  ])("非法项目受控拒绝，不输出 DSN 或文件路径", (content) => {
    const path = fileWith("bad-projects", JSON.stringify(content));
    const error = failure({ ...base, CLIENT_ERROR_PROJECTS_FILE: path });
    expect(keysOf(error)).toEqual(["CLIENT_ERROR_PROJECTS_FILE"]);
    expect(error.message).not.toContain(path);
    expect(error.message).not.toContain("publickey");
    expect(error.message).not.toContain("secret");
  });
  it("明文配置在任意环境均拒绝", () => {
    const error = failure({
      ...base,
      CLIENT_ERROR_PROJECTS: JSON.stringify({ projects: [project] }),
    });
    expect(keysOf(error)).toEqual(["CLIENT_ERROR_PROJECTS"]);
  });
});
