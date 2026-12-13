import type { Event } from "#native/types";
import { defineModule } from "#native/module";

export interface NotificationButton {
  action: string;
  title: string;
}

export interface NotificationRequest {
  id: string;
  key: string;
  title: string;
  body: string;
  isSilent: boolean;
  isRenotify: boolean;
  requiresInteraction: boolean;
  buttons: Array<NotificationButton>;
  timestamp: number;
  showAt: number;
}

export interface NotificationResponse {
  id: string;
  action: string;
  isClosed: boolean;
}

export interface NotificationsHost {
  permission(): string;
  show(request: NotificationRequest): Promise<void>;
  displayed(): Promise<Array<string>>;
  scheduled(): Promise<Array<string>>;
  close(keys: Array<string>): void;
  responded: Event<NotificationResponse>;
}

export default defineModule<NotificationsHost>("sn.notifications", {
  permissions: { notifications: "Send you notifications" },
});
