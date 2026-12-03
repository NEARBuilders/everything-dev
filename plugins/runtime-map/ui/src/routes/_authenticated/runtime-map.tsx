import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { InspectorLive } from "everything-dev/ui/inspect";
import { runtimeHealthQueryOptions, runtimeVersionQueryOptions } from "@/lib/queries";
import "../../styles.css";

export const Route = createFileRoute("/_authenticated/runtime-map")({
  staticData: {
    nav: {
      label: "Runtime map",
      icon: "boxes",
      order: 90,
    },
  },
  loader: async ({ context }) => {
    const hostUrl = context.runtimeConfig?.hostUrl ?? "";
    await Promise.all([
      context.queryClient.prefetchQuery(runtimeVersionQueryOptions(hostUrl)),
      context.queryClient.prefetchQuery(runtimeHealthQueryOptions(hostUrl)),
    ]);
  },
  head: () => ({
    meta: [{ title: "Runtime map" }],
  }),
  component: RuntimeMapPage,
});

function RuntimeMapPage() {
  const routerContext = useRouter().options.context;
  const runtimeConfig = routerContext?.runtimeConfig;
  const hostUrl = runtimeConfig?.hostUrl ?? window.location.origin;
  const version = useQuery(runtimeVersionQueryOptions(hostUrl));
  const health = useQuery(runtimeHealthQueryOptions(hostUrl));

  return (
    <main className="mx-auto w-full max-w-5xl p-6">
      <h1 className="mb-1 text-lg font-medium">Runtime map</h1>
      <p className="mb-6 text-sm text-muted-foreground">
        The serving composition, polled live every 5s from the host's own endpoints.
      </p>
      {version.data ? (
        <InspectorLive
          version={version.data}
          health={health.data ?? null}
          composed={runtimeConfig?.ui?.compose?.remotes}
        />
      ) : version.isError ? (
        <p className="text-sm text-destructive" data-testid="runtime-map.error">
          The host's composition endpoints are unreachable — {String(version.error)}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="runtime-map.loading">
          Polling the host…
        </p>
      )}
    </main>
  );
}
