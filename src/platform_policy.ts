import { TargetPlatform } from './types/variables.ts';

type PlatformItem = { target?: TargetPlatform; isDesktopOnly?: boolean };

/** Native compatibility takes precedence over a user platform restriction. */
export function isPluginPlatformMismatch(item: PlatformItem, mobile: boolean): boolean {
	if (item.isDesktopOnly) return mobile;
	return mobile ? item.target === TargetPlatform.Desktop : item.target === TargetPlatform.Mobile;
}

export function isPluginPlatformDependent(item: PlatformItem): boolean {
	return item.isDesktopOnly === true || item.target === TargetPlatform.Desktop || item.target === TargetPlatform.Mobile;
}
