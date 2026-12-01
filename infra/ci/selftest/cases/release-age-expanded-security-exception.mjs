export default {
  gate: "依赖发布时长",
  mutation: "给 cross-spawn 的精确安全例外追加其他版本",
  reason: /只允许本次精确 cross-spawn@7\.1\.0 安全修复例外/,
  run(ctx) {
    const cwd = ctx.tempDir();
    ctx.writeFiles(cwd, {
      "package.json": "{}\n",
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\npackages:\n",
      "pnpm-workspace.yaml":
        'minimumReleaseAge: 10080\nminimumReleaseAgeExclude:\n  - "cross-spawn@7.1.0"\n  - "cross-spawn@7.1.1"\n',
    });
    return ctx.node(
      "infra/ci/check-release-age.mjs",
      ["--registry", "https://registry.npmjs.org/"],
      { cwd },
    );
  },
};
