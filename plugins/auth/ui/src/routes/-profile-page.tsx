import { PageContainer } from "@/components";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

export interface PublicProfile {
  accountId: string;
  name: string | null;
  image: string | null;
  description: string | null;
}

function displayNameOf(accountId: string, name: string | null): string {
  return name ?? accountId;
}

function initialsOf(value: string): string {
  const head = value.replace(/\.near$|\.testnet$/, "");
  return head.slice(0, 2).toUpperCase();
}

export function ProfilePage({ profile }: { profile: PublicProfile | null }) {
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
    </PageContainer>
  );
}
