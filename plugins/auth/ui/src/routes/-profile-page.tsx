import { remoteComponent } from "everything-dev/ui/remote";
import { Component, type ReactNode, Suspense, useMemo } from "react";
import { PageContainer } from "@/components";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import type { ProfileSection } from "@/lib/profile-config";
import { useClientValue } from "@/lib/use-client";

export interface PublicProfile {
  accountId: string;
  name: string | null;
  image: string | null;
  description: string | null;
}

export interface ProfileSectionProps {
  accountId: string;
}

interface SectionBoundaryState {
  failed: boolean;
}

class SectionBoundary extends Component<
  { children: ReactNode; sectionId: string },
  SectionBoundaryState
> {
  state: SectionBoundaryState = { failed: false };

  static getDerivedStateFromError(): SectionBoundaryState {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <p
          className="text-sm text-muted-foreground"
          data-testid={`profile-section-${this.props.sectionId}-error`}
        >
          This section could not be loaded.
        </p>
      );
    }
    return this.props.children;
  }
}

function ProfileSectionSlot({
  section,
  accountId,
}: {
  section: ProfileSection;
  accountId: string;
}) {
  const Component = useMemo(
    () => remoteComponent<ProfileSectionProps>(section.remote, section.expose, section.namedExport),
    [section.remote, section.expose, section.namedExport],
  );
  return (
    <section className="flex flex-col gap-4">
      {section.title && (
        <h2 className="text-xl font-semibold wrap-anywhere text-foreground">{section.title}</h2>
      )}
      <SectionBoundary sectionId={section.id}>
        <Suspense fallback={<Skeleton className="h-24 w-full" />}>
          <Component accountId={accountId} />
        </Suspense>
      </SectionBoundary>
    </section>
  );
}

function displayNameOf(accountId: string, name: string | null): string {
  return name ?? accountId;
}

function initialsOf(value: string): string {
  const head = value.replace(/\.near$|\.testnet$/, "");
  return head.slice(0, 2).toUpperCase();
}

export function ProfilePage({
  profile,
  sections,
}: {
  profile: PublicProfile | null;
  sections: ProfileSection[];
}) {
  const mounted = useClientValue(() => true, false);

  if (!profile) {
    return (
      <PageContainer>
        <div className="flex flex-col gap-2" data-testid="profile.not-found">
          <h1 className="text-3xl font-semibold text-foreground">Profile not found</h1>
          <p className="text-muted-foreground">No linked account carries this NEAR account id.</p>
        </div>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <div className="flex flex-col gap-6" data-testid="profile.heading">
        <div className="flex items-center gap-4">
          <Avatar className="size-16">
            {profile.image ? <AvatarImage src={profile.image} alt="" /> : null}
            <AvatarFallback>{initialsOf(profile.accountId)}</AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-3xl font-semibold wrap-anywhere text-foreground">
              {displayNameOf(profile.accountId, profile.name)}
            </h1>
            <div className="font-mono text-sm break-all text-muted-foreground">
              {profile.accountId}
            </div>
          </div>
        </div>
        {profile.description && (
          <p className="max-w-2xl text-base text-muted-foreground">{profile.description}</p>
        )}
      </div>
      {mounted && sections.length > 0 && (
        <div className="flex flex-col gap-8">
          {sections.map((section) => (
            <ProfileSectionSlot key={section.id} section={section} accountId={profile.accountId} />
          ))}
        </div>
      )}
    </PageContainer>
  );
}
