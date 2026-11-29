export interface PublishablePackage {
  name: string;
  version: string;
}

export declare function publishablePackages(rootDir: string): PublishablePackage[];

export declare function probeNpmPublished(
  pkg: PublishablePackage,
  fetchImpl: typeof fetch,
): Promise<boolean | null>;

export interface GatheredOwedWork {
  owed: {
    npmOwed: boolean;
    manifestOwed: boolean;
    release: boolean;
    detail: {
      unpublished: PublishablePackage[];
      localFrameworkVersion?: string;
      pointerFrameworkVersion?: string;
      pointerExists: boolean;
    };
  };
  localVersion?: string;
  pointerRead: {
    state: "absent" | "present" | "unknown";
    frameworkVersion?: string;
  };
}

export interface GatherOwedWorkInput {
  configDir: string;
  account?: string;
  gateway?: string;
  registry?: string;
  fetchImpl?: typeof fetch;
}

export declare function gatherOwedWork(input: GatherOwedWorkInput): Promise<GatheredOwedWork>;
