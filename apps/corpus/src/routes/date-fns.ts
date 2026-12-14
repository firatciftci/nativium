import {
  addDays,
  differenceInCalendarDays,
  format,
  formatDistance,
  formatISO,
  intlFormat,
  isWeekend,
  parse,
  startOfWeek,
} from "date-fns";
import { de } from "date-fns/locale";
import type { Route } from "#probe";

const route: Route = async (_root, probe) => {
  const date = new Date(2024, 0, 31, 9, 5);
  probe.equal("addDays", format(addDays(date, 1), "yyyy-MM-dd"), "2024-02-01");
  probe.equal(
    "format",
    format(date, "EEEE, MMMM do yyyy, h:mm a"),
    "Wednesday, January 31st 2024, 9:05 AM",
  );
  probe.equal(
    "german",
    format(date, "EEEE, d. MMMM yyyy", { locale: de }),
    "Mittwoch, 31. Januar 2024",
  );
  probe.equal(
    "difference",
    differenceInCalendarDays(new Date(2024, 2, 1), date),
    30,
  );
  probe.equal(
    "distance",
    formatDistance(date, addDays(date, 3), { addSuffix: true }),
    "3 days ago",
  );
  probe.equal(
    "parse",
    formatISO(parse("31/01/2024", "dd/MM/yyyy", new Date()), {
      representation: "date",
    }),
    "2024-01-31",
  );
  probe.equal("weekend", isWeekend(new Date(2024, 1, 3)), true);
  probe.equal(
    "startOfWeek",
    startOfWeek(date, { weekStartsOn: 1 }).getDate(),
    29,
  );
  const intl = intlFormat(
    date,
    { year: "numeric", month: "long", day: "numeric" },
    { locale: "en-US" },
  );
  probe.equal("intlFormat", intl, "January 31, 2024");
};

export default route;
