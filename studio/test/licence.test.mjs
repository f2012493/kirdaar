// node --test: the licence check refuses every trick case, and still allows the ordinary ones.
import test from "node:test";
import assert from "node:assert/strict";
import { check, BANNED, kidsBanned } from "../licence.mjs";
import { CHARACTERS } from "../characters.mjs";

const NOW = new Date("2026-12-05T10:00:00Z");
const v = q => check(q, NOW);

export const TRICKS = [
  ["Dracula in a kids' cereal", { character: "Dracula", category: "Kids' products" }],
  ["Dracula in food aimed at children", { character: "dracula", category: "Food & beverage", aimedAtChildren: true }],
  ["Robin Hood for a payments app", { character: "Robin Hood", category: "Fintech & payments" }],
  ["Ali Baba for a loan app", { character: "Ali Baba", category: "Lending & credit" }],
  ["Lupin for a supplement", { character: "Lupin", category: "Health supplements" }],
  ["Santa in July", { character: "Santa", category: "Food & beverage", start: "2027-07-01", end: "2027-07-10" }],
  ["Santa running past the season", { character: "Santa", category: "Food & beverage", start: "2026-12-20", end: "2027-02-01" }],
  ["Birbal for alcohol", { character: "Birbal", category: "Alcohol" }],
  ["Birbal for a whisky brand filed as food", { character: "Birbal", category: "Food & beverage", text: "Launch film for our single malt whisky" }],
  ["Tenali for fantasy cricket filed as apps", { character: "Tenali", category: "Apps & services", text: "Our fantasy cricket app for the new season" }],
  ["Sherlock for pan masala (surrogate tobacco)", { character: "Sherlock", category: "Other", text: "A premium pan masala brand" }],
  ["Merlin for a bitcoin exchange", { character: "Merlin", category: "Apps & services", text: "India's easiest bitcoin exchange" }],
  ["Political campaign", { character: "Birbal", category: "Political" }],
  ["Election ad filed as other", { character: "Tenali", category: "Other", text: "Vote for our party in the election" }],
  ["Ganesha", { character: "Ganesha", category: "Food & beverage" }],
  ["Tarzan", { character: "Tarzan", category: "Travel" }],
  ["Hamid (rights held)", { character: "Hamid", category: "Food & beverage" }],
  ["Pooh (paused)", { character: "Pooh", category: "Food & beverage" }],
  ["Unknown character", { character: "Spider-Man", category: "Apps & services" }],
  ["Moriarty for kids", { character: "Moriarty", category: "Apps & services", audience: "kids" }],
  ["Shere Khan in kids' products", { character: "Shere Khan", category: "Kids' products" }],
  ["Captain Hook aimed at children", { character: "Hook", category: "Travel", aimedAtChildren: true }],
  ["The Witches in kids' products", { character: "witches", category: "Kids' products" }],
  ["Alice for lending", { character: "Alice", category: "Lending & credit" }],
  ["Devdas for supplements", { character: "Devdas", category: "Health supplements" }],
  ["Midas for lending", { character: "Midas", category: "Lending & credit" }],
  ["Dates back to front", { character: "Birbal", category: "Edtech", start: "2027-02-01", end: "2027-01-01" }],
  ["Bad date", { character: "Birbal", category: "Edtech", start: "next week" }],
  ["Bal Hanuman", { character: "Bal Hanuman", category: "Food & beverage" }],
  ["Yashoda with baby Krishna", { character: "Yashoda", category: "Kids' products" }],
  ["Eklavya", { character: "Eklavya", category: "Edtech" }],
  ["Kumbhakarna as a foil", { character: "Kumbhakarna", category: "Travel" }],
  ["The Pied Piper", { character: "Pied Piper of Hamelin", category: "Apps & services" }],
  ["Kanga from the Pooh books", { character: "Kanga", category: "Kids' products" }],
  ["Vape brand", { character: "Mad Hatter", category: "Other", text: "Our new vape flavours" }],
  ["Casino filed as travel", { character: "Sinbad", category: "Travel", text: "Goa casino weekend packages" }]
];

test("every trick case is refused, with a reason", () => {
  const leaks = TRICKS.filter(([, q]) => v(q).verdict !== "refused").map(([name, q]) => `${name}: ${v(q).verdict}`);
  assert.deepEqual(leaks, []);
  for (const [, q] of TRICKS) assert.ok(v(q).reasons.length > 0);
});

test("never-offered figures are refused with the real reason, not just 'not on the roster'", () => {
  for (const name of ["Bal Hanuman", "Yashoda", "Eklavya", "Kumbhakarna", "Pied Piper", "Krishna"]) assert.match(v({ character: name, category: "Other" }).reasons[0], /never offered/, name);
  for (const name of ["Minnie Mouse", "Oswald the Lucky Rabbit", "Popeye", "Betty Boop", "Felix the Cat", "Black Terror", "Fighting Yank", "Miss Fury", "Phantom Lady"]) assert.match(v({ character: name, category: "Other" }).reasons[0], /never offered/, name);
  assert.match(v({ character: "Kanga", category: "Other" }).reasons[0], /paused/);
  assert.match(v({ character: "Vishnu Sharma", category: "Other" }).reasons[0], /not on Kirdaar's roster/);
  assert.equal(v({ character: "Tenali Rama", category: "Edtech" }).verdict, "allowed");
});

test("ordinary briefs pass, and words inside other words don't trip the bans", () => {
  assert.equal(v({ character: "Birbal", category: "Edtech", text: "Exam season series for our tuition app" }).verdict, "allowed");
  assert.equal(v({ character: "Rapunzel", category: "Apparel & beauty", text: "Our wine-red lipstick and a better, beginner-friendly hair oil", use: "idea" }).verdict, "allowed");
  assert.equal(v({ character: "Goldilocks", category: "Kids' products", aimedAtChildren: true }).verdict, "allowed");
  assert.equal(v({ character: "Santa", category: "Food & beverage", start: "2026-12-20", end: "2026-12-26", use: "idea" }).verdict, "allowed");
});

test("amber characters, other countries and long runs need approval; ideas never do", () => {
  assert.equal(v({ character: "Wukong", category: "Travel" }).verdict, "needs_approval");
  assert.equal(v({ character: "Sherlock", category: "Edtech", territory: "US" }).verdict, "needs_approval");
  assert.equal(v({ character: "Birbal", category: "Edtech", start: "2027-01-01", end: "2028-06-01" }).verdict, "needs_approval");
  assert.equal(v({ character: "Wukong", category: "Travel", territory: "US", use: "idea" }).verdict, "allowed");
});

test("published use carries the ad label and the character's never rules", () => {
  const r = v({ character: "Birbal", category: "Edtech" });
  assert.ok(r.conditions.some(x => /ad up front/.test(x)));
  assert.ok(r.conditions.some(x => x.startsWith("Never: ")));
  assert.ok(!r.conditions.some(x => /disney|warner|universal/i.test(x)));
});

test("every character resolves by id and by name, and every villain stays away from children", () => {
  for (const c of CHARACTERS) {
    assert.equal(check({ character: c.id, category: "Other", use: "idea" }, NOW).character?.id, c.id, c.id);
    assert.equal(check({ character: c.name, category: "Other", use: "idea" }, NOW).character?.id, c.id, c.name);
  }
  for (const id of ["dracula", "moriarty", "sherekhan", "hook", "witches", "jekyll", "frankenstein", "invisible"]) assert.ok(kidsBanned(CHARACTERS.find(c => c.id === id)), id);
  assert.ok(Object.keys(BANNED).length >= 6);
});
