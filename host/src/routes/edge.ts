import type { Context, Env, Hono } from "hono";
import {
  type BindingResolver,
  createBindingResolver,
  type TenantBinding,
} from "../services/binding-resolver";
import type { RuntimeConfig } from "../services/config";

export const TLS_ASK_PATH = "/edge/tls-ask";

const ISSUABLE_BINDING_STATUS = "active";

export interface TlsAskVerdict {
  status: 200 | 400 | 404 | 503;
}

export async function tlsAskVerdict(
  resolve: BindingResolver["resolve"],
  domain: string | undefined,
): Promise<TlsAskVerdict> {
  if (domain === undefined || domain.trim() === "") {
    return { status: 400 };
  }
  let binding: TenantBinding | null;
  try {
    binding = await resolve(domain.trim());
  } catch {
    return { status: 503 };
  }
  if (!binding || binding.status !== ISSUABLE_BINDING_STATUS) {
    return { status: 404 };
  }
  return { status: 200 };
}

export function mountTlsAskRoute<E extends Env>(
  app: Hono<E>,
  config: RuntimeConfig,
  resolver?: BindingResolver,
): void {
  const bindingResolver = resolver ?? createBindingResolver(config);
  app.get(TLS_ASK_PATH, async (c: Context<E>) => {
    const verdict = await tlsAskVerdict(
      (hostname) => bindingResolver.resolve(hostname),
      c.req.query("domain"),
    );
    return c.body(null, verdict.status);
  });
}
