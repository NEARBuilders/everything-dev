/**
 * KEEP: app chrome is a separate, non-generic surface (ADR 0059) — the
 * `./components` capability expose must stay generic-only, so everything
 * shell/navigation/app-domain lives here instead of the barrel.
 */

export { AddEmailDialog } from "./add-email-dialog";
export {
  ApiKeyForm,
  type ApiKeyFormValues,
  ApiKeyReveal,
  type ApiKeyRevealProps,
} from "./api-key-manager";
export { Bulletin } from "./bulletin";
export { AppHeader } from "./layout/app-header";
export { AppShell } from "./layout/app-shell";
export { AppSidebar } from "./layout/app-sidebar";
export { HostSurface } from "./layout/host-surface";
export {
  filterSidebarByRole,
  getUserRole,
  NAV_ITEMS,
  type SidebarItem,
  type SidebarRole,
} from "./layout/nav-items";
export { NetworkToggle } from "./layout/network-toggle";
export { OrgSwitcher } from "./layout/org-switcher";
export { PageContainer } from "./layout/page-container";
export { PageHeader } from "./layout/page-header";
export { PublicHeader } from "./layout/public-header";
export { PublicShell, PublicShellFooter } from "./layout/public-shell";
export { RuntimeControl } from "./layout/runtime-control";
export { SectionHeader } from "./layout/section-header";
export { SidebarOrgSwitcher } from "./layout/sidebar-org-switcher";
export { ThemeToggle } from "./layout/theme-toggle";
export { UserNav } from "./layout/user-nav";
export { Logo } from "./logo";
