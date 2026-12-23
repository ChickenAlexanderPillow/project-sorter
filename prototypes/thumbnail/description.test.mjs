import assert from "node:assert/strict";
import { description, templateEdit, literalRange } from "./description.js";
const draft = {
  body: "Meet {Name}, {Title} at {Company}. See {Product} at {Show} with {Name}.",
  name: "Anna",
  role: "CEO",
  company: "ACME",
  event: "ICE",
  title: "Match\nCentre",
};
const view = description(draft);
assert.equal(
  view.text,
  "Meet Anna, CEO at ACME. See Match Centre at ICE with Anna.",
);
for (const p of view.parts.filter((p) => p.key)) {
  assert.equal(
    templateEdit(view, view.text.slice(0, p.start) + view.text.slice(p.end)),
    null,
  );
  assert.equal(
    templateEdit(
      view,
      view.text.slice(0, p.start + 1) + "x" + view.text.slice(p.start + 1),
    ),
    null,
  );
  assert.equal(literalRange(view, p.start, p.end), null);
}
assert.equal(templateEdit(view, "All new"), null);
assert.equal(templateEdit(view, view.text.replace("Anna", "Dr Anna!")), null);
assert.equal(
  templateEdit(view, view.text.replace("Anna", "Dr Anna")),
  draft.body.replace("Meet", "Meet Dr"),
);
assert.equal(
  templateEdit(view, view.text.replace(",", "!,")),
  draft.body.replace(",", "!,"),
);
assert.equal(
  templateEdit(view, view.text.replace("See", "Discover")),
  draft.body.replace("See", "Discover"),
);
assert.equal(
  description({ ...draft, name: "Jo" }).text,
  view.text.replaceAll("Anna", "Jo"),
);
assert.ok(description({ ...draft, company: "" }).parts.some((p) => p.missing));
console.log("Linked description tests passed");
