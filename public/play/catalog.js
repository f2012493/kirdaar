/* Kirdaar Play: the seeded playables. Three kinds, each one a remixable template:
   riddle   (Birbal's Court)  pick the answer before the sand runs out
   mystery  (Sherlock, 60 s)  read three statements, name the culprit
   dilemma  (Vikram & Betaal) answer Betaal's question before he flies off
   The stories are classic and folk tales, retold. */
window.CASTLY_PLAY = {
  cast: {
    birbal:   { name: "Birbal", art: "/art/birbal-480.webp", wide: "/art/birbal-wide-640.webp" },
    sherlock: { name: "Sherlock Holmes", art: "/art/sherlock-480.webp", wide: "/art/sherlock-wide-640.webp" },
    betaal:   { name: "Betaal", art: "/art/betaal-480.webp", wide: "" }
  },
  games: [
    { id: "run", cat: "action", title: "Vikram's Run", tag: "Grow an army through the cremation ground. Beat Betaal.", href: "/play/run.html", art: "/art/betaal-480.webp", genre: "Runner", cover: "/art/cover-run-600.webp" },
    { id: "heist", cat: "action", title: "Ali Baba's Sesame Heist", tag: "Steal magic seeds from the forty thieves. Grow gold, hatch pets, open the cave.", href: "/play/heist.html", art: "/art/alibaba-480.webp", genre: "Steal & grow", cover: "/art/cover-heist-600.webp" },
    { id: "defence", cat: "strategy", title: "Merlin's Castle Defence", tag: "Build spell towers. Hold Camelot's gate for ten waves.", href: "/play/defence.html", art: "/art/merlin-480.webp", genre: "Tower defence" },
    { id: "obby", cat: "action", title: "Icarus' Sky Obby", tag: "Jump, glide, don't melt. How many stages can you climb?", href: "/play/obby.html", art: "/art/icarus-480.webp", genre: "Obby" },
    { id: "fishing", cat: "sim", title: "Gopal Bhar's Fish Market", tag: "Cast, strike, reel. Fill your Fishdex and catch the golden ilish.", href: "/play/fishing.html", art: "/art/gopalbhar-480.webp", genre: "Fishing" },
    { id: "tycoon", cat: "sim", title: "Midas' Golden Tycoon", tag: "Turn the garden to gold. Hire helpers, grow the palace.", href: "/play/tycoon.html", art: "/art/midas-480.webp", genre: "Tycoon" },
    { id: "nose", cat: "action", title: "Pinocchio's Long Nose", tag: "Tell a fib, grow a bridge. A platformer across 12 levels.", href: "/play/nose.html", art: "/art/pinocchio-480.webp", genre: "Platformer" },
    { id: "potion", cat: "puzzle", title: "Alice's Potion Match", tag: "Match Wonderland treats. Curiouser and curiouser!", href: "/play/potion.html", art: "/art/alice-480.webp", genre: "Match-3" },
    { id: "porridge", cat: "sim", title: "Goldilocks' Porridge Café", tag: "Cook porridge just right for the bears. Not too hot, not too cold.", href: "/play/porridge.html", art: "/art/goldilocks-480.webp", genre: "Cooking" },
    { id: "swarm", cat: "action", title: "Count Dracula's Bat Swarm", tag: "Grow the biggest bat swarm before sunrise.", href: "/play/swarm.html", art: "/art/dracula-480.webp", genre: ".io" },
    { id: "croquet", cat: "arcade", title: "The Queen's Croquet", tag: "Mini golf with hedgehog balls. Make par, or it's off with their heads!", href: "/play/croquet.html", art: "/art/queenhearts-480.webp", genre: "Mini golf" },
    { id: "rally", cat: "action", title: "Phileas Fogg's World Rally", tag: "Drift through six cities and race Fogg around the world.", href: "/play/rally.html", art: "/art/fogg-480.webp", genre: "Racing" },
    { id: "shop", cat: "sim", title: "Scrooge's Corner Shop", tag: "Stock the shelves, work the till, grow a kinder shop.", href: "/play/shop.html", art: "/art/scrooge-480.webp", genre: "Shop sim" },
    { id: "penalty", cat: "arcade", title: "Gulliver's Giant Penalties", tag: "Swipe to shoot, tap to save. Beat Lilliput, then the giants.", href: "/play/penalty.html", art: "/art/gulliver-480.webp", genre: "Football" },
    { id: "swing", cat: "action", title: "The Monkey's River Swing", tag: "Grab a vine, let go, fly. Don't feed the crocodile.", href: "/play/swing.html", art: "/art/monkeycroc-480.webp", genre: "Swing" },
    { id: "chase", cat: "action", title: "Sherlock's Chase", tag: "Swipe through fog and carts. Don't lose the thief.", href: "/play/chase.html", art: "/art/sherlock-480.webp", genre: "Endless run", cover: "/art/cover-chase-600.webp" },
    { id: "lamp", cat: "arcade", title: "Aladdin's Lamp Vortex", tag: "Swallow the bazaar before time runs out.", href: "/play/lamp.html", art: "/art/aladdin-480.webp", genre: "Grow", cover: "/art/cover-lamp-600.webp" },
    { id: "tower", cat: "arcade", title: "Birbal's Khichdi Tower", tag: "Tap to stack. Perfect drops keep it wide.", href: "/play/tower.html", art: "/art/birbal-480.webp", genre: "Stack", cover: "/art/cover-tower-600.webp" },
    { id: "merge", cat: "puzzle", title: "Tenali's Royal Merge", tag: "Drop, match, merge coins into a kingdom.", href: "/play/merge.html", art: "/art/tenali-480.webp", genre: "Merge", cover: "/art/cover-merge-600.webp" },
    { id: "sort", cat: "puzzle", title: "Ali Baba's Treasure Sort", tag: "Sort the gems. Open the cave.", href: "/play/sort.html", art: "/art/alibaba-480.webp", genre: "Puzzle", cover: "/art/cover-sort-600.webp" },
    { id: "bridge", cat: "action", title: "Sinbad's Bridge Race", tag: "Stack planks, build your bridge, beat the rival crews.", href: "/play/bridge.html", art: "/art/sinbad-480.webp", genre: "Race", cover: "/art/cover-bridge-600.webp" },
    { id: "archer", cat: "action", title: "Robin Hood's Longbow Duel", tag: "Read the wind. One arrow at a time.", href: "/play/archer.html", art: "/art/robinhood-480.webp", genre: "Duel", cover: "/art/cover-archer-600.webp" },
    { id: "bubble", cat: "arcade", title: "Puss in Boots Bubble Pop", tag: "Aim, bank, pop three of a kind.", href: "/play/bubble.html", art: "/art/puss-480.webp", genre: "Shooter", cover: "/art/cover-bubble-600.webp" },
    { id: "blocks", cat: "puzzle", title: "Humpty's Great Wall", tag: "Fit the bricks. Clear the lines. Don't let him fall.", href: "/play/blocks.html", art: "/art/humpty-480.webp", genre: "Blocks" },
    { id: "carrom", cat: "arcade", title: "Kabuliwala's Carrom", tag: "Flick, pocket, cover the queen.", href: "/play/carrom.html", art: "/art/kabuliwala-480.webp", genre: "Carrom", cover: "/art/cover-carrom-600.webp" },
    { id: "fill", cat: "puzzle", title: "The Mad Hatter's Tea Spill", tag: "Swipe the teacup. Paint every tile.", href: "/play/fill.html", art: "/art/madhatter-480.webp", genre: "Maze", cover: "/art/cover-fill-600.webp" }
  ],
  // Home page filters: each game's cat is one of these.
  cats: [{ id: "action", label: "Action" }, { id: "arcade", label: "Arcade" }, { id: "puzzle", label: "Puzzle" }, { id: "strategy", label: "Strategy" }, { id: "sim", label: "Simulator" }],
  // What's new, newest first: add a line with every update (players come back for fresh content). Keep it true.
  // g: the game or games it changed (an id or a list); games you've played wear "Updated" for 14 days after.
  updates: [
    { day: "2026-12-03", text: "New game: Pinocchio's Long Nose. Fib to grow your nose into a bridge across 12 levels.", g: ["nose"] },
    { day: "2026-12-03", text: "New game: Alice's Potion Match. Match cakes, bottles and teacups across 15 Wonderland levels.", g: ["potion"] },
    { day: "2026-12-03", text: "New game: Goldilocks' Porridge Café. Cook porridge just right for a queue of hungry bears.", g: ["porridge"] },
    { day: "2026-12-03", text: "New game: Count Dracula's Bat Swarm. Gather bats, gobble smaller swarms, get home before sunrise.", g: ["swarm"] },
    { day: "2026-12-03", text: "New game: The Queen's Croquet. Mini golf in Wonderland: hedgehog balls, card-soldier hoops, 12 holes.", g: ["croquet"] },
    { day: "2026-12-03", text: "New game: Phileas Fogg's World Rally. Drift and boost through London, Paris, Suez, Bombay, Hong Kong and San Francisco.", g: ["rally"] },
    { day: "2026-12-03", text: "New game: Scrooge's Corner Shop. Stock shelves, serve customers, hire Bob Cratchit, and watch Scrooge grow kinder.", g: ["shop"] },
    { day: "2026-12-03", text: "New game: Gulliver's Giant Penalties. Swipe to shoot, then keep goal against Lilliput, Blefuscu, Laputa and the giants.", g: ["penalty"] },
    { day: "2026-12-03", text: "New game: The Monkey's River Swing. Swing vine to vine across the river, and keep away from the crocodile.", g: ["swing"] },
    { day: "2026-12-03", text: "Four new games: Merlin's Castle Defence (tower defence), Icarus' Sky Obby, Gopal Bhar's Fish Market and Midas' Golden Tycoon.", g: ["defence", "obby", "fishing", "tycoon"] },
    { day: "2026-12-03", text: "Sort the games your way: most played this week, your most played, recently updated or A to Z. And a ⚙ in every game with a battery saver for older phones." },
    { day: "2026-12-03", text: "Game makers: delete a game for good from My games, see why a game was hidden, and appeal if we got it wrong. New players' games now show up under New right away." },
    { day: "2026-12-03", text: "New game: Ali Baba's Sesame Heist. Steal seeds from the forty thieves, grow a garden of gold, hatch pets and open the cave." },
    { day: "2026-12-03", text: "Tell us what to add: a suggestion box on every game's end screen, and a vote on what we build next." },
    { day: "2026-11-30", text: "Daily challenges: the same level for everyone, every day, in three games.", g: ["tower", "chase", "fill"] }
  ],
  // Shown until the live poll (/api/play/poll, feedback.mjs POLL) answers. Keep the ids and labels the same as the server's.
  poll: { id: "next-2026-12", q: "What should we build next?", options: [
    { id: "pets", label: "Pets that help you in every game" },
    { id: "worlds", label: "New worlds for Vikram's Run" },
    { id: "legend", label: "A new legend's game" },
    { id: "multi", label: "Play against friends live" } ] },
  daily: ["tower", "chase", "fill"],   // the games with a daily challenge (Kit.daily), shown first on the home page
  soon: [],
  shows: [
    { id: "court", kind: "riddle", who: "birbal", title: "Birbal's Court", tag: "A new riddle every day", seconds: 20 },
    { id: "sixty", kind: "mystery", who: "sherlock", title: "Sherlock, 60 seconds", tag: "Three suspects. One liar.", seconds: 60 },
    { id: "betaal", kind: "dilemma", who: "betaal", title: "Vikram & Betaal", tag: "Answer, or he flies away", seconds: 15 }
  ],
  riddle: [
    { q: "Akbar asks: what grows bigger the more you take away from it?", options: ["A hole", "A debt", "A shadow", "A rumour"], answer: 0, reveal: "A hole, Jahanpanah. Dig all day; it only grows." },
    { q: "Which is the finest flower in the empire?", options: ["The rose", "The lotus", "Cotton", "Jasmine"], answer: 2, reveal: "Cotton. Its flower clothes the whole kingdom, rich and poor alike." },
    { q: "What does the beggar see every day that the emperor never sees?", options: ["The sunrise", "His equal", "Hunger", "The market"], answer: 1, reveal: "His equal. An emperor has none." },
    { q: "How many crows live in Agra?", options: ["95,463", "Nobody can count them", "Exactly one lakh", "As many as you command"], answer: 0, reveal: "95,463. Count them. If there are fewer, some are visiting family. If more, their relatives have come to stay." },
    { q: "What has a neck but no head, and keeps water cool all summer?", options: ["A peacock", "A surahi", "A well", "A bottle gourd"], answer: 1, reveal: "The surahi. All neck, no head, and still wiser than some courtiers." },
    { q: "Akbar draws a line on the floor: 'Make it shorter. You may not touch it.' What do you do?", options: ["Rub it out", "Cover it with a cloth", "Draw a longer line beside it", "Ask the painter"], answer: 2, reveal: "Draw a longer line beside it. Now it is the shorter one." },
    { q: "What is the one thing you must give away before you can keep it?", options: ["Your word", "Gold", "Bread", "Your shoes"], answer: 0, reveal: "Your word. Only a promise given can be kept." }
  ],
  mystery: [
    { title: "The wedding necklace", scene: "The bride's necklace vanished from the dressing room during the baraat. Three people were near the door.",
      suspects: [
        { name: "The band master", says: "I never left the band. Ask anyone, I played every song.", clue: "The band played from a speaker during the dinner break." },
        { name: "Chachi", says: "I was in the kitchen tasting the halwa the whole time.", clue: "Her fingers smell of the bride's attar, not of ghee." },
        { name: "The photographer", says: "I was photographing the bride on the stage.", clue: "Every photo from the baraat is time-stamped and on the stage." } ],
      culprit: 1, reveal: "Ghee lingers on the fingers. So does the attar from a jewel box. Chachi never tasted the halwa." },
    { title: "The upper berth", scene: "A wallet disappeared from an upper berth on the night train to Pune. Three passengers were awake, or said they weren't.",
      suspects: [
        { name: "The ticket checker", says: "I was in the next coach all night, checking tickets.", clue: "His punch marks run from coach S5 to S9 in order." },
        { name: "The student", says: "I slept from ten until we reached Pune.", clue: "His cup of chai from the 2 a.m. stop is still warm." },
        { name: "The chaiwala", says: "I only walked through calling 'chai, chai'.", clue: "He carries no bag, and his apron pockets hold only coins." } ],
      culprit: 1, reveal: "A sleeping man doesn't buy chai at 2 a.m. The student was awake, and up on the berth." },
    { title: "The signed bat", scene: "A bat signed by the whole 1983 team is missing from the club's glass case. The case was opened with the key.",
      suspects: [
        { name: "The groundsman", says: "I was rolling the pitch since six.", clue: "The roller is parked, its engine cold, and the pitch unrolled." },
        { name: "The captain", says: "I came for net practice and left my kit by the case.", clue: "His kit bag is too short to hide a full-size bat." },
        { name: "The scorer", says: "I was updating the board in the pavilion.", clue: "The scoreboard still shows last week's match." } ],
      culprit: 0, reveal: "A cold engine and an unrolled pitch. The groundsman was never rolling anything. Two liars, one thief: the one with the key." }
  ],
  dilemma: [
    { tale: "A woman's husband and her brother both lose their heads at a temple. The goddess lets her bring them back to life, but in her hurry she puts each head on the other's body.",
      q: "Which of the two is now her husband?", options: ["The body of her husband", "The head of her husband"], answer: 1,
      why: "Vikram said: the head. The head rules the body, so the man with the husband's head is her husband." },
    { tale: "A young woman dies. One suitor sleeps on her ashes in grief, one carries her bones to the Ganga, one learns a mantra and brings her back to life.",
      q: "Which of the three should she marry?", options: ["The one who brought her back", "The one who carried her bones", "The one who slept on her ashes"], answer: 2,
      why: "Vikram said: the one who stayed by her ashes. The one who gave her life is like a father, the one who carried her bones like a son. Only the third acted like a husband." },
    { tale: "Three queens claim to be the most delicate. A lotus petal falls on the first and bruises her. Moonlight burns the second. The sound of a pestle three streets away gives the third blisters.",
      q: "Which queen is the most delicate?", options: ["The first", "The second", "The third"], answer: 2,
      why: "Vikram said: the third. The others were hurt by a touch or a light. She was hurt by a sound she never felt." }
  ]
};
