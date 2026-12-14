import { IntlMessageFormat } from "intl-messageformat";
import type { Route } from "#probe";

const route: Route = async (_root, probe) => {
  const items = new IntlMessageFormat(
    "{count, plural, =0 {No items} one {# item} other {# items}}",
    "en-US",
  );
  probe.equal("plural zero", items.format({ count: 0 }), "No items");
  probe.equal("plural one", items.format({ count: 1 }), "1 item");
  probe.equal("plural other", items.format({ count: 1200 }), "1,200 items");
  const select = new IntlMessageFormat(
    "{gender, select, female {She} male {He} other {They}} replied",
    "en",
  );
  probe.equal("select", select.format({ gender: "female" }), "She replied");
  const ordinal = new IntlMessageFormat(
    "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}",
    "en",
  );
  probe.equal(
    "ordinal",
    [1, 2, 3, 4, 11, 22].map((n) => ordinal.format({ n })).join(" "),
    "1st 2nd 3rd 4th 11th 22nd",
  );
  const money = new IntlMessageFormat(
    "Total: {total, number, ::currency/EUR}",
    "de-DE",
  );
  probe.equal(
    "currency skeleton",
    money.format({ total: 1234.5 }),
    "Total: 1.234,50\u{A0}€",
  );
  const tags = new IntlMessageFormat("Hello <b>{name}</b>", "en");
  probe.equal(
    "rich text",
    tags.format({ name: "Ada", b: (chunks) => `[${String(chunks)}]` }),
    "Hello [Ada]",
  );
  const russian = new IntlMessageFormat(
    "{n, plural, one {# файл} few {# файла} many {# файлов} other {# файла}}",
    "ru",
  );
  probe.equal(
    "russian plural",
    [1, 3, 5].map((n) => russian.format({ n })).join(", "),
    "1 файл, 3 файла, 5 файлов",
  );
};

export default route;
