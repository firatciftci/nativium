import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface NotificationButton {
  action: string;
  title: string;
  icon: string;
}

export interface NotificationRequest {
  id: string;
  key: string;
  title: string;
  body: string;
  isSilent: boolean;
  isRenotify: boolean;
  icon: string;
  image: string;
  badge: string;
  vibrate: Array<number>;
  buttons: Array<NotificationButton>;
  timestamp: number;
  showAt: number;
  record: string;
}

export interface NotificationResponse {
  id: string;
  action: string;
  isClosed: boolean;
  record: string;
}

export interface ShownNotification {
  id: string;
  record: string;
}

export interface NotificationsHost {
  permission(): string;
  show(request: NotificationRequest): Promise<void>;
  displayed(): Promise<Array<ShownNotification>>;
  scheduled(): Promise<Array<string>>;
  close(keys: Array<string>): void;
  responded: Event<NotificationResponse>;
}

export default defineModule<NotificationsHost>("sn.notifications", {
  permissions: { notifications: "Send you notifications" },
});
