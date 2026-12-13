import type { SubmitEventHandler, VNode } from "preact";
import { useState } from "preact/hooks";
import type { Note } from "./notes.ts";
import { useNotes } from "./notes.ts";

function Item({
  note,
  onchange,
  onremove,
}: {
  note: Note;
  onchange: (change: Partial<Note>) => void;
  onremove: () => void;
}): VNode {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft != null)
    return (
      <li class="note">
        <textarea
          aria-label="Edit note"
          rows={3}
          value={draft}
          onInput={(event) => setDraft(event.currentTarget.value)}
        />
        <div class="actions">
          <button
            type="button"
            class="save"
            disabled={draft.trim() === ""}
            onClick={() => {
              onchange({ text: draft.trim() });
              setDraft(null);
            }}
          >
            Save
          </button>
          <button type="button" onClick={() => setDraft(null)}>
            Cancel
          </button>
        </div>
      </li>
    );
  return (
    <li class={note.isPinned ? "note pinned" : "note"}>
      <p>{note.text}</p>
      <div class="actions">
        <button
          type="button"
          class="pin"
          aria-pressed={note.isPinned}
          onClick={() => onchange({ isPinned: !note.isPinned })}
        >
          {note.isPinned ? "Unpin" : "Pin"}
        </button>
        <button type="button" class="edit" onClick={() => setDraft(note.text)}>
          Edit
        </button>
        <button type="button" class="delete" onClick={onremove}>
          Delete
        </button>
      </div>
    </li>
  );
}

export function App(): VNode {
  const { notes, add, update, remove } = useNotes();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const found = notes
    .filter((note) => note.text.toLowerCase().includes(query.toLowerCase()))
    .toSorted((a, b) => Number(b.isPinned) - Number(a.isPinned));
  const submit: SubmitEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault();
    add(draft.trim());
    setDraft("");
  };
  return (
    <main>
      <h1>Notes</h1>
      <form onSubmit={submit}>
        <textarea
          class="new"
          aria-label="New note"
          placeholder="Write a note"
          rows={2}
          value={draft}
          onInput={(event) => setDraft(event.currentTarget.value)}
        />
        <button class="add" disabled={draft.trim() === ""}>
          Add
        </button>
      </form>
      <input
        class="search"
        type="search"
        aria-label="Search notes"
        placeholder="Search"
        value={query}
        onInput={(event) => setQuery(event.currentTarget.value)}
      />
      <p class="found" role="status">
        {found.length === 1 ? "1 note" : `${found.length} notes`}
      </p>
      <ul>
        {found.map((note) => (
          <Item
            key={note.id}
            note={note}
            onchange={(change) => update(note.id, change)}
            onremove={() => remove(note.id)}
          />
        ))}
      </ul>
    </main>
  );
}
