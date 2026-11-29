import type { PartnerInstallation, PartnerRelease, ScopedAppPlatform, availableAppActions } from "@/lib/apps/platform";
import type { AppLaunchTarget, LaunchMode } from "@/lib/apps/platform-manifest";

export type AppLaunchMode = LaunchMode;
export type AppAction = ReturnType<typeof availableAppActions>[number];
export type AppRelease = Omit<PartnerRelease, "targets"> & { available: boolean; publisherOrigins: string[] };
export type AppInstallation = PartnerInstallation & { canLaunch: boolean; actions: AppAction[]; launchModes: AppLaunchMode[] };
export type AppCatalog = { canManage: boolean; canPublish: boolean; releases: AppRelease[]; installations: AppInstallation[] };
export type AppLaunch = AppLaunchTarget & { fallbackUrl?: string };
export type FileAppResult = Awaited<ReturnType<ScopedAppPlatform["invoke"]>>;
