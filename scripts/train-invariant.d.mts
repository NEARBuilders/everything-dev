export declare function fastkvLatestUrl(account: string, gateway: string, keyPath: string): string;

export declare function distTagFor(version: string): string;

export interface InvariantLegResult {
  ok: boolean;
  detail: string;
  digest?: string;
}

export declare function npmLeg(
  fetchImpl: typeof fetch,
  npmPackage: string,
  version: string,
  distTag?: string,
): Promise<InvariantLegResult>;

export declare function pointerLeg(
  fetchImpl: typeof fetch,
  account: string,
  gateway: string,
  version: string,
): Promise<InvariantLegResult>;

export declare function slotLeg(
  fetchImpl: typeof fetch,
  account: string,
  gateway: string,
  version: string,
  expectedDigest: string,
): Promise<InvariantLegResult>;

export declare function registryManifestUrl(image: string, tag: string): string | null;

export declare function imageLeg(
  fetchImpl: typeof fetch,
  image: string,
  tag: string,
  expectedDigest: string,
): Promise<InvariantLegResult>;
