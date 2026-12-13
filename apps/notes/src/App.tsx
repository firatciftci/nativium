import "@nativium/ui/alert-dialog";
import "@nativium/ui/menu";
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
  const more = `more-${note.id}`;
  return (
    <li class={note.isPinned ? "note pinned" : "note"}>
      <p>{note.text}</p>
      <div class="actions">
        <button type="button" class="edit" onClick={() => setDraft(note.text)}>
          Edit
        </button>
        <button type="button" id={more} class="more">
          More
        </button>
        <nv-menu for={more}>
          <nv-menuitem
            class="pin"
            onselect={() => onchange({ isPinned: !note.isPinned })}
          >
            {note.isPinned ? "Unpin" : "Pin"}
          </nv-menuitem>
          <nv-menuitem class="delete" variant="destructive" onselect={onremove}>
            Delete
          </nv-menuitem>
        </nv-menu>
      </div>
    </li>
  );
}

export function App(): VNode {
  const { notes, add, update, remove } = useNotes();
  const [draft, setDraft] = useState("");
  const [removing, setRemoving] = useState<Note | null>(null);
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
            onremove={() => setRemoving(note)}
          />
        ))}
      </ul>
      <nv-alert-dialog
        open={removing != null}
        aria-labelledby="remove-title"
        onclose={(event) => {
          if (removing != null && event.currentTarget.returnValue === "delete")
            remove(removing.id);
          event.currentTarget.returnValue = "";
          setRemoving(null);
        }}
      >
        <form method="dialog">
          <h2 id="remove-title">Delete this note?</h2>
          <p>{removing?.text}</p>
          <div class="actions">
            <button class="cancel" value="cancel">
              Cancel
            </button>
            <button class="confirm" value="delete">
              Delete
            </button>
          </div>
        </form>
      </nv-alert-dialog>
    </main>
  );
}
