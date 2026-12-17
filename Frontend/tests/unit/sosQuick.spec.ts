import { expect, test } from "@playwright/test";
import { describeAnswers, toQuickAnswers } from "../../src/lib/sosQuick";

test("nothing answered sends nothing, never a guess", () => {
  expect(toQuickAnswers({})).toBeNull();
});

test("only the answered questions are sent, with the server's names and the person's own answers", () => {
  expect(toQuickAnswers({ water_entering: "yes", water_rising: "unsure", injured: "no" })).toEqual({
    water_entering: "yes",
    water_rising: "unsure",
    injured: "no",
  });
});

test("the readable line keeps 'not sure' and leaves unanswered questions out", () => {
  expect(describeAnswers({ water_entering: "yes", water_rising: "unsure", injured: "no" }, false)).toBe(
    "Water entering the building: Yes; Water rising quickly: Not sure; Injured or needs urgent medical help: No."
  );
  expect(describeAnswers(null, false)).toBe("");
});

test("Bangla uses Bangla labels and the danda", () => {
  expect(describeAnswers({ trapped: "no" }, true)).toBe("কেউ আটকা: না।");
});
