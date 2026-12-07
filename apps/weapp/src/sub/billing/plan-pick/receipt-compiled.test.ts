import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { transformWithEsbuild } from "vite";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const babel = require("@babel/core") as {
  transformSync: (code: string, options: Record<string, unknown>) => { code: string };
};

/** 保留生产链路顺序：async 降为 generator → 压缩变量 → 微信目标的二次 Babel 编译。 */
async function compiledReceipt() {
  const filename = new URL("./receipt.tsx", import.meta.url).pathname;
  const source = await readFile(filename, "utf8");
  const lowered = await transformWithEsbuild(source, filename, {
    target: "es2015",
    minify: true,
    format: "esm",
    jsx: "automatic",
    define: { "process.env.TARO_ENV": '"weapp"' },
  });
  return babel.transformSync(lowered.code, {
    filename: "receipt.js",
    babelrc: false,
    configFile: false,
    presets: [
      [
        require("babel-preset-taro"),
        {
          framework: "react",
          targets: { chrome: 53, ios: 8 },
          ignoreBrowserslistConfig: true,
          modules: "commonjs",
          absoluteRuntime: false,
        },
      ],
    ],
  }).code;
}

type Element = {
  type: string;
  props: {
    children: Element[];
    onAdd: () => void;
    items: unknown[];
    disabled: boolean;
  };
};

describe("凭证组件的生产压缩与微信二次编译", () => {
  it.each(["unchanged", "context", "session", "unmount"] as const)(
    "二次编译后进度更新与过期保护：%s",
    async (change) => {
      const states: unknown[] = [],
        refs: { current: unknown }[] = [];
      let contextRev = 1,
        accessToken = "same-session";
      let cleanup: (() => void) | undefined;
      let stateIndex = 0,
        refIndex = 0,
        rendered = false;
      let snapshot = { status: "idle", progress: 0, fileId: null as string | null };
      const listeners = new Set<() => void>();
      let release!: () => void;
      const job = {
        snapshot: () => ({ ...snapshot }),
        subscribe: (listener: () => void) => listeners.add(listener),
        dispose: vi.fn(),
        async start() {
          snapshot = { status: "uploading", progress: 37, fileId: null };
          listeners.forEach((listener) => listener());
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          snapshot = { status: "done", progress: 100, fileId: "stored-file" };
          listeners.forEach((listener) => listener());
        },
      };
      const jsx = (type: string, props: Record<string, unknown>) => ({ type, props });
      const modules: Record<string, unknown> = {
        react: {
          useState(initial: unknown) {
            const index = stateIndex++;
            if (!(index in states)) states[index] = initial;
            return [
              states[index],
              (value: unknown) => {
                states[index] = value;
              },
            ];
          },
          useRef(initial: unknown) {
            return (refs[refIndex++] ??= { current: initial });
          },
          useEffect(effect: () => () => void) {
            if (!rendered) cleanup = effect();
          },
        },
        "react/jsx-runtime": { jsx, jsxs: jsx },
        "@tarojs/components": { View: "View" },
        "@tarojs/taro": {
          showActionSheet: async () => ({ tapIndex: 0 }),
          chooseMedia: async () => ({ tempFiles: [{ tempFilePath: "receipt.png", size: 100 }] }),
          getImageInfo: async () => ({ type: "png" }),
        },
        "@/components/Button": { Button: "Button" },
        "@/components/Note": { Note: "Note" },
        "@/components/UploadGrid": { UploadGrid: "UploadGrid" },
        "@/lib/runtime": {
          withPrivacy: async (choose: () => Promise<unknown>) => ({
            ok: true,
            value: await choose(),
          }),
        },
        "@/lib/upload/billing-receipt": { createReceiptUpload: () => job },
        "@/lib/upload/taro": {
          prepareTaroFile: async (file: unknown) => file,
          createTaroUpload: () => job,
        },
        "@/lib/upload/queue": {},
        "@/stores/context": { useContextStore: { getState: () => ({ contextRev }) } },
        "@/stores/session": {
          useSessionStore: { getState: () => ({ accessToken }) },
        },
        "../wallet/runtime": {},
      };
      const module = { exports: {} as { ReceiptPicker: (props: unknown) => Element } };
      runInNewContext(await compiledReceipt(), {
        module,
        exports: module.exports,
        require(id: string) {
          if (id in modules) return modules[id];
          if (id.startsWith("@babel/runtime/")) return require(id);
          throw new Error(`Unexpected import: ${id}`);
        },
      });
      const render = () => {
        stateIndex = refIndex = 0;
        const result = module.exports.ReceiptPicker({ payment: {}, api: {}, onSubmitted: vi.fn() });
        rendered = true;
        return result.props.children as Element[];
      };
      render()
        .find((item) => item?.type === "UploadGrid")!
        .props.onAdd();
      await vi.waitFor(() => expect(release).toBeTypeOf("function"));
      expect(render().find((item) => item?.type === "UploadGrid")!.props.items[0]).toMatchObject({
        progress: 37,
        status: "uploading",
      });
      expect(render().find((item) => item?.type === "Button")!.props.disabled).toBe(true);
      if (change === "context") contextRev++;
      if (change === "session") accessToken = "changed-session";
      if (change === "unmount") cleanup?.();
      release();
      if (change !== "unchanged") {
        await vi.waitFor(() => expect(snapshot.status).toBe("done"));
        expect(render().find((item) => item?.type === "Button")!.props.disabled).toBe(true);
        expect(render().find((item) => item?.type === "UploadGrid")!.props.items[0]).toMatchObject({
          progress: 37,
          status: "uploading",
        });
        return;
      }
      await vi.waitFor(() =>
        expect(render().find((item) => item?.type === "Button")!.props.disabled).toBe(false),
      );
      expect(render().find((item) => item?.type === "UploadGrid")!.props.items[0]).toMatchObject({
        progress: 100,
        status: "done",
      });
    },
  );
});
