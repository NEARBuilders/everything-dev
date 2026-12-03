import { createFileRoute } from "@tanstack/react-router";
import { ProfilePage } from "../../-profile-page";
import "../../../styles.css";

export const Route = createFileRoute("/_public/profile/$accountId")({
  head: () => ({
    meta: [{ title: "Profile" }],
  }),
  loader: async ({ context, params }) => {
    const profile = await context.apiClient.auth.getPublicProfile({
      accountId: params.accountId,
    });
    return { profile };
  },
  component: ProfileRoute,
});

function ProfileRoute() {
  const { profile } = Route.useLoaderData();
  return <ProfilePage profile={profile} />;
}
