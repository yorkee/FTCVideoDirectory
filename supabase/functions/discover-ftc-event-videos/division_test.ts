import { recordingDivision } from "./division.ts";
const divisions = ["Marie Curie", "Woodie Flowers"].map((name, i) => ({
  event_code: i === 0 ? "USMISECMPMC" : "USMISECMPWF",
  event_name: "Michigan - FiM Championship SE - " + name + " Division",
}));
Deno.test("both days of each division resolve independently", () => {
  for (const division of divisions) for (const day of [1, 2]) {
    const title = "2026 MI FTC " + division.event_name + " - Day " + day;
    if (recordingDivision(title, divisions) !== division.event_code) throw Error(title);
  }
});
Deno.test("parent and ambiguous titles are rejected", () => {
  for (const title of ["Michigan - FiM Championship SE - Day 1", divisions.map(d => d.event_name).join(" / "), "Official livestream"]) {
    if (recordingDivision(title, divisions) !== null) throw Error(title);
  }
});
