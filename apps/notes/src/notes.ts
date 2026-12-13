import { useEffect, useState } from "preact/hooks";

export type Note = { id: string; text: string; isPinned: boolean };

const KEY = "notes";

function saved(): Array<Note> {
  return JSON.parse(localStorage.getItem(KEY) ?? "[]") as Array<Note>;
}

export function useNotes(): {
  notes: Array<Note>;
  add: (text: string) => void;
  update: (id: string, change: Partial<Note>) => void;
  remove: (id: string) => void;
} {
  const [notes, setNotes] = useState(saved);
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(notes));
  }, [notes]);
  const update = (id: string, change: Partial<Note>): void => {
    setNotes((all) =>
      all.map((note) => (note.id === id ? { ...note, ...change } : note)),
    );
  };
  return {
    notes,
    update,
    add: (text) => {
      const note = { id: crypto.randomUUID(), text, isPinned: false };
      setNotes((all) => [note, ...all]);
    },
    remove: (id) => {
      setNotes((all) => all.filter((note) => note.id !== id));
    },
  };
}
