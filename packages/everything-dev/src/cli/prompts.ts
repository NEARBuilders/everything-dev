import process from "node:process";
import * as p from "@clack/prompts";
import type { OverrideSection } from "../contract";
import { REGISTRY_NAMESPACE_MAINNET } from "../services/registry/client";
import { starterPluginKeys } from "../services/scaffold/init";
import type { StarterLevel } from "../types";

function parseExtendsRef(ref: string): { account: string; gateway: string } | null {
  const normalized = ref.startsWith("bos://") ? ref : `bos://${ref}`;
  const match = normalized.match(/^bos:\/\/([^/]+)\/(.+)$/);
  if (!match) return null;
  return { account: match[1], gateway: match[2] };
}

function deriveAccountFromExtends(domain: string, extendsAccount: string): string {
  const firstSegment = domain.split(".")[0];
  if (!firstSegment) return "";
  const suffix = extendsAccount.includes(".")
    ? extendsAccount.substring(extendsAccount.indexOf(".") + 1)
    : extendsAccount;
  return `${firstSegment}.${suffix}`;
}

const OVERRIDE_OPTIONS: { value: OverrideSection; label: string; hint: string }[] = [
  { value: "ui", label: "ui", hint: "Override UI with local source" },
  { value: "api", label: "api", hint: "Override API with local source" },
  { value: "host", label: "host", hint: "Override host with local source" },
  { value: "plugins", label: "plugins", hint: "Override selected plugins with local source" },
];

export async function promptInitBasic(input: {
  domain?: string;
  account?: string;
  extends?: string;
}): Promise<{
  extendsAccount: string;
  extendsGateway: string;
  domain: string;
  account?: string;
}> {
  p.intro("Let's build an app...");

  const domain =
    input.domain ??
    ((await p.text({
      message: "Starting with a domain?",
      placeholder: "no",
    })) as string);

  if (p.isCancel(domain)) process.exit(0);

  let extendsAccount = REGISTRY_NAMESPACE_MAINNET;
  let extendsGateway = "everything.dev";

  const accountDefault = domain ? deriveAccountFromExtends(domain, extendsAccount) : "";
  const account =
    input.account ??
    ((await p.text({
      message: "What NEAR account will you publish from?",
      placeholder: accountDefault || "skip",
      defaultValue: accountDefault,
    })) as string);

  if (p.isCancel(account)) process.exit(0);

  const resolvedAccount = account || accountDefault;
  const extendsInput =
    input.extends ??
    ((await p.text({
      message: "Extending an existing app?",
      placeholder: "bos://dev.everything.near/everything.dev",
      defaultValue: "bos://dev.everything.near/everything.dev",
    })) as string);

  if (p.isCancel(extendsInput)) process.exit(0);

  if (extendsInput) {
    const parsed = parseExtendsRef(extendsInput);
    if (parsed) {
      extendsAccount = parsed.account;
      extendsGateway = parsed.gateway;
    }
  }

  return {
    extendsAccount,
    extendsGateway,
    domain: domain || "",
    account: resolvedAccount || undefined,
  };
}

export async function promptInitOverrides(input: {
  parentPluginKeys?: string[];
  overrides?: OverrideSection[];
  plugins?: string[];
  compose?: string[];
  level?: StarterLevel;
}): Promise<{
  overrides: OverrideSection[];
  plugins: string[];
  compose: string[];
  level?: StarterLevel;
}> {
  const level =
    input.level ??
    ((await p.select({
      message: "How much starter app do you want?",
      options: [
        { value: "simple", hint: "Public pages only — landing, about, login via the auth plugin" },
        {
          value: "advanced",
          hint: "Adds the dashboard, organizations, and admin areas",
        },
      ],
      initialValue: "simple",
    })) as StarterLevel | undefined);

  if (p.isCancel(level)) process.exit(0);

  const overrides =
    input.overrides ??
    ((await p.multiselect({
      message: "What do you want to customize?",
      options: OVERRIDE_OPTIONS,
      initialValues: ["ui", "api"] as OverrideSection[],
      required: false,
    })) as OverrideSection[]);

  if (p.isCancel(overrides)) process.exit(0);

  const parentPlugins = input.parentPluginKeys ?? [];
  const preChecked = [
    ...new Set(
      [
        ...(input.compose ?? []),
        ...(input.plugins ?? []),
        ...starterPluginKeys(level ?? "simple", parentPlugins),
      ].filter((key) => parentPlugins.includes(key)),
    ),
  ];

  let compose = input.compose;
  if (compose === undefined && parentPlugins.length > 0) {
    const pluginOptions = parentPlugins.map((key) => ({ value: key, label: key }));
    compose = (await p.multiselect({
      message: "Which plugins should this app compose? (ADR 0057 — only declared plugins compose)",
      options: pluginOptions,
      initialValues: preChecked,
      required: false,
    })) as string[];
    if (p.isCancel(compose)) process.exit(0);
  }
  compose = compose ?? preChecked;

  let plugins: string[] = [];
  if (overrides.includes("plugins")) {
    const ownedDefaults = (input.plugins ?? compose).filter((key) => parentPlugins.includes(key));
    const pluginOptions =
      parentPlugins.length > 0 ? parentPlugins.map((key) => ({ value: key, label: key })) : [];

    plugins =
      input.plugins ??
      (pluginOptions.length > 0
        ? ((await p.multiselect({
            message: "Select plugins to own locally:",
            options: pluginOptions,
            initialValues: ownedDefaults,
            required: false,
          })) as string[])
        : []);

    if (p.isCancel(plugins)) process.exit(0);
  }

  const go = await p.confirm({
    message: "GO!",
    initialValue: true,
  });

  if (p.isCancel(go) || !go) process.exit(0);

  return { overrides, plugins, compose, level };
}
