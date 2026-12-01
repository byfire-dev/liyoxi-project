# infra/ci：检查脚本与门禁

依据：[开发计划](../../docs/08-development-plan.md) 第 5.3 节“门禁改动”行、第 5.5 节、第 10.1 节；W0-03 任务书。
脚本都是 `.mjs`，不引依赖，用法写在各自开头的注释里。用例在 `test/`（Vitest 的 `infra` 项目），真 git、真子进程，在仓库外的临时目录里造反例。

## 1. 这里有什么

| 文件 | 做什么 | 谁在跑 |
| --- | --- | --- |
| `check-rename.mjs` | 换名检查 | `pnpm check:rename`；CI |
| `check-release-age.mjs` | 锁文件里的版本都发布满 7 天 | CI（`--since` 只查新增的） |
| `check-layers.mjs`、`layers.json` | 模块分层登记与目录一一对应 | `pnpm depcheck`；CI |
| `check-env-example.mjs` | `.env.example` 的键集合等于 `loadEnv` 的键集合，值都是占位 | CI |
| `check-colors.mjs`、`colors-allowlist.txt` | 页面不写色值：三个前端的 `src` 里出现十六进制、颜色函数或 Sass 的颜色运算即失败。白名单初始为空，按 `frozen` 登记，加条目走单独的 `gate-change` PR | `pnpm lint:colors`；CI |
| `check-untracked.mjs` | 给定目录下没有 git 未跟踪的文件（生成物都已入库） | `pnpm design:check` 的第三步；CI |
| `secret-scan.mjs` | 密钥扫描：gitleaks 官方镜像的固定标签，扫 HEAD 能到的全部提交，合并提交按它相对第一个父提交的差异扫（别的分支上的提交由它自己的 PR 扫）。放行项只在仓库根的 `.gitleaks.toml`，逐条写原因；写在被扫文件里的行内放行注释（`gitleaks:allow`）不认。所有文件都按文本出差异（`--text`），`.gitattributes` 里把一类文件标成 `-diff`、`binary` 也照扫。git 历史没读全（gitleaks 报了 git 的错误）按没跑完算，不报通过 | CI；本机要有 Docker |
| `classify-gate-changes.mjs`、`gate-files.json` | 门禁改动分类：只增（`gate-touch`）与放松（`gate-change`） | CI 的 `gate-classify` 任务 |
| `ci-required.mjs` | 汇总任务 `required`：判定必过任务的结论，统计耗时，出 `ci-duration.json` | CI 的 `required` 任务 |
| `normalize-browser-apt-source.mjs` | 临时 Ubuntu runner 的 Azure Ubuntu 源改为官方 HTTPS URI，兼容 legacy/deb822 及实际 runner 的 `apt-mirrors.txt` 镜像列表，保留套件、组件、签名、镜像优先级与第三方源；先验证全部路径，拒绝软链接。不安装包或更新索引 | `web` 的两处及 `web-live` 的一处 Playwright 安装步骤之前，沿用各自受影响条件；本地测试用 `--root` 指向自有临时目录 |
| `status-summary.mjs` | 核对各包的状态文件合不合规；生成状态汇总 `docs/plan/status/SUMMARY.md`（不入库，要看时现生成） | CI 用 `--check` 只核对状态文件；`pnpm status:summary` 在本地现生成（第 6 节） |
| `selftest/run.mjs`、`selftest/cases/` | 门禁自测：一个反例一个文件 | `pnpm gates:selftest`；CI |
| `isolation-shard.mjs` | 测试隔离的全量分片跑：范围同 `pnpm test:isolation --scope connected`，分成互不重叠的几片，一次跑一片（两个会话同时跑），核对交给 `packages/services/src/testing/isolation.mjs --check`（第 2 节） | CI 的 `test-isolation` 与它的另七片；本地 `node infra/ci/isolation-shard.mjs --shard 1/8` |
| `db-catalog-diff.mjs`、`db-lib.mjs`、`db-post-init-lib.mjs` | 系统目录比对：冻结草稿与仅首版迁移独立证明七类等价及首版数量；现行参照与目标七类逐项比较，数量读当前快照，目标六类结构与快照、Prisma 只读库→schema diff 一致。连接与计数共用 `db-lib.mjs` | `pnpm db:catalog-diff`；CI |
| `db-verify-managed.mjs` | 托管库验证（W0-05）：两个扩展可建、迁移跑通、数量对得上；不打印连接串 | `pnpm db:verify-managed`；业主在托管库上跑 |
| `db-verify-grants.mjs`、`db-grants-rules.mjs` | 角色与授权的核对（W0-06a）：两个角色在、成员与属主合规、授权生效、分区表可写可查；只读系统目录（另有一处插完即回滚的写入），不打印连接串。前一份是命令，后一份是不连库的判定规则（拆开是为了用例能不动实例就验到成员那几条）。期望的授权不写在脚本里，读 `packages/db/src/grants.expected.json`（与权限测试共用，不是门禁文件）：加表、加函数、改一张表的授权的包往那里加行、改行，脚本与它的用例不用改，用例里不写数量、不点名表的权限（[packages/db/README.md](../../packages/db/README.md) 第 9 节）。缺省只认 `lyx_` 开头的库名，核对别的库名加 `--database <库名>`；要 PostgreSQL 16 及以上。没有改 `db-verify-managed.mjs`（改已有的检查脚本是放松类改动），做成它的后置步骤 | `pnpm db:verify-grants`；根脚本 `postdb:verify-managed` 让 `pnpm db:verify-managed` 成功后自动接着跑（要经 pnpm 跑才有这一步；`test/db-verify-managed-hook.test.ts` 把它钉住，核对不通过时整条命令的退出码也钉住） |
| `grants-floor.txt` | 授权下限清单（W0-06a）：受限的表上应用角色最多能有什么权限，一行一张表。期望数据不是门禁文件，这一份是：按 `append` 判，加行（新登记一张受限的表）算只增，删行、改行（放开）算放松，要走单独的 `gate-change` PR。期望与库里的授权都不得超过它，受限的表都得登记。写法与放开的走法见文件开头 | `db-verify-grants.mjs`；`test/grants-floor.test.ts`（不连库） |
| `contract-compat.mjs` | C77/C78：标签快照与当前 OpenAPI 比六类破坏；退役记录 frozen，5 个在役小程序版本只提醒 | `pnpm contract:compat`；verify；`test/contract-compat.test.ts` 与两条 `selftest/cases/contract-compat-*` |
| `fixtures/` | tsconfig 预设的最小工程；依赖方向与分层的反例夹具 | `pnpm typecheck`；用例与门禁自测 |
| `pages/generate.mjs`、`pages/sources/` | 页面清单：由后台菜单登记表与下载页页面清单生成 `docs/plan/pages.md`。一个端一个数据源文件，自动收集；小程序的由 W0-27a 往 `sources/` 里加 | `node infra/ci/pages/generate.mjs`；CI 用 `--check` 核对无差异 |
| `apps/admin/scripts/check-build.mjs`（不在本目录） | 后台与下载页的构建产物检查：文件名带内容哈希、写入了构建号、是生产构建、不含夹具的标记 | 两个应用各自的 `build` 脚本，即 `pnpm admin:build`、`pnpm portal:build`；CI |
| `apps/admin/scripts/e2e-affected.mjs`（不在本目录） | 后台冒烟的受影响范围判断：PR 改到后台或它依赖的部分才跑，推到 main 一律跑 | CI 的“后台冒烟要不要跑”一步 |
| `check-type-hoist.mjs` | 类型解析不靠提升：写 JSX 的工程解析类型时，不许经 pnpm 的私有提升目录落到各工程装得不一样的包上；工程自己声明的类型包在程序里只许出现自己装的那一份（第 7 节） | `pnpm check:type-hoist`；CI |
| `landed.mjs`、`landed-baseline.txt` | 已落地判定与待落地清单（W0-10）：一条 V1.0 接口“已落地”= 挂了真实处理器 + 有接口层测试引用它的 operationId + 不在留桩清单；待落地数高于基线即失败（第 7 节） | CI（`--check --report`）；里程碑退出时加 `--require` |
| `plan-routes.mjs` | 计划 第 8.2 节的表由路由清单生成（W0-10）：V1.0 的接口都有里程碑，表与清单无差异；另出业主评审用的归属汇总 | CI（`--check --summary`）；改了归属后本地跑 `--write` |
| `natural-constraints.mjs` | natural 幂等的约束名核对（W0-10）：契约里写的每个约束名在迁移后的库里都找得到 | CI；只读 `lyx_migrate_check` |
| `api-check.mjs` | api-check 进 CI（W0-10）：跑 `tools/api-check/check.py`，“表.列”一项未核对按失败算；通过后用两个生成脚本重新生成三份登记文档（`docs/api/registry-*.md`），`git diff --exit-code` | CI；只读 `lyx_migrate_check` |
| `db-snapshot.mjs`、`db-structure-lib.mjs` | 结构快照（W0-06b）：空库上跑完全部迁移，把表、列、约束、索引、触发器、函数六类读成 `packages/db/snapshot/structure.txt`（生成物，不含分区子表）；每个 PR 重新生成后与入库的比。`db-structure-lib.mjs` 是下面几个脚本共用的部分（建临时库跑迁移、规范化、快照读写、逐条比、分区断言的规则），自己不是命令（第 8 节） | `pnpm db:snapshot`、`pnpm db:snapshot:check`；CI |
| `db-constraints.mjs` | 约束清单比对（W0-06b）：拿一个跑完迁移的库与快照逐条比，数量与快照、06 第 1 节三处对得上。只读，能对已经部署的库跑 | `pnpm db:constraints:check`；CI |
| `db-partition-assert.mjs` | 分区断言（W0-06b）：兜底分区在且为空，当月与未来 3 个月的分区在，子表上的触发器齐全。只读 | `pnpm db:partitions:assert`；CI |
| `migration-lint.mjs` | 迁移规范检查（W0-06b；D7 第 8.3 节第 5 条）：四类语句要带 `-- lyx:allow <理由>`；已经合并的迁移不能改。不连库 | `pnpm db:migration-lint`；CI |
| `draft-freeze.mjs`、`draft-freeze.sha256` | 草稿冻结守卫（W0-06b）：`docs/data-model/schema.prisma` 与 `constraints/` 的 sha256 等于登记值。登记值按 `frozen` 登记，改它走单独的 `gate-change` PR。不连库 | `pnpm db:draft-freeze:check`；CI |
| `check-mp-size.mjs` | 小程序体积门禁（W0-27a）：主包 ≤1,500KB、各分包 ≤800KB；分包取产物里 `app.json` 的声明，主包是总量减各分包；打印各包体积 | `pnpm weapp:build` 的最后一步；CI 的“小程序体积门禁”一步 |
| `apps/weapp/scripts/shots-affected.mjs`（不在本目录） | 小程序截图的受影响范围判断：PR 改到小程序或页面上看得见的设计变量才跑，推到 main 一律跑。截图是页面证据，不是门禁 | CI 的“小程序截图要不要跑”一步 |
| `check-copy.mjs`、`copy-rules.json` | 文案约束扫描（W1-05；规范 第 11 节）：规则表里的词不出现在它管的页面源码（字符串、模板字符串、JSX 文本；注释不扫）、页面标题与错误码的默认文案里，登记的说法里的不算。第一版只有“登录相关文案不出现‘微信’”一条。规则表是门禁文件（`append`）：加规则是只增，删改规则、往 `phrases` 里加一行是放松。取文本用的是根上装的 `typescript`（同 `check-type-hoist.mjs`） | `pnpm lint:copy`；CI |
| `infra/stack/up.mjs`、`smoke.mjs`（不在本目录） | 本地整套环境（W1-22）：构建三个镜像、起停、冒烟。不是门禁；用法见 [infra/stack/README.md](../stack/README.md) | `pnpm stack:build`、`stack:up`、`stack:smoke`、`stack:down`；`stack-smoke.yml`；用例 `test/stack.test.ts`（`docker` 桩掉，在 `test-infra` 里） |
| `plan-summaries.mjs`、`plan-ledger-lib.mjs` | 台账三张汇总（W0-30）：读 `docs/plan/stubs/`、`changes/`、`external-verification/` 下的单项文件，核对合不合规（模板里的键、状态取值、回补里程碑），各生成一份 `SUMMARY.md`（不入库，要看时现生成）。后一份是单项文件的读法，与四个计数共用，自己不是命令 | CI 用 `--check` 只核对单项文件；`pnpm plan:summaries` 在本地现生成（第 6 节） |
| `four-counts.mjs` | 四个计数的报表（W0-30；计划 第 5.7、10.2 节）：已落地接口数、待落地数（取 `landed.mjs --report`）、留桩数、未实现页面数（取页面清单），另出 x01 归属的未落地清单（取 x01 归属表，按名字在源码与用例里出现与否判）；`--require <里程碑>` 时那几个里程碑有一样没清零即失败 | `pnpm counts:report`；CI 的“四个计数”一步（`--require M0`）；`pnpm demo:m0` 的末尾 |
| `infra/deploy/`、`infra/bootstrap/`（不在本目录） | 预发节点（W2-25）：节点步骤、密钥齐备检查、节点与库的初始化、本机演练。不是门禁；上服务器的步骤见 [infra/bootstrap/README.md](../bootstrap/README.md) | `pnpm stg:rehearse`；`stack-smoke.yml` 里冒烟之后的一步；用例 `test/stg-node.test.ts`（系统命令桩掉，在 `test-infra` 里） |

工作流在 `.github/workflows/`：`ci.yml`（每个 PR 与推到 main）、`nightly.yml`（每晚，Node 26，失败只告警）。

PR #134 的实际 CI 37666599887 在浏览器安装时访问 Azure Ubuntu HTTP 源持续等待，`web` 在原 10 分钟预算到期取消，尚未运行浏览器验收。上述源修复只作用于临时 runner；随后原 `playwright install --with-deps chromium` 仍负责安装和报错，浏览器测试、截图要求、检查名及 900 秒总墙钟预算保持原值。

**临时 CI 策略（业主 2026-11-02 授权，待业主再次要求恢复）**：`images.yml`、`stack-smoke.yml`、`mixed-smoke.yml`、`nightly.yml` 仅保留手动触发，取消其 PR/main push/定时自动执行；`images/build-images` 另显式暂停，手动调度也不构建。四镜像、混跑、整栈、Node 26 兼容与大规模 P95 的步骤和预算均原样保留，未执行不能记为验收通过。`ci.yml`、19 项必过检查、业务/数据库/权限/浏览器验证、媒体及 PDF 的变更专项检查不变。镜像转存工具和既有发布/回滚工具保留；本轮未执行云写或部署。

新 SHA 缺少 images 与 mixed-smoke 的 main push 成功证据，原发布/送审检查继续拒绝，不以手动结果或跳过冒充成功。移除自动事件可避免全跳过的 push run 被当作发布事实。恢复时须先收到业主指令，再恢复本次删除的自动事件与路径清单、images 原构建条件（代码注释保留）、下面对应三份工作流测试的触发断言；通过原验证后再产生同 SHA 的完整发布证据。不自动恢复、不放宽发布检查。

以下为恢复自动触发后的既有工作流能力：

`images.yml`（W2-25b）在受影响 PR 构建四镜像、真加载上传 SDK、校验独立工具冻结锁，并构建小程序经过原体积门禁；PR 不访问密文、不推送。只有 main 的 push/manual 且 `STG_IMAGES_PUBLISH_ENABLED=true` 才推镜像；secure 制品另要求 `STG_ARTIFACT_UPLOAD_ENABLED=true`。PG/Redis 只手动转存固定多架构清单。`deploy-stg.yml` 整个 job 受 `STG_DEPLOY_ENABLED=true` 控制，只取同仓 main 成功 push 的同 run 发布摘要，验证 HEAD/镜像摘要后调用既有编排。两工作流均暂不进入 required；外部配置与密文键见 bootstrap README 第 12 节，真实云写/部署未执行。

另有 `stack-smoke.yml`（W1-22）：构建三个镜像、起本地整套环境、冒烟、收场。改到镜像定义、Compose、起停脚本、两个服务端应用或迁移的 PR 与推到 main 时跑，超时 15 分钟；不是必过检查，不进 `required`（镜像构建进必过是 M2 的事，W2-25）。往它里面加一步时，在 `test/workflows.test.ts`“stack-smoke.yml”一组的命令清单里同一位置加一行。

## 2. CI 的结构

必过任务并行跑（执行机 2 核，串成一个任务时要十多分钟）。各任务各自检出、装依赖（pnpm 的仓库有缓存），只挂自己用得到的服务容器，端口与账号同 `infra/compose/local.yml`；连接参数（`APP_ENV`、`DATABASE_URL`、`REDIS_URL`）写在工作流顶层一处，全部任务相同。

| 任务 | 内容 | 备注 |
| --- | --- | --- |
| `verify` | 静态检查：lint、格式、换名、页面不写色值 → 生成数据库客户端 → 类型、类型解析不靠提升 → 依赖方向与五层 → `prisma validate`、迁移规范、草稿冻结守卫 → `contract:check`、登记表对账、状态机迁移表对照、接口侧注册表对账、路由元数据对账、设计生成物无差异（上传预览页）→ `.env.example` 核对、状态文件核对、状态字典键与契约枚举同名 | 不挂服务容器：这里的步骤都不连库 |
| `test` | 生成数据库客户端 → 首版迁移的等价性证明（由底稿建参照库、空库跑全部迁移、系统目录比对、再跑一遍、上传报告）→ 结构防漂移连库的四步（结构快照无差异、约束清单比对、分区断言、schema-check 比迁移后的库）→ 枚举与库 CHECK 一致 → 起 MinIO、MinIO 驱动的用例 → 测试（`pnpm test --project '!infra' --shard=1/4`：infra 以外的全部测试项目，四片里的第一片）→ api-check、natural 幂等的约束名核对、导出已挂载清单、待落地数只减不增、里程碑归属与计划 第 8.2 节的表（上传两份清单）→ 构建任务进程、worker 产物自检、`redis:compat` | 挂 PostgreSQL 17 与 Redis 7.4；MinIO 用 compose 文件起 |
| `test-2`、`test-3`、`test-4` | 生成数据库客户端 → 建迁移库 → 起 MinIO → 测试（`--shard=2/4`、`--shard=3/4`、`--shard=4/4`：第二、三、四片） | 挂 PostgreSQL 17 与 Redis 7.4；MinIO 同上 |
| `test-infra` | 建迁移库 → 测试（`pnpm test --project infra`：本目录 `test/` 下的用例） | 挂 PostgreSQL 17：连库的几份用例自己建临时库，约束名核对的用例只读迁移库 |
| `test-isolation`、`test-isolation-2` 至 `-8` | 生成数据库客户端 → 建迁移库 → 起 MinIO → `test:isolation`（`node infra/ci/isolation-shard.mjs --shard <1 至 8>/8`：`pnpm test:isolation --scope connected` 那一遍的八片，一个任务跑一片，每片里两个会话同时跑） | 挂 PostgreSQL 17 与 Redis 7.4；MinIO 同上 |
| `gates` | 密钥扫描、依赖审计、新增依赖发布时长 → 建迁移库 → 生成数据库客户端、构建任务进程 → `gates:selftest` | 挂 PostgreSQL 17 |
| `web` | 生成数据库客户端 → 构建 → 后台与下载页的单测、构建、页面清单 → 后台冒烟（按受影响范围跑；浏览器有缓存）→ 上传截图 → 小程序单测、小程序体积门禁（量“构建”一步出的包）→ 小程序截图（按受影响范围跑）→ 上传截图 | 不挂服务容器 |
| `web-live` | 冻结安装 → 独立生成数据库客户端 → 同一后台受影响判定 → 浏览器准备 → 本地 PostgreSQL/Redis/MinIO → 完整 `pnpm admin:e2e:live` → 失败时也上传正常截图与现场 | 与 `web` 并行；本job用原Compose准备依赖，owned资源由原live入口回收 |
| `gate-classify` | 门禁改动分类；把清单写进 PR 描述顶部两个标记之间；有只增项就打 `gate-touch` | 只在 PR 上跑；只有它能写 PR |
| `required` | 依赖上面全部任务；任何一个没成功（失败、被取消、被跳过）即失败；出时长统计 | 业主在 main 的保护规则里只把它设为必过 |

- 一道检查只放在一个任务里，放哪个看它要什么：不连库的放 `verify`；要迁移库、Redis、MinIO 的，或要排在“测试”之后的（读测试留下的产物），放 `test`；本目录 `test/` 下的用例自动进 `test-infra`；前端构建、单测与样例/小程序截图放 `web`，后台真实接口验收放独立 `web-live`；扫描、审计与门禁自测在 `gates`。一个任务没过，其余的照跑完，`required` 最后一起判。
- 根上的 `pnpm test` 在 CI 里分五个任务跑，合起来是全量：`test-infra` 跑 infra 项目；infra 以外的全部测试项目（写成排除 `--project '!infra'`，以后新加的测试项目自动落在这一边）分成四片，`test`、`test-2`、`test-3`、`test-4` 各跑一片（`--shard=1/4`、`2/4`、`3/4`、`4/4`）。本地照旧跑 `pnpm test`。Vitest 仍发现完整集合并按原路径哈希给出各片容量；仅显式 `--project '!infra'` 的四片由 `test-sequencer.ts` 按 `test-timings.json` 的历史慢文件耗时重排归属，片内排序继承原 `BaseSequencer.sort`。提示来自 run `41495478556` 的普通测试主步骤 938 个文件，保留 ≥20 秒的 41 条，其余及未来新文件用默认权重。首片承担迁移等价性、库存和 M1/M3/M4/M5 等额外串行步骤，预留 500000ms 调度权重（约 250 秒 × 2 worker），不是计时预算或通过基线；未知文件自动纳入、各片文件数不变。默认本机、infra、具名项目和隔离枚举仍用原分片；隔离八片不读取普通提示。一个文件只在一片里跑，文件之间不许互相依赖（本来就该如此）；唯一靠“测试跑过”的是待落地数读的已挂载清单，见下面 W0-10 那一条。要加一片：照 `test-2` 加一个任务、`required` 的 `needs` 加一行，各片命令里的分母一起改，`test/workflows.test.ts` 的清单跟着改（改已有的行，走 `gate-change` PR）。片号与分母由 `test/workflows.test.ts` 钉住：分母都等于片数，片号恰好是 1 到片数各一次，一个任务只跑一片。普通四片沿用原 20 分钟执行上限、worker、超时、重试与清理要求；新增片完整复制第三片的客户端、迁移库、PG/Redis 与 MinIO 前置并加入 `required`。PR185（run `40798072926`）原三片的官方跨度925秒超过900秒，第三片普通测试861秒；本次仅调整分片，不能据此宣称≤15分钟已达标，仍须最终合流HEAD的完整CI收据。
- 历史记录（PR #161 合入时，当时为四片；当前八片见本节既有说明）：测试隔离四片（[PR #161](https://github.com/byfire-dev/liyoxi-project/pull/161)）：以 Vitest 原 hash 等分为底，`isolation-timings.json` 的稀疏历史耗时只用于分散重文件，必要时移动轻文件以保持每片原文件数；新文件仍由 Vitest 自动纳入连库测试全集。耗时数据只是调度提示，不是性能门槛；四片的完整范围、每片双会话与两份支架用例、实际文件数及库/Redis 隔离核对、worker 规则和各 job 原 20 分钟预算均不变。
- 迁移库 `lyx_migrate_check` 由用到它的任务各建一份（`test`、`test-2`、`test-3`、`test-4`、`test-infra`、`test-isolation` 与它的另七片、`gates`），命令相同。数据库客户端也只在用到它的任务里生成（`verify` 的类型检查、`test` 与 `test-isolation` 的各片；`web`、`gates` 是任务进程的构建要它，见下面 W0-23 那一条；`web-live` 则在本job生成供真实造数与API构建使用）；`test-infra` 用不到。
- PR 上按分支分组：同一个分支的新提交会取消在途的运行。推到 main 时一个提交一组：不取消，也不会因为排队被后一次合并顶掉，每次合并都跑完。
- 执行机只写在 `ci.yml` 的一处（`verify` 的 `runs-on` 带锚点 `&runner`），`nightly.yml` 另有一处。改成自托管执行机时改这两处；自托管机器上要有 Docker 与 `gh`。
- MinIO 不是服务容器（W0-19 加）：`test` 在“测试”之前有两步，先用 compose 文件只起 `minio` 一个服务（镜像、端口、账号只写在 `infra/compose/local.yml` 一处），再带 `LYX_TEST_MINIO=required` 跑本地存储驱动的用例，MinIO 连不上即失败。不带这个变量时（“测试”一步、每晚任务、本机没起依赖）那份用例里要连 MinIO 的几组只跳过。`test-2`、`test-3` 与 `test-isolation` 的各片同样先起 MinIO，那份用例照跑。每晚任务不起 MinIO。
- 格式那一步跑的是 `pnpm format:check --ignore-path .prettierignore`：忽略项只认 `.prettierignore`（门禁文件）。Prettier 缺省把 `.gitignore` 也当忽略文件读，往 `.gitignore` 加一行就能让已入库的文件不查格式，而 `.gitignore` 不是门禁文件。本地直接跑 `pnpm format:check` 仍会读 `.gitignore`（本机的 `.vscode/` 之类不用查）；两者只在“已入库又被 `.gitignore` 盖住”的文件上有差别，以 CI 为准。
- `contract:check`（W0-08）在 `verify` 里，`pnpm test` 在 `test`、`test-infra` 里，都在必过里，缺一不可。`contract:check` 先重新生成、再 `git diff --exit-code`：`git diff` 看不到未跟踪的文件，新增一种生成物却忘了 `git add` 时它不会红；这由契约自测里问 git 索引的那一条拦，所以 `pnpm test` 要在 git 检出里跑。契约自测另有一条拿提交的生成物与现生成的逐字节比对：它与 `contract:check` 不在同一个任务里，各用各的检出，谁先谁后不相干（在同一份检出里跑时，要赶在 `contract:check` 把文件重新写出来之前）。
- 工作流的写法有约束，`test/workflows.test.ts` 按行读、认不出就失败：顶格的键与任务下面四格缩进的键不带引号；`jobs:` 逐字一行；任务编号写成两格缩进的 `<编号>:`，冒号后面不带注释；每个任务恰好一行 `name: <编号>`，检查名与任务编号相同。必过检查名 `required` 在全部工作流里只有一个。哪个工作流都不给令牌 `checks`、`statuses` 的写权限（有了它能经接口造出任意名字的检查）。
- 第三方 Action 固定到提交 SHA，行尾注明版本；升级单独成 PR。
- CI 里不放密钥。工作流里的连接串是本地开发的固定值，只对当次运行的服务容器有效。
- 时长：`required` 的运行摘要与产物 `ci-duration.json` 列出各必过任务的耗时，另给两个数。跨度（`wallSeconds`）是从最早开始到最晚结束，也就是一个 PR 要等多久；合计（`totalSeconds`）是各任务耗时之和，也就是占用的执行机时间。预算 15 分钟比的是跨度（`overBudget`），超了只标出、不阻断（M0 退出时由 W0-30 核对）；任务书验收里写的“`ci-duration.json` 的合计 ≤15 分钟”，拆成并行任务之后按跨度核对。合计不设预算：每个任务各付一遍检出、装依赖、起容器的开销，拆得越细它越大，等的时间却越短。
- 设计地基（W0-26）在 `verify` 里有三步：换名检查之后的“页面不写色值”（`pnpm lint:colors`）；“设计生成物无差异”（`pnpm design:check`）与紧跟着的“上传设计预览页”。预览页是产物 `design-preview`（`packages/shared/dist/design-preview/`，不入库），目录里没有文件时上传那一步失败；业主合并前在运行页面的 Artifacts 里下载来看。
- 首版迁移（W0-05）的七步分在两处。生成数据库客户端（`pnpm db:generate`；客户端不入库）：`verify` 的“类型”之前，`test`、`test-isolation` 及它们各片的开头各一步。`prisma validate` 在 `verify`（不连库）。其余五步在 `test` 的“测试”之前：由底稿建参照库 `lyx_schema_check`（校验工具按自己的锁文件用 npm 装，带 `NPM_CONFIG_IGNORE_SCRIPTS` 不执行安装脚本，再跑 `check.py --keep`）；空库 `lyx_migrate_check` 上跑全部迁移；系统目录比对；再跑一遍迁移与比对；上传比对报告（产物 `db-catalog-diff`，比对没过时也传）。排在“测试”之前，是因为 `packages/db` 的用例要连迁移库。用法与口径见 [packages/db/README.md](../../packages/db/README.md) 第 6 节。
- 后台与下载页骨架（W0-28）的七步在 `web` 的“构建”之后：“后台与下载页单测”（`pnpm --filter @liyoxi/admin --filter @liyoxi/portal test`；根上的 `pnpm test` 不含这两个应用，它们的单测与构建共用各自的 `vite.config.ts`）；“后台与下载页构建”（`pnpm admin:build && pnpm portal:build`，产物检查在各自的 `build` 脚本里）；“页面清单无差异”；“后台冒烟要不要跑”（`apps/admin/scripts/e2e-affected.mjs`，结论写进步骤输出）；它后面几步带条件，只在结论为要跑时执行：装浏览器、“后台冒烟”（`pnpm admin:e2e`）、“上传后台冒烟截图”，以及装浏览器之前的两步缓存（取 Playwright 的版本当键、`actions/cache` 缓存 `~/.cache/ms-playwright`：命中时装浏览器那一步不再下载，只补系统依赖）。截图是产物 `admin-e2e-shots`（都是 1440 × 900：01–04 是外壳与三种骨架，05–12 是空、出错、处理后、冲突、上传失败、二次确认、403、已处理的事项几个状态；用例失败时另有现场），业主合并前在运行页面的 Artifacts 里下载来看。冒烟不跑的 PR（没改到后台的受影响范围）没有这个产物。写法由 `test/admin-ci.test.ts` 钉住。
- 后台真实接口链与上述样例链分在 `web-live` 和 `web` 并行执行；`required` 同时依赖两者，仍拒绝失败、取消或未允许的跳过。`web-live` 自己完整检出、冻结安装、生成客户端，使用相同 `e2e-affected.mjs` 与BASE表达式；只在原后台受影响结论为true时装浏览器、起原Compose依赖并运行完整默认 `pnpm admin:e2e:live`，不添加文件筛选。live自行构建并检查本轮production UI/API，样例包不能代替它，不依赖web的产物、输出或登录态。基底60个目标、单worker、retries、观察窗口与原finally保持；原30分钟执行上限不变，计划中的CI总时长≤15分钟仍待真实CI验证。live正常截图也在 `dist/e2e-shots`，所以新产物 `admin-e2e-live-shots` 同时收本job的该目录和 `dist/e2e-live-results`；原 `admin-e2e-shots` 收web本job的 `dist/e2e-shots` 与 `dist/e2e-results`。两份均沿原always/受影响条件、缺文件报错和30天保留，互不争用artifact名称。独立托管runner的文件、端口、Docker及owned库各自独立；不改变任何live清理逻辑。 工具镜像使用已有固定版本 actions/cache，键由 OS、架构与 `infra/docker/mediatool/**` 的完整摘要组成，无回退键；只保存镜像 tar 和上下文/iid 元数据。冷缓存按当前 Dockerfile 构建，命中时核对上下文、load 并 inspect 完整 iid 后复用匹配的工具产物；损坏或不匹配立即失败。媒体输入、probe/hash、业务库、登录态和截图不缓存，仍现场生成媒体并运行完整 live。恢复/传输成本计入真实 CI 墙钟，本机热恢复只能证明缓存路径工作，不证明 900 秒已达标。

- x01 名称登记与枚举（W0-09a）的两步分在两个任务里。“登记表对账”（`pnpm registry:check`）在 `verify`，排在 `contract:check` 之后：由契约的登记数据重新生成归属表 `docs/plan/x01-map.md` 后 `git diff --exit-code`，再拿登记数据与 x01 对账；不连库。“枚举与库 CHECK 一致”（`pnpm enums:check`）在 `test`：读前面“空库跑全部迁移”一步建的 `lyx_migrate_check`，只读。两个检查脚本在 `packages/contract/scripts/`，不在本目录：`infra/` 不在工作区里，按包名引不到契约。归属表是单个文件，`generated` 口径只认“目录/**”（第 5.1 节），所以它按“算门禁路径、不逐行判”登记（条目的 `except` 盖住它自己）：重新生成不进 PR 顶部的清单，删掉它分类也不报；它与登记数据一致由 `registry:check` 与契约自测（`pnpm test`）把关。
- 每晚任务（`nightly.yml` 的 `node26`）跟着补了四步，都是新增的整步。“类型”之前一步：生成数据库客户端（`pnpm db:generate`）。“类型”与“测试”之间三步：起 PostgreSQL 与 Redis；把连接参数（`APP_ENV`、`DATABASE_URL`、`REDIS_URL`，取值与 `ci.yml` 顶层的相同）写进 `$GITHUB_ENV`，后面的“测试”读得到；空库 `lyx_migrate_check` 上跑全部迁移。它不挂服务容器：往已有的任务里加 `services`、`env` 算放松类改动（第 5 节），所以库用 compose 文件起，与 `test` 的“起 MinIO”同一种写法，镜像、端口、账号取 `infra/compose/local.yml`。`ci.yml` 里的 `prisma validate`、由底稿建参照库、系统目录比对它不跑：那是首版迁移的等价性证明，`pnpm test` 用不到参照库 `lyx_schema_check`。执行机上要有 Docker（带 compose）与 `psql`，与 `test` 相同。往每晚任务加一步时，在 `test/workflows.test.ts`“nightly.yml”一组的命令清单里同一位置加一行（只增）。
- 状态机迁移表（W0-12）在 `verify` 里有一步，排在“登记表对账”之后：“状态机迁移表对照”（`pnpm machines:check`）。拿 `packages/shared/src/machines` 的 25 张迁移表与数据模型分组文档的状态机表逐行对照（当前状态、事件码、新状态、有无守卫），并核对状态机与状态列的清单与契约登记、01 分组 第 3.2 节、`catalogue.json` 一致；只读文件，不连库，本机约 1 秒。脚本在 `packages/shared/scripts/machines-check.ts`，不在本目录，理由同 W0-09a 那一条；口径写在脚本开头的注释与 [packages/shared/src/machines/README.md](../../packages/shared/src/machines/README.md) 第 4 节。脚本与迁移表都没有登记成门禁文件（照 W0-09a 两个对账脚本的先例）：对照被削弱由门禁自测的反例拦，改迁移表的 PR 靠这一步保证分组文档同步改了。覆盖检查（`pnpm machines:coverage`）现在只出报告，不在 `verify` 里，M1 起才进门禁（计划 第 5.5 节）。
- 接口侧注册表（W0-09b）在 `verify` 里有一步，排在“状态机迁移表对照”之后。“接口侧注册表对账”（`pnpm api-registries:check`）：拿契约里的领域错误码、权限点、能力点、资源登记、通知场景、订阅点位、埋点事件与登记文档、`docs/api/working/` 的底稿逐字段比；只读文件，不连库，约 2 秒。检查脚本在 `packages/contract/scripts/`，理由同 W0-09a 那一条。数量不写在脚本与反例里：取登记文档各节标题里写的数，同表格行数、契约条数三方比。场景键、埋点事件名两种写法另并进 W0-09a 的 `pnpm enums:check`，同库里的 CHECK 正则逐字比。
- `verify` 的“类型”之后有一步“类型解析不靠提升”（`pnpm check:type-hoist`）。它不看类型检查这一次过没过，看的是结果会不会随 pnpm 提升了哪一份而变，所以两步都要。来历、口径与失败了怎么办见第 7 节。每晚任务没有加这一步：它查的是结果会不会随安装变，与 Node 版本无关。它的用例（`test/type-hoist.test.ts`）只摆小树，不对本仓库再跑一遍。
- 路由元数据接管（W0-10）的六步分在两个任务里，五步检查加一步上传，都只读，合计几秒。“路由元数据对账”（`pnpm contract:docs-check`，脚本在 `packages/contract/scripts/`，理由同 W0-09a 那一条）在 `verify`，排在“接口侧注册表对账”之后：不连库。其余五步在 `test` 的“测试”之后：“api-check”；“natural 幂等的约束名核对”；“待落地数只减不增”（它前面有一步“导出已挂载清单（待落地数用）”：“测试”分片之后，写清单的 `apps/api/test/probes.test.ts` 不一定落在 `test` 这一片里，所以单独跑它一遍；先删旧清单、跑完看文件在不在，一个文件都没跑到时这一步就红）；“里程碑归属与计划 第 8.2 节的表”；“上传里程碑归属汇总与待落地清单”（产物 `route-milestones`，两份 Markdown，写在 `packages/contract/dist/`，不入库）。前两步读前面“空库跑全部迁移”建的 `lyx_migrate_check`：任务书原定给 api-check 另建一个 `lyx_api_check`，为省时长改成共用，两个库的内容相同。后两步不连库，放在 `test` 是因为“待落地数只减不增”要排在“测试”之后（已挂载处理器的清单 `apps/api/dist/mounted-operations.json` 由 `apps/api` 的测试装配导出，W0-22 接上），它出的清单又与“里程碑归属”那一步的由同一步上传。约束名核对的用例（`test/routes-gates.test.ts`）只读迁移库，所以 `test-infra` 在“测试”之前也建一份。口径见第 7 节。
- 结构防漂移（W0-06b）的六步分在两个任务里。连库的四步在 `test`，排在“上传系统目录比对报告”之后、“枚举与库 CHECK 一致”之前。“结构快照无差异”（`pnpm db:snapshot:check`）：另建一个临时库跑完全部迁移，重新生成快照后 `git diff --exit-code`，再查快照目录下没有未跟踪的文件。“约束清单比对”（`pnpm db:constraints:check`）与“分区断言”（`pnpm db:partitions:assert`）：读前面建的 `lyx_migrate_check`，只读。“分组文档字段表与迁移后的库一致（schema-check）”（`python3 tools/schema-check/check.py --existing lyx_migrate_check`）：只读；这个工具只认 `PG*` 环境变量，在步骤里写明。不连库的两步在 `verify`，排在 `prisma validate` 之后：“迁移规范”（`pnpm db:migration-lint --base "$BASE"`）与“草稿冻结守卫”（`pnpm db:draft-freeze:check`）；基线 PR 取目标分支，推到 main 取推之前的提交，写法同“新增依赖发布时长”一步。六步本机合计十几秒，大头是快照那一步里的建库跑迁移。口径、怎么跟、已知的限度见第 8 节。
- 任务进程骨架（W0-23）的两步在 `test` 的末尾：“worker 产物自检”（`node apps/worker/dist/index.js --check`，只做装配与自检，读 `lyx_migrate_check`，不连 Redis）与“redis:compat”（`pnpm redis:compat --jobs 500 --idle-minutes 0.05`，在本任务的 Redis 上跑）。两步跑的都是任务进程的构建产物，而“构建”一步在 `web`，产物过不了任务，所以自检之前有一步“构建任务进程（产物自检用）”（`pnpm --filter @liyoxi/worker build`，只构建这一个包）。任务进程用 esbuild 打包，要把生成的数据库客户端打进产物：`web` 的“构建”连它一起构建，之前加了一步“生成数据库客户端（构建用）”；门禁自测里本包的两例跑的也是产物，`gates` 在 `gates:selftest` 之前加了“生成数据库客户端（门禁自测用）”“构建任务进程（门禁自测用）”两步。
- 状态字典（W0-30a）在 `verify` 的末尾有一步：“状态字典键与契约枚举同名”（`pnpm status-tone:check`）。状态色调字典（`packages/shared/src/design/status-tone`）里写了“表.列”的条目，那一列要在契约里绑定了枚举，取值都在枚举的取值之内；没写“表.列”的条目（无枚举对应）不查，字典没收的枚举取值不算差异。库里确有这一列而契约还没有绑定枚举的（取值写在组合条件的 CHECK 里，`enums:check` 认不了），条目的说明以“契约未绑定枚举：”开头，检查只列出；契约补上之后检查会要求把这句去掉。只读文件，不连库，约 1 秒。脚本在 `packages/shared/scripts/status-tone-check.ts`，理由同 W0-09a 那一条；它不在本目录的条目之内，在 `gate-files.json` 里单独登记（`new-file`：改它算放松）。字典本身没有登记成门禁文件。
- 测试隔离的全量分八片并行。`pnpm test:isolation --scope connected` 是两个会话各跑一遍全部连库的测试项目，2 核的执行机上已经超过任务的 10 分钟时限（#52 上被掐掉），还随用例一起涨。范围不缩、不挪出必过检查，原四片已有健康轮单片超过 15 分钟，现增加互补分片：`test-isolation`、`test-isolation-2` 至 `-8` 各跑一片（`node infra/ci/isolation-shard.mjs --shard 1/8` 至 `8/8`）。`isolation-shard.mjs` 取的范围与 `--scope connected` 相同（挂了 globalSetup 的测试项目的全部用例文件，问 Vitest），用 Vitest 配置里的原分片器与既有耗时提示分成互不重叠的八片，合起来就是不分片的那一遍；每一片里照旧是两个会话同时跑、各记一份用量记录，核对交给原来的脚本（`packages/services/src/testing/isolation.mjs --check`，没有动）。那道核对要两边都有库、有 Redis 前缀、有“4 个 worker 同时在场”的记录，后一条只有 `parallel.test.ts` 写：所以每一片另带 `parallel.test.ts` 与 `redis-isolation.test.ts` 两份支架自己的用例（本来就在这一片里的不重复），每一片都按完整口径核对，代价是这两个文件在别的片里各多跑一遍。跑完另对一遍两个会话实际跑的文件数，对不上即失败。范围、分法、另带的两份由 `test/isolation-shard.test.ts` 实跑名单核对；片号与分母由 `test/workflows.test.ts` 钉住。要加一片：照 `test-isolation-2` 加一个任务、`needs` 加一行，各片的分母一起改。本地要跑整遍仍用 `pnpm test:isolation --scope connected`。每片保留原 20 分钟执行上限、每会话 worker 计算与清理；新增任务全部列入 `required`，未减少测试轮数或断言。此调整不表示计划中“CI 总时长≤15分钟”已完成，仍须用实际新 CI 的时长核验；排队、准备及其他任务也影响整轮时长。
- 文案约束（W1-05）在 `verify` 里有一步，排在“页面不写色值”之后：“文案约束”（`pnpm lint:copy`）。只读文件，不连库，约半秒。规则表 `copy-rules.json` 一条规则是“一个词 + 它管的范围”：`paths` 是页面源码的目录或文件（还没建的页面可以先登记，建了自动扫；路径对不上小程序页面清单的路由按写错了算），`errors` 是默认文案也归它管的错误码（登记的码在契约里找不到按失败算）。页面包加规则：照规则表开头的“说明”，往 `rules` 末尾加一条多行的对象，同 PR 加一个反例（引 `selftest/lib/copy.mjs`）。限度：只扫登记的路径，页面从别的目录引来的组件要把路径登记进规则；拼出来的词、服务端下发的文案、样式文件里的 `content` 查不到；后台与下载页还没有规则。
- M0 合流（W0-30）加的两步都只读文件，各不到一秒。“台账单项文件核对”（`node infra/ci/plan-summaries.mjs --check`）在 `verify`：不连库。“四个计数”（`node infra/ci/four-counts.mjs --require M0`）在 `test` 的末尾：它读 `apps/api` 的用例写出的已挂载清单（不入库），要与“测试”在同一个任务里、排在它之后；`test` 以后分片时，这一步跟着跑 `apps/api` 用例的那一片。M0 的演示 `pnpm demo:m0` 不在必过里（要建库、跑全部迁移），在每晚任务的末尾；同一条链路的用例在“测试”里。

## 3. 怎么加一步检查

1. 检查脚本放本目录，新增文件；用例放 `test/`。
2. 在 `ci.yml` 里用得上它的那个任务里新增一个完整的步骤（`- name:` 开头的一整段）。放哪个任务见第 2 节：不连库的放 `verify`，要迁移库、Redis、MinIO 的放 `test`，前端构建与样例/小程序验收放 `web`，后台真实接口验收放 `web-live`；放在任务末尾，或挨着同类的步骤。要单独成任务时，新增一个完整的任务，并在 `required` 的 `needs` 里加一行；新任务照已有的自己检出、装依赖，要连库就自己挂服务容器。`needs` 一行一个，不要写成方括号的行内列表。任务照已有的写：两格缩进的 `<编号>:`，下面一行 `name: <编号>`，键不带引号（第 2 节）。
3. 同一个 PR 里加一个反例（第 4 节）。CLAUDE.md 第 8 节：每加一道门禁，同包加一个反例进 `gates:selftest`。
4. 新的门禁文件不在 `gate-files.json` 已有条目的范围内时，登记进去（第 5 节）。
5. 根脚本要加命令时只新增，不改已有的；命令补进 `CLAUDE.md` 第 9 节。

这些都是“只增”类改动：CI 打 `gate-touch`，差异列在 PR 描述顶部。不要在已有的步骤里加行、改行，也不要改已有的检查脚本与反例（加一行也算）：那会被判成放松，要改就走单独的 `gate-change` PR。

`test/workflows.test.ts` 里每个任务各有一张命令清单（`STEPS`），逐条列了那个任务里的命令：往哪个任务加一步，就在它那张清单的同一位置加一行，否则 `pnpm test` 会红；新增任务时加一张清单。只加行是“只增”（用例按 `append` 判）。

## 4. 怎么加一个反例

在 `selftest/cases/` 新增一个 `.mjs` 文件，不改已有文件。写法见 `selftest/run.mjs` 开头的注释，照着已有的反例抄：

```js
export default {
  gate: "哪一道门禁",
  mutation: "这个反例造了什么",
  reason: /检查失败时输出里必须出现的内容/,
  run(ctx) {
    const dir = ctx.gitRepo({ "路径": "内容" }); // 或 ctx.tempDir()、仓库里的夹具
    return ctx.node("infra/ci/某个检查.mjs", [], { cwd: dir });
  },
};
```

- 判定是“检查的退出码非 0，且输出对得上 `reason`”。`reason` 写具体（规则名、报错里的关键句），不要写成任何失败都对得上的字。
- 形似密钥、真实配置、旧名的字符串在运行时拼出来，不作为字面量入库。
- 本地跑单个反例：`node infra/ci/selftest/run.mjs --only <文件名里的一段>`。
- 有几例要用到外部条件：名字以 `secret-scan-` 开头的要本机 Docker 在运行，`audit-vulnerable-dep` 要能连 `registry.npmjs.org`。条件不具备时这几例会红，不会被悄悄跳过。
- `db-catalog-diff-dropped-check`（W0-05）要本地那套 PostgreSQL 在运行（`pnpm infra:up`），并给出 `DATABASE_URL` 或 `PG*` 环境变量（`CLAUDE.md` 第 9 节）。它自己建两个 `lyx_selftest_` 开头的库，用完删掉；连不上时这一例会红。
- `db-verify-grants-extra-delete`、`db-verify-grants-floor-opened-ledger`（W0-06a）同样要本地那套 PostgreSQL 与连接参数。后一例把核对脚本、它引的两份与下限清单拷到仓库外的临时目录，换上一份改过的期望数据，在副本里跑。它自己建一个 `lyx_selftest_` 开头的库，把全部迁移跑一遍，用完删掉；迁移会在实例上建 `lyx_app`、`lyx_readonly` 两个角色（不可登录，已有就不建）。
- `contract-check-stale-generated` 在仓库外的副本里跑真的 `pnpm contract:check`：要 pnpm 在 PATH 上、本仓库的依赖已安装（副本的依赖用符号链接指回 `packages/contract/node_modules`）。它改的是 `DictRef`：提交的生成物里只有 `DictRef`、`ErrorBody`、`SentryEnvelope` 三个组件，改别的结构生成物不变。
- `registry-check-missing-subscriber`、`enums-check-extra-value`（W0-09a）同样在仓库外的副本里跑真的根脚本（`pnpm registry:check`、`pnpm enums:check`），条件同上一条。后一例另要本地那套 PostgreSQL 在运行、`lyx_migrate_check` 已跑过迁移（[packages/db/README.md](../../packages/db/README.md) 第 3 节），并给出 `DATABASE_URL` 或 `PG*` 环境变量；它只读那个库，不建库。连不上时这一例会红。
- `machines-check-missing-row`（W0-12）同样在仓库外的副本里跑真的根脚本（`pnpm machines:check`），条件同 `contract-check-stale-generated`；不连库。删哪一行迁移是现挑的（第一份迁移表里第一条单占一行、`ref` 只出现一次的），迁移表随各域的包改动时不用改这个反例。
- `api-registries-check-wrong-error-code`、`api-registries-check-missing-permission`（W0-09b）在仓库外的副本里跑真的根脚本（`pnpm api-registries:check`），条件同 `contract-check-stale-generated`；不连库。副本里要带对账读的那些文档：清单取自对账脚本导出的 `SOURCE_PATHS` 与 `FRAG_DIR`，脚本以后多读一份文档不用改反例。改哪个码、删哪个权限点也不写死，各取所在文件里登记的第一个。后一例引前一例导出的两个函数（造副本、取 CI 里那一步的命令）。
- `type-hoist-paths-overridden` 在仓库外摆一棵照 pnpm 装出来的小树（`selftest/lib/type-hoist-tree.mjs`，手工摆的目录与链接，不真的安装），再跑 `check-type-hoist.mjs`：要本仓库的依赖已安装（检查脚本用根上的 `typescript`）。
- `docs-check-wrong-permission`、`docs-check-golden-missing`（W0-10）在仓库外的副本里跑真的根脚本（`pnpm contract:docs-check`），条件同 `contract-check-stale-generated`；不连库。副本用 W0-09b 那一例的 `contractCopy`，另带对账读的文档（清单取自对账脚本导出的 `SOURCE_PATHS`）。改哪条路由、删黄金文件的哪一条都不写死。前一例另导出 `ciCommand`（取 `ci.yml` 里以某条命令开头的那一步，不论它在哪个任务）与 `docsCheckCopy`，本包其余几例引它。
- `landed-above-baseline`、`plan-routes-stale-table`（W0-10）不连库：各把一份输入（路由清单加一条、计划文档改一个数）另存到仓库外，用脚本的参数换路径，判定用的其余输入是仓库里真的那几份。待落地数、基线、表里的数都是现读的，不写死。
- `natural-constraints-wrong-name`、`api-check-unverified`、`api-check-stale-registry`（W0-10）要本地那套 PostgreSQL 与连接参数，第一、三例另要 `lyx_migrate_check` 已跑过迁移；都只读，不建库。后两例要 `python3` 与 `psql` 在 PATH 上；第三例在仓库外建一个临时 git 仓库，拷进校验工具与它读的 `docs/api`、`docs/data-model`，改路线图里一条摘要后跑副本里的包装脚本。
- 名字以 `db-snapshot-`、`db-constraints-`、`db-partitions-` 开头的七例与 `schema-check-doc-column-type`（W0-06b）要本地那套 PostgreSQL 与连接参数，后一例另要 `python3` 与 `psql`。它们共用两个库（`selftest/lib/db-structure.mjs`）：头一个用到的反例建“基准库”（空库上跑完全部迁移），再拷一个“改过的库”，把几处一次改完，之后各例只认自己那一处的报错；两个库以 `lyx_selftest_struct_` 开头、带进程号，门禁自测退出时删掉。要动手脚的索引、列、触发器、月份都从库里现挑，不点名：加表、改索引的包不用改这些反例。`migration-lint-unmarked-drop-column`、`draft-freeze-one-byte` 不连库。
- `worker-check-missing-aggregate-table`、`redis-compat-missing-url`（W0-23）跑的是任务进程的构建产物：要先 `pnpm --filter @liyoxi/worker build`（CI 里 `gates` 在门禁自测之前有“生成数据库客户端”“构建任务进程”两步）。前一例另要本地那套 PostgreSQL 与 `DATABASE_URL`，连的是实例自带的维护库 `postgres`，只读它的系统目录。产物不在、库连不上时这两例会红。
- `status-tone-check-unknown-value`（W0-30a）在仓库外的副本里跑真的根脚本（`pnpm status-tone:check`），条件同 `contract-check-stale-generated`；不连库。改哪个条目的取值是现挑的（按文件名排序第一份字典里第一条有枚举对应的条目），字典随各域的包改动时不用改这个反例。
- `copy-login-wechat-page`、`copy-error-message-word`（W1-05）不连库：在仓库外摆一棵树（真的小程序页面清单与契约的错误码定义，见 `selftest/lib/copy.mjs`），照根脚本 `lint:copy` 的原文跑，规则表用仓库里真的那一份。要本仓库的依赖已安装（检查脚本用根上的 `typescript`）。后一例改哪条规则、哪个错误码是现取的，规则表加行不用改它。
- `plan-summaries-bad-stub-status`、`four-counts-milestone-stub-left`（W0-30）不连库，命令取自 `ci.yml` 里的那一步。前一例在仓库外摆一棵最小的 `docs/plan`，把一份留桩的状态改成表外的值。后一例把留桩目录换成仓库外的一份（真的那几份原样拷过去，再加一份“应在已退出的里程碑回补”的）；已挂载清单在全新检出里没有，按“要求的里程碑的接口都挂上了”另写一份，要求哪个里程碑取自 CI 那一步的 `--require`，不写死。

### cross-spawn 7.1.0 的单次安全修复提前准入

ADR-035 允许安全修复逐项登记例外，要求两方确认。本次由调度按
`CLAUDE.md` 第7节、[现行合并规则](../../docs/plan/README.md#35-合并由调度会话做)
裁定走独立 `gate-change`；独立复审须明确确认例外必要性与以下边界，调度据复审结论决定合并。
这里登记的是可审查规则，不表示独审或合并已经完成。

- 仅 `cross-spawn@7.1.0`。官方 npm 发布时间固定为 `2026-11-28T18:48:48.179Z`，
  提前窗口截止 `2026-12-05T18:48:48.179Z`（北京时间12月6日02:48:48.179）。
  官方[安全公告](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)
  说明 Windows 调用 batch/cmd 且参数不可信时可能发生命令注入，7.1.0 修复。
  当前服务部署 Linux，不属于已知利用平台；但生产依赖经 Prisma/foreground-child 引入该版本，
  严重漏洞审计已阻断所有 PR。将锁文件的 7.0.6 定向更新至 7.1.0，依赖范围与应用接口不变，
  不忽略公告、不降低审计阈值。撤除已过期的 node-forge 1.4.2 例外，仍只允许一个精确版本。
- `pnpm-workspace.yaml` 只加精确 `minimumReleaseAgeExclude: ["cross-spawn@7.1.0"]`
  的逐行列表形式；pnpm10.34.5支持精确版本selector，见[官方配置说明](https://pnpm.io/10.x/settings#minimumreleaseageexclude)。
  `minimumReleaseAge: 10080`、可信级别、安装脚本白名单与高危审计保持原规则。
  不接受包名通配、版本范围、其他包/版本、多条selector、重复键或别名。
- `release-age-policy.mjs` 固定唯一版本及两个时间；checker仍从registry读实际发布时间，
  缺失、无效或与该固定记录不符即拒绝。`--since`不绕过配置核对；无精确配置时没有提前权限。
  运行命令只用实际 `Date.now()`，不增加可伪造核对时间的环境变量或CLI参数。
- 截止前日志明确标出安全例外，不能写成“所有版本已满7天”。到期瞬间及之后按普通7天规则核对，
  不延长例外，不阻断正常冻结安装。即使精确selector暂未撤除，它也只匹配已经自然成熟的这一版。
  调度在该版自然满7天后提交独立门禁清理PR，撤除YAML精确selector；再删除这次固定policy分支及对应例外测试，
  保留7天、异常timestamp和无通配反例。若上游撤版/公布新风险，停止新增安装，由调度另行核实，不扩大本次窗口。

定向核验：`pnpm exec vitest run --project infra infra/ci/test/release-age.test.ts --maxWorkers=1 --no-file-parallelism`。
旧的6天版本、未成熟pnpm、未知版本、非法来源、降阈值、任意exclude与`--since`反例继续覆盖；
新增用固定时钟核对截止前1毫秒、截止瞬间/之后、改日期、非目标版本和配置边界。
测试registry仅监听本机回环，不访问互联网。独立 gate-change PR 仅含本安全依赖的锁文件、精确提前准入规则及其测试/说明，不混入素材上传修复。

### effect 3.22.1 的传递依赖安全修复（2026-11-24）

`@prisma/config@7.9.1` 钉住的 `effect@3.20.0` 受 [GHSA-7589-6fvf-x4pw](https://github.com/Effect-TS/effect/security/advisories/GHSA-7589-6fvf-x4pw) 影响（`Schema.TemplateLiteral` 正则拒绝服务，受影响范围 `<=3.22.0`）。只对该父包加精确覆盖 `@prisma/config@7.9.1>effect: 3.22.1`，保留其他依赖版本。修复版的 [npm 官方元数据](https://registry.npmjs.org/effect) 记录发布时间为 `2026-07-30T04:29:21.637Z`，已满足 7 天规则；不新增发布时长或可信级别豁免，不改变高危审计阈值。父包升级时重新核验并移除此覆盖。

## 5. 门禁改动分类

脚本与清单以 main 上的版本为准：CI 从 main 检出它们来判 PR 的差异，PR 改它们不影响对自己的判定。本地试跑：

```sh
node infra/ci/classify-gate-changes.mjs --base origin/main            # 看本分支会被怎么判
node infra/ci/classify-gate-changes.mjs --base origin/main --labels gate-change
```

`gate-files.json` 列出哪些路径算门禁文件、各按哪种口径判：

| kind | 只增（`gate-touch`） | 放松（须单独的 `gate-change` PR） |
| --- | --- | --- |
| `append` | 新增文件；在已有文件里加行 | 删改已有行；加的行像是忽略、豁免、白名单（按关键字判，如 `ignore`、`exclude`、`allow`、`skip`、`eslint-disable`），或像是关掉、降级检查（规则级别 `"off"`、`"warn"`、数字 0 与 1，`process.exit`、`exit 0`、`doNotFollow`、`passWithNoTests`） |
| `new-file` | 新增文件 | 改已有的文件，加一行也算（检查脚本、门禁自测的框架与反例：加一行就能让它空转，逐行判不出） |
| `workflow` | 新增工作流文件；新增整个步骤或任务；`needs` 里加一行 | 删改已有行；往已有的步骤或任务里加行；新增的一段里夹带步骤或任务之外的行（比如跟在新步骤后面的任务级 `if:`）；`continue-on-error`、`paths-ignore` 之类 |
| `frozen` | 新建，且它的条目是同一个 PR 的差异里新登记的（门禁与放行文件同一个 PR 建立）：分支头的清单里有，共同祖先与目标分支头（`--base`）的清单里都没有 | 其余任何改动；条目已登记后的新建（放行文件、安装设置、格式规则、会遮蔽已登记配置的文件）；目标分支上已经登记、落后的分支把清单拷进来再新建的 |
| `clerk-golden` | 仅 `apps/api/golden/clerk-visible-keys.snap`：新增完整的 operationId → string[] 条目，所有旧键与字段路径数组（含顺序）完全不变 | 删除或修改旧条目；任一端不是完整 JSON 对象或值不是字符串数组；不是框架生成的 canonical JSON（键按 `localeCompare` 排序、2 空格、尾换行，拒绝重复键与歧义）；新建、文件类型或属性变化；没有新增条目 |
| `tsconfig` | 新增文件；新增键、往数组里加项；把严格性开关由松改严。按解析后的键值判（允许注释与行尾逗号），只改排版不算改动 | 删、改已有的键值；把严格性开关关掉（新增 `"noImplicitAny": false`、`skipLibCheck` 由 `false` 改 `true` 之类）；新增 `exclude`、`include`、`files`、`extends`，往 `exclude` 里加项；新增的键或项命中 `append` 的关键字；解析不了 |
| `manifest` | 新增依赖，写精确版本（工作区内部包写 `workspace:`）；已有的 `typecheck`、`test`、`lint` 脚本由占位（`echo`）换成真实命令，或去掉 `--passWithNoTests` | 新增的依赖不是精确版本（`^`、`~`、`*`、`latest`、区间、别名、`catalog:`）；依赖版本有变、删除依赖（升级要单独成 PR）；已有的 `typecheck`、`test`、`lint` 脚本被删、改成空转（`true`、`echo`、后面接 <code>&#124;&#124; true</code>）或换了别的写法；动了 `prettier`、`lint-staged`、`commitlint`、`eslintConfig` 这几个键。`build` 与其余脚本、其余的键不管 |
| `root-manifest` | 新增依赖（同上）；新增根脚本 | 依赖同上；改、删已有的根脚本；改 `engines`、`packageManager`、`pnpm`、`resolutions`、`overrides`（加也算）；已知集合以外的顶层键有变，新增也算（已知集合：依赖、脚本、上面五个字段，以及 `name`、`version`、`private`、`description`、`type`、`license` 等说明性的键） |
| `lockfile` | `packages` 段新增条目（`importers`、`snapshots` 两段跟着新增的不单列） | `packages` 段的条目被移除或替换，已有条目的内容有变（来源、校验值）；头部设置有变；`importers` 段里已有依赖的 specifier、解析版本有变或被删；`snapshots` 段里已有条目的依赖版本有变或被删。版本后面括号里的 peer 解析不比（加一个依赖就会让它变）。`snapshots` 的条目按完整的键（带 peer 解析）逐个比；键本身变了的，退回与同名的几份并在一起比；新出现的同名条目（多一份 peer 解析）里，依赖版本与基线上同名条目不一致也算放松，这个包自己声明的 peer 依赖除外 |
| `layers` | 新增模块登记 | 改已登记模块的层；改同层策略或白名单；改非模块目录名单 |
| `registry` | `gate-files.json` 新增条目 | 改、删已有条目 |
| `generated` | 入库的生成物：内容有变（重新生成）、新增文件。不逐行判；清单里逐个文件列出加了几行、删了几行，并写明由哪道检查把关它与源码一致 | 删除已有的生成物；条目没写 `check`（判不出）；内容没变而文件属性有变、文件类型有变（换成符号链接之类，判不出） |

- 删除任何门禁文件都算放松。判不出的按放松算。
- `clerk-golden` 是 W1-04 店员回放框架交给后续路由包的增量口径（例如 W1-07）：领域 PR 可按 `pnpm clerk:snapshot` 加新路由黄金，仍由 API 测试核对全部已挂载路由、样例和禁用字段。改已有路由的黄金必须走独立 `gate-change`；其他黄金、白名单与 `frozen` 条目不变。分类器不替代店员实际回放。
- 一个文件命中几条就按几条各判一遍。`except` 里的路径不按那一条判，但仍算门禁路径：本目录下的 `.md` 没有别的条目，不逐行判；检查脚本与 `selftest/` 由各自的 `new-file` 条目判。
- 有放松项而 PR 没有 `gate-change` 标签：`gate-classify` 失败。带 `gate-change` 的 PR 改了门禁文件以外的路径：也失败。
- 标签是在任务运行时从 PR 上读的。开 PR 之后才补打 `gate-change` 的，重跑 `gate-classify` 任务即可。
- `gate-touch`、`gate-change` 两个标签由业主建。仓库里没有 `gate-touch` 时任务报错，不自己建。
- 已知的限度：PR 上跑的是 PR 自己那份工作流文件。分类脚本与清单取自 main，PR 改不了它们对自己的判定；但一个 PR 若把 `gate-classify` 任务连同 `required` 里的那一行一起删掉，就没有任务来判它了。所以改 `.github/workflows/` 的 PR，业主要直接看工作流的差异，不只看顶部的清单。
- 遮蔽：ESLint 从被检文件所在目录向上找配置；Prettier、commitlint、lint-staged 先读 `package.json` 里的同名键，再按一串文件名找。新增一个文件或一个键，就能让已登记的那份配置不再生效，而已登记的文件一行没动。所以 `eslint.config.*`、`.prettierrc*`、`prettier.config.*`、`.commitlintrc*`、`commitlint.config.*`、`.lintstagedrc*`、`lint-staged.config.*` 在任何目录下都按 `frozen` 登记（根上已登记为 `append` 的那三份除外），新增即算放松；`package.json` 里的工具配置键见上表。
- 已知的限度：`append` 类文件（lint 装配与规则片段、依赖方向配置、测试配置、提交钩子、用例与夹具）里加行，只靠关键字拦“关掉、降级”的写法，拦不全。清单里写“新增 N 行”的，业主要看差异。新步骤里的命令写了什么（比如 `|| true`）也不判，同样要看差异。
- 已知的限度：`tsconfig` 的严格性开关是照 TypeScript 5.9 列的一张表（脚本里的 `TS_STRICT_WHEN_TRUE`、`TS_STRICT_WHEN_FALSE`）。表外的新增键只列出、不判松紧，业主要看；升级 TypeScript 时这张表要跟着看一遍。
- 已知的限度：遮蔽只登记了上面几个文件名与 `package.json` 的几个键。没盖到的有：`apps/*`、`packages/*` 之外的目录里新增的 `package.json`（里面同样可以写 `prettier` 键）、`package.yaml`、`.editorconfig`（Prettier 会读，只影响缩进一类的格式）。
- 已知的限度：锁文件只判“已有的有没有变”。`packages` 段新增的条目只列名字，不看来源（写成 `tarball:` 网址的也只算“新增 1 个版本”）；往已有的 `snapshots` 条目里加一个依赖、新出现的同名条目里多一个依赖，都不列。清单里写“锁文件新增 N 个版本”的，业主要看锁文件的差异。
- 已知的限度：gitleaks 的默认规则自带一份按路径的放行（`useDefault = true` 带进来的，不是本仓库写的）。实测私钥放在 `deploy/key.svg`、`deploy/.gitleaks.toml`、`deploy/pnpm-lock.yaml` 里都不命中（放在 `deploy/key.txt` 里命中）。
- 已知的限度（第二次独立检验试出、本包没有再堵的写法；看到相关改动时业主要看差异）：
  - 锁文件里新出现的同名条目换一种写法（行内写法、换缩进、把依赖挪到 `optionalDependencies`、干脆不写这个依赖），分类读不到它的依赖，判成“没有门禁改动”，而冻结安装通过、装上的版本变了。
  - 锁文件的头部只查 `importers:` 之前的部分，同样的行写到文件末尾不查；`.pnpmfile.cjs` 还没登记成门禁文件。两者合起来，一个 PR 能装上安装钩子而不被判。
  - `required` 汇总脚本 `ci-required.mjs` 跑的是 PR 自己检出里的那一份。PR 改它就能让 `required` 变绿；这种改动会被分类判成放松、`gate-classify` 会红，但平台只看 `required`。所以凡是动 `infra/ci/` 下已有脚本的 PR，业主直接看差异，并同时看 `gate-classify` 的结论。
  - 工作流的用例按换行符分行。注释里夹 U+2028、U+0085 这类字符时，有的 YAML 解析器会把它当换行，可能藏下一个任务；GitHub 一侧怎么解析没有核实。用例也只读小写的 `.yml`、`.yaml`，检查名比较区分大小写；GitHub 认不认大写扩展名、检查名比不比大小写同样没有核实。
  - `.gitattributes` 把文件交给 LFS 的过滤器时，入库的是指针，密钥扫描看不到本体。本仓库不用 LFS。
- 被新提交顶掉的运行：整次运行的结论是“已取消”，但其中 `required` 任务自己记成失败（它带 `if: always()`，前面的任务被取消时照样跑并判不通过）。被顶掉的是旧提交，PR 上看的是最新提交的结果；运行历史里会留一条红的 `required`，属预期。
- 还没登记的：工作区包自己的 `tsconfig.json` 与 `vitest.config.ts`。在里面关 `strict`、收窄 `include` 现在判为“没有门禁改动”。`vitest.config.ts` 按 `append` 登记会把正常的改写（一行拆成多行、往 `include` 里加一项）也判成放松；`tsconfig.json` 现在可以按 `tsconfig` 登记，没有这个问题。登记不登记、按什么口径，待业主定（`docs/plan/status/W0-03.md` 偏差 6）。

登记新的门禁文件：往 `gate-files.json` 的 `files` 末尾加一条（`pattern`、`kind`、`note`）。`pattern` 里 `**` 跨目录、`*` 不跨目录。白名单、基线、黄金文件这类“一动就该让业主看”的用 `frozen`；规则与配置用 `append`；tsconfig 用 `tsconfig`；入库的生成物目录用 `generated`，另写 `check`，前提见第 5.1 节。新依赖一律写精确版本，写成范围会被判成放松。`infra/ci/` 下的检查脚本（`.mjs`）与 `selftest/` 已经被现有条目按 `new-file` 盖住，不用再登记；放在别处的检查脚本按 `new-file` 登记。

授权书坐标独立 gate 包：数据模型插入文档行后，普通 source 包把 `license_letter.status` 六行引用统一后移两行，并同步 x01 来源与官方生成映射；此处只把 `machines-coverage-baseline.jsonl` 原第 39 项的 `13:947` 归位为 `13:949`。它仍是同一条 `license_letter.void` / `manual` 未覆盖项，原 70 项数量、顺序与 reason 完全不变，没有新增豁免或修改 checker。

这是对既有基线行的替换，按原分类规则走独立 `gate-change`，不能伪装成 append 或和非门禁路径混合。source 单独合流时已知覆盖基线暂时未对齐；只有组合经原 `machines:check`、strict contract coverage、官方 registry 生成/对账与分类通过，分别独审后按 source → gate 普通合流才闭合。该记录不声称远端 CI 或部署。

### 5.1 生成物（`generated`）

来历：计划 第 5.3 节把“重新生成的生成物”列在只增类，分类脚本第一版没有这一种口径。契约生成物当时登记成“算门禁路径、不逐行判”（条目的 `except` 盖住整个匹配式：重新生成不进清单，删掉一份也不报）；设计生成物按 `append` 登记（改一个已有变量的取值就判成放松，而来源 `design/tokens.json` 不是门禁文件，带 `gate-change` 的 PR 也放不进去）。业主 2026-10-05 同意加这一种口径（原话：“生成物的门禁口径、状态汇总不入库：两个减少摩擦的门禁改动。同意。”），两处登记统一到它上面。

| 目录 | `check` | 谁写它 |
| --- | --- | --- |
| `packages/contract/generated/**` | `pnpm contract:check` | `pnpm contract:generate` |
| `packages/shared/src/design/generated/**` | `pnpm design:check` | `pnpm design:generate` |
| `packages/db/snapshot/**` | `pnpm db:snapshot:check` | `pnpm db:snapshot` |

怎么判：名下的文件内容有变、新增文件，都算只增，逐个文件列进 PR 顶部的清单（如“重新生成的生成物，内容有变：加 3 行、删 1 行（与源码一致由 `pnpm design:check` 把关）”），CI 打 `gate-touch`。删除已有的生成物算放松。改这类条目（换检查命令、拿掉 `check`、加 `except`）与改别的条目一样，是放松。

前提：这个口径不看生成物里写了什么，它与源码一致不一致全靠条目的 `check` 写的那道检查。所以只有“CI 的必过任务里确实有一步在跑、重新生成后比对”的目录才配用它。`test/gate-generated.test.ts` 对清单里每个 `generated` 条目逐条核对，有一条不满足 `pnpm test` 就红：

- 写了 `check`，且它逐字是 `ci.yml` 的某个必过任务里单独的一步（一行 `run:`），那一步不带条件（`if`、`continue-on-error` 写在步骤开头的“`- if:`”也算）。必过任务指 `required` 的 `needs` 里列的、自己不带 `if` 的任务：不连库的检查在 `verify`，要连库的（如重新生成时要建库的）在 `test`；不在 `needs` 里的任务、只在 PR 上跑的 `gate-classify` 不算；
- `check` 是“`pnpm <根脚本>`”，根脚本的写法是“`pnpm <重新生成的根脚本> && git diff --exit-code -- <目录>`”（后面可以再用 `&&` 接别的步骤，不许出现 `||`、`;`、单个的 `&` 与换行）；
- 条目的匹配式就是“`<目录>/**`”，与根脚本比对的是同一个目录。

没有这样一道检查的目录不要登记成 `generated`。条目没写 `check` 的，分类把它名下的改动一律按放松算（门禁自测有反例）。

限度：

- 生成物与源码是否一致，完全靠那道检查，分类不重复判。检查那一步被拿掉、根脚本被改，由 `workflow`、`root-manifest` 两种口径判成放松，上面的用例也会红；除此之外，分类不知道那道检查还管不管用。
- 改生成脚本本身不归这个口径管。`packages/contract/scripts/`、`packages/shared/scripts/`、来源 `design/tokens.json` 与契约源码都不是门禁文件；工作区包 `package.json` 里的 `generate`、`design:generate` 脚本改了也不判（`manifest` 口径只管 `typecheck`、`test`、`lint`）。生成脚本改了输出再重新生成，检查是绿的，分类判只增。把包里的 `generate` 脚本改成空转会被用例拦下（契约自测与 `test/design-generated.test.ts` 不经它、直接调生成脚本来比对），改生成脚本的输出则没有东西拦。清单里出现“重新生成的生成物”时，业主要连同生成脚本与来源的差异一起看。
- `git diff --exit-code` 看不到未跟踪的文件：新增一种生成物却没入库，要靠别的兜底。契约是契约自测里问 git 索引的那一条（所以 `pnpm test` 与 `contract:check` 缺一不可，第 2 节），设计是 `design:check` 的第三步 `check-untracked.mjs`。新登记一个生成物目录时要带同样的兜底；用例不核对这一点。
- 删除算放松，而带 `gate-change` 的 PR 只许改门禁文件。重新生成后确实少了一份文件（比如去掉一种文档）的，工作包 PR 与 `gate-change` PR 都装不下“改源码 + 删生成物”。办法是分两个 PR：先用 `gate-change` PR 给条目加一条 `except` 把要删的那个文件划出去，再在工作包 PR 里改源码并删掉它。现有两个目录的文件集合是固定的（契约三份文档各两个文件，设计六个文件），还没遇到过。
- 内容没变而文件属性有变（加可执行位）、文件类型有变（换成符号链接）判不出，按放松算。内容有变的同时又改了属性的，只按内容判成只增，属性的变动不报。
- 生成物目录里多出一份已入库的手写文件，或把包里的生成脚本改成空转之后手改生成物：`pnpm contract:check` 自己是绿的，拦它的是 `pnpm test` 里的契约自测与门禁自测的反例。清单里“与源码一致由 `pnpm contract:check` 把关”这句话，要连同这两道兜底一起理解。
- 用例核对的是“根脚本长什么样”，不核对“重新生成”那个脚本实际做了什么（把它改成空操作，用例不红）；那由上一条说的兜底与生成脚本自己的用例管。

## 6. 状态文件核对与状态汇总

- CI 的“状态文件核对”一步跑 `node infra/ci/status-summary.mjs --check`：只查各包的状态文件合不合规（第一行的写法、字段表的键、状态取值、编号与文件名、依赖指向的包与里程碑），有问题即失败，并指出是哪个文件的哪一项。它不写文件，也不读、不比对任何已有的汇总。
- 状态汇总 `docs/plan/status/SUMMARY.md` 不入库（在 `.gitignore` 里）。要看时跑 `pnpm status:summary` 现生成；它是当前检出里那些状态文件的快照，换了分支、拉了 main 就重新跑。带不带 `--check`，状态文件不合规都一样失败。
- 改了自己的状态文件（包括开 PR 后填 PR 编号），不用再生成、提交汇总。各 PR 只改自己的状态文件，互不冲突。
- 规则见 [docs/plan/status/README.md](../../docs/plan/status/README.md) 第 5 节。
- 留桩、计划变更、外部验证三张汇总照同一个办法（W0-30）：不入库，`pnpm plan:summaries` 现生成到各目录的 `SUMMARY.md`；CI 的“台账单项文件核对”一步跑 `node infra/ci/plan-summaries.mjs --check`，只查单项文件合不合规，不写文件。键与取值以 `docs/plan/templates/` 的三份模板为准；加键、改状态取值要同时改模板与 `plan-ledger-lib.mjs`（改已有的检查脚本，按门禁改动处理）。

## 7. 类型解析不靠提升（两个 React 大版本）

小程序用 React 18，后台与下载页用 React 19（`CLAUDE.md` 第 5 节），所以 `@types/react`、`@types/react-dom` 在仓库里各装了两份。

`CLAUDE.md` 第 5 节那句“各自安装，不提升”说的是根上的 `node_modules`：那里没有 `react`，照旧成立。本节说的“提升”是另一处，pnpm 缺省在 `node_modules/.pnpm/node_modules` 下放的那一份（私有提升目录），供没把依赖声明全的包兜底用。

### 7.1 出过什么事

main 上 `apps/admin` 的类型检查偶尔红 4 条（`src/app/feedback.ts` 两条、`src/components/QueryTablePage.tsx` 两条），都是“React 19 的 `ReactNode` 不能赋给 `@types/react@18.3.31` 的 `ReactNode`”；删掉 `node_modules` 重装又通过。PR #34 的第三轮复审撞到一次，不放探针时几十遍全新安装只见一次。

根因是三件事叠在一起：

1. antd 一族（`antd`、`@rc-component/*`、`@ant-design/*`）与 `@tanstack/react-query`、`@tanstack/react-router` 的类型里写 `import "react"`，自己只把 `react` 声明成 peer，没有声明 `@types/react`。pnpm 给它们逐包接上的是 `react` 本体，本体不带类型。后台的程序里这样的包有四十多个。
2. tsc 在包自己的 `node_modules` 里找不到类型，就顺着目录往上找，走到 `node_modules/.pnpm/node_modules/@types/react`。这是 pnpm 的私有提升目录：虚拟仓库里的包各提升一份到这里，同名的只放一份。
3. 放哪一份是先到先得。各项目的直接依赖并成一层，按 pnpm 收集项目的先后取第一个（pnpm 10.34.5 的 `getHoistedDependencies`）；这个先后是各项目读本地配置谁先读完谁排前面，不保证。绝大多数时候排在前面的是 `apps/admin`，提升 19.3.0，类型检查通过。`apps/weapp` 排到前面时提升的是 18.3.31：后台自己的源码用它自己装的 19，antd 的类型却解析到 18，两份 `ReactNode` 不相容（19 多一个 `bigint`）。

复现：在检出里放两个只有一行注释的 `apps/admin/.npmrc`、`apps/portal/.npmrc`（只改变读配置的先后），删掉 `node_modules` 全新安装，提升的就是 18.3.31。

### 7.2 修法

`packages/config/tsconfig/` 下两份 React 预设（`web-react19.json`、`taro-react18.json`）加了 `compilerOptions.paths`，把 `react`、`react/*`、`react-dom`、`react-dom/*` 钉到 `${configDir}/node_modules/@types/…`，也就是用预设的工程自己装的那一份。`paths` 对程序里每个文件的导入都生效，第三方包类型里的 `import "react"` 也在内，于是不再往提升目录走；钉到的目录不存在时（`fixtures/` 下的最小工程没装 React）照原来的办法解析。

- 只影响 tsc。Vite、Vitest、dependency-cruiser 不读 tsconfig 的 `paths`；Playwright 加载用例文件时会读，但钉到的位置只有类型声明，它落回原来的解析（实测用例文件里 `import "react"` 拿到的是运行时的 19）。运行时的 `react` 由 pnpm 按各包声明的 peer 逐包接好，本来就不靠提升。
- **工程自己写 `paths` 时要把这四行抄上。** tsconfig 的 `paths` 不合并：应用在自己的 `tsconfig.json` 里写一条别名（比如 `"@/*": ["./src/*"]`），预设里的四行就整体被顶掉，隐患原样回来。忘了的话下面的检查会拦。构建工具也读 tsconfig 的 `paths` 时（比如装了 `vite-tsconfig-paths`，或打开 Vite 的 `resolve.tsconfigPaths`），要确认它没有把运行时的 `react` 解析到类型包上。
- 没有在 pnpm 一侧修，因为那边的办法都属“放松”类门禁改动（第 5 节），试过并用分类脚本判过：

| 办法 | 结果 |
| --- | --- |
| `.npmrc` 里用 `hoist-pattern` 把两个 React 类型包排除出提升 | `.npmrc` 按 `frozen` 登记，判放松。单用它也不行：antd 的类型找不到 `react`，属性退成 `any`，后台的类型检查红 25 条，还是得钉 `paths` |
| `pnpm-workspace.yaml` 里用 `packageExtensions` 给缺声明的包补 `@types/react` 的 peer | 判放松 3 项：`pnpm-workspace.yaml` 按 `frozen` 登记；锁文件头部多一行校验值；被补的包在锁文件里已有的条目跟着变。四十多个包要逐个列，antd 升级后还要跟着改 |

服务端 PDF 也要固定类型来源。PR #275 的 `verify` 在未改依赖的情况下，`services` 的 `license-render.ts` 与 `providers/esign` 类型检查再次遇到同一问题：`@react-pdf/renderer` 4.9.0 的声明引用 `react`，但只声明运行时 peer；`Text` / `Document` 的 `contextType` 来自 React 18，源码 `createElement` 来自 React 19。CI 的 pnpm 缓存命中不能单独证明缓存是原因。

`infra/ci/server-react-types/{services,api,worker}.json` 将 `react`、`react/*` 固定到 services 已声明的 `@types/react` 19 的 `index.d.ts`、`*.d.ts`。这里是 NodeNext ESM，必须指向带扩展名的声明文件，不能照搬前端 Bundler 模式的目录映射。两个应用直接检查 services 的源码导出，不继承 services 的 tsconfig，所以三个入口缺一不可。三个包的 `typecheck` 脚本显式使用对应配置，根 `pnpm typecheck` 及 CI 递归调用这些脚本。专用配置继承各自的默认 `tsconfig.json`；因 Node 预设的 `${configDir}` 随入口配置位置变化，专用配置显式还原原项目的 `rootDir` 与完整 `src`、`test`、`scripts`、根目录 `*.ts` 范围，其余检查选项继承原值。通用 Node 预设和 React 18 小程序不受影响。

声明映射只放在 `infra/ci/server-react-types/` 的专用配置，默认 `tsconfig.json` 不含这些 paths。`tsx` 会读取默认配置并把显式 `.d.ts` 映射当作运行时模块，曾导致 `seeded-db` 在导入 `react.createElement` 时直接退出；构建及 CLI 因此继续使用默认配置。API 构建将非 workspace 包 external，worker 的 external 清单已有 `react` 与 renderer，保留原运行时依赖。手动检查这三个包时也应执行包的 `typecheck` 脚本，或在仓库根目录用 `tsc --noEmit -p infra/ci/server-react-types/<包名>.json`。

`test/server-react-types.test.ts` 将真实 renderer 声明与已安装的 React 18/19 声明复制到临时树，固定其私有提升为 18，并读取三个入口的真实类型检查配置：先核脚本入口、与默认配置相同的完整文件集合和所有非 paths 编译选项，再移除 paths 重现 `contextType` 冲突，保留 paths 后同一 `renderToBuffer(createElement(...))` 必须零诊断，连 `react/jsx-runtime` 也解析到 19。文件集合夹具同时覆盖 `src`、`test`、`scripts` 与根目录；选项对比只排除 paths 及配置文件/paths 解析位置元数据。三个用例都完整检查 TypeScript Program；单项解析明确使用 renderer 实际的 ESM mode，不能用缺省 CJS 解析通过代替。另有三个独立子进程用例，从各入口 cwd 执行真实 `node --import tsx`，核默认配置下 `createElement` 与 `jsx` 都产生有效 React 19 元素。测试不改真实 `node_modules`，不依赖本次安装恰好提升哪一份。

### 7.3 检查

`pnpm check:type-hoist`（`check-type-hoist.mjs`），`verify` 里排在“类型”之后。对工作区里每个写 JSX 的工程（展开后的 tsconfig 里有 `jsx` 选项的），照它的 tsconfig 建一遍程序：只读文件、解析导入，不做类型检查。然后查两条：

1. 经私有提升目录解析到的包，工作区各工程自己装的（`<工程>/node_modules/<包名>`）必须是同一份。不是同一份即失败，这一次提升的恰好是对的那一份也算：要拦的是“取决于提升”，不是“这一次错了”。所以它在每一次安装上的结论都一样，不像类型检查那样时过时不过。main 上没修之前，类型检查是绿的那些安装里它同样报 4 处。
2. 工程自己声明的类型包（`package.json` 里 `@types/` 开头的依赖），程序里只许出现它自己装的那一份。`paths` 钉错了地方、别的工程的那一份混进来时由这一条拦。

各工程装得一致的包、没有哪个工程直接装的包，经提升目录解析不算问题，检查通过时会列出来（小程序工程进来之后是 12 个：`zod`、`punycode`、`@rc-component/trigger`，加上 Taro 的 `@tarojs/components`、`@tarojs/taro`、`@tarojs/taro-h5`、`@types/babel__core`、`@types/babel__generator`、`@types/babel__traverse`、`@types/fs-extra`、`buffer`、`string_decoder`；个数随依赖变，以检查的输出为准）。

失败了怎么办：输出里写明是哪个工程、哪个包、哪几个工程各装的哪一份。多半是工程自己写了 `paths`、顶掉了预设里的四行，抄上即可；新出现的包（不是 React）在两个工程里装得不一样、又有人不声明就引它，同样在工程的 `paths` 里把它钉到自己装的那一份。要看是谁引进来的：`pnpm --dir <工程> exec tsc --noEmit -p tsconfig.json --explainFiles`。

- 反例 `type-hoist-paths-overridden`：应用继承真的预设、自己写了一条 `paths`，提升的恰好是它自己的那个大版本（这时 tsc 是绿的），检查必须失败。
- 用例 `test/type-hoist.test.ts`：对每一份写 JSX 的预设（从预设目录现取）摆一棵“提升的是另一个大版本”的树，必须通过，预设里的四行被删时这里红；另有 `paths` 被顶掉、钉错地方、只有一个工程直接装（不判）、不写 JSX 的工程、用法错误几组。对本仓库跑检查是 CI 里单独的那一步，用例不重复跑。
- 这个脚本用了根上装的 `typescript`（`pnpm typecheck` 用的同一个），是本目录里唯一引了包的检查脚本：解析的口径只有 tsc 自己说了算，不另写一套。

限度：

- 第 1 条只认“各工程直接装得不一样”的包，这正是出事的那一种：pnpm 把各项目直接声明的依赖排在最前、并成一层，同名的按项目的先后取第一个。没有哪个工程直接声明、只作为传递依赖装了几份的包，经提升目录解析到也不判：它们提升哪一份由 pnpm 按依赖的深度与名字排序定，不随项目的次序变（依赖图里同一个包在不同工程下深浅差很多时理论上仍可能变，没有遇到过）。判了会误伤：锁文件里多出一份不相干的传递依赖（比如第二个版本的 `zod`，Playwright 的类型经提升目录引它），就会让后台的这道检查红，而后台没法把一个自己没装的包钉到“自己那一份”上。
- 只查写 JSX 的工程。两个 React 大版本是仓库里唯一有意装两份的；服务端各包每个都要多建一遍程序，耗时跟着代码量涨，CI 里不查。服务端 PDF 的三个入口由上述临时树用例固定反例；要全查实际安装树：`node infra/ci/check-type-hoist.mjs --all`。
- 根上的 `tsconfig.json`、`infra/tsconfig.json` 与 `fixtures/` 下的最小工程不是工作区包，不查。
- 只看类型解析。一个包运行时不声明就引 `react`（不是类型）时，构建工具同样会落到提升目录里的那一份 `react` 上；现在的依赖里没有这样的包，这道检查也看不到。
- 工作区清单（`pnpm-workspace.yaml` 的 `packages`）只认“目录/\*”与不带通配符的目录两种写法，别的写法报错退出。
## 7. 路由元数据接管带来的检查（W0-10）
契约的路由清单 `packages/contract/generated/routes.json` 是生成物（`pnpm contract:generate` 写，`pnpm contract:check` 把关）：一条路由一行，带所属文档、版本、归属的里程碑，还没有 Zod 结构的路由也在内。本目录的三个脚本只读它，不引契约的代码。
| 检查 | 命令 | 读什么 | 失败是什么意思 |
| --- | --- | --- | --- |
| 路由元数据对账 | `pnpm contract:docs-check` | 契约的路由 ↔ `docs/api/working/routemap.json`；黄金文件 `packages/contract/golden/open-routes.json`；约定 C86 的登记表；资源登记 | 改接口没有同 PR 改路线图；新出现了没评审过的公开、可选、验签路由；`x-step-up: skip` 与登记表不一致；路径里的资源段、参数名与资源登记不符 |
| api-check | `node infra/ci/api-check.mjs` | 路线图、`working/frag/`、分组文档；“表.列”连 `lyx_migrate_check`；三份登记文档 | 三者不自洽；“表.列”一项没核对成；改了路线图、结构化清单或生成脚本却没有重新生成并提交登记文档 |
| 约束名核对 | `node infra/ci/natural-constraints.mjs` | `routes.json` 里 natural 路由的 `idempotentBy`；`lyx_migrate_check` 的唯一约束与唯一索引 | 承担去重的约束改了名或被删 |
| 待落地数只减不增 | `node infra/ci/landed.mjs --check` | `routes.json`；已挂载清单；接口层测试；留桩清单；基线 | 待落地数高于基线 |
| 计划 第 8.2 节的表 | `node infra/ci/plan-routes.mjs --check` | `routes.json`；`docs/08-development-plan.md` | 有 V1.0 接口没有里程碑，或改了归属没有重写那张表 |
- “已落地”的三个条件各从哪读：处理器取 `apps/api/dist/mounted-operations.json`（JSON 字符串数组，探活用登记键；由 `apps/api` 的测试装配导出，W0-22 接上，移交表第 3 行；文件不存在按空集算）；测试取 `apps/api` 下 `*.test.ts` 里以字符串字面量出现的 operationId；留桩取 `docs/plan/stubs/` 里状态为“留桩中”的文件“留桩内容”一行反引号括起的 operationId。
- 基线 `landed-baseline.txt` 一行一个数，脚本读最后一行。往下降是在末尾加一行（只增），不改、不删已有的行；后一行大于前一行脚本直接判不合规。谁来降：各里程碑的合流包必降；别的包落地了接口，`--check` 的输出会提示可以降到多少，降不降随意。里程碑退出条件“`milestone` 为本里程碑的 operationId 未落地数 = 0”用 `--require M0,M1` 这样的写法核对。
- 黄金文件按 `frozen` 登记：与清单不一致时，是该改路由还是该改黄金文件，由评审定；要改黄金文件走单独的 `gate-change` PR，用 `pnpm --filter @liyoxi/contract exec tsx scripts/docs-check.ts --write-golden` 重写。
- 改一条接口的里程碑归属：改 `packages/contract/src/routes/milestones.ts` 里那一行，跑 `pnpm contract:generate` 与 `node infra/ci/plan-routes.mjs --write`，并在 `docs/plan/changes/` 记一条（计划 第 5.7 节）。
- 登记文档与契约的关系：三份登记文档仍由 `tools/api-check` 的两个脚本从路线图与结构化清单生成，没有改成由契约反向生成（W0-10 任务书不许改那两个脚本的逻辑，而文档里“用到的接口”“来源”几栏契约里也没有）。漂移靠三道检查合围：契约 ↔ 路线图（`contract:docs-check`）、契约 ↔ 登记文档（`api-registries:check`）、路线图与清单 → 登记文档重新生成无差异（`api-check.mjs`）。
- 这几个脚本里不写条数：数取自路由清单、路线图与计划文档自己。条数钉在契约自测里（`packages/contract/src/routes/routes.test.ts`、`src/contract.test.ts`），各域补结构、加接口时改那两处。

## 8. 结构防漂移（W0-06b）

依据：计划 第 5.7 节“表结构与约束”行、第 6.3 节退出 ②④；ADR-045（Prisma 对手写的 CHECK、部分索引、触发器、函数、分区不建也不查，漂移靠结构快照把关）。

### 8.1 六道检查各管什么

| 检查 | 证明什么 | 库 |
| --- | --- | --- |
| `pnpm db:snapshot:check` | 入库的快照 = 迁移在空库上建出来的结构（六类逐字节） | 自建 `lyx_snapshot_check_<进程号>`，用完删 |
| `pnpm db:constraints:check [--db <库>]` | 这个库 = 快照，逐条指到对象；数量：库 = 快照“计数”一节 = 06 第 1 节 | 默认 `lyx_migrate_check`，只读 |
| `pnpm db:partitions:assert [--db <库>]` | 分区子表（不在快照里）：兜底分区在且为空；当月与未来 3 个月的分区在、上下界对；子表上父表的行级触发器与拦 TRUNCATE 的触发器都在且启用 | 默认 `lyx_migrate_check`，只读 |
| `pnpm db:migration-lint [--base <引用>]` | 四类语句带了理由；已经合并的迁移没被改；新迁移的目录名排在最后 | 不连库 |
| `pnpm db:draft-freeze:check` | 草稿 `schema.prisma` 与 `constraints/` 没被动过 | 不连库 |
| `python3 tools/schema-check/check.py` | 分组文档的字段表 = 迁移后的库（列名、类型、可空） | 默认自建；`--existing <库>` 只读 |

- 快照排除分区子表连同它名下的列、约束、索引、触发器（名字随建库的月份变）。认子表靠系统目录，不靠名字。
- 系统目录查询只从列选项里剔除 PostgreSQL 17.12 新增的 `pg_attver` 内部版本键；它取自 WAL 位置，同样结构重建后也不同，不是用户定义。`n_distinct` 等其他选项仍逐项比对；不按 `pg_` 前缀扩大忽略范围。依据：[PostgreSQL 属性版本设计](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/backend/catalog/README.attver.md#version-storage-in-the-catalog)。
- 比的口径沿用 `db-lib.mjs` 那条查询：触发器连启停一起比，外键连它名下内部触发器的启停一起比，函数比函数体，表连行级安全的两个开关一起比。授权不进快照（`pnpm db:verify-grants`）；序列、扩展等六类之外的对象不进快照。
- 快照只认 PostgreSQL 17 的输出：本地与 CI 都是 17，别的版本开头就停（退出码 2）。

### 8.2 核对一个已经部署的库

W0-06a 的 `pnpm db:verify-grants` 只看角色与授权。只增表的触发器被停用、被删掉，触发器函数被换成空函数，表上开了行级安全，这些归这里：

```sh
DATABASE_URL=<那台服务器上的任意一个库> pnpm db:constraints:check --db <库名>
DATABASE_URL=<同上> pnpm db:partitions:assert --db <库名>
```

- 两条都只读系统目录（分区断言另数一下各子表有没有行），不建、不改、不删，不打印连接串；所以不限库名。主机与账号取 `DATABASE_URL`（或 `PG*`），库名取 `--db`。要用表的属主或只读角色跑。
- 仓库要检出到与那个库同一版迁移的提交：快照是“这个提交的迁移建出来的样子”。
- 已经部署的库上分区会越建越多，不算差异；少了当月或未来 3 个月的，是建分区的周期任务没跑（G2-C）。
- 这两条还没有接进任何发布流程（环境初始化与发布归 G2-D）；现在是手工跑的命令。

### 8.3 加表、加索引、改约束时怎么跟

结构变更包（一个 PR）里要一起改的，照这张单子：

1. 写新迁移（做法见 ADR-045 第 1 节）；四类语句前写 `-- lyx:allow <理由>`，`pnpm db:migration-lint` 的输出末尾会把新迁移里带标记的语句列出来，抄进 PR 描述“门禁改动”一节。已经合并的迁移不改。
2. `pnpm db:snapshot` 重出快照，把 `packages/db/snapshot/structure.txt` 的变化一起提交（门禁改动分类按 `generated` 判只增）。评审看快照的差异：多了、少了、变了哪几行，一目了然；出现没打算动的行（比如少了一个手写的部分索引），就是迁移草稿里夹带了不该有的语句。
3. 数量不用改任何脚本：快照的“计数”一节是生成的；另把 06 第 1 节“规模”一条里的那几个数行内改掉（`pnpm db:constraints:check` 拿它与快照对）。
4. 同一个 PR 改分组文档的字段表（`python3 tools/schema-check/check.py` 核对），授权的期望与下限清单（`packages/db/README.md` 第 9 节）。
5. 不改草稿：`docs/data-model/schema.prisma` 与 `constraints/` 已冻结。

首版之后的结构检查已由独立 `gate-change` 包衔接；现行结构变更沿以下口径：

- `db-lib.mjs` 的 `EXPECTED_COUNTS` 固定代表冻结首版的七项数量。`db-verify-managed.mjs` 与 `db-catalog-diff.mjs` 核对现行全部迁移时读 `readSnapshot().counts`；缺项或非法数量直接失败，不扩大首版数量。
- `pnpm db:catalog-diff` 每次从冻结 `docs/data-model/schema.prisma` 独立出 DDL，接上 00–15 约束，在本进程临时库上与仅执行 init 的库按七类逐项比较，保留首版等价证明。另对现行 ref/target 七类比较、目标六类快照核对和 ADR-045 只读库→schema diff。唯一允许的 Prisma 假动作是完整且唯一的 `DROP INDEX "ix_store_asset_search";`；同名索引旁的其他动作仍失败。
- `packages/db` 中非门禁文件随结构包维护：`scripts/build-init-migration.mjs` 从冻结草稿重拼首版，现行模型新增表仍不改变原首版迁移；`src/grants.test.ts` 的当前表数随新结构调整，原权限断言保留。

### 8.4 已知的限度

- CI 原参照构造命令 `check.py --keep` 与 required 步骤保留；其 `lyx_schema_check` 跑全部迁移，现行 ref/target 仍比较完整迁移之间的一致性。首版等价另由 `db-catalog-diff` 每次真正独立建冻结草稿库及仅 init 库证明，不能把“迁移对迁移”称为首版证明。草稿冻结守卫、首版逐字节重拼及旧迁移不可改仍保留。
- 快照不逐行判（`generated` 口径）：单独改快照过不了 `db:snapshot:check`；改了生成脚本的输出再重出快照，检查是绿的，要连同脚本的差异一起看（第 5.1 节的限度同样适用）。
- 迁移规范检查按文本认语句：动态拼出来再 `EXECUTE` 的、先建函数再调它来删东西的，查不出；“带不带默认值”按迁移自己的文本推。迁移是甲类，靠评审。
- 06 第 1 节的数量是从正文那一条里按句式读出来的：句式被改写、读不出数时检查报错（不当成通过），把 `db-structure-lib.mjs` 的 `readDocCounts` 一起改（改已有的检查脚本，走 `gate-change` PR）。
- 本地那个长期留着的 `lyx_migrate_check` 过了月初会少一个月的分区，`pnpm db:partitions:assert` 会红：删掉重建（`packages/db/README.md` 第 3 节）。CI 里只有一种情形会这样：迁移在北京时间月末的最后几分钟跑完、断言在下个月的头几分钟跑，那一次重跑即可。

本地 gate-only 合流记录：源包已普通合入 00c200bf，ROOT 对本包唯一 NONCODER 审查 46.747/90 秒，P1/P2/D=0、冻结哈希无变化。分类器真实结论为 loosen（既有 JSONL 行替换），按 gate-change 独立合流，outside=0；只有同一 manual 原存量项坐标 947→949，没有新增豁免，原70项数量、顺序和原因保持。执行元数据与组合271G字节一致，135/205、70存量、未知0；两前置按顺序完成本地普通合流，中间坐标依赖至此闭合。无远端CI或部署结论。


## 9. 在役契约兼容（W2-28a）

`pnpm contract:compat` 只读本地 Git 标签和当前三份生成物，不 fetch、打标签或修改契约。verify 已检出完整历史与标签；新增步骤紧接 `contract:check`。商家端比较全部在役 `weapp-v*`，后台与下载页比较最近在役 `v*`（标签创建时间，时间相同按版本名降序）；无对应标签分别输出“无可比版本”并成功，存在标签但缺生成物必须失败。超过 4 个在役小程序标签只提醒。整个检查预算 20 秒，Git 子进程共享剩余预算。

六类拒绝：旧路径/方法消失、operationId 改名、请求新增必填（含参数、body 与嵌套字段）、响应删字段或必有字段变可空、请求枚举删值、旧封闭响应枚举加值。原必有响应字段变可选也属于可能丢失字段。新增路径、可选请求字段、响应字段允许；响应开放枚举只读旧契约上的 `x-open-enum: true`，在新契约补标记不能追溯豁免旧客户端。

比较展开本地 JSON pointer（含 `~0/~1` 与引用兄弟键）、数组、嵌套对象、递归引用和 anyOf/oneOf 分支；allOf 按类型/枚举交集、字段与 required 并集，不能把 `allOf: [object, object|null]` 当可空。null 按组合语义判断，oneOf 中被多个分支接受的 null 不属于可用值。分支用真实共同枚举/const 判别值对应，成对递归引用防止无限展开；超过 128 个组合、纯引用环、外部/悬空引用或尚未支持的结构关键字会带位置失败，不当作兼容。格式、长度等六类之外的差异不额外判成破坏。

`packages/contract/released/retired.json` 初始为空数组。每项仅包含 `version`、非空 `reason`、真实 ISO 日期 `date`，例如 `{ "version": "weapp-v1.0.0", "reason": "最低客户端版本已提高", "date": "2026-10-10" }`。版本重复、未知字段、无效日期均失败；只摘除精确标签。该文件新登记为 frozen，以后修改属于放松类，须走现有 gate-change 评审并按 C78 同时登记最低版本计划。

临时 Git 用例与两条 selftest 仅在自有临时仓库 commit/tag，并在 finally 清理；从不操作本仓库的真实标签。W2-28a 只代表契约门禁；b 的实现与实际运行结果分别见下节及 [W2-28 台账](../../docs/plan/status/W2-28.md)，W2-29 仍等整包。不得将无可比版本或假服务用例充作混跑通过。

### 9.1 双版本混跑与发布阻断（W2-28b）

`node infra/ci/mixed-version-smoke.mjs --prev <完整提交SHA> --report <新报告.json>` 在自有隔离库中完成 HEAD 迁移补种、HEAD 主流程、旧版同库读取与第二条主流程、HEAD 复读。两个版本分别从各自提交构建，使用真实 HTTP、独立 worker、PG、Redis 与 MinIO；不拨业务时钟，观察上限30秒、整包上限10分钟。省略 `--prev` 时按最近发布标签或第一父提交选择；没有可比版本仍运行 HEAD 初始化与主链，报告不能记为完整四步通过。参数、替身范围与资源清理见 [运行说明](mixed-version-smoke.README.md)。

`mixed-smoke.yml` 只消费 main push；部署默认关闭，开启后仍在 SSH 与拉镜像前核对同 SHA 最新的 images、mixed-smoke 两项检查均已成功。检查读取串行、各一次，遇403、429或 Retry-After 即失败，不轮询或自动重试。工作流接线、本地测试与远端实际运行分别记录在台账，不能互相替代。
