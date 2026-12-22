import type {
  Descriptor,
  NativeView,
  ViewOptions,
  ViewSpec,
} from "./native/types.ts";
import { recordShape } from "./native/shape.ts";
import { webView } from "./native/web-view.ts";

export { NativeObject } from "./native/object.ts";
export type {
  PermissionDetails,
  PermissionState,
} from "./native/permissions.ts";
export type {
  Bindable,
  Event,
  Int,
  Latest,
  ModuleOptions,
  MountedView,
  NativeModule,
  NativeView,
  Observed,
  ViewMethods,
  ViewOptions,
  ViewProps,
  ViewSpec,
  WebModule,
  WebValue,
} from "./native/types.ts";
export { AppReview, appReview } from "./native/web-app-review.ts";
export { AppleSignIn, appleSignIn } from "./native/web-apple-sign-in.ts";
export type {
  AppleSignInOptions,
  AppleSignInResponse,
} from "./native/web-apple-sign-in.ts";
export type { ExtensionValue } from "./native/web-extension-storage.ts";
export {
  ExtensionStorage,
  extensionStorage,
} from "./native/web-extension-storage.ts";
export { Haptics, haptics } from "./native/web-haptics.ts";
export type {
  HapticImpactStyle,
  HapticNotificationType,
} from "./native/web-haptics.ts";
export { defineModule } from "./native/web-module.ts";
export {
  openPermissionSettings,
  permissionDetails,
  requestPermission,
} from "./native/web-permissions.ts";
export { SecureStorage, secureStorage } from "./native/web-secure-storage.ts";
export type {
  SecureStorageGetOptions,
  SecureStorageSetOptions,
} from "./native/web-secure-storage.ts";
export { BundleUpdates, updates } from "./native/web-updates.ts";
export type { BundleVersion } from "./native/web-updates.ts";

export function defineView<Spec extends ViewSpec>(
  name: string,
  options?: ViewOptions<Spec>,
): NativeView<Spec>;
export function defineView<Spec extends ViewSpec>(
  name: string,
  options: ViewOptions<Spec> = {},
  descriptor?: Descriptor,
): NativeView<Spec> {
  const view = {
    supported: true,
    mount: webView<Spec>(name, options.web, descriptor),
  };
  recordShape(view, descriptor);
  return view;
}
