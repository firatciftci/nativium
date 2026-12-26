function isRedirect(error: unknown): boolean {
  const digest = (error as { digest?: string }).digest?.split(";") ?? [];
  return (
    digest[0] === "NEXT_REDIRECT" &&
    (digest[1] === "push" || digest[1] === "replace") &&
    ["303", "307", "308"].includes(digest.at(-2) ?? "")
  );
}

export async function safely(run: () => Promise<void> | void): Promise<string> {
  try {
    await run();
    return "Done";
  } catch (error) {
    if (isRedirect(error)) throw error;
    return "Failed";
  }
}
