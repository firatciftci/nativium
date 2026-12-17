const SYLLABLES = [
  "ka",
  "ra",
  "me",
  "lo",
  "si",
  "tu",
  "na",
  "ve",
  "do",
  "pi",
  "ze",
  "ba",
];
const TAGS = ["noun", "verb", "old", "loan", "slang", "rare"];

export type Word = {
  id: number;
  name: string;
  summary: string;
  tags: Array<string>;
};

function name(seed: number): string {
  let rest = seed;
  let out = "";
  for (let part = 0; part < 3; part++) {
    out += SYLLABLES[rest % SYLLABLES.length] ?? "";
    rest = Math.floor(rest / SYLLABLES.length) + part * 7;
  }
  return out;
}

export function word(id: number): Word {
  const index = Math.max(id, 1) - 1;
  return {
    id: index + 1,
    name: name(index * 37 + 11),
    summary:
      "Each line here stands in for an entry's summary, long enough to wrap onto a second line on a phone.",
    tags: [
      TAGS[index % TAGS.length] ?? "",
      TAGS[(index + 1 + (index % 5)) % TAGS.length] ?? "",
    ],
  };
}

export const words: Array<Word> = Array.from({ length: 2000 }, (_, index) =>
  word(index + 1),
);
