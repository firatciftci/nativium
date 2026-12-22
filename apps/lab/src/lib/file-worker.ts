type SyncFile = FileSystemFileHandle & {
  createSyncAccessHandle: () => Promise<{ close: () => void }>;
};

async function hold(): Promise<string> {
  try {
    const folder = await navigator.storage.getDirectory();
    const file = (await folder.getFileHandle("held", {
      create: true,
    })) as SyncFile;
    const handle = await file.createSyncAccessHandle();
    addEventListener("message", () => handle.close());
    return "open";
  } catch (error) {
    return error instanceof Error ? error.name : String(error);
  }
}

postMessage(await hold());
