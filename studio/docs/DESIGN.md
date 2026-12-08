---
version: alpha
name: Kirdaar studio
description: The studio site at kirdaar-studio.netlify.app. Kirdaar is a casting agency for legends, and brands book characters for comics, games, microdramas, ads and packs. Applied under html.studio in public/index.html.
colors:
  page: "#F6F6F3"
  surface-1: "#FFFFFF"
  surface-2: "#ECECE7"
  surface-3: "#E2E2DB"
  line: "#D6D6CF"
  ink: "#121212"
  muted: "#55554F"
  casting-red: "#C8102E"
  on-red: "#FFFFFF"
typography:
  display-xl:
    fontFamily: Gloock
    fontSize: 100px
    fontWeight: 400
    lineHeight: 1.02
  display-lg:
    fontFamily: Gloock
    fontSize: 64px
    fontWeight: 400
    lineHeight: 1.02
  title:
    fontFamily: Gloock
    fontSize: 28px
    fontWeight: 400
    lineHeight: 1.05
  body:
    fontFamily: Hanken Grotesk
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.55
  body-lead:
    fontFamily: Hanken Grotesk
    fontSize: 19px
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: Hanken Grotesk
    fontSize: 13px
    fontWeight: 600
    lineHeight: 1.3
rounded:
  frame: 4px
  pill: 999px
spacing:
  section: 130px
  section-sm: 72px
  gutter: 26px
  gutter-sm: 14px
motion:
  press:
    duration: 120ms
    timingFunction: cubic-bezier(.23,1,.32,1)
  hover-art:
    duration: 350ms
    timingFunction: cubic-bezier(.23,1,.32,1)
  roster-entrance:
    duration: 600ms
    timingFunction: cubic-bezier(.23,1,.32,1)
components:
  button-primary:
    backgroundColor: "{colors.casting-red}"
    textColor: "{colors.on-red}"
    rounded: "{rounded.frame}"
  filter-pill:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
  work-tag:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.frame}"
---

## Overview
Kirdaar represents characters people already love and books them out to brands. The reference object is **a talent agency's book**: white pages, black type, one portrait per character, and a line on what each is good for. The character art supplies all the colour, so the page stays quiet.

## Colors
- **Base:** off-white page, white cards, ink text. Sections are separated by space or a hairline, never by tinted bands.
- **Casting red, at most twice per screen:** the primary button ("Send a brief", "Book Birbal"). Nothing else is red on the home page.
- **Links:** ink-coloured and underlined.
- **No gradients, glows or shadows.**
- **The ad studio pages** (formats, the character page, the workspace) use the same tokens. Their status colours (ok, warn, bad) are darkened for a light page.

## Typography
- **Gloock** is for display only, from 22px up, in sentence case.
- **Hanken Grotesk** is for everything else.
- **Sizes:** the hero headline is `clamp(44px, 6.8vw, 100px)` and sits on two lines on desktop.
- **Not allowed:** all-caps labels, eyebrows above headings, and single accented words in a headline.

## Layout
- **The home page, in order:**
  1. the proposition ("We represent legends. Book one.") and one button
  2. the roster, with filters by kind of character
  3. what a booking looks like: the five formats, each with a real piece and its price
  4. the four terms (idea in 2 days, script in 3, 50% to start, labelled as an ad)
  5. read and play free
  6. ride the season
  7. what brands ask
  8. the closing question and button
- **The roster** is a 4-column grid on desktop and 2 on phones. The lead character takes a double card. The first view shows 13 characters (7 on phones); "See all" shows the rest.
- **Spacing:** sections are `clamp(72px, 9vw, 130px)` apart, and text is left-aligned.

## Elevation & Depth
Flat. No shadows.

## Shapes
- **Portraits and pieces:** 4px corners, cropped 4:5.
- **Pills:** used only for the roster filters.

## Motion & Micro-interaction
- **One entrance on the page:** the first five roster cards settle in (opacity plus an 18px rise, 600ms, uneven delays). It does not replay when a filter changes.
- **Press:** buttons scale to 0.97.
- **Hover:** art inside a frame zooms to 1.03, only with a fine pointer.
- **Reduced motion:** everything is still.
- **Banned:** drifting rows, marquees, and anything auto-advancing without a pause control.

## Voice & Content Strategy
- **The agency idea carries the words:** we represent, book, the cast, good for, seen in.
- **Each character has one line:** what they are known for, then the categories they suit. The text comes from the cast registry (`why`, `bestFor`), not from the page.
- **Prices:** shown where a format has one. Others say "Quoted per brief".
- **No invented numbers:** no client names, reader counts or results until they are real. "Seen in" tags list only work that exists.
- **Rights:** a character whose rights are not cleared stays off the roster (`ROSTER_HOLD`).
- **Ad labels:** everything made for a brand says "Ad" up front, as ASCI asks.

## Components
- **Roster card:** `.rcard`, a button. Portrait, an optional work tag ("Comic, game"), the name, and the one line. Opens the character sheet.
- **Character sheet:** a dialog with the portrait, what the character is good for, where they have been seen, two story ideas, and two actions: "Book [name]" (opens the brief with the name filled in) and "Make an ad yourself".
- **Filters:** `.ag-filters`, toggle buttons with `aria-pressed`. One row that scrolls sideways on phones.
- **Bookings:** `.booked`, five pieces with a title, one line and the price.
- **Terms:** `.terms`, four short facts under an ink rule.
- **Menu:** The cast, Comics, Games, Microdrama, Ads, Licensing, then "Send a brief". Top up and Make an ad show only on the ad studio pages.
