import type { SsrExposeResolver } from "every-plugin/ui/manifest/contract";

let ssrExposeResolver: SsrExposeResolver | undefined;

export function registerSsrExposeResolver(resolver: SsrExposeResolver | undefined): void {
  ssrExposeResolver = resolver;
}

export function currentSsrExposeResolver(): SsrExposeResolver | undefined {
  return ssrExposeResolver;
}
