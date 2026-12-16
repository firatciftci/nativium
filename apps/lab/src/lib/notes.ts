import type { DBSchema, IDBPDatabase } from "idb";
import { openDB } from "idb";

export type Note = { id: number; text: string; created: number };

type Schema = DBSchema & {
  notes: { key: number; value: Note; indexes: { created: number } };
};

export class Notes {
  private readonly database: Promise<IDBPDatabase<Schema>>;
  private readonly changed: () => void;
  items: Array<Note> = [];
  isLoaded = false;

  constructor(changed: () => void) {
    this.changed = changed;
    this.database = openDB<Schema>("lab-notes", 1, {
      upgrade(database) {
        database
          .createObjectStore("notes", { keyPath: "id", autoIncrement: true })
          .createIndex("created", "created");
      },
    });
    void this.load();
  }

  private async load(): Promise<void> {
    const database = await this.database;
    this.items = await database.getAllFromIndex("notes", "created");
    this.isLoaded = true;
    this.changed();
  }

  async add(text: string): Promise<void> {
    const trimmed = text.trim();
    if (trimmed === "") return;
    const note = { text: trimmed, created: Date.now() };
    const database = await this.database;
    const id = await database.add("notes", note as Note);
    this.items.push({ ...note, id });
    this.changed();
  }

  async remove(id: number): Promise<void> {
    const database = await this.database;
    await database.delete("notes", id);
    this.items = this.items.filter((note) => note.id !== id);
    this.changed();
  }
}
