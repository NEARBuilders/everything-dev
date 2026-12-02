import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Badge, Button, EmptyState, Input, Label, SectionHeader, Skeleton } from "@/components";
import { nodeQueryKeys, yourDomainsQueryOptions } from "@/lib/queries";
import { useApiClient } from "@/lib/runtime";

export function YourDomainsSection({
  gateway,
  nearAccountId,
}: {
  gateway: string;
  nearAccountId: string | null;
}) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const [verifying, setVerifying] = useState<string | null>(null);

  const domains = useQuery(yourDomainsQueryOptions(apiClient, nearAccountId ?? "__none__"));

  const invalidate = () => {
    if (nearAccountId) {
      void queryClient.invalidateQueries({
        queryKey: nodeQueryKeys.byTenant(nearAccountId),
      });
    }
  };

  const mapDomain = useMutation({
    mutationFn: (input: { hostname?: string }) =>
      apiClient.nodes.create({
        zone: gateway,
        gateway,
        tenantAccountId: nearAccountId ?? "",
        ...(input.hostname ? { hostname: input.hostname } : {}),
      }),
    onSuccess: (result) => {
      if (result.status === "pending") {
        toast.success(
          `Domain mapped: ${result.hostname} — publish the _bos-verify TXT record shown below, then verify`,
        );
      } else {
        toast.success(`Domain mapped: ${result.hostname}`);
      }
      invalidate();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Mapping the domain failed");
    },
  });

  const verifyDomain = useMutation({
    mutationFn: (hostname: string) => apiClient.nodes.verify({ hostname }),
    onSuccess: (result) => {
      setVerifying(null);
      if (result.status === "verified") {
        toast.success(`${result.hostname} verified — TLS and routing are provisioning`);
      } else {
        toast.error(result.message ?? "The TXT record does not carry the token yet");
      }
      invalidate();
    },
    onError: (error) => {
      setVerifying(null);
      toast.error(error instanceof Error ? error.message : "Verification failed");
    },
  });

  const unmapDomain = useMutation({
    mutationFn: (hostname: string) => apiClient.nodes.remove({ hostname }),
    onSuccess: (result) => {
      if (result.removed) {
        toast.success("Domain unmapped");
      } else {
        toast.error("No binding found");
      }
      invalidate();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Unmapping failed");
    },
  });

  const rows = nearAccountId ? (domains.data?.nodes ?? []) : [];

  return (
    <section className="flex flex-col gap-6">
      <SectionHeader
        title="Your domains"
        sectionTestId="deploys.section.your-domains"
        description={
          nearAccountId
            ? `Map a domain you control to your account (${nearAccountId}) on this runtime.`
            : undefined
        }
      />

      {nearAccountId === null ? (
        <EmptyState
          title="Sign in with NEAR to map your own domains"
          description="Domains map to a NEAR account. Sign in with your NEAR wallet (SIWN) and this section becomes the self-service surface: map a domain you control, prove it with a DNS record, and this runtime serves it for you."
        />
      ) : (
        <>
          <form
            className="flex flex-wrap items-end gap-3"
            data-testid="your-domains-form"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const hostname = data.get("hostname");
              if (typeof hostname === "string" && hostname.trim()) {
                mapDomain.mutate({ hostname: hostname.trim() });
              } else {
                mapDomain.mutate({});
              }
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="your-domains-hostname">Your domain</Label>
              <Input
                id="your-domains-hostname"
                name="hostname"
                placeholder={`yourdomain.com — omit for ${nearAccountId?.split(".")[0] ?? "you"}.${gateway}`}
                className="w-80 font-mono"
                data-testid="your-domains-hostname-input"
              />
            </div>
            <Button type="submit" disabled={mapDomain.isPending} data-testid="your-domains-map">
              {mapDomain.isPending ? "Mapping…" : "Map domain"}
            </Button>
          </form>

          {domains.isPending ? (
            <Skeleton className="h-16 w-full rounded-2xl" />
          ) : rows.length === 0 ? (
            <EmptyState
              title="No domains mapped"
              description={`Map a domain you control above, or omit it to serve under <your-account>.${gateway} right away.`}
            />
          ) : (
            <div className="flex flex-col gap-3">
              {rows.map((row) => (
                <div
                  key={row.tenantId}
                  className="flex flex-col gap-3 rounded-2xl border border-border p-4"
                  data-testid={`your-domains-row-${row.hostname}`}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-mono text-foreground">{row.hostname}</span>
                    <Badge
                      variant={row.status === "active" ? "default" : "warning"}
                      data-testid={`your-domains-status-${row.hostname}`}
                    >
                      {row.status}
                    </Badge>
                    {row.hostingUrl && (
                      <a
                        href={row.hostingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sm text-muted-foreground underline-offset-2 hover:underline"
                      >
                        → {row.hostingUrl}
                      </a>
                    )}
                    <div className="ml-auto flex gap-2">
                      {row.status === "pending" && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={verifyDomain.isPending || verifying === row.hostname}
                          data-testid={`your-domains-verify-${row.hostname}`}
                          onClick={() => {
                            setVerifying(row.hostname);
                            verifyDomain.mutate(row.hostname);
                          }}
                        >
                          Verify
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={unmapDomain.isPending}
                        data-testid={`your-domains-unmap-${row.hostname}`}
                        onClick={() => unmapDomain.mutate(row.hostname)}
                      >
                        Unmap
                      </Button>
                    </div>
                  </div>
                  {row.status === "pending" && row.verificationToken && (
                    <div
                      className="flex flex-col gap-2 rounded-xl bg-muted p-3 text-sm"
                      data-testid={`your-domains-proof-${row.hostname}`}
                    >
                      <span className="text-muted-foreground">
                        Publish this TXT record at your DNS provider, then Verify:
                      </span>
                      <code className="font-mono break-all text-foreground">
                        _bos-verify.{row.hostname}&nbsp;&nbsp;TXT&nbsp;&nbsp; &quot;
                        {row.verificationToken}&quot;
                      </code>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
