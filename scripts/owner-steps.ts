import process from "node:process";
import { createInterface } from "node:readline/promises";

export const OWNER_STEPS = {
  "dev-check open on iPhone":
    "Scan the QR code above with the iPhone's camera and tap the banner to open the dev app. Press Enter when you have.",
  "dev-check open on Android phone":
    "Unplug the phone, then scan the QR code above with its camera and open the link in the dev app, and tap Connect. Press Enter when you have.",
  "dev-check reopen":
    "Close the dev app from the app switcher, then open it again from its icon. Press Enter when you have.",
  "push-check allow notifications":
    'On the iPhone, tap "Allow notifications" in Push Check, then tap Allow. Press Enter here when you have.',
  "push-check background":
    "Go to the Home Screen, leaving Push Check in the background. Press Enter here when you have.",
  "push-check quit":
    "Swipe Push Check away in the app switcher so that it quits. Press Enter here when you have.",
  "push-check open from icon":
    "Three notifications should be on the iPhone, the last one with an image. Open Push Check from its icon (leave the notifications there). Press Enter here when it's open.",
  "push-check start sync":
    'Tap "Start the sync check", then go to the Home Screen (don\'t quit the app). Press Enter here when you have.',
  "push-check iPhone passkey create":
    'Tap "Create a passkey" and confirm with Face ID or your passcode. Press Enter here when you have.',
  "push-check iPhone passkey sign-in":
    'Tap "Sign in with the passkey" and confirm. Press Enter here when you have.',
  "push-check iPhone passkey autofill":
    "Tap the Username field, choose the passkey above the keyboard, and confirm. Press Enter here when you have.",
  "push-check Android passkey create":
    'Tap "Create a passkey" and confirm with your fingerprint or screen lock. Press Enter here when you\'re done.',
  "push-check Android passkey sign-in":
    'Tap "Sign in with the passkey" and confirm. Press Enter here when you\'re done.',
  "push-check Android passkey autofill":
    "Tap the Username field, choose the passkey in the suggestions, and confirm. Press Enter here when you're done.",
} as const;

export type OwnerStep = keyof typeof OWNER_STEPS;

export async function ownerStep(
  step: OwnerStep,
  input: NodeJS.ReadableStream & { isTTY?: boolean } = process.stdin,
): Promise<void> {
  if (input.isTTY !== true)
    throw new Error(
      `the owner step "${step}" needs a person at a terminal, and stdin isn't one: run this from a terminal, or pass --unattended to automate or skip the owner's steps`,
    );
  const prompt = createInterface({ input, output: process.stdout });
  await prompt.question(`\n>>> ${OWNER_STEPS[step]}\n`);
  prompt.close();
}

export function skipOwnerSteps(
  steps: Array<OwnerStep>,
  reason: string,
  write: (line: string) => void = (line) => process.stdout.write(line),
): void {
  for (const step of steps) write(`skip ${step}: ${reason}\n`);
}
